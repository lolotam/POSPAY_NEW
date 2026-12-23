/** @jest-environment node */

/**
 * Station 1.9b.ii (B18): static check of every publish call site of the
 * mandatory branch-bound entity types (13 branch-stamped types + kitchen-order
 * and warehouse-stock). Every call site must pass `branchIds`.
 *
 * Station 1.9c.i (QA-041, R-D2): `item` joins that list. Its operational
 * publish sites must pass `branchIds`; the company-only handlers that edit the
 * catalogue publish without one, and the exemption list below names exactly
 * them.
 *
 * Review round 2 (M4 finding 6, Carbon finding 5): two gaps were closed.
 *
 * 1. A call site whose entity type is not a string literal used to be checked
 *    only inside `SHARED_PUBLISHERS`, so `POST /api/comments` and
 *    `DELETE /api/comments/[id]` published branch-bound events without
 *    `branchIds` and the ratchet stayed green. Every call with a computed
 *    entity type is now checked, whatever the file.
 * 2. `branchIds: []` and an expression that can evaluate to an empty array
 *    were accepted, although B17 drops such an event for every scoped
 *    listener: the call site silently stops the live update of the screens it
 *    is supposed to refresh. A branch-bound type must now pass a `branchIds`
 *    the scanner can prove is not empty.
 */

import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'

import { HANDLER_DISPOSITIONS } from '@/lib/branches/scope-coverage'

const REPO_ROOT = path.resolve(__dirname, '../../../..')
const SRC_ROOT = path.join(REPO_ROOT, 'src')

const MANDATORY_BRANCH_ENTITY_TYPES = new Set([
  'service-appointment',
  // 13 branch-stamped types
  'sale',
  'held-sale',
  'pos-shift',
  'pos-closing',
  'work-order',
  'appointment',
  'purchase',
  'purchase-order',
  'stock-transfer',
  'stock-movement',
  'restaurant-order',
  'pos-profile',
  'warehouse',
  // 2 mandatory child types
  'kitchen-order',
  'warehouse-stock',
  // Station 1.9c.i (QA-041, OD-D2 option 1): `item` is master data every branch
  // shares, but its events are published by operations that know their branch.
  'item',
])

/**
 * The company-only handlers that publish an `item` event without `branchIds`
 * (station 1.9c.i, R-D2).
 *
 * An `item` event without `branchIds` is dropped for every scoped connection
 * (B17, fail closed). That is the wanted answer for the master-data edits of
 * the company-only handlers: a branch-limited person may not change the
 * catalogue, so no screen they use stops updating. The audit runner publishes
 * no `item` event at all (its `entityType: 'item'` fields are audit findings,
 * not publishes), so it needs no entry here.
 *
 * Every key is `<file>#<METHOD>`, the key of `HANDLER_DISPOSITIONS`; the test
 * below proves that each of them is disposition C.
 */
const ITEM_EXEMPT_HANDLERS: ReadonlySet<string> = new Set([
  'src/app/api/items/route.ts#POST',
  'src/app/api/items/[id]/route.ts#PUT',
  'src/app/api/items/[id]/route.ts#DELETE',
  'src/app/api/items/[id]/units/route.ts#PUT',
  'src/app/api/items/[id]/units/[unitId]/route.ts#DELETE',
  'src/app/api/items/[id]/image/route.ts#POST',
  'src/app/api/items/[id]/image/route.ts#DELETE',
  'src/app/api/items/[id]/compatibility/route.ts#POST',
  'src/app/api/items/[id]/compatibility/route.ts#DELETE',
  'src/app/api/items/bulk-price-update/route.ts#POST',
])

/**
 * The publishes of a computed entity type that are company-wide on purpose
 * (Codex review P2 of station 1.9c.i).
 *
 * A computed entity type may name any type, `item` included, so the check of
 * an empty `branchIds` has to reach it as well: an operational publisher that
 * passes `item` through a variable would otherwise slip past the ratchet while
 * its event is dropped for every scoped listener (B17). The two sites below
 * publish a bulk job that spans every branch of the company, and their empty
 * `branchIds` is the wanted answer.
 *
 * Every key is `<file>#<fn>`; the test below proves that each of them is a
 * computed publish site the scanner refused, so the list cannot rot.
 */
