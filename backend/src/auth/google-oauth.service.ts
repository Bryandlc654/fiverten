import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'crypto';

// ============================================================================
// Inicio de sesión con Google (OpenID Connect, flujo "authorization code" con
// PKCE). Sin SDK: solo fetch. Variables de entorno:
//   GOOGLE_CLIENT_ID        Client ID del cliente OAuth "Web application"
//   GOOGLE_CLIENT_SECRET    Client secret (solo en el backend)
//   GOOGLE_REDIRECT_URI     https://<api>/api/auth/google/callback
// ============================================================================

const AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);

export interface GoogleProfile {
  sub: string;
  email: string;
  emailVerified: boolean;
  firstName: string | null;
  lastName: string | null;
  picture: string | null;
}

/** Error del flujo con un código corto que el frontend traduce a un mensaje. */
export class GoogleAuthError extends Error {
  constructor(
    readonly code: string,
    message?: string,
  ) {
    super(message ?? code);
  }
}

function base64Url(buffer: Buffer): string {
  return buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

@Injectable()
export class GoogleOAuthService {
  private readonly logger = new Logger(GoogleOAuthService.name);

  constructor(private readonly config: ConfigService) {}

  get enabled(): boolean {
    return Boolean(this.clientId && this.clientSecret);
  }

  private get clientId(): string {
    return (this.config.get<string>('GOOGLE_CLIENT_ID') ?? '').trim();
  }

  private get clientSecret(): string {
    return (this.config.get<string>('GOOGLE_CLIENT_SECRET') ?? '').trim();
  }

  get redirectUri(): string {
    const explicit = (this.config.get<string>('GOOGLE_REDIRECT_URI') ?? '').trim();
    if (explicit) return explicit;
    const port = this.config.get<string>('PORT') ?? '4000';
    return `http://localhost:${port}/api/auth/google/callback`;
  }

  /** Valores de un solo uso para un intento de login (state, nonce y PKCE). */
  createAttempt() {
    const verifier = base64Url(randomBytes(48));
    return {
      state: base64Url(randomBytes(24)),
      nonce: base64Url(randomBytes(24)),
      verifier,
      challenge: base64Url(createHash('sha256').update(verifier).digest()),
    };
  }

  authorizationUrl(input: { state: string; nonce: string; challenge: string }): string {
    const params = new URLSearchParams({
      client_id: this.clientId,
      redirect_uri: this.redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state: input.state,
      nonce: input.nonce,
      code_challenge: input.challenge,
      code_challenge_method: 'S256',
      prompt: 'select_account',
      access_type: 'online',
    });
    return `${AUTHORIZE_URL}?${params.toString()}`;
  }

  /** Canjea el código por tokens y devuelve el perfil validado del id_token. */
  async exchangeCode(code: string, verifier: string, nonce: string): Promise<GoogleProfile> {
    let response: Response;
    try {
      response = await fetch(TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: this.clientId,
          client_secret: this.clientSecret,
          redirect_uri: this.redirectUri,
          grant_type: 'authorization_code',
          code_verifier: verifier,
        }).toString(),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      this.logger.error(`Error de red con Google: ${String(error)}`);
      throw new GoogleAuthError('google_unavailable');
    }
    const data = (await response.json().catch(() => ({}))) as {
      id_token?: string;
      error?: string;
      error_description?: string;
    };
    if (!response.ok || !data.id_token) {
      this.logger.warn(
        `Google rechazó el canje del código (HTTP ${response.status}): ${data.error ?? '-'} ${data.error_description ?? ''}`,
      );
      throw new GoogleAuthError('exchange_failed');
    }
    return this.readIdToken(data.id_token, nonce);
  }

  /**
   * El id_token llega directamente del endpoint de tokens de Google por TLS y
   * autenticado con el client secret, así que (OIDC Core 3.1.3.7) basta con
   * validar sus claims; no hace falta verificar la firma con las JWKS.
   */
  private readIdToken(idToken: string, nonce: string): GoogleProfile {
    let claims: Record<string, unknown>;
    try {
      const payload = idToken.split('.')[1] ?? '';
      claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<
        string,
        unknown
      >;
    } catch {
      throw new GoogleAuthError('invalid_token');
    }
    const now = Math.floor(Date.now() / 1000);
    const aud = claims.aud;
    const audOk = Array.isArray(aud) ? aud.includes(this.clientId) : aud === this.clientId;
    if (
      !ISSUERS.has(String(claims.iss)) ||
      !audOk ||
      typeof claims.exp !== 'number' ||
      claims.exp < now - 60 ||
      claims.nonce !== nonce ||
      typeof claims.sub !== 'string' ||
      typeof claims.email !== 'string'
    ) {
      throw new GoogleAuthError('invalid_token');
    }
    const text = (value: unknown, max: number) =>
      typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null;
    return {
      sub: claims.sub,
      email: claims.email.trim().toLowerCase(),
      emailVerified: claims.email_verified === true || claims.email_verified === 'true',
      firstName: text(claims.given_name, 100),
      lastName: text(claims.family_name, 100),
      picture: text(claims.picture, 500),
    };
  }
}
