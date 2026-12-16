import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { addMonths, BillingService, isPaidPlan } from './billing.service';
import type { BILLING_CYCLES } from './dto/billing.dto';
import {
  PAYPAL_CURRENCIES,
  PaypalApiError,
  PaypalCapture,
  PaypalOrder,
  PaypalService,
  PaypalWebhookEvent,
} from './paypal.service';

type BillingCycle = (typeof BILLING_CYCLES)[number];

/** Días de gracia tras vencer un periodo pagado antes de volver al plan Free. */
export const PAYPAL_GRACE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

const SUBSCRIPTION_INCLUDE = {
  plan: true,
  organization: { select: { id: true, tradeName: true, slug: true, email: true } },
} as const;

export type CheckoutResult =
  | { status: 'paid'; subscription: ReturnType<BillingService['subscriptionView']> }
  | { status: 'pending' | 'failed'; subscription: null };

@Injectable()
export class PaypalCheckoutService {
  private readonly logger = new Logger(PaypalCheckoutService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly paypal: PaypalService,
    private readonly billing: BillingService,
    private readonly config: ConfigService,
  ) {}

  /** Datos públicos para que el frontend muestre (o no) el pago con PayPal. */
  async publicConfig() {
    return {
      provider: 'paypal' as const,
      enabled: await this.paypal.isEnabled(),
      environment: await this.paypal.environment(),
    };
  }

  // ---------------------------------------------------------------------------
  // 1) Crear la orden y devolver el enlace de aprobación de PayPal
  // ---------------------------------------------------------------------------
  async startCheckout(orgId: string, userId: string, planId: string, cycle: BillingCycle) {
    await this.paypal.assertEnabled();

    const { payment, plan } = await this.prisma.withContext({ orgId, userId }, async (tx) => {
      const plan = await tx.plan.findFirst({
        where: { id: planId, isActive: true, isPublic: true },
      });
      if (!plan) throw new NotFoundException('Plan no disponible');
      if (!isPaidPlan(plan)) {
        throw new BadRequestException('Este plan es gratuito: no necesita pago.');
      }
      const amount = Number(cycle === 'yearly' ? plan.priceYearly : plan.priceMonthly);
      if (!(amount > 0)) {
        throw new BadRequestException(
          `El plan ${plan.name} no tiene precio ${cycle === 'yearly' ? 'anual' : 'mensual'}.`,
        );
      }
      const currency = plan.currency.toUpperCase();
      if (!PAYPAL_CURRENCIES.has(currency)) {
        throw new BadRequestException(`PayPal no admite pagos en ${currency}.`);
      }

      const subscription = await tx.subscription.findUnique({ where: { organizationId: orgId } });
      await this.billing.assertPlanFitsUsage(tx, orgId, plan, subscription);

      // Los intentos anteriores que nunca se pagaron dejan de estar pendientes.
      // Si alguno se cobrara después, la captura lo reconoce igualmente.
      await tx.payment.updateMany({
        where: { organizationId: orgId, method: 'paypal', status: 'pending' },
        data: { status: 'failed' },
      });

      const payment = await tx.payment.create({
        data: {
          organizationId: orgId,
          subscriptionId: subscription?.id ?? null,
          planId: plan.id,
          billingCycle: cycle,
          amount,
          currency,
          status: 'pending',
          method: 'paypal',
          createdBy: userId,
        },
      });
      return { payment, plan };
    });

    const frontend = (this.config.get<string>('FRONTEND_URL') ?? 'http://localhost:3000').replace(
      /\/+$/,
      '',
    );
    try {
      const order = await this.paypal.createOrder({
        referenceId: orgId,
        customId: payment.id,
        requestId: payment.id,
        description: `FIVERTEN · Plan ${plan.name} (${cycle === 'yearly' ? 'anual' : 'mensual'})`,
        amount: Number(payment.amount),
        currency: payment.currency,
        returnUrl: `${frontend}/app/facturacion/paypal`,
        cancelUrl: `${frontend}/app/facturacion?pago=cancelado`,
      });
      await this.prisma.withContext({ orgId, userId }, (tx) =>
        tx.payment.update({ where: { id: payment.id }, data: { reference: order.id } }),
      );
      return { orderId: order.id, approveUrl: order.approveUrl, paymentId: payment.id };
    } catch (error) {
      await this.prisma.withContext({ orgId, userId }, (tx) =>
        tx.payment.update({ where: { id: payment.id }, data: { status: 'failed' } }),
      );
      throw error instanceof PaypalApiError
        ? new BadRequestException(`PayPal rechazó la orden: ${error.message}`)
        : error;
    }
  }

