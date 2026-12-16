import { sql } from 'drizzle-orm'

/** UTC wall time at the start of the SQL statement that uses it. */
export const utcStatementTimestamp = sql`statement_timestamp() AT TIME ZONE 'UTC'`
