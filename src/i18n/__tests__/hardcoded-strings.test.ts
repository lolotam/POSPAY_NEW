/** @jest-environment node */
import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'

/**
 * Ratchet: user-facing text in `src/app` and `src/components` goes through the
 * message catalogs.
 *
 * The scan finds, in `.tsx` files that are not tests: JSX text, the
 * `placeholder`, `aria-label`, `title`, `alt` and `label` attributes written
 * as a plain string, and `toast.*('plain text')` calls. `hardcoded-strings-baseline.json`
 * holds the number found per file at the time the sweep ended; a file may
 * never go above its number, and a file that is not in the list may have none.
 * Fix a string and the number drops: lower it in the baseline (the test says
 * when the baseline is higher than the file, so the list only shrinks).
 *
 * `LEFT_ALONE` names the trees that are out of scope for now, with the reason.
 */
const ROOT = path.resolve(__dirname, '../../..')
const BASELINE_FILE = path.join(__dirname, '../__fixtures__/hardcoded-strings-baseline.json')

const LEFT_ALONE: Array<[RegExp, string]> = [
  [/^src\/app\/\(dashboard\)\//, 'legacy route tree, unreachable (F15d); pages that `c/[slug]` re-exports are scanned'],
  [/^src\/app\/sys-control\//, 'platform super-admin area: no useTranslations yet, ticket SYS-CONTROL-I18N'],
  [/^src\/components\/landing\/mockups\//, 'decorative product mock-ups of the landing page'],
]
const LIVE_DASHBOARD = [
  /^src\/app\/\(dashboard\)\/appointments\/\[id\]\//,
  /^src\/app\/\(dashboard\)\/purchase-orders\//,
  /^src\/app\/\(dashboard\)\/purchases\/\[id\]\//,
  /^src\/app\/\(dashboard\)\/sales-orders\//,
  /^src\/app\/\(dashboard\)\/sales\/\[id\]\//,
]

const ATTRIBUTES = new Set(['placeholder', 'aria-label', 'title', 'alt', 'label'])
const TOAST_METHODS = new Set(['success', 'error', 'info', 'warning', 'message', 'warn'])
const hasWords = (text: string) => /[A-Za-z\u0600-\u06FF]{2,}/.test(text)

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue
      sourceFiles(full, out)
    } else if (entry.name.endsWith('.tsx') && !/\.(test|spec)\./.test(entry.name)) {
      out.push(full)
    }
  }
  return out
}

function countHardCoded(file: string): number {
  const text = fs.readFileSync(file, 'utf8')
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  let found = 0
  const visit = (node: ts.Node): void => {
    if (ts.isJsxText(node)) {
      if (hasWords(node.getText())) found++
    } else if (ts.isJsxAttribute(node)) {
      const init = node.initializer
      if (ATTRIBUTES.has(node.name.getText()) && init && ts.isStringLiteral(init) && hasWords(init.text)) found++
    } else if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.expression.getText() === 'toast' &&
      TOAST_METHODS.has(node.expression.name.text)
    ) {
      const first = node.arguments[0]
      if (first && (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first)) && hasWords(first.text)) found++
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

function scan(): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const dir of ['src/app', 'src/components']) {
    for (const full of sourceFiles(path.join(ROOT, dir))) {
      const rel = path.relative(ROOT, full).split(path.sep).join('/')
      if (LEFT_ALONE.some(([pattern]) => pattern.test(rel)) && !LIVE_DASHBOARD.some((pattern) => pattern.test(rel))) continue
      const count = countHardCoded(full)
      if (count > 0) counts[rel] = count
    }
  }
  return counts
}

// `UPDATE_HARDCODED_BASELINE=1 npx jest src/i18n/__tests__/hardcoded-strings` rewrites the baseline from the files as they are.
if (process.env.UPDATE_HARDCODED_BASELINE === '1') {
  const sorted = Object.fromEntries(Object.entries(scan()).sort(([a], [b]) => a.localeCompare(b)))
  fs.writeFileSync(BASELINE_FILE, JSON.stringify(sorted, null, 2) + '\n')
}

describe('hard-coded user-facing text', () => {
  const baseline: Record<string, number> = JSON.parse(fs.readFileSync(BASELINE_FILE, 'utf8'))
  const counts = scan()

  it('no file has more hard-coded strings than its baseline (a new file has none)', () => {
    const over = Object.entries(counts)
      .filter(([file, count]) => count > (baseline[file] ?? 0))
      .map(([file, count]) => `${file}: ${count} found, ${baseline[file] ?? 0} allowed`)
    expect(over).toEqual([])
  })

  it('the baseline only lists files that still have the strings it counts', () => {
    const stale = Object.entries(baseline)
      .filter(([file, allowed]) => (counts[file] ?? 0) < allowed)
      .map(([file, allowed]) => `${file}: baseline ${allowed}, found ${counts[file] ?? 0} (lower or remove it)`)
    expect(stale).toEqual([])
  })
})
