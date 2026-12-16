'use client';

import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useAuth } from '../lib/auth-context';
import { ROLE_LABELS } from '../lib/roles';
import NotificationBell from './NotificationBell';
import { Alert } from './ui';

export type NavKey =
  | 'overview'
  | 'company'
  | 'users'
  | 'profile'
  | 'reviews'
  | 'cases'
  | 'membership'
  | 'support'
  | 'campaigns'
  | 'verification'
  | 'documentos'
  | 'proyectos'
  | 'analytics'
  | 'adminSupport'
  | 'adminVerifications'
  | 'adminCertifications'
  | 'adminInquiries'
  | 'adminPrivacy'
  | 'profileEdit'
  | 'security'
  | 'adminOrgs'
  | 'adminUsers'
  | 'adminReviews'
  | 'adminCases'
  | 'adminBilling'
  | 'adminConfig';

interface DashboardShellProps {
  active: NavKey;
  title: string;
  subtitle?: string;
  userName?: string;
  userEmail?: string;
  userInitials?: string;
  children: ReactNode;
}

interface NavItem {
  key: NavKey;
  label: string;
  icon: string;
  href: string;
}

const TENANT_NAV: NavItem[] = [
  { key: 'overview', label: 'Resumen', icon: 'dashboard', href: '/app' },
  { key: 'profile', label: 'Perfil', icon: 'account_circle', href: '/app/perfil' },
  { key: 'documentos', label: 'Documentos', icon: 'description', href: '/app/documentos' },
  { key: 'proyectos', label: 'Proyectos', icon: 'folder_open', href: '/app/proyectos' },
  { key: 'campaigns', label: 'Clientes', icon: 'group', href: '/app/clientes' },
  { key: 'reviews', label: 'Opiniones', icon: 'reviews', href: '/app/opiniones' },
  { key: 'verification', label: 'Sello', icon: 'verified_user', href: '/app/sello' },
  { key: 'analytics', label: 'Analítica', icon: 'monitoring', href: '/app/analytics' },
  {
    key: 'membership',
    label: 'Plan y facturación',
    icon: 'workspace_premium',
    href: '/app/facturacion',
  },
  { key: 'users', label: 'Equipo y configuración', icon: 'settings', href: '/app/configuracion' },
  { key: 'cases', label: 'Casos', icon: 'policy', href: '/app/casos' },
  { key: 'support', label: 'Soporte', icon: 'support_agent', href: '/app/soporte' },
];

const ADMIN_NAV: NavItem[] = [
  { key: 'overview', label: 'Resumen', icon: 'dashboard', href: '/app' },
  {
    key: 'adminOrgs',
    label: 'Empresas',
    icon: 'storefront',
    href: '/admin?tab=organizations',
  },
  { key: 'adminUsers', label: 'Usuarios', icon: 'group', href: '/admin?tab=users' },
  { key: 'adminReviews', label: 'Reseñas', icon: 'gavel', href: '/admin/reviews' },
  { key: 'adminCases', label: 'Casos', icon: 'policy', href: '/admin/casos' },
  { key: 'adminBilling', label: 'Membresías', icon: 'payments', href: '/admin/suscripciones' },
  { key: 'adminConfig', label: 'Configuración', icon: 'settings', href: '/admin/configuracion' },
  {
    key: 'adminVerifications',
    label: 'Verificaciones',
    icon: 'fact_check',
    href: '/admin/verificaciones',
  },
  {
    key: 'adminCertifications',
    label: 'Certificaciones',
    icon: 'workspace_premium',
    href: '/admin/certificaciones',
  },
  {
    key: 'adminInquiries',
    label: 'Solicitudes',
    icon: 'mark_email_unread',
    href: '/admin/solicitudes',
  },
  {
    key: 'adminPrivacy',
    label: 'Privacidad',
    icon: 'shield_person',
    href: '/admin/privacidad',
  },
  { key: 'adminSupport', label: 'Soporte', icon: 'support_agent', href: '/admin/soporte' },
  { key: 'profileEdit', label: 'Mi cuenta', icon: 'account_circle', href: '/app/perfil/cuenta' },
  {
    key: 'security',
    label: 'Seguridad',
    icon: 'shield_lock',
    href: '/app/configuracion/seguridad',
  },
];

const SUPPORT_NAV: NavItem[] = [
  { key: 'adminSupport', label: 'Soporte', icon: 'support_agent', href: '/admin/soporte' },
  { key: 'profileEdit', label: 'Mi cuenta', icon: 'account_circle', href: '/app/perfil/cuenta' },
  {
    key: 'security',
    label: 'Seguridad',
    icon: 'shield_lock',
    href: '/app/configuracion/seguridad',
  },
];

