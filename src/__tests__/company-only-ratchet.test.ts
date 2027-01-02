/** @jest-environment node */

/**
 * Station 1.9c, part C (R-C2, section 4.5): the ratchet of the company-only
 * list.
 *
 * The list of the screens a branch-limited person may not open is generated
 * from the manifest and from the fetch calls of the page files and of the
 * components and hooks they import, and committed. This ratchet proves that:
 *   1. the committed list is what the generator produces right now;
 *   2. the generator reads the requests of imported components and hooks, and
 *      tells a helper picker read from the primary data of a screen;
 *   3. every company-only route of the manifest that is not named in the
 *      explicit list below is called by a listed screen whose page renders
 *      <CompanyScopeGuard> as its wrapper, so a new company-only route can
 *      never be added without a decision and a guard;
 *   4. every listed screen exists under src/app/c and its page renders the
 *      guard as its wrapper, so a screen can never be hidden without the guard
 *      that tells the person why.
 */

import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import * as ts from 'typescript'
import { HANDLER_DISPOSITIONS } from '@/lib/branches/scope-coverage'
import {
  COMPANY_ONLY_API,
  COMPANY_ONLY_SCREENS,
  PARTLY_COMPANY_SCREENS,
} from '@/lib/navigation/company-only'

const REPO_ROOT = path.resolve(__dirname, '../..')
const PAGES_ROOT = path.join(REPO_ROOT, 'src', 'app', 'c', '[slug]')
const GENERATOR = path.join(REPO_ROOT, 'scripts', 'generate-company-only.mjs')
const GUARD_MODULE = '@/components/pospay/CompanyScopeGuard'

/**
 * The company-only route files that no fully company-only screen calls.
 *
 * A route is here for one of two reasons, and both are decisions:
 *   - it has no screen of its own (an API-only family: `bug-reports`,
 *     `cancellation-reasons`, `estimate-templates`, `print-settings`,
 *     `tenant`, `items/[id]/image`, `dealers/[id]/statement`, ...);
 *   - the screens that read it also read a route the person may use, so they
 *     stay visible and the refused action keeps its 403 (R-C7): `/items`,
 *     `/customers`, `/suppliers`, `/settings/staff`, ...
 *
 * A route that a listed screen reads as its primary data does not belong here:
 * the tests below fail when one is named.
 */