const COMPANY_WIDE_COMPUTED_PUBLISHES: ReadonlySet<string> = new Set([
  'src/lib/import-export/run-import-job.ts#logAndBroadcast',
  'src/app/api/export/route.ts#logAndBroadcast',
])

const HTTP_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'])

interface MissingBranchIdsSite {
  file: string
  fn: string
  entityType: string
  line: number
  /** Why the site is refused: no branchIds at all, or a branchIds that can be empty. */
  problem: 'missing' | 'possibly-empty'
}

/** A publish site of `item` that carries no `branchIds` (station 1.9c.i, R-D2). */
interface ItemSiteWithoutBranchIds {
  file: string
  line: number
  /** `<file>#<METHOD>` of the exported handler the site sits in, or null. */
  handlerKey: string | null
}

interface ScanResult {
  totalMandatory: number
  totalVariable: number
  missing: MissingBranchIdsSite[]
  /** Every `item` site without `branchIds`, exempt or not. */
  itemSitesWithoutBranchIds: ItemSiteWithoutBranchIds[]
  /** The computed publish sites refused for an empty `branchIds` and allowed by name. */
  companyWideComputed: MissingBranchIdsSite[]
}

/** The exported handlers of a file, with the range of their declaration. */
interface HandlerRange {
  method: string
  start: number
  end: number
}

function exportedHandlerRanges(sf: ts.SourceFile): HandlerRange[] {
  const ranges: HandlerRange[] = []

  const visit = (node: ts.Node) => {
    const exported =
      ts.canHaveModifiers(node) &&
      (ts.getModifiers(node) ?? []).some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)

    if (exported && ts.isFunctionDeclaration(node) && node.name && HTTP_METHODS.has(node.name.text)) {
      ranges.push({ method: node.name.text, start: node.getStart(sf), end: node.getEnd() })
    } else if (exported && ts.isVariableStatement(node)) {
      for (const declaration of node.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && HTTP_METHODS.has(declaration.name.text)) {
          ranges.push({ method: declaration.name.text, start: node.getStart(sf), end: node.getEnd() })
        }
      }
    }

    ts.forEachChild(node, visit)
  }

  visit(sf)
  return ranges
}

/** The manifest key of the innermost exported handler around a position. */
function handlerKeyAt(rel: string, ranges: HandlerRange[], position: number): string | null {
  const enclosing = ranges
    .filter((range) => range.start <= position && position <= range.end)
    .sort((a, b) => a.end - a.start - (b.end - b.start))[0]

  return enclosing ? `${rel}#${enclosing.method}` : null
}

function collectSourceFiles(dir: string): string[] {
  const results: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '.next' || entry.name === '__tests__') continue
      results.push(...collectSourceFiles(full))
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name) && !/\.(test|spec)\.(ts|tsx)$/.test(entry.name)) {
      results.push(full)
    }
  }
  return results
}

/**
 * The initializer of the declaration of a name in the same file, if it has one.
 */
