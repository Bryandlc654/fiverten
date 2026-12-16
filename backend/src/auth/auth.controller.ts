import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Throttle } from '@nestjs/throttler';
import type { CookieOptions, Request, Response } from 'express';
import { CurrentUser } from './decorators/current-user.decorator';
import { ChangePasswordDto } from './dto/change-password.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { GoogleSignupDto } from './dto/google-signup.dto';
import { LoginDto } from './dto/login.dto';
import { DisableMfaDto, EnableMfaDto, VerifyMfaLoginDto } from './dto/mfa.dto';
import { RegisterDto } from './dto/register.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { VerifyEmailDto } from './dto/verify-email.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { AuthService } from './auth.service';
import { GoogleAuthError, GoogleOAuthService } from './google-oauth.service';

interface AuthResult {
  accessToken: string | null;
  refreshToken: string | null;
  refreshExpiresAt: Date | null;
  [key: string]: unknown;
}

// Debe coincidir con SESSION_HINT_COOKIE en frontend/middleware.ts.
const SESSION_HINT_COOKIE = 'fiverten_session';
// Estado de un intento de login con Google (state, nonce, PKCE), firmado.
const GOOGLE_STATE_COOKIE = 'fiverten_google_oauth';
const GOOGLE_STATE_TTL_MS = 10 * 60 * 1000;

interface GoogleAttemptState {
  state: string;
  nonce: string;
  verifier: string;
  mode: 'login' | 'register';
  next: string;
}

