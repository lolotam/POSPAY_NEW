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
const delivery = process.argv.includes('--delivery')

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
  [/^app[\\/]c[\\/]|^app[\\/]\(dashboard\)[\\/]|^components[\\/]|^hooks[\\/]/, 'screen'],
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
const DELIVERY_EXPRESSIONS = {
  formatCivilDate: 'date',
  formatWallTime: 'time',
  formatInstant: 'date-time',
  formatWeekday: 'date',
  formatMonth: 'date',
  formatDayNumber: 'date comparison',
  formatCount: 'count',
  formatQuantity: 'number',
  formatPercent: 'number',
  formatBytes: 'number',
  formatCompact: 'number',
  'format.dateTime': 'date-time',
  'format.relativeTime': 'relative',
  'format.number': 'number',
  quickPrint: 'inline HTML',
  sumImportMoney: 'money',
  toImportDbAmount: 'money',
}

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

function jsxContext(node) {
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isJsxAttribute(current)) {
      const name = current.name.getText()
      return /^(?:value|defaultValue|name|id|href|data-|on[A-Z])/.test(name)
        ? 'attribute contract'
        : 'display attribute'
    }
    if (ts.isJsxExpression(current) && !ts.isJsxAttribute(current.parent)) return 'display text'
    if (ts.isStatement(current) || ts.isFunctionLike(current)) return null
  }
  return null
}

const rows = []
const counts = Object.create(null)
const dashboardPrefix = 'app/(dashboard)/'
const importedBy = new Map()
const isTest = (file) => /__tests__|\.test\.|\.spec\./.test(file)
const sourcePaths = walk(SRC).map((file) => path.relative(SRC, file).split(path.sep).join('/'))
const sourceSet = new Set(sourcePaths)

for (const relative of sourcePaths) {
  const file = path.join(SRC, relative)
  const source = fs.readFileSync(file, 'utf8')
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
  const fromDateFns = new Set()
  if (delivery) {
    if (!isTest(relative)) {
      for (const { fileName } of ts.preProcessFile(source, true, true).importedFiles) {
        const stem = fileName.startsWith('@/')
          ? fileName.slice(2)
          : fileName.startsWith('.') ? path.posix.join(path.posix.dirname(relative), fileName) : null
        if (!stem?.startsWith(dashboardPrefix)) continue
        const target = [stem, stem + '.ts', stem + '.tsx', stem + '/index.ts', stem + '/index.tsx']
          .find((candidate) => sourceSet.has(candidate))
        if (!target) continue
        const importers = importedBy.get(target) ?? new Set()
        importers.add(relative)
        importedBy.set(target, importers)
      }
    }
    for (const statement of sourceFile.statements) {
      if (!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) continue
      const specifier = statement.moduleSpecifier
      if (!specifier || !ts.isStringLiteral(specifier)) continue
      if (ts.isImportDeclaration(statement) && /^date-fns(?:\/|$)/.test(specifier.text)) {
        const bindings = statement.importClause?.namedBindings
        if (bindings && ts.isNamedImports(bindings)) {
          for (const element of bindings.elements) {
            if (/^format/.test((element.propertyName ?? element.name).text)) fromDateFns.add(element.name.text)
          }
        }
      }
    }
  }

  const visit = (node) => {
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const isNew = ts.isNewExpression(node)
      const fullExpression = node.expression.getText()
      let expression = isNew ? fullExpression : calleeOf(node)
      if (delivery && Object.hasOwn(DELIVERY_EXPRESSIONS, fullExpression)) expression = fullExpression
      const known = Object.prototype.hasOwnProperty.call(EXPRESSIONS, expression)
        ? EXPRESSIONS[expression]
        : Object.prototype.hasOwnProperty.call(EXTRA_EXPRESSIONS, expression)
          ? EXTRA_EXPRESSIONS[expression]
          : delivery
            ? Object.hasOwn(DELIVERY_EXPRESSIONS, expression)
              ? DELIVERY_EXPRESSIONS[expression]
              : fromDateFns.has(expression) ? 'date-fns presentation' : null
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
          type: delivery && expression === 'toLocaleString' && /^(?:new Date\(|.*[dD]ate\.)/.test(fullExpression)
            ? 'date-time'
            : known,
          channel: channelOf(relative),
          shared: delivery && /^(?:\w*[Ff]ormatting)\.format/.test(fullExpression),
          jsx: delivery ? jsxContext(node) : null,
          expressionText: delivery ? node.getText().replace(/\s+/g, ' ').slice(0, 180) : '',
          test: isTest(relative),
          pm3:
            PM3.some((excluded) => relative.startsWith(excluded)) ||
            PM3_EXPRESSIONS.includes(expression) ||
            (delivery && /^(sumImportMoney|toImportDbAmount)$/.test(expression)),
        })
      }
    }
    ts.forEachChild(node, visit)
  }

  visit(sourceFile)
}

