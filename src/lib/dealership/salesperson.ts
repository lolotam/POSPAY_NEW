import { and, eq, sql } from 'drizzle-orm'
import { users } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'

type SalespersonResult =
  | { success: true; id: string | null | undefined }
  | { success: false; error: string }

export async function resolveSalespersonId(
  db: Pick<TenantDb, 'select'>,
  tenantId: string,
  { id, name }: { id?: string | null; name?: string | null },
): Promise<SalespersonResult> {
  if (id) {
    const [staff] = await db.select({ id: users.id }).from(users)
      .where(and(eq(users.tenantId, tenantId), eq(users.id, id)))
      .limit(1)
    if (!staff) return { success: false, error: 'Salesperson must belong to this company' }
  }

  const text = name?.trim()
  if (!text) {
    if (id !== undefined) return { success: true, id }
    return { success: true, id: name === undefined ? undefined : null }
  }

  const matches = await db.select({ id: users.id }).from(users)
    .where(and(eq(users.tenantId, tenantId), sql`lower(${users.fullName}) = lower(${text})`))
    .limit(2)
  if (matches.length !== 1) return { success: false, error: 'Salesperson must match one staff member' }

  return { success: true, id: id === undefined ? matches[0].id : id }
}
