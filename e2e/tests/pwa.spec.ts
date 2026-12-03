import { expect, test } from '@playwright/test'

test('the app shell opens offline after the service worker takes control', async ({ context, page, request }) => {
  test.skip(process.env.E2E_BUILT_PWA !== '1', 'Requires the built demo with its service worker')

  const response = await request.get('/manifest.webmanifest')
  expect(response.ok()).toBe(true)
  expect(await response.json()).toMatchObject({ display: 'standalone', start_url: '/', scope: '/' })
  await page.goto('/login')
  await expect(page.getByTestId('login-dev-note')).toBeVisible()
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true)

  await context.setOffline(true)
  await page.reload()
  await expect(page.getByTestId('login-email')).toBeVisible()
  await expect(page.getByTestId('login-dev-note')).toBeVisible()
})
