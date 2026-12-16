import { and, eq } from 'drizzle-orm'
import { leaveTypes } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'

// New use is active-only. A recorded opening remains readable after retirement.
export async function findLeaveType(tx: TenantDb, tenantId: string, typeId: string, historical = false) {
  const [row] = await tx.select({ id: leaveTypes.id, name: leaveTypes.name, paid: leaveTypes.paid,
    retired: leaveTypes.retired }).from(leaveTypes).where(and(eq(leaveTypes.tenantId, tenantId),
    eq(leaveTypes.id, typeId), historical ? undefined : eq(leaveTypes.retired, false)))
  return row ?? null
}
