import { expect, test, type Page } from '@playwright/test';

/**
 * QA E2E de PRODUCCION (fiverten.com).
 * - Crea UNA cuenta QA con un correo del simulador de SES (no envia correo real
 *   ni genera rebotes). El id queda en test-results-prod/qa-account.json para limpiarla.
 * - No envia resenas, no hace publico el perfil QA y no toca datos de otras empresas.
 */

const PUBLIC_ORG = process.env.E2E_PUBLIC_ORG ?? 'clinica-dental-sonrisa';
const stamp = Date.now();
const QA = {
  email: `success+fiverten-qa-${stamp}@simulator.amazonses.com`,
  password: `Qa-Prod-${stamp}!x`,
  company: `QA Produccion ${stamp}`,
  first: 'QA',
  last: 'Automatico',
};
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

/** Registra errores 5xx, peticiones caidas y errores de consola de la pagina. */
function watch(page: Page) {
  const problems: string[] = [];
  page.on('response', (r) => {
    if (r.status() >= 500) problems.push(`${r.status()} ${r.request().method()} ${r.url()}`);
  });
  page.on('requestfailed', (r) => {
    const err = r.failure()?.errorText ?? '';
    // Navegaciones abortadas a proposito por el router de Next no son fallos.
    if (!/ERR_ABORTED/.test(err)) problems.push(`FAILED ${r.url()} ${err}`);
  });
  page.on('pageerror', (e) => problems.push(`JS ${e.message}`));
  return problems;
}

async function login(page: Page, email = QA.email, password = QA.password) {
  await page.goto('/login', { waitUntil: 'networkidle' });
  const emailField = page.getByLabel('Correo corporativo');
  await emailField.fill(email);
  await expect(emailField).toHaveValue(email);
  await page.getByLabel('Contraseña').fill(password);
  await page.getByRole('button', { name: 'Acceder' }).click();
}

