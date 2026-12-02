import { db } from '@/lib/db'
import { sql } from 'drizzle-orm'

const TRANSFER_JTI_CATEGORY = 'transfer_jti'

/**
 * Atomically consume a transfer token id so the token works only once.
 * Reuses rate_limit_attempts (unique on key + category), which cleanupRateLimits prunes after 24h.
 * Fails closed: a blank id or any database error counts as "not consumed".
 */
export async function consumeTransferTokenId(jti: string | undefined): Promise<boolean> {
  if (!jti || !jti.trim()) return false

  try {
    const result = await db.execute(sql`
      INSERT INTO rate_limit_attempts (key, category)
      VALUES (${jti}, ${TRANSFER_JTI_CATEGORY})
      ON CONFLICT (key, category) DO NOTHING
      RETURNING id
    `)
    return (result.rows?.length ?? 0) > 0
  } catch {
    console.error('[Auth] Failed to consume transfer token id')
    return false
  }
}
