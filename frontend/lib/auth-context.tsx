'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  api,
  sessionRestored,
  setAccessToken,
  type AuthResponse,
  type LoginPayload,
  type Organization,
  type RegisterPayload,
  type User,
} from './api';

interface AuthState {
  user: User | null;
  organization: Organization | null;
  role: string | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  isSuperAdmin: boolean;
  isSupportAgent: boolean;
  isVerifier: boolean;
}

interface AuthContextValue extends AuthState {
  login: (payload: LoginPayload) => Promise<AuthResponse>;
  /** Completa el login cuando la cuenta tiene 2FA activado. */
  verifyMfa: (mfaToken: string, code: string) => Promise<AuthResponse>;
  register: (payload: RegisterPayload) => Promise<AuthResponse>;
  /** Alta de empresa tras volver de Google sin cuenta previa. */
  completeGoogleSignup: (payload: {
    ticket: string;
    companyName: string;
    website?: string;
  }) => Promise<AuthResponse>;
  logout: () => Promise<void>;
  /** Vuelve a pedir la sesión al backend (p. ej. tras unirse a una empresa). */
  reloadSession: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [organization, setOrganization] = useState<Organization | null>(null);
  const [role, setRole] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const apply = useCallback((response: AuthResponse) => {
    setAccessToken(response.accessToken);
    setUser(response.user);
    setOrganization(response.organization);
    setRole(response.role);
  }, []);

  useEffect(() => {
    let active = true;
    api
      .refresh()
      .then((response) => {
        if (active) {
          apply(response);
        }
      })
      .catch(() => {
        if (active) {
          setAccessToken(null);
        }
      })
      .finally(() => {
        sessionRestored();
        if (active) {
          setIsLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [apply]);

  const login = useCallback(
    async (payload: LoginPayload) => {
      const response = await api.login(payload);
      if (!response.mfaRequired) {
        apply(response);
      }
      return response;
    },
    [apply],
  );

  const verifyMfa = useCallback(
    async (mfaToken: string, code: string) => {
      const response = await api.verifyMfa(mfaToken, code);
      apply(response);
      return response;
    },
    [apply],
  );

  const register = useCallback(
    async (payload: RegisterPayload) => {
      const response = await api.register(payload);
      // Si la verificación de correo es obligatoria el registro no emite sesión.
      if (response.accessToken) {
        apply(response);
      }
      return response;
    },
    [apply],
  );

  const completeGoogleSignup = useCallback(
    async (payload: { ticket: string; companyName: string; website?: string }) => {
      const response = await api.completeGoogleSignup(payload);
      apply(response);
      return response;
    },
    [apply],
  );

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } finally {
      setAccessToken(null);
      setUser(null);
      setOrganization(null);
      setRole(null);
    }
  }, []);

  const reloadSession = useCallback(async () => {
    apply(await api.refresh());
  }, [apply]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      organization,
      role,
      isLoading,
      isAuthenticated: user !== null,
      isSuperAdmin: user?.isSuperAdmin === true,
      isSupportAgent: user?.isSupportAgent === true,
      isVerifier: user?.isVerifier === true,
      login,
      verifyMfa,
      register,
      completeGoogleSignup,
      logout,
      reloadSession,
    }),
    [
      user,
      organization,
      role,
      isLoading,
      login,
      verifyMfa,
      register,
      completeGoogleSignup,
      logout,
      reloadSession,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth debe usarse dentro de AuthProvider');
  }
  return context;
}
