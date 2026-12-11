/**
 * Review round 1, P2-11: the branch scope inventory of the tables of a
 * migration draft that is not numbered yet.
 *
 * `salon_commission_entries` is branch stamped and carries a RESTRICTIVE
 * `branch_scope_policy`, but the draft that creates it is not in `drizzle/`
 * yet, so the two lists of the scope coverage cannot name it without turning
 * `SCOPED_MODE_AVAILABLE` off (B31 reads the journaled migrations and the
 * catalog of migration 0150). This test is the ratchet of the gap: it proves
 * the policy and the branch stamp of the draft, and it fails as soon as a
 * numbered migration creates the policy, which is the moment the table has to
 * move into `BRANCH_STAMPED_TABLES` and `RLS_BRANCH_TABLES`.
 */

import fs from 'node:fs'
import path from 'node:path'
import {
  BRANCH_STAMPED_TABLES,
  DRAFT_BRANCH_SCOPE_TABLES,
  RLS_BRANCH_TABLES,
} from '@/lib/branches/scope-coverage'

const REPO_ROOT = process.cwd()
const DRAFT_PATH = path.join(REPO_ROOT, 'docs', 'pospay', 'specs', 'salon-4-5-migration.draft.sql')
const POLICY_PATTERN =
  /CREATE\s+POLICY\s+"?branch_scope_policy"?\s+ON\s+(?:public\.)?"?([a-z0-9_]+)"?\s+AS\s+RESTRICTIVE/gi

const draftSql = fs.readFileSync(DRAFT_PATH, 'utf8')
const draftPolicyTables = new Set<string>()
for (const match of draftSql.matchAll(POLICY_PATTERN)) {
  draftPolicyTables.add(match[1])
}

const numberedPolicyTables = new Set<string>()
const drizzleDir = path.join(REPO_ROOT, 'drizzle')
for (const file of fs.readdirSync(drizzleDir).filter((name) => /^\d{4}_.*\.sql$/.test(name))) {
  const sql = fs.readFileSync(path.join(drizzleDir, file), 'utf8')
  for (const match of sql.matchAll(POLICY_PATTERN)) {
    numberedPolicyTables.add(match[1])
  }
}

describe('branch scope inventory of the unnumbered salon draft (P2-11)', () => {
  it('names every table of the draft that carries a RESTRICTIVE branch policy', () => {
    expect([...draftPolicyTables].sort()).toEqual(
      Object.values(DRAFT_BRANCH_SCOPE_TABLES).sort(),
    )
  })

  it('finds the branch stamp of every draft table in its CREATE TABLE', () => {
    for (const sqlTable of Object.values(DRAFT_BRANCH_SCOPE_TABLES)) {
      const createTable = new RegExp(
        'CREATE TABLE IF NOT EXISTS public\\.' + sqlTable + ' \\(([\\s\\S]*?)\\n\\);',
        'i',
      ).exec(draftSql)
      expect(createTable).not.toBeNull()
      expect(createTable?.[1]).toContain('branch_id uuid')
    }
  })

  it('keeps the draft tables out of the two lists while no numbered migration creates their policy', () => {
    const stamped = new Set(BRANCH_STAMPED_TABLES)
    const rls = new Set(RLS_BRANCH_TABLES)
    const numbered: string[] = []

    for (const [drizzleName, sqlTable] of Object.entries(DRAFT_BRANCH_SCOPE_TABLES)) {
      if (numberedPolicyTables.has(sqlTable)) numbered.push(drizzleName)
      else {
        expect(stamped.has(drizzleName)).toBe(false)
        expect(rls.has(drizzleName)).toBe(false)
      }
    }

    // Fail closed: once the policy lives in a numbered migration, the table has
    // to be in the two lists of the scope coverage and out of the draft list.
    expect(numbered).toEqual([])
  })
})
