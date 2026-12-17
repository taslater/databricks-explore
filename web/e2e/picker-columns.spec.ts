import { expect, test } from '@playwright/test'
import { LAKE, picker, start, tables } from './helpers'

async function toSchema(page: import('@playwright/test').Page) {
  const list = picker(page)
  await list.getByRole('button', { name: 'catalogs', exact: true }).click()
  await list.getByText(LAKE, { exact: true }).first().click()
  await list.getByText('silver', { exact: true }).first().click()
  return list
}

for (const tab of ['Canvas', 'Graph']) {
  test(`a click on a table opens and closes its columns, and adds nothing to the graph (${tab})`, async ({ page }) => {
    await start(page)
    await page.getByRole('tab', { name: tab, exact: true }).click()
    const list = await toSchema(page)
    const chevron = list.getByRole('button', { name: `Columns of ${LAKE}.silver.customers` })
    await expect(chevron).toHaveAttribute('aria-expanded', 'false')
    await list.getByText('customers', { exact: true }).click()
    await expect(chevron).toHaveAttribute('aria-expanded', 'true')
    const cols = list.getByRole('group', { name: `Columns of ${LAKE}.silver.customers` })
    await expect(cols.locator('.pick-col').first()).toBeVisible()
    await list.getByText('customers', { exact: true }).click()
    await expect(chevron).toHaveAttribute('aria-expanded', 'false')
    await expect(cols).toHaveCount(0)
    // The chevron button works from the keyboard.
    await chevron.focus()
    await page.keyboard.press('Enter')
    await expect(chevron).toHaveAttribute('aria-expanded', 'true')
    await page.keyboard.press('Space')
    await expect(chevron).toHaveAttribute('aria-expanded', 'false')
    await page.getByRole('tab', { name: 'Graph', exact: true }).click()
    await expect(tables(page)).toHaveCount(0)
  })
}

test('Add to graph is in the right-click menu in the Graph tab only, and it works', async ({ page }) => {
  await start(page)
  await page.getByRole('tab', { name: 'Canvas', exact: true }).click()
  const list = await toSchema(page)
  await list.getByText('customers', { exact: true }).click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Add table card to canvas' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Add to graph' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.getByRole('tab', { name: 'Graph', exact: true }).click()
  await list.getByText('customers', { exact: true }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Add to graph' }).click()
  await expect(tables(page).first()).toBeVisible()
  await expect(page.locator(`[data-id="${LAKE}.silver.customers"]`)).toBeVisible()
})

test('the hide and show picker buttons are icons with names', async ({ page }) => {
  await start(page)
  const hide = page.getByRole('button', { name: 'Hide picker' })
  await expect(hide).toHaveAttribute('aria-expanded', 'true')
  await expect(hide.locator('svg')).toBeVisible()
  await expect(hide).toHaveText('')
  await hide.click()
  const show = page.getByRole('button', { name: 'Show picker' })
  await expect(show).toHaveAttribute('aria-expanded', 'false')
  await expect(show.locator('svg')).toBeVisible()
  await show.click()
  await expect(hide).toBeVisible()
})