test.describe('Publico (anonimo)', () => {
  test('home carga sin errores @mobile', async ({ page }) => {
    const problems = watch(page);
    const res = await page.goto('/', { waitUntil: 'networkidle' });
    expect(res?.status()).toBe(200);
    await expect(page).toHaveTitle(/FIVERTEN/);
    await expect(page.getByText(/Todos los derechos reservados/).first()).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow, 'desbordamiento horizontal (px)').toBeLessThanOrEqual(1);
    expect(problems).toEqual([]);
  });

  const pages: [string, RegExp | string][] = [
    ['/como-funciona', 'Cómo funciona FIVERTEN'],
    ['/trust-center', 'Trust Center'],
    ['/metodologia', 'Criterios y políticas de verificación'],
    ['/verificar-empresa', 'Obtén el sello de empresa verificada'],
    ['/recursos', 'Guías y contenidos'],
    ['/empresas', 'Empresas verificadas'],
    ['/precios', /./],
    ['/soluciones', /./],
    ['/forgot-password', /./],
  ];
  for (const [path, heading] of pages) {
    test(`pagina ${path}`, async ({ page }) => {
      const problems = watch(page);
      const res = await page.goto(path, { waitUntil: 'networkidle' });
      expect(res?.status()).toBe(200);
      await expect(page.getByRole('heading', { name: heading }).first()).toBeVisible();
      expect(problems).toEqual([]);
    });
  }

  // Login y registro no tienen encabezado: se comprueba el formulario.
  for (const [path, button] of [['/login', 'Acceder'], ['/register', 'Crear cuenta']]) {
    test(`pagina ${path} @mobile`, async ({ page }) => {
      const problems = watch(page);
      const res = await page.goto(path, { waitUntil: 'networkidle' });
      expect(res?.status()).toBe(200);
      await expect(page.getByLabel('Contraseña')).toBeVisible();
      await expect(page.getByRole('button', { name: button })).toBeVisible();
      expect(problems).toEqual([]);
    });
  }

  test('directorio y perfil publico de una empresa real', async ({ page }) => {
    const problems = watch(page);
    await page.goto('/empresas', { waitUntil: 'networkidle' });
    const card = page.getByRole('article').filter({ hasText: 'Clínica Dental Sonrisa' }).first();
    await expect(card).toBeVisible();

    for (const sub of ['', '/opiniones', '/proyectos', '/documentacion', '/certificaciones']) {
      const res = await page.goto(`/empresa/${PUBLIC_ORG}${sub}`, { waitUntil: 'networkidle' });
      expect(res?.status(), `/empresa/${PUBLIC_ORG}${sub}`).toBe(200);
      await expect(
        page.getByRole('heading', { name: /Clínica Dental Sonrisa/ }).first(),
      ).toBeVisible();
    }
    // Las opiniones publicadas se muestran.
    await page.goto(`/empresa/${PUBLIC_ORG}/opiniones`, { waitUntil: 'networkidle' });
    await expect(
      page.getByRole('heading', { name: 'Experiencias reales. Proyectos comprobados.' }),
    ).toBeVisible();
    expect(problems).toEqual([]);
  });

  test('formulario de resena publica se muestra (sin enviar)', async ({ page }) => {
    const problems = watch(page);
    const res = await page.goto(`/review/${PUBLIC_ORG}`, { waitUntil: 'networkidle' });
    expect(res?.status()).toBe(200);
    await expect(page.locator('form, textarea').first()).toBeVisible();
    expect(problems).toEqual([]);
  });

  test('API publica y proteccion de rutas', async ({ page }) => {
    await page.goto('/login');
    const api = await page.evaluate(async (slug) => {
      const get = async (u: string) => {
        const r = await fetch(u, { credentials: 'include' });
        let body: unknown = null;
        try { body = await r.json(); } catch { /* sin JSON */ }
        return { status: r.status, body };
      };
      return {
        health: await get('/api/health'),
        me: await get('/api/auth/me'),
        info: await get('/api/public/verification-info'),
        org: await get(`/api/public/organizations/${slug}/verification`),
      };
    }, PUBLIC_ORG);
    expect(api.health.status).toBe(200);
    expect(api.health.body).toMatchObject({ status: 'ok', database: 'up', migrations: 28 });
    expect(api.me.status).toBe(401);
    expect(api.info.status).toBe(200);
    expect(api.org.status).toBe(200);

    await page.goto('/app');
    await page.waitForURL(/\/login/);
  });

  test('ruta inexistente devuelve 404', async ({ page }) => {
    const res = await page.goto('/esta-ruta-no-existe-qa');
    expect(res?.status()).toBe(404);
  });

  test('login con credenciales invalidas muestra error', async ({ page }) => {
    await login(page, `nadie-${stamp}@simulator.amazonses.com`, 'PasswordIncorrecta1!');
    await expect(page.getByTestId('auth-error')).toBeVisible();
    await expect(page).toHaveURL(/\/login$/);
  });
});