/** Solo rutas internas como destino tras el login (evita redirecciones abiertas). */
function safeNext(value: unknown): string {
  const next = typeof value === 'string' ? value : '';
  if (!next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return '';
  return next.slice(0, 500);
}

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly config: ConfigService,
    private readonly google: GoogleOAuthService,
    private readonly jwt: JwtService,
  ) {}

  /** Proveedores de acceso disponibles (para mostrar u ocultar los botones). */
  @Get('providers')
  providers() {
    return { google: this.google.enabled };
  }

  // ---------------------------------------------------------------------------
  // Inicio de sesión con Google (redirecciones de navegador, no fetch)
  // ---------------------------------------------------------------------------
  @Get('google/start')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async googleStart(
    @Query('mode') mode: string | undefined,
    @Query('next') next: string | undefined,
    @Res() res: Response,
  ) {
    if (!this.google.enabled) {
      return res.redirect(this.googleResultUrl({ error: 'not_configured' }));
    }
    const attempt = this.google.createAttempt();
    const state: GoogleAttemptState = {
      state: attempt.state,
      nonce: attempt.nonce,
      verifier: attempt.verifier,
      mode: mode === 'register' ? 'register' : 'login',
      next: safeNext(next),
    };
    const signed = await this.jwt.signAsync(
      { ...state, purpose: 'google_oauth' },
      { secret: this.googleStateSecret, expiresIn: '10m' },
    );
    res.cookie(GOOGLE_STATE_COOKIE, signed, {
      ...this.cookieOptions(new Date(Date.now() + GOOGLE_STATE_TTL_MS)),
      // Debe viajar en la vuelta desde accounts.google.com (navegación entre sitios).
      sameSite: 'lax',
    });
    return res.redirect(this.google.authorizationUrl(attempt));
  }

  @Get('google/callback')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async googleCallback(@Req() req: Request, @Res() res: Response) {
    const query = req.query as Record<string, string | undefined>;
    const raw = req.cookies?.[GOOGLE_STATE_COOKIE] as string | undefined;
    res.clearCookie(GOOGLE_STATE_COOKIE, { ...this.clearCookieOptions(), sameSite: 'lax' });

    let attempt: GoogleAttemptState | null = null;
    try {
      const payload = raw
        ? await this.jwt.verifyAsync<GoogleAttemptState & { purpose?: string }>(raw, {
            secret: this.googleStateSecret,
          })
        : null;
      attempt = payload?.purpose === 'google_oauth' ? payload : null;
    } catch {
      attempt = null;
    }

    if (query.error) {
      // access_denied = el usuario canceló en la pantalla de Google.
      return res.redirect(
        this.googleResultUrl({
          error: query.error === 'access_denied' ? 'cancelled' : 'google_error',
          mode: attempt?.mode,
        }),
      );
    }
    if (!attempt || !query.state || query.state !== attempt.state || !query.code) {
      return res.redirect(this.googleResultUrl({ error: 'invalid_state', mode: attempt?.mode }));
    }

    try {
      const profile = await this.google.exchangeCode(query.code, attempt.verifier, attempt.nonce);
      const outcome = await this.auth.googleSignIn(profile, this.context(req));
      if (outcome.kind === 'session') {
        this.settle(res, outcome.result);
        return res.redirect(this.googleResultUrl({ status: 'ok', next: attempt.next }));
      }
      if (outcome.kind === 'mfa') {
        return res.redirect(
          this.googleResultUrl({ status: 'mfa', next: attempt.next }, { mfa: outcome.mfaToken }),
        );
      }
      return res.redirect(
        this.googleResultUrl(
          { status: 'signup', email: profile.email },
          { ticket: outcome.ticket },
        ),
      );
    } catch (error) {
      const code = error instanceof GoogleAuthError ? error.code : 'failed';
      return res.redirect(this.googleResultUrl({ error: code, mode: attempt.mode }));
    }
  }

  /** Alta de empresa tras volver de Google sin cuenta previa. */
  @Post('google/complete')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async googleComplete(
    @Body() dto: GoogleSignupDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.auth.completeGoogleSignup(dto.ticket, dto, this.context(req));
    return this.settle(res, result);
  }

  @Post('register')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async register(
    @Body() dto: RegisterDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.auth.register(dto, this.context(req));
    return this.settle(res, result);
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.auth.login(dto, this.context(req));
    return this.settle(res, result);
  }

  /** Segundo factor del login: canjea el reto + código TOTP por una sesión. */
  @Post('mfa/verify')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async verifyMfa(
    @Body() dto: VerifyMfaLoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.auth.verifyMfaLogin(dto.mfaToken, dto.code, this.context(req));
    return this.settle(res, result);
  }

  /** Inicia la configuración del 2FA: devuelve el secreto y la URL otpauth. */
  @Post('mfa/setup')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @UseGuards(JwtAuthGuard)
  setupMfa(@CurrentUser('userId') userId: string) {
    return this.auth.startMfa(userId);
  }

  @Post('mfa/enable')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseGuards(JwtAuthGuard)
  enableMfa(@CurrentUser('userId') userId: string, @Body() dto: EnableMfaDto) {
    return this.auth.enableMfa(userId, dto.code);
  }

  @Post('mfa/disable')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseGuards(JwtAuthGuard)
  disableMfa(
    @CurrentUser('userId') userId: string,
    @Body() dto: DisableMfaDto,
    @Req() req: Request,
  ) {
    return this.auth.disableMfa(userId, dto.password, dto.code, this.context(req));
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = req.cookies?.[this.cookieName] as string | undefined;
    try {
      const result = await this.auth.refresh(token, this.context(req));
      return this.settle(res, result);
    } catch (error) {
      // Sesión inválida: se borran las cookies para que el middleware del
      // frontend deje de considerar al navegador como autenticado.
      this.clearCookies(res);
      throw error;
    }
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = req.cookies?.[this.cookieName] as string | undefined;
    await this.auth.logout(token);
    this.clearCookies(res);
    return { success: true };
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  me(@CurrentUser('userId') userId: string) {
    return this.auth.me(userId);
  }

  @Patch('me')
  @UseGuards(JwtAuthGuard)
  updateProfile(@CurrentUser('userId') userId: string, @Body() dto: UpdateProfileDto) {
    return this.auth.updateProfile(userId, dto);
  }

  // ---------------------------------------------------------------------------
  // Verificación de correo electrónico
  // ---------------------------------------------------------------------------
  @Post('verify-email')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  verifyEmail(@Body() dto: VerifyEmailDto) {
    return this.auth.verifyEmail(dto.token);
  }

  @Post('verify-email/request')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @UseGuards(JwtAuthGuard)
  requestEmailVerification(@CurrentUser('userId') userId: string) {
    return this.auth.requestEmailVerification(userId);
  }

  // ---------------------------------------------------------------------------
  // Recuperación de contraseña
  // ---------------------------------------------------------------------------
  @Post('password/forgot')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  forgotPassword(@Body() dto: ForgotPasswordDto, @Req() req: Request) {
    return this.auth.forgotPassword(dto.email, this.context(req));
  }

  @Post('password/reset')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  resetPassword(@Body() dto: ResetPasswordDto, @Req() req: Request) {
    return this.auth.resetPassword(dto.token, dto.newPassword, this.context(req));
  }

  // ---------------------------------------------------------------------------
  // Gestión de sesiones
  // ---------------------------------------------------------------------------
  /** Cambio de contraseña con sesión iniciada: cierra el resto de sesiones. */
  @Post('password/change')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @UseGuards(JwtAuthGuard)
  changePassword(
    @CurrentUser('userId') userId: string,
    @CurrentUser('sessionId') sessionId: string | null,
    @Body() dto: ChangePasswordDto,
    @Req() req: Request,
  ) {
    return this.auth.changePassword(
      userId,
      sessionId,
      dto.currentPassword,
      dto.newPassword,
      this.context(req),
    );
  }

  @Get('sessions')
  @UseGuards(JwtAuthGuard)
  listSessions(
    @CurrentUser('userId') userId: string,
    @CurrentUser('sessionId') sessionId: string | null,
  ) {
    return this.auth.listSessions(userId, sessionId);
  }

  @Delete('sessions/:id')
  @UseGuards(JwtAuthGuard)
  revokeSession(@CurrentUser('userId') userId: string, @Param('id') sessionId: string) {
    return this.auth.revokeSession(userId, sessionId);
  }

  @Post('logout-all')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  logoutAll(@CurrentUser('userId') userId: string, @Res({ passthrough: true }) res: Response) {
    this.clearCookies(res);
    return this.auth.logoutAll(userId);
  }

  // ---------------------------------------------------------------------------
  private settle(res: Response, result: AuthResult) {
    const { refreshToken, refreshExpiresAt, ...publicResult } = result;
    // El registro con verificación de correo obligatoria no emite sesión.
    if (refreshToken && refreshExpiresAt) {
      res.cookie(this.cookieName, refreshToken, this.cookieOptions(refreshExpiresAt));
      // Indicador sin secretos con path "/" para que el middleware de Next pueda
      // saber si hay sesión (la cookie de refresh solo viaja a /api/auth).
      res.cookie(SESSION_HINT_COOKIE, '1', {
        ...this.cookieOptions(refreshExpiresAt),
        path: '/',
      });
    }
    return publicResult;
  }

  /**
   * URL de la página /auth/google del frontend. Los tokens de un solo uso van
   * en el fragmento (#) para que no lleguen a servidores ni a los logs.
   */
  private googleResultUrl(
    query: Record<string, string | undefined>,
    fragment?: Record<string, string>,
  ): string {
    const base = (this.config.get<string>('FRONTEND_URL') ?? 'http://localhost:3000').replace(
      /\/+$/,
      '',
    );
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) if (value) params.set(key, value);
    const hash = fragment ? `#${new URLSearchParams(fragment).toString()}` : '';
    return `${base}/auth/google?${params.toString()}${hash}`;
  }

  private get googleStateSecret(): string {
    return `${this.config.get<string>('JWT_ACCESS_SECRET') ?? ''}:google-oauth`;
  }

  private clearCookies(res: Response) {
    res.clearCookie(this.cookieName, this.clearCookieOptions());
    res.clearCookie(SESSION_HINT_COOKIE, { ...this.clearCookieOptions(), path: '/' });
  }

  private context(req: Request) {
    return {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    };
  }

  private get cookieName(): string {
    return this.config.get<string>('REFRESH_COOKIE_NAME') ?? 'fiverten_refresh';
  }

  private get cookiePath(): string {
    return this.config.get<string>('COOKIE_PATH') ?? '/api/auth';
  }

  private get isProduction(): boolean {
    return (this.config.get<string>('NODE_ENV') ?? 'development') === 'production';
  }

  private get sameSite(): CookieOptions['sameSite'] {
    const raw = (this.config.get<string>('COOKIE_SAMESITE') ?? 'lax').toLowerCase();
    return raw === 'strict' || raw === 'none' || raw === 'lax' ? raw : 'lax';
  }

  private resolveSecure(): boolean {
    const raw = this.config.get<string>('COOKIE_SECURE');
    if (raw !== undefined && raw !== '') {
      return raw === 'true' || raw === '1';
    }
    return this.isProduction;
  }

  private cookieOptions(expiresAt: Date): CookieOptions {
    const sameSite = this.sameSite;
    return {
      httpOnly: true,
      // SameSite=None exige Secure por especificacion.
      secure: sameSite === 'none' ? true : this.resolveSecure(),
      sameSite,
      path: this.cookiePath,
      expires: expiresAt,
    };
  }

  private clearCookieOptions(): CookieOptions {
    const sameSite = this.sameSite;
    return {
      httpOnly: true,
      secure: sameSite === 'none' ? true : this.resolveSecure(),
      sameSite,
      path: this.cookiePath,
    };
  }
}
