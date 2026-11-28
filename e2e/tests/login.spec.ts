import { expect, test } from '@playwright/test'
import { ADMIN, login } from './helpers'

/** The way in: who gets in, who does not, and in which language the panel speaks */

test('a visitor has to log in, and an administrator lands on the companies', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveURL(/\/login/)

  // The demo runs without Firebase, so it says that any password works (seller-pwa/.env.example)
  await expect(page.getByTestId('login-dev-note')).toBeVisible()

  await page.getByTestId('login-email').fill(ADMIN)
  await page.getByTestId('login-password').fill('demo')
  await page.getByTestId('login-submit').click()

  await expect(page).toHaveURL(/\/companies/)
  await expect(page.getByTestId('user-email')).toHaveText(ADMIN)
  await expect(page.getByTestId('companies-table')).toBeVisible()
})

test('logging out asks for a login again', async ({ page }) => {
  await login(page)
  await page.getByTestId('logout').click()
  await expect(page).toHaveURL(/\/login/)

  // A page of the panel sends an unknown visitor to the login page too
  await page.goto('/defects')
  await expect(page).toHaveURL(/\/login/)
})

test('the language switch changes the texts, and the choice is kept', async ({ page }) => {
  await login(page)
  await expect(page.getByTestId('page-title')).toHaveText('Bedrijven')

  // On a computer the four languages are chips in the header (on a phone they are behind a button and a sheet)
  await page.getByTestId('language-en').click()
  await expect(page.getByTestId('page-title')).toHaveText('Companies')

  await page.reload()
  await expect(page.getByTestId('page-title')).toHaveText('Companies')
})
