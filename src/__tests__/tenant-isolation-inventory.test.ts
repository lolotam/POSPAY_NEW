/** @jest-environment node */
import fs from 'fs'
import path from 'path'
import ts from 'typescript'
import { DELEGATED_ROUTE_FACTORIES } from '@/lib/api/delegated-route-factories'

const REPO_ROOT = path.resolve(__dirname, '../..')
const SRC_DIR = path.join(REPO_ROOT, 'src')
const FIXTURE_PATH = path.join(__dirname, 'fixtures', 'tenant-isolation-allowlist.json')

// The wrappers that open the authenticated tenant transaction of the session.
// The attachment handler and the three handlers of a deposit build their route
// handler in a library, so the transaction opens there and not in the route.
// The delegated factories are the same list the handler enumeration reads, so
// a factory that is added there is a wrapper here too.
const WRAPPER_RE = new RegExp(
  `\\b(with(Auth)?Tenant(Transaction)?|createAttachmentHandler|${DELEGATED_ROUTE_FACTORIES.join('|')})\\s*[(<]`
)
const RAW_DB_RE =
  /import\s*\{[^}]*\bdb\b[^}]*\}\s*from\s*['"]@\/lib\/db['"]|\b(getSharedPool|getDb)\s*\(|\bnew\s+Pool\s*\(/
const WITHOUT_RE = /\bwithoutTenant\s*\(/
const ROUTE_RE = /^src\/app\/api\/.*\/route\.tsx?$/
const HTTP_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'])

interface CustomerDisplayRouteSpec {
  method: 'GET' | 'POST'
  moduleSpecifier: string
  exportedName: string
}

const CUSTOMER_DISPLAY_ROUTES: Record<string, CustomerDisplayRouteSpec> = {
  'src/app/api/restaurant-customer-displays/[id]/pair/route.ts': {
    method: 'POST',
    moduleSpecifier: '@/lib/restaurant/customer-display/device-command',
    exportedName: 'postDisplayDeviceCommand',
  },
  'src/app/api/restaurant-customer-displays/[id]/reassign/route.ts': {
    method: 'POST',
    moduleSpecifier: '@/lib/restaurant/customer-display/device-command',
    exportedName: 'postDisplayDeviceCommand',
  },
  'src/app/api/restaurant-customer-displays/[id]/revoke/route.ts': {
    method: 'POST',
    moduleSpecifier: '@/lib/restaurant/customer-display/device-command',
    exportedName: 'postDisplayDeviceCommand',
  },
  'src/app/api/customer-display/snapshot/route.ts': {
    method: 'GET',
    moduleSpecifier: '@/lib/db/tenant-context',
    exportedName: 'withCustomerDisplay',
  },
  'src/app/api/customer-display/activate/route.ts': {
    method: 'POST',
    moduleSpecifier: '@/lib/restaurant/customer-display/pairing',
    exportedName: 'activateDisplayPairing',
  },
}

function hasExportModifier(node: ts.Node): boolean {
  return (
    ts.canHaveModifiers(node) &&
    (ts.getModifiers(node)?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) ?? false)
  )
}

function hasDefaultModifier(node: ts.Node): boolean {
  return (
    ts.canHaveModifiers(node) &&
    (ts.getModifiers(node)?.some((modifier) => modifier.kind === ts.SyntaxKind.DefaultKeyword) ?? false)
  )
}

function collectBindingNames(name: ts.BindingName, names: Set<string>): void {
  if (ts.isIdentifier(name)) {
    names.add(name.text)
    return
  }
  for (const element of name.elements) {
    if (ts.isBindingElement(element)) {
      collectBindingNames(element.name, names)
    }
  }
}

function usesReviewedCustomerDisplayRoute(filePath: string, src: string): boolean {
  if (!Object.prototype.hasOwnProperty.call(CUSTOMER_DISPLAY_ROUTES, filePath)) return false
  const spec = CUSTOMER_DISPLAY_ROUTES[filePath]
  if (!spec) return false

  const sf = ts.createSourceFile(filePath, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const localNames = new Set<string>()
  const exportedHttpMethods = new Set<string>()
  let targetHandler: ts.FunctionDeclaration | null = null

  for (const statement of sf.statements) {
    if (ts.isImportDeclaration(statement)) {
      if (statement.importClause?.isTypeOnly) continue
      if (!ts.isStringLiteral(statement.moduleSpecifier)) continue
      if (statement.moduleSpecifier.text !== spec.moduleSpecifier) continue
      const namedBindings = statement.importClause?.namedBindings
      if (!namedBindings || !ts.isNamedImports(namedBindings)) continue
      for (const element of namedBindings.elements) {
        if (element.isTypeOnly) continue
        const importedName = (element.propertyName ?? element.name).text
        if (importedName === spec.exportedName) localNames.add(element.name.text)
      }
      continue
    }

    if (ts.isFunctionDeclaration(statement)) {
      if (!hasExportModifier(statement)) continue
      if (hasDefaultModifier(statement)) return false
      if (!statement.name) continue
      if (!HTTP_METHODS.has(statement.name.text)) continue
      exportedHttpMethods.add(statement.name.text)
      if (statement.name.text === spec.method) targetHandler = statement
      continue
    }

    if (
      ts.isClassDeclaration(statement) &&
      hasExportModifier(statement) &&
      hasDefaultModifier(statement)
    ) {
      return false
    }

    if (ts.isVariableStatement(statement)) {
      if (!hasExportModifier(statement)) continue
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name)) return false
        if (HTTP_METHODS.has(declaration.name.text)) exportedHttpMethods.add(declaration.name.text)
      }
      continue
    }

    if (ts.isExportDeclaration(statement)) {
      if (statement.isTypeOnly) continue
      if (!statement.exportClause) return false
      if (!ts.isNamedExports(statement.exportClause)) return false
      for (const element of statement.exportClause.elements) {
        if (element.isTypeOnly) continue
        if (HTTP_METHODS.has(element.name.text)) exportedHttpMethods.add(element.name.text)
      }
      continue
    }

    if (ts.isExportAssignment(statement)) return false
  }

  if (localNames.size === 0) return false
  if (exportedHttpMethods.size !== 1 || !exportedHttpMethods.has(spec.method)) return false
  if (!targetHandler) return false
  const handler = targetHandler
  const handlerBody = handler.body
  if (!handlerBody) return false

  const parameterNames = new Set<string>()
  for (const parameter of handler.parameters) {
    collectBindingNames(parameter.name, parameterNames)
  }
  for (const name of localNames) {
    if (parameterNames.has(name)) return false
  }

  const declaredNames = new Set<string>()
  const bodyDeclarations = collectDirectNodes(
    handlerBody,
    (node) =>
      ts.isVariableDeclaration(node) ||
      ts.isFunctionDeclaration(node) ||
      ts.isClassDeclaration(node),
  )
  for (const node of bodyDeclarations) {
    if (ts.isVariableDeclaration(node)) {
      collectBindingNames(node.name, declaredNames)
    } else if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node.name) {
      declaredNames.add(node.name.text)
    }
  }
  for (const name of localNames) {
    if (declaredNames.has(name)) return false
  }

  return findDirectCalls(handlerBody).some(
    (call) => ts.isIdentifier(call.expression) && localNames.has(call.expression.text),
  )
}

