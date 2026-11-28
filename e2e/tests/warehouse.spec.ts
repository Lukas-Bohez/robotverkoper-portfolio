import { expect, test } from '@playwright/test'
import { ADMIN, FOOD_MODEL, login } from './helpers'

test('a warehouse registrar creates a spare and shows its label without a company key', async ({ page }) => {
  await login(page, ADMIN)
  await page.goto('/companies')
  await page.getByTestId('open-warehouse').click()
  const form = page.getByTestId('warehouse-form')
  const name = `Reserve E2E ${Date.now()}`
  await form.getByRole('textbox').fill(name)
  await form.getByRole('combobox').selectOption(FOOD_MODEL)
  await form.getByRole('button', { name: 'Registreren in voorraad' }).click()
  const label = page.getByTestId('warehouse-qr')
  await expect(label).toContainText(name)
  await expect(label).toContainText(/RBT-\d{6}/)
  await expect(label.getByTestId('qr-code')).toBeVisible()
  await expect(page.getByTestId('warehouse-list')).toContainText(name)
  await expect(page.getByTestId('api-key-dialog')).toHaveCount(0)
})