  // ---------------------------------------------------------------------------
  // 2) El comprador vuelve de PayPal: capturar y activar el plan
  // ---------------------------------------------------------------------------
  async captureCheckout(orgId: string, orderId: string): Promise<CheckoutResult> {
    await this.paypal.assertEnabled();
    const payment = await this.prisma.withContext({ orgId }, (tx) =>
      tx.payment.findFirst({
        where: { organizationId: orgId, method: 'paypal', reference: orderId },
      }),
    );
    if (!payment) throw new NotFoundException('Pago no encontrado');
    if (payment.status === 'paid') return this.paidResult(orgId);

    let order: PaypalOrder;
    try {
      order = await this.paypal.captureOrder(orderId);
    } catch (error) {
      if (error instanceof PaypalApiError) {
        // INSTRUMENT_DECLINED y similares: el comprador puede reintentar con otro medio.
        throw new BadRequestException(`PayPal no pudo completar el cobro: ${error.message}`);
      }
      throw error;
    }
    const capture = order.purchase_units?.[0]?.payments?.captures?.[0];
    if (!capture) {
      throw new BadRequestException('El pago todavía no ha sido aprobado en PayPal.');
    }
    return this.applyCapture(payment.id, capture);
  }

  // ---------------------------------------------------------------------------
  // 3) Webhooks de PayPal (respaldo si el comprador cierra el navegador)
  // ---------------------------------------------------------------------------
  async handleWebhook(headers: Record<string, string | undefined>, event: PaypalWebhookEvent) {
    const verified = await this.paypal.verifyWebhook(headers, event);
    if (!verified) {
      throw new BadRequestException('Firma de webhook no válida');
    }
    const resource = (event.resource ?? {}) as Record<string, unknown>;
    this.logger.log(`Webhook PayPal ${event.event_type} (${event.id})`);

    switch (event.event_type) {
      case 'CHECKOUT.ORDER.APPROVED': {
        const orderId = String(resource.id ?? '');
        const payment = await this.findPayment({ orderId });
        if (payment && payment.status !== 'paid') {
          const order = await this.paypal.captureOrder(orderId);
          const capture = order.purchase_units?.[0]?.payments?.captures?.[0];
          if (capture) await this.applyCapture(payment.id, capture);
        }
        break;
      }
      case 'PAYMENT.CAPTURE.COMPLETED':
      case 'PAYMENT.CAPTURE.DENIED':
      case 'PAYMENT.CAPTURE.DECLINED': {
        const capture = resource as unknown as PaypalCapture;
        const payment = await this.findPayment({
          paymentId: capture.custom_id,
          orderId: capture.supplementary_data?.related_ids?.order_id,
        });
        if (payment) await this.applyCapture(payment.id, capture);
        break;
      }
      case 'PAYMENT.CAPTURE.REFUNDED':
      case 'PAYMENT.CAPTURE.REVERSED': {
        // REFUNDED trae el reembolso (enlace "up" a la captura); REVERSED, la captura.
        const links = (resource.links ?? []) as { rel: string; href: string }[];
        const captureId =
          event.event_type === 'PAYMENT.CAPTURE.REVERSED'
            ? String(resource.id ?? '')
            : (links
                .find((link) => link.rel === 'up')
                ?.href.split('/')
                .pop() ?? '');
        if (captureId) await this.markRefunded(captureId, event.event_type);
        break;
      }
      default:
        break;
    }
    return { received: true };
  }

