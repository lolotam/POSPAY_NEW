// Applies the journal of the repository to an isolated database.
//
// The E2E fixture of the station needs a database that carries the schema of
// the repository and nothing else. The connection comes from DATABASE_URL and
// the password is never written to a file.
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
    try {
      await client.query('BEGIN')
      for (const statement of sql
        .split('--> statement-breakpoint')
        .map((piece) => piece.trim())
        .filter(Boolean)) {
        // The login of an isolated fixture is a member of the application role
        // already, so the statement that grants the membership to itself would
        // need the admin option it does not have. The membership exists: skip it.
        if (/GRANT\s+app_user\s+TO\s+\w/i.test(statement)) {
          const [member] = (await client.query(
            "SELECT pg_has_role(current_user, 'app_user', 'member') AS member",
          )).rows
          if (member && member.member) {
            console.log('  skipped the self-grant of the application role in ' + entry.tag)
            continue
          }
        }
        await client.query(statement)
      }
      await client.query(
        'INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1, $2)',
        [hash, Date.now()],
      )
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK')
      console.error('The migration ' + entry.tag + ' failed: ' + error.message)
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
