import 'dotenv/config'
import { defineConfig } from 'drizzle-kit'
import { withUtcPostgresUrl } from './src/lib/db/utc-postgres.cjs'

// Use admin connection for migrations (superuser, bypasses RLS).
const migrationUrl = process.env.DATABASE_URL_ADMIN || process.env.DATABASE_PRIVILEGED_URL || process.env.DATABASE_URL

export default defineConfig({
  schema: './src/lib/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    url: migrationUrl ? withUtcPostgresUrl(migrationUrl) : '',
  },
})
