import { expect, type Locator, type Page } from '@playwright/test'

/** The administrator of the demo (SELLER_ADMIN_EMAILS): every permission, so one login is enough here */
export const ADMIN = 'docent@howest.be'
/** The company of the demo (platform-simulator/src/seed.ts) */
export const DEMO_COMPANY = 'Demozaak'
/** A robot of that company without a defect in the demo data (seller-api/src/seed/demo-data.ts) */
export const DEMO_ROBOT = 'Demo Food Bot'
/** The model of that robot (seller-api/src/seed/demo-data.ts) */
export const FOOD_MODEL = 'model-food'

/**
 * Logs in the way the demo does. Without Firebase values in seller-pwa/.env the demo runs with local dev
 * logins: any password works, the e-mail address has to be someone of the seller (see .env.example).
 */
export async function login(page: Page, email = ADMIN): Promise<void> {
  await page.goto('/login')
  await page.getByTestId('login-email').fill(email)
  await page.getByTestId('login-password').fill('demo')
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('user-email')).toHaveText(email)
}

/** The page of a company, with the robots of it */
export async function openCompany(page: Page, name = DEMO_COMPANY): Promise<void> {
  await page.goto('/companies')
  await page.getByTestId('company-row').filter({ hasText: name }).getByTestId('company-robots-link').click()
  await expect(page.getByTestId('robots-table')).toBeVisible()
}

/** The row of a robot in the table of a company */
export function robotRow(page: Page, name: string): Locator {
  return page.getByTestId('robot-row').filter({ hasText: name })
}

/** The row of a defect in the list of defects (the row shows the robot, the company and what is wrong) */
export function defectRow(page: Page, text: string): Locator {
  return page.getByTestId('defect-row').filter({ hasText: text })
}

/** The ⋯ menu of a row, then one action from it (a real menu: its items have a role) */
export async function pick(page: Page, menu: Locator, label: string): Promise<void> {
  await menu.click()
  await page.getByRole('menuitem', { name: label }).click()
}

/**
 * Fills in the closing dialog and sends it. A robot with food inside needs an answer about that food first; the
 * tests take it out, so closing works wherever it is started.
 */
async function submitClosing(page: Page): Promise<void> {
  const cargo = page.getByTestId('close-cargo-section')
  if (await cargo.isVisible().catch(() => false)) await page.getByTestId('close-cargo-removed').click()
  await page.getByTestId('close-submit').click()
  await expect(page.getByTestId('close-defect-dialog')).toBeHidden()
}

/** Reports a defect for a robot: that robot is defective from that moment on */
export async function reportDefect(page: Page, summary: string, robot = DEMO_ROBOT): Promise<void> {
  await openCompany(page)
  await pick(page, robotRow(page, robot).getByTestId('robot-menu'), 'Defect melden')
  await page.getByTestId('defect-summary').fill(summary)
  await page.getByTestId('defect-submit').click()
  await expect(robotRow(page, robot).locator('[data-status="defect"]')).toBeVisible()
}

/** Closes a defect from the list of defects */
export async function closeDefect(page: Page, summary: string): Promise<void> {
  await page.goto('/defects')
  await pick(page, defectRow(page, summary).getByTestId('defect-menu'), 'Defect sluiten')
  await submitClosing(page)
}

/** Reopens a resolved defect: it is open again, and every technician can take it */
export async function reopenDefect(page: Page, summary: string): Promise<void> {
  await page.goto('/defects')
  await page.getByTestId('status-chips').getByText('Opgelost', { exact: true }).click()
  await pick(page, defectRow(page, summary).getByTestId('defect-menu'), 'Heropenen')
  await page.getByTestId('confirm-yes').click()
  await expect(page.getByTestId('confirm-dialog')).toBeHidden()
}

/**
 * Closes every open defect of a robot, so a test starts from a healthy robot also after a run that stopped
 * halfway. Nothing happens when the robot is fine already.
 */
export async function ensureNoOpenDefect(page: Page, robot = DEMO_ROBOT): Promise<void> {
  await page.goto('/defects')
  for (let attempt = 0; attempt < 5; attempt++) {
    // Count only when the list is there: a count of the rows while the skeletons are still showing is 0 too
    await expect(page.getByTestId('defects-table').or(page.getByTestId('defects-empty'))).toBeVisible()
    const rows = defectRow(page, robot)
    if ((await rows.count()) === 0) return
    const row = rows.first()
    const href = await row.getByTestId('defect-details').getAttribute('href')
    await pick(page, row.getByTestId('defect-menu'), 'Defect sluiten')
    await submitClosing(page)
    await expect(page.locator(`[data-testid="defect-details"][href="${href}"]`)).toHaveCount(0)
  }
}

/** The robot has no open defect any more, and the website shows it as healthy */
export async function expectHealthy(page: Page, robot = DEMO_ROBOT): Promise<void> {
  await page.goto('/defects')
  await expect(defectRow(page, robot)).toHaveCount(0)
  await openCompany(page)
  await expect(robotRow(page, robot).locator('[data-status="online"]')).toBeVisible()
}
