import axe, { type NodeResult, type Result, type RuleObject } from 'axe-core'

/** The WCAG 2.0, 2.1 and 2.2 A and AA rules. Best-practice rules are left out, as a mounted component has no page around it. */
export const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

/**
 * `target-size` measures the rendered size of each control. Without `app.css` (which sets `--c-page` on `:root`) a
 * mounted component has the browser's default sizes, which say nothing about Folio's, so the rule waits for the real
 * CSS, as `color-contrast` does for real colours.
 */
function appCssLoaded(): boolean {
  return getComputedStyle(document.documentElement).getPropertyValue('--c-page') !== ''
}

/** An element's place as axe gives it: a selector, with one more for each iframe or shadow root it sits in. */
function selector(node: NodeResult): string {
  return node.target.map((part) => (Array.isArray(part) ? part.join(' >>> ') : part)).join(' >>> ')
}

function describeViolation(violation: Result): string {
  const elements = violation.nodes.map(
    (node) => `  ${selector(node)}: ${(node.failureSummary ?? '').replaceAll('\n', '\n    ')}`,
  )
  return [`${violation.id} (${violation.impact ?? 'unknown'}): ${violation.help}`, ...elements].join('\n')
}

/**
 * Fails the test with one line per violation: the rule, its impact, its help text and each element's selector and
 * failure summary. `skip` turns rules off for this check, each with the reason, which the failure message repeats.
 */
export async function expectNoAxeViolations(
  context: Element = document.body,
  { skip = {} }: { skip?: Record<string, string> } = {},
): Promise<void> {
  const off = appCssLoaded() ? Object.keys(skip) : [...Object.keys(skip), 'target-size']
  const rules: RuleObject = Object.fromEntries(off.map((id) => [id, { enabled: false }]))
  const { violations } = await axe.run(context, { runOnly: { type: 'tag', values: AXE_TAGS }, rules })
  if (violations.length === 0) return
  const skipped = Object.entries(skip).map(([id, reason]) => `Skipped: ${id} (${reason})`)
  if (!appCssLoaded()) skipped.push('Skipped: target-size (the app’s CSS isn’t loaded)')
  throw new Error(
    [`${violations.length} accessibility violation(s):`, ...violations.map(describeViolation), ...skipped].join('\n'),
  )
}
