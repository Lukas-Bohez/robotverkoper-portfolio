import { expect, test } from '@playwright/test'
import {
  ADMIN,
  DEMO_ROBOT,
  closeDefect,
  defectRow,
  ensureNoOpenDefect,
  expectHealthy,
  login,
  openCompany,
  pick,
  robotRow,
  reopenDefect,
  reportDefect,
} from './helpers'

/**
 * The defect flow of the demo: a robot that does not work, and what happens when the work is done.
 *
 * The last test is about a robot with two open defects (a repair that was reopened while the robot failed again):
 * its page is an overview with both of them, each defect is closed on its own, and the robot stays defective until
 * the last one is closed. (Before 29/10/2026 closing one closed the other too, since #208.)
 */

test.describe('defects', () => {
  test('the list shows the robots that do not work', async ({ page }) => {
    await login(page)
    await page.setViewportSize({ width: 768, height: 900 })
    await page.goto('/defects')
    await expect(page.getByTestId('defect-row').first()).toBeVisible()
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(768)

    const years = page.getByTestId('year-chips')
    await expect(years).toBeHidden()
    await page.getByTestId('status-enroute').click()
    await expect(years).toBeHidden()
    await page.getByTestId('status-resolved').click()
    await expect(years).toBeVisible()
    await page.getByTestId('year-cold').click()
    await page.getByTestId('status-open').click()
    await expect(years).toBeHidden()
    await expect(page.getByTestId('defect-row').first()).toBeVisible()
    await page.getByTestId('status-resolved').click()
    await expect(page.getByTestId('year-cold')).toHaveAttribute('aria-pressed', 'true')
  })

  test('a robot is defective while its defect is open, and healthy again once it is closed', async ({ page }) => {
    await login(page)
    await ensureNoOpenDefect(page)

    await reportDefect(page, 'E2E: de deksel blijft hangen')
    await page.goto('/defects')
    await expect(defectRow(page, DEMO_ROBOT)).toBeVisible()

    await closeDefect(page, 'E2E: de deksel blijft hangen')
    await expectHealthy(page)
  })

  test('a robot with two open defects stays defective until the last one is closed, one by one', async ({ page }) => {
    await login(page)
    await ensureNoOpenDefect(page)
    // A text of its own for every run: a resolved defect stays in the list of resolved ones, and the row to reopen must be one
    const first = `E2E A: het wiel blokkeert (${Date.now().toString(36)})`

    // The robot fails, the repair is closed, and later it fails again: that is how one robot gets two defects
    await reportDefect(page, first)
    await closeDefect(page, first)
    const second = 'E2E B: de sensor zit vast'
    await reportDefect(page, second)

    // The repair did not hold: the first defect is reopened, so two defects of one robot are open
    await reopenDefect(page, first)
    await page.goto('/defects')
    await expect(defectRow(page, DEMO_ROBOT)).toHaveCount(2)

    // The page of the robot is an overview: both open defects are on it, and it says that they are solved one by one
    await openCompany(page)
    await robotRow(page, DEMO_ROBOT).getByTestId('robot-details').click()
    await expect(page.getByTestId('robot-open-defect-row')).toHaveCount(2)
    await expect(page.getByTestId('robot-several-defects')).toBeVisible()

    // Closing one closes only that one: the robot is still defective, with the other defect open
    await closeDefect(page, first)
    await page.goto('/defects')
    await expect(defectRow(page, DEMO_ROBOT)).toHaveCount(1)
    await expect(defectRow(page, second)).toBeVisible()
    await openCompany(page)
    await expect(robotRow(page, DEMO_ROBOT).locator('[data-status="defect"]')).toBeVisible()

    // Closing the last one repairs the robot: the website and the robot app say the same thing again
    await closeDefect(page, second)
    await expectHealthy(page)
  })

  test('a dispatcher recovers from a stale assignment and the technician completes the trip live', async ({ page, context }) => {
    test.slow()
    const technicianEmail = 'technieker@fabrikant.be'
    const summary = `E2E dispatch: wiel controleren (${Date.now().toString(36)})`
    await login(page)
    await ensureNoOpenDefect(page)
    await reportDefect(page, summary)
    await page.goto('/defects')
    await defectRow(page, summary).getByTestId('defect-details').click()
    await expect(page.getByTestId('assign-open')).toBeVisible()
    const defectUrl = page.url()

    const dispatcher = await context.newPage()
    await login(dispatcher)
    await dispatcher.goto(defectUrl)
    await page.getByTestId('assign-open').click()
    await dispatcher.getByTestId('assign-open').click()
    await dispatcher.getByTestId('assign-candidate').filter({ hasText: ADMIN }).getByRole('radio').check()
    await page.getByTestId('assign-candidate').filter({ hasText: technicianEmail }).getByRole('radio').check()
    await page.getByTestId('assign-submit').click()
    await expect(page.getByTestId('assigned-to')).toHaveText(technicianEmail)

    await dispatcher.getByTestId('assign-submit').click()
    await expect(dispatcher.getByTestId('assign-error')).toBeVisible()
    await expect(dispatcher.getByTestId('assign-submit')).toBeDisabled()
    await dispatcher.getByTestId('assign-refresh').click()
    await expect(dispatcher.getByTestId('assign-candidate').filter({ hasText: technicianEmail }).getByRole('radio')).toBeChecked()
    await expect(dispatcher.getByTestId('assign-submit')).toBeDisabled()
    await dispatcher.getByTestId('assign-cancel').click()

    const technician = await context.newPage()
    await technician.setViewportSize({ width: 390, height: 844 })
    await login(technician, technicianEmail)
    await technician.goto(defectUrl)
    await expect(technician.getByTestId('next-action')).toHaveText('Ik ga erheen')
    await technician.getByTestId('next-action').click()
    await expect(page.getByTestId('defect-status').locator('[data-status="en_route"]')).toBeVisible()
    await expect(technician.getByTestId('next-action')).toHaveText('Ik ben ter plaatse')
    await technician.getByTestId('next-action').click()
    await expect(technician.getByTestId('checklist')).toBeVisible()
    await expect(page.getByTestId('defect-status').locator('[data-status="on_site"]')).toBeVisible()
    await technician.getByTestId('onsite-close').click()
    await technician.getByTestId('close-note').fill('Wiel vrijgemaakt en proefrit uitgevoerd.')
    await technician.getByTestId('close-submit').click()
    await expect(page.getByTestId('defect-status')).toHaveText('Hersteld')
    await expect(page.getByTestId('defect-note')).toContainText('proefrit uitgevoerd')

    await pick(page, page.getByTestId('defect-menu'), 'Heropenen')
    await page.getByTestId('confirm-dialog').getByRole('textbox').fill('Het wiel blokkeert opnieuw.')
    await page.getByTestId('confirm-yes').click()
    await expect(page.getByTestId('defect-status').locator('[data-status="defect"]')).toBeVisible()
    await closeDefect(page, summary)
  })
})
