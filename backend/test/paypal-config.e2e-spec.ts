import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PAYPAL_SETTING_KEY, PaypalConfigService } from '../src/billing/paypal-config.service';
import { PaypalService } from '../src/billing/paypal.service';
import { MailService } from '../src/mail/mail.service';
import { PrismaService } from '../src/prisma/prisma.service';

const AUTH = '/api/auth';
const CONFIG = '/api/admin/billing/paypal';
const PASSWORD = 'Secret1234';
const CLIENT_ID = 'AClientIdDePrueba_123';
const SECRET = 'ESecretDePrueba-456789';
const WEBHOOK_ID = '8PT597110X687430L';

// Solo se simula la red hacia PayPal (fetch): el resto es el código real.
describe('FIVERTEN credenciales de PayPal en el panel (e2e)', () => {
  type HttpAgent = ReturnType<typeof request>;
  let app: INestApplication;
  let prisma: PrismaService;
  let http: () => HttpAgent;
  let adminToken: string;
  let companyToken: string;
  let calls: { url: string; authorization: string }[] = [];

  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const valid = {
    environment: 'sandbox',
    clientId: CLIENT_ID,
    clientSecret: SECRET,
    webhookId: WEBHOOK_ID,
    brandName: 'FIVERTEN',
  };
  const save = (body: Record<string, unknown>) =>
    http().put(CONFIG).set(bearer(adminToken)).send(body);

  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.listen(0);
    prisma = app.get(PrismaService);
    http = () => request(app.getHttpServer());
    jest.spyOn(app.get(MailService), 'sendEmailVerification').mockResolvedValue(undefined);

    jest.spyOn(global, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const authorization = (init?.headers as Record<string, string>).Authorization;
      calls.push({ url, authorization });
      if (url.endsWith('/v1/oauth2/token')) {
        const ok =
          authorization === `Basic ${Buffer.from(`${CLIENT_ID}:${SECRET}`).toString('base64')}`;
        return ok
          ? json(200, { access_token: 'token-ok', expires_in: 3600 })
          : json(401, { error: 'invalid_client' });
      }
      if (url.endsWith(`/v1/notifications/webhooks/${WEBHOOK_ID}`)) {
        return json(200, { id: WEBHOOK_ID });
      }
      if (url.endsWith('/v2/checkout/orders/ORDER1')) return json(200, { id: 'ORDER1' });
      return json(404, { name: 'INVALID_RESOURCE_ID' });
    });

    await prisma.$executeRawUnsafe(
      'TRUNCATE TABLE "organizations","users","roles","permissions","role_permissions","organization_memberships","sessions","refresh_tokens","auth_attempts" RESTART IDENTITY CASCADE',
    );
    await prisma.platformSetting.deleteMany({ where: { key: PAYPAL_SETTING_KEY } });

    const company = await http()
      .post(`${AUTH}/register`)
      .send({ email: 'pp-company@fiverten.test', password: PASSWORD, companyName: 'PP Company' })
      .expect(201);
    companyToken = company.body.accessToken as string;
    await http()
      .post(`${AUTH}/register`)
      .send({ email: 'pp-admin@fiverten.test', password: PASSWORD, companyName: 'PP Admin' })
      .expect(201);
    await prisma.user.update({
      where: { email: 'pp-admin@fiverten.test' },
      data: { isSuperAdmin: true, isFivertenStaff: true },
    });
    const login = await http()
      .post(`${AUTH}/login`)
      .send({ email: 'pp-admin@fiverten.test', password: PASSWORD })
      .expect(200);
    adminToken = login.body.accessToken as string;
  });

  beforeEach(() => {
    calls = [];
  });

  afterAll(async () => {
    await prisma.platformSetting.deleteMany({ where: { key: PAYPAL_SETTING_KEY } });
    jest.restoreAllMocks();
    await app.close();
  });

  it('solo el super admin puede ver o cambiar las credenciales', async () => {
    await http().get(CONFIG).expect(401);
    await http().get(CONFIG).set(bearer(companyToken)).expect(403);
    await http().put(CONFIG).set(bearer(companyToken)).send(valid).expect(403);
    await http().delete(CONFIG).set(bearer(companyToken)).expect(403);
  });

  it('empieza sin configurar', async () => {
    const response = await http().get(CONFIG).set(bearer(adminToken)).expect(200);
    expect(response.body).toMatchObject({ source: 'none', enabled: false, hasSecret: false });
  });

  it('rechaza credenciales o webhook que PayPal no reconoce y no guarda nada', async () => {
    const badSecret = await save({ ...valid, clientSecret: 'OtroSecretoErroneo' }).expect(400);
    expect(badSecret.body.message).toContain('Client ID o el Secret');
    const badWebhook = await save({ ...valid, webhookId: 'NOEXISTE123' }).expect(400);
    expect(badWebhook.body.message).toContain('Webhook ID');
    await save({ ...valid, clientSecret: '' }).expect(400);
    await save({ ...valid, environment: 'live', webhookId: '' }).expect(400);
    await save({ ...valid, environment: 'otro' }).expect(400);
    expect(await prisma.platformSetting.count({ where: { key: PAYPAL_SETTING_KEY } })).toBe(0);
  });

  it('guarda cifrado, no devuelve el secreto y activa el pago al momento', async () => {
    const response = await save({ ...valid, clientId: `  ${CLIENT_ID} ` }).expect(200);
    expect(response.body).toMatchObject({
      source: 'panel',
      enabled: true,
      hasSecret: true,
      environment: 'sandbox',
      clientId: CLIENT_ID,
      webhookId: WEBHOOK_ID,
    });
    expect(JSON.stringify(response.body)).not.toContain(SECRET);

    const row = await prisma.platformSetting.findUniqueOrThrow({
      where: { key: PAYPAL_SETTING_KEY },
    });
    expect(JSON.stringify(row)).not.toContain(SECRET);
    expect(row.updatedBy).toBeTruthy();

    const subscription = await http()
      .get('/api/organizations/me/subscription')
      .set(bearer(companyToken))
      .expect(200);
    expect(subscription.body.checkout).toEqual({
      provider: 'paypal',
      enabled: true,
      environment: 'sandbox',
    });

    // Las llamadas de pago usan las credenciales del panel.
    calls = [];
    await app.get(PaypalService).getOrder('ORDER1');
    expect(calls.map((call) => call.url)).toEqual([
      'https://api-m.sandbox.paypal.com/v1/oauth2/token',
      'https://api-m.sandbox.paypal.com/v2/checkout/orders/ORDER1',
    ]);
  });

  it('no aparece en los ajustes generales ni se puede pisar desde ellos', async () => {
    const list = await http().get('/api/admin/settings').set(bearer(adminToken)).expect(200);
    expect(JSON.stringify(list.body)).not.toContain(PAYPAL_SETTING_KEY);
    await http()
      .patch('/api/admin/settings')
      .set(bearer(adminToken))
      .send({ settings: { [PAYPAL_SETTING_KEY]: { clientId: 'x' } } });
    const config = await http().get(CONFIG).set(bearer(adminToken)).expect(200);
    expect(config.body.clientId).toBe(CLIENT_ID);
  });

  it('conserva el secreto si se deja vacío, salvo que cambie la app o el entorno', async () => {
    const kept = await save({ ...valid, clientSecret: '', brandName: 'Otra marca' }).expect(200);
    expect(kept.body).toMatchObject({ brandName: 'Otra marca', enabled: true });
    expect((await app.get(PaypalConfigService).current()).clientSecret).toBe(SECRET);

    await save({ ...valid, clientSecret: '', clientId: 'OtroClientId_99' }).expect(400);
    await save({ ...valid, clientSecret: '', environment: 'live' }).expect(400);
  });

  it('al pasar a Live usa la API real y un token nuevo', async () => {
    await save({ ...valid, environment: 'live' }).expect(200);
    calls = [];
    await app.get(PaypalService).getOrder('ORDER1');
    expect(calls.map((call) => call.url)).toEqual([
      'https://api-m.paypal.com/v1/oauth2/token',
      'https://api-m.paypal.com/v2/checkout/orders/ORDER1',
    ]);
  });

  it('se desactiva si el secreto no se puede descifrar', async () => {
    const previous = process.env.MFA_ENCRYPTION_KEY;
    await save(valid).expect(200);
    process.env.MFA_ENCRYPTION_KEY = 'otra-clave-distinta';
    try {
      // Instancia nueva (sin caché), como tras reiniciar la API con otra clave.
      const restarted = new PaypalConfigService(prisma, app.get(ConfigService));
      expect(await restarted.current()).toMatchObject({ source: 'panel', clientSecret: '' });
      expect(await new PaypalService(restarted).isEnabled()).toBe(false);
    } finally {
      if (previous === undefined) delete process.env.MFA_ENCRYPTION_KEY;
      else process.env.MFA_ENCRYPTION_KEY = previous;
    }
  });

  it('al quitarlas el pago vuelve a estar desactivado', async () => {
    const response = await http().delete(CONFIG).set(bearer(adminToken)).expect(200);
    expect(response.body).toMatchObject({ source: 'none', enabled: false });
  });
});