rows.sort((a, b) => (a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1))

function legacyEntryPoints(file) {
  const reachableFrom = new Set()
  const visited = new Set([file])
  const pending = [file]
  for (const target of pending) {
    for (const importer of importedBy.get(target) ?? []) {
      if (visited.has(importer)) continue
      visited.add(importer)
      if (importer.startsWith(dashboardPrefix)) pending.push(importer)
      else reachableFrom.add(importer)
    }
  }
  return [...reachableFrom].sort()
}

function deliveryDisposition(row) {
  if (row.test) return 'Test fixture'
  if (row.pm3) return 'PM3 exclusion'
  if (row.file.startsWith(dashboardPrefix) && !legacyEntryPoints(row.file).length) {
    return 'Legacy route redirects; no static import from outside dashboard'
  }
  if (row.shared) return 'Shared formatter consumer'
  if (/^i18n\/formatting\.ts$|^lib\/money\/format\.ts$|^hooks\/useFormatting\.ts$/.test(row.file)) {
    return 'Formatter internal'
  }
  if (row.file === 'app/c/[slug]/pos/page.tsx' && (row.expression === 'quickPrint' || row.consumer === 'printReceiptForSale')) {
    return 'Live inline receipt; paper-width evidence in T103'
  }
  if (row.expression === 'displayMoney') {
    return 'Shared money adapter; check currency-prefix and locale contract where displayed'
  }
  if (row.jsx === 'attribute contract') return 'JSX control attribute; retain canonical machine value'
  if (row.jsx && row.channel === 'screen') return 'Outstanding visible display; verify presentation policy'
  if (row.expression === 'moneyText' || row.expression === 'formatMoneyPlain') {
    return 'Plain decimal adapter; verify caller preserves the intended value contract'
  }
  if (row.channel === 'machine') return 'API path; confirm machine contract or indirect display'
  if (/^(?:toFixed|toLocaleString|toLocaleDateString|toLocaleTimeString|Intl\.)/.test(row.expression)) {
    return 'Native conversion; verify display, form state, computation or serialization'
  }
  return 'Indirect formatting helper; confirm caller contract'
}

const output = process.argv[2]
if (output) {
  const lines = []
  lines.push(delivery ? '# Station 2.7j — executable call-site reconciliation' : '# Station 2.7 — the call-site inventory')
  lines.push('')
  lines.push(delivery
    ? 'This register supplements the [T003 baseline](STATION_2_7_CALL_SITES.md). The expressions show where caller-level review remains. Legacy pages redirect through the dashboard layout. The import column records static paths that bypass that layout. PM3 refers to [STATION-2.7-PM3-EXCEPTION-01](STATION_2_7_EXECUTION.md#t025--the-pm3-boundary). Paths are relative to `src/`.'
    : 'Refreshed against the implementation base with the installed TypeScript parser.')
  lines.push('')
  lines.push(delivery
    ? 'Regenerate with `node scripts/inventory-call-sites.js docs/pospay/STATION_2_7_DELIVERY_CALL_SITES.md --delivery`.'
    : 'Regenerate it with `node scripts/inventory-call-sites.js docs/pospay/STATION_2_7_CALL_SITES.md`.')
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
  lines.push('| File | Line | Expression | Consumer | Type | Channel | Disposition |' +
    (delivery ? ' Call expression | Import outside dashboard |' : ''))
  lines.push('|---|---:|---|---|---|---|---|' + (delivery ? '---|---|' : ''))

  for (const row of rows) {
    let disposition = 'planned: 2.7 adoption'
    if (row.pm3) disposition = 'PM3 exclusion — untouched'
    else if (row.test) disposition = 'test'
    else if (row.channel === 'machine') disposition = 'machine contract — untouched'
    if (delivery) disposition = deliveryDisposition(row)
    const detail = delivery
      ? ' ' + row.expressionText.replace(/\|/g, '&#124;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/`/g, '&#96;') +
        ' | ' + legacyEntryPoints(row.file).map((file) => '`' + file + '`').join(', ') + ' |'
      : ''
    lines.push(
      '| `' + row.file + '` | ' + row.line + ' | `' + row.expression + '` | ' + row.consumer +
      ' | ' + row.type + ' | ' + row.channel + ' | ' + disposition + ' |' + detail,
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
