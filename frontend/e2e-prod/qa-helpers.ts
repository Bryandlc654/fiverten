import { expect, type Page } from '@playwright/test';

/**
 * Utilidades comunes del QA de produccion por modulo. Las cuentas usan el
 * simulador de SES (no se envia correo real) y se dan de baja despues con
 * deploy/aws/qa-cleanup.sql.
 */

// QA_STAMP fija las cuentas para toda la ejecucion: Playwright reinicia el
// proceso tras un fallo y Date.now() cambiaria.
export const STAMP = Number(process.env.QA_STAMP ?? Date.now());

export interface QaAccount {
  email: string;
  password: string;
  company: string;
  first: string;
  last: string;
}

export function qaAccount(tag: string): QaAccount {
  return {
    email: `success+fiverten-qa-${tag}-${STAMP}@simulator.amazonses.com`,
    password: `Qa-${tag}-${STAMP}!x`,
    company: `QA ${tag} ${STAMP}`,
    first: 'QA',
    last: tag,
  };
}

export const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
export const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Count 0/Kids[]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
);

/** Errores 5xx, peticiones caidas, errores JS y de consola de la pagina. */
export function watch(page: Page) {
  const problems: string[] = [];
  page.on('response', (r) => {
    if (r.status() >= 500) problems.push(`${r.status()} ${r.request().method()} ${r.url()}`);
  });
  page.on('requestfailed', (r) => {
    const err = r.failure()?.errorText ?? '';
    if (!/ERR_ABORTED/.test(err)) problems.push(`FAILED ${r.url()} ${err}`);
  });
  page.on('pageerror', (e) => problems.push(`JS ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(`CONSOLE ${m.text()}`);
  });
  return problems;
}

export async function register(page: Page, qa: QaAccount) {
  await page.goto('/register', { waitUntil: 'networkidle' });
  await page.getByLabel('Nombre de la empresa').fill(qa.company);
  await page.getByLabel('Nombre', { exact: true }).fill(qa.first);
  await page.getByLabel('Apellidos').fill(qa.last);
  await page.getByLabel('Correo electrónico').fill(qa.email);
  await page.getByLabel('Contraseña').fill(qa.password);
  await page.getByRole('button', { name: 'Crear cuenta' }).click();
  await page.waitForURL('**/app');
}

/** Inicia sesion y devuelve la cabecera Authorization que usa la app. */
export async function login(page: Page, qa: QaAccount): Promise<string> {
  await page.goto('/login', { waitUntil: 'networkidle' });
  await page.getByLabel('Correo corporativo').fill(qa.email);
  await page.getByLabel('Contraseña').fill(qa.password);
  const token = page.waitForRequest(
    (r) => /\/api\//.test(r.url()) && Boolean(r.headers()['authorization']),
  );
  await page.getByRole('button', { name: 'Acceder' }).click();
  await page.waitForURL('**/app');
  return (await token).headers()['authorization'];
}

export interface ApiResult {
  status: number;
  body: string;
  headers: Record<string, string>;
}

/** Llamada a la API desde la pagina (misma cookie y token que la app). */
export async function apiCall(
  page: Page,
  auth: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<ApiResult> {
  return page.evaluate(
    async ({ auth, method, path, body }) => {
      const r = await fetch(`/api${path}`, {
        method,
        credentials: 'include',
        headers: {
          Authorization: auth,
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const headers: Record<string, string> = {};
      r.headers.forEach((v, k) => (headers[k] = v));
      return { status: r.status, body: await r.text(), headers };
    },
    { auth, method, path, body },
  );
}

export async function noHorizontalOverflow(page: Page, label: string) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect.soft(overflow, `${label}: desbordamiento horizontal (px)`).toBeLessThanOrEqual(1);
}
