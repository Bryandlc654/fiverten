import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { GoogleOAuthService, type GoogleProfile } from '../src/auth/google-oauth.service';
import { MailService } from '../src/mail/mail.service';
import { PrismaService } from '../src/prisma/prisma.service';

const AUTH = '/api/auth';
const PASSWORD = 'Secret1234';

// Se prueba todo nuestro flujo (state, PKCE, cookies, alta, vinculación, 2FA);
// solo se simula el canje del código con Google.
describe('FIVERTEN inicio de sesión con Google (e2e)', () => {
  type HttpAgent = ReturnType<typeof request>;
  let app: INestApplication;
  let prisma: PrismaService;
  let http: () => HttpAgent;
  let profile: GoogleProfile;

  function googleProfile(overrides: Partial<GoogleProfile> = {}): GoogleProfile {
    return {
      sub: `sub-${Math.random().toString(36).slice(2)}`,
      email: `g${Date.now()}${Math.floor(Math.random() * 1000)}@gmail.test`,
      emailVerified: true,
      firstName: 'Ana',
      lastName: 'García',
      picture: 'https://lh3.googleusercontent.com/a/foto',
      ...overrides,
    };
  }

  /** Recorre start -> (Google) -> callback y devuelve la redirección final. */
  async function googleRoundTrip(params = 'mode=login') {
    const start = await http().get(`${AUTH}/google/start?${params}`).expect(302);
    const location = new URL(start.headers.location as string);
    expect(location.host).toBe('accounts.google.com');
    expect(location.searchParams.get('code_challenge_method')).toBe('S256');
    const state = location.searchParams.get('state')!;
    const cookie = (start.headers['set-cookie'] as unknown as string[]).find((c) =>
      c.startsWith('fiverten_google_oauth='),
    )!;
    const callback = await http()
      .get(`${AUTH}/google/callback?code=codigo-de-prueba&state=${encodeURIComponent(state)}`)
      .set('Cookie', cookie.split(';')[0])
      .expect(302);
    const target = new URL(callback.headers.location as string);
    const fragment = new URLSearchParams(target.hash.slice(1));
    return {
      target,
      fragment,
      cookies: (callback.headers['set-cookie'] as unknown as string[] | undefined) ?? [],
    };
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.listen(0);
    prisma = app.get(PrismaService);
    http = () => request(app.getHttpServer());
    const mail = app.get(MailService);
    jest.spyOn(mail, 'sendEmailVerification').mockResolvedValue(undefined);

    jest.spyOn(GoogleOAuthService.prototype, 'enabled', 'get').mockReturnValue(true);
    jest
      .spyOn(GoogleOAuthService.prototype, 'exchangeCode')
      .mockImplementation(async () => profile);

    await prisma.$executeRawUnsafe(
      'TRUNCATE TABLE "organizations","users","roles","permissions","role_permissions","organization_memberships","organization_invitations","sessions","refresh_tokens","email_verifications","password_reset_tokens","auth_attempts","plans","subscriptions","subscription_events","payments" RESTART IDENTITY CASCADE',
    );
    await prisma.plan.create({ data: { code: 'free', name: 'Free' } });
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await app.close();
  });

  it('indica que Google está disponible', async () => {
    const response = await http().get(`${AUTH}/providers`).expect(200);
    expect(response.body).toEqual({ google: true });
  });

  it('rechaza la vuelta de Google sin el state correcto', async () => {
    const response = await http().get(`${AUTH}/google/callback?code=x&state=falso`).expect(302);
    expect(response.headers.location).toContain('/auth/google?error=invalid_state');
  });

  it('informa si el usuario cancela en Google', async () => {
    const response = await http().get(`${AUTH}/google/callback?error=access_denied`).expect(302);
    expect(response.headers.location).toContain('error=cancelled');
  });

  it('una cuenta nueva completa el alta con el nombre de la empresa', async () => {
    profile = googleProfile();
    const result = await googleRoundTrip('mode=register');
    expect(result.target.pathname).toBe('/auth/google');
    expect(result.target.searchParams.get('status')).toBe('signup');
    const ticket = result.fragment.get('ticket')!;
    expect(ticket).toBeTruthy();

    const created = await http()
      .post(`${AUTH}/google/complete`)
      .send({ ticket, companyName: 'Google SL' })
      .expect(201);
    expect(created.body.accessToken).toBeTruthy();
    expect(created.body.organization.tradeName).toBe('Google SL');
    expect(created.body.user.email).toBe(profile.email);

    const user = await prisma.user.findUniqueOrThrow({ where: { email: profile.email } });
    expect(user.googleSub).toBe(profile.sub);
    expect(user.emailVerifiedAt).not.toBeNull();
    expect(user.firstName).toBe('Ana');

    // El ticket no sirve para crear una segunda cuenta.
    await http()
      .post(`${AUTH}/google/complete`)
      .send({ ticket, companyName: 'Otra SL' })
      .expect(409);
  });

  it('una cuenta ya vinculada inicia sesión y conserva el destino', async () => {
    const result = await googleRoundTrip('mode=login&next=%2Fapp%2Fopiniones');
    expect(result.target.searchParams.get('status')).toBe('ok');
    expect(result.target.searchParams.get('next')).toBe('/app/opiniones');
    const refresh = result.cookies.find((c) => c.startsWith('fiverten_refresh='));
    expect(refresh).toBeTruthy();

    const session = await http()
      .post(`${AUTH}/refresh`)
      .set('Cookie', refresh!.split(';')[0])
      .expect(200);
    expect(session.body.user.email).toBe(profile.email);
  });

  it('no acepta destinos externos', async () => {
    const result = await googleRoundTrip('mode=login&next=%2F%2Fevil.example');
    expect(result.target.searchParams.get('status')).toBe('ok');
    expect(result.target.searchParams.get('next')).toBeNull();
  });

  it('vincula una cuenta existente e invalida la contraseña si el correo no estaba verificado', async () => {
    const email = 'previa@fiverten.test';
    await http()
      .post(`${AUTH}/register`)
      .send({ email, password: PASSWORD, companyName: 'Previa SL' })
      .expect(201);
    profile = googleProfile({ email });

    const result = await googleRoundTrip();
    expect(result.target.searchParams.get('status')).toBe('ok');
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(user.googleSub).toBe(profile.sub);
    expect(user.emailVerifiedAt).not.toBeNull();
    // Quien registró el correo sin verificarlo ya no puede entrar con esa contraseña.
    await http().post(`${AUTH}/login`).send({ email, password: PASSWORD }).expect(401);
  });

  it('pide el segundo factor si la cuenta tiene 2FA', async () => {
    await prisma.user.update({ where: { email: profile.email }, data: { mfaEnabled: true } });
    const result = await googleRoundTrip();
    expect(result.target.searchParams.get('status')).toBe('mfa');
    expect(result.fragment.get('mfa')).toBeTruthy();
    expect(result.cookies.some((c) => c.startsWith('fiverten_refresh='))).toBe(false);
    await prisma.user.update({ where: { email: profile.email }, data: { mfaEnabled: false } });
  });

  it('rechaza correos no verificados por Google', async () => {
    profile = googleProfile({ emailVerified: false });
    const result = await googleRoundTrip();
    expect(result.target.searchParams.get('error')).toBe('email_unverified');
  });

  it('rechaza un correo vinculado a otra cuenta de Google', async () => {
    profile = googleProfile({ email: 'previa@fiverten.test' });
    const result = await googleRoundTrip();
    expect(result.target.searchParams.get('error')).toBe('account_conflict');
  });

  it('no entra con una cuenta desactivada', async () => {
    const user = await prisma.user.findUniqueOrThrow({ where: { email: 'previa@fiverten.test' } });
    profile = googleProfile({ email: user.email, sub: user.googleSub! });
    await prisma.user.update({ where: { id: user.id }, data: { isActive: false } });
    const result = await googleRoundTrip();
    expect(result.target.searchParams.get('error')).toBe('inactive');
    await prisma.user.update({ where: { id: user.id }, data: { isActive: true } });
  });
});
