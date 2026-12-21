import { createReplayPglite } from './replay-pglite'
import fs from 'node:fs'
import path from 'node:path'
import type { PGlite as PGliteType, PGliteOptions } from '@electric-sql/pglite'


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
  const pglite = createReplayPglite({ parsers: options.parsers })
  // The instance waits for the queries of its pool before it closes (see
  // `drain`), so a write the application started and did not await never
  // meets a closed database.
  const close = pglite.close.bind(pglite)
  pglite.close = async () => {
    await drain(pglite)
    await close()
  }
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

const TIMESTAMP_OID = 1114

type PgQueryConfig = {
  text: string
  values?: unknown[]
  rowMode?: 'array'
  types?: { getTypeParser: (oid: number, format?: 'text') => (text: string) => unknown }
}

/**
 * The queries a pool look-alike started and has not answered yet.
 *
 * A write the application starts and does not await (the anomaly checks of a
 * sale, the duplicate check) is still in flight when a suite tears its
 * database down. Closing the database under it makes it fail, and its handler
 * logs after the tests are done, which fails the run although every test
 * passed. The instance therefore waits for the queries of its pool before it
 * closes.
 */
const inFlight = new WeakMap<PGliteType, Set<Promise<unknown>>>()

function track<T>(pglite: PGliteType, query: Promise<T>): Promise<T> {
  let set = inFlight.get(pglite)
  if (!set) inFlight.set(pglite, (set = new Set()))
  const settled = query.finally(() => {
    set.delete(settled)
  })
  set.add(settled)
  return settled
}

/**
 * Waits until no query of the pool is in flight any more.
 *
 * A chain of queries answers one after the other, so the wait repeats until
 * the pool stays idle for a few ticks: a chain that is between two queries
 * gets the chance to start the next one.
 */
async function drain(pglite: PGliteType): Promise<void> {
  const set = inFlight.get(pglite)
  if (!set) return
  for (let round = 0; round < 100; round += 1) {
    if (set.size > 0) {
      await Promise.allSettled([...set])
      continue
    }
    let restarted = false
    for (let tick = 0; tick < 10 && !restarted; tick += 1) {
      await Promise.resolve()
      restarted = set.size > 0
    }
    if (!restarted) return
  }
}

/** A pg-Pool look-alike over one PGlite session; `onConnect` runs before each checkout. */
export function pgliteAsPool(pglite: PGliteType, onConnect?: () => Promise<void>) {
  const client = {
    async query(queryOrText: string | PgQueryConfig, values?: unknown[]) {
      // Drizzle expects raw 1114 text to map to UTC itself; PGlite would parse it as a local Date.
      const config: PgQueryConfig = typeof queryOrText === 'string' ? { text: queryOrText } : queryOrText
      const text = config.text
      const params = values ?? config.values ?? []
      const timestampParser = config.types?.getTypeParser(TIMESTAMP_OID, 'text')
      const res = await track(
        pglite,
        pglite.query(text, params, {
          rowMode: config.rowMode,
          parsers: timestampParser ? { [TIMESTAMP_OID]: timestampParser } : undefined,
        }),
      )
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
