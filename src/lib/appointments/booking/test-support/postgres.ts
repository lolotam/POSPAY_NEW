import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { PoolClient } from 'pg'
import { applyJournaledMigration } from '@/lib/db/test-support/replay-migrations'

export const connectionString = process.env.SERVICE_APPOINTMENTS_TEST_DATABASE_URL?.trim() || undefined
if (connectionString !== undefined) {
  let target: URL
  try { target = new URL(connectionString) } catch { throw new Error('Expected a local disposable PostgreSQL test URL') }
  if (!['postgres:', 'postgresql:'].includes(target.protocol)
    || !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)
    || [...target.searchParams.keys()].some(key => key !== 'sslmode')
    || target.hash || !/^\/[a-z0-9_]*test[a-z0-9_]*$/i.test(target.pathname)) {
    throw new Error('Expected a local disposable PostgreSQL test URL')
  }
}

export function trackPostgresCompetitor(observer: PoolClient, pid: number) {
  let pending: Promise<void> | undefined
  return {
    track<T>(request: Promise<T>): Promise<T> {
      const settled = () => { pending = undefined }
      pending = request.then(settled, settled)
      return request
    },
    async cancelAndWait() {
      const request = pending
      if (!request) return
      try { await observer.query('SELECT pg_cancel_backend($1::int)', [pid]) }
      finally { await request }
    },
  }
}

const exclusion = 'service_appointments_staff_excl'

export function resolveHeadSnapshotPath(metaDir: string, headTag: string): string {
  const headNumber = Number(/^(\d+)/.exec(headTag)?.[1])
  if (!Number.isInteger(headNumber)) throw new Error(`Cannot parse migration number from journal head ${headTag}`)
  const latest = readdirSync(metaDir)
    .map(name => ({ name, match: /^(\d+)_snapshot\.json$/.exec(name) }))
    .filter((entry): entry is { name: string; match: RegExpExecArray } => entry.match !== null)
    .map(entry => ({ name: entry.name, number: Number(entry.match[1]) }))
    .filter(entry => entry.number <= headNumber)
    .sort((a, b) => b.number - a.number)[0]
  if (!latest) throw new Error(`No migration snapshot at or before journal head ${headTag} in ${metaDir}`)
  return join(metaDir, latest.name)
}

export async function setupDatabase(admin: PoolClient) {
  const journal = JSON.parse(readFileSync('drizzle/meta/_journal.json', 'utf8')) as { entries: { tag: string }[] }
  const head = journal.entries.at(-1)
  if (!head) throw new Error('Booking migration journal is empty')
  const snapshot = JSON.parse(readFileSync(resolveHeadSnapshotPath('drizzle/meta', head.tag), 'utf8')) as {
    tables: Record<string, unknown>
  }
  const tables = Object.keys(snapshot.tables)
  const state = async () => {
    const { rows: [result] } = await admin.query<{
      exclusion_definition: string | null
      ready: boolean
      empty: boolean
    }>(`
      SELECT
        (SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c
         WHERE c.conrelid = to_regclass('public.service_appointments')
           AND c.conname = $1 AND c.contype = 'x' AND c.convalidated AND NOT c.condeferrable
        ) AS exclusion_definition,
        EXISTS (SELECT FROM pg_extension WHERE extname = 'btree_gist')
          AND NOT EXISTS (SELECT FROM unnest($2::text[]) AS expected(name) WHERE to_regclass(expected.name) IS NULL)
          AND EXISTS (SELECT FROM pg_roles WHERE rolname = 'app_user')
          AND (SELECT count(*) = 4
            FROM pg_class c JOIN pg_policies p ON p.schemaname = 'public' AND p.tablename = c.relname
            WHERE c.relnamespace = 'public'::regnamespace AND c.relrowsecurity AND c.relforcerowsecurity
              AND p.policyname = 'tenant_isolation_policy' AND p.roles = ARRAY['app_user'::name]
              AND c.relname IN ('service_appointments', 'service_appointment_events',
                'service_appointment_lines', 'service_booking_buffers')
              AND has_table_privilege((SELECT oid FROM pg_roles WHERE rolname = 'app_user'), c.oid, 'SELECT')
              AND has_table_privilege((SELECT oid FROM pg_roles WHERE rolname = 'app_user'), c.oid, 'INSERT')) AS ready,
        NOT EXISTS (
          SELECT FROM pg_namespace WHERE nspname NOT IN ('public', 'information_schema') AND nspname !~ '^pg_'
        ) AND NOT EXISTS (
          SELECT FROM pg_depend
          WHERE refclassid = 'pg_namespace'::regclass AND refobjid = 'public'::regnamespace
        ) AS empty
    `, [exclusion, tables])
    return result
  }
  const initial = await state()
  if (initial.ready && initial.exclusion_definition) return initial.exclusion_definition
  if (!initial.empty) throw new Error('Empty or fully migrated booking test database required')

  // Keep the historical breakpoints in autocommit: some entries use new enum values.
  for (const { tag } of journal.entries) {
    await applyJournaledMigration({ exec: statement => admin.query(statement) }, tag)
  }
  const migrated = await state()
  if (!migrated.ready || !migrated.exclusion_definition) {
    throw new Error('Booking migrations did not install the required test schema')
  }
  return migrated.exclusion_definition
}