function isNestedFunctionLike(node: ts.Node): boolean {
  return (
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isGetAccessorDeclaration(node) ||
    ts.isSetAccessorDeclaration(node) ||
    ts.isConstructorDeclaration(node)
  )
}

function collectDirectNodes(root: ts.Node, predicate: (node: ts.Node) => boolean): ts.Node[] {
  const found: ts.Node[] = []
  const visit = (node: ts.Node): void => {
    if (predicate(node)) found.push(node)
    if (isNestedFunctionLike(node)) return
    ts.forEachChild(node, visit)
  }
  ts.forEachChild(root, visit)
  return found
}

function findDirectCalls(root: ts.Node): ts.CallExpression[] {
  return collectDirectNodes(root, ts.isCallExpression).filter(ts.isCallExpression)
}

function findDirectVariableDecls(root: ts.Node, name: string): ts.VariableDeclaration[] {
  const declarations = collectDirectNodes(
    root,
    (node) => ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name,
  )
  return declarations.filter(
    (node): node is ts.VariableDeclaration =>
      ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name,
  )
}

function findExportedFunction(sf: ts.SourceFile, name: string): ts.FunctionDeclaration | undefined {
  for (const statement of sf.statements) {
    if (!ts.isFunctionDeclaration(statement)) continue
    if (!hasExportModifier(statement)) continue
    if (hasDefaultModifier(statement)) continue
    if (!statement.name || statement.name.text !== name) continue
    if (!statement.body) continue
    return statement
  }
  return undefined
}

function isCallbackFunction(node: ts.Expression | undefined): node is ts.ArrowFunction | ts.FunctionExpression {
  return node !== undefined && (ts.isArrowFunction(node) || ts.isFunctionExpression(node))
}

function isIdentifierNamed(node: ts.Node | undefined, name: string): boolean {
  return node !== undefined && ts.isIdentifier(node) && node.text === name
}

function isCallNamed(call: ts.CallExpression, name: string): boolean {
  return ts.isIdentifier(call.expression) && call.expression.text === name
}

function isPropertyAccess(node: ts.Node | undefined, objectName: string, propertyName: string): boolean {
  return (
    node !== undefined &&
    ts.isPropertyAccessExpression(node) &&
    isIdentifierNamed(node.expression, objectName) &&
    ts.isIdentifier(node.name) &&
    node.name.text === propertyName
  )
}

function isMethodCall(call: ts.CallExpression, objectName: string, propertyName: string): boolean {
  return isPropertyAccess(call.expression, objectName, propertyName)
}

function isAwaitedCall(call: ts.CallExpression): boolean {
  let current: ts.Node = call
  while (current.parent && ts.isParenthesizedExpression(current.parent)) {
    current = current.parent
  }
  return (
    current.parent !== undefined &&
    ts.isAwaitExpression(current.parent) &&
    current.parent.expression === current
  )
}

