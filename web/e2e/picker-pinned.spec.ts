// The picker's header and browse controls stay in view while its list scrolls, and nothing ends up stuck under them.
import { expect, test, type Locator, type Page } from '@playwright/test'
import { LAKE, picker, start } from './helpers'

/** Opens demo_lake.silver in a short window with every column list open, so the panel has plenty to scroll. */
async function longList(page: Page) {
  await page.setViewportSize({ width: 1280, height: 640 })
  await start(page)
  const list = picker(page)
  await list.getByRole('button', { name: 'catalogs', exact: true }).click()
  await list.getByText(LAKE, { exact: true }).first().click()
  await list.getByText('silver', { exact: true }).first().click()
  await expect(list.locator('.pick-chev').first()).toBeVisible()
  for (const chevron of await list.locator('.pick-chev').all()) await chevron.click()
  await expect(list.locator('.pick-col').nth(30)).toBeAttached()
  return { list, panel: page.getByRole('complementary', { name: 'Picker' }) }
}

const scrollToEnd = (panel: Locator) => panel.evaluate((el) => (el.scrollTop = el.scrollHeight))

/** True when the row is wholly below the pinned controls and above the panel's bottom edge. */
const clear = (row: Locator) =>
  row.evaluate((el) => {
    const panel = el.closest('.picker')!
    const r = el.getBoundingClientRect()
    return r.top >= panel.querySelector('.pick-head')!.getBoundingClientRect().bottom - 1 && r.top < panel.getBoundingClientRect().bottom
  })

test('the hide button, filter and breadcrumbs stay in view at the end of a long list', async ({ page }) => {
  const { list, panel } = await longList(page)
  await scrollToEnd(panel)
  expect(await panel.evaluate((el) => el.scrollTop)).toBeGreaterThan(200)
  await expect(page.getByRole('button', { name: 'Hide picker' })).toBeInViewport()
  await expect(list.getByLabel('Filter', { exact: true })).toBeInViewport()
  await expect(list.getByRole('button', { name: 'catalogs', exact: true })).toBeInViewport()
  await expect(page.getByLabel('Profile')).not.toBeInViewport()
  expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
})

test('typing in the filter or leaving the level while scrolled shows the new list from its first row', async ({ page }) => {
  const { list, panel } = await longList(page)
  await scrollToEnd(panel)
  await list.getByLabel('Filter', { exact: true }).pressSequentially('s')
  await expect.poll(() => clear(list.locator('.pick-item').first())).toBe(true)
  await scrollToEnd(panel)
  await list.getByRole('button', { name: 'catalogs', exact: true }).click()
  await expect.poll(() => clear(list.locator('.pick-item').first())).toBe(true)
})

test('arrow keys never leave the highlighted row under the pinned controls', async ({ page }) => {
  const { list, panel } = await longList(page)
  const filter = list.getByLabel('Filter', { exact: true })
  await filter.focus()
  for (let i = 0; i < 9; i++) await page.keyboard.press('ArrowDown')
  await scrollToEnd(panel)
  for (let i = 0; i < 9; i++) {
    await page.keyboard.press('ArrowUp')
    await expect.poll(() => clear(list.locator('.pick-item.hi'))).toBe(true)
  }
})

for (const mode of ['Tree', 'Search']) {
  test(`the filter stays in view in ${mode} mode`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 420 })
    await start(page)
    const list = picker(page)
    await list.getByLabel('Picker mode').selectOption({ label: mode })
    if (mode === 'Tree') {
      await list.getByText(LAKE, { exact: true }).click()
      await list.getByText('silver', { exact: true }).click()
      await expect(list.getByText('customers', { exact: true })).toBeVisible()
    } else {
      await list.getByLabel('Filter', { exact: true }).fill(`${LAKE}.silver.`)
      await expect(list.locator('.pick-item').nth(5)).toBeAttached()
    }
    const panel = page.getByRole('complementary', { name: 'Picker' })
    await scrollToEnd(panel)
    await expect(page.getByRole('button', { name: 'Hide picker' })).toBeInViewport()
    await expect(list.getByLabel('Filter', { exact: true })).toBeInViewport()
  })
}

test('changing mode keeps the keyboard on the mode dropdown', async ({ page }) => {
  await start(page)
  const mode = picker(page).getByLabel('Picker mode')
  await mode.focus()
  for (const label of ['Tree', 'Search', 'Drill-down']) {
    await mode.selectOption({ label })
    await expect(mode).toBeFocused()
  }
})
