// The canvas switcher: the name in the toolbar opens a menu to switch, create, rename and delete saved canvases.
import { expect, test, type Page } from '@playwright/test'
import { start } from './helpers'

const doc = (name: string, label: string) => ({
  version: 2,
  name,
  profile: null,
  windows: [{ id: 'a', type: 'shape', shape: 'rect', label, position: { x: 200, y: 200 }, size: { w: 200, h: 80 } }],
  edges: [],
})

/** Starts from an empty data folder's worth of canvases: deletes whatever earlier scenarios left, then saves the given ones in order. */
async function seed(page: Page, ...canvases: Array<[string, string]>) {
  const listed = await (await page.request.get('/api/canvases')).json()
  for (const name of listed) await page.request.delete(`/api/canvases/${name}`)
  for (const [name, label] of canvases) {
    await page.request.post('/api/canvases', { data: doc(name, label) })
    await page.waitForTimeout(20) // distinct modified times, newest last
  }
}

const switcher = (page: Page) => page.getByTestId('canvas-switcher')
const menu = (page: Page) => page.getByRole('menu', { name: 'Saved canvases' })

async function openMenu(page: Page) {
  await switcher(page).click()
  await expect(menu(page)).toBeVisible()
}

async function toCanvas(page: Page) {
  await start(page)
  await page.getByRole('tab', { name: 'Canvas' }).click()
}

test('picking a saved canvas opens it at once, with no Open button', async ({ page }) => {
  await seed(page, ['sw-alpha', 'Alpha content'], ['sw-beta', 'Beta content'])
  await toCanvas(page)
  await expect(page.getByRole('button', { name: 'Open', exact: true })).toHaveCount(0)
  await openMenu(page)
  // Most recent first, with the last-modified time, and nothing is marked while no canvas is open.
  const rows = menu(page).getByRole('menuitemradio')
  await expect(rows).toHaveCount(2)
  await expect(rows.first()).toContainText('sw-beta')
  await expect(rows.first()).toContainText('just now')
  await menu(page).getByRole('menuitemradio', { name: /sw-alpha/ }).click()
  await expect(menu(page)).toHaveCount(0)
  await expect(switcher(page)).toContainText('sw-alpha')
  await expect(page.getByText('Alpha content')).toBeVisible()
  await openMenu(page)
  await expect(menu(page).getByRole('menuitemradio', { name: /sw-alpha/ })).toHaveAttribute('aria-checked', 'true')
  await menu(page).getByRole('menuitemradio', { name: /sw-beta/ }).click()
  await expect(switcher(page)).toContainText('sw-beta')
  await expect(page.getByText('Beta content')).toBeVisible()
  await expect(page.getByText('Alpha content')).toHaveCount(0)
})

