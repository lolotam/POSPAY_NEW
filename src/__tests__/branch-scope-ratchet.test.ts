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
  stripComments,
  unenumeratedHandlerExports,
  type EnumeratedHandler,
} from '@/lib/branches/handler-enumeration'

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
    it('keeps SCOPED_MODE_AVAILABLE false (station 1.9b, part i)', () => {
      // Station 1.9b part i empties the UNFILTERED_READ_ALLOWLIST without
      // flipping the flag: the gate opens in part iii, when the branch
      // policies of the operational tables, the numbering and the realtime
      // part have landed (B30, B31).
      expect(SCOPED_MODE_AVAILABLE).toBe(false)
    })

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
    // The enumeration parses three export shapes. A handler exported in any
    // other shape would never reach rule 1, so the raw source is read a second
    // time and every exported HTTP method has to be in the enumerated list.
    expect(unenumeratedHandlerExports(REPO_ROOT, handlers)).toEqual([])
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

      const bodyRead = /\bvalidateBody\s*\(|\brequest\.json\s*\(|\.formData\s*\(/.exec(handler.closure)
      if (bodyRead && bodyRead.index < guard.index) {
        violations.push(`${key}: requireCompanyScreen runs after the request body is read`)
      }

      const write = /\b(?:db|tx|rawDb|trx|client)\s*\.\s*(?:insert|update|delete)\s*\(/.exec(
        handler.closure
      )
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

        const factoryGuard = /\brequireCompanyScreen\s*\(/.exec(delegated.source)
        if (!factoryGuard) {
          violations.push(`${key}: the factory ${delegated.factory} names no requireCompanyScreen call`)
        } else {
          const factoryBodyRead =
            /\brequest\.formData\s*\(|\brequest\.json\s*\(|\bvalidateBody\s*\(/.exec(delegated.source)
          if (factoryBodyRead && factoryBodyRead.index < factoryGuard.index) {
            violations.push(
              `${key}: ${delegated.factory} reads the request body before requireCompanyScreen`
            )
          }
          const factoryWrite =
            /\b(?:db|tx|rawDb|trx|client)\s*\.\s*(?:insert|update|delete)\s*\(/.exec(delegated.source)
          if (factoryWrite && factoryWrite.index < factoryGuard.index) {
            violations.push(
              `${key}: ${delegated.factory} writes to the database before requireCompanyScreen`
            )
          }
        }
      }
    }

    expect(violations).toEqual([])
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
})
