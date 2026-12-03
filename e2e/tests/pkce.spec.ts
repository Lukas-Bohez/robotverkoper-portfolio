import { createHash } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { ADMIN } from './helpers'

test('the seller logs in with an authorization code and an S256 verifier', async ({ page, request }) => {
  test.skip(process.env.E2E_PKCE !== '1', 'Requires Docker with the PKCE identity provider')
  test.setTimeout(60_000)

  await page.goto('/companies')
  await expect(page.getByTestId('login-dev-note')).toHaveCount(0)
  const authorization = page.waitForRequest((req) => {
    const url = new URL(req.url())
    return url.pathname.endsWith('/protocol/openid-connect/auth')
      && req.isNavigationRequest() && req.frame() === page.mainFrame()
  })
  await page.getByTestId('login-submit').click()
  const params = new URL((await authorization).url()).searchParams
  expect(params.get('response_type')).toBe('code')
  expect(params.get('code_challenge_method')).toBe('S256')
  expect(params.get('code_challenge')).toMatch(/^[\w-]{43}$/)
  expect(params.get('state')).toBeTruthy()
  await page.locator('#username').fill(ADMIN)
  await page.locator('#password').fill('P@ssword123')

  const codeExchange = page.waitForRequest((req) =>
    req.url().endsWith('/protocol/openid-connect/token') && req.method() === 'POST'
    && new URLSearchParams(req.postData() ?? '').get('grant_type') === 'authorization_code')
  await page.locator('#kc-login').click()
  const tokenRequest = await codeExchange
  const exchange = new URLSearchParams(tokenRequest.postData() ?? '')
  expect(createHash('sha256').update(exchange.get('code_verifier') ?? '').digest('base64url'))
    .toBe(params.get('code_challenge'))
  expect(exchange.has('client_secret')).toBe(false)
  const tokenResponse = await tokenRequest.response()
  expect(tokenResponse?.ok()).toBe(true)
  const { id_token: idToken } = await tokenResponse!.json()
  expect(typeof idToken).toBe('string')
  await expect(page.getByTestId('companies-table')).toBeVisible()
  await expect(page.getByTestId('user-email')).toHaveText(ADMIN)

  await page.reload()
  await expect(page.getByTestId('companies-table')).toBeVisible()

  for (const token of [`dev:${ADMIN}`, idToken]) {
    const untrusted = await request.post('http://localhost:4200/graphql', {
      headers: { authorization: `Bearer ${token}` },
      data: { query: '{ me { email } }' },
    })
    expect((await untrusted.json()).errors).toBeTruthy()
  }
  await page.getByTestId('logout').click()
  await expect(page).toHaveURL(/\/login/)
})