function declarationOf(name: string, sf: ts.SourceFile): ts.Expression | undefined {
  let found: ts.Expression | undefined
  const visit = (node: ts.Node) => {
    if (found) return
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name) {
      found = node.initializer
      return
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return found
}

/**
 * The `branchIds` property of the options argument, when the scanner can see
 * it: an object literal with a `branchIds` property, or a spread or an
 * identifier that resolves to such an object.
 */
function branchIdsOf(expr: ts.Expression | undefined, sf: ts.SourceFile, depth = 0): ts.Expression | undefined {
  if (!expr || depth > 5) return undefined

  if (ts.isObjectLiteralExpression(expr)) {
    for (const prop of expr.properties) {
      if (ts.isPropertyAssignment(prop) && prop.name.getText(sf) === 'branchIds') return prop.initializer
      if (ts.isShorthandPropertyAssignment(prop) && prop.name.getText(sf) === 'branchIds') return prop.name
      if (ts.isSpreadAssignment(prop)) {
        const inner = branchIdsOf(prop.expression, sf, depth + 1)
        if (inner) return inner
      }
    }
    return undefined
  }

  if (ts.isIdentifier(expr)) {
    const declared = declarationOf(expr.text, sf)
    if (!declared) return undefined
    return branchIdsOf(declared, sf, depth + 1)
  }

  return undefined
}

/**
 * True when the value of `branchIds` can evaluate to an empty array or to no
 * value at all, which B17 turns into an event every scoped listener drops.
 *
 * The scanner only refuses what it can prove: an empty array literal, an
 * `undefined` or `null` branch of a conditional, and an identifier that
 * resolves to one of them. A spread or a call is not provable either way and
 * is left to review.
 */
function canBeEmpty(expr: ts.Expression | undefined, sf: ts.SourceFile, depth = 0): boolean {
  if (!expr || depth > 5) return false

  if (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr) || ts.isNonNullExpression(expr)) {
    return canBeEmpty(expr.expression, sf, depth + 1)
  }

  if (ts.isArrayLiteralExpression(expr)) return expr.elements.length === 0

  if (expr.kind === ts.SyntaxKind.NullKeyword) return true
  if (ts.isIdentifier(expr) && expr.text === 'undefined') return true

  if (ts.isIdentifier(expr)) {
    const declared = declarationOf(expr.text, sf)
    if (!declared) return false
    return canBeEmpty(declared, sf, depth + 1)
  }

  if (ts.isConditionalExpression(expr)) {
    return canBeEmpty(expr.whenTrue, sf, depth + 1) || canBeEmpty(expr.whenFalse, sf, depth + 1)
  }

  return false
}

/**
 * Scans one source file for the publish call sites it has to check.
 *
 * @param rel - The path of the file, as it is reported
 * @param content - The source of the file
 */
function scanSource(rel: string, content: string): ScanResult {
  const result: ScanResult = {
    totalMandatory: 0,
    totalVariable: 0,
    missing: [],
    itemSitesWithoutBranchIds: [],
    companyWideComputed: [],
  }

  if (
    !content.includes('logAndBroadcast') &&
    !content.includes('broadcastChange') &&
    !content.includes('notifyDataChange')
  ) {
    return result
  }

  const sf = ts.createSourceFile(rel, content, ts.ScriptTarget.Latest, true)
  const handlerRanges = exportedHandlerRanges(sf)

  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const fn = node.expression.text
      if (fn === 'logAndBroadcast' || fn === 'broadcastChange' || fn === 'notifyDataChange') {
        const entityArg = node.arguments[1]
        const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1
        const optionsIndex = fn === 'logAndBroadcast' ? 4 : 5
        const optionsArg = node.arguments[optionsIndex]

        // A computed entity type may name a branch-bound type, so the call
        // has to carry branchIds whatever the file is.
        const isLiteral = entityArg !== undefined && ts.isStringLiteralLike(entityArg)
        const entityTypes = isLiteral ? [(entityArg as ts.StringLiteralLike).text] : []
        const mandatory = entityTypes.filter((type) => MANDATORY_BRANCH_ENTITY_TYPES.has(type))

        if (!isLiteral) result.totalVariable += 1
        if (mandatory.length > 0) result.totalMandatory += 1
        if (!isLiteral || mandatory.length > 0) {
          const branchIdsExpr = fn === 'notifyDataChange'
            ? node.arguments[5]
            : branchIdsOf(optionsArg, sf)

          // Codex review P2: a computed entity type may name a branch-bound
          // type (`item` included), so the empty-branchIds check applies to it
          // exactly as it does to a literal one.
          const mayBeBranchBound = !isLiteral || mandatory.length > 0

          let problem: MissingBranchIdsSite['problem'] | null = null
          if (!branchIdsExpr) problem = 'missing'
          else if (mayBeBranchBound && canBeEmpty(branchIdsExpr, sf)) problem = 'possibly-empty'

          if (problem) {
            const handlerKey = handlerKeyAt(rel, handlerRanges, node.getStart(sf))
            const isItem = isLiteral && (entityArg as ts.StringLiteralLike).text === 'item'

            if (isItem && problem === 'missing') {
              result.itemSitesWithoutBranchIds.push({ file: rel, line, handlerKey })
            }

            // Station 1.9c.i (R-D2): a company-only handler may publish an
            // `item` event without `branchIds`; every other site is an offender.
            const exempt =
              isItem && problem === 'missing' && handlerKey !== null && ITEM_EXEMPT_HANDLERS.has(handlerKey)

            // Codex review P2: an intended company-wide publish of a computed
            // entity type is allowed by name only; nothing else escapes.
            const companyWide =
              !isLiteral && problem === 'possibly-empty' && COMPANY_WIDE_COMPUTED_PUBLISHES.has(`${rel}#${fn}`)

            const site: MissingBranchIdsSite = {
              file: rel,
              fn,
              entityType: isLiteral ? mandatory.join(',') : '<computed>',
              line,
              problem,
            }

            if (companyWide) {
              result.companyWideComputed.push(site)
            } else if (!exempt) {
              result.missing.push(site)
            }
          }
        }
      }
    }
    ts.forEachChild(node, visit)
  }

  visit(sf)
  return result
}

