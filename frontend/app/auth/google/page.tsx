'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ApiError } from '../../../lib/api';
import { useAuth } from '../../../lib/auth-context';

// Mensajes para los códigos de error que devuelve /api/auth/google/callback.
const ERRORS: Record<string, string> = {
  cancelled: 'Has cancelado el acceso con Google.',
  not_configured: 'El acceso con Google todavía no está disponible.',
  invalid_state: 'El intento de acceso con Google ha caducado. Vuelve a intentarlo.',
  email_unverified: 'Tu cuenta de Google no tiene el correo verificado.',
  account_conflict:
    'Este correo ya está vinculado a otra cuenta de Google. Entra con esa cuenta o con tu contraseña.',
  registrations_closed: 'El registro de nuevas empresas está desactivado en este momento.',
  locked: 'La cuenta está bloqueada temporalmente. Inténtalo más tarde.',
  inactive: 'Esta cuenta está inactiva. Contacta con soporte.',
  google_unavailable: 'No se pudo conectar con Google. Inténtalo de nuevo.',
};

function safeNext(value: string | null): string | null {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) {
    return null;
  }
  return value;
}

type View =
  | { kind: 'loading' }
  | { kind: 'mfa'; token: string }
  | { kind: 'signup'; ticket: string; email: string | null }
  | { kind: 'error'; message: string; mode: string | null };

/**
 * Vuelta del acceso con Google. La API redirige aquí con:
 *   ?status=ok&next=...        sesión abierta (cookie de refresh ya fijada)
 *   ?status=mfa#mfa=<reto>     falta el código de 2FA
 *   ?status=signup#ticket=...  cuenta nueva: falta el nombre de la empresa
 *   ?error=<código>            no se pudo completar
 */
