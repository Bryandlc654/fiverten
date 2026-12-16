import type { Prisma } from '@prisma/client';

/** Funciones que un plan puede incluir o no (columna `plans.features`). */
export const PLAN_FEATURES = {
  qr: 'el código QR',
  campaigns: 'las campañas de reseñas',
  resolutions: 'la resolución de incidencias',
  widgets: 'el widget para tu web',
  prioritySupport: 'el soporte prioritario',
} as const;

export type PlanFeature = keyof typeof PLAN_FEATURES;
export type AnalyticsLevel = 'basic' | 'standard' | 'advanced';

/** Días consultables y acceso a las fuentes de tráfico según el nivel de analítica. */
export const ANALYTICS_LEVELS: Record<AnalyticsLevel, { maxDays: number; sources: boolean }> = {
  basic: { maxDays: 30, sources: false },
  standard: { maxDays: 90, sources: true },
  advanced: { maxDays: 365, sources: true },
};

type PlanLike = { features: Prisma.JsonValue } | null;

function featuresOf(plan: NonNullable<PlanLike>): Record<string, unknown> {
  return plan.features && typeof plan.features === 'object' && !Array.isArray(plan.features)
    ? plan.features
    : {};
}

/** Sin ningún plan configurado en la plataforma no se restringe nada. */
export function planHasFeature(plan: PlanLike, feature: PlanFeature): boolean {
  return plan === null || featuresOf(plan)[feature] === true;
}

export function planAnalyticsLevel(plan: PlanLike): AnalyticsLevel {
  if (plan === null) return 'advanced';
  const level = featuresOf(plan).analytics;
  return level === 'standard' || level === 'advanced' ? level : 'basic';
}