function findCallSites(): ScanResult {
  const total: ScanResult = {
    totalMandatory: 0,
    totalVariable: 0,
    missing: [],
    itemSitesWithoutBranchIds: [],
    companyWideComputed: [],
  }

  for (const filePath of collectSourceFiles(SRC_ROOT)) {
    const rel = path.relative(REPO_ROOT, filePath).replace(/\\/g, '/')
    if (rel === 'src/lib/websocket/broadcast.ts' || rel === 'src/lib/websocket/server.ts') continue

    const scan = scanSource(rel, fs.readFileSync(filePath, 'utf8'))
    total.totalMandatory += scan.totalMandatory
    total.totalVariable += scan.totalVariable
    total.missing.push(...scan.missing)
    total.itemSitesWithoutBranchIds.push(...scan.itemSitesWithoutBranchIds)
    total.companyWideComputed.push(...scan.companyWideComputed)
  }

  return total
}

describe('Station 1.9b.ii (B18): mandatory branch-bound broadcast call sites', () => {
  const scan = findCallSites()

  it('finds every static publish site of the 16 mandatory entity types', () => {
    expect(scan.totalMandatory).toBeGreaterThanOrEqual(157)
  })

  it('every publish site of the mandatory entity types passes branchIds (B18)', () => {
    expect(scan.missing.filter((site) => site.problem === 'missing' && site.entityType !== '<computed>')).toEqual([])
  })

  it('every publish site with a computed entity type passes branchIds (B18)', () => {
    expect(scan.missing.filter((site) => site.entityType === '<computed>')).toEqual([])
  })

  it('no publish site of a branch-bound type passes a branchIds that can be empty (B18)', () => {
    expect(scan.missing.filter((site) => site.problem === 'possibly-empty')).toEqual([])
  })
})

