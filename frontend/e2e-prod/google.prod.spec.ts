import { expect, test, type Page } from '@playwright/test';

/**
 * QA E2E de PRODUCCION del acceso con Google (fiverten.com).
 * No inicia sesion en una cuenta de Google real: se intercepta la navegacion a
 * accounts.google.com y se simula la vuelta al callback (cancelacion, state
 * falso, tickets falsos). No crea cuentas ni modifica datos.
 */

const CALLBACK = '/api/auth/google/callback';

/**
 * Intercepta /api/auth/google/start: la peticion llega a la API real (que fija
 * la cookie del intento), pero en lugar de seguir la redireccion a Google se
 * sirve una pagina vacia. Devuelve la URL de autorizacion que se iba a abrir.
 */
async function captureGoogleRedirect(page: Page): Promise<() => URL> {
  let captured: URL | null = null;
  await page.route('**/api/auth/google/start**', async (route) => {
    const response = await route.fetch({ maxRedirects: 0 });
    captured = new URL(response.headers().location);
    await route.fulfill({
      status: 200,
      contentType: 'text/html',
      headers: { 'set-cookie': response.headers()['set-cookie'] ?? '' },
      body: `<a href="${captured.toString()}">google</a>`,
    });
  });
  return () => {
    if (!captured) throw new Error('No se navego a Google');
    return captured;
  };
}

function watch(page: Page) {
  const problems: string[] = [];
  page.on('response', (r) => {
    if (r.status() >= 500) problems.push(`${r.status()} ${r.request().method()} ${r.url()}`);
  });
  page.on('pageerror', (e) => problems.push(`JS ${e.message}`));
  return problems;
}