  // ---------------------------------------------------------------------------
  // 4) Vencimientos: sin renovación, past_due y después vuelta al plan Free
  // ---------------------------------------------------------------------------
  @Cron('15 2 * * *', { name: 'paypal-subscription-expiry', timeZone: 'UTC' })
  async expireSubscriptions(now = new Date()) {
    const result = { pastDue: 0, downgraded: 0 };
    await this.prisma.withContext({ isPlatformAdmin: true }, async (tx) => {
      const free = await tx.plan.findFirst({ where: { code: 'free' } });
      const due = await tx.subscription.findMany({
        where: {
          status: { in: ['active', 'trialing', 'past_due'] },
          currentPeriodEnd: { lt: now },
        },
        include: { plan: true },
      });
      for (const subscription of due) {
        if (subscription.planId === free?.id) continue;
        // Una cancelación al final del periodo se cumple siempre. Sin ella, solo
        // vencen las de autoservicio (último pago por PayPal): las gestionadas a
        // mano por el equipo FIVERTEN no se tocan.
        if (!subscription.cancelAtPeriodEnd) {
          if (!isPaidPlan(subscription.plan)) continue;
          const lastPaid = await tx.payment.findFirst({
            where: { organizationId: subscription.organizationId, status: 'paid' },
            orderBy: { paidAt: 'desc' },
            select: { method: true },
          });
          if (lastPaid?.method !== 'paypal') continue;
        }

        const graceEnded =
          subscription.cancelAtPeriodEnd ||
          subscription.currentPeriodEnd.getTime() + PAYPAL_GRACE_DAYS * DAY_MS < now.getTime();

        if (graceEnded && free) {
          await tx.subscription.update({
            where: { id: subscription.id },
            data: {
              planId: free.id,
              status: 'active',
              billingCycle: 'monthly',
              currentPeriodStart: now,
              currentPeriodEnd: addMonths(now, 1),
              cancelAtPeriodEnd: false,
              cancelledAt: null,
            },
          });
          await tx.subscriptionEvent.create({
            data: {
              subscriptionId: subscription.id,
              organizationId: subscription.organizationId,
              type: 'plan_changed',
              fromPlanId: subscription.planId,
              toPlanId: free.id,
              fromStatus: subscription.status,
              toStatus: 'active',
              note: subscription.cancelAtPeriodEnd
                ? 'Fin del periodo tras la cancelación: vuelta al plan Free'
                : `Periodo vencido sin renovar (${PAYPAL_GRACE_DAYS} días de gracia): vuelta al plan Free`,
            },
          });
          result.downgraded += 1;
        } else if (subscription.status !== 'past_due') {
          await tx.subscription.update({
            where: { id: subscription.id },
            data: { status: 'past_due' },
          });
          await tx.subscriptionEvent.create({
            data: {
              subscriptionId: subscription.id,
              organizationId: subscription.organizationId,
              type: 'status_changed',
              fromStatus: subscription.status,
              toStatus: 'past_due',
              note: 'Periodo vencido: pendiente de renovar con PayPal',
            },
          });
          result.pastDue += 1;
        }
      }
    });
    if (result.pastDue || result.downgraded) {
      this.logger.log(
        `Vencimientos: ${result.pastDue} impagadas, ${result.downgraded} devueltas al plan Free`,
      );
    }
    return result;
  }

  // ---------------------------------------------------------------------------
  // Internos
  // ---------------------------------------------------------------------------
  private findPayment(keys: { paymentId?: string | null; orderId?: string | null }) {
    const or: Prisma.PaymentWhereInput[] = [];
    if (keys.paymentId && /^[0-9a-f-]{36}$/i.test(keys.paymentId)) or.push({ id: keys.paymentId });
    if (keys.orderId) or.push({ reference: keys.orderId });
    if (or.length === 0) return Promise.resolve(null);
    return this.prisma.withContext({ isPlatformAdmin: true }, (tx) =>
      tx.payment.findFirst({ where: { method: 'paypal', OR: or } }),
    );
  }