describe('Station 1.9b.ii (B18): the scanner refuses the call sites that drop the scoped event', () => {
  const source = (body: string) => `
    declare function logAndBroadcast(
      tenantId: string,
      entityType: string,
      action: string,
      id: string,
      options?: Record<string, unknown>,
      data?: Record<string, unknown>,
    ): void
    export function publish(tenantId: string, entityType: string, branchId: string | null) {
      ${body}
    }
  `

  it('refuses a computed entity type that publishes without branchIds', () => {
    const scan = scanSource('synthetic.ts', source("logAndBroadcast(tenantId, entityType, 'updated', 'id')"))

    expect(scan.totalVariable).toBe(1)
    expect(scan.missing).toEqual([
      { file: 'synthetic.ts', fn: 'logAndBroadcast', entityType: '<computed>', line: 11, problem: 'missing' },
    ])
  })

  it('accepts a computed entity type that publishes with branchIds', () => {
    const scan = scanSource(
      'synthetic.ts',
      source("logAndBroadcast(tenantId, entityType, 'updated', 'id', { branchIds: [branchId] })"),
    )

    expect(scan.totalVariable).toBe(1)
    expect(scan.missing).toEqual([])
  })

  it('refuses an empty branchIds of a branch-bound type', () => {
    const scan = scanSource(
      'synthetic.ts',
      source("logAndBroadcast(tenantId, 'sale', 'updated', 'id', { branchIds: [] })"),
    )

    expect(scan.totalMandatory).toBe(1)
    expect(scan.missing.map((site) => site.problem)).toEqual(['possibly-empty'])
  })

  it('refuses a branchIds of a branch-bound type that can be empty', () => {
    const conditional = scanSource(
      'synthetic.ts',
      source("logAndBroadcast(tenantId, 'sale', 'updated', 'id', { branchIds: branchId ? [branchId] : [] })"),
    )
    const noValue = scanSource(
      'synthetic.ts',
      source("logAndBroadcast(tenantId, 'work-order', 'updated', 'id', { branchIds: branchId ? [branchId] : undefined })"),
    )
    const identifier = scanSource(
      'synthetic.ts',
      source('const ids: string[] = []\nlogAndBroadcast(tenantId, \'purchase\', \'updated\', \'id\', { branchIds: ids })'),
    )

    expect(conditional.missing.map((site) => site.problem)).toEqual(['possibly-empty'])
    expect(noValue.missing.map((site) => site.problem)).toEqual(['possibly-empty'])
    expect(identifier.missing.map((site) => site.problem)).toEqual(['possibly-empty'])
  })

  it('refuses an empty branchIds of a computed entity type that may be item (Codex review P2)', () => {
    const literal = scanSource(
      'synthetic.ts',
      source("logAndBroadcast(tenantId, entityType, 'updated', 'id', { branchIds: [] })"),
    )
    const identifier = scanSource(
      'synthetic.ts',
      source('const ids: string[] = []\nlogAndBroadcast(tenantId, entityType, \'updated\', \'id\', { branchIds: ids })'),
    )
    const conditional = scanSource(
      'synthetic.ts',
      source("logAndBroadcast(tenantId, entityType, 'updated', 'id', { branchIds: branchId ? [branchId] : [] })"),
    )

    // A computed entity type may be `item`, so the empty branchIds is refused
    // exactly as it is for the literal `item`.
    expect(literal.totalVariable).toBe(1)
    expect(literal.missing.map((site) => site.problem)).toEqual(['possibly-empty'])
    expect(literal.missing[0].entityType).toBe('<computed>')
    expect(identifier.missing.map((site) => site.problem)).toEqual(['possibly-empty'])
    expect(conditional.missing.map((site) => site.problem)).toEqual(['possibly-empty'])
  })

  it('allows an intended company-wide publish of a computed entity type by name only (Codex review P2)', () => {
    const body = source("logAndBroadcast(tenantId, entityType, 'updated', 'id', { branchIds: [] })")
    const allowed = scanSource('src/app/api/export/route.ts', body)
    const other = scanSource('src/app/api/some-other-route/route.ts', body)

    expect(allowed.missing).toEqual([])
    expect(allowed.companyWideComputed.map((site) => site.problem)).toEqual(['possibly-empty'])

    // The same call in a file the allowlist does not name stays an offender.
    expect(other.companyWideComputed).toEqual([])
    expect(other.missing.map((site) => site.problem)).toEqual(['possibly-empty'])
  })

  it('accepts a branchIds of a branch-bound type that cannot be empty', () => {
    const literal = scanSource(
      'synthetic.ts',
      source("logAndBroadcast(tenantId, 'sale', 'updated', 'id', { branchIds: [branchId] })"),
    )
    const identifier = scanSource(
      'synthetic.ts',
      source('const ids = [branchId]\nlogAndBroadcast(tenantId, \'purchase\', \'updated\', \'id\', { branchIds: ids })'),
    )

    expect(literal.missing).toEqual([])
    expect(identifier.missing).toEqual([])
  })
})

/**
 * The attachment routes whose validator does not answer the branch of the
 * parent.
 *
 * The shared attachment handler publishes for the entity type its route
 * configures, and an event of a branch entity type without `branchIds` is
 * dropped for every scoped listener (B17). A route whose validator refuses a
 * scoped person before the parent is read (disposition C) never publishes to a
 * scoped listener, so it needs no branch; every other route must answer the
 * branch of the parent.
 */
