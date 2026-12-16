import { expect, test } from '@playwright/test';
import { assignPlan, canSeed } from './helpers/db';
import { loginInBrowser, seedOrganization } from './helpers/seed';

test.describe('Sello, QR y widget', () => {
  test('genera un QR real y muestra el código de widget', async ({ page, request }) => {
    test.skip(!canSeed(), 'Define E2E_DATABASE_URL para asignar el plan');
    const organization = await seedOrganization(request, 'Sello E2E SL');
    await assignPlan(organization.slug, 'business');
    await loginInBrowser(page, organization);

    await page.goto('/app');
    const seal = page.locator('div.rounded-xl', {
      has: page.getByRole('heading', { name: 'Sello verificado' }),
    });

    // Empresa recién creada: el sello oficial está bloqueado hasta verificar.
    await expect(seal.getByText(/La descarga del sello se habilita/)).toBeVisible();

    await seal.getByRole('button', { name: 'QR' }).click();
    await expect(seal.getByRole('img', { name: /Código QR del perfil/ })).toBeVisible({
      timeout: 15_000,
    });
    await expect(seal.getByRole('link', { name: 'Descargar QR' })).toBeVisible();

    await seal.getByRole('button', { name: 'Widget' }).click();
    await expect(seal.getByText(/\/api\/widget\/.*\.js/)).toBeVisible();
    await expect(seal.getByText(/<script src=/)).toBeVisible();
  });
});
