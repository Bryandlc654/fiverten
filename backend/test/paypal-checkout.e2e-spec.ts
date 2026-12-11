import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PaypalCheckoutService } from '../src/billing/paypal-checkout.service';
import { PaypalService, type PaypalOrder } from '../src/billing/paypal.service';
import { MailService } from '../src/mail/mail.service';
import { PrismaService } from '../src/prisma/prisma.service';

const AUTH = '/api/auth';
const TENANT = '/api/organizations/me';
const WEBHOOK = '/api/billing/paypal/webhook';
const PASSWORD = 'Secret1234';

// La API de PayPal se simula: se prueba todo lo nuestro (órdenes, captura,
// activación del plan, idempotencia, webhooks y vencimientos).
describe('FIVERTEN pagos con PayPal (e2e)', () => {
  type HttpAgent = ReturnType<typeof request>;
  let app: INestApplication;
  let prisma: PrismaService;
  let http: () => HttpAgent;
  let token: string;
  let orgId: string;
  let proPlanId: string;
  let orderSeq = 0;
  const orders = new Map<string, { customId: string; value: string; currency: string }>();

  const auth = () => ({ Authorization: `Bearer ${token}` });

  function capturedOrder(orderId: string, status = 'COMPLETED', value?: string): PaypalOrder {
    const order = orders.get(orderId)!;
    return {
      id: orderId,
      status: 'COMPLETED',
      purchase_units: [
        {
          custom_id: order.customId,
          payments: {
            captures: [
              {
                id: `CAP${orderId}`,
                status,
                custom_id: order.customId,
                amount: { currency_code: order.currency, value: value ?? order.value },
              },
            ],
          },
        },
      ],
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

    jest.spyOn(PaypalService.prototype, 'enabled', 'get').mockReturnValue(true);
    jest.spyOn(PaypalService.prototype, 'createOrder').mockImplementation(async (input) => {
      orderSeq += 1;
      const id = `ORDER${String(orderSeq).padStart(6, '0')}`;
      orders.set(id, {
        customId: input.customId,
        value: PaypalService.formatAmount(input.amount, input.currency),
        currency: input.currency,
      });
      return {
        id,
        status: 'PAYER_ACTION_REQUIRED',
        approveUrl: `https://www.sandbox.paypal.com/checkoutnow?token=${id}`,
      };
    });

    await prisma.$executeRawUnsafe(
      'TRUNCATE TABLE "organizations","users","roles","permissions","role_permissions","organization_memberships","organization_invitations","reviews","sessions","refresh_tokens","email_verifications","password_reset_tokens","auth_attempts","notifications","plans","subscriptions","subscription_events","payments" RESTART IDENTITY CASCADE',
    );

    await prisma.plan.create({
      data: { code: 'free', name: 'Free', priceMonthly: 0, priceYearly: 0, reviewLimit: 10 },
    });
    const pro = await prisma.plan.create({
      data: {
        code: 'pro',
        name: 'Pro',
        priceMonthly: 29,
        priceYearly: 290,
        currency: 'EUR',
        userLimit: 5,
      },
    });
    proPlanId = pro.id;

    const registered = await http()
      .post(`${AUTH}/register`)
      .send({ email: 'paypal@fiverten.test', password: PASSWORD, companyName: 'PayPal SL' })
      .expect(201);
    orgId = registered.body.organization.id as string;
    token = registered.body.accessToken as string;
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await app.close();
  });

  it('expone si PayPal está activo en la suscripción', async () => {
    const response = await http().get(`${TENANT}/subscription`).set(auth()).expect(200);
    expect(response.body.checkout).toMatchObject({ provider: 'paypal', enabled: true });
  });

  it('crea la orden con el importe del plan y un pago pendiente', async () => {
    const response = await http()
      .post(`${TENANT}/subscription/checkout`)
      .set(auth())
      .send({ planId: proPlanId, billingCycle: 'monthly' })
      .expect(200);
    expect(response.body.approveUrl).toContain('paypal.com');
    const payment = await prisma.payment.findFirstOrThrow({
      where: { reference: response.body.orderId },
    });
    expect(payment).toMatchObject({
      status: 'pending',
      method: 'paypal',
      currency: 'EUR',
      billingCycle: 'monthly',
      planId: proPlanId,
    });
    expect(Number(payment.amount)).toBe(29);
  });

  it('rechaza planes gratuitos en el checkout', async () => {
    const free = await prisma.plan.findFirstOrThrow({ where: { code: 'free' } });
    await http()
      .post(`${TENANT}/subscription/checkout`)
      .set(auth())
      .send({ planId: free.id })
      .expect(400);
  });

  it('captura el pago, activa el plan y es idempotente', async () => {
    const started = await http()
      .post(`${TENANT}/subscription/checkout`)
      .set(auth())
      .send({ planId: proPlanId, billingCycle: 'yearly' })
      .expect(200);
    const orderId = started.body.orderId as string;
    const capture = jest
      .spyOn(PaypalService.prototype, 'captureOrder')
      .mockImplementation(async (id) => capturedOrder(id));

    const first = await http()
      .post(`${TENANT}/subscription/checkout/capture`)
      .set(auth())
      .send({ orderId })
      .expect(200);
    expect(first.body.status).toBe('paid');
    expect(first.body.subscription).toMatchObject({
      status: 'active',
      billingCycle: 'yearly',
      plan: { code: 'pro' },
    });

    // Segundo retorno (recarga de la página): no vuelve a cobrar ni duplica.
    const second = await http()
      .post(`${TENANT}/subscription/checkout/capture`)
      .set(auth())
      .send({ orderId })
      .expect(200);
    expect(second.body.status).toBe('paid');
    expect(capture).toHaveBeenCalledTimes(1);

    const payment = await prisma.payment.findFirstOrThrow({ where: { reference: orderId } });
    expect(payment.status).toBe('paid');
    expect(payment.providerCaptureId).toBe(`CAP${orderId}`);
    const events = await prisma.subscriptionEvent.findMany({
      where: { organizationId: orgId, toPlanId: proPlanId },
    });
    expect(events).toHaveLength(1);
    capture.mockRestore();
  });

  it('no activa nada si el importe cobrado no coincide', async () => {
    const started = await http()
      .post(`${TENANT}/subscription/checkout`)
      .set(auth())
      .send({ planId: proPlanId, billingCycle: 'monthly' })
      .expect(200);
    const orderId = started.body.orderId as string;
    const capture = jest
      .spyOn(PaypalService.prototype, 'captureOrder')
      .mockImplementation(async (id) => capturedOrder(id, 'COMPLETED', '1.00'));
    const response = await http()
      .post(`${TENANT}/subscription/checkout/capture`)
      .set(auth())
      .send({ orderId })
      .expect(200);
    expect(response.body.status).toBe('failed');
    const payment = await prisma.payment.findFirstOrThrow({ where: { reference: orderId } });
    expect(payment.status).toBe('failed');
    capture.mockRestore();
  });

  it('no deja capturar órdenes de otra empresa', async () => {
    await http()
      .post(`${TENANT}/subscription/checkout/capture`)
      .set(auth())
      .send({ orderId: 'ORDERNOEXISTE' })
      .expect(404);
  });

  it('rechaza webhooks sin firma válida', async () => {
    await http()
      .post(WEBHOOK)
      .send({ id: 'WH-1', event_type: 'PAYMENT.CAPTURE.COMPLETED', resource: {} })
      .expect(400);
  });

  it('el webhook de captura completa el pago si el comprador no volvió', async () => {
    const started = await http()
      .post(`${TENANT}/subscription/checkout`)
      .set(auth())
      .send({ planId: proPlanId, billingCycle: 'yearly' })
      .expect(200);
    const orderId = started.body.orderId as string;
    const before = await prisma.subscription.findUniqueOrThrow({
      where: { organizationId: orgId },
    });

    const verify = jest.spyOn(PaypalService.prototype, 'verifyWebhook').mockResolvedValue(true);
    const capture = capturedOrder(orderId).purchase_units![0].payments!.captures![0];
    await http()
      .post(WEBHOOK)
      .send({
        id: 'WH-2',
        event_type: 'PAYMENT.CAPTURE.COMPLETED',
        resource: { ...capture, supplementary_data: { related_ids: { order_id: orderId } } },
      })
      .expect(200);

    const payment = await prisma.payment.findFirstOrThrow({ where: { reference: orderId } });
    expect(payment.status).toBe('paid');
    // Renovación del mismo plan y ciclo: el periodo se alarga, no se reinicia.
    const after = await prisma.subscription.findUniqueOrThrow({ where: { organizationId: orgId } });
    expect(after.currentPeriodEnd.getTime()).toBeGreaterThan(before.currentPeriodEnd.getTime());
    expect(after.currentPeriodStart.getTime()).toBe(before.currentPeriodStart.getTime());

    // Reembolso desde PayPal.
    await http()
      .post(WEBHOOK)
      .send({
        id: 'WH-3',
        event_type: 'PAYMENT.CAPTURE.REFUNDED',
        resource: {
          id: 'REFUND1',
          links: [
            {
              rel: 'up',
              href: `https://api-m.sandbox.paypal.com/v2/payments/captures/${capture.id}`,
            },
          ],
        },
      })
      .expect(200);
    const refunded = await prisma.payment.findFirstOrThrow({ where: { reference: orderId } });
    expect(refunded.status).toBe('refunded');
    verify.mockRestore();
  });

  it('marca impagada al vencer y vuelve al plan Free tras la gracia', async () => {
    const checkout = app.get(PaypalCheckoutService);
    const sub = await prisma.subscription.findUniqueOrThrow({ where: { organizationId: orgId } });
    const dayAfter = new Date(sub.currentPeriodEnd.getTime() + 24 * 60 * 60 * 1000);
    expect(await checkout.expireSubscriptions(dayAfter)).toEqual({ pastDue: 1, downgraded: 0 });
    expect(
      (await prisma.subscription.findUniqueOrThrow({ where: { organizationId: orgId } })).status,
    ).toBe('past_due');

    const later = new Date(sub.currentPeriodEnd.getTime() + 10 * 24 * 60 * 60 * 1000);
    expect(await checkout.expireSubscriptions(later)).toEqual({ pastDue: 0, downgraded: 1 });
    const final = await prisma.subscription.findUniqueOrThrow({
      where: { organizationId: orgId },
      include: { plan: true },
    });
    expect(final.plan.code).toBe('free');
    expect(final.status).toBe('active');
  });
});