test.describe('Acceso con Google (produccion)', () => {
  test('la API anuncia Google como proveedor', async ({ request }) => {
    const res = await request.get('/api/auth/providers');
    expect(res.status()).toBe(200);
    expect(await res.json()).toEqual({ google: true });
  });

  test('login: el boton lleva a Google con PKCE, state, nonce y la URI correcta', async ({
    page,
    context,
    baseURL,
  }) => {
    const problems = watch(page);
    const googleUrl = await captureGoogleRedirect(page);
    await page.goto('/login', { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Iniciar con Google' }).click();
    await page.waitForURL(/\/api\/auth\/google\/start/);

    const url = googleUrl();
    const p = url.searchParams;
    expect(url.pathname).toBe('/o/oauth2/v2/auth');
    expect(p.get('client_id')).toMatch(/\.apps\.googleusercontent\.com$/);
    expect(p.get('redirect_uri')).toBe(`${baseURL}${CALLBACK}`);
    expect(p.get('response_type')).toBe('code');
    expect(p.get('scope')).toBe('openid email profile');
    expect(p.get('code_challenge_method')).toBe('S256');
    expect(p.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(p.get('state')?.length).toBeGreaterThanOrEqual(30);
    expect(p.get('nonce')?.length).toBeGreaterThanOrEqual(30);
    expect(p.get('prompt')).toBe('select_account');

    const cookie = (await context.cookies()).find((c) => c.name === 'fiverten_google_oauth');
    expect(cookie, 'cookie del intento').toBeDefined();
    expect(cookie!.httpOnly).toBe(true);
    expect(cookie!.secure).toBe(true);
    expect(cookie!.sameSite).toBe('Lax');
    expect(cookie!.path).toBe('/api/auth');
    expect(problems).toEqual([]);
  });

  test('cada intento usa un state y un PKCE nuevos', async ({ request }) => {
    const first = await request.get('/api/auth/google/start', { maxRedirects: 0 });
    const second = await request.get('/api/auth/google/start', { maxRedirects: 0 });
    expect(first.status()).toBe(302);
    const a = new URL(first.headers().location).searchParams;
    const b = new URL(second.headers().location).searchParams;
    expect(a.get('state')).not.toBe(b.get('state'));
    expect(a.get('code_challenge')).not.toBe(b.get('code_challenge'));
    expect(a.get('nonce')).not.toBe(b.get('nonce'));
  });

  test('registro: si el usuario cancela en Google vuelve al registro con aviso', async ({
    page,
  }) => {
    const problems = watch(page);
    const googleUrl = await captureGoogleRedirect(page);
    await page.goto('/register', { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Registrarse con Google' }).click();
    await page.waitForURL(/\/api\/auth\/google\/start/);
    const state = googleUrl().searchParams.get('state')!;

    // Google devuelve error=access_denied con el mismo state.
    await page.goto(`${CALLBACK}?error=access_denied&state=${encodeURIComponent(state)}`);
    await expect(page).toHaveURL(/\/auth\/google$/);
    await expect(page.getByTestId('auth-error')).toHaveText('Has cancelado el acceso con Google.');
    const back = page.getByRole('link', { name: 'Volver al registro' });
    await expect(back).toBeVisible();
    await back.click();
    await expect(page).toHaveURL(/\/register$/);
    expect(problems).toEqual([]);
  });

  test('rechaza la vuelta con un state que no coincide', async ({ page }) => {
    await captureGoogleRedirect(page);
    await page.goto('/login', { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Iniciar con Google' }).click();
    await page.waitForURL(/\/api\/auth\/google\/start/);

    await page.goto(`${CALLBACK}?code=codigo-falso&state=state-falso`);
    await expect(page.getByTestId('auth-error')).toContainText('ha caducado');
    await expect(page.getByRole('link', { name: 'Volver al inicio de sesión' })).toBeVisible();
  });

  test('rechaza la vuelta sin la cookie del intento (CSRF de login)', async ({ page }) => {
    await page.goto(`${CALLBACK}?code=codigo-falso&state=state-falso`);
    await expect(page.getByTestId('auth-error')).toContainText('ha caducado');
  });

  test('la cookie del intento es de un solo uso', async ({ page, context }) => {
    const googleUrl = await captureGoogleRedirect(page);
    await page.goto('/login', { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Iniciar con Google' }).click();
    await page.waitForURL(/\/api\/auth\/google\/start/);
    const state = googleUrl().searchParams.get('state')!;

    await page.goto(`${CALLBACK}?error=access_denied&state=${encodeURIComponent(state)}`);
    await expect(page.getByTestId('auth-error')).toBeVisible();
    const left = (await context.cookies()).find((c) => c.name === 'fiverten_google_oauth');
    expect(left, 'la cookie se borra tras la vuelta').toBeUndefined();
  });

  test('un codigo inventado con state valido no abre sesion', async ({ page }) => {
    const googleUrl = await captureGoogleRedirect(page);
    await page.goto('/login', { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Iniciar con Google' }).click();
    await page.waitForURL(/\/api\/auth\/google\/start/);
    const state = googleUrl().searchParams.get('state')!;

    // Google rechaza el canje: la API debe mostrar un error, no abrir sesion.
    await page.goto(
      `${CALLBACK}?code=4%2F0codigo-inventado&state=${encodeURIComponent(state)}`,
    );
    await expect(page).toHaveURL(/\/auth\/google$/);
    await expect(page.getByTestId('auth-error')).toContainText(
      'No se pudo completar el acceso con Google',
    );
    const me = await page.request.get('/api/auth/me');
    expect(me.status()).toBe(401);
  });

  test('alta con un ticket falso: muestra el formulario pero no crea la cuenta', async ({
    page,
  }) => {
    const problems = watch(page);
    const fake = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.firma-falsa-de-prueba';
    await page.goto(`/auth/google?status=signup&email=qa%40example.com#ticket=${fake}`);
    await expect(page.getByText('Último paso: tu empresa')).toBeVisible();
    await expect(page.getByText('qa@example.com')).toBeVisible();
    // El ticket no se queda en la barra de direcciones.
    expect(page.url()).not.toContain('ticket');
    expect(page.url()).not.toContain('#');

    const submit = page.getByRole('button', { name: 'Crear cuenta' });
    await expect(submit).toBeDisabled();
    await page.getByLabel('Nombre de la empresa').fill('QA Google Falso');
    await submit.click();
    await expect(page.getByTestId('auth-error')).toContainText('caducado');
    await expect(page).toHaveURL(/\/auth\/google$/);
    expect(problems).toEqual([]);
  });

  test('segundo factor con un reto falso no abre sesion', async ({ page }) => {
    await page.goto('/auth/google?status=mfa#mfa=reto-falso-de-prueba-123456');
    await expect(page.getByText('Verificación en dos pasos')).toBeVisible();
    expect(page.url()).not.toContain('mfa=');
    const field = page.getByLabel('Código de verificación');
    await field.fill('12ab34');
    await expect(field).toHaveValue('1234');
    await field.fill('123456');
    await page.getByRole('button', { name: 'Verificar código' }).click();
    await expect(page.getByTestId('auth-error')).toBeVisible();
    await expect(page).toHaveURL(/\/auth\/google$/);
  });

  test('sin parametros o con un error desconocido muestra un error generico', async ({
    page,
  }) => {
    await page.goto('/auth/google');
    await expect(page.getByTestId('auth-error')).toHaveText(
      'No se pudo completar el acceso con Google.',
    );
    await page.goto('/auth/google?error=<script>alert(1)</script>');
    await expect(page.getByTestId('auth-error')).toHaveText(
      'No se pudo completar el acceso con Google.',
    );
  });

  test('status=ok sin sesion no entra al panel', async ({ page }) => {
    await page.goto('/auth/google?status=ok&next=%2Fapp%2Fperfil');
    await expect(page.getByTestId('auth-error')).toContainText('No se pudo abrir la sesión');
    await expect(page).not.toHaveURL(/\/app/);
  });

  test('API: valida el alta y rechaza tickets falsos', async ({ request }) => {
    const short = await request.post('/api/auth/google/complete', {
      data: { ticket: 'corto', companyName: 'QA' },
    });
    expect(short.status()).toBe(400);

    const forged = await request.post('/api/auth/google/complete', {
      data: { ticket: 'x'.repeat(40), companyName: 'QA Google Falso' },
    });
    expect(forged.status()).toBe(401);

    const noCompany = await request.post('/api/auth/google/complete', {
      data: { ticket: 'x'.repeat(40), companyName: '' },
    });
    expect(noCompany.status()).toBe(400);
  });

  test('pagina de vuelta en movil sin desbordamiento @mobile', async ({ page }) => {
    await page.goto('/auth/google?status=signup#ticket=ticket-de-prueba-para-movil-123');
    await expect(page.getByText('Último paso: tu empresa')).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
  });
});