export default function GoogleReturnPage() {
  const router = useRouter();
  const { isLoading, isAuthenticated, isVerifier, verifyMfa, completeGoogleSignup } = useAuth();
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [next, setNext] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [website, setWebsite] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const parsed = useRef(false);
  const status = useRef<string | null>(null);

  // Lee la URL una sola vez y borra los tokens de la barra de direcciones.
  useEffect(() => {
    if (parsed.current) return;
    parsed.current = true;
    const params = new URLSearchParams(window.location.search);
    const fragment = new URLSearchParams(window.location.hash.slice(1));
    setNext(safeNext(params.get('next')));
    window.history.replaceState(null, '', window.location.pathname);

    const errorCode = params.get('error');
    if (errorCode) {
      setView({
        kind: 'error',
        message: ERRORS[errorCode] ?? 'No se pudo completar el acceso con Google.',
        mode: params.get('mode'),
      });
      return;
    }
    status.current = params.get('status');
    if (status.current === 'mfa' && fragment.get('mfa')) {
      setView({ kind: 'mfa', token: fragment.get('mfa')! });
    } else if (status.current === 'signup' && fragment.get('ticket')) {
      setView({ kind: 'signup', ticket: fragment.get('ticket')!, email: params.get('email') });
    } else if (status.current !== 'ok') {
      setView({
        kind: 'error',
        message: 'No se pudo completar el acceso con Google.',
        mode: null,
      });
    }
  }, []);

  // status=ok: el AuthProvider restaura la sesión con la cookie que fijó la API.
  useEffect(() => {
    if (status.current !== 'ok' || view.kind !== 'loading' || isLoading) return;
    if (isAuthenticated) {
      router.replace(next ?? (isVerifier ? '/admin/verificaciones' : '/app'));
    } else {
      setView({
        kind: 'error',
        message:
          'No se pudo abrir la sesión. Si usas bloqueo de cookies de terceros, permítelas para este sitio.',
        mode: 'login',
      });
    }
  }, [view.kind, isLoading, isAuthenticated, isVerifier, next, router]);

  async function onVerifyMfa(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (view.kind !== 'mfa' || submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      const result = await verifyMfa(view.token, code);
      router.replace(next ?? (result.user?.isVerifier === true ? '/admin/verificaciones' : '/app'));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo verificar el código');
      setSubmitting(false);
    }
  }

  async function onSignup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (view.kind !== 'signup' || submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      await completeGoogleSignup({
        ticket: view.ticket,
        companyName: companyName.trim(),
        website: website || undefined,
      });
      router.replace('/app');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo completar el registro');
      setSubmitting(false);
    }
  }

  const inputClass =
    'w-full h-11 px-space-md rounded-lg bg-surface text-on-surface font-body-md text-body-md border border-outline-variant/40 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary/40 transition-colors';
  const primaryButton =
    'w-full h-11 rounded-lg bg-primary-container hover:bg-inverse-primary disabled:opacity-60 disabled:cursor-not-allowed text-on-primary-container font-label-md text-label-md font-semibold transition-colors';

  return (
    <Shell>
      {error && (
        <div
          data-testid="auth-error"
          className="rounded-lg border border-error/30 bg-error-container/20 px-space-md py-space-sm font-body-sm text-body-sm text-on-error-container"
        >
          {error}
        </div>
      )}

      {view.kind === 'loading' && (
        <p className="text-center font-body-md text-body-md text-on-surface-variant">
          Iniciando sesión con Google…
        </p>
      )}

      {view.kind === 'error' && (
        <>
          <div
            data-testid="auth-error"
            className="rounded-lg border border-error/30 bg-error-container/20 px-space-md py-space-sm font-body-sm text-body-sm text-on-error-container"
          >
            {view.message}
          </div>
          <Link
            href={view.mode === 'register' ? '/register' : '/login'}
            className="block text-center font-label-md text-label-md text-primary hover:underline"
          >
            {view.mode === 'register' ? 'Volver al registro' : 'Volver al inicio de sesión'}
          </Link>
        </>
      )}

      {view.kind === 'mfa' && (
        <Card
          icon="verified_user"
          title="Verificación en dos pasos"
          subtitle="Introduce el código de 6 dígitos de tu aplicación autenticadora."
        >
          <form className="mt-space-md space-y-space-md" onSubmit={onVerifyMfa} noValidate>
            <input
              aria-label="Código de verificación"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              required
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="000000"
              className={`${inputClass} text-center tracking-[0.4em]`}
            />
            <button
              type="submit"
              disabled={submitting || code.length !== 6}
              className={primaryButton}
            >
              {submitting ? 'Verificando…' : 'Verificar código'}
            </button>
          </form>
        </Card>
      )}

      {view.kind === 'signup' && (
        <Card
          icon="apartment"
          title="Último paso: tu empresa"
          subtitle={
            view.email
              ? `Vas a crear una cuenta de empresa con ${view.email}.`
              : 'Indica el nombre de tu empresa para crear la cuenta.'
          }
        >
          <form className="mt-space-md space-y-space-md" onSubmit={onSignup} noValidate>
            <div className="space-y-1.5">
              <label
                className="block font-label-md text-label-md text-on-surface"
                htmlFor="companyName"
              >
                Nombre de la empresa
              </label>
              <input
                id="companyName"
                autoComplete="organization"
                required
                minLength={2}
                maxLength={200}
                value={companyName}
                onChange={(event) => setCompanyName(event.target.value)}
                className={inputClass}
              />
            </div>
            {/* Campo trampa anti-bot: oculto para personas. */}
            <input
              type="text"
              name="website"
              tabIndex={-1}
              autoComplete="off"
              value={website}
              onChange={(event) => setWebsite(event.target.value)}
              className="hidden"
              aria-hidden="true"
            />
            <button
              type="submit"
              disabled={submitting || companyName.trim().length < 2}
              className={primaryButton}
            >
              {submitting ? 'Creando cuenta…' : 'Crear cuenta'}
            </button>
          </form>
        </Card>
      )}
    </Shell>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <main className="flex-1 flex flex-col items-center justify-center bg-background px-gutter py-space-xl">
      <div className="w-full max-w-sm">
        <div className="flex justify-center mb-space-lg">
          <Image
            src="/logo-fiverten-dark.png"
            alt="FIVERTEN"
            width={2000}
            height={347}
            priority
            className="h-10 w-auto"
          />
        </div>
        <div className="space-y-space-md">{children}</div>
      </div>
    </main>
  );
}

function Card({
  icon,
  title,
  subtitle,
  children,
}: {
  icon: string;
  title: string;
  subtitle: string;
  children: ReactNode;
}) {
  return (
    <div className="rounded-xl border border-outline-variant/40 bg-surface-container-low p-space-lg">
      <div className="flex items-center gap-3">
        <span className="material-symbols-outlined text-[26px] text-primary">{icon}</span>
        <div>
          <h1 className="font-label-md text-label-md font-semibold text-on-surface">{title}</h1>
          <p className="font-body-sm text-body-sm text-on-surface-variant">{subtitle}</p>
        </div>
      </div>
      {children}
    </div>
  );
}
