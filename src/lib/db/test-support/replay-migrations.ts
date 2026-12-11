import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'

// PGlite's CJS bundle uses dynamic import(), which Jest's VM rejects without
// --experimental-vm-modules, so it is loaded through Node's own loader.
const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

/** A fresh in-process database with every journaled migration applied, as the superuser. */
export async function createMigratedPglite(): Promise<PGliteType> {
  const pglite = new PGlite()
  const drizzleDir = path.join(process.cwd(), 'drizzle')
  const journal = JSON.parse(fs.readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf8')) as {
    entries: Array<{ tag: string }>
  }

  for (const { tag } of journal.entries) {
    const statements = fs
      .readFileSync(path.join(drizzleDir, `${tag}.sql`), 'utf8')
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter(Boolean)
    for (const statement of statements) {
      try {
        await pglite.exec(statement)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        throw new Error(`Migration replay failed at [${tag}]: ${message}\n  SQL: ${statement.slice(0, 160)}`)
      }
    }
  }
  return pglite
}

/**
 * Applies the unnumbered draft of station 4.5
 * (docs/pospay/specs/salon-4-5-migration.draft.sql) statement by statement, on
 * top of the journaled migrations.
 *
 * The draft is not in the journal: the PM assigns its number at PR time, after
 * the deployment window of section 2.1 of the plan is accepted.
 */
export async function applySalon45Draft(pglite: PGliteType): Promise<void> {
  const draftPath = path.join(
    process.cwd(),
    'docs',
    'pospay',
    'specs',
    'salon-4-5-migration.draft.sql',
  )
  const statements = fs
    .readFileSync(draftPath, 'utf8')
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter(Boolean)

  for (const statement of statements) {
    await pglite.exec(statement)
  }
}

type PgQueryConfig = { text: string; values?: unknown[]; rowMode?: 'array' }

/** A pg-Pool look-alike over one PGlite session; `onConnect` runs before each checkout. */
export function pgliteAsPool(pglite: PGliteType, onConnect?: () => Promise<void>) {
  const client = {
    async query(queryOrText: string | PgQueryConfig, values?: unknown[]) {
      const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
      const params = values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
      const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined
      const res = await pglite.query(text, params, rowMode === 'array' ? { rowMode: 'array' } : undefined)
      return {
        rows: res.rows,
        rowCount: res.affectedRows ?? res.rows.length,
        fields: res.fields,
        command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
      }
    },
    release: () => {},
  }
  return {
    connect: async () => {
      await onConnect?.()
      return client
    },
  }
}
