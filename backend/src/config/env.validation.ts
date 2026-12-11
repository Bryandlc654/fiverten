// ============================================================================
// Validacion de variables de entorno al arranque.
// Falla rapido si faltan valores obligatorios o si en produccion se usan
// secretos por defecto (placeholder) o contrasenas de base de datos debiles.
// ============================================================================

const DEFAULT_JWT_MARKERS = [/change-?me/i, /placeholder/i, /^secret$/i, /^test-access-secret$/i];

const DEFAULT_DB_CREDENTIALS = [
  /postgres:postgres@/i,
  /fiverten_app:fiverten_app@/i,
  /:CHANGE_ME/i,
];

const NUMERIC_KEYS = [
  'PORT',
  'JWT_REFRESH_TTL_DAYS',
  'MAX_FAILED_LOGINS',
  'LOCK_MINUTES',
  'EMAIL_VERIFICATION_TTL_HOURS',
  'PASSWORD_RESET_TTL_MINUTES',
  'INVITATION_TTL_HOURS',
  'REVIEW_REQUEST_TTL_DAYS',
];

const BOOLEAN_KEYS = ['DB_RLS_ENABLED', 'REQUIRE_EMAIL_VERIFICATION'];

export function validateEnvironment(config: Record<string, unknown>): Record<string, unknown> {
  const errors: string[] = [];
  const nodeEnv = String(config.NODE_ENV ?? 'development');
  const isProduction = nodeEnv === 'production';

  const accessSecret = String(config.JWT_ACCESS_SECRET ?? '');
  if (!accessSecret) {
    errors.push('JWT_ACCESS_SECRET es obligatorio');
  }

  if (isProduction) {
    const looksDefault =
      accessSecret.length < 32 || DEFAULT_JWT_MARKERS.some((marker) => marker.test(accessSecret));
    if (looksDefault) {
      errors.push(
        'JWT_ACCESS_SECRET debe ser un secreto fuerte (>=32 caracteres, sin placeholders) en produccion',
      );
    }

    for (const key of ['DATABASE_URL', 'APP_DATABASE_URL']) {
      const url = String(config[key] ?? '');
      if (url && DEFAULT_DB_CREDENTIALS.some((marker) => marker.test(url))) {
        errors.push(`${key} usa credenciales por defecto; configura una contrasena fuerte`);
      }
    }

    const rlsEnabled = String(config.DB_RLS_ENABLED ?? '').toLowerCase() === 'true';
    if (!rlsEnabled) {
      errors.push('DB_RLS_ENABLED debe ser true en produccion (aislamiento multi-tenant)');
    } else {
      // Con RLS activo Prisma se conecta con el rol de aplicacion, no con el
      // propietario. Si falta esta URL el arranque falla con un error de auth.
      const appUrl = String(config.APP_DATABASE_URL ?? '');
      if (!appUrl) {
        errors.push(
          'APP_DATABASE_URL es obligatorio con DB_RLS_ENABLED=true (rol fiverten_app con usuario y contrasena)',
        );
      } else {
        try {
          const parsed = new URL(appUrl);
          if (!parsed.username || !parsed.password) {
            errors.push(
              'APP_DATABASE_URL debe incluir usuario y contrasena del rol de aplicacion (ej. fiverten_app:<APP_DB_PASSWORD>)',
            );
          }
        } catch {
          errors.push('APP_DATABASE_URL no es una URL de conexion valida');
        }
      }
    }
  }

  // PayPal: opcional, pero si se configura debe estar completo.
  const paypalEnv = String(config.PAYPAL_ENV ?? '').toLowerCase();
  if (paypalEnv && !['sandbox', 'live'].includes(paypalEnv)) {
    errors.push('PAYPAL_ENV debe ser sandbox o live');
  }
  const paypalId = String(config.PAYPAL_CLIENT_ID ?? '').trim();
  const paypalSecret = String(config.PAYPAL_CLIENT_SECRET ?? '').trim();
  if (Boolean(paypalId) !== Boolean(paypalSecret)) {
    errors.push('PAYPAL_CLIENT_ID y PAYPAL_CLIENT_SECRET deben definirse juntos');
  }
  if (isProduction && paypalId && !String(config.PAYPAL_WEBHOOK_ID ?? '').trim()) {
    errors.push('PAYPAL_WEBHOOK_ID es obligatorio en produccion si PayPal esta configurado');
  }

  // Google: opcional, pero si se configura debe estar completo.
  const googleId = String(config.GOOGLE_CLIENT_ID ?? '').trim();
  const googleSecret = String(config.GOOGLE_CLIENT_SECRET ?? '').trim();
  if (Boolean(googleId) !== Boolean(googleSecret)) {
    errors.push('GOOGLE_CLIENT_ID y GOOGLE_CLIENT_SECRET deben definirse juntos');
  }
  const googleRedirect = String(config.GOOGLE_REDIRECT_URI ?? '').trim();
  if (googleRedirect) {
    try {
      const url = new URL(googleRedirect);
      if (isProduction && url.protocol !== 'https:') {
        errors.push('GOOGLE_REDIRECT_URI debe usar https en produccion');
      }
    } catch {
      errors.push('GOOGLE_REDIRECT_URI no es una URL valida');
    }
  } else if (isProduction && googleId) {
    errors.push('GOOGLE_REDIRECT_URI es obligatorio en produccion si Google esta configurado');
  }

  for (const key of NUMERIC_KEYS) {
    const value = config[key];
    if (value !== undefined && value !== '' && Number.isNaN(Number(value))) {
      errors.push(`${key} debe ser numerico`);
    }
  }

  for (const key of BOOLEAN_KEYS) {
    const value = config[key];
    if (value === undefined || value === '') continue;
    if (!['true', 'false', '1', '0'].includes(String(value).toLowerCase())) {
      errors.push(`${key} debe ser true o false`);
    }
  }

  if (errors.length > 0) {
    throw new Error(`Configuracion de entorno invalida:\n- ${errors.join('\n- ')}`);
  }

  return config;
}
