import { expect, test, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { canSeed, db, promoteToSuperAdmin } from './helpers/db';
import {
  BACKEND_URL,
  loginInBrowser,
  seedOrganization,
  type SeededOrganization,
} from './helpers/seed';

/**
 * QA de /admin?tab=organizations (pestaña Empresas del panel general).
 * Necesita una base local para sembrar empresas y promocionar al admin.
 */

test.skip(!canSeed(), 'Necesita una base de datos local para sembrar datos');

const RUN = `${Date.now()}`.slice(-7);

async function seedAdmin(request: APIRequestContext): Promise<SeededOrganization> {
  const admin = await seedOrganization(request, `Admin Orgs QA ${RUN}`);
  await promoteToSuperAdmin(admin.email);
  return admin;
}

async function adminToken(request: APIRequestContext, admin: SeededOrganization) {
  const res = await request.post(`${BACKEND_URL}/api/auth/login`, {
    data: { email: admin.email, password: admin.password },
  });
  return ((await res.json()) as { accessToken: string }).accessToken;
}

/**
 * El login tiene límite de 10 intentos/min por IP: el admin inicia sesión UNA
 * vez y todas las pruebas comparten su página (modo serie).
 */
async function loggedInAdminPage(browser: Browser, admin: SeededOrganization): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await loginInBrowser(page, admin);
  return page;
}

async function openOrganizationsTab(page: Page) {
  await page.goto('/admin?tab=organizations');
  await expect(page.getByRole('heading', { name: 'Panel general' })).toBeVisible();
  await expect(page.getByText('Cargando empresas…')).toHaveCount(0);
}

function rows(page: Page) {
  return page.locator('tbody tr');
}

function searchBox(page: Page) {
  return page.getByPlaceholder('Buscar…');
}

test.describe.configure({ mode: 'serial' });

