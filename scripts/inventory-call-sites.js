/**
 * The call-site inventory of station 2.7 (task T003).
 *
 * The inventory of the plan was taken with the installed TypeScript parser:
 * every executable call and constructor expression under src/ is counted by
 * occurrence, with the file, the line, the expression, the consumer, the
 * semantic type, the channel and the disposition of the station.
 *
 *   node scripts/inventory-call-sites.js docs/pospay/STATION_2_7_CALL_SITES.md
 *
 * The script reads only; it never writes to the database and never touches
 * the working tree apart from the report it is asked to write.
 */

const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')

const ROOT = path.resolve(__dirname, '..')
const SRC = path.join(ROOT, 'src')

/** The expressions of the plan, with their semantic type. */
const EXPRESSIONS = {
  toLocaleString: 'number',
  toLocaleDateString: 'date',
  toLocaleTimeString: 'time',
  'Intl.NumberFormat': 'number',
  'Intl.DateTimeFormat': 'date-time',
  'Intl.RelativeTimeFormat': 'relative',
  'Intl.ListFormat': 'list',
  'Intl.PluralRules': 'plural',
  formatDate: 'date',
  useDateFormat: 'date',
  formatDistanceToNow: 'relative',
}

/** The helpers the plan lists as additional discovery. */
const EXTRA_EXPRESSIONS = {
  formatDateTime: 'date-time',
  formatRelativeTime: 'relative',
  formatTime: 'time',
  fDate: 'date',
  fDateTime: 'date-time',
  fCurrency: 'money',
  displayMoney: 'money',
  formatMoney: 'money',
  formatMoneyPlain: 'money',
  formatImportMoney: 'money',
  moneyText: 'money',
  toFixed: 'number',
  formatDistance: 'relative',
}

/** The channels, by the path of the file. */
const CHANNEL_RULES = [
  [/^components[\\/]print[\\/]|^lib[\\/]print[\\/]/, 'print'],
  [/ReceiptTemplate|receipt/i, 'receipt'],
  [/notifications|delivery-messages|send-notification/, 'sms-email'],
  [/^app[\\/]api[\\/]/, 'machine'],
  [/^app[\\/]c[\\/]|^app[\\/](dashboard)[\\/]|^components[\\/]|^hooks[\\/]/, 'screen'],
  [/^app[\\/]/, 'screen'],
  [/^lib[\\/]/, 'service'],
]

/** The PM3 exclusion of the station. */
const PM3 = ['lib/dealership/import-currencies.ts']

/**
 * The expressions of the PM3 exclusion.
 *
 * PM3 leaves the non-GCC dealership import money untouched, and every caller
 * of it with it: the call sites of these expressions are exclusions too, and
 * not work for the station.
 */
const PM3_EXPRESSIONS = ['formatImportMoney']

function channelOf(file) {
  for (const rule of CHANNEL_RULES) {
    if (rule[0].test(file)) return rule[1]
  }
  return 'other'
}

function walk(dir, out) {
  out = out || []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      walk(full, out)
    } else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      out.push(full)
    }
  }
  return out
}

/** The name of the function or of the component around a node. */
function consumerOf(node) {
  let current = node.parent
  while (current) {
    if (ts.isFunctionDeclaration(current) && current.name) return current.name.text
    if (ts.isMethodDeclaration(current) && current.name) return current.name.getText()
    if (ts.isClassDeclaration(current) && current.name) return current.name.text
    if (ts.isVariableDeclaration(current) && ts.isIdentifier(current.name)) {
      const initializer = current.initializer
      if (initializer && (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer))) {
        return current.name.text
      }
    }
    if (ts.isExportAssignment(current)) return 'module'
    current = current.parent
  }
  return 'module'
}

/** The text of the callee of a call. */
function calleeOf(node) {
  if (ts.isPropertyAccessExpression(node.expression)) return node.expression.name.text
  if (ts.isIdentifier(node.expression)) return node.expression.text
  if (ts.isElementAccessExpression(node.expression)) return node.expression.argumentExpression.getText()
  return node.expression.getText()
}

const rows = []
const counts = Object.create(null)

for (const file of walk(SRC)) {
  const relative = path.relative(SRC, file).split(path.sep).join('/')
  const source = fs.readFileSync(file, 'utf8')
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)

  const visit = (node) => {
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const isNew = ts.isNewExpression(node)
      const expression = isNew ? node.expression.getText() : calleeOf(node)
      const known = Object.prototype.hasOwnProperty.call(EXPRESSIONS, expression)
        ? EXPRESSIONS[expression]
        : Object.prototype.hasOwnProperty.call(EXTRA_EXPRESSIONS, expression)
          ? EXTRA_EXPRESSIONS[expression]
          : null

      if (known) {
        const position = sourceFile.getLineAndCharacterOfPosition(node.getStart())
        const key = expression
        counts[key] = (counts[key] || 0) + 1
        rows.push({
          file: relative,
          line: position.line + 1,
          expression: expression,
          consumer: consumerOf(node),
          type: known,
          channel: channelOf(relative),
          test: /__tests__|\.test\.|\.spec\./.test(relative),
          pm3:
            PM3.some((excluded) => relative.startsWith(excluded)) ||
            PM3_EXPRESSIONS.includes(expression),
        })
      }
    }
    ts.forEachChild(node, visit)
  }

  visit(sourceFile)
}

rows.sort((a, b) => (a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1))

const output = process.argv[2]
if (output) {
  const lines = []
  lines.push('# Station 2.7 — the call-site inventory')
  lines.push('')
  lines.push('Refreshed against the implementation base with the installed TypeScript parser.')
  lines.push('')
  lines.push('Regenerate it with `node scripts/inventory-call-sites.js docs/pospay/STATION_2_7_CALL_SITES.md`.')
  lines.push('')
  lines.push('## The counts')
  lines.push('')
  lines.push('| Expression | Occurrences |')
  lines.push('|---|---:|')
  for (const key of Object.keys(counts).sort()) lines.push('| `' + key + '` | ' + counts[key] + ' |')
  lines.push('')
  lines.push('| **Total** | **' + rows.length + '** |')
  lines.push('')
  lines.push('## The register')
  lines.push('')
  lines.push('| File | Line | Expression | Consumer | Type | Channel | Disposition |')
  lines.push('|---|---:|---|---|---|---|---|')

  for (const row of rows) {
    let disposition = 'planned: 2.7 adoption'
    if (row.pm3) disposition = 'PM3 exclusion — untouched'
    else if (row.test) disposition = 'test'
    else if (row.channel === 'machine') disposition = 'machine contract — untouched'
    lines.push(
      '| `' + row.file + '` | ' + row.line + ' | `' + row.expression + '` | ' + row.consumer +
      ' | ' + row.type + ' | ' + row.channel + ' | ' + disposition + ' |',
    )
  }

  fs.writeFileSync(path.resolve(ROOT, output), lines.join('\n') + '\n')
}

const productionCounts = Object.create(null)
for (const row of rows) {
  if (row.test) continue
  productionCounts[row.expression] = (productionCounts[row.expression] || 0) + 1
}

console.log(
  JSON.stringify(
    {
      total: rows.length,
      counts,
      production: { total: rows.length - rows.filter((row) => row.test).length, counts: productionCounts },
    },
    null,
    2,
  ),
)
