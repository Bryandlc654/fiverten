'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import DashboardShell from '../../../components/DashboardShell';
import { Alert, Badge } from '../../../components/ui';
import {
  ApiError,
  api,
  isCustomPlan,
  type AdminPayment,
  type AdminPlan,
  type BillingCycle,
  type CompanySubscription,
} from '../../../lib/api';
import { planHighlights } from '../../../lib/plan-features';
import { useAuth } from '../../../lib/auth-context';
import { roleAtLeast } from '../../../lib/roles';

const STATUS_LABELS: Record<string, { label: string; tone: string }> = {
  trialing: { label: 'En prueba', tone: 'bg-blue-50 text-blue-700' },
  active: { label: 'Activa', tone: 'bg-emerald-50 text-emerald-600' },
  past_due: { label: 'Impagada', tone: 'bg-amber-50 text-amber-700' },
  cancelled: { label: 'Cancelada', tone: 'bg-slate-100 text-slate-500' },
  expired: { label: 'Expirada', tone: 'bg-red-50 text-red-600' },
};

function money(amount: number, currency = 'EUR'): string {
  try {
    return new Intl.NumberFormat('es-ES', { style: 'currency', currency }).format(amount);
  } catch {
    return `${amount} ${currency}`;
  }
}

function isPaid(plan: AdminPlan | null | undefined): boolean {
  return Boolean(plan && (plan.priceMonthly > 0 || plan.priceYearly > 0));
}

const PAYMENT_LABELS: Record<string, string> = {
  paid: 'Pagado',
  pending: 'Pendiente',
  failed: 'Fallido',
  refunded: 'Reembolsado',
};

