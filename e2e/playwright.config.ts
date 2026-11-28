import { defineConfig, devices } from '@playwright/test'

/**
 * The browser tests of the demo of Lukas: a real browser drives the seller website (seller-pwa), against the
 * running seller API, platform simulator and MongoDB (`npm run dev` in Lukas/).
 *
 * The tests make their own data and clean up what they change, so they can run one after another on the demo
 * data. They work in the demo mode without Firebase: `npm run dev` then sets AUTH_MODE=dev (any password works).
 */
export default defineConfig({
  testDir: './tests',
  // One at a time: the tests share one demo database, and two at the same time would close each other's defects
  workers: 1,
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  timeout: 30_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5174',
    // The website follows the language of the browser, so the tests know what the texts say
    locale: 'nl-BE',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
})
