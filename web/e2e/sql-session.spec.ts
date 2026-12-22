// The windows of a canvas share a SQL session once one of them sets something: a variable declared in one is there in the next.
import { expect, test, type Page } from '@playwright/test'
import { start } from './helpers'

const windows = (page: Page) => page.locator('.react-flow__node-query')
const reset = (page: Page) => page.getByRole('button', { name: 'Reset session' })

async function addWindow(page: Page, n: number, sql: string) {
  await page.getByRole('button', { name: '+ Query window' }).click()
  await expect(windows(page)).toHaveCount(n)
  const w = windows(page).nth(n - 1)
  await w.locator('.cm-content').fill(sql)
  return w
}

test('a script with a variable runs, the next window sees it, and Reset session drops it', async ({ page }) => {
  await start(page)
  await page.getByRole('tab', { name: 'Canvas' }).click()

  const first = await addWindow(page, 1, 'SELECT 1')
  await first.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(first).toContainText('SUCCEEDED')
  await expect(reset(page)).toHaveCount(0) // a query alone needs no session

  await first.locator('.cm-content').fill('DECLARE OR REPLACE VARIABLE v INT DEFAULT 5;\nSET VAR v = 7;\nSELECT v;')
  await first.getByRole('button', { name: 'Run all' }).click()
  await expect(first).toContainText('3 of 3 statements succeeded')
  await expect(first.locator('.ag-row')).toContainText('7')
  await expect(reset(page)).toBeVisible()

  const second = await addWindow(page, 2, 'SET VAR v = 8')
  await second.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(second).toContainText('SUCCEEDED')

  await reset(page).click()
  await expect(reset(page)).toHaveCount(0)
  await second.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(second).toContainText('UNRESOLVED_VARIABLE')
})

test('a session that has ended is reported, and the next run starts over', async ({ page }) => {
  await start(page)
  await page.getByRole('tab', { name: 'Canvas' }).click()
  const w = await addWindow(page, 1, 'DECLARE v INT DEFAULT 1')
  const run = w.getByRole('button', { name: 'Run', exact: true })
  const opened = page.waitForResponse('**/api/sql-session')
  await run.click()
  const { session_id } = await (await opened).json()
  await expect(w).toContainText('SUCCEEDED')
  await page.request.delete(`/api/sql-session/${session_id}`)
  await run.click()
  await expect(w).toContainText('SQL session has ended')
  await run.click()
  await expect(w).toContainText('SUCCEEDED')
})

test('a BEGIN ... END block is sent as one statement, and an open transaction is refused', async ({ page }) => {
  await start(page)
  await page.getByRole('tab', { name: 'Canvas' }).click()
  const w = await addWindow(page, 1, 'BEGIN\n  DECLARE x INT DEFAULT 5;\n  SELECT x;\nEND;')
  const sent = page.waitForRequest('**/api/query/async')
  await w.getByRole('button', { name: 'Run all' }).click()
  expect((await sent).postDataJSON().sql).toBe('BEGIN\n  DECLARE x INT DEFAULT 5;\n  SELECT x;\nEND')
  await expect(w).toContainText('SUCCEEDED')
  await w.locator('.cm-content').fill('BEGIN TRANSACTION; SELECT 1; COMMIT')
  await w.getByRole('button', { name: 'Run all' }).click()
  await expect(w).toContainText('BEGIN ATOMIC')
})
