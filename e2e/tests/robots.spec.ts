import { expect, test } from '@playwright/test'
import {
  DEMO_COMPANY,
  DEMO_ROBOT,
  FOOD_MODEL,
  closeDefect,
  ensureNoOpenDefect,
  login,
  openCompany,
  reportDefect,
  robotRow,
} from './helpers'

/** The robots of a company: their state, the key of a new one, and the way to the defect */

test('a robot with an open defect says so, and the defect is one click away', async ({ page }) => {
  await login(page)
  await ensureNoOpenDefect(page)
  await reportDefect(page, 'E2E: de accu loopt leeg')

  await robotRow(page, DEMO_ROBOT).getByTestId('robot-details').click()
  await expect(page.getByTestId('robot-open-defect')).toBeVisible()
  await page.getByTestId('robot-open-defect-link').click()
  await expect(page.getByTestId('what-is-wrong')).toContainText('E2E: de accu loopt leeg')

  // Leave the demo data as it was found
  await closeDefect(page, 'E2E: de accu loopt leeg')
})

test('a robot can be assigned to a company, and its key is shown once', async ({ page }) => {
  await login(page)
  await openCompany(page)

  const name = `E2E Robot ${Date.now().toString(36).slice(-5)}`
  await page.getByTestId('robot-name').fill(name)
  await page.getByTestId('robot-model').selectOption(FOOD_MODEL)
  await page.getByTestId('robot-submit').click()

  // The key of the new robot is shown here and nowhere else: the dialog hands it to the app
  await expect(page.getByTestId('api-key-value')).toBeVisible()
  await page.getByTestId('api-key-done').click()
  await expect(robotRow(page, name)).toBeVisible()
})


test('company sections have shareable URLs on desktop and mobile', async ({ page }) => {
  await login(page)
  await page.goto('/companies')
  await page.getByTestId('company-row').filter({ hasText: DEMO_COMPANY }).getByTestId('company-open').click()
  await page.setViewportSize({ width: 1024, height: 900 })
  await expect(page.getByTestId('robots-table')).toBeVisible()
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(1024)
  const tabs = page.getByRole('navigation', { name: 'Bedrijfsrubrieken' })
  await tabs.getByRole('link', { name: 'Rollen', exact: true }).click()
  await expect(page).toHaveURL(/\/companies\/[^/]+\/roles$/)
  await expect(page.getByTestId('roles-info')).toBeVisible()

  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await expect(page.getByTestId('roles-info')).toBeVisible()
  await tabs.getByRole('link', { name: 'Robots', exact: true }).click()
  await expect(page).toHaveURL(/\/companies\/[^/]+$/)
  await page.goto('/companies')
  await expect(page.getByTestId('company-card').filter({ hasText: DEMO_COMPANY }).getByTestId('company-card-open')).toBeVisible()
})

test('companies can be searched and opened defects stay scoped to the company on mobile', async ({ page }) => {
  await login(page)
  await page.goto('/companies')
  await expect(page.getByTestId('companies-summary').getByTestId('stat-value')).toHaveCount(3)
  const search = page.getByRole('searchbox')
  await search.fill('no-company-should-match')
  await expect(page.getByTestId('companies-no-match')).toBeVisible()
  await search.fill('  DEMO  ')
  const row = page.getByTestId('company-row')
  await expect(row).toHaveCount(1)
  await expect(row).toContainText(DEMO_COMPANY)

  await page.setViewportSize({ width: 820, height: 900 })
  await expect(page.getByTestId('companies-cards')).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  const card = page.getByTestId('company-card').filter({ hasText: DEMO_COMPANY })
  await expect(card.getByTestId('company-card-open')).toBeVisible()
  await card.getByTestId('company-card-defects-link').click()
  await expect(page).toHaveURL(/\/defects\?company=/)
  const active = page.getByTestId('defects-company-filter')
  await expect(active).toContainText(DEMO_COMPANY)
  await page.reload()
  await expect(active).toContainText(DEMO_COMPANY)
  for (const item of await page.getByTestId('defect-card').all()) await expect(item).toContainText(DEMO_COMPANY)
  await page.getByTestId('defect-card-link').first().click()
  await page.getByTestId('back').click()
  await expect(active).toContainText(DEMO_COMPANY)
  await page.getByTestId('clear-company-filter').click()
  await expect(active).toHaveCount(0)
  await expect(page).toHaveURL(/\/defects$/)
})