const C_ROUTES_WITHOUT_A_COMPANY_ONLY_SCREEN: readonly string[] = [
  'src/app/api/service-appointments/buffers/[itemId]/route.ts',
  // Action-only endpoints. The catalogue and annual summary are the guarded primary reads.
  'src/app/api/leave/allowances/[id]/adjustments/route.ts',
  'src/app/api/leave/types/[id]/retire/route.ts',
  'src/app/api/accounting/payment-entries/unallocated-payments/route.ts',
  'src/app/api/accounting/payment-reconciliation/unreconcile/route.ts',
  'src/app/api/activity-logs/route.ts',
  'src/app/api/ai/chat/route.ts',
  'src/app/api/ai/insights/route.ts',
  'src/app/api/ai/rewrite-bug-report/route.ts',
  'src/app/api/ai/validate-action/route.ts',
  // Audit progress polling is auxiliary to the guarded system audit screen's primary data.
  'src/app/api/audit/progress/route.ts',
  // R-C7: branch managers edit their areas on the same screen. Policy and grants stay company-only.
  'src/app/api/attendance/past-grants/route.ts',
  'src/app/api/branches/[id]/assignments/route.ts',
  'src/app/api/branches/[id]/route.ts',
  'src/app/api/branches/route.ts',
  'src/app/api/bug-reports/route.ts',
  'src/app/api/cancellation-reasons/[id]/route.ts',
  'src/app/api/cancellation-reasons/route.ts',
  'src/app/api/categories/[id]/route.ts',
  'src/app/api/categories/route.ts',
  'src/app/api/collections/[id]/files/route.ts',
  'src/app/api/commission-payouts/[id]/route.ts',
  'src/app/api/commission-payouts/options/route.ts',
  'src/app/api/commission-payouts/route.ts',
  // Station 4.4: the read of one version of a commission plan. No screen calls
  // it (the detail screen lists the versions of its plan), so it is an
  // API-only family with no screen of its own to guard.
  'src/app/api/commission-plan-versions/[id]/route.ts',
  'src/app/api/commission-rates/[id]/route.ts',
  'src/app/api/commission-rates/matrix/route.ts',
  'src/app/api/commission-rates/route.ts',
  'src/app/api/commissions/calculate/route.ts',
  'src/app/api/customers/[id]/credit/route.ts',
  // 031 T015–T018 are API-only until the customer policy controls ship in T020.
  'src/app/api/customers/[id]/credit-policy/history/route.ts',
  'src/app/api/customers/[id]/credit-policy/route.ts',
  'src/app/api/customers/[id]/route.ts',
  'src/app/api/customers/route.ts',
  'src/app/api/dealer-allocations/[id]/route.ts',
  'src/app/api/dealer-payments/[id]/confirm/route.ts',
  'src/app/api/dealer-payments/[id]/route.ts',
  'src/app/api/dealers/[id]/balance/route.ts',
  'src/app/api/estimate-templates/[id]/route.ts',
  'src/app/api/estimate-templates/route.ts',
  'src/app/api/files/folder/route.ts',
  'src/app/api/files/search/route.ts',
  'src/app/api/financing-options/[id]/route.ts',
  'src/app/api/financing-options/route.ts',
  'src/app/api/import/execute/route.ts',
  'src/app/api/import/preview/route.ts',
  'src/app/api/inspection-templates/[id]/categories/route.ts',
  'src/app/api/inspection-templates/[id]/items/route.ts',
  'src/app/api/inspection-templates/[id]/route.ts',
  'src/app/api/inspection-templates/route.ts',
  'src/app/api/insurance-assessors/[id]/route.ts',
  'src/app/api/insurance-assessors/route.ts',
  'src/app/api/insurance-companies/[id]/route.ts',
  'src/app/api/insurance-companies/route.ts',
  'src/app/api/items/[id]/compatibility/route.ts',
  'src/app/api/items/[id]/cost-history/route.ts',
  'src/app/api/items/[id]/image/route.ts',
  'src/app/api/items/[id]/route.ts',
  'src/app/api/items/[id]/supplier-costs/route.ts',
  'src/app/api/items/[id]/units/[unitId]/route.ts',
  'src/app/api/items/[id]/units/route.ts',
  'src/app/api/items/route.ts',
  'src/app/api/label-settings/route.ts',
  'src/app/api/label-templates/[id]/route.ts',
  'src/app/api/label-templates/[id]/set-default/route.ts',
  'src/app/api/label-templates/route.ts',
  'src/app/api/labor-guides/[id]/route.ts',
  'src/app/api/labor-guides/route.ts',
  'src/app/api/letter-heads/[id]/route.ts',
  'src/app/api/letter-heads/[id]/set-default/route.ts',
  'src/app/api/letter-heads/route.ts',
  'src/app/api/loyalty-programs/[id]/route.ts',
  'src/app/api/loyalty-transactions/route.ts',
  'src/app/api/modifier-groups/[id]/items/route.ts',
  'src/app/api/modifier-groups/[id]/modifiers/[modifierId]/route.ts',
  'src/app/api/modifier-groups/[id]/modifiers/route.ts',
  'src/app/api/modifier-groups/[id]/route.ts',
  'src/app/api/modifier-groups/route.ts',
  'src/app/api/notification-templates/[id]/route.ts',
  'src/app/api/notification-templates/route.ts',
  'src/app/api/pos-profiles/route.ts',
  // /settings stays visible to scoped staff. Only its company-only idle policy panel calls this API.
  'src/app/api/pos/offline/devices/[deviceId]/credit/reconcile/route.ts',
  'src/app/api/pos/offline/devices/[deviceId]/credit/route.ts',
  'src/app/api/pos/offline/settings/route.ts',
  'src/app/api/print-settings/route.ts',
  'src/app/api/print-templates/[id]/route.ts',
  'src/app/api/print-templates/[id]/set-default/route.ts',
  'src/app/api/print-templates/route.ts',
  'src/app/api/purchase-requisitions/[id]/attachments/route.ts',
  'src/app/api/recipes/[id]/ingredients/[ingredientId]/route.ts',
  'src/app/api/recipes/[id]/ingredients/route.ts',
  'src/app/api/recipes/[id]/route.ts',
  'src/app/api/recipes/route.ts',
  'src/app/api/saved-reports/[id]/route.ts',
  'src/app/api/service-type-groups/[id]/route.ts',
  'src/app/api/service-type-groups/route.ts',
  'src/app/api/service-types/[id]/route.ts',
  'src/app/api/service-types/route.ts',
  'src/app/api/supplier-quotations/[id]/attachments/route.ts',
  'src/app/api/suppliers/[id]/balance-history/route.ts',
  'src/app/api/suppliers/[id]/item-costs/route.ts',
  'src/app/api/suppliers/[id]/route.ts',
  'src/app/api/suppliers/route.ts',
  'src/app/api/tenant/route.ts',
  // /settings stays visible to scoped staff. Only its company-only service-charge policy panel calls this API (019).
  'src/app/api/tenant/service-charge/route.ts',
  'src/app/api/units-of-measure/[id]/route.ts',
  'src/app/api/units-of-measure/route.ts',
  // POSPAY #6b: revoking the sessions of a person. The staff screen that
  // offers it is partly company-only, so the action keeps its 403 for a
  // branch-limited person and no listed screen calls it.
  'src/app/api/users/[id]/revoke-sessions/route.ts',
  'src/app/api/users/[id]/route.ts',
  'src/app/api/users/[id]/scope/route.ts',
  'src/app/api/users/invites/[id]/resend/route.ts',
  'src/app/api/users/invites/route.ts',
  'src/app/api/users/route.ts',
  'src/app/api/vehicle-makes/[id]/route.ts',
  'src/app/api/vehicle-makes/route.ts',
  'src/app/api/vehicle-models/[id]/route.ts',
  'src/app/api/vehicle-models/route.ts',
  'src/app/api/vehicle-types/[id]/diagram-views/route.ts',
  'src/app/api/vehicle-types/[id]/diagram/route.ts',
  'src/app/api/vehicle-types/[id]/route.ts',
  'src/app/api/vehicle-types/route.ts',
  'src/app/api/vehicles/[id]/route.ts',
  'src/app/api/vehicles/route.ts',
  'src/app/api/warehouses/route.ts',
  'src/app/api/waste-log/route.ts',
  'src/app/api/waste-log/summary/route.ts',
]

