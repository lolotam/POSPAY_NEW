import { and, eq, sql } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import type { z } from 'zod'
import { activities, branches, serviceBookingBuffers as buffers, tenants } from '@/lib/db/schema'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { loadBranchScope } from '@/lib/branches/scope'
import { localUser } from '@/lib/attendance/access'
import { requireFreshPermission } from '@/lib/auth/require-fresh-permission'
import type { bookingBufferSchema } from '@/lib/validation/schemas/service-appointments'
import { bookingFailure, writeBookingReceipt } from './http'
import { lockBookingServices, serviceSnapshots } from './services'
import { lockBookingUsers } from './transaction'

async function catalogueActor(tx: TenantDb, { user }: TenantSessionContext) {
  const [tenant] = await tx.select({ id: tenants.id }).from(tenants)
    .where(and(eq(tenants.id, user.tenantId), eq(tenants.status, 'active')))
  const actor = tenant && await localUser(tx, user.tenantId, user.id, user.accountId)
  if (!actor || (await loadBranchScope(tx, user.tenantId, actor.id)).mode !== 'company') return null
  const permission = await requireFreshPermission(tx, {
    userId: actor.id, accountId: actor.accountId, permission: 'manageItems',
  })
  return permission.kind === 'granted' ? actor : null
}

async function currentBuffer(tx: TenantDb, tenantId: string, itemId: string) {
  const [activeBranch] = await tx.select({ id: branches.id }).from(branches)
    .innerJoin(activities, and(eq(activities.tenantId, tenantId), eq(activities.id, branches.activityId), eq(activities.isActive, true)))
    .where(and(eq(branches.tenantId, tenantId), eq(branches.isActive, true))).limit(1)
  if (!activeBranch) return null
  const [service] = await serviceSnapshots(tx, tenantId, [itemId])
  return service ? { itemId, bufferMinutes: service.bufferMinutes, version: service.bufferVersion } : null
}

export async function readBuffer(tx: TenantDb, session: TenantSessionContext, itemId: string) {
  if (!await catalogueActor(tx, session)) return bookingFailure('FORBIDDEN', 403)
  const buffer = await currentBuffer(tx, session.user.tenantId, itemId)
  return buffer ? NextResponse.json(buffer, { headers: { 'Cache-Control': 'private, no-store' } }) : bookingFailure('NOT_FOUND', 404)
}

export async function writeBuffer(tx: TenantDb, session: TenantSessionContext, itemId: string, key: string,
  intent: z.infer<typeof bookingBufferSchema>) {
  const tenantId = session.user.tenantId
  const initial = await catalogueActor(tx, session)
  if (!initial) return bookingFailure('FORBIDDEN', 403)
  if (!await lockBookingUsers(tx, tenantId, [initial.id])) return bookingFailure('FORBIDDEN', 403)
  const actor = await catalogueActor(tx, session)
  if (!actor) return bookingFailure('FORBIDDEN', 403)
  return writeBookingReceipt(tx, tenantId, actor, key, { action: 'buffer', itemId, intent }, {
    scope: { mode: 'company' },
    operationBranch: () => null,
    resourceIdFromBody: () => itemId,
    authorizeReplay: async evidence => evidence.resourceId === itemId && evidence.branchId === null
      && await catalogueActor(tx, session) && await currentBuffer(tx, tenantId, itemId)
      ? null : bookingFailure('REPLAY_FORBIDDEN', 403),
  }, async audit => {
    if (!await lockBookingServices(tx, tenantId, [itemId], 'no key update')) return bookingFailure('NOT_FOUND', 404)
    if (!await catalogueActor(tx, session)) return bookingFailure('FORBIDDEN', 403)
    const current = await currentBuffer(tx, tenantId, itemId)
    if (!current) return bookingFailure('NOT_FOUND', 404)
    if (current.version !== intent.expectedVersion || current.version === 2147483647) return bookingFailure('BUFFER_CHANGED', 409)
    const version = current.version + 1
    const changes = { version, bufferMinutes: intent.bufferMinutes, updatedBy: actor.id, updatedAt: sql`clock_timestamp()` }
    const [written] = await tx.insert(buffers).values({ tenantId, itemId, ...changes }).onConflictDoUpdate({
      target: [buffers.tenantId, buffers.itemId], set: changes,
      setWhere: eq(buffers.version, current.version),
    }).returning({ version: buffers.version })
    if (!written) return bookingFailure('BUFFER_CHANGED', 409)
    await audit({ action: 'update', entityId: itemId })
    return NextResponse.json({ itemId, version, bufferMinutes: intent.bufferMinutes })
  })
}