test.describe('Cuenta de empresa (QA)', () => {
  test.describe.configure({ mode: 'serial' });
  test('registro crea la cuenta y entra al panel', async ({ page }, info) => {
    const problems = watch(page);
    await page.goto('/register', { waitUntil: 'networkidle' });
    await page.getByLabel('Nombre de la empresa').fill(QA.company);
    await page.getByLabel('Nombre', { exact: true }).fill(QA.first);
    await page.getByLabel('Apellidos').fill(QA.last);
    await page.getByLabel('Correo electrónico').fill(QA.email);
    await page.getByLabel('Contraseña').fill(QA.password);
    await page.getByRole('button', { name: 'Crear cuenta' }).click();
    await page.waitForURL('**/app');
    await expect(page.getByRole('heading', { name: QA.company })).toBeVisible();
    await expect(page.getByText(`${QA.first} ${QA.last}`).first()).toBeVisible();
    const fs = await import('fs');
    fs.mkdirSync(info.project.outputDir, { recursive: true });
    fs.writeFileSync(`${info.project.outputDir}/qa-account.json`, JSON.stringify({ email: QA.email }));
    expect(problems).toEqual([]);
  });

  test('cierre de sesion, login y sesion persistente tras recargar', async ({ page }) => {
    await login(page);
    await page.waitForURL('**/app');
    // La cookie de refresco (Secure, detras de Caddy) mantiene la sesion.
    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.getByRole('heading', { name: QA.company })).toBeVisible();
    const cookies = await page.context().cookies();
    const refresh = cookies.find((c) => c.name === 'fiverten_refresh');
    expect(refresh, 'cookie de refresco').toBeTruthy();
    expect(refresh?.secure).toBe(true);
    expect(refresh?.httpOnly).toBe(true);

    await page.getByRole('button', { name: 'Menú de usuario' }).click();
    await page.getByRole('menuitem', { name: 'Cerrar sesión' }).click();
    await page.waitForURL('**/login');
    await page.goto('/app');
    await page.waitForURL(/\/login/);
  });

  test('todas las secciones del panel cargan', async ({ page }) => {
    await login(page);
    await page.waitForURL('**/app');
    const problems = watch(page);
    const routes: [string, string][] = [
      ['/app/perfil', 'Perfil'],
      ['/app/perfil/cuenta', 'Mi cuenta'],
      ['/app/documentos', 'Documentos'],
      ['/app/proyectos', 'Proyectos'],
      ['/app/clientes', 'Clientes'],
      ['/app/opiniones', 'Opiniones'],
      ['/app/sello', 'Sello y embeds'],
      ['/app/analytics', 'Analítica'],
      ['/app/facturacion', 'Plan y facturación'],
      ['/app/configuracion', 'Equipo y configuración'],
      ['/app/configuracion/seguridad', /Seguridad/],
      ['/app/casos', /./],
      ['/app/soporte', /./],
    ] as [string, string][];
    for (const [path, heading] of routes) {
      await page.goto(path, { waitUntil: 'networkidle' });
      await expect(
        page.getByRole('heading', { name: heading, exact: typeof heading === 'string' }).first(),
        path,
      ).toBeVisible();
    }
    expect(problems).toEqual([]);
  });

  test('editar datos de la cuenta y que persistan', async ({ page }) => {
    await login(page);
    await page.waitForURL('**/app');
    await page.goto('/app/perfil/cuenta', { waitUntil: 'networkidle' });
    await page.getByLabel('Teléfono').fill('+34 600 000 000');
    await page.getByRole('button', { name: 'Guardar cambios' }).click();
    await expect(page.getByText('Perfil actualizado.')).toBeVisible();
    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.getByLabel('Teléfono')).toHaveValue('+34 600 000 000');
  });

  test('subir logo (S3 + CloudFront) y guardarlo', async ({ page }) => {
    await login(page);
    await page.waitForURL('**/app');
    const problems = watch(page);
    await page.goto('/app/perfil', { waitUntil: 'networkidle' });
    await page
      .locator('input[type="file"][accept^="image/png"]')
      .first()
      .setInputFiles({ name: 'qa-logo.png', mimeType: 'image/png', buffer: PNG });
    await expect(page.getByText('Cambiar logo').first()).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Guardar cambios' }).click();
    await page.waitForLoadState('networkidle');
    // Tras recargar, el logo guardado se pide a CloudFront (via el optimizador de Next).
    const image = page.waitForResponse(
      (r) => /cloudfront/.test(decodeURIComponent(r.url())) && r.request().resourceType() === 'image',
    );
    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.getByText('Cambiar logo').first()).toBeVisible();
    const res = await image;
    expect(res.status(), res.url()).toBe(200);
    expect(res.headers()['content-type']).toMatch(/^image\//);
    expect(problems).toEqual([]);
  });

  test('subir documento de verificacion (almacenamiento privado)', async ({ page }) => {
    await login(page);
    await page.waitForURL('**/app');
    const problems = watch(page);
    await page.goto('/app/sello', { waitUntil: 'networkidle' });
    await page.getByLabel('Tipo de documento').selectOption('identity');
    await page.getByLabel(/Archivo \(PDF o imagen/).setInputFiles({
      name: 'qa-documento.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4 documento QA de produccion'),
    });
    await expect(page.getByText('Documento añadido', { exact: false })).toBeVisible();
    expect(problems).toEqual([]);
  });

  test('recuperar contrasena acepta la solicitud', async ({ page }) => {
    const problems = watch(page);
    await page.goto('/forgot-password', { waitUntil: 'networkidle' });
    await page.getByLabel(/correo/i).first().fill(QA.email);
    await page.getByRole('button').filter({ hasText: /enviar|recuperar|restablecer/i }).first().click();
    await expect(page.getByText(/te hemos enviado|si existe|revisa tu correo|enlace/i).first()).toBeVisible();
    expect(problems).toEqual([]);
  });
});
