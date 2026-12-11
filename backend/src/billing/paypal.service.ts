import {
  BadGatewayException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

// ============================================================================
// Cliente mínimo de la API REST de PayPal (Orders v2 + verificación de webhooks).
// Sin SDK: solo fetch. Configuración por variables de entorno:
//   PAYPAL_ENV            sandbox | live (por defecto sandbox)
//   PAYPAL_CLIENT_ID      credenciales de la app REST de PayPal
//   PAYPAL_CLIENT_SECRET
//   PAYPAL_WEBHOOK_ID     id del webhook creado en el panel de PayPal
//   PAYPAL_BRAND_NAME     nombre que ve el comprador en PayPal (opcional)
// ============================================================================

/** Monedas que PayPal acepta en Orders v2 (las que tienen sentido aquí). */
export const PAYPAL_CURRENCIES = new Set([
  'AUD',
  'BRL',
  'CAD',
  'CHF',
  'CZK',
  'DKK',
  'EUR',
  'GBP',
  'HKD',
  'HUF',
  'ILS',
  'JPY',
  'MXN',
  'NOK',
  'NZD',
  'PHP',
  'PLN',
  'SEK',
  'SGD',
  'THB',
  'TWD',
  'USD',
]);

/** Monedas sin decimales en PayPal. */
const ZERO_DECIMAL = new Set(['HUF', 'JPY', 'TWD']);

export interface PaypalAmount {
  currency_code: string;
  value: string;
}

export interface PaypalCapture {
  id: string;
  status: string;
  amount?: PaypalAmount;
  custom_id?: string;
  supplementary_data?: { related_ids?: { order_id?: string } };
}

export interface PaypalOrder {
  id: string;
  status: string;
  links?: { href: string; rel: string; method?: string }[];
  purchase_units?: {
    reference_id?: string;
    custom_id?: string;
    amount?: PaypalAmount;
    payments?: { captures?: PaypalCapture[] };
  }[];
}

export interface PaypalWebhookEvent {
  id: string;
  event_type: string;
  resource_type?: string;
  resource?: Record<string, unknown>;
}

export class PaypalApiError extends Error {
  constructor(
    readonly status: number,
    readonly issue: string | null,
    message: string,
  ) {
    super(message);
  }
}

@Injectable()
export class PaypalService {
  private readonly logger = new Logger(PaypalService.name);
  private token: { value: string; expiresAt: number } | null = null;

  constructor(private readonly config: ConfigService) {}

  get enabled(): boolean {
    return Boolean(this.clientId && this.clientSecret);
  }

  get environment(): 'sandbox' | 'live' {
    return (this.config.get<string>('PAYPAL_ENV') ?? '').toLowerCase() === 'live'
      ? 'live'
      : 'sandbox';
  }

  get clientId(): string {
    return (this.config.get<string>('PAYPAL_CLIENT_ID') ?? '').trim();
  }

  private get clientSecret(): string {
    return (this.config.get<string>('PAYPAL_CLIENT_SECRET') ?? '').trim();
  }

  private get webhookId(): string {
    return (this.config.get<string>('PAYPAL_WEBHOOK_ID') ?? '').trim();
  }

  private get baseUrl(): string {
    return this.environment === 'live'
      ? 'https://api-m.paypal.com'
      : 'https://api-m.sandbox.paypal.com';
  }

  static formatAmount(amount: number, currency: string): string {
    return ZERO_DECIMAL.has(currency) ? Math.round(amount).toFixed(0) : amount.toFixed(2);
  }

  assertEnabled(): void {
    if (!this.enabled) {
      throw new ServiceUnavailableException(
        'Los pagos con PayPal no están configurados todavía. Contacta con soporte.',
      );
    }
  }

  async createOrder(input: {
    referenceId: string;
    customId: string;
    description: string;
    amount: number;
    currency: string;
    returnUrl: string;
    cancelUrl: string;
    requestId: string;
  }): Promise<{ id: string; status: string; approveUrl: string }> {
    const currency = input.currency.toUpperCase();
    const order = await this.call<PaypalOrder>('POST', '/v2/checkout/orders', {
      requestId: input.requestId,
      body: {
        intent: 'CAPTURE',
        purchase_units: [
          {
            reference_id: input.referenceId,
            custom_id: input.customId,
            description: input.description.slice(0, 127),
            amount: {
              currency_code: currency,
              value: PaypalService.formatAmount(input.amount, currency),
            },
          },
        ],
        payment_source: {
          paypal: {
            experience_context: {
              brand_name: (this.config.get<string>('PAYPAL_BRAND_NAME') ?? 'FIVERTEN').slice(
                0,
                127,
              ),
              locale: 'es-ES',
              shipping_preference: 'NO_SHIPPING',
              user_action: 'PAY_NOW',
              payment_method_preference: 'IMMEDIATE_PAYMENT_REQUIRED',
              return_url: input.returnUrl,
              cancel_url: input.cancelUrl,
            },
          },
        },
      },
    });
    const approveUrl = order.links?.find(
      (link) => link.rel === 'payer-action' || link.rel === 'approve',
    )?.href;
    if (!approveUrl) {
      throw new BadGatewayException('PayPal no devolvió el enlace de pago');
    }
    return { id: order.id, status: order.status, approveUrl };
  }

  getOrder(orderId: string): Promise<PaypalOrder> {
    return this.call<PaypalOrder>('GET', `/v2/checkout/orders/${encodeURIComponent(orderId)}`);
  }

  /**
   * Captura la orden. Es idempotente: si ya estaba capturada devuelve la orden
   * actual en vez de fallar.
   */
  async captureOrder(orderId: string): Promise<PaypalOrder> {
    try {
      return await this.call<PaypalOrder>(
        'POST',
        `/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`,
        { requestId: `capture-${orderId}`, body: {} },
      );
    } catch (error) {
      if (error instanceof PaypalApiError && error.issue === 'ORDER_ALREADY_CAPTURED') {
        return this.getOrder(orderId);
      }
      throw error;
    }
  }

  /** Verifica la firma de un webhook con la API de PayPal. */
  async verifyWebhook(headers: Record<string, string | undefined>, event: unknown) {
    if (!this.webhookId) {
      this.logger.warn('Webhook de PayPal recibido sin PAYPAL_WEBHOOK_ID configurado');
      return false;
    }
    const required = [
      'paypal-auth-algo',
      'paypal-cert-url',
      'paypal-transmission-id',
      'paypal-transmission-sig',
      'paypal-transmission-time',
    ];
    if (required.some((key) => !headers[key])) return false;
    try {
      const result = await this.call<{ verification_status: string }>(
        'POST',
        '/v1/notifications/verify-webhook-signature',
        {
          body: {
            auth_algo: headers['paypal-auth-algo'],
            cert_url: headers['paypal-cert-url'],
            transmission_id: headers['paypal-transmission-id'],
            transmission_sig: headers['paypal-transmission-sig'],
            transmission_time: headers['paypal-transmission-time'],
            webhook_id: this.webhookId,
            webhook_event: event,
          },
        },
      );
      return result.verification_status === 'SUCCESS';
    } catch (error) {
      this.logger.error(
        `No se pudo verificar el webhook de PayPal: ${error instanceof Error ? error.message : error}`,
      );
      return false;
    }
  }

  // ---------------------------------------------------------------------------
  private async accessToken(): Promise<string> {
    this.assertEnabled();
    if (this.token && this.token.expiresAt > Date.now() + 60_000) return this.token.value;
    const credentials = Buffer.from(`${this.clientId}:${this.clientSecret}`).toString('base64');
    const response = await this.fetchWithTimeout(`${this.baseUrl}/v1/oauth2/token`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${credentials}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
    });
    if (!response.ok) {
      this.logger.error(`PayPal rechazó las credenciales (HTTP ${response.status})`);
      throw new BadGatewayException('No se pudo conectar con PayPal');
    }
    const data = (await response.json()) as { access_token: string; expires_in: number };
    this.token = { value: data.access_token, expiresAt: Date.now() + data.expires_in * 1000 };
    return data.access_token;
  }

  private async call<T>(
    method: 'GET' | 'POST',
    path: string,
    options: { body?: unknown; requestId?: string } = {},
  ): Promise<T> {
    const token = await this.accessToken();
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    };
    if (options.requestId) headers['PayPal-Request-Id'] = options.requestId;
    const response = await this.fetchWithTimeout(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
    const text = await response.text();
    const data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    if (!response.ok) {
      const details = data.details as { issue?: string; description?: string }[] | undefined;
      const issue = details?.[0]?.issue ?? (data.name as string | undefined) ?? null;
      this.logger.warn(
        `PayPal ${method} ${path} -> HTTP ${response.status} ${issue ?? ''} (debug_id ${String(
          data.debug_id ?? '-',
        )})`,
      );
      throw new PaypalApiError(
        response.status,
        issue,
        details?.[0]?.description ?? String(data.message ?? 'Error de PayPal'),
      );
    }
    return data as T;
  }

  private async fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
    try {
      return await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) });
    } catch (error) {
      this.logger.error(
        `Error de red con PayPal: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw new BadGatewayException('No se pudo conectar con PayPal. Inténtalo de nuevo.');
    }
  }
}
