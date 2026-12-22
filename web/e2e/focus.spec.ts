// The Focus tab: every CTE, temp view and variable of one script with its rows beside the SQL.
import { expect, test, type Page } from '@playwright/test'
import { start } from './helpers'

const card = (page: Page, id: string) => page.locator(`[data-step="${id}"]`)
/** Counts the statements sent to the warehouse. */
function statements(page: Page): string[] {
  const sent: string[] = []
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/api/query/async')) sent.push((r.postDataJSON() as { sql: string }).sql)
  })
  return sent
}
const idle = (page: Page) => expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0, { timeout: 20_000 })

/** Runs every step and waits for the last one's rows, then for the rest. */
async function runAll(page: Page) {
  await page.getByRole('button', { name: 'Run all' }).click()
  await expect(card(page, 'result').locator('tbody tr')).toHaveCount(10, { timeout: 20_000 })
  await idle(page)
}

async function openExample(page: Page) {
  await start(page)
  await page.getByRole('tab', { name: 'Focus' }).click()
  await page.getByRole('button', { name: 'Load an example' }).click()
  await expect(card(page, 'ranked')).toBeVisible()
}

test('nothing runs until asked, then every step shows its rows and a hover previews one', async ({ page }) => {
  const sent = statements(page)
  await openExample(page)
  await page.locator('.fx-name', { hasText: 'order_lines' }).first().hover()
  await expect(page.getByTestId('focus-peek')).toContainText('Not run yet')
  expect(sent).toEqual([])

  await runAll(page)
  await expect(card(page, 'min_amount')).toContainText('100.00')
  await expect(page.locator('.cm-line', { hasText: 'DECLARE' }).locator('.fx-badge')).toHaveText('100.00')
  await expect(card(page, 'order_lines').locator('thead')).toContainText('line_total')
  expect(sent).toHaveLength(8)
  expect(sent.filter((s) => /^\s*(create|declare|insert)/i.test(s))).toEqual([])

  await page.mouse.move(700, 880)
  await page.locator('.fx-name', { hasText: 'priced' }).first().hover()
  await expect(page.getByTestId('focus-peek').locator('tbody tr')).toHaveCount(6)
})

test('an edit dates only the steps that depend on it, and running again sends only those', async ({ page }) => {
  await openExample(page)
  await runAll(page)
  const sent = statements(page)
  await page.locator('.cm-line', { hasText: 'WHERE place <= 3' }).click()
  await page.keyboard.press('End')
  await page.keyboard.press('Backspace')
  await page.keyboard.type('1')
  await expect(card(page, 'result')).toContainText('out of date')
  await expect(card(page, 'ranked')).not.toContainText('out of date')
  await page.keyboard.press('ControlOrMeta+Shift+Enter')
  await expect(card(page, 'result')).not.toContainText('out of date')
  await idle(page)
  expect(sent).toHaveLength(1)
  // Undoing the edit finds the earlier rows again, with no statement.
  await page.keyboard.press('Backspace')
  await page.keyboard.type('3')
  await expect(card(page, 'result')).toContainText('10+ rows')
  expect(sent).toHaveLength(1)
})

test('one step shows its inputs, and a filter runs on the warehouse', async ({ page }) => {
  await openExample(page)
  await page.getByLabel('Count rows').check()
  await runAll(page)
  await expect(card(page, 'big_orders')).toContainText('817 rows')
  await page.getByRole('button', { name: 'Open priced' }).click()
  const panel = page.getByRole('region', { name: 'Step priced' })
  await expect(panel.getByRole('group', { name: 'Rows of order_lines' })).toBeVisible()
  await expect(panel.getByRole('group', { name: 'Rows of current_products' })).toBeVisible()
  await expect(panel.locator('.ag-row')).toHaveCount(10)
  const sent = statements(page)
  await panel.getByLabel('WHERE').fill("sku = 'sku_10' AND qty > 1300")
  await panel.getByLabel('WHERE').press('Enter')
  await expect.poll(() => sent.length).toBeGreaterThan(0)
  await idle(page)
  expect(sent[0]).toContain("WHERE sku = 'sku_10' AND qty > 1300")
  await expect(panel.locator('.ag-row').first()).toContainText('sku_10')
})

test('following a value filters every step that has its column', async ({ page }) => {
  await openExample(page)
  await runAll(page)
  await card(page, 'big_orders').locator('tbody td').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: /^Follow order_id = 100001/ }).click()
  await expect(page.getByText('Following order_id = 100001')).toBeVisible()
  await idle(page)
  await expect(card(page, 'big_orders').locator('tbody tr')).toHaveCount(1)
  await expect(card(page, 'priced').locator('tbody tr')).toHaveCount(1)
  await expect(card(page, 'ranked').locator('tbody tr')).toHaveCount(10) // no order_id there
  const sent = statements(page)
  await page.getByRole('button', { name: 'Stop following' }).click()
  await expect(card(page, 'big_orders').locator('tbody tr')).toHaveCount(10)
  expect(sent).toEqual([])
})

test('a step that fails says why, and what reads it is not sent', async ({ page }) => {
  await start(page)
  await page.getByRole('tab', { name: 'Focus' }).click()
  await page.locator('.focus-view .cm-content').click()
  await page.keyboard.insertText('WITH a AS (SELECT nope FROM demo.sales.orders), b AS (SELECT 1 AS x), c AS (SELECT 2 AS y), d AS (SELECT * FROM a) SELECT * FROM d')
  await expect(card(page, 'd')).toBeVisible()
  await page.getByRole('button', { name: 'Run all' }).click()
  await expect(card(page, 'b')).toContainText('1 row')
  await idle(page)
  await expect(card(page, 'a')).toContainText('UNRESOLVED_COLUMN')
  await expect(card(page, 'd')).toContainText('Fails because a fails.')
  await expect(card(page, 'b')).toContainText('1 row')
})

test('a canvas window opens in Focus and takes the edit back', async ({ page }) => {
  await start(page)
  await page.getByRole('tab', { name: 'Canvas' }).click()
  await page.getByRole('button', { name: '+ Query window' }).click()
  const window = page.locator('.react-flow__node-query')
  await window.locator('.cm-content').click()
  await page.keyboard.insertText('WITH a AS (SELECT 1 AS x) SELECT * FROM a')
  await window.getByRole('button', { name: 'Open in Focus' }).click()
  await expect(card(page, 'a')).toBeVisible()
  await page.locator('.focus-view .cm-content').click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type(' WHERE x = 1')
  await page.getByRole('button', { name: 'Update query_1' }).click()
  await page.getByRole('tab', { name: 'Canvas' }).click()
  await expect(window.locator('.cm-content')).toContainText('WHERE x = 1')
})

test('scripts survive a reload, and a deleted one can be brought back', async ({ page }) => {
  await openExample(page)
  await page.getByRole('button', { name: 'Rename' }).click()
  await page.getByLabel('Script name').fill('Categories')
  await page.getByLabel('Script name').press('Enter')
  await page.reload()
  await page.getByRole('tab', { name: 'Focus' }).click()
  await expect(page.getByLabel('Script', { exact: true }).locator('option:checked')).toHaveText('Categories')
  await expect(card(page, 'ranked')).toBeVisible()
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(card(page, 'ranked')).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo delete of Categories' }).click()
  await expect(card(page, 'ranked')).toBeVisible()
})
