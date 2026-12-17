/** @jest-environment node */

/**
 * Station 1.9a — Static ratchets and coverage gate consistency (K2, K10):
 * 8. Every `set_config('app.tenant_id'` in src/ production files and in test files
 *    that touch the five money tables also sets `app.branch_ids` (or uses `withTenant`).
 * 9. Gate consistency for `src/lib/branches/scope-coverage.ts` and money-table writers.
 */

import fs from 'node:fs'
import path from 'node:path'
import { getTableName } from 'drizzle-orm'
import { DOCUMENT_SERIES } from '@/lib/db/document-number'
import {
  BRANCH_CHILD_TABLES,
  BRANCH_STAMPED_TABLES,
  HANDLER_DISPOSITIONS,
  NON_RLS_BRANCH_TABLES,
  PRIVILEGED_DB_REASONS,
  RLS_BRANCH_TABLES,
  SCOPE_AWARE_LIBRARIES,
  SCOPED_MODE_AVAILABLE,
  SYSTEM_PATH_ALLOWLIST,
  UNFILTERED_READ_ALLOWLIST,
} from '@/lib/branches/scope-coverage'
import {
  enumerateHandlers,
  exportedMethodNames,
  functionBodyOf,
  stripComments,
  unenumeratedHandlerExports,
  type EnumeratedHandler,
} from '@/lib/branches/handler-enumeration'
import ts from 'typescript'

const REPO_ROOT = path.resolve(__dirname, '../..')
const SRC_ROOT = path.join(REPO_ROOT, 'src')

const MONEY_TABLE_IDENTIFIERS = [
  'sales',
  'payments',
  'refunds',
  'pos_opening_entries',
  'pos_closing_entries',
  'posOpeningEntries',
  'posClosingEntries',
] as const

const MONEY_SCHEMA_SYMBOLS = [
  'sales',
  'payments',
  'refunds',
  'posOpeningEntries',
  'posClosingEntries',
] as const

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.mjs'])

/**
 * The reads of the request body a company-only handler may not run before its
 * guard (rule 7).
 *
 * Review round 3 (finding 5): the old expression only knew `request.json(`
 * and `.formData(`, so `req.json(`, `request.text(` and
 * `request.arrayBuffer(` were invisible. The receiver has to look like a
 * request here, so `NextResponse.json(` and the bytes of an uploaded file
 * are not read as a body read.
 */
