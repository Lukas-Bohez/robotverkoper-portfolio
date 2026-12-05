import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { DEMO_ROBOT, ensureNoOpenDefect, login, openCompany, pick, robotRow } from './helpers'

/**
 * The dossier of a theft or a loss (issue #2 of the customer): a stolen robot is reported, the dossier says what was
 * lost and where, it is downloaded as a PDF and as a PNG for the insurance and the police, and it follows what
 * happens next (found again, not found).
 */

test.describe('dossier of a theft or a loss', () => {
  test('dossiers merge live changes without overwriting a draft in another tab', async ({ page, context }) => {
    await login(page)
    const colleague = await context.newPage()
    await login(colleague)
    await colleague.goto('/dossiers')
    await expect(colleague.getByTestId('dossiers-table').or(colleague.getByTestId('dossiers-empty'))).toBeVisible()

    await openCompany(page)
    await pick(page, robotRow(page, DEMO_ROBOT).getByTestId('robot-menu'), 'Diefstal of verlies melden')
    await page.getByTestId('dossier-kind').selectOption('LOSS')
    await page.getByTestId('dossier-location-confirmation').selectOption('no')
    await page.getByTestId('dossier-description').fill('E2E: goederen opvolgen in twee tabbladen')
    await page.getByTestId('dossier-submit').click()
    await expect(page.getByTestId('dossier-status')).toHaveText('Open')
    const reference = (await page.getByTestId('page-title').textContent())!.trim()
    let blockDossier = true
    await colleague.route('**/graphql', route => {
      const request = route.request()
      const operation = request.method() === 'POST' ? request.postDataJSON()?.operationName : null
      return operation === 'DossierOne' && blockDossier ? route.abort('failed') : route.continue()
    })
    await colleague.getByTestId('dossier-link').filter({ hasText: reference }).click()
    await expect(colleague.getByTestId('dossier-error')).toBeVisible()
    blockDossier = false
    await colleague.getByTestId('retry-dossier').click()
    await expect(colleague.getByTestId('dossier-error')).toBeHidden()
    await expect(colleague.getByTestId('edit-description')).toHaveValue('E2E: goederen opvolgen in twee tabbladen')

    await colleague.getByTestId('edit-outcome').fill('Mijn concept')
    await page.getByTestId('edit-description').fill('E2E: collega verduidelijkte de omschrijving')
    await page.getByTestId('edit-save').click()
    await expect(page.getByTestId('edit-saved')).toBeVisible()
    await expect(colleague.getByTestId('dossier-paper')).toContainText('E2E: collega verduidelijkte de omschrijving')
    await expect(colleague.getByTestId('dossier-changed')).toBeVisible()
    await expect(colleague.getByTestId('edit-outcome')).toHaveValue('Mijn concept')
    await expect(colleague.getByTestId('edit-save')).toBeDisabled()

    await colleague.getByTestId('dossier-merge-draft').click()
    await expect(colleague.getByTestId('dossier-changed')).toBeHidden()
    await expect(colleague.getByTestId('dossier-merged')).toBeVisible()
    await expect(colleague.getByTestId('edit-description')).toHaveValue('E2E: collega verduidelijkte de omschrijving')
    await expect(colleague.getByTestId('edit-outcome')).toHaveValue('Mijn concept')
    await expect(page.getByTestId('edit-outcome')).not.toHaveValue('Mijn concept')
    await colleague.getByTestId('edit-save').click()
    await expect(page.getByTestId('edit-outcome')).toHaveValue('Mijn concept')

    await colleague.getByTestId('edit-outcome').fill('Mijn tweede concept')
    await page.getByTestId('edit-outcome').fill('Collega heeft hetzelfde veld aangepast')
    await page.getByTestId('edit-save').click()
    const conflict = colleague.getByTestId('dossier-conflict-outcomeNote')
    await expect(conflict).toBeVisible()
    await expect(conflict).toContainText('Mijn tweede concept')
    await expect(conflict).toContainText('Collega heeft hetzelfde veld aangepast')
    await expect(colleague.getByTestId('dossier-merge-draft')).toBeDisabled()
    await conflict.getByRole('radio', { name: /Mijn concept/ }).check()
    await colleague.getByTestId('dossier-merge-draft').click()
    await expect(colleague.getByTestId('edit-outcome')).toHaveValue('Mijn tweede concept')
    await colleague.getByTestId('edit-save').click()
    await expect(page.getByTestId('edit-outcome')).toHaveValue('Mijn tweede concept')
    await colleague.getByTestId('edit-outcome').fill('Mijn onopgeslagen afsluitnotitie')
    await expect(colleague.getByTestId('edit-saved')).toBeHidden()
    await colleague.getByTestId('close-dossier').click()
    await expect(colleague.getByTestId('dossier-status-saved')).toContainText('Je overige wijzigingen staan nog in je concept.')
    await expect(page.getByTestId('dossier-status')).toHaveText('Afgesloten')
    await expect(page.getByTestId('edit-outcome')).toHaveValue('Mijn tweede concept')
    await expect(colleague.getByTestId('edit-outcome')).toHaveValue('Mijn onopgeslagen afsluitnotitie')
    await colleague.getByTestId('edit-save').click()
    await expect(colleague.getByTestId('dossier-status-saved')).toBeHidden()
    await expect(page.getByTestId('edit-outcome')).toHaveValue('Mijn onopgeslagen afsluitnotitie')
  })

  test('a theft is reported, downloaded as PDF and PNG, and closed with what happened to it', async ({ page }) => {
    test.setTimeout(90_000)
    await page.addInitScript(() => Reflect.deleteProperty(globalThis, 'BarcodeDetector'))
    await login(page)
    // Start from a healthy robot, also after a run that stopped halfway: the theft opens the defect itself
    await ensureNoOpenDefect(page)

    // ---- report the theft from the row of the robot
    await openCompany(page)
    await pick(page, robotRow(page, DEMO_ROBOT).getByTestId('robot-menu'), 'Diefstal of verlies melden')
    await expect(page.getByTestId('dossier-theft-note')).toBeVisible()
    await expect(page.getByTestId('dossier-evidence')).toBeVisible()
    await page.getByTestId('dossier-location-confirmation').selectOption('yes')
    await page.getByTestId('dossier-place').fill('Kerkstraat 12, Brugge')
    await page.getByTestId('dossier-description').fill('E2E: de robot stond niet meer aan de laadpaal.')
    await page.getByTestId('item-add').click()
    await page.getByTestId('item-description').first().fill('Twee pizza’s')
    await page.getByTestId('item-quantity').first().fill('2')
    await page.getByTestId('item-value').first().fill('24,50')
    await page.getByTestId('dossier-police').fill('E2E-PV-1')
    await page.getByTestId('dossier-submit').click()

    // ---- the dossier: its number, what is lost, and the same words as in the files
    await expect(page.getByTestId('dossier-status')).toHaveText('Open')
    const reference = (await page.getByTestId('page-title').textContent())?.trim() ?? ''
    expect(reference).toMatch(/^DOS-\d{4}-\d{4}$/)
    const paper = page.getByTestId('dossier-paper')
    await expect(paper).toContainText('Dossier diefstal van een robot')
    await expect(paper).toContainText('Kerkstraat 12, Brugge')
    await expect(paper).toContainText('Komt overeen')
    await expect(page.getByTestId('dossier-incident-map')).toBeVisible()
    // Every robot has a GPS: the dossier always has the last position it sent
    await expect(paper).toContainText('GPS-plek van de robot')
    await expect(paper).toContainText(/GPS \d+\.\d{5}, \d+\.\d{5}/)
    await expect(paper).toContainText(`${DEMO_ROBOT} (de robot zelf`)
    await expect(paper).toContainText('Twee pizza’s')
    await expect(paper).toContainText('E2E-PV-1')
    await expect(paper).toContainText('Nog niet vervangen')

    // ---- the theft opened a defect, so the robot can be replaced
    await expect(page.getByTestId('link-defect')).toBeVisible()
    await expect(page.getByTestId('link-replace')).toBeVisible()

    await page.getByTestId('link-replace').click()
    await expect(page.getByTestId('replace-theft-dossier')).toContainText(reference)
    await page.getByTestId('replace-theft-confirm').click()
    await expect(page.getByTestId('replace-stock-select')).toBeVisible()
    await page.getByTestId('replace-back-step').click()
    await page.getByTestId('replace-show-code').click()
    await page.getByTestId('replace-old-code-confirm').click()
    await page.getByTestId('scanner-code').fill('invalid')
    await page.getByTestId('scanner-submit').click()
    await expect(page.getByTestId('replace-way-out')).toBeVisible()
    await page.getByTestId('replace-stock').click()
    await expect(page.getByTestId('replace-stock-select').locator('option[value="RBT-000419"]')).toHaveCount(0)
    await page.getByTestId('replace-stock-select').selectOption('RBT-000417')
    await page.getByTestId('replace-stock-choose').click()
    await expect(page.getByTestId('new-robot-card')).toContainText('RBT-000417')
    await page.goBack()
    await expect(page.getByTestId('dossier-paper')).toBeVisible()

    // ---- the files: a PDF with real text, and a picture that is a PNG
    const pdfDownload = page.waitForEvent('download')
    await page.getByTestId('download-pdf').click()
    const pdf = await pdfDownload
    expect(pdf.suggestedFilename()).toBe(`${reference}.pdf`)
    const pdfBytes = await readFile(await pdf.path())
    expect(pdfBytes.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4')
    const pdfText = pdfBytes.toString('latin1')
    expect(pdfText).toContain(reference)
    expect(pdfText).toContain('Kerkstraat 12, Brugge')
    expect(pdfText).toContain('E2E-PV-1')

    const pngDownload = page.waitForEvent('download')
    await page.getByTestId('download-png').click()
    const png = await pngDownload
    expect(png.suggestedFilename()).toBe(`${reference}.png`)
    const pngBytes = await readFile(await png.path())
    expect([...pngBytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    expect(pngBytes.length).toBeGreaterThan(10_000)

    // ---- what happened with it: not found again
    await page.getByTestId('edit-status').selectOption('NOT_RECOVERED')
    await page.getByTestId('edit-outcome').fill('E2E: na een week zoeken niet teruggevonden.')
    await page.getByTestId('edit-save').click()
    await expect(page.getByTestId('edit-saved')).toBeVisible()
    await expect(page.getByTestId('dossier-status')).toHaveText('Niet teruggevonden')
    await expect(paper).toContainText('na een week zoeken niet teruggevonden')
    await expect(paper).toContainText('Status veranderd naar Niet teruggevonden')

    // ---- the list has it, and a filter on the status finds it
    await page.goto('/dossiers')
    await expect(page.getByTestId('dossier-row').filter({ hasText: reference })).toBeVisible()
    await page.getByTestId('dossier-filter-open').click()
    await expect(page.getByTestId('dossier-row').filter({ hasText: reference })).toHaveCount(0)
    await page.getByTestId('dossier-filter-not_recovered').click()
    await expect(page.getByTestId('dossier-row').filter({ hasText: reference })).toBeVisible()

    await expect(page).toHaveURL(/tab=NOT_RECOVERED/)
    await page.getByTestId('dossier-filter-map').click()
    await expect(page).toHaveURL(/tab=MAP/)
    await page.reload()
    await expect(page.getByTestId('theft-map-location').filter({ hasText: reference })).toBeVisible()
    await page.getByTestId('theft-map-location').filter({ hasText: reference }).click()
    await expect(page.getByTestId('theft-map-location').filter({ hasText: reference })).toHaveAttribute('aria-pressed', 'true')
    await page.getByTestId('dossier-filter-not_recovered').click()

    // ---- closing it from the list: it leaves this filter and shows up under "Afgesloten"
    await pick(page, page.getByTestId('dossier-row').filter({ hasText: reference }).getByTestId('dossier-menu'), 'Dossier afsluiten')
    await expect(page.getByTestId('dossier-row').filter({ hasText: reference })).toHaveCount(0)
    await page.getByTestId('dossier-filter-closed').click()
    await expect(page.getByTestId('dossier-row').filter({ hasText: reference })).toBeVisible()

    // ---- the page of the defect shows the dossier
    await page.getByTestId('dossier-link').filter({ hasText: reference }).click()
    await page.getByTestId('link-defect').click()
    await expect(page.getByTestId('defect-dossier').filter({ hasText: reference })).toBeVisible()

    // ---- leave the demo as it was: the robot is working again
    await ensureNoOpenDefect(page)
  })

  test('a dossier needs a description before it can be made', async ({ page }) => {
    await login(page)
    await openCompany(page)
    await pick(page, robotRow(page, DEMO_ROBOT).getByTestId('robot-menu'), 'Diefstal of verlies melden')
    await expect(page.getByTestId('dossier-submit')).toBeDisabled()
    await page.getByTestId('dossier-description').fill('E2E: iets is weg')
    await page.getByTestId('dossier-location-confirmation').selectOption('no')
    await expect(page.getByTestId('dossier-submit')).toBeEnabled()
  })

  test('a dossier is closed with one button at the top of its page', async ({ page }) => {
    await login(page)
    await ensureNoOpenDefect(page)
    await openCompany(page)
    await pick(page, robotRow(page, DEMO_ROBOT).getByTestId('robot-menu'), 'Diefstal of verlies melden')
    await page.getByTestId('dossier-description').fill('E2E: afsluiten met een knop')
    await page.getByTestId('dossier-location-confirmation').selectOption('no')
    await page.getByTestId('dossier-submit').click()
    await expect(page.getByTestId('dossier-status')).toHaveText('Open')
    await page.getByTestId('close-dossier').click()
    await expect(page.getByTestId('dossier-status')).toHaveText('Afgesloten')
    await expect(page.getByTestId('close-dossier')).toHaveCount(0)
    await expect(page.getByTestId('dossier-paper')).toContainText('Status veranderd naar Afgesloten')

    // ---- and back: a closed dossier can be reopened, and the history says so
    await page.getByTestId('reopen-dossier').click()
    await expect(page.getByTestId('dossier-status')).toHaveText('Open')
    await expect(page.getByTestId('reopen-dossier')).toHaveCount(0)
    await expect(page.getByTestId('close-dossier')).toBeVisible()
    await expect(page.getByTestId('dossier-paper')).toContainText('Status veranderd naar Open')

    // ---- from the list: close, then reopen
    const reference = (await page.getByTestId('page-title').textContent())?.trim() ?? ''
    await page.goto('/dossiers')
    const row = page.getByTestId('dossier-row').filter({ hasText: reference })
    await pick(page, row.getByTestId('dossier-menu'), 'Dossier afsluiten')
    await page.getByTestId('dossier-filter-closed').click()
    await pick(page, row.getByTestId('dossier-menu'), 'Dossier heropenen')
    await expect(row).toHaveCount(0)
    await page.getByTestId('dossier-filter-open').click()
    await expect(row).toBeVisible()
    await ensureNoOpenDefect(page)
  })
})