export default function MembershipPage() {
  const { role } = useAuth();
  const [data, setData] = useState<CompanySubscription | null>(null);
  const [plans, setPlans] = useState<AdminPlan[]>([]);
  const [payments, setPayments] = useState<AdminPayment[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [changing, setChanging] = useState<string | null>(null);
  const [cycle, setCycle] = useState<BillingCycle>('monthly');
  const canChange = roleAtLeast(role, 'admin');
  const paypalEnabled = Boolean(data?.checkout?.enabled);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('pago') === 'cancelado') {
      setNotice('Has cancelado el pago en PayPal. No se ha realizado ningún cargo.');
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, []);

  useEffect(() => {
    Promise.all([
      api.mySubscription(),
      api.myPayments({ page: 1, pageSize: 20 }),
      api.publicPlans(),
    ])
      .then(([subscription, history, publicPlans]) => {
        setData(subscription);
        setPayments(history.items);
        setPlans(publicPlans.plans);
      })
      .catch((err) =>
        setError(err instanceof ApiError ? err.message : 'No se pudo cargar la membresía'),
      );
  }, []);

  async function payWithPaypal(plan: AdminPlan) {
    setChanging(plan.id);
    setError(null);
    setNotice(null);
    try {
      const { approveUrl } = await api.startPaypalCheckout(plan.id, cycle);
      window.location.assign(approveUrl);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo iniciar el pago con PayPal');
      setChanging(null);
    }
  }

  async function changePlan(plan: AdminPlan) {
    const losesPaidTime =
      isPaid(data?.plan) && data?.subscription?.status === 'active' && !isPaid(plan);
    const leavesCustom = Boolean(data?.plan && isCustomPlan(data.plan));
    const message = losesPaidTime
      ? `¿Cambiar al plan ${plan.name}? Perderás el tiempo restante del plan de pago actual.`
      : leavesCustom
        ? `¿Cambiar al plan ${plan.name}? Para volver a ${data?.plan?.name} tendrás que contactar con FIVERTEN.`
        : `¿Cambiar al plan ${plan.name}?`;
    const kept = planHighlights(plan).filter((item) => item.included);
    const lost = (data?.plan ? planHighlights(data.plan) : [])
      .filter((item) => item.included && !kept.some((other) => other.label === item.label))
      .map((item) => item.label);
    const warning = lost.length > 0 ? `\n\nDejarás de tener: ${lost.join(', ')}.` : '';
    if (!window.confirm(message + warning)) return;
    setChanging(plan.id);
    setError(null);
    setNotice(null);
    try {
      await api.changeMyPlan(plan.id);
      setData(await api.mySubscription());
      setNotice(`Plan actualizado a ${plan.name}.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo cambiar de plan');
    } finally {
      setChanging(null);
    }
  }

  const status = data?.subscription
    ? (STATUS_LABELS[data.subscription.status] ?? {
        label: data.subscription.status,
        tone: 'bg-slate-100 text-slate-600',
      })
    : null;

  return (
    <DashboardShell
      active="membership"
      title="Plan y facturación"
      subtitle="Suscripción, límites y facturación de tu empresa"
    >
      <div className="mx-auto max-w-3xl space-y-5">
        {error && <Alert tone="error">{error}</Alert>}
        {notice && <Alert tone="success">{notice}</Alert>}

        {!data ? (
          <p className="text-sm text-slate-500">Cargando membresía…</p>
        ) : (
          <>
            <section className="rounded-xl border border-slate-200 bg-white p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    {data.plan?.name ?? 'Sin plan'}
                  </h2>
                  <p className="mt-1 text-xs text-slate-500">
                    {data.plan?.description ?? 'Contacta con soporte para contratar un plan.'}
                  </p>
                </div>
                {status && <Badge label={status.label} tone={status.tone} />}
              </div>
              {data.subscription && data.plan && data.subscription.plan.id !== data.plan.id && (
                <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700">
                  Tu suscripción al plan {data.subscription.plan.name} ha terminado: se aplican los
                  límites de {data.plan.name}.
                </p>
              )}

              <div className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                <Metric
                  label="Precio mensual"
                  value={money(data.plan?.priceMonthly ?? 0, data.plan?.currency)}
                />
                <Metric
                  label="Precio anual"
                  value={money(data.plan?.priceYearly ?? 0, data.plan?.currency)}
                />
                <Metric
                  label="Reseñas incluidas"
                  value={data.plan?.reviewLimit ? String(data.plan.reviewLimit) : 'Ilimitadas'}
                />
                <Metric
                  label="Usuarios incluidos"
                  value={data.plan?.userLimit ? String(data.plan.userLimit) : 'Ilimitados'}
                />
              </div>

              <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
                <div className="rounded-lg bg-slate-50 px-3 py-2">
                  <p className="text-xs text-slate-500">Usuarios e invitaciones</p>
                  <p className="text-lg font-bold text-slate-900">
                    {data.usage.users}
                    {data.plan?.userLimit ? ` / ${data.plan.userLimit}` : ''}
                  </p>
                </div>
                <div className="rounded-lg bg-slate-50 px-3 py-2">
                  <p className="text-xs text-slate-500">Reseñas recibidas</p>
                  <p className="text-lg font-bold text-slate-900">
                    {data.usage.reviews}
                    {data.plan?.reviewLimit ? ` / ${data.plan.reviewLimit}` : ''}
                  </p>
                </div>
              </div>

              {data.subscription && (
                <dl className="mt-4 grid grid-cols-1 gap-2 border-t border-slate-100 pt-4 text-sm sm:grid-cols-2">
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-500">Ciclo</dt>
                    <dd className="font-medium text-slate-900">
                      {data.subscription.billingCycle === 'yearly' ? 'Anual' : 'Mensual'}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-500">
                      {isPaid(data.plan) ? 'Pagado hasta el' : 'Renueva el'}
                    </dt>
                    <dd className="font-medium text-slate-900">
                      {new Date(data.subscription.currentPeriodEnd).toLocaleDateString('es-ES')}
                    </dd>
                  </div>
                  {data.subscription.cancelAtPeriodEnd && (
                    <p className="text-xs text-amber-600 sm:col-span-2">
                      La suscripción no se renovará al final del periodo.
                    </p>
                  )}
                </dl>
              )}

              {data.subscription?.status === 'past_due' && isPaid(data.plan) && (
                <Alert tone="error">
                  Tu periodo pagado ha vencido. Renueva el plan {data.plan?.name} con PayPal para no
                  volver al plan gratuito.
                </Alert>
              )}

              <p className="mt-4 text-xs text-slate-400">
                Los planes de pago se abonan por adelantado con PayPal (tarjeta o saldo PayPal) y se
                activan al confirmar el pago. Si pagas el mismo plan antes de que venza, el periodo
                se amplía. Para reembolsos o facturas, contacta con soporte.
              </p>
            </section>

            <section className="rounded-xl border border-slate-200 bg-white p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-slate-900">Planes disponibles</h2>
                  <p className="text-xs text-slate-500">
                    Puedes subir o bajar de plan cuando quieras.
                  </p>
                </div>
                <div
                  role="group"
                  aria-label="Ciclo de facturación"
                  className="inline-flex rounded-lg border border-slate-200 p-0.5 text-xs font-semibold"
                >
                  {(['monthly', 'yearly'] as const).map((value) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setCycle(value)}
                      aria-pressed={cycle === value}
                      className={`rounded-md px-3 py-1.5 transition ${
                        cycle === value ? 'bg-blue-600 text-white' : 'text-slate-600'
                      }`}
                    >
                      {value === 'monthly' ? 'Mensual' : 'Anual'}
                    </button>
                  ))}
                </div>
              </div>

              {canChange && !paypalEnabled && plans.some((plan) => isPaid(plan)) && (
                <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700">
                  El pago online no está disponible en este momento. Contacta con soporte para
                  contratar un plan de pago.
                </p>
              )}

              {!canChange && (
                <p className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">
                  Solo el propietario o un administrador pueden cambiar el plan.
                </p>
              )}

              {plans.length === 0 ? (
                <p className="mt-3 text-sm text-slate-500">No hay planes disponibles.</p>
              ) : (
                <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {plans.map((plan) => {
                    const current = data.plan?.id === plan.id;
                    const paid = isPaid(plan);
                    const custom = isCustomPlan(plan);
                    const price = cycle === 'yearly' ? plan.priceYearly : plan.priceMonthly;
                    const cycleAvailable = !paid || price > 0;
                    // Un plan de pago se puede volver a pagar (renovar) aunque sea el actual.
                    const renewable =
                      current &&
                      paid &&
                      (data.subscription?.billingCycle === cycle ||
                        data.subscription?.status === 'past_due');
                    const disabled =
                      !canChange ||
                      changing !== null ||
                      !cycleAvailable ||
                      (paid ? !paypalEnabled || (current && !renewable) : current);
                    const label =
                      changing === plan.id
                        ? paid
                          ? 'Redirigiendo a PayPal…'
                          : 'Cambiando…'
                        : !cycleAvailable
                          ? `Sin precio ${cycle === 'yearly' ? 'anual' : 'mensual'}`
                          : paid
                            ? renewable
                              ? 'Renovar con PayPal'
                              : current
                                ? 'Plan actual'
                                : 'Pagar con PayPal'
                            : current
                              ? 'Plan actual'
                              : 'Cambiar a este plan';
                    return (
                      <article
                        key={plan.id}
                        className={`flex flex-col rounded-xl border p-4 ${
                          current
                            ? 'border-blue-300 bg-blue-50/40 ring-1 ring-blue-200'
                            : 'border-slate-200'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-sm font-bold text-slate-900">{plan.name}</h3>
                          {current && (
                            <Badge label="Plan actual" tone="bg-blue-100 text-blue-700" />
                          )}
                        </div>
                        <p className="mt-1 text-2xl font-bold text-slate-900">
                          {price > 0
                            ? money(price, plan.currency)
                            : custom
                              ? 'A medida'
                              : paid
                                ? '—'
                                : 'Gratis'}
                          {price > 0 && (
                            <span className="text-xs font-medium text-slate-500">
                              {cycle === 'yearly' ? '/año' : '/mes'}
                            </span>
                          )}
                        </p>
                        <p className="mt-1 min-h-[36px] text-xs text-slate-500">
                          {plan.description ?? 'Plan de FIVERTEN'}
                        </p>
                        <ul className="mt-2 space-y-1 text-xs text-slate-600">
                          <li>
                            {plan.reviewLimit
                              ? `${plan.reviewLimit} reseñas`
                              : 'Reseñas ilimitadas'}
                          </li>
                          <li>
                            {plan.userLimit ? `${plan.userLimit} usuarios` : 'Usuarios ilimitados'}
                          </li>
                          {planHighlights(plan)
                            .filter((item) => item.included)
                            .map((item) => (
                              <li key={item.label}>· {item.label}</li>
                            ))}
                        </ul>
                        {custom && !current ? (
                          <Link
                            href="/app/soporte"
                            className="mt-4 w-full rounded-lg border border-slate-200 px-3 py-2 text-center text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                          >
                            Contactar con FIVERTEN
                          </Link>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void (paid ? payWithPaypal(plan) : changePlan(plan))}
                            disabled={disabled}
                            className={`mt-4 w-full rounded-lg px-3 py-2 text-xs font-semibold transition disabled:opacity-60 ${
                              current && !renewable
                                ? 'border border-blue-200 bg-white text-blue-700'
                                : paid
                                  ? 'bg-[#ffc439] text-slate-900 hover:bg-[#f2ba36]'
                                  : 'bg-blue-600 text-white hover:bg-blue-700'
                            }`}
                          >
                            {label}
                          </button>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
              <p className="mt-3 text-[11px] text-slate-400">
                Si el nuevo plan no cubre tu uso actual, el cambio se bloqueará hasta que reduzcas
                usuarios o reseñas.
              </p>
            </section>

            <section className="rounded-xl border border-slate-200 bg-white p-5">
              <h2 className="text-base font-bold text-slate-900">Historial de pagos</h2>
              {payments.length === 0 ? (
                <p className="mt-2 text-sm text-slate-500">Todavía no hay pagos registrados.</p>
              ) : (
                <ul className="mt-3 divide-y divide-slate-100">
                  {payments.map((payment) => (
                    <li
                      key={payment.id}
                      className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"
                    >
                      <div>
                        <p className="font-semibold text-slate-900">
                          {money(payment.amount, payment.currency)}
                          {payment.method === 'paypal' && (
                            <span className="ml-2 text-xs font-medium text-slate-500">PayPal</span>
                          )}
                        </p>
                        <p className="text-xs text-slate-500">
                          {new Date(payment.createdAt).toLocaleDateString('es-ES')}
                          {payment.reference ? ` · ${payment.reference}` : ''}
                        </p>
                      </div>
                      <span className="text-xs font-semibold text-slate-600">
                        {PAYMENT_LABELS[payment.status] ?? payment.status}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </div>
    </DashboardShell>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-slate-50 px-3 py-2">
      <p className="text-lg font-bold text-slate-900">{value}</p>
      <p className="text-[11px] text-slate-500">{label}</p>
    </div>
  );
}
