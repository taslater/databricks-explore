// axe-core over the main views in both themes. It reports (a JSON file and a console summary) and gates only on what has been fixed:
// the rules in GATED must stay at zero violations. Run it alone with `npx playwright test e2e/a11y.spec.ts`.
import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { canvasWithResults } from '../audit/selection'
import { openFact } from './helpers'

const OUT = fileURLToPath(new URL('../audit-out', import.meta.url))
/** Rules that are clean today and must stay clean. Everything else axe finds is listed in the report, not gated. */
const GATED = ['button-name', 'label', 'select-name', 'image-alt', 'link-name', 'aria-valid-attr', 'aria-valid-attr-value', 'aria-allowed-attr', 'aria-required-attr', 'duplicate-id-aria', 'html-has-lang', 'document-title']

type Row = { view: string; rule: string; impact: string | null; help: string; nodes: string[] }

async function scan(page: Page, view: string): Promise<Row[]> {
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze()
  return result.violations.map((v) => ({ view, rule: v.id, impact: v.impact ?? null, help: v.help, nodes: v.nodes.slice(0, 6).map((n) => n.target.join(' ')) }))
}

for (const scheme of ['light', 'dark'] as const) {
  test(`axe over the main views in ${scheme} mode`, async ({ page }, info) => {
    test.setTimeout(120_000)
    await page.emulateMedia({ colorScheme: scheme })
    const rows: Row[] = []
    await canvasWithResults(page)
    rows.push(...(await scan(page, 'Canvas')))
    await page.getByRole('tab', { name: 'Graph' }).click()
    await openFact(page)
    rows.push(...(await scan(page, 'Graph')))
    await page.getByRole('tab', { name: 'Focus' }).click()
    await page.getByRole('button', { name: 'Load an example' }).click()
    await page.getByRole('button', { name: 'Run all' }).click()
    await expect(page.locator('[data-step="result"] tbody tr')).toHaveCount(10, { timeout: 20_000 })
    rows.push(...(await scan(page, 'Focus')))
    await page.getByRole('button', { name: 'Open priced' }).click()
    rows.push(...(await scan(page, 'Focus (one step)')))
    for (const tab of ['Concepts', 'Ask']) {
      await page.getByRole('tab', { name: tab }).click()
      rows.push(...(await scan(page, tab)))
    }
    mkdirSync(OUT, { recursive: true })
    writeFileSync(`${OUT}/axe-${scheme}.json`, JSON.stringify(rows, null, 2))
    await info.attach(`axe-${scheme}.json`, { body: JSON.stringify(rows, null, 2), contentType: 'application/json' })
    const byRule = new Map<string, Row[]>()
    for (const r of rows) byRule.set(r.rule, [...(byRule.get(r.rule) ?? []), r])
    console.log(`axe ${scheme}: ` + ([...byRule].map(([k, v]) => `${k} (${v[0].impact}) x${v.length} in ${v.map((r) => r.view).join(',')}`).join('; ') || 'no violations'))
    if (process.env.AXE_DUMP) console.log(JSON.stringify(rows, null, 1))
    expect(rows.filter((r) => GATED.includes(r.rule)).map((r) => `${r.view}: ${r.rule} ${r.nodes[0]}`)).toEqual([])
  })
}
