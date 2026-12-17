import { expect, test } from '@playwright/test'
import { LAKE, picker, start } from './helpers'

const SAMPLE = 'SELECT … LIMIT 10 in new query window'

/** Drills the picker to demo_lake.gold. */
async function toGold(page: import('@playwright/test').Page) {
  const list = picker(page)
  await list.getByRole('button', { name: 'catalogs', exact: true }).click()
  await list.getByText(LAKE, { exact: true }).first().click()
  await list.getByText('gold', { exact: true }).first().click()
  return list
}

test('the sample window is named after the table, and a refresh brings in new columns and a new age', async ({ page }) => {
  // A workspace whose table list is 3 hours old until it is refreshed, and whose table gains a column. Like the real
  // server, the stub forgets its cached column read when the list is refreshed, so the new column shows up from then on.
  let serverDropped = false
  await page.route('**/api/objects?*', async (route) => {
    const res = await route.fetch()
    const body = await res.json()
    const refreshed = new URL(route.request().url()).searchParams.get('refresh') === '1'
    if (refreshed) serverDropped = true
    body.fetched_at = refreshed ? new Date().toISOString() : new Date(Date.now() - 3 * 3600_000).toISOString()
    await route.fulfill({ response: res, json: body })
  })
  await page.route('**/api/object?*', async (route) => {
    const res = await route.fetch()
    const body = await res.json()
    if (serverDropped) body.data.columns.push({ name: 'added_after_refresh' })
    await route.fulfill({ response: res, json: body })
  })

  await start(page)
  const list = await toGold(page)
  const age = list.getByTestId('catalog-age')
  await expect(age).toHaveText('Read 3 hours ago')
  await expect(age).toHaveAttribute('title', /was read from the workspace on/)

  const row = list.getByText('dim_store', { exact: true }).first()
  await row.click({ button: 'right' })
  await page.getByRole('menuitem', { name: SAMPLE }).click()
  const titles = page.locator('.react-flow__node-query .qw-title input')
  await expect(titles).toHaveValue(`${LAKE}.gold.dim_store sample`)
  await expect(page.locator('.react-flow__node-query .cm-content')).not.toContainText('added_after_refresh')

  // A second sample of the same table gets the app's usual suffix, so {{title}} stays unambiguous.
  await page.getByRole('tab', { name: 'Graph' }).click()
  await row.click({ button: 'right' })
  await page.getByRole('menuitem', { name: SAMPLE }).click()
  await expect(titles.nth(1)).toHaveValue(`${LAKE}.gold.dim_store sample_2`)

  // Refresh: the age updates, and the columns are read again.
  await page.getByRole('tab', { name: 'Graph' }).click()
  await list.getByRole('button', { name: 'Refresh list' }).click()
  await expect(age).toHaveText('Read just now')
  // The page forgets everything on a reload; the refresh must still hold.
  await page.reload()
  await start(page)
  await toGold(page)
  await row.click({ button: 'right' })
  await page.getByRole('menuitem', { name: SAMPLE }).click()
  await expect(titles.last()).toHaveValue(new RegExp(`^${LAKE}\\.gold\\.dim_store sample`))
  await expect(page.locator('.react-flow__node-query .cm-content').last()).toContainText('added_after_refresh')
})