/** The marker of a dynamic segment of a URL written in a page. */
const DYNAMIC = '\u0001'

/** The dispositions of the manifest, by route file and method. */
const ROUTE_METHODS = new Map<string, Map<string, string>>()
/** The path segments every route file of the manifest answers. */
const ROUTE_PATTERNS: { file: string; segments: string[]; staticSegments: number }[] = []

for (const [key, entry] of Object.entries(HANDLER_DISPOSITIONS)) {
  const index = key.lastIndexOf('#')
  if (index === -1) continue
  const file = key.slice(0, index)
  const method = key.slice(index + 1)
  if (!ROUTE_METHODS.has(file)) {
    ROUTE_METHODS.set(file, new Map())
    const segments = file
      .slice('src/app/api/'.length)
      .replace(/\/route\.tsx?$/, '')
      .split('/')
      .filter(Boolean)
    ROUTE_PATTERNS.push({
      file,
      segments,
      staticSegments: segments.filter((segment) => !segment.startsWith('[')).length,
    })
  }
  ROUTE_METHODS.get(file)!.set(method, entry.d)
}

/** The route file a URL answers, or null. */
function routeFileOf(url: string): string | null {
  const segments = url
    .split('?')[0]
    .replace(/^\/api\//, '')
    .split('/')
    .filter(Boolean)
  let best: string | null = null
  let bestStatic = -1
  for (const { file, segments: pattern, staticSegments } of ROUTE_PATTERNS) {
    if (pattern.length !== segments.length) continue
    const matches = pattern.every((segment, index) => {
      if (segment.startsWith('[')) return true
      return segments[index] !== DYNAMIC && segment === segments[index]
    })
    if (!matches) continue
    if (staticSegments > bestStatic) {
      best = file
      bestStatic = staticSegments
    }
  }
  return best
}

/** The URL of a fetch argument written with literals, or null. */
function literalUrlOf(expression: ts.Expression): string | null {
  const node = unwrap(expression)
  if (ts.isStringLiteralLike(node)) return node.text
  if (ts.isTemplateExpression(node)) {
    let text = node.head.text
    for (const span of node.templateSpans) text += DYNAMIC + span.literal.text
    return text
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = literalUrlOf(node.left)
    const right = literalUrlOf(node.right)
    return left === null || right === null ? null : left + right
  }
  return null
}

/** The method of a fetch, or null when it cannot be read from the options. */
function methodOf(options: ts.Expression | undefined): string | null {
  if (!options || !ts.isObjectLiteralExpression(options)) return 'GET'
  for (const property of options.properties) {
    if (!ts.isPropertyAssignment(property)) continue
    const name = property.name
    const text = ts.isIdentifier(name) || ts.isStringLiteralLike(name) ? name.text : null
    if (text !== 'method') continue
    return ts.isStringLiteralLike(property.initializer)
      ? property.initializer.text.toUpperCase()
      : null
  }
  return 'GET'
}

/** The company-only requests a node starts itself, as `METHOD url`. */
function companyOnlyRequestsIn(node: ts.Node): string[] {
  const found: string[] = []
  const visit = (current: ts.Node): void => {
    if (
      ts.isCallExpression(current) &&
      ts.isIdentifier(current.expression) &&
      current.expression.text === 'fetch'
    ) {
      const url = current.arguments[0] ? literalUrlOf(current.arguments[0]) : null
      if (url !== null && url.startsWith('/api/')) {
        const file = routeFileOf(url)
        const methods = file ? ROUTE_METHODS.get(file) : undefined
        if (methods) {
          const method = methodOf(current.arguments[1])
          // A method that cannot be read may reach any method of the route.
          const companyOnly =
            method === null
              ? [...methods.values()].some((disposition) => disposition === 'C')
              : methods.get(method) === 'C'
          if (companyOnly) found.push(`${method ?? 'any method'} ${url}`)
        }
      }
    }
    current.forEachChild(visit)
  }
  visit(node)
  return found
}

/** The functions a file declares at its top level, by name. */
function topLevelFunctions(file: ts.SourceFile): Map<string, ts.FunctionLikeDeclaration> {
  const found = new Map<string, ts.FunctionLikeDeclaration>()
  for (const statement of file.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name) {
      found.set(statement.name.text, statement)
      continue
    }
    if (!ts.isVariableStatement(statement)) continue
    for (const declarator of statement.declarationList.declarations) {
      const initializer = declarator.initializer
      if (
        ts.isIdentifier(declarator.name) &&
        initializer &&
        (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer))
      ) {
        found.set(declarator.name.text, initializer)
      }
    }
  }
  return found
}