  /**
   * Aplica el resultado de una captura a un pago. Idempotente y seguro ante
   * concurrencia (retorno del comprador + webhook a la vez): bloquea la fila.
   */
  private async applyCapture(paymentId: string, capture: PaypalCapture): Promise<CheckoutResult> {
    const result = await this.prisma.withContext({ isPlatformAdmin: true }, async (tx) => {
      await tx.$queryRaw`SELECT id FROM payments WHERE id = ${paymentId}::uuid FOR UPDATE`;
      const payment = await tx.payment.findUnique({ where: { id: paymentId } });
      if (!payment) throw new NotFoundException('Pago no encontrado');
      if (payment.status === 'paid' || payment.status === 'refunded') {
        return { status: 'paid' as const, orgId: payment.organizationId };
      }

      if (capture.status === 'PENDING') {
        await tx.payment.update({
          where: { id: payment.id },
          data: { status: 'pending', providerCaptureId: capture.id },
        });
        return { status: 'pending' as const, orgId: payment.organizationId };
      }
      if (capture.status !== 'COMPLETED') {
        await tx.payment.update({
          where: { id: payment.id },
          data: { status: 'failed', providerCaptureId: capture.id },
        });
        return { status: 'failed' as const, orgId: payment.organizationId };
      }

      // Comprobación de importe y moneda: lo cobrado debe ser lo pedido.
      const expected = PaypalService.formatAmount(Number(payment.amount), payment.currency);
      if (
        capture.amount &&
        (capture.amount.value !== expected ||
          capture.amount.currency_code.toUpperCase() !== payment.currency)
      ) {
        this.logger.error(
          `Importe de PayPal distinto en el pago ${payment.id}: ${capture.amount.value} ${capture.amount.currency_code} (esperado ${expected} ${payment.currency})`,
        );
        await tx.payment.update({
          where: { id: payment.id },
          data: { status: 'failed', providerCaptureId: capture.id },
        });
        return { status: 'failed' as const, orgId: payment.organizationId };
      }

      if (!payment.planId) throw new BadRequestException('El pago no indica qué plan contrata');
      const plan = await tx.plan.findUnique({ where: { id: payment.planId } });
      if (!plan) throw new NotFoundException('Plan no encontrado');

      const now = new Date();
      const cycle: BillingCycle = payment.billingCycle === 'yearly' ? 'yearly' : 'monthly';
      const months = cycle === 'yearly' ? 12 : 1;
      const existing = await tx.subscription.findUnique({
        where: { organizationId: payment.organizationId },
      });

      // Renovación del mismo plan y ciclo antes de vencer: se suma al periodo actual.
      const isRenewal =
        existing !== null &&
        existing.planId === plan.id &&
        existing.billingCycle === cycle &&
        existing.status !== 'cancelled' &&
        existing.currentPeriodEnd.getTime() > now.getTime();
      const periodStart = isRenewal ? existing.currentPeriodEnd : now;
      const periodEnd = addMonths(periodStart, months);

      const data = {
        planId: plan.id,
        status: 'active',
        billingCycle: cycle,
        currentPeriodStart: isRenewal ? existing.currentPeriodStart : periodStart,
        currentPeriodEnd: periodEnd,
        cancelAtPeriodEnd: false,
        cancelledAt: null,
      };
      const subscription = existing
        ? await tx.subscription.update({ where: { id: existing.id }, data })
        : await tx.subscription.create({
            data: { ...data, organizationId: payment.organizationId },
          });

      await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: 'paid',
          paidAt: now,
          providerCaptureId: capture.id,
          subscriptionId: subscription.id,
          periodStart,
          periodEnd,
        },
      });

      await tx.subscriptionEvent.create({
        data: {
          subscriptionId: subscription.id,
          organizationId: payment.organizationId,
          type: !existing ? 'created' : isRenewal ? 'renewed' : 'plan_changed',
          fromPlanId: existing?.planId ?? null,
          toPlanId: plan.id,
          fromStatus: existing?.status ?? null,
          toStatus: 'active',
          note: `Pago PayPal ${capture.id} · ${expected} ${payment.currency} (${cycle === 'yearly' ? 'anual' : 'mensual'})`,
          actorUserId: payment.createdBy,
        },
      });
      return { status: 'paid' as const, orgId: payment.organizationId };
    });

    if (result.status === 'paid') return this.paidResult(result.orgId);
    return { status: result.status, subscription: null };
  }

  private async markRefunded(captureId: string, eventType: string) {
    await this.prisma.withContext({ isPlatformAdmin: true }, async (tx) => {
      const payment = await tx.payment.findUnique({ where: { providerCaptureId: captureId } });
      if (!payment || payment.status === 'refunded') return;
      await tx.payment.update({ where: { id: payment.id }, data: { status: 'refunded' } });
      this.logger.warn(
        `Pago ${payment.id} marcado como reembolsado (${eventType}). Revisa la suscripción de la empresa ${payment.organizationId}.`,
      );
    });
  }

  private async paidResult(orgId: string): Promise<CheckoutResult> {
    const subscription = await this.prisma.withContext({ isPlatformAdmin: true }, (tx) =>
      tx.subscription.findUniqueOrThrow({
        where: { organizationId: orgId },
        include: SUBSCRIPTION_INCLUDE,
      }),
    );
    return { status: 'paid', subscription: this.billing.subscriptionView(subscription) };
  }
}
