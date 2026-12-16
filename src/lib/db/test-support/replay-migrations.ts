import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType, PGliteOptions } from '@electric-sql/pglite'

// PGlite's CJS bundle uses dynamic import(), which Jest's VM rejects without
// --experimental-vm-modules, so it is loaded through Node's own loader.
const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

/**
 * A fresh in-process database with every journaled migration applied, as the
 * superuser.
 *
 * A suite that has to seed data that existed BEFORE a migration stops the
 * replay at the migration before it with `until`, and applies the rest itself
 * with `applyJournaledMigration`.
 */
export async function createMigratedPglite(
  options: { until?: string; parsers?: PGliteOptions['parsers'] } = {},
): Promise<PGliteType> {
  const tags = journalTags()
  const end = options.until === undefined ? tags.length : cutoff(tags, options.until)
  const pglite = new PGlite({ parsers: options.parsers })
  try {
    for (const tag of tags.slice(0, end)) await applyJournaledMigration(pglite, tag)
    return pglite
  } catch (error) {
    await pglite.close()
    throw error
  }
}

function journalTags(): string[] {
  const file = path.join(process.cwd(), 'drizzle', 'meta', '_journal.json')
  const journal: { entries: Array<{ tag: string }> } = JSON.parse(fs.readFileSync(file, 'utf8'))
  return journal.entries.map(entry => entry.tag)
}

function cutoff(tags: string[], tag: string): number {
  const index = tags.indexOf(tag)
  if (index < 0) throw new Error('Unknown migration cutoff: ' + tag)
  return index + 1
}

/** Reproduce startup's single transaction for all entries after the seeded schema. */
export async function applyPendingMigrations(
  pglite: PGliteType,
  after: string,
  apply: typeof applyJournaledMigration = applyJournaledMigration,
): Promise<void> {
  const tags = journalTags()
  const pending = tags.slice(cutoff(tags, after))
  await pglite.transaction(async tx => {
    for (const tag of pending) await apply(tx, tag)
  })
}
/**
 * The part of a PGlite session a migration needs: a suite may hand over its
 * own instance, whatever the type it declared it with.
 */
export interface MigrationTarget {
  exec: (sql: string) => Promise<unknown>
}

/**
 * Applies one journaled migration statement by statement, in the order of its
 * breakpoints.
 */
export async function applyJournaledMigration(
  target: MigrationTarget,
  tag: string,
): Promise<void> {
  const file = path.join(process.cwd(), 'drizzle', `${tag}.sql`)
  const statements = fs
    .readFileSync(file, 'utf8')
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter(Boolean)

  for (const statement of statements) {
    try {
      await target.exec(statement)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(`Migration replay failed at [${tag}]: ${message}\n  SQL: ${statement.slice(0, 160)}`)
    }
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