function hasValidPostDisplayDeviceCommand(src: string): boolean {
  const sf = ts.createSourceFile('device-command.ts', src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const fn = findExportedFunction(sf, 'postDisplayDeviceCommand')
  if (!fn) return false
  const fnBody = fn.body
  if (!fnBody) return false

  const tenantCall = findDirectCalls(fnBody).find(
    (call) => isCallNamed(call, 'withTenant') && isIdentifierNamed(call.arguments[0], 'session'),
  )
  const callback = tenantCall?.arguments[1]
  if (!isCallbackFunction(callback) || !ts.isBlock(callback.body)) return false

  const calls = findDirectCalls(callback.body)
  const managerCall = calls.find(
    (call) =>
      isCallNamed(call, 'requireCurrentDisplayManager') &&
      isIdentifierNamed(call.arguments[0], 'db') &&
      isIdentifierNamed(call.arguments[1], 'session'),
  )
  const authorizeCall = calls.find(
    (call) =>
      isMethodCall(call, 'command', 'authorizeBranches') &&
      isPropertyAccess(call.arguments[0], 'parsed', 'data'),
  )
  const runCall = calls.find(
    (call) =>
      isMethodCall(call, 'command', 'run') &&
      isIdentifierNamed(call.arguments[0], 'db') &&
      isPropertyAccess(call.arguments[1], 'parsed', 'data'),
  )
  if (!managerCall || !authorizeCall || !runCall) return false
  return (
    isAwaitedCall(managerCall) &&
    isAwaitedCall(runCall) &&
    managerCall.getStart(sf) < authorizeCall.getStart(sf) &&
    authorizeCall.getStart(sf) < runCall.getStart(sf)
  )
}

function hasValidActivateDisplayPairing(src: string): boolean {
  const sf = ts.createSourceFile('pairing.ts', src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const fn = findExportedFunction(sf, 'activateDisplayPairing')
  if (!fn) return false
  const fnBody = fn.body
  if (!fnBody) return false

  const locatorDecl = findDirectVariableDecls(fnBody, 'locator').find((declaration) => {
    const initializer = declaration.initializer
    if (!initializer || !ts.isCallExpression(initializer)) return false
    if (!isCallNamed(initializer, 'openDisplayPairingLocator')) return false
    const argument = initializer.arguments[0]
    return (
      argument !== undefined &&
      ts.isPropertyAccessExpression(argument) &&
      ts.isIdentifier(argument.name) &&
      argument.name.text === 'pairing' &&
      isPropertyAccess(argument.expression, 'parsed', 'data')
    )
  })

  const activationCall = findDirectCalls(fnBody).find(
    (call) =>
      isCallNamed(call, 'withCustomerDisplayActivation') &&
      isIdentifierNamed(call.arguments[0], 'locator') &&
      isCallbackFunction(call.arguments[1]),
  )

  return Boolean(
    locatorDecl && activationCall && locatorDecl.getStart(sf) < activationCall.getStart(sf),
  )
}

function hasValidCustomerDisplayTxWrapper(
  src: string,
  fnName: 'withCustomerDisplay' | 'withCustomerDisplayActivation',
  bindingName: 'proof' | 'locator',
  requireReadOnly: boolean,
): boolean {
  const sf = ts.createSourceFile('tenant-context.ts', src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const fn = findExportedFunction(sf, fnName)
  if (!fn) return false
  const fnBody = fn.body
  if (!fnBody) return false

  const runInTxCall = findDirectCalls(fnBody).find((call) => {
    if (!isCallNamed(call, 'runInTransaction')) return false
    if (!isIdentifierNamed(call.arguments[0], 'client')) return false
    const callback = call.arguments[1]
    if (!isCallbackFunction(callback) || !ts.isBlock(callback.body)) return false
    if (requireReadOnly && call.arguments[3]?.kind !== ts.SyntaxKind.TrueKeyword) return false
    return true
  })
  if (!runInTxCall) return false
  const setupCallback = runInTxCall.arguments[1]
  if (!isCallbackFunction(setupCallback) || !ts.isBlock(setupCallback.body)) return false
  const setupBody = setupCallback.body

  if (bindingName === 'proof') {
    const proofDecl = findDirectVariableDecls(fnBody, 'proof').find((declaration) => {
      const initializer = declaration.initializer
      return (
        initializer !== undefined &&
        ts.isCallExpression(initializer) &&
        isCallNamed(initializer, 'openDisplayCredential') &&
        isIdentifierNamed(initializer.arguments[0], 'credential')
      )
    })
    if (!proofDecl || proofDecl.getStart(sf) >= runInTxCall.getStart(sf)) return false
  }

  const calls = findDirectCalls(setupBody)

  const switchCall = calls.find(
    (call) =>
      isCallNamed(call, 'switchToAppRole') &&
      isIdentifierNamed(call.arguments[0], 'client') &&
      isIdentifierNamed(call.arguments[1], 'role'),
  )

  const branchDecl = findDirectVariableDecls(setupBody, 'branch').find((declaration) => {
    const initializer = declaration.initializer
    if (!initializer || !ts.isCallExpression(initializer)) return false
    if (!isCallNamed(initializer, 'branchScopeSetting')) return false
    const options = initializer.arguments[0]
    if (options === undefined || !ts.isObjectLiteralExpression(options)) return false
    let hasScopedMode = false
    let hasBindingBranch = false
    for (const property of options.properties) {
      if (!ts.isPropertyAssignment(property) || !ts.isIdentifier(property.name)) continue
      if (property.name.text === 'mode') {
        hasScopedMode =
          ts.isStringLiteral(property.initializer) && property.initializer.text === 'scoped'
      } else if (property.name.text === 'branchIds') {
        const value = property.initializer
        hasBindingBranch =
          ts.isArrayLiteralExpression(value) &&
          value.elements.length === 1 &&
          isPropertyAccess(value.elements[0], bindingName, 'branchId')
      }
    }
    return hasScopedMode && hasBindingBranch
  })

  const queryCall = calls.find((call) => {
    if (!isMethodCall(call, 'client', 'query')) return false
    const sqlArgument = call.arguments[0]
    if (sqlArgument === undefined || !ts.isStringLiteralLike(sqlArgument)) return false
    if (!sqlArgument.text.includes("set_config('app.tenant_id',$1,true)")) return false
    if (!sqlArgument.text.includes("set_config('app.branch_ids',$2,true)")) return false
    const paramsArgument = call.arguments[1]
    if (paramsArgument === undefined || !ts.isArrayLiteralExpression(paramsArgument)) return false
    if (paramsArgument.elements.length !== 2) return false
    return (
      isPropertyAccess(paramsArgument.elements[0], bindingName, 'tenantId') &&
      isIdentifierNamed(paramsArgument.elements[1], 'branch')
    )
  })

  return Boolean(
    switchCall &&
      branchDecl &&
      queryCall &&
      isAwaitedCall(runInTxCall) &&
      isAwaitedCall(switchCall) &&
      isAwaitedCall(queryCall) &&
      switchCall.getStart(sf) < branchDecl.getStart(sf) &&
      branchDecl.getStart(sf) < queryCall.getStart(sf),
  )
}

const VALID_ROUTE_CATEGORIES = new Set([
  'account',
  'wrapped-plus-raw-db',
  'auth-flow',
  'auth-or-internal',
  'static-file',
  'tenant-session-no-db',
  'public',
  'session-only',
  'cron',
  'payment-callback',
  'sys-control',
  'tenant-raw-db',
])

interface AllowlistFixture {
  routes: Record<string, string>
  rawDbModules: Record<string, string>
  withoutTenantCallers: Record<string, string>
}

interface InventorySets {
  routes: Set<string>
  rawDbModules: Set<string>
  withoutTenantCallers: Set<string>
}

type InventoryKey = keyof InventorySets

function computeInventory(
  files: Array<{ path: string; src: string }>
): InventorySets {
  const routes = new Set<string>()
  const rawDbModules = new Set<string>()
  const withoutTenantCallers = new Set<string>()

  for (const { path: filePath, src } of files) {
    if (filePath.startsWith('src/lib/db/')) continue

    const isRoute = ROUTE_RE.test(filePath)
    // billCommand runs the entire command callback inside withTenant(session, ...).
    // Require the reviewed helper's import and call. Raw DB imports still fail below.
    const usesBillCommand = /import\s*\{[^}]*\bbillCommand\b[^}]*\}\s*from\s*['"]@\/lib\/pos\/restaurant-bill['"]/.test(src)
      && /\bbillCommand\s*\(/.test(src)
    // Like billCommand, require both the reviewed import and invocation.
    // authenticated uses withAuthTenantTransaction. intake verifies the signed
    // grant before opening withTenantTransaction for its tenant.
    const offlineRoute = filePath.startsWith('src/app/api/pos/offline/')
    const usesRegister = offlineRoute
      && /import\s*\{[^}]*\bauthenticated\b[^}]*\}\s*from\s*['"]@\/lib\/pos\/offline\/device['"]/.test(src)
      && /\bauthenticated\(\s*request,\s*requireBranchAccess,\s*async\b/.test(src)
    const usesIntake = filePath.startsWith('src/app/api/pos/offline/quarantine/')
      && /import\s*\{[^}]*\bintake\b[^}]*\}\s*from\s*['"]@\/lib\/pos\/offline\/intake['"]/.test(src)
      && /\breturn\s+intake\(request,\s*['"](?:issue|upload|ack)['"],\s*requireBranchAccess\)/.test(src)
    // purchaseTransaction runs the entire callback inside withAuthTenantTransaction.
    // Require the reviewed helper's import and call. Raw DB imports still fail below.
    const usesPurchaseTransaction = /import\s*\{[^}]*\bpurchaseTransaction\b[^}]*\}\s*from\s*['"]@\/lib\/uom\/purchase['"]/.test(src)
      && /\bpurchaseTransaction\s*\(/.test(src)
    // Customer display endpoints run their writes and pairing inside the
    // reviewed tenant boundaries. The staff routes hand off to the shared
    // command flow, which opens withTenant(session); the guest routes call the
    // dedicated display transactions. Require the reviewed path, TypeScript
    // AST import and invocation. Raw db imports still fail below.
    const usesCustomerDisplay = usesReviewedCustomerDisplayRoute(filePath, src)
    // The authenticated demo branch is checked inside withMobilePosContext's withTenant transaction.
    const usesMobilePos = /^src\/app\/api\/mobile\/pos\/(?:(?:open|sale|close|lookup)\/)?route\.ts$/.test(filePath)
      && /import\s*\{[^}]*\bwithMobilePosContext\b[^}]*\}\s*from\s*['"]@\/lib\/mobile\/pos['"]/.test(src)
      && /\bwithMobilePosContext\(session, actor, binding, async \(tx, person, ctx\) => \{\s*requireBranchAccess\(scopeOf\(person\), ctx\.branchId\)/.test(src)
    // withMobilePrintContext opens withTenant for the authenticated actor.
    const usesMobilePrint = /^src\/app\/api\/mobile\/print-jobs\/(?:list|\[id\]\/(?:claim|outcome))\/route\.ts$/.test(filePath)
      && /import\s*\{[^}]*\bwithMobilePrintContext\b[^}]*\}\s*from\s*['"]@\/lib\/mobile\/print['"]/.test(src)
      && /\bwithMobilePrintContext<[^>]+>\(session, actor, binding, async \(tx, member, scope\) => \{\s*requireBranchAccess\(scope, binding\.branchId\)/.test(src)
    const hasWrapper = WRAPPER_RE.test(src) || usesBillCommand || usesPurchaseTransaction || usesRegister || usesIntake
      || usesCustomerDisplay || usesMobilePos || usesMobilePrint
    const usesRawDb = RAW_DB_RE.test(src)
    const callsWithoutTenant = WITHOUT_RE.test(src)

    if (isRoute && (!hasWrapper || usesRawDb)) {
      routes.add(filePath)
    }
    if (!isRoute && usesRawDb) {
      rawDbModules.add(filePath)
    }
    if (callsWithoutTenant) {
      withoutTenantCallers.add(filePath)
    }
  }

  return { routes, rawDbModules, withoutTenantCallers }
}

function walkSourceFiles(dir: string): Array<{ path: string; src: string }> {
  const results: Array<{ path: string; src: string }> = []
  const entries = fs.readdirSync(dir, { withFileTypes: true })

  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue
      results.push(...walkSourceFiles(path.join(dir, entry.name)))
      continue
    }

    if (!entry.isFile()) continue
    if (!/\.tsx?$/.test(entry.name)) continue
    if (/\.(test|spec)\.tsx?$/.test(entry.name)) continue

    const fullPath = path.join(dir, entry.name)
    const relPath = path.relative(REPO_ROOT, fullPath).replace(/\\/g, '/')
    results.push({ path: relPath, src: fs.readFileSync(fullPath, 'utf8') })
  }

  return results
}

describe('tenant isolation inventory ratchet', () => {
  const fixture: AllowlistFixture = JSON.parse(fs.readFileSync(FIXTURE_PATH, 'utf8'))
  const inventory = computeInventory(walkSourceFiles(SRC_DIR))
  const setKeys: InventoryKey[] = ['routes', 'rawDbModules', 'withoutTenantCallers']

  test.each(setKeys)(
    'no %s entry bypasses tenant isolation without an allowlist entry',
    (key) => {
      const allowlisted = new Set(Object.keys(fixture[key]))
      const unexpected = Array.from(inventory[key])
        .filter((p) => !allowlisted.has(p))
        .sort()

      if (unexpected.length > 0) {
        throw new Error(
          `new route/module bypasses tenant isolation: ${unexpected.join(', ')}. ` +
            'Wrap it in withTenant/withAuthTenant, or add it to the fixture with a category after review'
        )
      }
    }
  )

  test.each(setKeys)(
    'no %s allowlist entry is stale',
    (key) => {
      const computed = inventory[key]
      const stale = Object.keys(fixture[key])
        .filter((p) => !computed.has(p))
        .sort()

      if (stale.length > 0) {
        throw new Error(`stale allowlist entries, remove them: ${stale.join(', ')}`)
      }
    }
  )

  it('every route in the allowlist has a valid review category', () => {
    const invalid = Object.entries(fixture.routes)
      .filter(([, category]) => !VALID_ROUTE_CATEGORIES.has(category))
      .map(([routePath, category]) => `${routePath}: ${category}`)

    expect(invalid).toEqual([])
  })

  it('keeps offline wrappers tied to their reviewed tenant transactions', () => {
    const source = (name: string) => fs.readFileSync(path.join(SRC_DIR, 'lib/pos/offline', name + '.ts'), 'utf8')
    const device = source('device').split('export async function authenticated(')[1].split('\n}')[0]
    expect(device).toMatch(/withAuthTenantTransaction\(async \(session, db\) => \{[\s\S]*return work\(\{db, session/)
    const intake = source('intake').split('export async function intake(')[1]
    expect(intake).toMatch(/claims\.safeParse\(await signedPayload\([\s\S]*?=verified\.data[\s\S]*?withTenantTransaction\(systemTenant\(tenantId,/)
  })

  it.each([
    ['authenticated', 'device', 'authenticated(request, requireBranchAccess, async c => work(c))'],
    ['intake', 'intake', "intake(request, 'upload', requireBranchAccess)"],
  ])('requires the reviewed %s import and call and rejects raw access', (helper, moduleName, call) => {
    const route = helper === 'intake' ? 'src/app/api/pos/offline/quarantine/route.ts' : 'src/app/api/pos/offline/example/route.ts'
    const imported = "import { " + helper + " } from '@/lib/pos/offline/" + moduleName + "'\n"
    const body = 'export async function POST(request: Request) { return ' + call + ' }'
    const flagged = (src: string) => computeInventory([{ path: route, src }]).routes.has(route)
    expect(flagged(imported + body)).toBe(false)
    expect(flagged(imported)).toBe(true)
    expect(flagged(imported + body.replace('requireBranchAccess', 'unverified'))).toBe(true)
    expect(flagged(imported.replace('@/lib/pos/offline/', './') + body)).toBe(true)
    expect(flagged("import { db } from '@/lib/db'\n" + imported + body)).toBe(true)
  })

  it('keeps customer display wrappers tied to their reviewed tenant transactions', () => {
    const source = (name: string) =>
      fs.readFileSync(path.join(SRC_DIR, 'lib/restaurant/customer-display', name + '.ts'), 'utf8')
    const deviceCommandSrc = source('device-command')
    const pairingSrc = source('pairing')
    const tenantContextSrc = fs.readFileSync(path.join(SRC_DIR, 'lib/db/tenant-context.ts'), 'utf8')

    expect(hasValidPostDisplayDeviceCommand(deviceCommandSrc)).toBe(true)
    expect(hasValidActivateDisplayPairing(pairingSrc)).toBe(true)
    expect(hasValidCustomerDisplayTxWrapper(tenantContextSrc, 'withCustomerDisplay', 'proof', true)).toBe(true)
    expect(hasValidCustomerDisplayTxWrapper(tenantContextSrc, 'withCustomerDisplayActivation', 'locator', false)).toBe(true)

    const commentedAuthorize = deviceCommandSrc.replace(
      'command.authorizeBranches(parsed.data)',
      '// command.authorizeBranches(parsed.data)',
    )
    expect(commentedAuthorize).not.toBe(deviceCommandSrc)
    expect(hasValidPostDisplayDeviceCommand(commentedAuthorize)).toBe(false)

    const reorderedDeviceCommand = deviceCommandSrc
      .replace('command.authorizeBranches(parsed.data)', '__AUTHORIZE_BRANCHES__')
      .replace('command.run(db, parsed.data)', 'command.authorizeBranches(parsed.data)')
      .replace('__AUTHORIZE_BRANCHES__', 'command.run(db, parsed.data)')
    expect(reorderedDeviceCommand).not.toBe(deviceCommandSrc)
    expect(hasValidPostDisplayDeviceCommand(reorderedDeviceCommand)).toBe(false)

    const unawaitedManager = deviceCommandSrc.replace(
      'await requireCurrentDisplayManager(db, session)',
      'requireCurrentDisplayManager(db, session)',
    )
    expect(unawaitedManager).not.toBe(deviceCommandSrc)
    expect(hasValidPostDisplayDeviceCommand(unawaitedManager)).toBe(false)

    const unawaitedRun = deviceCommandSrc.replace(
      'await command.run(db, parsed.data)',
      'command.run(db, parsed.data)',
    )
    expect(unawaitedRun).not.toBe(deviceCommandSrc)
    expect(hasValidPostDisplayDeviceCommand(unawaitedRun)).toBe(false)

    const unawaitedTx = tenantContextSrc.replaceAll(
      'await runInTransaction(client, async () => {',
      'runInTransaction(client, async () => {',
    )
    expect(unawaitedTx).not.toBe(tenantContextSrc)
    expect(hasValidCustomerDisplayTxWrapper(unawaitedTx, 'withCustomerDisplay', 'proof', true)).toBe(false)
    expect(hasValidCustomerDisplayTxWrapper(unawaitedTx, 'withCustomerDisplayActivation', 'locator', false)).toBe(false)

    const unawaitedRoleSwitch = tenantContextSrc.replaceAll(
      'await switchToAppRole(client, role)',
      'switchToAppRole(client, role)',
    )
    expect(unawaitedRoleSwitch).not.toBe(tenantContextSrc)
    expect(hasValidCustomerDisplayTxWrapper(unawaitedRoleSwitch, 'withCustomerDisplay', 'proof', true)).toBe(false)
    expect(hasValidCustomerDisplayTxWrapper(unawaitedRoleSwitch, 'withCustomerDisplayActivation', 'locator', false)).toBe(false)

    const unawaitedQuery = tenantContextSrc.replaceAll(
      'await client.query("select set_config(\'app.tenant_id\',$1,true), set_config(\'app.branch_ids\',$2,true)"',
      'client.query("select set_config(\'app.tenant_id\',$1,true), set_config(\'app.branch_ids\',$2,true)"',
    )
    expect(unawaitedQuery).not.toBe(tenantContextSrc)
    expect(hasValidCustomerDisplayTxWrapper(unawaitedQuery, 'withCustomerDisplay', 'proof', true)).toBe(false)
    expect(hasValidCustomerDisplayTxWrapper(unawaitedQuery, 'withCustomerDisplayActivation', 'locator', false)).toBe(false)

    const withoutRoleSwitch = tenantContextSrc.replaceAll(
      'await switchToAppRole(client, role)',
      '// await switchToAppRole(client, role)',
    )
    expect(withoutRoleSwitch).not.toBe(tenantContextSrc)
    expect(hasValidCustomerDisplayTxWrapper(withoutRoleSwitch, 'withCustomerDisplay', 'proof', true)).toBe(false)
    expect(hasValidCustomerDisplayTxWrapper(withoutRoleSwitch, 'withCustomerDisplayActivation', 'locator', false)).toBe(false)

    const wrongProofTenant = tenantContextSrc.replace('[proof.tenantId, branch]', "['other', branch]")
    expect(wrongProofTenant).not.toBe(tenantContextSrc)
    expect(hasValidCustomerDisplayTxWrapper(wrongProofTenant, 'withCustomerDisplay', 'proof', true)).toBe(false)

    const wrongLocatorTenant = tenantContextSrc.replace('[locator.tenantId, branch]', "['other', branch]")
    expect(wrongLocatorTenant).not.toBe(tenantContextSrc)
    expect(hasValidCustomerDisplayTxWrapper(wrongLocatorTenant, 'withCustomerDisplayActivation', 'locator', false)).toBe(false)

    const wrongProofBranch = tenantContextSrc.replace('branchIds: [proof.branchId]', "branchIds: ['other']")
    expect(wrongProofBranch).not.toBe(tenantContextSrc)
    expect(hasValidCustomerDisplayTxWrapper(wrongProofBranch, 'withCustomerDisplay', 'proof', true)).toBe(false)

    const wrongLocatorBranch = tenantContextSrc.replace('branchIds: [locator.branchId]', "branchIds: ['other']")
    expect(wrongLocatorBranch).not.toBe(tenantContextSrc)
    expect(hasValidCustomerDisplayTxWrapper(wrongLocatorBranch, 'withCustomerDisplayActivation', 'locator', false)).toBe(false)

    const withoutReadOnly = tenantContextSrc.replace('    }, true)', '    })')
    expect(withoutReadOnly).not.toBe(tenantContextSrc)
    expect(hasValidCustomerDisplayTxWrapper(withoutReadOnly, 'withCustomerDisplay', 'proof', true)).toBe(false)
  })

  it.each([
    [
      'postDisplayDeviceCommand',
      'src/app/api/restaurant-customer-displays/[id]/pair/route.ts',
      'POST',
      "import { postDisplayDeviceCommand } from '@/lib/restaurant/customer-display/device-command'\n",
      'return await postDisplayDeviceCommand(session, request, command)',
    ],
    [
      'withCustomerDisplay',
      'src/app/api/customer-display/snapshot/route.ts',
      'GET',
      "import { withCustomerDisplay } from '@/lib/db/tenant-context'\n",
      'const board = await withCustomerDisplay(credential, read); return board',
    ],
    [
      'activateDisplayPairing',
      'src/app/api/customer-display/activate/route.ts',
      'POST',
      "import { activateDisplayPairing } from '@/lib/restaurant/customer-display/pairing'\n",
      'const activated = await activateDisplayPairing(parsed.data.pairing); return activated',
    ],
  ])(
    'requires the reviewed %s customer display import, path and call and rejects raw access',
    (helper, routePath, method, canonicalImport, call) => {
      const flagged = (targetPath: string, src: string) =>
        computeInventory([{ path: targetPath, src }]).routes.has(targetPath)
      const body = `export async function ${method}() { ${call} }`
      const emptyBody = `export async function ${method}() { return Response.json({}) }`

      expect(flagged(routePath, canonicalImport + body)).toBe(false)
      expect(flagged(routePath, canonicalImport + emptyBody)).toBe(true)
      expect(flagged(routePath, canonicalImport + `// ${call}\n${emptyBody}`)).toBe(true)
      expect(
        flagged(
          routePath,
          canonicalImport + `export async function ${method}() {\n  // ${call}\n  return Response.json({})\n}`,
        ),
      ).toBe(true)
      expect(
        flagged(
          routePath,
          canonicalImport + `export async function ${method}() {\n  /* ${call} */\n  return Response.json({})\n}`,
        ),
      ).toBe(true)
      expect(flagged(routePath, canonicalImport + `${emptyBody}\nasync function unused() { ${call} }`)).toBe(true)
      expect(
        flagged(
          routePath,
          canonicalImport +
            `export async function ${method}() { async function unused() { ${call} }; return Response.json({}) }`,
        ),
      ).toBe(true)
      expect(flagged(routePath, canonicalImport + `${body}\nexport async function DELETE() { return Response.json({}) }`)).toBe(true)
      expect(
        flagged(routePath, canonicalImport + `${body}\nexport const DELETE = () => Response.json({})`),
      ).toBe(true)
      expect(
        flagged(
          routePath,
          canonicalImport + `${body}\nconst h = () => Response.json({}); export { h as DELETE }`,
        ),
      ).toBe(true)
      expect(
        flagged(
          routePath,
          canonicalImport + `${body}\nexport async function HEAD() { return Response.json({}) }`,
        ),
      ).toBe(true)
      expect(flagged(routePath, canonicalImport + `${body}\nexport * from './other'`)).toBe(true)
      expect(flagged(routePath, canonicalImport.replace('@/', './') + body)).toBe(true)
      expect(flagged('src/app/api/other/route.ts', canonicalImport + body)).toBe(true)
      expect(
        flagged('src/app/api/restaurant-customer-displays/unreviewed/route.ts', canonicalImport + body),
      ).toBe(true)
      expect(flagged(routePath, "import { db } from '@/lib/db'\n" + canonicalImport + body)).toBe(true)
      expect(flagged(routePath, canonicalImport + `export default function ${method}() { ${call} }`)).toBe(true)
      expect(
        flagged(routePath, canonicalImport + `${body}\nexport = { ${method}: () => Response.json({}) }`),
      ).toBe(true)
      expect(
        flagged(
          routePath,
          canonicalImport + `${body}\nexport const { DELETE } = { DELETE: () => Response.json({}) }`,
        ),
      ).toBe(true)
      expect(
        flagged(
          routePath,
          canonicalImport + `export async function ${method}(${helper}: () => void) { ${call} }`,
        ),
      ).toBe(true)
      expect(
        flagged(
          routePath,
          canonicalImport +
            `export async function ${method}() { const ${helper} = () => Response.json({}); ${call} }`,
        ),
      ).toBe(true)
      expect(
        flagged(
          routePath,
          canonicalImport +
            `export async function ${method}() { const obj = { get x() { ${call}; return 1 } }; return Response.json(obj) }`,
        ),
      ).toBe(true)
      expect(
        flagged(
          routePath,
          canonicalImport +
            `export async function ${method}() { const obj = { set x(_value: number) { ${call} } }; return Response.json(obj) }`,
        ),
      ).toBe(true)
      expect(
        flagged(
          routePath,
          canonicalImport +
            `export async function ${method}() { class Inner { constructor() { ${call} } }; return Response.json(Inner) }`,
        ),
      ).toBe(true)
    }
  )

  test.each([
    {
      scenario: 'a route using raw db lands in the routes set',
      file: {
        path: 'src/app/api/example/route.ts',
        src: "import { db } from '@/lib/db'\nexport async function GET() { return db.query.items.findMany() }",
      },
      expectedRoutes: ['src/app/api/example/route.ts'],
      expectedRawDbModules: [],
    },
    {
      scenario: 'an unrelated billCommand is not a tenant wrapper',
      file: {
        path: 'src/app/api/unrelated/route.ts',
        src: "import { billCommand } from './other'\nexport const POST = () => billCommand()",
      },
      expectedRoutes: ['src/app/api/unrelated/route.ts'],
      expectedRawDbModules: [],
    },
    {
      scenario: 'a tenant bill command cannot hide a direct db import',
      file: {
        path: 'src/app/api/mixed/route.ts',
        src: "import { billCommand } from '@/lib/pos/restaurant-bill'\nimport { db } from '@/lib/db'\nexport const POST = () => billCommand()",
      },
      expectedRoutes: ['src/app/api/mixed/route.ts'],
      expectedRawDbModules: [],
    },
    {
      scenario: 'a route using purchaseTransaction from @/lib/uom/purchase without raw db does not land in routes',
      file: {
        path: 'src/app/api/purchase-wrapped/route.ts',
        src: "import { purchaseTransaction } from '@/lib/uom/purchase'\nexport const POST = () => purchaseTransaction(async () => Response.json({ ok: true }))",
      },
      expectedRoutes: [],
      expectedRawDbModules: [],
    },
    {
      scenario: 'an unrelated purchaseTransaction is not a tenant wrapper',
      file: {
        path: 'src/app/api/purchase-unrelated/route.ts',
        src: "import { purchaseTransaction } from './other'\nexport const POST = () => purchaseTransaction(async () => Response.json({ ok: true }))",
      },
      expectedRoutes: ['src/app/api/purchase-unrelated/route.ts'],
      expectedRawDbModules: [],
    },
    {
      scenario: 'a wrapped route without raw db does not land in routes',
      file: {
        path: 'src/app/api/wrapped/route.ts',
        src: "import { withAuthTenant } from '@/lib/auth'\nexport const GET = withAuthTenant(async () => Response.json({ ok: true }))",
      },
      expectedRoutes: [],
      expectedRawDbModules: [],
    },
    {
      scenario: 'a non-route module calling new Pool( lands in rawDbModules',
      file: {
        path: 'src/lib/custom/worker.ts',
        src: "import { Pool } from 'pg'\nconst pool = new Pool({ connectionString: process.env.DATABASE_URL })",
      },
      expectedRoutes: [],
      expectedRawDbModules: ['src/lib/custom/worker.ts'],
    },
  ])(
    'computeInventory detects that $scenario',
    ({ file, expectedRoutes, expectedRawDbModules }) => {
      const result = computeInventory([file])
      expect(Array.from(result.routes)).toEqual(expectedRoutes)
      expect(Array.from(result.rawDbModules)).toEqual(expectedRawDbModules)
    }
  )
})