test('the menu works from the keyboard and Escape returns to the name', async ({ page }) => {
  await seed(page, ['kb-one', 'One content'], ['kb-two', 'Two content'])
  await toCanvas(page)
  await switcher(page).focus()
  await page.keyboard.press('ArrowDown')
  await expect(menu(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu(page)).toHaveCount(0)
  await expect(switcher(page)).toBeFocused()
  await page.keyboard.press('ArrowDown')
  // Focus starts on New canvas (nothing is open); the next row is the newest canvas.
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expect(menu(page).getByRole('menuitemradio', { name: /kb-one/ })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(switcher(page)).toContainText('kb-one')
  await expect(page.getByText('One content')).toBeVisible()
})

test('New canvas starts a blank canvas and lists it', async ({ page }) => {
  await seed(page, ['nw-existing', 'Existing content'])
  await toCanvas(page)
  await openMenu(page)
  await menu(page).getByRole('menuitem', { name: /New canvas/ }).click()
  await expect(switcher(page)).toContainText('diagram-1')
  await expect(page.getByText('Existing content')).toHaveCount(0)
  await openMenu(page)
  await expect(menu(page).getByRole('menuitemradio', { name: /diagram-1/ })).toHaveAttribute('aria-checked', 'true')
})

test('renaming a row shows the stored name, refuses a taken name, and Escape cancels', async ({ page }) => {
  await seed(page, ['rn-first', 'First content'], ['rn-second', 'Second content'])
  await toCanvas(page)
  await openMenu(page)
  await menu(page).getByRole('menuitemradio', { name: /rn-first/ }).click()
  await openMenu(page)
  await menu(page).getByRole('menuitem', { name: 'Rename rn-second' }).click()
  const field = menu(page).getByRole('textbox', { name: 'New name for rn-second' })
  await field.fill('Rn first')
  await expect(menu(page).getByRole('alert')).toContainText('"rn-first" already exists') // refused as typed (case ignored)
  await field.press('Enter')
  await expect(field).toBeVisible()
  await field.fill('Second draft v2')
  await expect(menu(page).getByRole('status')).toContainText('Will be saved as Second-draft-v2')
  await field.press('Escape')
  await expect(field).toHaveCount(0)
  await expect(menu(page)).toBeVisible() // Escape closed only the editor
  expect(await (await page.request.get('/api/canvases')).json()).toEqual(['rn-first', 'rn-second'])
  // Rename the open canvas from the menu: the name in the bar follows and saving keeps working.
  await menu(page).getByRole('menuitem', { name: 'Rename rn-first' }).click()
  const open = menu(page).getByRole('textbox', { name: 'New name for rn-first' })
  await open.fill('Renamed first')
  await open.press('Enter')
  await expect(switcher(page)).toContainText('Renamed-first')
  expect(await (await page.request.get('/api/canvases')).json()).toEqual(['Renamed-first', 'rn-second'])
  expect((await (await page.request.get('/api/canvases/Renamed-first')).json()).name).toBe('Renamed-first')
  await page.getByRole('button', { name: '+ Note' }).click()
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await expect.poll(async () => (await (await page.request.get('/api/canvases/Renamed-first')).json()).windows.length).toBe(2)
  expect(await (await page.request.get('/api/canvases')).json()).toEqual(['Renamed-first', 'rn-second'])
})

test('double-clicking the open canvas name renames it in place', async ({ page }) => {
  await seed(page, ['dc-one', 'One content'], ['dc-two', 'Two content'])
  await toCanvas(page)
  await openMenu(page)
  await menu(page).getByRole('menuitemradio', { name: /dc-one/ }).click()
  await switcher(page).dblclick()
  const field = page.getByRole('textbox', { name: 'Canvas name' })
  await expect(field).toBeFocused()
  await field.fill('dc-two')
  await field.press('Enter')
  await expect(page.getByRole('alert').filter({ hasText: 'already exists' })).toBeVisible()
  await field.press('Escape')
  await expect(switcher(page)).toContainText('dc-one')
  await switcher(page).dblclick()
  await page.getByRole('textbox', { name: 'Canvas name' }).fill('dc-uno')
  await page.keyboard.press('Enter')
  await expect(switcher(page)).toContainText('dc-uno')
  expect(await (await page.request.get('/api/canvases')).json()).toEqual(['dc-two', 'dc-uno'])
})

test('deleting another canvas can be undone from the status area', async ({ page }) => {
  await seed(page, ['del-keep', 'Keep content'], ['del-gone', 'Gone content'])
  await toCanvas(page)
  await openMenu(page)
  await menu(page).getByRole('menuitem', { name: 'Delete del-gone' }).click()
  const status = page.getByRole('status').filter({ hasText: 'Deleted "del-gone"' })
  await expect(status).toBeVisible()
  expect(await (await page.request.get('/api/canvases')).json()).toEqual(['del-keep'])
  await status.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Restored "del-gone"' })).toBeVisible()
  expect(await (await page.request.get('/api/canvases')).json()).toEqual(['del-gone', 'del-keep'])
})

test('deleting the open canvas lands on the most recent other one, and Undo brings it back', async ({ page }) => {
  await seed(page, ['op-old', 'Old content'], ['op-mid', 'Mid content'], ['op-open', 'Open content'])
  await toCanvas(page)
  await openMenu(page)
  await menu(page).getByRole('menuitemradio', { name: /op-open/ }).click()
  await expect(page.getByText('Open content')).toBeVisible()
  await openMenu(page)
  await menu(page).getByRole('menuitem', { name: 'Delete op-open' }).click()
  await expect(switcher(page)).toContainText('op-mid')
  await expect(page.getByText('Mid content')).toBeVisible()
  await page.getByRole('status').filter({ hasText: 'Deleted "op-open"' }).getByRole('button', { name: 'Undo' }).click()
  await expect(switcher(page)).toContainText('op-open')
  await expect(page.getByText('Open content')).toBeVisible()
})

test('deleting the only canvas leaves a blank unnamed canvas', async ({ page }) => {
  await seed(page, ['solo', 'Solo content'])
  await toCanvas(page)
  await openMenu(page)
  await menu(page).getByRole('menuitemradio', { name: /solo/ }).click()
  await openMenu(page)
  await menu(page).getByRole('menuitem', { name: 'Delete solo' }).click()
  await expect(switcher(page)).toContainText('Unnamed canvas')
  await expect(page.getByText('Solo content')).toHaveCount(0)
  expect(await (await page.request.get('/api/canvases')).json()).toEqual([])
  await openMenu(page)
  await expect(menu(page)).toContainText('No saved canvases yet')
})

test('switching away from an unnamed canvas with content asks first', async ({ page }) => {
  await seed(page, ['ask-saved', 'Saved content'])
  await toCanvas(page)
  await page.getByRole('button', { name: '+ Note' }).click()
  await openMenu(page)
  await menu(page).getByRole('menuitemradio', { name: /ask-saved/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Discard unnamed canvas' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(switcher(page)).toContainText('Unnamed canvas')
  await openMenu(page)
  await menu(page).getByRole('menuitemradio', { name: /ask-saved/ }).click()
  await page.getByRole('dialog', { name: 'Discard unnamed canvas' }).getByRole('button', { name: 'Discard' }).click()
  await expect(switcher(page)).toContainText('ask-saved')
})

test('a long list gets a filter box', async ({ page }) => {
  await seed(page, ...Array.from({ length: 8 }, (_, i): [string, string] => [`many-${i}`, `Content ${i}`]))
  await toCanvas(page)
  await openMenu(page)
  const filter = menu(page).getByRole('searchbox', { name: 'Filter canvases' })
  await expect(filter).toBeFocused()
  await filter.fill('many-3')
  await expect(menu(page).getByRole('menuitemradio')).toHaveCount(1)
  await filter.press('Enter')
  await expect(switcher(page)).toContainText('many-3')
})
