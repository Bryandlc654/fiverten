import { expect, test } from '@playwright/test';
import { loginInBrowser, seedOrganization } from './helpers/seed';

test('el plan Free avisa de lo que no incluye', async ({ page, request }) => {
  const organization = await seedOrganization(request, 'Funciones Free E2E');
  await loginInBrowser(page, organization);

  await page.goto('/app');
  const seal = page.locator('div.rounded-xl', {
    has: page.getByRole('heading', { name: 'Sello verificado' }),
  });
  for (const [tab, feature] of [
    ['QR', 'el código QR'],
    ['Widget', 'el widget para tu web'],
  ]) {
    await seal.getByRole('button', { name: tab, exact: true }).click();
    await expect(seal.getByText(`Tu plan Free no incluye ${feature}`)).toBeVisible();
  }

  await page.goto('/app/clientes');
  await expect(page.getByText('Tu plan Free no incluye las campañas')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Nueva campaña' })).toBeDisabled();

  await page.goto('/app/analytics');
  await expect(page.getByText('Tu plan Free no incluye las fuentes de tráfico')).toBeVisible();
  await expect(page.getByRole('button', { name: '90 días' })).toBeDisabled();
  await expect(page.getByText('Visitas al perfil')).toBeVisible();

  await page.goto('/precios');
  const free = page.locator('article').filter({ hasText: 'Gratis' }).first();
  await expect(free.getByText('Sin campañas de reseñas')).toBeVisible();
});
