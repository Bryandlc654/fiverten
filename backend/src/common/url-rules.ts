import { ValidateBy, type ValidationOptions } from 'class-validator';

/**
 * Reglas para las URL que una empresa o usuario guarda en su perfil y que luego
 * se pintan como enlaces o imágenes en páginas públicas.
 */

/** Ruta de los archivos privados servidos por la propia API. */
const PRIVATE_MEDIA_PREFIX = '/api/media/files/';

function publicMediaBase(): string {
  return (process.env.R2_PUBLIC_BASE_URL ?? '').replace(/\/+$/, '');
}

/** Una URL de nuestro almacenamiento de medios (CloudFront/R2 o /api/media/files/). */
export function isOwnMediaUrl(value: string): boolean {
  if (value.startsWith(PRIVATE_MEDIA_PREFIX)) {
    return /^\/api\/media\/files\/[A-Za-z0-9-]+$/.test(value);
  }
  const base = publicMediaBase();
  return Boolean(base) && value.startsWith(`${base}/`) && !/\s/.test(value);
}

/** http(s) con host; sin esquema se admite (example.com) y se trata como https. */
export function isWebsiteUrl(value: string): boolean {
  const candidate = /^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`;
  try {
    const url = new URL(candidate);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname.includes('.');
  } catch {
    return false;
  }
}

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

const empty = (value: unknown) => value === null || value === undefined || value === '';

/** Web de la empresa: solo http(s). */
export function IsWebsite(options?: ValidationOptions) {
  return ValidateBy(
    {
      name: 'isWebsite',
      validator: {
        validate: (value) => empty(value) || (typeof value === 'string' && isWebsiteUrl(value.trim())),
        defaultMessage: () => 'El sitio web debe ser una dirección http o https válida',
      },
    },
    options,
  );
}

/** Logo, portada o foto: solo imágenes subidas a nuestro almacenamiento. */
export function IsOwnMediaUrl(options?: ValidationOptions) {
  return ValidateBy(
    {
      name: 'isOwnMediaUrl',
      validator: {
        validate: (value) => empty(value) || (typeof value === 'string' && isOwnMediaUrl(value)),
        defaultMessage: () => 'La imagen debe subirse desde FIVERTEN',
      },
    },
    options,
  );
}

/** Presentación: archivo propio o un enlace https (YouTube, Vimeo, MP4 o imagen). */
export function IsPresentationUrl(options?: ValidationOptions) {
  return ValidateBy(
    {
      name: 'isPresentationUrl',
      validator: {
        validate: (value) =>
          empty(value) ||
          (typeof value === 'string' && (isOwnMediaUrl(value) || isHttpsUrl(value))),
        defaultMessage: () => 'La presentación debe ser un enlace https o un archivo subido',
      },
    },
    options,
  );
}

/** Convierte '' en null para que vaciar un campo lo borre. */
export function emptyToNull<T extends Record<string, unknown>>(data: T, keys: (keyof T)[]): T {
  const result = { ...data };
  for (const key of keys) {
    const value = result[key];
    if (typeof value === 'string' && value.trim() === '') {
      result[key] = null as T[keyof T];
    }
  }
  return result;
}
