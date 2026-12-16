import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  PaypalConfigService,
  type PaypalCredentials,
  type PaypalEnvironment,
} from './paypal-config.service';

// ============================================================================
// Cliente mínimo de la API REST de PayPal (Orders v2 + verificación de webhooks).
// Sin SDK: solo fetch. Las credenciales se gestionan en el panel del super admin
// (ver paypal-config.service.ts) o, en su defecto, por variables de entorno:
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
  private token: { value: string; expiresAt: number; owner: string } | null = null;

  constructor(private readonly settings: PaypalConfigService) {}

  async isEnabled(): Promise<boolean> {
    const { clientId, clientSecret } = await this.settings.current();
    return Boolean(clientId && clientSecret);
  }

  async environment(): Promise<PaypalEnvironment> {
    return (await this.settings.current()).environment;
  }

  static formatAmount(amount: number, currency: string): string {
    return ZERO_DECIMAL.has(currency) ? Math.round(amount).toFixed(0) : amount.toFixed(2);
  }

  async assertEnabled(): Promise<void> {
    if (!(await this.isEnabled())) {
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
    const { brandName } = await this.settings.current();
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
              brand_name: brandName.slice(0, 127),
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
    const { webhookId } = await this.settings.current();
    if (!webhookId) {
      this.logger.warn('Webhook de PayPal recibido sin Webhook ID configurado');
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
            webhook_id: webhookId,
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

  /**
   * Comprueba con PayPal unas credenciales antes de guardarlas: que el entorno,
   * el Client ID y el Secret sean correctos y que el webhook sea de esa app.
   */
  async verifyCredentials(credentials: PaypalCredentials): Promise<void> {
    try {
      const token = await this.requestToken(credentials);
      if (!credentials.webhookId) return;
      await this.send(
        credentials,
        token.value,
        'GET',
        `/v1/notifications/webhooks/${encodeURIComponent(credentials.webhookId)}`,
      );
    } catch (error) {
      if (!(error instanceof PaypalApiError)) throw error;
      if (error.issue === 'INVALID_CLIENT') {
        throw new BadRequestException(
          `PayPal rechazó el Client ID o el Secret. Comprueba que son de la pestaña ${
            credentials.environment === 'live' ? 'Live' : 'Sandbox'
          }.`,
        );
      }
      if (error.status === 400 || error.status === 404) {
        throw new BadRequestException(
          'PayPal no reconoce el Webhook ID. Debe ser el de un webhook creado en esa misma app.',
        );
      }
      throw new BadGatewayException(
        `PayPal no pudo comprobar las credenciales (HTTP ${error.status}). Inténtalo de nuevo.`,
      );
    }
  }

  // ---------------------------------------------------------------------------
  private baseUrl(credentials: PaypalCredentials): string {
    return credentials.environment === 'live'
      ? 'https://api-m.paypal.com'
      : 'https://api-m.sandbox.paypal.com';
  }

  private async accessToken(credentials: PaypalCredentials): Promise<string> {
    // El token pertenece a unas credenciales: si cambian en el panel, no vale.
    const owner = [credentials.environment, credentials.clientId, credentials.clientSecret].join(
      '|',
    );
    if (this.token?.owner === owner && this.token.expiresAt > Date.now() + 60_000) {
      return this.token.value;
    }
    try {
      this.token = { ...(await this.requestToken(credentials)), owner };
      return this.token.value;
    } catch (error) {
      if (error instanceof PaypalApiError) {
        throw new BadGatewayException('No se pudo conectar con PayPal');
      }
      throw error;
    }
  }

  private async requestToken(
    credentials: PaypalCredentials,
  ): Promise<{ value: string; expiresAt: number }> {
    const basic = Buffer.from(`${credentials.clientId}:${credentials.clientSecret}`).toString(
      'base64',
    );
    const response = await this.fetchWithTimeout(`${this.baseUrl(credentials)}/v1/oauth2/token`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basic}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
    });
    if (!response.ok) {
      this.logger.error(`PayPal no emitió el token de acceso (HTTP ${response.status})`);
      const rejected = response.status === 400 || response.status === 401;
      throw new PaypalApiError(
        response.status,
        rejected ? 'INVALID_CLIENT' : null,
        'PayPal no emitió el token de acceso',
      );
    }
    const data = (await response.json()) as { access_token: string; expires_in: number };
    return { value: data.access_token, expiresAt: Date.now() + data.expires_in * 1000 };
  }

  private async call<T>(
    method: 'GET' | 'POST',
    path: string,
    options: { body?: unknown; requestId?: string } = {},
  ): Promise<T> {
    await this.assertEnabled();
    const credentials = await this.settings.current();
    const token = await this.accessToken(credentials);
    return this.send<T>(credentials, token, method, path, options);
  }

  private async send<T>(
    credentials: PaypalCredentials,
    token: string,
    method: 'GET' | 'POST',
    path: string,
    options: { body?: unknown; requestId?: string } = {},
  ): Promise<T> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    };
    if (options.requestId) headers['PayPal-Request-Id'] = options.requestId;
    const response = await this.fetchWithTimeout(`${this.baseUrl(credentials)}${path}`, {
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
