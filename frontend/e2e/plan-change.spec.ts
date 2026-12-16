import { expect, test } from '@playwright/test';
import { canSeed, createPlan, db } from './helpers/db';
import { loginInBrowser, seedOrganization } from './helpers/seed';

test.describe('Cambio de plan de la empresa', () => {
  test('un plan a medida no se activa solo y se puede volver a Free', async ({ page, request }) => {
    test.skip(!canSeed(), 'Define E2E_DATABASE_URL para sembrar planes');

    const organization = await seedOrganization(request, 'Cambio Plan E2E');
    const stamp = Date.now();
    const planName = `Plan E2E ${stamp}`;
    const custom = await createPlan({
      code: `plan-e2e-${stamp}`,
      name: planName,
      // Sin precio y distinto de Free: a medida, como Enterprise.
      priceMonthly: 0,
      userLimit: 10,
      reviewLimit: 1000,
    });

    await loginInBrowser(page, organization);
    await page.goto('/app/facturacion');
    await expect(page.getByRole('heading', { name: 'Plan y facturación' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Planes disponibles' })).toBeVisible();

    const card = page.locator('article').filter({ hasText: planName });
    await expect(card).toBeVisible();
    await expect(card.getByText('A medida')).toBeVisible();
    await expect(card.getByRole('link', { name: 'Contactar con FIVERTEN' })).toBeVisible();
    await expect(card.getByRole('button')).toHaveCount(0);

    // Asignado por FIVERTEN: aparece como plan actual y la empresa puede dejarlo.
    const free = await db().plan.findUniqueOrThrow({ where: { code: 'free' } });
    const { id: organizationId } = await db().organization.findUniqueOrThrow({
      where: { slug: organization.slug },
    });
    await db().subscription.upsert({
      where: { organizationId },
      update: { planId: custom.id },
      create: {
        organizationId,
        planId: custom.id,
        status: 'active',
        currentPeriodStart: new Date(),
        currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      },
    });
    await page.reload();
    await expect(card.getByRole('button', { name: 'Plan actual' })).toBeDisabled();

    page.on('dialog', (dialog) => dialog.accept());
    await page.getByRole('button', { name: 'Cambiar a este plan' }).click();
    await expect(page.getByText(`Plan actualizado a ${free.name}.`)).toBeVisible();
    await expect(card.getByRole('link', { name: 'Contactar con FIVERTEN' })).toBeVisible();
  });
});