const BODY_READ_PATTERN =
  /\bvalidateBody\s*\(|\b(?:req|request)\s*\.\s*(?:json|formData|text|arrayBuffer)\s*\(|\.\s*formData\s*\(/

/** The writes to the database a company-only handler may not run before its guard. */
const WRITE_PATTERN = /\b(?:db|tx|rawDb|trx|client)\s*\.\s*(?:insert|update|delete)\s*\(/

/** The entity types whose events a scoped listener only receives with `branchIds` (B18). */
const MANDATORY_BRANCH_ENTITY_TYPES = new Set([
  'service-appointment',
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
  'kitchen-order',
  'warehouse-stock',
])

function collectAllFiles(dir: string): string[] {
  const results: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '.next') continue
      results.push(...collectAllFiles(full))
    } else if (entry.isFile() && SOURCE_EXTENSIONS.has(path.extname(entry.name))) {
      results.push(full)
    }
  }
  return results
}

function isTestFile(relPath: string): boolean {
  return relPath.includes('/__tests__/') || /\.(test|spec)\.(ts|tsx|js|mjs)$/.test(relPath)
}

function countOccurrences(text: string, pattern: RegExp): number {
  return text.match(pattern)?.length ?? 0
}

function touchesMoneyTables(content: string): boolean {
  return MONEY_TABLE_IDENTIFIERS.some((ident) =>
    new RegExp(`\\b${ident}\\b`).test(content)
  )
}

function collectApiRoutesWritingMoneyTables(): string[] {
  const apiDir = path.join(SRC_ROOT, 'app', 'api')
  const writers: string[] = []

  for (const filePath of collectAllFiles(apiDir)) {
    const relPath = path.relative(REPO_ROOT, filePath).replace(/\\/g, '/')
    if (isTestFile(relPath)) continue

    const content = fs.readFileSync(filePath, 'utf8')
    const writesMoney = MONEY_SCHEMA_SYMBOLS.some((sym) =>
      new RegExp(`\\.(insert|update|delete)\\(\\s*${sym}\\b`).test(content)
    )
    if (writesMoney) writers.push(relPath)
  }

  return writers.sort()
}

describe('Station 1.9a: branch scope ratchets (K2) and gate consistency (K10)', () => {
  // ==================== 8. RATCHET ====================

  describe('8. set_config(app.tenant_id) ratchet', () => {
    const allSrcFiles = collectAllFiles(SRC_ROOT)
    const setTenantPattern = /set_config\s*\(\s*['"]app\.tenant_id['"]/gi
    const setBranchPattern = /set_config\s*\(\s*['"]app\.branch_ids['"]/gi
    // The existence of the branch setting is asked with a pattern that keeps
    // no state: a global pattern remembers where its last match was, so the
    // next file would be searched from there.
    const setBranchExists = /set_config\s*\(\s*['"]app\.branch_ids['"]/i

    it('every non-test file in src/ that calls set_config(app.tenant_id) also sets app.branch_ids', () => {
      const violations: string[] = []

      for (const filePath of allSrcFiles) {
        const relPath = path.relative(REPO_ROOT, filePath).replace(/\\/g, '/')
        if (isTestFile(relPath)) continue

        const content = fs.readFileSync(filePath, 'utf8')
        const tenantSetters = countOccurrences(content, setTenantPattern)
        if (tenantSetters === 0) continue

        const branchSetters = countOccurrences(content, setBranchPattern)
        if (branchSetters < tenantSetters) {
          violations.push(
            `${relPath}: ${tenantSetters} set_config('app.tenant_id') call(s) vs ${branchSetters} set_config('app.branch_ids') call(s)`
          )
        }
      }

      expect(violations).toEqual([])
    })

    it('every test file in src/ that touches the five money tables and calls set_config(app.tenant_id) also sets app.branch_ids or uses withTenant', () => {
      const violations: string[] = []

      for (const filePath of allSrcFiles) {
        const relPath = path.relative(REPO_ROOT, filePath).replace(/\\/g, '/')
        if (!isTestFile(relPath)) continue
        // Self-reference in this ratchet test
        if (relPath === 'src/__tests__/branch-scope-ratchet.test.ts') continue

        const content = fs.readFileSync(filePath, 'utf8')
        if (!touchesMoneyTables(content)) continue

        const tenantSetters = countOccurrences(content, setTenantPattern)
        if (tenantSetters === 0) continue

        const setsBranchIds = setBranchExists.test(content)
        const usesWithTenant = /\bwithTenant(?:Transaction)?\s*\(/.test(content)
        if (!setsBranchIds && !usesWithTenant) {
          violations.push(relPath)
        }
      }

      expect(violations).toEqual([])
    })
  })

  // ==================== 9. GATE CONSISTENCY ====================

  describe('9. scope-coverage.ts gate consistency', () => {
    it('contains only existing files on disk in SYSTEM_PATH_ALLOWLIST and UNFILTERED_READ_ALLOWLIST', () => {
      const allListed = [...SYSTEM_PATH_ALLOWLIST, ...UNFILTERED_READ_ALLOWLIST]
      const missing = allListed.filter((rel) => !fs.existsSync(path.join(REPO_ROOT, rel)))
      expect(missing).toEqual([])
    })

    it('agrees with eslint-rules/no-system-tenant-in-app.js on src/app/** system paths', () => {
      const ruleSource = fs.readFileSync(
        path.join(REPO_ROOT, 'eslint-rules', 'no-system-tenant-in-app.js'),
        'utf8'
      )
      const ruleAppPaths = [...ruleSource.matchAll(/'(src\/app\/[^']+)'/g)]
        .map((m) => m[1])
        .sort()
      const coverageAppPaths = SYSTEM_PATH_ALLOWLIST.filter((p) => p.startsWith('src/app/')).sort()

      expect(coverageAppPaths).toEqual(ruleAppPaths)
    })

    it('every non-test file in src/ calling systemTenant() appears in SYSTEM_PATH_ALLOWLIST', () => {
      const missing: string[] = []
      for (const filePath of collectAllFiles(SRC_ROOT)) {
        const relPath = path.relative(REPO_ROOT, filePath).replace(/\\/g, '/')
        if (isTestFile(relPath)) continue
        if (relPath === 'src/lib/db/system-tenant.ts' || relPath === 'src/lib/branches/scope-coverage.ts') {
          continue
        }
        const content = fs.readFileSync(filePath, 'utf8')
        if (content.includes('systemTenant(') && !SYSTEM_PATH_ALLOWLIST.includes(relPath)) {
          missing.push(relPath)
        }
      }
      expect(missing).toEqual([])
    })


    it('every route file under src/app/api writing to the five money tables is registered in branch-writers-ratchet.test.ts', () => {
      const ratchetSource = fs.readFileSync(
        path.join(REPO_ROOT, 'src', '__tests__', 'branch-writers-ratchet.test.ts'),
        'utf8'
      )
      const moneyWriterRoutes = collectApiRoutesWritingMoneyTables()
      expect(moneyWriterRoutes.length).toBeGreaterThan(0)

      const missingFromRatchet = moneyWriterRoutes.filter((route) => !ratchetSource.includes(route))
      expect(missingFromRatchet).toEqual([])
    })
  })
})

/**
 * Station 1.9b, section 4.5: the manifest of the handlers and the rules that
 * prove it.
 */
describe('Station 1.9b: handler manifest ratchet (section 4.5)', () => {
  const branchTables = new Set<string>([...BRANCH_STAMPED_TABLES, ...BRANCH_CHILD_TABLES])
  const handlers: EnumeratedHandler[] = enumerateHandlers(REPO_ROOT, branchTables)
  const byKey = new Map(handlers.map((handler) => [handler.key, handler]))

  /**
   * The markers a disposition requires in the closure of its handler.
   *
   * The spec lists `visibleRow` for D and P only. Station 1.9a already ships
   * writes that check the branch with `visibleRow` (the two POS shift routes),
   * and a W detail hides a warehouse-derived row with the same call, so W and B
   * accept it too: it is the same kind of check, a row of another branch is not
   * visible to the person.
   */
  const MARKERS_BY_DISPOSITION: Record<string, readonly string[]> = {
    F: ['branchFilter', 'branchFilterAny', 'resolveBranchFilter'],
    D: ['visibleRow'],
    P: [
      'visibleRow',
      'branchFilter',
      'branchFilterAny',
      'assertRowFoundInScope',
      'assertRowInScope',
      'documentInScope',
      'assertDocumentInScope',
    ],
    W: ['warehouseBranchFilter', 'requireBranchAccess', 'visibleRow'],
    B: [
      'requireBranchAccess',
      'requireAnyBranchAccess',
      'assertRowInScope',
      'assertRowFoundInScope',
      'visibleRow',
    ],
    C: ['requireCompanyScope', 'requireCompanyScreen'],
    T: [],
  }

  /** The files of the manifest, read once. */
  const fileCache = new Map<string, string>()
  function readFile(relPath: string): string {
    const cached = fileCache.get(relPath)
    if (cached !== undefined) return cached
    const content = fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8')
    fileCache.set(relPath, content)
    return content
  }

  /** True when the file imports a reader of a scope-aware library. */
  function importsScopeAwareLibrary(relPath: string): boolean {
    const content = readFile(relPath)
    return SCOPE_AWARE_LIBRARIES.some((module) => content.includes(`from '${module}'`))
  }

  /** The number of arguments of every call of a function in a file. */
  function callArgumentCounts(content: string, name: string): number[] {
    const counts: number[] = []
    const pattern = new RegExp(`\\b${name}\\s*\\(`, 'g')
    let match: RegExpExecArray | null
    while ((match = pattern.exec(content)) !== null) {
      let depth = 0
      let commas = 0
      let seenArgument = false
      let index = match.index + match[0].length - 1
      for (; index < content.length; index += 1) {
        const char = content[index]
        if (char === '(' || char === '[' || char === '{') depth += 1
        else if (char === ')' || char === ']' || char === '}') {
          depth -= 1
          if (depth === 0) break
        } else if (char === ',' && depth === 1) {
          commas += 1
          seenArgument = true
        } else if (depth === 1 && !/\s/.test(char)) {
          seenArgument = true
        }
      }
      counts.push(seenArgument ? commas + 1 : 0)
    }
    return counts
  }

  it('1. every enumerated handler has a manifest entry and every entry names a handler that exists', () => {
    // Round 1 (Carbon finding 1): the entry is required for EVERY person
    // handler, not only for the handlers that touch a branch-stamped or a
    // child table. A handler whose closure names no branch table used to be
    // invisible to this rule, so a whole family could stay open to a scoped
    // person without the ratchet noticing.
    const missing = handlers
      .filter((handler) => !HANDLER_DISPOSITIONS[handler.key])
      .map((handler) => handler.key)
    const stale = Object.keys(HANDLER_DISPOSITIONS).filter((key) => !byKey.has(key))

    expect(missing).toEqual([])
    expect(stale).toEqual([])
  })

  it('1a. no exported handler of a person route escapes the enumeration', () => {
    // The enumeration parses the export shapes it knows (a declared function,
    // an arrow function, a re-export and, since review round 3 finding 5, a
    // destructuring export). A handler exported in any other shape would never
    // reach rule 1, so the raw source is read a second time and every exported
    // HTTP method has to be in the enumerated list.
    expect(unenumeratedHandlerExports(REPO_ROOT, handlers)).toEqual([])
  })

  it('1a-bis. the naive reader sees a destructuring export (review round 3, finding 5)', () => {
    // `export const { GET, POST } = handlers` names its methods inside the
    // braces: the reader of rule 1a used to stop at the first `=` of a
    // single name and never saw them.
    expect(exportedMethodNames('export const { GET, POST } = handlers')).toEqual(['GET', 'POST'])
    expect(exportedMethodNames('export const { GET: read } = handlers')).toEqual([])
    expect(exportedMethodNames('export const { POST as PUT } = handlers')).toEqual(['PUT'])
  })

  it('2. the closure of a handler names a marker of the kind its disposition requires', () => {
    const violations: string[] = []

    for (const [key, entry] of Object.entries(HANDLER_DISPOSITIONS)) {
      const handler = byKey.get(key)
      if (!handler) continue

      const required = MARKERS_BY_DISPOSITION[entry.d]
      if (!required) {
        violations.push(`${key}: unknown disposition "${entry.d}"`)
        continue
      }

      if (entry.d === 'T') {
        if (!entry.reason || entry.reason.trim().length === 0) {
          violations.push(`${key}: a T disposition needs a written reason`)
        }
        continue
      }

      const hasMarker = required.some((marker) => handler.markers.includes(marker))
      // A handler that filters inside a library passes the scope to it (B5).
      const passesScopeToLibrary =
        entry.d !== 'C' &&
        handler.markers.includes('scopeOf') &&
        importsScopeAwareLibrary(handler.file)

      if (!hasMarker && !passesScopeToLibrary) {
        violations.push(`${key}: disposition ${entry.d} needs one of ${required.join(', ')}`)
      }
    }

    expect(violations).toEqual([])
  })

  it('6. a handler that opens a purpose branch declares it in the manifest', () => {
    // Review round 1 (M4 finding 2): a handler may step over its own branch
    // filter for one declared purpose (OD-7). Rule 2 only asks for a marker in
    // the closure, so such a bypass would stay invisible while the handler
    // answers rows the disposition says it filters. A bypass has to be written
    // in the manifest.
    const violations: string[] = []

    for (const [key, entry] of Object.entries(HANDLER_DISPOSITIONS)) {
      const handler = byKey.get(key)
      if (!handler) continue

      const opensPurpose = /purpose\s*===\s*['"][a-z-]+['"]/.test(handler.closure)
      if (opensPurpose && !(entry.reason && entry.reason.trim().length > 0)) {
        violations.push(`${key}: a purpose branch needs a written reason in the manifest`)
      }
    }

    expect(violations).toEqual([])
  })

  it('3. no call of resolveBranchFilter with three arguments', () => {
    const violations: string[] = []

    for (const filePath of collectAllFiles(SRC_ROOT)) {
      const relPath = path.relative(REPO_ROOT, filePath).replace(/\\/g, '/')
      if (isTestFile(relPath)) continue
      if (relPath === 'src/lib/branches/report-filter.ts') continue

      const counts = callArgumentCounts(fs.readFileSync(filePath, 'utf8'), 'resolveBranchFilter')
      if (counts.some((count) => count === 3)) {
        violations.push(`${relPath}: resolveBranchFilter called with three arguments`)
      }
    }

    expect(violations).toEqual([])
  })

  it('4. no manifest file imports the privileged db without a reason', () => {
    const violations: string[] = []
    const files = new Set(Object.keys(HANDLER_DISPOSITIONS).map((key) => key.split('#')[0]))

    for (const relPath of files) {
      const content = readFile(relPath)
      const importsPrivilegedDb = /import\s*\{[^}]*\bdb\b[^}]*\}\s*from\s*['"]@\/lib\/db['"]/.test(content)
      if (importsPrivilegedDb && !PRIVILEGED_DB_REASONS[relPath]) {
        violations.push(relPath)
      }
    }

    expect(violations).toEqual([])
  })

  it('5. UNFILTERED_READ_ALLOWLIST is empty', () => {
    expect([...UNFILTERED_READ_ALLOWLIST]).toEqual([])
  })

  it('B29: RLS_BRANCH_TABLES and NON_RLS_BRANCH_TABLES cleanly partition BRANCH_STAMPED_TABLES', () => {
    const rlsSet = new Set(RLS_BRANCH_TABLES)
    const nonRlsKeys = Object.keys(NON_RLS_BRANCH_TABLES)
    const nonRlsSet = new Set(nonRlsKeys)

    // Disjoint
    const overlap = nonRlsKeys.filter((k) => rlsSet.has(k))
    expect(overlap).toEqual([])

    // Every NON_RLS entry has a non-empty reason
    for (const [table, reason] of Object.entries(NON_RLS_BRANCH_TABLES)) {
      expect(reason.trim().length).toBeGreaterThan(0)
      expect(nonRlsSet.has(table)).toBe(true)
    }

    // Union equals BRANCH_STAMPED_TABLES
    const union = [...RLS_BRANCH_TABLES, ...nonRlsKeys].sort()
    expect(union).toEqual([...BRANCH_STAMPED_TABLES].sort())
  })

  /**
   * The factory that builds a delegated handler, with its source.
   *
   * A route that does not declare its handler but re-exports one built by a
   * library (`export const POST = handler.POST`) has no body of its own: the
   * code that reads the request lives in the library, so the closure of the
   * handler cannot prove where the guard runs. The factory is resolved through
   * the import of the route file, and its source is checked instead.
   */
  function delegatedFactory(
    relPath: string,
    method: string
  ): { factory: string; source: string } | null {
    const source = stripComments(readFile(relPath))
    const delegated = new RegExp(
      `export\\s+const\\s+${method}\\s*=\\s*([A-Za-z_$][\\w$]*)\\s*\\.\\s*${method}\\b`
    ).exec(source)
    if (!delegated) return null

    const built = new RegExp(
      `(?:const|let|var)\\s+${delegated[1]}\\s*=\\s*([A-Za-z_$][\\w$]*)\\s*\\(`
    ).exec(source)
    if (!built) return null
    const factory = built[1]

    const imported = new RegExp(
      `import\\s*\\{[^}]*\\b${factory}\\b[^}]*\\}\\s*from\\s*['"]([^'"]+)['"]`
    ).exec(source)
    if (!imported) return null

    const spec = imported[1]
    const base = spec.startsWith('@/')
      ? path.join(SRC_ROOT, spec.slice(2))
      : path.resolve(path.dirname(path.join(REPO_ROOT, relPath)), spec)
    for (const candidate of [`${base}.ts`, path.join(base, 'index.ts')]) {
      if (fs.existsSync(candidate)) {
        return { factory, source: stripComments(fs.readFileSync(candidate, 'utf8')) }
      }
    }
    return null
  }

  /**
   * The violations of a delegated C handler, read from the body of its own
   * method inside the factory.
   *
   * Review round 3 (finding 5): the check used to compare positions in the
   * whole factory file. `requireCompanyScreen` lives in the helper
   * `refuseCompanyOnly` above the methods, so the guard always looked like
   * it ran first, even when a method had lost its `if (options.companyOnly)`
   * branch and read the body of a person it was going to refuse.
   */
  function delegatedViolations(
    key: string,
    delegated: { factory: string; source: string },
    method: string
  ): string[] {
    const violations: string[] = []

    if (!/\brequireCompanyScreen\s*\(/.test(delegated.source)) {
      violations.push(`${key}: the factory ${delegated.factory} names no requireCompanyScreen call`)
      return violations
    }

    const body = functionBodyOf(delegated.source, method)
    if (!body) {
      violations.push(`${key}: the factory ${delegated.factory} declares no ${method} function to check`)
      return violations
    }

    // The early refusal of the method: the company-only switch of the factory
    // or a direct call of the guard inside the method.
    const early =
      /\boptions\.companyOnly\b/.exec(body) ?? /\brequireCompanyScreen\s*\(/.exec(body)
    if (!early) {
      violations.push(
        `${key}: the ${method} of ${delegated.factory} never refuses a company-only caller before it reads the request`
      )
      return violations
    }

    const bodyRead = BODY_READ_PATTERN.exec(body)
    if (bodyRead && bodyRead.index < early.index) {
      violations.push(
        `${key}: the ${method} of ${delegated.factory} reads the request body before refusing a company-only caller`
      )
    }

    const write = WRITE_PATTERN.exec(body)
    if (write && write.index < early.index) {
      violations.push(
        `${key}: the ${method} of ${delegated.factory} writes to the database before refusing a company-only caller`
      )
    }

    return violations
  }

  it('7. every C handler calls requireCompanyScreen before any body read and before any DB write', () => {
    // Review round 2b: a company-only screen refuses a branch-limited person
    // before the request is parsed and before anything is written, so a
    // malformed body and a write can never be reached by a scoped person.
    const violations: string[] = []

    for (const [key, entry] of Object.entries(HANDLER_DISPOSITIONS)) {
      if (entry.d !== 'C') continue
      const handler = byKey.get(key)
      if (!handler) continue

      const guard = /\brequireCompanyScreen\s*\(/.exec(handler.closure)
      if (!guard) {
        violations.push(`${key}: the closure names no requireCompanyScreen call`)
        continue
      }

      const bodyRead = BODY_READ_PATTERN.exec(handler.closure)
      if (bodyRead && bodyRead.index < guard.index) {
        violations.push(`${key}: requireCompanyScreen runs after the request body is read`)
      }

      const write = WRITE_PATTERN.exec(handler.closure)
      if (write && write.index < guard.index) {
        violations.push(`${key}: requireCompanyScreen runs after a database write`)
      }

      // A delegated handler (`export const POST = handler.POST`): the body of
      // the handler lives in a library, so the library is checked too. The
      // route has to switch the early refusal on, otherwise the library reads
      // the body, the query string and the storage quota of a person it is
      // going to refuse.
      const delegated = delegatedFactory(handler.file, handler.method)
      if (delegated) {
        if (!/companyOnly\s*:\s*true/.test(stripComments(readFile(handler.file)))) {
          violations.push(
            `${key}: a delegated C handler must build its handler with companyOnly: true`
          )
        }

        violations.push(...delegatedViolations(key, delegated, handler.method))
      }
    }

    expect(violations).toEqual([])
  })

  it('7-bis. the delegated check reads the body of the method, not the whole factory file (review round 3, finding 5)', () => {
    // The guard lives in the helper above the method, exactly like in
    // src/lib/api/attachment-handler.ts. A method that lost its company-only
    // branch reads the body of a person it is going to refuse, and the old
    // file-wide comparison could not see it.
    const factory = (postBody: string) => `
      import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
      async function refuseCompanyOnly(session) {
        await withTenant(session, async () => { requireCompanyScreen(scopeOf(session)) })
      }
      export function createAttachmentHandler(options) {
        async function POST(request) {
          ${postBody}
        }
        return { POST }
      }
    `

    const withoutBranch = delegatedViolations(
      'src/app/api/x/[id]/attachments/route.ts#POST',
      { factory: 'createAttachmentHandler', source: factory('const form = await request.formData()') },
      'POST'
    )
    expect(withoutBranch).toEqual([
      'src/app/api/x/[id]/attachments/route.ts#POST: the POST of createAttachmentHandler never refuses a company-only caller before it reads the request',
    ])

    const bodyBeforeBranch = delegatedViolations(
      'src/app/api/x/[id]/attachments/route.ts#POST',
      {
        factory: 'createAttachmentHandler',
        source: factory(
          'const form = await request.formData()\nif (options.companyOnly) { await refuseCompanyOnly(session) }'
        ),
      },
      'POST'
    )
    expect(bodyBeforeBranch).toEqual([
      'src/app/api/x/[id]/attachments/route.ts#POST: the POST of createAttachmentHandler reads the request body before refusing a company-only caller',
    ])

    const guarded = delegatedViolations(
      'src/app/api/x/[id]/attachments/route.ts#POST',
      {
        factory: 'createAttachmentHandler',
        source: factory(
          'if (options.companyOnly) { const refusal = await refuseCompanyOnly(session); if (refusal) return refusal }\nconst form = await request.formData()'
        ),
      },
      'POST'
    )
    expect(guarded).toEqual([])
  })

  it('7-ter. the body read is seen whatever the request is called (review round 3, finding 5)', () => {
    expect(BODY_READ_PATTERN.test('const body = await req.json()')).toBe(true)
    expect(BODY_READ_PATTERN.test('const text = await request.text()')).toBe(true)
    expect(BODY_READ_PATTERN.test('const bytes = await request.arrayBuffer()')).toBe(true)
    expect(BODY_READ_PATTERN.test('const parsed = await validateBody(request, schema)')).toBe(true)
    // A response builder and the bytes of an uploaded file are not a body read.
    expect(BODY_READ_PATTERN.test('return NextResponse.json({ ok: true })')).toBe(false)
    expect(BODY_READ_PATTERN.test('const bytes = await file.arrayBuffer()')).toBe(false)
  })
  it('B31(d): no nextDocumentNumber DOCUMENT_SERIES points at an RLS branch table', () => {
    const toSnake = (s: string) => s.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`)
    const rlsSqlTables = new Set(RLS_BRANCH_TABLES.map(toSnake))

    const violations: string[] = []
    for (const [seriesName, series] of Object.entries(DOCUMENT_SERIES)) {
      const tableName = getTableName(series.table)
      if (rlsSqlTables.has(tableName)) {
        violations.push(`${seriesName} -> ${tableName}`)
      }
    }

    expect(violations).toEqual([])
  })

  /**
   * The publish call sites of a mandatory branch-bound entity type whose
   * options carry no `branchIds` at all (B18).
   *
   * This is the part of the scanner of
   * `src/lib/websocket/__tests__/broadcast-call-sites.test.ts` that cannot
   * produce a false positive: a call whose options argument is an identifier
   * or a spread is left to that suite, which resolves them.
   */
  function broadcastSitesWithoutBranchIds(): string[] {
    const offenders: string[] = []

    for (const filePath of collectAllFiles(SRC_ROOT)) {
      const relPath = path.relative(REPO_ROOT, filePath).replace(/\\/g, '/')
      if (isTestFile(relPath)) continue
      if (relPath === 'src/lib/websocket/broadcast.ts' || relPath === 'src/lib/websocket/server.ts') continue

      const content = fs.readFileSync(filePath, 'utf8')
      if (!content.includes('logAndBroadcast') && !content.includes('broadcastChange')) continue

      const sf = ts.createSourceFile(relPath, content, ts.ScriptTarget.Latest, true)
      const visit = (node: ts.Node) => {
        if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
          const fn = node.expression.text
          if (fn === 'logAndBroadcast' || fn === 'broadcastChange') {
            const entityArg = node.arguments[1]
            if (entityArg && ts.isStringLiteralLike(entityArg) && MANDATORY_BRANCH_ENTITY_TYPES.has(entityArg.text)) {
              const optionsArg = node.arguments[fn === 'logAndBroadcast' ? 4 : 5]
              const carriesBranchIds =
                optionsArg !== undefined &&
                ts.isObjectLiteralExpression(optionsArg) &&
                optionsArg.properties.some(
                  (prop) =>
                    (ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop)) &&
                    prop.name.getText(sf) === 'branchIds'
                )
              if (!carriesBranchIds) {
                const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1
                offenders.push(`${relPath}:${line} ${fn}(${entityArg.text})`)
              }
            }
          }
        }
        ts.forEachChild(node, visit)
      }
      visit(sf)
    }

    return offenders
  }

  it('B31: SCOPED_MODE_AVAILABLE equals the conjunction of the coverage proofs, both ways', () => {
    // B31: the flag may be true only if (a) the manifest rules of 4.5 pass,
    // (b) UNFILTERED_READ_ALLOWLIST is empty, (c) a RESTRICTIVE
    // branch_scope_policy exists on exactly RLS_BRANCH_TABLES, (d) no
    // nextDocumentNumber series points at an RLS table and (e) the realtime
    // call-site check of part ii passes. The assertion is an equality, so a
    // proof that breaks turns the flag false and a flag that is flipped
    // without its proofs fails here.
    const toSnake = (s: string) => s.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`)

    // (a) the manifest rules of 4.5.
    const missingEntries = handlers
      .filter((handler) => !HANDLER_DISPOSITIONS[handler.key])
      .map((handler) => handler.key)
    const staleEntries = Object.keys(HANDLER_DISPOSITIONS).filter((key) => !byKey.has(key))
    const markerViolations: string[] = []
    for (const [key, entry] of Object.entries(HANDLER_DISPOSITIONS)) {
      const handler = byKey.get(key)
      if (!handler) continue
      const required = MARKERS_BY_DISPOSITION[entry.d]
      if (!required) {
        markerViolations.push(`${key}: unknown disposition "${entry.d}"`)
        continue
      }
      if (entry.d === 'T') {
        if (!entry.reason || entry.reason.trim().length === 0) {
          markerViolations.push(`${key}: a T disposition needs a written reason`)
        }
        continue
      }
      const hasMarker = required.some((marker) => handler.markers.includes(marker))
      const passesScopeToLibrary =
        entry.d !== 'C' && handler.markers.includes('scopeOf') && importsScopeAwareLibrary(handler.file)
      if (!hasMarker && !passesScopeToLibrary) {
        markerViolations.push(`${key}: disposition ${entry.d} needs one of ${required.join(', ')}`)
      }
    }
    const threeArgumentCalls: string[] = []
    for (const filePath of collectAllFiles(SRC_ROOT)) {
      const relPath = path.relative(REPO_ROOT, filePath).replace(/\\/g, '/')
      if (isTestFile(relPath)) continue
      if (relPath === 'src/lib/branches/report-filter.ts') continue
      const counts = callArgumentCounts(fs.readFileSync(filePath, 'utf8'), 'resolveBranchFilter')
      if (counts.some((count) => count === 3)) threeArgumentCalls.push(relPath)
    }
    const privilegedViolations: string[] = []
    const manifestFiles = new Set(Object.keys(HANDLER_DISPOSITIONS).map((key) => key.split('#')[0]))
    for (const relPath of manifestFiles) {
      const content = readFile(relPath)
      const importsPrivilegedDb = /import\s*\{[^}]*\bdb\b[^}]*\}\s*from\s*['"]@\/lib\/db['"]/.test(content)
      if (importsPrivilegedDb && !PRIVILEGED_DB_REASONS[relPath]) privilegedViolations.push(relPath)
    }

    const a =
      missingEntries.length === 0 &&
      staleEntries.length === 0 &&
      markerViolations.length === 0 &&
      threeArgumentCalls.length === 0 &&
      privilegedViolations.length === 0 &&
      unenumeratedHandlerExports(REPO_ROOT, handlers).length === 0

    // (b) the read allowlist.
    const b = UNFILTERED_READ_ALLOWLIST.length === 0

    // (c) the RESTRICTIVE branch policies of the journaled migrations, and the
    // PGlite catalog test that proves them against the live catalog.
    const policyTables = new Set<string>()
    const drizzleDir = path.join(REPO_ROOT, 'drizzle')
    for (const file of fs.readdirSync(drizzleDir).filter((name) => /^\d{4}_.*\.sql$/.test(name))) {
      const sql = fs.readFileSync(path.join(drizzleDir, file), 'utf8')
      for (const match of sql.matchAll(
        /CREATE\s+POLICY\s+"?branch_scope_policy"?\s+ON\s+(?:public\.)?"?([a-z0-9_]+)"?\s+AS\s+RESTRICTIVE/gi
      )) {
        policyTables.add(match[1])
      }
    }
    const expectedPolicies = new Set(RLS_BRANCH_TABLES.map(toSnake))
    const catalogTest = path.join(
      REPO_ROOT,
      'src',
      'lib',
      'db',
      '__tests__',
      'migration-0150-branch-rls.pglite.test.ts'
    )
    const c =
      policyTables.size === expectedPolicies.size &&
      [...expectedPolicies].every((table) => policyTables.has(table)) &&
      fs.existsSync(catalogTest) &&
      /branch_scope_policy/.test(fs.readFileSync(catalogTest, 'utf8'))

    // (d) the numbering under RLS.
    const rlsSqlTables = new Set(RLS_BRANCH_TABLES.map(toSnake))
    const seriesOnRlsTables = Object.entries(DOCUMENT_SERIES)
      .filter(([, series]) => rlsSqlTables.has(getTableName(series.table)))
      .map(([name, series]) => `${name} -> ${getTableName(series.table)}`)
    const d = seriesOnRlsTables.length === 0

    // (e) the realtime call sites of part ii.
    const b18Test = path.join(
      REPO_ROOT,
      'src',
      'lib',
      'websocket',
      '__tests__',
      'broadcast-call-sites.test.ts'
    )
    const broadcastOffenders = broadcastSitesWithoutBranchIds()
    const e = broadcastOffenders.length === 0 && fs.existsSync(b18Test)

    expect({
      a: a ? true : { missingEntries, staleEntries, markerViolations, threeArgumentCalls, privilegedViolations },
      b,
      c: c ? true : { policies: [...policyTables].sort(), expected: [...expectedPolicies].sort(), catalogTest: fs.existsSync(catalogTest) },
      d: d ? true : seriesOnRlsTables,
      e: e ? true : { broadcastOffenders, b18Test: fs.existsSync(b18Test) },
    }).toEqual({ a: true, b: true, c: true, d: true, e: true })

    expect(SCOPED_MODE_AVAILABLE).toBe(a && b && c && d && e)
  })
})

it('registers both allocation levels for stamping and RLS', () => {
  for (const table of ['restaurantBillParts', 'restaurantBillPartLines']) {
    expect(BRANCH_STAMPED_TABLES).toContain(table)
    expect(RLS_BRANCH_TABLES).toContain(table)
  }
})

it('registers restaurant withdrawal RLS and all three branch-aware kitchen commands and reads', () => {
  expect(BRANCH_STAMPED_TABLES).toContain('restaurantOrderItemVoids')
  expect(RLS_BRANCH_TABLES).toContain('restaurantOrderItemVoids')
  for (const key of [
    'src/app/api/restaurant-orders/[id]/resume/route.ts#POST',
    'src/app/api/restaurant-orders/[id]/send/route.ts#POST',
    'src/app/api/restaurant-orders/[id]/split/route.ts#POST',
    'src/app/api/kitchen-orders/retractions/route.ts#GET',
    'src/app/api/kitchen-orders/retractions/[id]/acknowledge/route.ts#POST',
  ]) {
    expect(HANDLER_DISPOSITIONS[key]).toBeDefined()
  }
})

it.each(['posOfflineDevices','posOfflineCredentials','posOfflineGrants','posOfflineChallenges','posOfflineActions','posOfflineReviews','posOfflineActionEvents'])('registers restrictive scope for %s', table => {
  expect(BRANCH_STAMPED_TABLES).toContain(table)
  expect(RLS_BRANCH_TABLES).toContain(table)
})
