import { expect, test, type Page } from '@playwright/test';

/**
 * QA del modulo Perfil (/app/perfil y /app/perfil/cuenta) contra PRODUCCION.
 * Usa una cuenta QA nueva con correo del simulador de SES. El perfil solo se
 * hace publico unos segundos para comprobar el interruptor y vuelve a privado.
 * La cuenta queda en test-results-prod/qa-perfil-account.json para limpiarla.
 */

// QA_STAMP fija la cuenta para toda la ejecucion (Playwright reinicia el
// proceso tras un fallo y Date.now() cambiaria).
const stamp = Number(process.env.QA_STAMP ?? Date.now());
const QA = {
  email: `success+fiverten-qa-perfil-${stamp}@simulator.amazonses.com`,
  password: `Qa-Perfil-${stamp}!x`,
  company: `QA Perfil ${stamp}`,
  first: 'QA',
  last: 'Perfil',
};
const TAKEN_SLUG = process.env.E2E_TAKEN_SLUG ?? 'alko-obras-y-reformas';
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

function watch(page: Page) {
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

async function login(page: Page) {
  await page.goto('/login', { waitUntil: 'networkidle' });
  await page.getByLabel('Correo corporativo').fill(QA.email);
  await page.getByLabel('Contraseña').fill(QA.password);
  await page.getByRole('button', { name: 'Acceder' }).click();
  await page.waitForURL('**/app');
}

async function openProfile(page: Page) {
  await page.goto('/app/perfil', { waitUntil: 'networkidle' });
  await expect(page.getByRole('heading', { name: 'Datos de la empresa' })).toBeVisible();
}

async function save(page: Page) {
  const response = page.waitForResponse(
    (r) => /\/api\/organizations\/me$/.test(r.url()) && r.request().method() === 'PATCH',
  );
  await page.getByRole('button', { name: 'Guardar cambios' }).click();
  return response;
}

/** Abre el perfil y captura el token de acceso que usa la propia app. */
async function openProfileWithToken(page: Page) {
  const tokenPromise = page.waitForRequest(
    (r) => /\/api\//.test(r.url()) && Boolean(r.headers()['authorization']),
  );
  await openProfile(page);
  return (await tokenPromise).headers()['authorization'];
}

const slugField = (page: Page) => page.locator('[aria-describedby="slug-help"]');

const logoInput = (page: Page) => page.locator('input[type="file"]').nth(0);
const coverInput = (page: Page) => page.locator('input[type="file"]').nth(1);
const presentationInput = (page: Page) => page.locator('input[type="file"]').nth(2);


test.describe('Modulo Perfil', () => {

  test('registro de la cuenta QA', async ({ page }, info) => {
    await page.goto('/register', { waitUntil: 'networkidle' });
    await page.getByLabel('Nombre de la empresa').fill(QA.company);
    await page.getByLabel('Nombre', { exact: true }).fill(QA.first);
    await page.getByLabel('Apellidos').fill(QA.last);
    await page.getByLabel('Correo electrónico').fill(QA.email);
    await page.getByLabel('Contraseña').fill(QA.password);
    await page.getByRole('button', { name: 'Crear cuenta' }).click();
    await page.waitForURL('**/app');
    const fs = await import('fs');
    fs.mkdirSync(info.project.outputDir, { recursive: true });
    fs.writeFileSync(
      `${info.project.outputDir}/qa-perfil-account.json`,
      JSON.stringify({ email: QA.email }),
    );
  });

  test('1. la pagina carga con los datos iniciales y sin errores', async ({ page }) => {
    await login(page);
    const problems = watch(page);
    await openProfile(page);
    await expect(page.getByText('Edición habilitada')).toBeVisible();
    await expect(page.getByLabel('Nombre comercial')).toHaveValue(QA.company);
    const slug = await slugField(page).inputValue();
    expect(slug).toMatch(/^qa-perfil-\d+/);
    await expect(page.getByText(/FT-[A-Z0-9]{5}-[A-Z0-9]{3} · \//)).toBeVisible();
    await expect(page.getByText('Perfil privado', { exact: true })).toBeVisible();
    await expect(page.getByText('Ver perfil público')).toHaveCount(0);
    // Catalogos cargados
    expect(await page.getByLabel('Categoría').locator('option').count()).toBeGreaterThan(1);
    expect(await page.getByRole('combobox', { name: 'País' }).locator('option').count()).toBeGreaterThan(1);
    expect(problems).toEqual([]);
  });

  test('2. editar todos los datos de texto, selects y avisos, y que persistan', async ({ page }) => {
    await login(page);
    const problems = watch(page);
    await openProfile(page);
    await page.getByLabel('Razón social').fill('QA Perfil Sociedad Limitada');
    await page.getByLabel('CIF / NIF').fill('B00000000');
    await page.getByLabel('Correo').fill('contacto-qa@example.com');
    await page.getByLabel('Teléfono').fill('+34 600 111 222');
    await page.getByLabel('Sitio web').fill('https://example.com');
    await page.getByLabel('Categoría').selectOption({ label: 'Construcción y reformas' });
    await page.getByRole('combobox', { name: 'País' }).selectOption({ label: 'España' });
    const description = 'Descripción de prueba del QA de perfil.\nSegunda línea con acentos: áéíóú ñ.';
    await page.getByLabel('Descripción').fill(description);
    await expect(page.getByText(`${description.length}/1000`)).toBeVisible();
    await page.getByLabel('Permitir que los clientes contacten a través del perfil').check();
    await page.getByLabel(/Ocultar las reseñas de 1 y 2 estrellas/).check();
    await page.getByLabel(/^Nuevas reseñas/).uncheck();
    await page.getByLabel(/Reseñas negativas/).uncheck();

    const res = await save(page);
    expect(res.status()).toBe(200);
    await expect(page.getByText('Datos de la empresa actualizados.')).toBeVisible();

    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.getByLabel('Razón social')).toHaveValue('QA Perfil Sociedad Limitada');
    await expect(page.getByLabel('CIF / NIF')).toHaveValue('B00000000');
    await expect(page.getByLabel('Correo')).toHaveValue('contacto-qa@example.com');
    await expect(page.getByLabel('Teléfono')).toHaveValue('+34 600 111 222');
    await expect(page.getByLabel('Sitio web')).toHaveValue('https://example.com');
    await expect(page.getByLabel('Categoría').locator('option:checked')).toHaveText(
      'Construcción y reformas',
    );
    await expect(page.getByRole('combobox', { name: 'País' }).locator('option:checked')).toHaveText('España');
    await expect(page.getByLabel('Descripción')).toHaveValue(description);
    await expect(page.getByLabel('Permitir que los clientes contacten a través del perfil')).toBeChecked();
    await expect(page.getByLabel(/Ocultar las reseñas de 1 y 2 estrellas/)).toBeChecked();
    await expect(page.getByLabel(/^Nuevas reseñas/)).not.toBeChecked();
    await expect(page.getByLabel(/Reseñas negativas/)).not.toBeChecked();
    expect(problems).toEqual([]);
  });

  test('3. vaciar campos opcionales los borra', async ({ page }) => {
    await login(page);
    await openProfile(page);
    await page.getByLabel('Teléfono').fill('');
    await page.getByLabel('Sitio web').fill('');
    await page.getByLabel('Descripción').fill('');
    await page.getByLabel(/^Nuevas reseñas/).check();
    await page.getByLabel(/Reseñas negativas/).check();
    expect((await save(page)).status()).toBe(200);
    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.getByLabel('Descripción')).toHaveValue('');
    await expect.soft(page.getByLabel('Teléfono'), 'el telefono vaciado deberia borrarse').toHaveValue('', { timeout: 2000 });
    await expect.soft(page.getByLabel('Sitio web'), 'la web vaciada deberia borrarse').toHaveValue('', { timeout: 2000 });
  });

  test('4. validaciones: nombre obligatorio, correo invalido, descripcion maxima', async ({ page }) => {
    await login(page);
    await openProfile(page);
    let patched = false;
    page.on('request', (r) => {
      if (/\/api\/organizations\/me$/.test(r.url()) && r.method() === 'PATCH') patched = true;
    });
    await page.getByLabel('Nombre comercial').fill('');
    await page.getByRole('button', { name: 'Guardar cambios' }).click();
    expect(
      await page.getByLabel('Nombre comercial').evaluate((e: HTMLInputElement) => e.validity.valueMissing),
    ).toBe(true);
    await page.getByLabel('Nombre comercial').fill(QA.company);

    await page.getByLabel('Correo').fill('no-es-un-correo');
    await page.getByRole('button', { name: 'Guardar cambios' }).click();
    expect(
      await page.getByLabel('Correo').evaluate((e: HTMLInputElement) => e.validity.typeMismatch),
    ).toBe(true);
    expect(patched, 'no debe enviarse con datos invalidos').toBe(false);
    await page.getByLabel('Correo').fill('contacto-qa@example.com');

    await page.getByLabel('Descripción').fill('x'.repeat(1200));
    const length = (await page.getByLabel('Descripción').inputValue()).length;
    expect(length, 'el textarea limita a 1000').toBeLessThanOrEqual(1000);
    await expect(page.getByText(`${length}/1000`)).toBeVisible();
  });

  test('5. validacion en la API: datos invalidos se rechazan', async ({ page }) => {
    await login(page);
    const auth = await openProfileWithToken(page);
    const result = await page.evaluate(async (auth) => {
      const send = (body: unknown) =>
        fetch('/api/organizations/me', {
          method: 'PATCH',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', Authorization: auth },
          body: JSON.stringify(body),
        }).then(async (r) => ({ status: r.status, body: await r.text() }));
      return {
        email: await send({ email: 'malo' }),
        description: await send({ description: 'x'.repeat(1001) }),
        website: await send({ website: 'javascript:alert(1)' }),
        presentation: await send({ presentationUrl: 'javascript:alert(1)' }),
        logo: await send({ logoUrl: 'https://evil.example/x.png' }),
        verification: await send({ verificationStatus: 'verified' }),
        isVerifiedFlag: await send({ verifiedAt: new Date().toISOString() }),
      };
    }, auth);
    for (const [key, value] of Object.entries(result)) {
      expect.soft(value.status, `${key}: ${value.body}`).toBeGreaterThanOrEqual(400);
      expect.soft(value.status, `${key}: ${value.body}`).toBeLessThan(500);
    }
    test.info().annotations.push({ type: 'api', description: JSON.stringify(result) });
  });

  test('6. URL publica: ocupada, sugerencia, disponible y cambio', async ({ page }) => {
    await login(page);
    const problems = watch(page);
    await openProfile(page);
    const slugInput = slugField(page);
    const slug = (await slugInput.inputValue()).replace(/-nuevo$/, '');
    await slugInput.fill(TAKEN_SLUG);
    await expect(page.getByText('Ya está en uso.')).toBeVisible();
    await page.getByRole('button', { name: 'Guardar cambios' }).click();
    await expect(page.getByText('Esa URL pública ya está en uso. Elige otra.')).toBeVisible();

    const fresh = `${slug}-nuevo`;
    await slugInput.fill(fresh);
    await expect(page.getByText('Disponible.')).toBeVisible();
    await expect(page.getByText(/la URL pública cambiará/)).toBeVisible();
    expect((await save(page)).status()).toBe(200);
    await expect(page.getByText(`/${fresh}`)).toBeVisible();

    // Normaliza mayusculas/espacios/acentos al salir del campo
    await slugInput.fill(`  ${fresh.toUpperCase()} Ñ  `);
    await slugInput.blur();
    await expect(slugInput).toHaveValue(`${fresh}-n`);
    expect(problems).toEqual([]);
  });

  test('7. subir logo, portada e imagen de presentacion; quitar y guardar', async ({ page }) => {
    await login(page);
    const problems = watch(page);
    await openProfile(page);
    await logoInput(page).setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: PNG });
    await expect(page.getByText('Cambiar logo')).toBeVisible({ timeout: 30_000 });
    await coverInput(page).setInputFiles({ name: 'cover.png', mimeType: 'image/png', buffer: PNG });
    await expect(page.getByText('Cambiar portada')).toBeVisible({ timeout: 30_000 });
    await presentationInput(page).setInputFiles({ name: 'pres.png', mimeType: 'image/png', buffer: PNG });
    await expect(page.getByPlaceholder(/youtube/)).toHaveValue(/^https:\/\/.+/, { timeout: 30_000 });
    expect((await save(page)).status()).toBe(200);
    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.getByText('Cambiar logo')).toBeVisible();
    await expect(page.getByText('Cambiar portada')).toBeVisible();
    const presentation = await page.getByPlaceholder(/youtube/).inputValue();
    expect(presentation).toMatch(/cloudfront|\/api\/media/);
    const media = await page.request.get(presentation.startsWith('http') ? presentation : `https://fiverten.com${presentation}`);
    expect(media.status()).toBe(200);

    await page.getByRole('button', { name: 'Quitar logo' }).click();
    await page.getByRole('button', { name: /^delete Quitar$/ }).first().click();
    expect((await save(page)).status()).toBe(200);
    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.getByText('Subir logo')).toBeVisible();
    await expect(page.getByText('Subir portada')).toBeVisible();
    expect(problems).toEqual([]);
  });

  test('8. subidas invalidas: no imagen, mas de 5 MB, imagen falsa', async ({ page }) => {
    await login(page);
    const auth = await openProfileWithToken(page);
    if (await page.getByRole('button', { name: /Quitar logo/ }).count()) {
      await page.getByRole('button', { name: /Quitar logo/ }).click();
      expect((await save(page)).status()).toBe(200);
    }
    await expect(page.getByText('Subir logo')).toBeVisible();
    await logoInput(page).setInputFiles({ name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('hola') });
    await expect(page.getByText('El archivo debe ser una imagen')).toBeVisible();

    const big = Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024 + 10)]);
    await coverInput(page).setInputFiles({ name: 'big.png', mimeType: 'image/png', buffer: big });
    await expect(page.getByText('La imagen supera el máximo de 5 MB')).toBeVisible();

    await logoInput(page).setInputFiles({
      name: 'fake.png',
      mimeType: 'image/png',
      buffer: Buffer.from('<?php echo 1; ?> esto no es un png'),
    });
    await expect(page.getByText(/No se pudo|no es válid|no válid|formato|imagen/i).first()).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByText('Cambiar logo')).toHaveCount(0);

    // Directo a la API, sin pasar por el navegador: firma falsa
    const status = await page.evaluate(async (auth) => {
      const form = new FormData();
      form.append('file', new Blob(['<svg onload=alert(1)>'], { type: 'image/png' }), 'x.png');
      const r = await fetch('/api/media/organization-logo', {
        method: 'POST',
        body: form,
        credentials: 'include',
        headers: { Authorization: auth },
      });
      return r.status;
    }, auth);
    expect.soft(status, 'la API debe rechazar un archivo con firma falsa').toBeGreaterThanOrEqual(400);
  });

  test('9. video de presentacion por URL', async ({ page }) => {
    await login(page);
    await openProfile(page);
    await page.getByPlaceholder(/youtube/).fill('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    expect((await save(page)).status()).toBe(200);
    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.getByPlaceholder(/youtube/)).toHaveValue('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  });

  test('10. ubicaciones: anadir publica y privada, listar y quitar', async ({ page }) => {
    await login(page);
    const problems = watch(page);
    await openProfile(page);
    await expect(page.getByRole('button', { name: 'Añadir ubicación' })).toBeDisabled();
    await page.getByLabel('Nombre de la sede').fill('Sede QA 1');
    await page.getByLabel('Dirección').fill('Calle Falsa 123');
    await page.getByLabel('Ciudad').fill('Madrid');
    await page.getByLabel('Código postal').fill('28001');
    await page.getByRole('textbox', { name: 'País' }).fill('España');
    await page.getByLabel('Mostrar esta ubicación en el perfil público.').check();
    await page.getByRole('button', { name: 'Añadir ubicación' }).click();
    await expect(page.getByText('Ubicación añadida.')).toBeVisible();
    await expect(page.getByText('Sede QA 1')).toBeVisible();
    await expect(page.getByLabel('Nombre de la sede'), 'el formulario se limpia').toHaveValue('');

    await page.getByLabel('Nombre de la sede').fill('Sede QA 2');
    await page.getByRole('button', { name: 'Añadir ubicación' }).click();
    await expect(page.getByText('Sede QA 2')).toBeVisible();

    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.getByText('Sede QA 1')).toBeVisible();
    await expect(page.getByText('Sede QA 2')).toBeVisible();
    await expect(page.getByText('Principal', { exact: true })).toHaveCount(1);

    const row = page.locator('li', { hasText: 'Sede QA 2' });
    await row.getByRole('button', { name: 'Quitar' }).click();
    await expect(page.getByText('Ubicación eliminada.')).toBeVisible();
    await expect(page.getByText('Sede QA 2')).toHaveCount(0);
    expect(problems).toEqual([]);
  });

  test('11. perfil publico: activar, ver los datos y volver a privado', async ({ page, request }) => {
    await login(page);
    await openProfile(page);
    const slug = await slugField(page).inputValue();
    await page.getByLabel('Descripción').fill('Descripción pública QA.');
    await page.getByLabel('Teléfono').fill('+34 600 111 222');
    await page.getByLabel('Mostrar el perfil de la empresa públicamente').check();
    expect((await save(page)).status()).toBe(200);
    await expect(page.getByText('Perfil público', { exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Ver perfil público' })).toHaveAttribute('href', `/empresa/${slug}`);

    const api = await request.get(`/api/public/organizations/${slug}`);
    expect(api.status()).toBe(200);
    const profile = await api.json();
    expect(profile.description).toBe('Descripción pública QA.');
    expect(profile.phone, 'contacto permitido => telefono visible').toBe('+34 600 111 222');
    expect(profile.locations.map((l: { label: string }) => l.label)).toContain('Sede QA 1');

    const pub = await page.goto(`/empresa/${slug}`, { waitUntil: 'networkidle' });
    expect(pub?.status()).toBe(200);
    await expect(page.getByText('Descripción pública QA.').first()).toBeVisible();

    await openProfile(page);
    await page.getByLabel('Permitir que los clientes contacten a través del perfil').uncheck();
    expect((await save(page)).status()).toBe(200);
    expect((await (await request.get(`/api/public/organizations/${slug}`)).json()).phone).toBeNull();

    await page.getByLabel('Mostrar el perfil de la empresa públicamente').uncheck();
    expect((await save(page)).status()).toBe(200);
    await expect(page.getByText('Perfil privado', { exact: true })).toBeVisible();
    expect((await request.get(`/api/public/organizations/${slug}`)).status()).toBe(404);
  });

  test('12. Mi cuenta: datos personales, usuario, foto y correo de solo lectura', async ({ page }) => {
    await login(page);
    const problems = watch(page);
    await page.goto('/app/perfil/cuenta', { waitUntil: 'networkidle' });
    await expect(page.getByRole('heading', { name: 'Mi cuenta' })).toBeVisible();
    await expect(page.getByLabel('Correo electrónico')).toHaveValue(QA.email);
    await expect(page.getByLabel('Correo electrónico')).toBeDisabled();

    await page.getByLabel('Nombre', { exact: true }).fill('QA Editado');
    await page.getByLabel('Apellidos', { exact: true }).fill('Perfil Editado');
    await page.getByLabel('Teléfono').fill('+34 611 222 333');
    const username = `qa_perfil_${stamp}`;
    await page.getByLabel('Nombre de usuario').fill(username);
    await page.getByRole('button', { name: 'Guardar cambios' }).click();
    await expect(page.getByText('Perfil actualizado.')).toBeVisible();
    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.getByLabel('Nombre', { exact: true })).toHaveValue('QA Editado');
    await expect(page.getByLabel('Apellidos', { exact: true })).toHaveValue('Perfil Editado');
    await expect(page.getByLabel('Teléfono')).toHaveValue('+34 611 222 333');
    await expect(page.getByLabel('Nombre de usuario')).toHaveValue(username);
    await expect(page.getByText('QA Editado Perfil Editado').first()).toBeVisible();

    // Usuario invalido: lo rechaza el navegador (pattern) o, si no, la API
    await page.getByLabel('Nombre de usuario').fill('a b');
    await page.getByRole('button', { name: 'Guardar cambios' }).click();
    const browserBlocks = await page
      .getByLabel('Nombre de usuario')
      .evaluate((e: HTMLInputElement) => !e.validity.valid);
    expect.soft(browserBlocks, 'el pattern del navegador deberia bloquear "a b"').toBe(true);
    if (!browserBlocks) {
      await expect(page.getByText(/El usuario solo admite/)).toBeVisible();
    }
    await page.getByLabel('Nombre de usuario').fill(username);

    await page.locator('input[type="file"]').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: PNG });
    await expect(page.getByText('Foto de perfil actualizada.')).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Quitar foto' }).click();
    await expect(page.getByText('Foto de perfil eliminada.')).toBeVisible();
    expect(problems).toEqual([]);
  });

  test('13. adaptacion movil de /app/perfil', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    await login(page);
    for (const path of ['/app/perfil', '/app/perfil/cuenta']) {
      await page.goto(path, { waitUntil: 'networkidle' });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect.soft(overflow, `${path} desbordamiento horizontal (px)`).toBeLessThanOrEqual(1);
    }
    await context.close();
  });
});
