import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { picker, start } from './helpers'

/** Opens the picker's Search, counting the warehouse searches (columns and comments) it sends. */
async function openSearch(page: Page) {
  const sent: string[] = []
  page.on('request', (r) => {
    if (r.url().includes('/api/search')) sent.push(r.url())
  })
  const list = picker(page)
  await list.getByLabel('Picker mode').selectOption('search')
  await expect(list.getByText(/^Searches the names of/)).toBeVisible()
  return { list, sent, box: list.getByLabel('Filter', { exact: true }), more: list.getByRole('button', { name: 'Search columns and comments' }) }
}

test('typing finds names in every catalog at once, best match first, with no request', async ({ page }) => {
  await start(page)
  const { list, sent, box } = await openSearch(page)
  await box.pressSequentially('or')
  await expect(list.getByRole('status')).toHaveText(/names match$/) // two letters are enough
  await box.fill('customers')
  const objects = list.getByRole('region', { name: /^Tables, views and functions/ })
  await expect(objects.locator('.pick-item .nm').first()).toHaveText('customers')
  await expect(objects.getByText('demo_lake.silver', { exact: true }).first()).toBeVisible()
  await expect(objects.locator('mark').first()).toHaveText('customers')

  await box.fill('^dim_(store|date)$')
  await expect(list.getByText('No name matches')).toBeVisible()
  await list.getByRole('button', { name: 'Use regular expression' }).click()
  await expect(box).toHaveValue('^dim_(store|date)$') // the switch keeps the text
  await expect(objects.locator('.pick-item .nm')).toHaveText(['dim_date', 'dim_store'])
  expect(sent).toEqual([])
})

test('a button searches columns and comments, and only when pressed', async ({ page }) => {
  await start(page)
  const { list, sent, box, more } = await openSearch(page)
  await expect(more).toBeDisabled()
  await box.fill('customer_id')
  await expect(more).toBeEnabled()
  expect(sent).toHaveLength(0)
  await more.click()
  const found = list.getByRole('region', { name: /^Columns and comments · \d+ matches in \d+ tables$/ })
  await expect(found.locator('.pick-item', { hasText: 'demo.sales' }).locator('.why mark').first()).toHaveText('customer_id')
  await expect(more).toHaveCount(0)
  expect(sent).toHaveLength(1)
  await box.press('s') // another text: the old answer goes and the button is back
  await expect(found).toHaveCount(0)
  await expect(more).toBeEnabled()
  expect(sent).toHaveLength(1)
})

test('arrow keys and Enter open a table, and a schema opens in Drill-down; the text survives the trip', async ({ page }) => {
  await start(page)
  const { list, box } = await openSearch(page)
  await box.fill('gold')
  await expect(list.getByRole('region', { name: /^Schemas/ })).toContainText('gold')
  await box.press('ArrowDown')
  await box.press('Enter')
  await expect(list.getByLabel('Picker mode')).toHaveValue('drill')
  await expect(box).toHaveValue('demo_lake.gold.')
  await expect(list.getByText('dim_store', { exact: true })).toBeVisible()
  await list.getByLabel('Picker mode').selectOption('search')
  await expect(box).toHaveValue('gold')

  await box.fill('dim_store')
  await box.press('ArrowDown')
  await box.press('Enter')
  await expect(list.getByRole('button', { name: 'Columns of demo_lake.gold.dim_store' })).toHaveAttribute('aria-expanded', 'true')
})

test('without a warehouse names still work, and the button says what it needs', async ({ page }) => {
  await start(page)
  await page.getByLabel('SQL warehouse').selectOption('')
  const { list, box, more } = await openSearch(page)
  await box.fill('dim_store')
  await expect(list.getByText('dim_store', { exact: true })).toBeVisible()
  await expect(more).toBeDisabled()
  await expect(list.getByText('Pick a SQL warehouse above to search columns and comments.')).toBeVisible()
})

for (const scheme of ['light', 'dark'] as const) {
  test(`axe finds nothing wrong with the results of a search in ${scheme} mode`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await start(page)
    const { list, box, more } = await openSearch(page)
    await box.fill('store')
    await more.click()
    await expect(list.getByRole('region', { name: /^Columns and comments/ })).toBeVisible()
    await box.press('ArrowDown')
    const { violations } = await new AxeBuilder({ page }).include('.object-picker').withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()
    expect(violations.map((v) => `${v.id}: ${v.nodes[0].target.join(' ')}`)).toEqual([])
  })
}
