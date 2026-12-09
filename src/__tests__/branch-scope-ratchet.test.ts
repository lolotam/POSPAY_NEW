/** @jest-environment node */

/**
 * Station 1.9a — Static ratchets and coverage gate consistency (K2, K10):
 * 8. Every `set_config('app.tenant_id'` in src/ production files and in test files
 *    that touch the five money tables also sets `app.branch_ids` (or uses `withTenant`).
 * 9. Gate consistency for `src/lib/branches/scope-coverage.ts` and money-table writers.
 */

import fs from 'node:fs'
import path from 'node:path'
import {
  SCOPED_MODE_AVAILABLE,
  SYSTEM_PATH_ALLOWLIST,
  UNFILTERED_READ_ALLOWLIST,
} from '@/lib/branches/scope-coverage'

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

        const setsBranchIds = setBranchPattern.test(content)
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
    it('keeps SCOPED_MODE_AVAILABLE false while UNFILTERED_READ_ALLOWLIST is non-empty (K10)', () => {
      // Station 1.9, fix round 1, item 12: the flag is bound to the
      // UNFILTERED_READ_ALLOWLIST only. The SYSTEM_PATH_ALLOWLIST holds the
      // system paths (the audit runner, the activity log, the tenant
      // transaction itself), and K1 makes them permanent: they have no
      // session of a person, so they never carry a branch scope and can
      // never be closed. The gate would never open if they counted.
      if (UNFILTERED_READ_ALLOWLIST.length > 0) {
        expect(SCOPED_MODE_AVAILABLE).toBe(false)
      } else {
        expect(SCOPED_MODE_AVAILABLE).toBe(true)
      }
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

    // Note: scope-coverage.ts only tracks SYSTEM_PATH_ALLOWLIST and UNFILTERED_READ_ALLOWLIST
    // (unfiltered reads to be closed in 1.9b); money-table writer routes are tracked in
    // src/__tests__/branch-writers-ratchet.test.ts and are intentionally absent from
    // UNFILTERED_READ_ALLOWLIST because money tables are RLS-backed and scope-checked.
    it.skip('every route file in src/app/api writing to the five money tables appears in scope-coverage.ts', () => {
      const coveredRoutes = new Set([...SYSTEM_PATH_ALLOWLIST, ...UNFILTERED_READ_ALLOWLIST])
      const moneyWriterRoutes = collectApiRoutesWritingMoneyTables()
      const missing = moneyWriterRoutes.filter((route) => !coveredRoutes.has(route))
      expect(missing).toEqual([])
    })
  })
})
