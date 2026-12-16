import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { decryptSecret, encryptSecret } from '../common/secret-box';
import { PrismaService } from '../prisma/prisma.service';

// ============================================================================
// Credenciales de PayPal. Las que guarda el super admin en el panel tienen
// prioridad; si no hay, se usan las variables de entorno PAYPAL_*.
//
// Se guardan en platform_settings (RLS: solo plataforma) con el secreto cifrado.
// La clave no está en SETTING_DEFAULTS a propósito: así /admin/settings ni la
// lista ni permite modificarla.
// ============================================================================

export const PAYPAL_SETTING_KEY = 'billing.paypal';
const SECRET_PURPOSE = 'paypal';
const CACHE_TTL_MS = 30_000;

export type PaypalEnvironment = 'sandbox' | 'live';
export type PaypalConfigSource = 'panel' | 'env' | 'none';

export interface PaypalCredentials {
  environment: PaypalEnvironment;
  clientId: string;
  clientSecret: string;
  webhookId: string;
  brandName: string;
}

interface StoredPaypalConfig {
  environment: PaypalEnvironment;
  clientId: string;
  clientSecretEncrypted: string;
  webhookId: string;
  brandName: string;
}

export interface ResolvedPaypalConfig extends PaypalCredentials {
  source: PaypalConfigSource;
  updatedAt: Date | null;
}

@Injectable()
export class PaypalConfigService {
  private readonly logger = new Logger(PaypalConfigService.name);
  private cache: { value: ResolvedPaypalConfig; expiresAt: number } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async current(): Promise<ResolvedPaypalConfig> {
    if (this.cache && this.cache.expiresAt > Date.now()) return this.cache.value;
    const row = await this.prisma.withContext({ isPlatformAdmin: true }, (tx) =>
      tx.platformSetting.findUnique({ where: { key: PAYPAL_SETTING_KEY } }),
    );
    const value = row
      ? this.fromStored(row.value as unknown as StoredPaypalConfig, row.updatedAt)
      : this.fromEnv();
    this.cache = { value, expiresAt: Date.now() + CACHE_TTL_MS };
    return value;
  }

  async save(credentials: PaypalCredentials, actorId: string): Promise<void> {
    const { clientSecret, ...rest } = credentials;
    const stored: StoredPaypalConfig = {
      ...rest,
      clientSecretEncrypted: encryptSecret(clientSecret, SECRET_PURPOSE),
    };
    const value = stored as unknown as Prisma.InputJsonValue;
    await this.prisma.withContext({ isPlatformAdmin: true }, (tx) =>
      tx.platformSetting.upsert({
        where: { key: PAYPAL_SETTING_KEY },
        update: { value, updatedBy: actorId },
        create: {
          key: PAYPAL_SETTING_KEY,
          value,
          description: 'Credenciales de PayPal (secreto cifrado)',
          updatedBy: actorId,
        },
      }),
    );
    this.cache = null;
    this.logger.warn(
      `Credenciales de PayPal (${credentials.environment}) actualizadas por el usuario ${actorId}`,
    );
  }

  async clear(actorId: string): Promise<void> {
    await this.prisma.withContext({ isPlatformAdmin: true }, (tx) =>
      tx.platformSetting.deleteMany({ where: { key: PAYPAL_SETTING_KEY } }),
    );
    this.cache = null;
    this.logger.warn(`Credenciales de PayPal del panel eliminadas por el usuario ${actorId}`);
  }

  private fromStored(stored: StoredPaypalConfig, updatedAt: Date): ResolvedPaypalConfig {
    let clientSecret = '';
    try {
      clientSecret = decryptSecret(stored.clientSecretEncrypted, SECRET_PURPOSE);
    } catch {
      // Cambió la clave de cifrado: PayPal queda desactivado hasta volver a
      // introducir el secreto (no se usa otra cuenta en silencio).
      this.logger.error(
        'No se pudo descifrar el secreto de PayPal: vuelve a introducirlo en el panel',
      );
    }
    return {
      source: 'panel',
      environment: stored.environment === 'live' ? 'live' : 'sandbox',
      clientId: stored.clientId,
      clientSecret,
      webhookId: stored.webhookId,
      brandName: stored.brandName,
      updatedAt,
    };
  }

  private fromEnv(): ResolvedPaypalConfig {
    const read = (key: string) => (this.config.get<string>(key) ?? '').trim();
    const clientId = read('PAYPAL_CLIENT_ID');
    const clientSecret = read('PAYPAL_CLIENT_SECRET');
    return {
      source: clientId && clientSecret ? 'env' : 'none',
      environment: read('PAYPAL_ENV').toLowerCase() === 'live' ? 'live' : 'sandbox',
      clientId,
      clientSecret,
      webhookId: read('PAYPAL_WEBHOOK_ID'),
      brandName: read('PAYPAL_BRAND_NAME') || 'FIVERTEN',
      updatedAt: null,
    };
  }
}
