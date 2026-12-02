import { expect, test, type Page } from '@playwright/test';
import {
  PDF,
  PNG,
  apiCall,
  login,
  noHorizontalOverflow,
  qaAccount,
  register,
  watch,
} from './qa-helpers';

/** QA del modulo Documentos (/app/documentos) contra PRODUCCION. */

const A = qaAccount('docs-a');
const B = qaAccount('docs-b');

const fileInput = (page: Page) => page.getByLabel('Archivo (PDF o imagen, máx. 10 MB)');

async function open(page: Page) {
  await page.goto('/app/documentos', { waitUntil: 'networkidle' });
  await expect(page.getByRole('heading', { name: 'Documentos subidos' })).toBeVisible();
}

interface Doc {
  id: string;
  filename: string;
  category: string;
  version?: number;
  issuer?: string | null;
  documentNumber?: string | null;
  issueDate?: string | null;
  expiryDate?: string | null;
}

async function myDocs(page: Page, auth: string): Promise<Doc[]> {
  const res = await apiCall(page, auth, 'GET', '/organizations/me/verification');
  expect(res.status).toBe(200);
  return (JSON.parse(res.body).request?.documents ?? []) as Doc[];
}

test.describe('Modulo Documentos', () => {
  test('registro de las cuentas QA (A y B)', async ({ page }) => {
    await register(page, A);
    await page.context().clearCookies();
    await register(page, B);
  });

  test('1. carga inicial: estado, sin documentos y documentos que faltan', async ({ page }) => {
    await login(page, A);
    const problems = watch(page);
    await open(page);
    await expect(page.getByRole('heading', { name: A.company })).toBeVisible();
    await expect(page.getByRole('definition').filter({ hasText: /^Sin verificar$/ })).toBeVisible();
    await expect(page.getByText('Sin enviar', { exact: true })).toBeVisible();
    await expect(page.getByText('Todavía no hay documentos.')).toBeVisible();
    await expect(page.getByText(/^Faltan: /)).toBeVisible();
    await expect(page.getByRole('link', { name: /Gestionar proyectos y evidencias/ })).toHaveAttribute('href', '/app/proyectos');
    await expect(page.getByRole('link', { name: /Enviar solicitud y ver sello/ })).toHaveAttribute('href', '/app/sello');
    const options = await page.getByLabel('Tipo de documento').locator('option').allTextContents();
    expect(options).toEqual([
      'Identidad del representante',
      'Documento fiscal (CIF/NIF)',
      'Comprobante de domicilio',
      'Proyecto o evidencia',
      'Otro documento',
    ]);
    expect(problems).toEqual([]);
  });

  test('2. subir PDF con datos opcionales; se guardan y el formulario se limpia', async ({ page }) => {
    const auth = await login(page, A);
    const problems = watch(page);
    await open(page);
    await page.getByLabel('Tipo de documento').selectOption('identity');
    await page.getByLabel('Emisor (opcional)').fill('Policía Nacional');
    await page.getByLabel('Número de documento (opcional)').fill('12345678Z');
    await page.getByLabel('Fecha de emisión (opcional)').fill('2024-01-15');
    await page.getByLabel('Fecha de caducidad (opcional)').fill('2034-01-15');
    await fileInput(page).setInputFiles({ name: 'dni-representante.pdf', mimeType: 'application/pdf', buffer: PDF });
    await expect(page.getByText('Documento añadido. Recuerda enviar la solicitud cuando esté todo.')).toBeVisible();

    const row = page.locator('li', { hasText: 'dni-representante.pdf' });
    await expect(row).toBeVisible();
    await expect(row).toContainText('Identidad del representante · v1');
    await expect(row).toContainText('Policía Nacional · 12345678Z · Válido hasta 15 ene 2034');
    await expect(row).toContainText(/SHA-256 [0-9a-f]{12}…/);
    await expect(page.getByLabel('Emisor (opcional)')).toHaveValue('');
    await expect(page.getByLabel('Número de documento (opcional)')).toHaveValue('');
    await expect(page.getByLabel('Fecha de emisión (opcional)')).toHaveValue('');
    await expect(page.getByLabel('Fecha de caducidad (opcional)')).toHaveValue('');
    await expect(page.getByText(/^Faltan: /)).not.toContainText('Identidad del representante');

    const docs = await myDocs(page, auth);
    const doc = docs.find((d) => d.filename === 'dni-representante.pdf');
    expect(doc?.issueDate?.slice(0, 10)).toBe('2024-01-15');
    expect(doc?.expiryDate?.slice(0, 10)).toBe('2034-01-15');
    expect(problems).toEqual([]);
  });

  test('3. misma categoria crea version nueva; imagen en otra categoria', async ({ page }) => {
    await login(page, A);
    const problems = watch(page);
    await open(page);
    await page.getByLabel('Tipo de documento').selectOption('identity');
    await fileInput(page).setInputFiles({ name: 'dni-v2.pdf', mimeType: 'application/pdf', buffer: PDF });
    await expect(page.locator('li', { hasText: 'dni-v2.pdf' })).toContainText('Identidad del representante · v2');

    await page.getByLabel('Tipo de documento').selectOption('tax');
    await fileInput(page).setInputFiles({ name: 'cif.png', mimeType: 'image/png', buffer: PNG });
    await expect(page.locator('li', { hasText: 'cif.png' })).toContainText('Documento fiscal (CIF/NIF) · v1');

    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.locator('li', { hasText: '.pdf' }).or(page.locator('li', { hasText: '.png' }))).toHaveCount(3);
    expect(problems).toEqual([]);
  });

  test('4. archivos invalidos: mas de 10 MB, formato no permitido, PDF falso', async ({ page }) => {
    const auth = await login(page, A);
    await open(page);
    const before = (await myDocs(page, auth)).length;

    const big = Buffer.concat([PDF, Buffer.alloc(10 * 1024 * 1024 + 10)]);
    await fileInput(page).setInputFiles({ name: 'grande.pdf', mimeType: 'application/pdf', buffer: big });
    await expect(page.getByText('El archivo supera el máximo de 10 MB')).toBeVisible();

    await fileInput(page).setInputFiles({ name: 'notas.txt', mimeType: 'text/plain', buffer: Buffer.from('hola') });
    await expect(page.getByText(/Formato no permitido/)).toBeVisible();

    await fileInput(page).setInputFiles({
      name: 'falso.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('MZ\x90\x00 esto es un ejecutable, no un PDF'),
    });
    await expect(page.locator('[role="alert"], .text-red-700, .bg-red-50').first()).toBeVisible();
    await expect(page.locator('li', { hasText: 'falso.pdf' })).toHaveCount(0);
    expect((await myDocs(page, auth)).length).toBe(before);
  });

  test('5. fechas incoherentes (caducidad antes de emision)', async ({ page }) => {
    const auth = await login(page, A);
    await open(page);
    await page.getByLabel('Tipo de documento').selectOption('other');
    await page.getByLabel('Fecha de emisión (opcional)').fill('2025-06-01');
    await page.getByLabel('Fecha de caducidad (opcional)').fill('2020-01-01');
    await fileInput(page).setInputFiles({ name: 'fechas-mal.pdf', mimeType: 'application/pdf', buffer: PDF });
    await expect(page.getByText('La fecha de caducidad no puede ser anterior a la de emisión')).toBeVisible();
    expect((await myDocs(page, auth)).some((d) => d.filename === 'fechas-mal.pdf')).toBe(false);
  });

  test('6. descargar el propio documento (tambien con acentos en el nombre)', async ({ page }) => {
    const auth = await login(page, A);
    await open(page);
    await page.getByLabel('Tipo de documento').selectOption('address');
    await fileInput(page).setInputFiles({ name: 'Recibo luz junio — Peñalara.pdf', mimeType: 'application/pdf', buffer: PDF });
    await expect(page.locator('li', { hasText: 'Peñalara' })).toBeVisible();

    const docs = await myDocs(page, auth);
    const plain = docs.find((d) => d.filename === 'dni-representante.pdf')!;
    const accented = docs.find((d) => d.filename.includes('Peñalara'))!;
    const res = await apiCall(page, auth, 'GET', `/organizations/me/verification/documents/${plain.id}`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/pdf');
    expect(res.headers['cache-control']).toContain('no-store');
    expect(res.body.startsWith('%PDF-')).toBe(true);

    const res2 = await apiCall(page, auth, 'GET', `/organizations/me/verification/documents/${accented.id}`);
    expect(res2.status, res2.body.slice(0, 200)).toBe(200);
    expect(decodeURIComponent(res2.headers['content-disposition'].split("UTF-8''")[1])).toBe(
      'Recibo luz junio — Peñalara.pdf',
    );
  });

  test('7. aislamiento: B no puede ver ni borrar documentos de A', async ({ browser }) => {
    const ctxA = await browser.newContext();
    const pageA = await ctxA.newPage();
    const authA = await login(pageA, A);
    const docA = (await myDocs(pageA, authA))[0];

    const ctxB = await browser.newContext();
    const pageB = await ctxB.newPage();
    const authB = await login(pageB, B);
    await open(pageB);
    await expect(pageB.getByText('Todavía no hay documentos.')).toBeVisible();
    const get = await apiCall(pageB, authB, 'GET', `/organizations/me/verification/documents/${docA.id}`);
    const del = await apiCall(pageB, authB, 'DELETE', `/organizations/me/verification/documents/${docA.id}`);
    expect(get.status, get.body).toBe(404);
    expect(del.status, del.body).toBe(404);
    const ctxAnon = await browser.newContext();
    const anon = await ctxAnon.request.get(`/api/organizations/me/verification/documents/${docA.id}`);
    expect([401, 403]).toContain(anon.status());
    await ctxAnon.close();

    expect((await myDocs(pageA, authA)).some((d) => d.id === docA.id), 'el documento de A sigue').toBe(true);
    await ctxA.close();
    await ctxB.close();
  });

  test('8. quitar un documento', async ({ page }) => {
    const auth = await login(page, A);
    const problems = watch(page);
    await open(page);
    const row = page.locator('li', { hasText: 'cif.png' });
    await row.getByRole('button', { name: 'Quitar' }).click();
    await expect(page.getByText('Documento eliminado')).toBeVisible();
    await expect(page.locator('li', { hasText: 'cif.png' })).toHaveCount(0);
    expect((await myDocs(page, auth)).some((d) => d.filename === 'cif.png')).toBe(false);
    await expect(page.getByText(/^Faltan: /)).toContainText('Documento fiscal (CIF/NIF)');
    expect(problems).toEqual([]);
  });

  test('9. adaptacion movil', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    await login(page, A);
    await open(page);
    await noHorizontalOverflow(page, '/app/documentos');
    await ctx.close();
  });
});
