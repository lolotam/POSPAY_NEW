import { and, eq, sql } from 'drizzle-orm'
import { users } from '@/lib/db/schema'

/**
 * The salesperson of a test drive is a staff user of the company: the row of
 * the test drive carries `salesperson_id` and the name of the person is
 * joined from `users`. The screens ask for a name, so the name that was typed
 * is matched against the staff of the company and the id of the match is
 * stored.
 *
 * A name that belongs to nobody is not stored: the test drive then belongs to
 * the person who scheduled it.
 */
export async function resolveSalespersonId(
  // A tenant-scoped db or a transaction handle: both read the staff.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  tenantId: string,
  name?: string | null
): Promise<string | null> {
  const text = name?.trim()
  if (!text) return null

  const [user] = await db
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        eq(users.tenantId, tenantId),
        sql`lower(${users.fullName}) = lower(${text})`
      )
    )
    .limit(1)

  return user?.id ?? null
}
