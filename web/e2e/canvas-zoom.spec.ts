// Canvas zoom: limits, and zoom while a window is maximized.
import { expect, test, type Page } from '@playwright/test'
import { start } from './helpers'

/** The scale and offset React Flow applies to the canvas right now. */
async function viewport(page: Page) {
  return page.locator('.react-flow__viewport').evaluate((el) => {
    const m = new DOMMatrixReadOnly(getComputedStyle(el).transform)
    return { x: m.e, y: m.f, zoom: m.a }
  })
}

async function openCanvas(page: Page) {
  await start(page)
  await page.getByRole('tab', { name: 'Canvas' }).click()
  await page.getByRole('button', { name: '+ Query window' }).click()
  await expect(page.locator('.react-flow__node-query')).toHaveCount(1)
}

test('zoom stops at 20% and 200% for the buttons, the wheel and fit', async ({ page }) => {
  await openCanvas(page)
  const out = page.getByRole('button', { name: 'Zoom Out' })
  const inn = page.getByRole('button', { name: 'Zoom In' })
  for (let i = 0; i < 12; i++) await out.click({ force: true })
  await expect.poll(async () => (await viewport(page)).zoom).toBeCloseTo(0.2, 2)
  await expect(out).toBeDisabled()
  const stage = page.locator('.canvas-stage')
  const box = (await stage.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  for (let i = 0; i < 10; i++) await page.mouse.wheel(0, 400)
  await page.waitForTimeout(300)
  expect((await viewport(page)).zoom).toBeGreaterThanOrEqual(0.199)
  for (let i = 0; i < 20; i++) await inn.click({ force: true })
  await expect.poll(async () => (await viewport(page)).zoom).toBeCloseTo(2, 2)
  await expect(inn).toBeDisabled()
  await page.keyboard.down('Control')
  for (let i = 0; i < 10; i++) await page.mouse.wheel(0, -400)
  await page.keyboard.up('Control')
  await page.waitForTimeout(300)
  expect((await viewport(page)).zoom).toBeLessThanOrEqual(2.001)
})

test('maximizing at a small zoom shows the content at 100%, zoom works there, and restore brings the old view back', async ({ page }) => {
  await openCanvas(page)
  const out = page.getByRole('button', { name: 'Zoom Out' })
  for (let i = 0; i < 4; i++) await out.click()
  await expect.poll(async () => (await viewport(page)).zoom).toBeLessThan(0.5)
  const before = await viewport(page)
  const win = page.locator('.react-flow__node-query')
  const smallBox = (await win.boundingBox())!

  await win.getByRole('button', { name: 'Maximize window' }).click()
  await expect(win.getByRole('button', { name: 'Restore window size' })).toBeVisible()
  await expect.poll(async () => (await viewport(page)).zoom).toBeCloseTo(1, 3)
  await expect(page.getByRole('button', { name: 'Reset zoom to 100%' })).toHaveText('100%')
  // It fills the canvas, and the bar sits clear of it.
  const stage = (await page.locator('.canvas-stage').boundingBox())!
  const big = (await win.boundingBox())!
  expect(big.width).toBeGreaterThan(stage.width - 120)
  expect(big.height).toBeGreaterThan(stage.height - 100)
  expect(big.width).toBeGreaterThan(smallBox.width * 2)
  const bar = (await page.locator('.max-zoom-bar').boundingBox())!
  expect(bar.y).toBeGreaterThanOrEqual(big.y + big.height - 1)

  // Buttons, the percentage and the keys.
  await page.getByRole('button', { name: 'Zoom in' }).click()
  await expect(page.getByRole('button', { name: 'Reset zoom to 100%' })).toHaveText('125%')
  await expect.poll(async () => (await viewport(page)).zoom).toBeCloseTo(1.25, 3)
  expect(Math.round((await win.boundingBox())!.width)).toBe(Math.round(big.width))
  await page.getByRole('button', { name: 'Zoom out' }).click()
  await page.getByRole('button', { name: 'Zoom out' }).click()
  await expect(page.getByRole('button', { name: 'Reset zoom to 100%' })).toHaveText('80%')
  await page.getByRole('button', { name: 'Reset zoom to 100%' }).click()
  await expect.poll(async () => (await viewport(page)).zoom).toBeCloseTo(1, 3)
  await page.keyboard.press('Control+=')
  await expect.poll(async () => (await viewport(page)).zoom).toBeCloseTo(1.25, 3)
  await page.keyboard.press('Control+-')
  await page.keyboard.press('Control+-')
  await expect.poll(async () => (await viewport(page)).zoom).toBeCloseTo(0.8, 3)
  await page.keyboard.press('Control+0')
  await expect.poll(async () => (await viewport(page)).zoom).toBeCloseTo(1, 3)
  for (let i = 0; i < 12; i++) await page.getByRole('button', { name: 'Zoom in' }).click({ force: true })
  await expect.poll(async () => (await viewport(page)).zoom).toBeCloseTo(2, 3)
  await expect(page.getByRole('button', { name: 'Zoom in' })).toBeDisabled()
  await page.getByRole('button', { name: 'Reset zoom to 100%' }).click()

  await win.getByRole('button', { name: 'Restore window size' }).click()
  await expect(win.getByRole('button', { name: 'Maximize window' })).toBeVisible()
  await expect.poll(async () => (await viewport(page)).zoom).toBeCloseTo(before.zoom, 3)
  const after = await viewport(page)
  expect(after.x).toBeCloseTo(before.x, 1)
  expect(after.y).toBeCloseTo(before.y, 1)
  const restored = (await win.boundingBox())!
  expect(Math.round(restored.width)).toBe(Math.round(smallBox.width))
  expect(Math.round(restored.x)).toBe(Math.round(smallBox.x))
})

test('a canvas saved while a window is maximized keeps the viewport from before in the file a reload opens', async ({ page }) => {
  await openCanvas(page)
  const out = page.getByRole('button', { name: 'Zoom Out' })
  for (let i = 0; i < 3; i++) await out.click()
  const before = await viewport(page)
  const win = page.locator('.react-flow__node-query')
  await win.getByRole('button', { name: 'Maximize window' }).click()
  await expect.poll(async () => (await viewport(page)).zoom).toBeCloseTo(1, 3)
  await page.getByRole('button', { name: 'Zoom in' }).click()

  await page.getByRole('button', { name: 'Save as' }).click()
  await page.getByRole('dialog').getByRole('textbox').fill('e2e-zoom-max')
  await page.keyboard.press('Enter')
  await expect(page.getByLabel('Saved canvases').locator('option', { hasText: 'e2e-zoom-max' })).toHaveCount(1)
  const saved = await (await page.request.get('/api/canvases/e2e-zoom-max')).json()
  expect(saved.viewport.zoom).toBeCloseTo(before.zoom, 3)
  expect(saved.viewport.x).toBeCloseTo(before.x, 1)
  // Opening a canvas fits its content, so what a reload sees is the saved file, checked above.
})
