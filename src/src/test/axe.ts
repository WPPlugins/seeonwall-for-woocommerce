import axe from 'axe-core'

/**
 * Axe helper for the settings-screen tests.
 *
 * Only usable from a file that opts into the DOM with `// @vitest-environment jsdom` on its
 * first line — `vitest.config.ts` keeps `environment: 'node'` globally, and axe needs a real
 * document to walk.
 *
 * Scoped to WCAG 2.2 A + AA, the conformance target the EAA work commits to (ADR 093). Axe's
 * default rule set also carries best-practice rules that are not success criteria; failing a
 * build on those would make the check an opinion.
 *
 * What this does NOT cover: colour contrast (1.4.3 / 1.4.11). Axe evaluates it by rasterising
 * to a canvas, which jsdom does not implement, so the rule reports "incomplete" rather than
 * failing. This screen also paints almost nothing of its own — wp-admin supplies the colours —
 * so contrast is WordPress' to answer for here.
 */
const WCAG22_AA_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

/**
 * Runs axe over `container` and throws with a readable summary if any WCAG 2.2 AA rule is
 * violated. Returns nothing — a passing call is the assertion.
 */
export async function assertNoAxeViolations(container: Element): Promise<void> {
  const results = await axe.run(container, {
    runOnly: { type: 'tag', values: WCAG22_AA_TAGS },
  })

  if (results.violations.length === 0) return

  // Axe's own output is deeply nested and unreadable in a test failure. Flatten it to one line
  // per offending node, so the failure names the element to go fix.
  const summary = results.violations
    .map((v) => {
      const nodes = v.nodes.map((n) => `      ${n.html}`).join('\n')
      return `  [${v.id}] ${v.help}\n    ${v.helpUrl}\n${nodes}`
    })
    .join('\n\n')

  throw new Error(`axe found ${results.violations.length} WCAG 2.2 AA violation(s):\n\n${summary}\n`)
}
