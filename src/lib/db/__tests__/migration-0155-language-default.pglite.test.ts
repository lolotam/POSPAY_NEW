/** @jest-environment node */

/**
 * Migration 0155 makes Arabic the default language of an account.
 *
 * The column default is what an insert that leaves `language` out gets, and
 * the Google sign-in created accounts without one, so those accounts landed on
 * English. The migration changes the default only: it never rewrites a row, so
 * an account that already has a language keeps it (QA-026, owner decision on
 * the old accounts).
 */

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'

// Load PGlite via Node's native Module._load outside Jest's VM sandbox,
// because PGlite's CJS bundle uses dynamic import() which Jest's VM rejects
// without --experimental-vm-modules.
const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

const MIGRATION_TAG = '0155_accounts_language_default_ar'

let pglite: PGliteType
let defaultBeforeMigration: string | null
let defaultAfterMigration: string | null

function statementsOf(tag: string): string[] {
  const sql = fs.readFileSync(path.join(process.cwd(), 'drizzle', `${tag}.sql`), 'utf8')
  return sql
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
}

async function columnDefault(table: string, column: string): Promise<string | null> {
  const res = await pglite.query<{ column_default: string | null }>(
    `SELECT column_default
         FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = $1 AND column_name = $2`,
    [table, column]
  )
  return res.rows[0]?.column_default ?? null
}

describe('migration 0155: the accounts language defaults to Arabic (PGlite)', () => {
  beforeAll(async () => {
    pglite = new PGlite()

    const journal = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), 'drizzle', 'meta', '_journal.json'), 'utf8')
    ) as { entries: Array<{ tag: string }> }

    const tags = journal.entries.map((e) => e.tag)
    const index = tags.indexOf(MIGRATION_TAG)
    expect(index).toBeGreaterThan(0)

    for (const tag of tags.slice(0, index)) {
      for (const piece of statementsOf(tag)) await pglite.exec(piece)
    }

    defaultBeforeMigration = await columnDefault('accounts', 'language')

    // Two accounts of the old world: one that asked for Arabic, and one that
    // took the default of the time (English).
    await pglite.exec(`
      INSERT INTO accounts (email, password_hash, full_name, phone, language)
      VALUES ('arabic@example.com', 'hash', 'Arabic Owner', '+97360000101', 'ar');

      INSERT INTO accounts (email, password_hash, full_name, phone)
      VALUES ('english@example.com', 'hash', 'English Owner', '+97360000102');
    `)

    // Run 0155 as ONE transaction like drizzle-kit does.
    await pglite.transaction(async (tx) => {
      for (const piece of statementsOf(MIGRATION_TAG)) {
        await tx.exec(piece)
      }
    })

    defaultAfterMigration = await columnDefault('accounts', 'language')
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  it('migration_defaults_new_accounts_to_ar_and_preserves_existing_languages', async () => {
    // The migration is what moved the default from English to Arabic.
    expect(defaultBeforeMigration).toMatch(/^'en'::/)
    expect(defaultAfterMigration).toMatch(/^'ar'::/)

    // The accounts that existed before it keep the language they have.
    const existing = await pglite.query<{ email: string; language: string }>(
      `SELECT email, language FROM accounts ORDER BY email`
    )
    expect(existing.rows).toEqual([
      { email: 'arabic@example.com', language: 'ar' },
      { email: 'english@example.com', language: 'en' },
    ])

    // An account created without a language of its own is Arabic now.
    const created = await pglite.query<{ language: string }>(
      `INSERT INTO accounts (email, password_hash, full_name, phone)
            VALUES ('new@example.com', 'hash', 'New Owner', '+97360000103')
       RETURNING language`
    )
    expect(created.rows[0]?.language).toBe('ar')

    // A language asked for explicitly is still honoured.
    const explicit = await pglite.query<{ language: string }>(
      `INSERT INTO accounts (email, password_hash, full_name, phone, language)
            VALUES ('new-english@example.com', 'hash', 'New English Owner', '+97360000104', 'en')
       RETURNING language`
    )
    expect(explicit.rows[0]?.language).toBe('en')
  })
})