/** The names of the functions a node calls. */
function calledNames(node: ts.Node): string[] {
  const names: string[] = []
  const visit = (current: ts.Node): void => {
    if (ts.isCallExpression(current) && ts.isIdentifier(current.expression)) {
      names.push(current.expression.text)
    }
    current.forEachChild(visit)
  }
  visit(node)
  return names
}

/**
 * The company-only requests a component starts, following the calls it makes
 * to the functions of its own file: a request moved into a helper the
 * component calls runs outside the guarded JSX just the same.
 */
function companyOnlyRequestsStartedBy(
  component: ts.FunctionLikeDeclaration,
  helpers: Map<string, ts.FunctionLikeDeclaration>,
): string[] {
  const found = companyOnlyRequestsIn(component)
  const queue = calledNames(component)
  const seen = new Set<string>()
  while (queue.length > 0) {
    const name = queue.pop()!
    if (seen.has(name)) continue
    seen.add(name)
    const helper = helpers.get(name)
    if (!helper) continue
    found.push(...companyOnlyRequestsIn(helper))
    queue.push(...calledNames(helper))
  }
  return found
}

/** The route files of the manifest that carry at least one C handler. */
function companyOnlyRouteFiles(): string[] {
  const files = new Set<string>()
  for (const [key, entry] of Object.entries(HANDLER_DISPOSITIONS)) {
    if (entry.d !== 'C') continue
    files.add(key.split('#')[0])
  }
  return [...files].sort()
}