function attachmentValidatorsWithoutBranch(): string[] {
  const offenders: string[] = []

  for (const filePath of collectSourceFiles(SRC_ROOT)) {
    const content = fs.readFileSync(filePath, 'utf8')
    if (!content.includes('createAttachmentHandler(')) continue

    const rel = path.relative(REPO_ROOT, filePath).replace(/\\/g, '/')
    const sf = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true)

    const visit = (node: ts.Node) => {
      if (
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'createAttachmentHandler' &&
        node.arguments[0] &&
        ts.isObjectLiteralExpression(node.arguments[0])
      ) {
        const config = node.arguments[0]
        const validator = config.properties.find(
          (prop) => ts.isPropertyAssignment(prop) && prop.name.getText(sf) === 'validateEntity'
        )

        if (validator) {
          let refusesScoped = false
          let answersBranch = false

          const walk = (inner: ts.Node) => {
            if (
              ts.isCallExpression(inner) &&
              ts.isIdentifier(inner.expression) &&
              inner.expression.text === 'requireCompanyScreen'
            ) {
              refusesScoped = true
            }
            if (
              ts.isReturnStatement(inner) &&
              inner.expression &&
              ts.isObjectLiteralExpression(inner.expression) &&
              inner.expression.properties.some(
                (prop) =>
                  (ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop)) &&
                  prop.name.getText(sf) === 'branchId'
              )
            ) {
              answersBranch = true
            }
            ts.forEachChild(inner, walk)
          }
          walk(validator)

          if (!refusesScoped && !answersBranch) offenders.push(rel)
        }
      }
      ts.forEachChild(node, visit)
    }

    visit(sf)
  }

  return offenders
}

describe('Station 1.9b.ii (B16): attachment validators answer the branch of the parent', () => {
  it('every attachment route a scoped person may reach answers the branch of the parent', () => {
    expect(attachmentValidatorsWithoutBranch()).toEqual([])
  })
})

describe('Codex review P2: the computed publish sites that may name item', () => {
  const scan = findCallSites()

  it('no computed publish site of the repository passes a branchIds that can be empty', () => {
    expect(
      scan.missing.filter((site) => site.entityType === '<computed>' && site.problem === 'possibly-empty'),
    ).toEqual([])
  })

  it('the allowlist names exactly the computed publish sites that publish company-wide with an empty branchIds', () => {
    const keys = [...new Set(scan.companyWideComputed.map((site) => `${site.file}#${site.fn}`))].sort()

    // Every allowlisted key is a site the scanner really refused: a stale entry fails here.
    expect(keys).toEqual([...COMPANY_WIDE_COMPUTED_PUBLISHES].sort())
    expect(scan.companyWideComputed.filter((site) => site.problem !== 'possibly-empty')).toEqual([])
  })
})

describe('Station 1.9c.i (R-D2): the publish sites of item', () => {
  const scan = findCallSites()

  it('every operational item publish site passes branchIds (R-D2)', () => {
    expect(scan.missing.filter((site) => site.entityType === 'item')).toEqual([])
  })

  it('the exemption list is exactly the company-only handlers that publish an item event without branchIds (R-D2)', () => {
    const sites = scan.itemSitesWithoutBranchIds

    // No `item` event without `branchIds` may sit outside an exported handler
    // of a route: the audit runner publishes none, and a site in a helper of a
    // route would have to name its handler to be exempt.
    expect(sites.filter((site) => site.handlerKey === null)).toEqual([])
    expect(sites.filter((site) => !site.file.startsWith('src/app/api/'))).toEqual([])

    const handlers = [...new Set(sites.map((site) => site.handlerKey as string))].sort()
    expect(handlers).toEqual([...ITEM_EXEMPT_HANDLERS].sort())

    // Every exempted handler is company-only in the manifest: a scoped person
    // never reaches it, so the event it publishes can never reach one.
    expect(handlers.filter((key) => HANDLER_DISPOSITIONS[key]?.d !== 'C')).toEqual([])
  })
})
