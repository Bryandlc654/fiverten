'use client';

import { useEffect, useState } from 'react';
import { api, type AdminPlan } from './api';

export type PlanFeature = 'qr' | 'campaigns' | 'resolutions' | 'widgets' | 'prioritySupport';
export type AnalyticsLevel = 'basic' | 'standard' | 'advanced';

/** Los mismos límites que aplica la API (backend/src/billing/plan-features.ts). */
export const ANALYTICS_MAX_DAYS: Record<AnalyticsLevel, number> = {
  basic: 30,
  standard: 90,
  advanced: 365,
};

export const ANALYTICS_LABELS: Record<AnalyticsLevel, string> = {
  basic: 'Analítica de 30 días',
  standard: 'Analítica de 90 días con fuentes de tráfico',
  advanced: 'Analítica de 12 meses con fuentes de tráfico',
};

export function analyticsLevel(plan: AdminPlan): AnalyticsLevel {
  const level = plan.features.analytics;
  return level === 'standard' || level === 'advanced' ? level : 'basic';
}

/** Lista de lo que incluye un plan, para las tarjetas de precios. */
export function planHighlights(plan: AdminPlan): { label: string; included: boolean }[] {
  const has = (feature: PlanFeature) => plan.features[feature] === true;
  return [
    { label: 'Código QR', included: has('qr') },
    { label: 'Campañas de reseñas', included: has('campaigns') },
    { label: 'Resolución de incidencias', included: has('resolutions') },
    { label: 'Widget para tu web', included: has('widgets') },
    { label: ANALYTICS_LABELS[analyticsLevel(plan)], included: true },
    ...(has('prioritySupport') ? [{ label: 'Soporte prioritario', included: true }] : []),
  ];
}

/** Plan vigente de la empresa. Mientras carga no bloquea nada: quien decide es la API. */
export function usePlan() {
  const [plan, setPlan] = useState<AdminPlan | null>(null);

  useEffect(() => {
    let active = true;
    api
      .mySubscription()
      .then((data) => {
        if (active) setPlan(data.plan);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  return {
    plan,
    has: (feature: PlanFeature) => plan === null || plan.features[feature] === true,
    analyticsMaxDays: plan === null ? 365 : ANALYTICS_MAX_DAYS[analyticsLevel(plan)],
  };
}