interface Generated {
  screens: string[]
  api: string[]
  partly: string[]
  /** The primary company-only routes of each listed screen. */
  routesByScreen: Record<string, string[]>
  /** Every screen whose primary data reads a route. */
  primaryCallers: Record<string, string[]>
}

/** What the generator produces right now. */
function generated(): Generated {
  const output = execFileSync(process.execPath, [GENERATOR, '--print'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  })
  return JSON.parse(output) as Generated
}

function pageSource(screen: string): string {
  return fs.readFileSync(path.join(PAGES_ROOT, screen, 'page.tsx'), 'utf8')
}

function unwrap(expression: ts.Expression): ts.Expression {
  let current = expression
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isNonNullExpression(current)
  ) {
    current = current.expression
  }
  return current
}

function isJsx(node: ts.Node): node is ts.JsxElement | ts.JsxSelfClosingElement | ts.JsxFragment {
  return ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)
}

/** True when the node is <GuardName>…</GuardName> with something inside it. */
function isGuardWrapper(node: ts.Node, guardName: string): boolean {
  if (!ts.isJsxElement(node)) return false
  if (!ts.isIdentifier(node.openingElement.tagName)) return false
  if (node.openingElement.tagName.text !== guardName) return false
  return node.children.some((child) => !ts.isJsxText(child) || child.text.trim() !== '')
}

/** The function the default export of a page renders from. */
function defaultExportComponent(file: ts.SourceFile): ts.FunctionLikeDeclaration | null {
  const declarationOf = (name: string): ts.FunctionLikeDeclaration | null => {
    for (const statement of file.statements) {
      if (ts.isFunctionDeclaration(statement) && statement.name?.text === name) return statement
      if (ts.isVariableStatement(statement)) {
        for (const declarator of statement.declarationList.declarations) {
          if (ts.isIdentifier(declarator.name) && declarator.name.text === name) {
            const initializer = declarator.initializer
            if (initializer && (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer))) {
              return initializer
            }
          }
        }
      }
    }
    return null
  }

  for (const statement of file.statements) {
    if (ts.isFunctionDeclaration(statement)) {
      const modifiers = ts.canHaveModifiers(statement) ? ts.getModifiers(statement) : undefined
      const isDefault = modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.DefaultKeyword)
      if (isDefault) return statement
      continue
    }
    if (!ts.isExportAssignment(statement)) continue
    const expression = unwrap(statement.expression)
    if (ts.isArrowFunction(expression) || ts.isFunctionExpression(expression)) return expression
    if (ts.isIdentifier(expression)) return declarationOf(expression.text)
  }
  return null
}

/** What a component returns, not what functions declared inside it return. */
function returnedExpressions(component: ts.FunctionLikeDeclaration): ts.Expression[] {
  const body = component.body
  if (!body) return []
  // An arrow function with a concise body returns its body.
  if (!ts.isBlock(body)) return [body]

  const returns: ts.Expression[] = []
  const visit = (node: ts.Node): void => {
    if (node !== component && ts.isFunctionLike(node)) return
    if (ts.isReturnStatement(node)) {
      if (node.expression) returns.push(node.expression)
      return
    }
    node.forEachChild(visit)
  }
  visit(body)
  return returns
}

/**
 * True when the default export of a page renders <CompanyScopeGuard> as the
 * wrapper of what it returns: the name is imported from the guard module, and
 * every JSX the component returns has the guard element at its root with
 * children. An import, a comment, a name or a guard that wraps nothing is not
 * a wrapper.
 *
 * The component that renders the guard makes no company-only request of its
 * own: a request it starts in an effect runs outside the guarded JSX, so it
 * would be made for a branch-limited person too. The functions of the same
 * file it calls are read with it, so moving a request into a helper the
 * component calls does not put it behind the guard.
 */
