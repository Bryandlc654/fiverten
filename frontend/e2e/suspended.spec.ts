import { expect, test } from '@playwright/test';
import { canSeed, db } from './helpers/db';
import { loginInBrowser, seedOrganization } from './helpers/seed';

test('una empresa suspendida solo ve facturación y soporte', async ({ page, request }) => {
  test.skip(!canSeed(), 'Define E2E_DATABASE_URL para suspender la empresa');

  const organization = await seedOrganization(request, 'Suspendida E2E');
  await db().organization.update({
    where: { slug: organization.slug },
    data: { status: 'suspended', isActive: false },
  });

  await loginInBrowser(page, organization);
  await page.goto('/app/perfil');
  await expect(page.getByText('Tu empresa está suspendida')).toBeVisible();
  const nav = page.locator('aside nav');
  await expect(nav.getByRole('button')).toHaveCount(2);

  await nav.getByRole('button', { name: 'Plan y facturación' }).click();
  await expect(page.getByRole('heading', { name: 'Planes disponibles' })).toBeVisible();
  await nav.getByRole('button', { name: 'Soporte' }).click();
  await expect(page).toHaveURL(/\/app\/soporte/);
  await expect(page.getByText('Tu empresa está suspendida')).toBeVisible();

  await page.goto('/app/configuracion/seguridad');
  await expect(page.locator('main')).toContainText('dos pasos');
});