test.describe('Panel general · pestaña Empresas', () => {
  let admin: SeededOrganization;
  let shared: Page;
  let token: string;
  let target: SeededOrganization;
  let targetPublicId: string;
  let targetId: string;

  test.beforeAll(async ({ request }) => {
    admin = await seedAdmin(request);
    target = await seedOrganization(request, `Zeta Objetivo QA ${RUN}`);
    const org = await db().organization.findFirst({ where: { slug: target.slug } });
    targetPublicId = org.publicId;
    targetId = org.id;
  });

  test.beforeAll(async ({ browser, request }) => {
    shared = await loggedInAdminPage(browser, admin);
    token = await adminToken(request, admin);
  });

  test.afterAll(async () => {
    await shared?.context().close();
  });

  test('sin sesión manda al login y un usuario normal no entra', async ({ page, request }) => {
    await page.goto('/admin?tab=organizations');
    await expect(page).toHaveURL(/\/login/);

    const normal = await seedOrganization(request, `Normal QA ${RUN}`);
    await loginInBrowser(page, normal);
    await page.goto('/admin?tab=organizations');
    await expect(page).toHaveURL(/\/app$/);

    const api = await request.get(`${BACKEND_URL}/api/admin/organizations`, {
      headers: { Authorization: `Bearer ${normal.accessToken}` },
    });
    expect(api.status()).toBe(403);
  });

  test('carga cabecera, métricas, tabla y total coherente con la API', async ({ request }) => {
    const page = shared;
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('response', (r) => {
      if (r.status() >= 500) errors.push(`${r.status()} ${r.url()}`);
    });
    await openOrganizationsTab(page);

    for (const label of ['MRR', 'Ingresos 30 días', 'Suscripciones activas', 'En prueba']) {
      await expect(page.getByText(label, { exact: true })).toBeVisible();
    }
    for (const header of ['Empresa', 'Estado', 'Verificación', 'Miembros', 'Acciones']) {
      await expect(page.getByRole('columnheader', { name: header })).toBeVisible();
    }
    await expect(page.getByRole('button', { name: 'Nueva empresa' })).toBeVisible();

    const body = (await (
      await request.get(`${BACKEND_URL}/api/admin/organizations?pageSize=20`, {
        headers: { Authorization: `Bearer ${token}` },
      })
    ).json()) as { total: number };
    await expect(page.getByText(`${body.total} empresas`)).toBeVisible();
    await expect(rows(page)).toHaveCount(Math.min(20, body.total));
    await expect(page.getByText(`1/${Math.max(1, Math.ceil(body.total / 20))}`)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Anterior' })).toBeDisabled();
    expect(errors).toEqual([]);
  });

  test('la fila muestra nombre, id público, estado, verificación y miembros', async () => {
    const page = shared;
    await openOrganizationsTab(page);
    await searchBox(page).fill(targetPublicId);
    const row = rows(page).filter({ hasText: target.companyName });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(targetPublicId);
    await expect(row).toContainText('Activa');
    await expect(row).toContainText('No verificada');
    await expect(row.locator('td').nth(3)).toHaveText(/(^|\s)1$/);
  });

  test('refleja estados suspendida y verificada', async ({ request }) => {
    const page = shared;
    const suspended = await seedOrganization(request, `Suspendida QA ${RUN}`);
    await db().organization.update({
      where: { slug: suspended.slug },
      data: { status: 'suspended', verificationStatus: 'verified' },
    });
    await openOrganizationsTab(page);
    await searchBox(page).fill(`Suspendida QA ${RUN}`);
    const row = rows(page).filter({ hasText: `Suspendida QA ${RUN}` });
    await expect(row).toContainText('Suspendida');
    await expect(row).toContainText('Verificada');
  });

  test('busca por nombre, id público y slug, sin distinguir mayúsculas', async () => {
    const page = shared;
    await openOrganizationsTab(page);
    for (const term of [
      target.companyName.toUpperCase(),
      targetPublicId.toLowerCase(),
      target.slug,
    ]) {
      await searchBox(page).fill(term);
      await expect(rows(page).filter({ hasText: target.companyName })).toHaveCount(1);
      await expect(page.getByText('1 empresas')).toBeVisible();
    }
  });

  test('una búsqueda sin resultados muestra el estado vacío', async () => {
    const page = shared;
    await openOrganizationsTab(page);
    await searchBox(page).fill(`no-existe-${RUN}-xyz`);
    await expect(page.getByText('No hay empresas que coincidan.')).toBeVisible();
    await expect(page.getByText('0 empresas')).toBeVisible();
    await expect(page.getByText('1/1')).toBeVisible();
  });

  test('buscar "%" o "_" no devuelve todas las empresas', async () => {
    const page = shared;
    await openOrganizationsTab(page);
    for (const term of ['%', '_']) {
      await searchBox(page).fill(term);
      await expect(page.getByText('Cargando empresas…')).toHaveCount(0);
      await expect(page.getByText('No hay empresas que coincidan.')).toBeVisible();
    }
  });

  test('pagina hacia delante y atrás, y buscar vuelve a la página 1', async ({ request }) => {
    const page = shared;
    const { count } = { count: await db().organization.count({ where: { deletedAt: null } }) };
    // Garantiza al menos dos páginas.
    for (let i = count; i < 21; i++) await seedOrganization(request, `Relleno QA ${RUN} ${i}`);

    await openOrganizationsTab(page);
    const firstPage = await rows(page).first().innerText();
    await page.getByRole('button', { name: 'Siguiente' }).click();
    await expect(page.getByText(/^2\/\d+$/)).toBeVisible();
    await expect(rows(page).first()).not.toHaveText(firstPage);
    await expect(page.getByRole('button', { name: 'Anterior' })).toBeEnabled();

    await page.getByRole('button', { name: 'Anterior' }).click();
    await expect(page.getByText(/^1\/\d+$/)).toBeVisible();

    await page.getByRole('button', { name: 'Siguiente' }).click();
    await searchBox(page).fill('QA');
    await expect(page.getByText(/^1\/\d+$/)).toBeVisible();
  });

  test('las búsquedas lentas no pisan el resultado de la última', async () => {
    const page = shared;
    await openOrganizationsTab(page);
    // La respuesta de "Ze" (más antigua) llega DESPUÉS que la de la búsqueda final.
    await page.route('**/api/admin/organizations?*', async (route) => {
      const search = new URL(route.request().url()).searchParams.get('search');
      if (search === 'Ze') await new Promise((r) => setTimeout(r, 2500));
      await route.continue();
    });
    const slowSent = page.waitForRequest(
      (r) => new URL(r.url()).searchParams.get('search') === 'Ze',
    );
    await searchBox(page).fill('Ze');
    await slowSent;
    await searchBox(page).fill(`no-existe-${RUN}`);
    await expect(page.getByText('No hay empresas que coincidan.')).toBeVisible();
    await page.waitForTimeout(3500);
    await expect(page.getByText('No hay empresas que coincidan.')).toBeVisible();
    await expect(searchBox(page)).toHaveValue(`no-existe-${RUN}`);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  });

  test('Editar y el nombre abren la ficha de la empresa', async () => {
    const page = shared;
    await openOrganizationsTab(page);
    await searchBox(page).fill(targetPublicId);
    const row = rows(page).filter({ hasText: target.companyName });

    await row.getByRole('button', { name: 'Editar' }).click();
    await expect(page).toHaveURL(new RegExp(`/admin/organizations/${targetId}$`));
    await expect(page.getByRole('heading', { name: target.companyName })).toBeVisible();

    await page.goBack();
    await searchBox(page).fill(targetPublicId);
    await rows(page).filter({ hasText: target.companyName }).getByText(target.companyName).click();
    await expect(page).toHaveURL(new RegExp(`/admin/organizations/${targetId}$`));
  });

  test('Nueva empresa abre el formulario de alta', async () => {
    const page = shared;
    await openOrganizationsTab(page);
    await page.getByRole('button', { name: 'Nueva empresa' }).click();
    await expect(page).toHaveURL(/\/admin\/organizations\/new$/);
    await expect(page.getByLabel(/Nombre comercial/)).toBeVisible();
  });

  test('una ficha con id inválido muestra "no encontrada" (no un error interno)', async ({
    request,
  }) => {
    const page = shared;
    const res = await request.get(`${BACKEND_URL}/api/admin/organizations/no-es-un-uuid`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status()).toBe(404);

    await page.goto('/admin/organizations/no-es-un-uuid');
    await expect(page.getByText('Empresa no encontrada')).toBeVisible();
  });

  test('las pestañas se reflejan en la URL y sobreviven a recargar', async () => {
    const page = shared;
    await openOrganizationsTab(page);
    await page.getByRole('button', { name: 'Usuarios', exact: true }).click();
    await expect(page.getByRole('columnheader', { name: 'Usuario' })).toBeVisible();
    await expect(page).toHaveURL(/tab=users/);
    await page.reload();
    await expect(page.getByRole('columnheader', { name: 'Usuario' })).toBeVisible();
  });

  test('el menú lateral cambia de pestaña tras usar los botones', async () => {
    const page = shared;
    await page.goto('/admin?tab=users');
    await expect(page.getByRole('columnheader', { name: 'Usuario' })).toBeVisible();
    await page.getByRole('button', { name: 'Empresas', exact: true }).click();
    await expect(page.getByRole('columnheader', { name: 'Verificación' })).toBeVisible();
    // El menú lateral apunta a /admin?tab=users, la URL en la que ya estamos.
    await page.getByRole('button', { name: 'group Usuarios' }).click();
    await expect(page.getByRole('columnheader', { name: 'Usuario' })).toBeVisible();
  });

  test('en móvil la tabla se apila sin desbordar @mobile', async () => {
    const page = shared;
    await page.setViewportSize({ width: 390, height: 844 });
    await openOrganizationsTab(page);
    await expect(page.getByRole('columnheader', { name: 'Empresa' })).toBeHidden();
    await expect(rows(page).first()).toBeVisible();
    await expect(rows(page).first()).toContainText('Miembros:');
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
  });
});