const VERIFIER_NAV: NavItem[] = [
  {
    key: 'adminVerifications',
    label: 'Verificaciones',
    icon: 'fact_check',
    href: '/admin/verificaciones',
  },
  {
    key: 'adminCertifications',
    label: 'Certificaciones',
    icon: 'workspace_premium',
    href: '/admin/certificaciones',
  },
  { key: 'profileEdit', label: 'Mi cuenta', icon: 'account_circle', href: '/app/perfil/cuenta' },
];

/** Secciones que sigue viendo una empresa suspendida (la API bloquea el resto). */
const SUSPENDED_KEYS: NavKey[] = ['membership', 'support', 'profileEdit', 'security'];

const SIDEBAR_STORAGE_KEY = 'fiverten.sidebar.collapsed';

export default function DashboardShell({
  active,
  title,
  subtitle,
  userName,
  userEmail,
  userInitials,
  children,
}: DashboardShellProps) {
  const router = useRouter();
  const {
    user,
    organization,
    role,
    isAuthenticated,
    isLoading,
    isSuperAdmin,
    isSupportAgent,
    isVerifier,
    logout,
  } = useAuth();
  const [signingOut, setSigningOut] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const userMenuRef = useRef<HTMLDivElement>(null);

  // El estado de la barra en escritorio se recuerda entre visitas.
  useEffect(() => {
    setSidebarCollapsed(window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === '1');
  }, []);

  function toggleSidebar() {
    setSidebarCollapsed((current) => {
      const next = !current;
      window.localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? '1' : '0');
      return next;
    });
  }

  // Escape cierra el menú móvil.
  useEffect(() => {
    if (!mobileOpen) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') setMobileOpen(false);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileOpen]);

  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      router.replace('/login');
    }
  }, [isLoading, isAuthenticated, router]);

  useEffect(() => {
    if (!userMenuOpen) return;
    function handleClick(event: MouseEvent) {
      if (userMenuRef.current && !userMenuRef.current.contains(event.target as Node)) {
        setUserMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, [userMenuOpen]);

  const fullName =
    userName ??
    (user
      ? [user.firstName, user.lastName].filter(Boolean).join(' ') || user.username || user.email
      : '');
  const initials =
    userInitials ??
    (user
      ? (
          [user.firstName?.[0], user.lastName?.[0]].filter(Boolean).join('') || user.email[0]
        ).toUpperCase()
      : '');
  const email = userEmail ?? user?.email ?? '';
  const roleLabel =
    role === null && isSuperAdmin
      ? 'Administrador general'
      : role === null && isSupportAgent
        ? 'Soporte'
        : (ROLE_LABELS[role ?? ''] ?? (role || 'Consulta'));
  const company = organization?.tradeName ?? (isSuperAdmin ? 'FIVERTEN' : 'Sin organización');

  async function onLogout() {
    setSigningOut(true);
    setUserMenuOpen(false);
    await logout();
    router.replace('/login');
  }

  if (isLoading || !user) {
    return (
      <div className="flex-1 flex items-center justify-center bg-slate-50">
        <div className="flex items-center gap-3 text-sm text-slate-500">Cargando panel…</div>
      </div>
    );
  }

  const visibleNav = isSuperAdmin
    ? ADMIN_NAV
    : isVerifier
      ? VERIFIER_NAV
      : isSupportAgent
        ? SUPPORT_NAV
        : TENANT_NAV;
  const isStaff = isSuperAdmin || isVerifier || isSupportAgent;
  const suspended = !isStaff && Boolean(organization?.isSuspended);
  const navItems = suspended
    ? visibleNav.filter((item) => SUSPENDED_KEYS.includes(item.key))
    : visibleNav;

  return (
    <div className="flex-1 flex min-h-screen bg-slate-50 text-slate-900">
      {mobileOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-900/40 backdrop-blur-sm lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      <aside
        className={`fixed bottom-0 left-0 top-0 z-40 flex w-64 shrink-0 flex-col bg-[#10161C] text-slate-300 transition-transform duration-300 lg:sticky lg:inset-auto lg:top-0 lg:h-screen lg:translate-x-0 ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        } ${sidebarCollapsed ? 'lg:hidden' : ''}`}
      >
        <div className="flex shrink-0 items-center justify-between px-6 pt-6 pb-5">
          <Image
            src="/logo-fiverten.png"
            alt="FIVERTEN"
            width={2000}
            height={347}
            className="h-8 w-auto"
          />
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={toggleSidebar}
              aria-label="Ocultar menú"
              title="Ocultar menú"
              className="hidden rounded-md p-1 text-slate-400 transition hover:bg-white/10 hover:text-white lg:inline-flex"
            >
              <span className="material-symbols-outlined text-[20px]">left_panel_close</span>
            </button>
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Cerrar menú"
              className="text-slate-400 transition hover:text-white lg:hidden"
            >
              <span className="material-symbols-outlined text-[22px]">close</span>
            </button>
          </div>
        </div>

        <div className="mx-4 shrink-0 rounded-xl border border-white/10 bg-white/5 p-4">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-sm font-bold text-white">
              {initials}
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-white">{company}</p>
              <p className="truncate text-xs text-slate-400">
                {organization?.publicId ?? roleLabel}
              </p>
            </div>
          </div>
        </div>

        <nav className="mt-6 min-h-0 flex-1 space-y-1 overflow-y-auto px-3">
          {navItems.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => {
                setMobileOpen(false);
                router.push(item.href);
              }}
              className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition ${
                active === item.key || (active === 'security' && item.key === 'users')
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-400 hover:bg-white/5 hover:text-white'
              }`}
            >
              <span className="material-symbols-outlined text-[20px]">{item.icon}</span>
              {item.label}
            </button>
          ))}
        </nav>

        <div className="shrink-0 px-4 pb-6">
          <button
            type="button"
            onClick={onLogout}
            disabled={signingOut}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-slate-400 transition hover:bg-white/5 hover:text-white disabled:opacity-60"
          >
            <span className="material-symbols-outlined text-[20px]">logout</span>
            {signingOut ? 'Saliendo…' : 'Cerrar sesión'}
          </button>
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-slate-200 bg-white/85 px-4 py-3 backdrop-blur sm:px-6 sm:py-4">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Mostrar u ocultar menú"
              className="shrink-0 rounded-lg border border-slate-200 bg-white p-2 text-slate-500 transition hover:text-slate-900 lg:hidden"
            >
              <span className="material-symbols-outlined text-[20px]">menu</span>
            </button>
            {sidebarCollapsed && (
              <button
                type="button"
                onClick={toggleSidebar}
                aria-label="Mostrar menú"
                title="Mostrar menú"
                className="hidden shrink-0 rounded-lg border border-slate-200 bg-white p-2 text-slate-500 transition hover:text-slate-900 lg:inline-flex"
              >
                <span className="material-symbols-outlined text-[20px]">left_panel_open</span>
              </button>
            )}
            <div className="min-w-0">
              <h1 className="truncate text-lg font-bold text-slate-900">{title}</h1>
              {subtitle && <p className="truncate text-xs text-slate-500">{subtitle}</p>}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {!isSuperAdmin && organization && <NotificationBell />}
            <div className="relative" ref={userMenuRef}>
              <button
                type="button"
                onClick={() => setUserMenuOpen((value) => !value)}
                aria-haspopup="menu"
                aria-expanded={userMenuOpen}
                aria-label="Menú de usuario"
                className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white py-1.5 pl-1.5 pr-2 transition hover:border-slate-300"
              >
                <span className="flex h-8 w-8 items-center justify-center rounded-md bg-slate-900 text-xs font-bold text-white">
                  {initials}
                </span>
                <div className="hidden text-left leading-tight sm:block">
                  <p className="max-w-[140px] truncate text-sm font-semibold text-slate-900">
                    {fullName}
                  </p>
                  <p className="text-[11px] text-slate-500">{roleLabel}</p>
                </div>
                <span className="material-symbols-outlined text-[18px] text-slate-400">
                  expand_more
                </span>
              </button>
              {userMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 top-full z-20 mt-2 w-60 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-lg"
                >
                  <div className="border-b border-slate-100 px-4 py-3">
                    <p className="truncate text-sm font-semibold text-slate-900">{fullName}</p>
                    <p className="truncate text-xs text-slate-500">{email}</p>
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setUserMenuOpen(false);
                      router.push('/app/perfil/cuenta');
                    }}
                    className="flex w-full items-center gap-3 px-4 py-3 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
                  >
                    <span className="material-symbols-outlined text-[20px] text-slate-500">
                      account_circle
                    </span>
                    Mi perfil
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setUserMenuOpen(false);
                      router.push('/app/configuracion/seguridad');
                    }}
                    className="flex w-full items-center gap-3 px-4 py-3 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
                  >
                    <span className="material-symbols-outlined text-[20px] text-slate-500">
                      shield_lock
                    </span>
                    Seguridad de la cuenta
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={onLogout}
                    disabled={signingOut}
                    className="flex w-full items-center gap-3 px-4 py-3 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
                  >
                    <span className="material-symbols-outlined text-[20px] text-slate-500">
                      logout
                    </span>
                    {signingOut ? 'Saliendo…' : 'Cerrar sesión'}
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="min-w-0 flex-1 px-4 py-5 sm:px-6 sm:py-6">
          {suspended && (
            <div className="mx-auto mb-5 max-w-3xl">
              <Alert tone="error">
                Tu empresa está suspendida: su perfil y su sello no están activos. Solo puedes usar
                Plan y facturación y Soporte. Escríbenos desde Soporte para reactivarla.
              </Alert>
            </div>
          )}
          {suspended && !SUSPENDED_KEYS.includes(active) ? null : children}
        </main>
      </div>
    </div>
  );
}
