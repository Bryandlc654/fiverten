import { defineConfig, devices } from '@playwright/test';

// QA de humo E2E contra PRODUCCION. No arranca servidores locales.
// Uso: npx playwright test -c e2e-prod/playwright.prod.config.ts
// E2E_PROD_IP fuerza la IP del servidor (util mientras propaga el DNS).
const BASE_URL = process.env.E2E_PROD_URL ?? 'https://fiverten.com';
const host = new URL(BASE_URL).hostname;
const ip = process.env.E2E_PROD_IP;
const args = ip ? [`--host-resolver-rules=MAP ${host} ${ip}, MAP www.${host} ${ip}`] : [];

export default defineConfig({
  testDir: '.',
  testMatch: /.*\.prod\.spec\.ts/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  outputDir: process.env.E2E_OUTPUT_DIR ?? 'test-results-prod',
  use: {
    baseURL: BASE_URL,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    launchOptions: { args },
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], launchOptions: { args } } },
    { name: 'mobile', use: { ...devices['Pixel 5'], launchOptions: { args } }, grep: /@mobile/ },
  ],
});
