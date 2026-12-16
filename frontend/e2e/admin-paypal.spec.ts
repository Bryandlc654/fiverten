import { expect, test } from '@playwright/test';
import { canSeed, promoteToSuperAdmin } from './helpers/db';
import { loginInBrowser, seedOrganization } from './helpers/seed';

const EMPTY = {
  source: 'none',
  enabled: false,
  environment: 'sandbox',
  clientId: '',
  hasSecret: false,
  webhookId: '',
  brandName: 'FIVERTEN',
  updatedAt: null,
};

// La API se simula en el navegador para no depender de PayPal ni guardar nada;
// el guardado real se prueba en backend/test/paypal-config.e2e-spec.ts.
test('el super admin configura PayPal desde Membresías', async ({ page, request }) => {
  test.skip(!canSeed(), 'Define E2E_DATABASE_URL para sembrar empresas');
  const admin = await seedOrganization(request, `PayPal E2E ${Date.now()}`);
  await promoteToSuperAdmin(admin.email);

  let saved: Record<string, unknown> = EMPTY;
  const puts: Record<string, unknown>[] = [];
  await page.route('**/api/admin/billing/paypal', async (route) => {
    const method = route.request().method();
    if (method === 'OPTIONS') return route.fallback();
    if (method === 'DELETE') saved = EMPTY;
    if (method === 'PUT') {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      puts.push(body);
      if (body.clientSecret === 'SecretoErroneo') {
        return route.fulfill({
          status: 400,
          json: { statusCode: 400, message: 'PayPal rechazó el Client ID o el Secret.' },
        });
      }
      saved = {
        source: 'panel',
        enabled: true,
        hasSecret: true,
        environment: body.environment,
        clientId: body.clientId,
        webhookId: body.webhookId,
        brandName: body.brandName,
        updatedAt: new Date().toISOString(),
      };
    }
    return route.fulfill({ json: saved });
  });

  await loginInBrowser(page, admin);
  await page.goto('/admin/suscripciones');
  await page.getByRole('button', { name: 'PayPal', exact: true }).click();

  await expect(page.getByText('Sin configurar')).toBeVisible();
  await expect(page.getByText(/^https?:\/\/.+\/api\/billing\/paypal\/webhook$/)).toBeVisible();

  const secret = page.getByLabel('Secret', { exact: true });
  const submit = page.getByRole('button', { name: 'Comprobar y guardar' });
  await page.getByLabel('Client ID').fill('AClientIdDePrueba');
  await secret.fill('SecretoErroneo');
  await page.getByLabel('Webhook ID').fill('8PT597110X687430L');
  await submit.click();
  await expect(page.getByText('PayPal rechazó el Client ID o el Secret.')).toBeVisible();
  await expect(page.getByText('Sin configurar')).toBeVisible();

  await secret.fill('SecretoCorrecto');
  await submit.click();
  await expect(page.getByText('Activo · cobros reales')).toBeVisible();
  // El secreto no se queda en el formulario y ya no es obligatorio.
  await expect(secret).toHaveValue('');
  await submit.click();
  await expect.poll(() => puts.length).toBe(3);
  expect(puts[2]).toMatchObject({ environment: 'live', clientSecret: '' });

  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'Quitar credenciales' }).click();
  await expect(page.getByText('Sin configurar')).toBeVisible();
});
