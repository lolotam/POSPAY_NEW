/** @jest-environment node */
import fs from 'fs'
import path from 'path'

const REPO_ROOT = path.resolve(__dirname, '../..')
const SCHEMA_PATH = path.join(REPO_ROOT, 'src', 'lib', 'db', 'schema.ts')
const DRIZZLE_DIR = path.join(REPO_ROOT, 'drizzle')

// From drizzle/0099_missing_rls_policies.sql header:
// "Tables intentionally WITHOUT RLS (system/billing)"
const RLS_EXEMPT_TABLES = [
  'account_sessions',
  'account_tenants',
  'subscriptions',
  'tenant_usage',
]

function extractTenantTablesFromSchema(schemaSource: string): string[] {
  const tables: string[] = []
  const pgTableRegex = /pgTable\s*\(\s*['"]([a-zA-Z0-9_]+)['"]\s*,\s*\{/g

  let match: RegExpExecArray | null
  while ((match = pgTableRegex.exec(schemaSource)) !== null) {
    const tableName = match[1]
    let depth = 1
    let idx = match.index + match[0].length
    while (idx < schemaSource.length && depth > 0) {
      const ch = schemaSource[idx]
      if (ch === '{') depth++
      else if (ch === '}') depth--
      idx++
    }
    const columnsBlock = schemaSource.slice(match.index + match[0].length, idx - 1)
    if (/['"]tenant_id['"]/.test(columnsBlock)) {
      tables.push(tableName)
    }
  }

  return Array.from(new Set(tables)).sort()
}

function extractRlsCoverageFromJournaledMigrations(sqlDir: string): {
  rlsEnabled: Set<string>
  hasPolicy: Set<string>
} {
  const rlsEnabled = new Set<string>()
  const hasPolicy = new Set<string>()

  // Station 4.5 keeps its migration unnumbered: the draft of the spec lives in
  // docs/pospay/specs/ and is applied by hand on top of the journaled
  // migrations, so the RLS statements it carries count as coverage too.
  const draftPath = path.join(REPO_ROOT, 'docs', 'pospay', 'specs', 'salon-4-5-migration.draft.sql')
  const extraFiles = fs.existsSync(draftPath) ? [draftPath] : []

  const migrationFiles = fs
    .readdirSync(sqlDir)
    .filter((f) => /^\d{4}_.*\.sql$/.test(f))
    .sort()

  const enableRlsRegex =
    /ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:public\.)?"?([a-zA-Z0-9_]+)"?\s+ENABLE\s+ROW\s+LEVEL\s+SECURITY/gi
  const createPolicyRegex =
    /CREATE\s+POLICY\s+"?[a-zA-Z0-9_]+"?\s+ON\s+(?:public\.)?"?([a-zA-Z0-9_]+)"?/gi
  const doBlockRegex = /DO\s+\$\$([\s\S]*?)\$\$/g
  const arrayLiteralRegex = /ARRAY\s*\[([\s\S]*?)\]/gi
  const quotedIdentRegex = /'([a-zA-Z0-9_]+)'/g

  const filesToScan = [
    ...migrationFiles.map((file) => path.join(sqlDir, file)),
    ...extraFiles,
  ]

  for (const filePath of filesToScan) {
    const sql = fs.readFileSync(filePath, 'utf8')

    let m: RegExpExecArray | null
    while ((m = enableRlsRegex.exec(sql)) !== null) {
      rlsEnabled.add(m[1].toLowerCase())
    }
    while ((m = createPolicyRegex.exec(sql)) !== null) {
      hasPolicy.add(m[1].toLowerCase())
    }

    let doMatch: RegExpExecArray | null
    while ((doMatch = doBlockRegex.exec(sql)) !== null) {
      const body = doMatch[1]
      if (!/ENABLE\s+ROW\s+LEVEL\s+SECURITY/i.test(body)) {
        continue
      }
      const blockCreatesPolicy = /CREATE\s+POLICY/i.test(body)

      let arrMatch: RegExpExecArray | null
      arrayLiteralRegex.lastIndex = 0
      while ((arrMatch = arrayLiteralRegex.exec(body)) !== null) {
        let identMatch: RegExpExecArray | null
        quotedIdentRegex.lastIndex = 0
        while ((identMatch = quotedIdentRegex.exec(arrMatch[1])) !== null) {
          const tableName = identMatch[1].toLowerCase()
          rlsEnabled.add(tableName)
          if (blockCreatesPolicy) {
            hasPolicy.add(tableName)
          }
        }
      }
    }
  }

  return { rlsEnabled, hasPolicy }
}

describe('RLS coverage for tenant_id tables', () => {
  const schemaSource = fs.readFileSync(SCHEMA_PATH, 'utf8')
  const tenantTables = extractTenantTablesFromSchema(schemaSource)
  const { rlsEnabled, hasPolicy } = extractRlsCoverageFromJournaledMigrations(DRIZZLE_DIR)

  it('parser sanity: finds > 150 tenant tables and detects static + dynamic RLS coverage', () => {
    expect(tenantTables.length).toBeGreaterThan(150)
    expect(tenantTables).toContain('items')
    expect(tenantTables).toContain('sales')
    expect(rlsEnabled.has('items')).toBe(true)
    expect(hasPolicy.has('items')).toBe(true)
    expect(rlsEnabled.has('saved_reports')).toBe(true)
    expect(hasPolicy.has('saved_reports')).toBe(true)
  })

  it('every tenant table not in RLS_EXEMPT_TABLES has RLS enabled and a policy', () => {
    const exemptSet = new Set(RLS_EXEMPT_TABLES.map((t) => t.toLowerCase()))
    const nonExemptTables = tenantTables.filter((t) => !exemptSet.has(t.toLowerCase()))

    const missingRls = nonExemptTables.filter((t) => !rlsEnabled.has(t.toLowerCase()))
    const missingPolicy = nonExemptTables.filter((t) => !hasPolicy.has(t.toLowerCase()))

    expect({ missingRls, missingPolicy }).toEqual({
      missingRls: [],
      missingPolicy: [],
    })
  })

  it('RLS_EXEMPT_TABLES is not stale: every entry is a tenant table without RLS in journaled migrations', () => {
    const tenantTableSet = new Set(tenantTables.map((t) => t.toLowerCase()))

    for (const table of RLS_EXEMPT_TABLES) {
      const normalized = table.toLowerCase()
      expect(tenantTableSet.has(normalized)).toBe(true)
      expect(rlsEnabled.has(normalized)).toBe(false)
    }
  })
})
