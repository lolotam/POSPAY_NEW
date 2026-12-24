// Applies the journal of the repository to an isolated database.
//
// The E2E fixture of the station needs a database that carries the schema of
// the repository and nothing else. The connection comes from DATABASE_URL and
// the password is never written to a file. DATABASE_URL must connect as a
// privileged role (superuser, or a role with CREATEROLE and ADMIN OPTION on
// app_user, such as DATABASE_PRIVILEGED_URL) so role creation and membership
// grants in migrations 0073 and 0138 execute verbatim.
//
// Usage: node e2e/scripts/apply-migrations.mjs

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import pg from 'pg'
import { utcPostgresConfig } from '../../src/lib/db/utc-postgres.cjs'

const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl) {
  console.error('Error: DATABASE_URL must be set.')
  process.exit(1)
}

const root = process.cwd()
const drizzleDir = path.join(root, 'drizzle')
const journal = JSON.parse(
  fs.readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf8'),
)

const { Pool } = pg
const pool = new Pool(utcPostgresConfig(databaseUrl))

async function main() {
  await pool.query('CREATE SCHEMA IF NOT EXISTS drizzle')
  await pool.query(
    'CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations (' +
      'id serial PRIMARY KEY, hash text NOT NULL, created_at bigint)',
  )

  const applied = new Set(
    (await pool.query('SELECT hash FROM drizzle.__drizzle_migrations')).rows.map((row) => row.hash),
  )

  let count = 0
  for (const entry of journal.entries) {
    const file = path.join(drizzleDir, entry.tag + '.sql')
    if (!fs.existsSync(file)) {
      console.error('The migration ' + entry.tag + ' is not in the repository.')
      process.exit(1)
    }
    const sql = fs.readFileSync(file, 'utf8')
    const hash = crypto.createHash('sha256').update(sql).digest('hex')
    if (applied.has(hash)) continue

    const client = await pool.connect()
    let currentStatement = ''
    try {
      await client.query('BEGIN')
      for (const statement of sql
        .split('--> statement-breakpoint')
        .map((piece) => piece.trim())
        .filter(Boolean)) {
        currentStatement = statement
        await client.query(statement)
      }
      currentStatement = ''
      await client.query(
        'INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1, $2)',
        [hash, Date.now()],
      )
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK')
      console.error('The migration ' + entry.tag + ' failed: ' + error.message)
      if (
        error?.code === '42501' &&
        /\b(?:GRANT\s+app_user\s+TO\b|CREATE\s+ROLE\b)/i.test(currentStatement)
      ) {
        console.error(
          'Role-creation and app_user membership migrations (0073, 0138) must be applied using a superuser or role with CREATEROLE and ADMIN OPTION on app_user (never by skipping 0073 or pospay_tenant grants).',
        )
      }
      process.exit(1)
    } finally {
      client.release()
    }
    count += 1
  }

  console.log('Applied ' + count + ' migrations.')
}

main()
  .catch((error) => {
    console.error('Error:', error)
    process.exit(1)
  })
  .finally(() => pool.end())