function pageRendersScopeGuard(source: string, fileName = 'page.tsx'): boolean {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)

  let guardName: string | null = null
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement)) continue
    if (!ts.isStringLiteral(statement.moduleSpecifier)) continue
    if (statement.moduleSpecifier.text !== GUARD_MODULE) continue
    const bindings = statement.importClause?.namedBindings
    if (!bindings || !ts.isNamedImports(bindings)) continue
    for (const element of bindings.elements) {
      if ((element.propertyName ?? element.name).text === 'CompanyScopeGuard') {
        guardName = element.name.text
      }
    }
  }
  if (!guardName) return false

  const component = defaultExportComponent(file)
  if (!component) return false
  if (companyOnlyRequestsStartedBy(component, topLevelFunctions(file)).length > 0) return false

  let guarded = 0
  for (const returned of returnedExpressions(component)) {
    const expression = unwrap(returned)
    // `return null` renders nothing and needs no guard.
    if (expression.kind === ts.SyntaxKind.NullKeyword) continue
    if (!isJsx(expression)) return false
    if (!isGuardWrapper(expression, guardName)) return false
    guarded += 1
  }
  return guarded > 0
}

describe('Station 1.9c part C: the company-only list is generated and complete', () => {
  it('the committed screens and routes are what the generator produces', () => {
    const now = generated()

    expect([...COMPANY_ONLY_SCREENS]).toEqual(now.screens)
    expect([...COMPANY_ONLY_API]).toEqual(now.api)
    expect([...PARTLY_COMPANY_SCREENS]).toEqual(now.partly)
  })

  it('the generator lists at least one screen and one route', () => {
    expect(COMPANY_ONLY_SCREENS.length).toBeGreaterThan(0)
    expect(COMPANY_ONLY_API.length).toBeGreaterThan(0)
  })

  it('the generator reads the requests of the components and hooks a page imports', () => {
    const now = generated()

    // The page mounts <NotificationLogTable />, which requests the logs.
    expect(now.screens).toContain('/settings/notifications/logs')
    expect(now.routesByScreen['/settings/notifications/logs']).toContain(
      'src/app/api/notification-logs/route.ts',
    )
  })

  it('the guarded role screen reads the owner picker and leave grant endpoints', () => {
    expect(generated().routesByScreen['/settings/role-permissions']).toEqual(expect.arrayContaining([
      'src/app/api/attendance/policy/route.ts', 'src/app/api/leave/approval-grants/route.ts',
    ]))
  })

  it('shares attendance settings with branch managers without opening the company APIs', () => {
    expect(generated().partly).toContain('/attendance/settings')
    expect(companyOnlyRouteFiles()).toEqual(expect.arrayContaining([
      'src/app/api/attendance/past-grants/route.ts', 'src/app/api/attendance/policy/route.ts',
    ]))
  })

  it('a helper picker read does not downgrade a screen whose primary data is company-only', () => {
    const now = generated()

    // The form loads the accounts and the cost centers and saves a journal
    // entry; the customer search is a helper read of the party picker.
    expect(pageSource('/accounting/journal-entries/new')).toContain('/api/customers')
    expect(now.screens).toContain('/accounting/journal-entries/new')
    expect(now.partly).not.toContain('/accounting/journal-entries/new')
    expect(now.routesByScreen['/accounting/journal-entries/new']).toEqual(
      expect.arrayContaining([
        'src/app/api/accounting/accounts/route.ts',
        'src/app/api/accounting/cost-centers/route.ts',
        'src/app/api/accounting/journal-entries/route.ts',
      ]),
    )
    expect(now.routesByScreen['/accounting/journal-entries/new']).not.toContain(
      'src/app/api/customers/route.ts',
    )
  })

  it('a panel attached to a company-only record does not downgrade the screen', () => {
    const now = generated()

    // The dealer and the import record are company-only; the documents panel
    // of each record reads a route the person may use.
    expect(now.screens).toContain('/dealership/dealers/[id]')
    expect(now.screens).toContain('/dealership/imports/[id]')
    expect(now.partly).not.toContain('/dealership/dealers/[id]')
    expect(now.partly).not.toContain('/dealership/imports/[id]')

    expect(now.routesByScreen['/dealership/dealers/[id]']).toEqual(
      expect.arrayContaining([
        'src/app/api/dealers/[id]/route.ts',
        'src/app/api/dealers/[id]/statement/route.ts',
        'src/app/api/dealer-allocations/route.ts',
        'src/app/api/dealer-payments/route.ts',
      ]),
    )
    expect(now.routesByScreen['/dealership/dealers/[id]']).not.toContain(
      'src/app/api/vehicle-documents/route.ts',
    )
    expect(now.routesByScreen['/dealership/imports/[id]']).toContain(
      'src/app/api/vehicle-imports/[id]/route.ts',
    )
    expect(now.routesByScreen['/dealership/imports/[id]']).not.toContain(
      'src/app/api/vehicle-documents/route.ts',
    )
  })

  it('every company-only route outside the explicit list is read by a guarded screen', () => {
    const now = generated()
    const explicit = new Set(C_ROUTES_WITHOUT_A_COMPANY_ONLY_SCREEN)
    const behindGuarded = new Set<string>()
    for (const screen of COMPANY_ONLY_SCREENS) {
      if (!pageRendersScopeGuard(pageSource(screen), `${screen}/page.tsx`)) continue
      for (const route of now.routesByScreen[screen] ?? []) behindGuarded.add(route)
    }

    const unguarded = companyOnlyRouteFiles().filter(
      (file) => !explicit.has(file) && !behindGuarded.has(file),
    )
    expect(unguarded).toEqual([])
  })

  it('every company-only route is behind a listed screen or named in the explicit list', () => {
    const manifestFiles = companyOnlyRouteFiles()
    const behind = new Set(COMPANY_ONLY_API)
    const explicit = new Set(C_ROUTES_WITHOUT_A_COMPANY_ONLY_SCREEN)

    const unclassified = manifestFiles.filter((file) => !behind.has(file) && !explicit.has(file))
    expect(unclassified).toEqual([])

    // The explicit list only names company-only routes nothing listed calls.
    const stale = C_ROUTES_WITHOUT_A_COMPANY_ONLY_SCREEN.filter(
      (file) => !manifestFiles.includes(file) || behind.has(file)
    )
    expect(stale).toEqual([])
  })

  it('COMPANY_ONLY_API only names company-only routes', () => {
    const manifestFiles = new Set(companyOnlyRouteFiles())
    const notCompanyOnly = COMPANY_ONLY_API.filter((file) => !manifestFiles.has(file))
    expect(notCompanyOnly).toEqual([])
  })

  it('every listed screen exists under src/app/c', () => {
    const missing = COMPANY_ONLY_SCREENS.filter(
      (screen) => !fs.existsSync(path.join(PAGES_ROOT, screen, 'page.tsx'))
    )
    expect(missing).toEqual([])
  })

  it('the page of every listed screen renders the guard as its wrapper', () => {
    const unguarded = COMPANY_ONLY_SCREENS.filter(
      (screen) => !pageRendersScopeGuard(pageSource(screen), `${screen}/page.tsx`)
    )
    expect(unguarded).toEqual([])
  })

  it('no listed screen is also a partly company-only screen', () => {
    const overlap = COMPANY_ONLY_SCREENS.filter((screen) => PARTLY_COMPANY_SCREENS.includes(screen))
    expect(overlap).toEqual([])
  })
})

