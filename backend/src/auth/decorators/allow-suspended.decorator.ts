import { SetMetadata } from '@nestjs/common';

export const ALLOW_SUSPENDED_KEY = 'allowSuspendedOrganization';

/**
 * Ruta de empresa (`organizations/…`) que sigue disponible cuando la empresa
 * está suspendida. Solo facturación y soporte la necesitan.
 */
export const AllowSuspended = () => SetMetadata(ALLOW_SUSPENDED_KEY, true);
