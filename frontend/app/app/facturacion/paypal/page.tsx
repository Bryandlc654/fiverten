'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import DashboardShell from '../../../../components/DashboardShell';
import { Alert } from '../../../../components/ui';
import { ApiError, api, type AdminSubscription } from '../../../../lib/api';

type State =
  | { kind: 'loading' }
  | { kind: 'paid'; subscription: AdminSubscription }
  | { kind: 'pending' }
  | { kind: 'error'; message: string };

/**
 * PayPal redirige aquí tras aprobar el pago (?token=<orderId>&PayerID=...).
 * Se captura la orden en el backend, que activa el plan.
 */
export default function PaypalReturnPage() {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const orderId = new URLSearchParams(window.location.search).get('token');
    if (!orderId) {
      setState({ kind: 'error', message: 'Falta la referencia del pago de PayPal.' });
      return;
    }
    api
      .capturePaypalCheckout(orderId)
      .then((result) => {
        if (result.status === 'paid') {
          setState({ kind: 'paid', subscription: result.subscription });
        } else if (result.status === 'pending') {
          setState({ kind: 'pending' });
        } else {
          setState({
            kind: 'error',
            message: 'PayPal no ha completado el cobro. No se ha activado el plan.',
          });
        }
      })
      .catch((err) =>
        setState({
          kind: 'error',
          message: err instanceof ApiError ? err.message : 'No se pudo confirmar el pago.',
        }),
      );
  }, []);

  return (
    <DashboardShell active="membership" title="Pago con PayPal" subtitle="Confirmación del pago">
      <div className="mx-auto max-w-xl space-y-4">
        {state.kind === 'loading' && (
          <section className="rounded-xl border border-slate-200 bg-white p-6 text-center">
            <p className="text-sm font-semibold text-slate-900">Confirmando tu pago…</p>
            <p className="mt-1 text-xs text-slate-500">No cierres ni recargues esta página.</p>
          </section>
        )}

        {state.kind === 'paid' && (
          <>
            <Alert tone="success">
              Pago completado. Tu plan {state.subscription.plan.name} está activo hasta el{' '}
              {new Date(state.subscription.currentPeriodEnd).toLocaleDateString('es-ES')}.
            </Alert>
            <Link
              href="/app/facturacion"
              className="inline-block rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
            >
              Volver a Plan y facturación
            </Link>
          </>
        )}

        {state.kind === 'pending' && (
          <>
            <Alert tone="success">
              PayPal ha recibido el pago, pero todavía está en revisión. Activaremos el plan en
              cuanto PayPal lo confirme; no necesitas volver a pagar.
            </Alert>
            <Link href="/app/facturacion" className="text-sm font-semibold text-blue-700">
              Volver a Plan y facturación
            </Link>
          </>
        )}

        {state.kind === 'error' && (
          <>
            <Alert tone="error">{state.message}</Alert>
            <Link href="/app/facturacion" className="text-sm font-semibold text-blue-700">
              Volver a Plan y facturación e intentarlo de nuevo
            </Link>
          </>
        )}
      </div>
    </DashboardShell>
  );
}