describe('Station 1.9c part C: the guard check reads the render path, not the text', () => {
  const IMPORT = "import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'\n"

  it('accepts a page that returns the guard as the wrapper of its content', () => {
    expect(
      pageRendersScopeGuard(
        `${IMPORT}
function Inner() { return <div>ledger</div> }
export default function Page() {
  return (
    <CompanyScopeGuard>
      <Inner />
    </CompanyScopeGuard>
  )
}`,
      ),
    ).toBe(true)
  })

  it('accepts a page whose default export is a named component', () => {
    expect(
      pageRendersScopeGuard(
        `${IMPORT}
const Page = () => (
  <CompanyScopeGuard>
    <div>ledger</div>
  </CompanyScopeGuard>
)
export default Page`,
      ),
    ).toBe(true)
  })

  it('rejects a page that only imports the guard', () => {
    expect(
      pageRendersScopeGuard(`${IMPORT}export default function Page() { return <div>ledger</div> }`),
    ).toBe(false)
  })

  it('rejects a page that only mentions the guard in a comment', () => {
    expect(
      pageRendersScopeGuard(
        "export default function Page() {\n  // <CompanyScopeGuard> wraps this one day\n  return <div>ledger</div>\n}",
      ),
    ).toBe(false)
  })

  it('rejects a page that renders the guard next to the content instead of around it', () => {
    expect(
      pageRendersScopeGuard(
        `${IMPORT}export default function Page() {
  return (
    <div>
      <CompanyScopeGuard>
        <span>rule</span>
      </CompanyScopeGuard>
      <div>ledger</div>
    </div>
  )
}`,
      ),
    ).toBe(false)
  })

  it('rejects a guard that wraps nothing', () => {
    expect(
      pageRendersScopeGuard(`${IMPORT}export default function Page() { return <CompanyScopeGuard /> }`),
    ).toBe(false)
  })

  it('rejects a page that returns the content before the guard', () => {
    expect(
      pageRendersScopeGuard(
        `${IMPORT}export default function Page({ ready }: { ready: boolean }) {
  if (!ready) return <div>loading</div>
  return (
    <CompanyScopeGuard>
      <div>ledger</div>
    </CompanyScopeGuard>
  )
}`,
      ),
    ).toBe(false)
  })

  it('rejects a page that starts a company-only request in the component that renders the guard', () => {
    expect(
      pageRendersScopeGuard(
        `${IMPORT}export default function Page() {
  useEffect(() => {
    void fetch('/api/accounting/accounts?all=true')
  }, [])
  return (
    <CompanyScopeGuard>
      <div>ledger</div>
    </CompanyScopeGuard>
  )
}`,
      ),
    ).toBe(false)
  })

  it('rejects a page whose outer component writes a company-only record', () => {
    expect(
      pageRendersScopeGuard(
        `${IMPORT}export default function Page() {
  useEffect(() => {
    void fetch('/api/accounting/journal-entries', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
  }, [])
  return (
    <CompanyScopeGuard>
      <div>ledger</div>
    </CompanyScopeGuard>
  )
}`,
      ),
    ).toBe(false)
  })

  it('accepts a page whose outer component reads a route the person may use', () => {
    expect(
      pageRendersScopeGuard(
        `${IMPORT}export default function Page() {
  useEffect(() => {
    void fetch('/api/tenant')
  }, [])
  return (
    <CompanyScopeGuard>
      <div>ledger</div>
    </CompanyScopeGuard>
  )
}`,
      ),
    ).toBe(true)
  })

  it('rejects a company-only request the outer component starts through a helper of the same file', () => {
    expect(
      pageRendersScopeGuard(
        `${IMPORT}function loadAccounts() {
  return fetch('/api/accounting/accounts?all=true')
}
export default function Page() {
  useEffect(() => {
    void loadAccounts()
  }, [])
  return (
    <CompanyScopeGuard>
      <div>ledger</div>
    </CompanyScopeGuard>
  )
}`,
      ),
    ).toBe(false)
  })

  it('rejects a company-only request a helper reaches through another helper of the same file', () => {
    expect(
      pageRendersScopeGuard(
        `${IMPORT}const readLedger = () => fetch('/api/accounting/accounts?all=true')
function loadLedger() {
  return readLedger()
}
export default function Page() {
  useEffect(() => {
    void loadLedger()
  }, [])
  return (
    <CompanyScopeGuard>
      <div>ledger</div>
    </CompanyScopeGuard>
  )
}`,
      ),
    ).toBe(false)
  })

  it('accepts a helper of the same file that reads a route the person may use', () => {
    expect(
      pageRendersScopeGuard(
        `${IMPORT}function loadTenant() {
  return fetch('/api/tenant')
}
export default function Page() {
  useEffect(() => {
    void loadTenant()
  }, [])
  return (
    <CompanyScopeGuard>
      <div>ledger</div>
    </CompanyScopeGuard>
  )
}`,
      ),
    ).toBe(true)
  })

  it('rejects a name of the same shape that is not the guard module', () => {
    expect(
      pageRendersScopeGuard(
        "function CompanyScopeGuard({ children }: { children: React.ReactNode }) { return <>{children}</> }\nexport default function Page() { return <CompanyScopeGuard><div>ledger</div></CompanyScopeGuard> }",
      ),
    ).toBe(false)
  })
})
