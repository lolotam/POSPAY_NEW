/** @jest-environment node */

/**
 * Migration 0156 makes the phone number of an account optional.
 *
 * A Google account has no phone number, so the column may no longer be NOT NULL
 * and its unique constraint becomes a partial unique index: two accounts may
 * have no phone number, but two accounts with the same non-empty phone number
 * are still refused.
 *
 * The accounts that carry an empty phone number ('') become NULL, so an account
 * without a phone number is stored as NULL and not as an empty string.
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

const MIGRATION_TAG = '0156_accounts_phone_optional'

let pglite: PGliteType

function statementsOf(tag: string): string[] {
  const sql = fs.readFileSync(path.join(process.cwd(), 'drizzle', `${tag}.sql`), 'utf8')
  return sql
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
}

describe('migration 0156: the phone number of an account is optional (PGlite)', () => {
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

    // An account of the old world: a Google account carries an empty phone number.
    await pglite.exec(`
      INSERT INTO accounts (email, password_hash, full_name, phone)
      VALUES ('google@example.com', 'hash', 'Google Owner', '');
    `)

    // Run 0156 as ONE transaction like drizzle-kit does.
    await pglite.transaction(async (tx) => {
      for (const piece of statementsOf(MIGRATION_TAG)) {
        await tx.exec(piece)
      }
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  it('migration_turns_an_empty_phone_number_into_null', async () => {
    const rows = await pglite.query<{ email: string; phone: string | null }>(
      `SELECT email, phone FROM accounts WHERE email = 'google@example.com'`
    )
    expect(rows.rows).toEqual([{ email: 'google@example.com', phone: null }])
  })

  it('migration_replaces_the_unique_constraint_with_a_partial_unique_index', async () => {
    // The old constraint on the whole column is gone.
    const constraint = await pglite.query<{ conname: string }>(
      `SELECT conname FROM pg_constraint WHERE conname = 'accounts_phone_unique'`
    )
    expect(constraint.rows).toEqual([])

    // The new index covers the non-empty phone numbers only.
    const index = await pglite.query<{ indexdef: string }>(
      `SELECT indexdef FROM pg_indexes
        WHERE tablename = 'accounts' AND indexname = 'accounts_phone_unique_idx'`
    )
    expect(index.rows).toHaveLength(1)
    expect(index.rows[0]?.indexdef).toContain('UNIQUE INDEX')
    expect(index.rows[0]?.indexdef).toContain('IS NOT NULL')
  })

  it('migration_allows_two_accounts_without_a_phone_number_but_refuses_a_shared_one', async () => {
    // Two accounts without a phone number are allowed.
    await pglite.exec(`
      INSERT INTO accounts (email, password_hash, full_name, phone)
      VALUES ('first@example.com', 'hash', 'First Owner', NULL);

      INSERT INTO accounts (email, password_hash, full_name, phone)
      VALUES ('second@example.com', 'hash', 'Second Owner', NULL);
    `)

    const withoutPhone = await pglite.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM accounts WHERE phone IS NULL`
    )
    expect(withoutPhone.rows[0]?.count).toBe(3)

    // A phone number that is already taken is still refused.
    await pglite.exec(`
      INSERT INTO accounts (email, password_hash, full_name, phone)
      VALUES ('third@example.com', 'hash', 'Third Owner', '+96550000001');
    `)

    await expect(
      pglite.exec(`
        INSERT INTO accounts (email, password_hash, full_name, phone)
        VALUES ('fourth@example.com', 'hash', 'Fourth Owner', '+96550000001');
      `)
    ).rejects.toThrow()
  })

  it('index_does_not_treat_empty_phone_strings_as_duplicates', async () => {
    // The index covers non-empty numbers only: if its predicate lost the empty-string
    // exclusion, the second empty phone below would be refused.
    await pglite.exec(`
      INSERT INTO accounts (email, password_hash, full_name, phone)
      VALUES ('empty-a@example.com', 'hash', 'Empty A', '');

      INSERT INTO accounts (email, password_hash, full_name, phone)
      VALUES ('empty-b@example.com', 'hash', 'Empty B', '');
    `)

    const rows = await pglite.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM accounts WHERE phone = ''`
    )
    expect(rows.rows[0]?.count).toBe(2)
  })
})
