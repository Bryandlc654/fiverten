'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { API_URL, ApiError, api, type PaypalConfig } from '../../lib/api';
import { Alert, Badge, Field, inputClass } from '../ui';

const WEBHOOK_EVENTS = [
  'Checkout order approved',
  'Payment capture completed',
  'Payment capture denied',
  'Payment capture declined',
  'Payment capture refunded',
  'Payment capture reversed',
];

type Environment = PaypalConfig['environment'];

/** Credenciales de PayPal gestionadas por el super admin. */
export default function PaypalSettings() {
  const [config, setConfig] = useState<PaypalConfig | null>(null);
  const [environment, setEnvironment] = useState<Environment>('live');
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [webhookId, setWebhookId] = useState('');
  const [brandName, setBrandName] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  function apply(data: PaypalConfig) {
    setConfig(data);
    // Sin configurar todavía: se propone Live, que es lo que hace falta para cobrar.
    setEnvironment(data.source === 'none' ? 'live' : data.environment);
    setClientId(data.clientId);
    setClientSecret('');
    setWebhookId(data.webhookId);
    setBrandName(data.brandName);
  }

  useEffect(() => {
    api
      .adminGetPaypalConfig()
      .then(apply)
      .catch((err) =>
        setError(
          err instanceof ApiError ? err.message : 'No se pudo cargar la configuración de PayPal',
        ),
      );
  }, []);

  async function run(action: () => Promise<PaypalConfig>, message: string) {
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      apply(await action());
      setSuccess(message);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo guardar');
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void run(
      () =>
        api.adminSavePaypalConfig({ environment, clientId, clientSecret, webhookId, brandName }),
      'PayPal ha aceptado las credenciales y se han guardado.',
    );
  }

  function remove() {
    if (
      !window.confirm(
        '¿Quitar las credenciales de PayPal del panel? Las empresas no podrán pagar si no hay otras en el servidor.',
      )
    )
      return;
    void run(() => api.adminDeletePaypalConfig(), 'Credenciales eliminadas del panel.');
  }

  async function copyWebhook(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('No se pudo copiar. Selecciona la URL y cópiala a mano.');
    }
  }

  if (!config) {
    return error ? (
      <div className="p-5">
        <Alert tone="error">{error}</Alert>
      </div>
    ) : (
      <p className="px-5 py-4 text-sm text-slate-500">Cargando configuración de PayPal…</p>
    );
  }

  // API_URL puede ser relativa (/api con proxy): PayPal necesita la URL completa.
  const webhookUrl = new URL(`${API_URL}/billing/paypal/webhook`, window.location.origin).href;
  const sameApp = clientId.trim() === config.clientId && environment === config.environment;
  const canKeepSecret = config.hasSecret && sameApp;
  const tab = environment === 'live' ? 'Live' : 'Sandbox';

  return (
    <div className="grid grid-cols-1 gap-6 p-5 lg:grid-cols-2">
      <form onSubmit={submit} className="space-y-4" autoComplete="off">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold text-slate-800">Credenciales de PayPal</h3>
          {!config.enabled ? (
            <Badge label="Sin configurar" tone="bg-slate-100 text-slate-600" />
          ) : config.environment === 'live' ? (
            <Badge label="Activo · cobros reales" tone="bg-emerald-50 text-emerald-700" />
          ) : (
            <Badge label="Activo · modo pruebas" tone="bg-amber-50 text-amber-800" />
          )}
        </div>

        {error && <Alert tone="error">{error}</Alert>}
        {success && <Alert tone="success">{success}</Alert>}
        {config.source === 'panel' && !config.hasSecret && (
          <Alert tone="warning">
            El Secret guardado ya no se puede leer. Vuelve a introducirlo para reactivar los pagos.
          </Alert>
        )}
        {config.source === 'env' && (
          <Alert tone="info">
            Se están usando las credenciales del servidor. Si guardas otras aquí, tendrán prioridad.
          </Alert>
        )}

        <Field label="Entorno" className="block">
          <select
            value={environment}
            onChange={(event) => setEnvironment(event.target.value as Environment)}
            className={inputClass}
          >
            <option value="live">Live (cobros reales)</option>
            <option value="sandbox">Sandbox (pruebas)</option>
          </select>
        </Field>
        <Field label="Client ID" className="block">
          <input
            value={clientId}
            onChange={(event) => setClientId(event.target.value)}
            required
            autoComplete="off"
            spellCheck={false}
            className={inputClass}
          />
        </Field>
        <Field label="Secret" className="block">
          <input
            type="password"
            value={clientSecret}
            onChange={(event) => setClientSecret(event.target.value)}
            required={!canKeepSecret}
            autoComplete="new-password"
            placeholder={canKeepSecret ? 'Guardado. Déjalo vacío para conservarlo' : ''}
            className={inputClass}
          />
        </Field>
        <Field
          label={environment === 'live' ? 'Webhook ID' : 'Webhook ID (opcional en pruebas)'}
          className="block"
        >
          <input
            value={webhookId}
            onChange={(event) => setWebhookId(event.target.value)}
            required={environment === 'live'}
            autoComplete="off"
            spellCheck={false}
            className={inputClass}
          />
        </Field>
        <Field label="Nombre que ve el comprador en PayPal" className="block">
          <input
            value={brandName}
            onChange={(event) => setBrandName(event.target.value)}
            maxLength={127}
            className={inputClass}
          />
        </Field>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-blue-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
          >
            {busy ? 'Comprobando…' : 'Comprobar y guardar'}
          </button>
          {config.source === 'panel' && (
            <button
              type="button"
              onClick={remove}
              disabled={busy}
              className="rounded-lg border border-red-200 px-3.5 py-2 text-sm font-semibold text-red-600 hover:bg-red-50 disabled:opacity-60"
            >
              Quitar credenciales
            </button>
          )}
        </div>
        <p className="text-xs text-slate-500">
          El Secret se guarda cifrado y no se vuelve a mostrar.
          {config.updatedAt &&
            ` Última actualización: ${new Date(config.updatedAt).toLocaleString('es-ES')}.`}
        </p>
      </form>

      <div className="h-fit rounded-lg border border-slate-200 p-4 text-sm text-slate-600">
        <h3 className="text-sm font-semibold text-slate-800">Dónde encontrar los datos</h3>
        <ol className="mt-3 list-decimal space-y-3 pl-5">
          <li>
            Entra en{' '}
            <a
              href="https://developer.paypal.com/dashboard/applications"
              target="_blank"
              rel="noreferrer"
              className="font-semibold text-blue-600 hover:underline"
            >
              developer.paypal.com
            </a>{' '}
            con la cuenta Business que recibirá los pagos y abre <strong>Apps & Credentials</strong>
            .
          </li>
          <li>
            Elige la pestaña <strong>{tab}</strong>, crea una app y copia su{' '}
            <strong>Client ID</strong> y su <strong>Secret</strong>.
          </li>
          <li>
            En esa misma app, pulsa <strong>Add webhook</strong> y pega esta URL:
            <span className="mt-2 flex items-center gap-2">
              <code className="min-w-0 flex-1 break-all rounded bg-slate-100 px-2 py-1 text-xs text-slate-800">
                {webhookUrl}
              </code>
              <button
                type="button"
                onClick={() => void copyWebhook(webhookUrl)}
                className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                {copied ? 'Copiada' : 'Copiar'}
              </button>
            </span>
          </li>
          <li>
            Marca estos eventos y guarda:
            <ul className="mt-1 list-disc pl-5 text-xs">
              {WEBHOOK_EVENTS.map((name) => (
                <li key={name}>{name}</li>
              ))}
            </ul>
          </li>
          <li>
            Copia el <strong>Webhook ID</strong> que aparece en la lista y pégalo aquí.
          </li>
        </ol>
      </div>
    </div>
  );
}
