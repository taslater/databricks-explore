// Selection and focus on the real page, in both themes: the highlight is the app's own, selected text reads on it, a focus ring shows.
// Each rule also has a known-bad control: a deliberately bad token must be flagged, or the rule has stopped measuring.
import { expect, test } from '@playwright/test'
import { canvasWithResults, focusIssues, selectionAndFocus, selectionSurfaces, takeMeasured } from '../audit/selection'

for (const scheme of ['light', 'dark'] as const) {
  test(`selection and focus are visible in ${scheme} mode`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    const { selection, focus } = await selectionAndFocus(page)
    const measured = takeMeasured()
    if (process.env.SEL_DUMP) console.log(scheme, JSON.stringify(measured), '\nISSUES', JSON.stringify([...selection, ...focus], null, 1))
    // Every kind of highlight was reached, so a silent miss cannot pass for a clean result.
    const kinds = new Set(measured.map((m) => m.kind))
    for (const k of ['page', 'editor selection (focused)', 'editor selection (no focus)', 'editor selection match', 'editor search match', 'editor matching bracket', 'grid cell selection']) expect(kinds, k).toContain(k)
    // Text that cannot be read or no highlight at all is a failure; a highlight a little under its aim (low) is reported by the audit, not gated here.
    expect([...selection, ...focus].filter((i) => i.severity === 'high' || i.severity === 'medium')).toEqual([])
  })
}

test('control: a deliberately bad selection token and a bad focus ring are flagged', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await canvasWithResults(page)
  // The old failure: a highlight that is barely lighter than the dark surface (1.07:1 for CodeMirror's own grey), and a focus ring the colour of the surface.
  await page.addStyleTag({ content: '[data-theme] { --sel-bg: #2a3340 !important; --sel-bg-code: #2a3340 !important; --sel-bg-code-inactive: #2a3340 !important; --accent: #232c38 !important }' })
  const issues = await selectionSurfaces(page)
  const bad = issues.filter((i) => i.severity !== 'low').map((i) => i.kind)
  for (const kind of ['page', 'editor selection (focused)', 'grid cell selection']) expect(bad, kind).toContain(kind)
  expect((await focusIssues(page)).length).toBeGreaterThan(0)
  // An author who forgot ::selection altogether: the browser's highlight is flagged as high severity.
  await page.addStyleTag({ content: '::selection { background: transparent !important }' })
  const none = await selectionSurfaces(page, { cm: false, grid: false })
  expect(none.some((i) => i.severity === 'high' && i.detail.includes('browser picks'))).toBe(true)
})
