import { and, eq } from 'drizzle-orm'
import { activities, branches } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { branchFilter, type BranchScope } from '@/lib/branches/scope'
import type { OutputBranch } from './output-mode'

export async function branchOutputs(db: TenantDb, tenantId: string, scope: BranchScope, id?: string): Promise<OutputBranch[]> {
  const rows = await db.select({ id: branches.id, name: branches.name, nameAr: branches.nameAr, kitchen: branches.kitchenOutput })
    .from(branches).innerJoin(activities, and(eq(activities.id, branches.activityId), eq(activities.tenantId, tenantId)))
    .where(and(eq(branches.tenantId, tenantId), branchFilter(scope, branches.id), id ? eq(branches.id,id) : undefined,
      eq(branches.isActive,true), eq(activities.isActive,true), eq(activities.businessType,'restaurant')))
    .orderBy(branches.name, branches.id)
  return rows.map(({ kitchen, ...row }) => ({ ...row, outputMode: { kitchen, receipt: 'browser' } }))
}
