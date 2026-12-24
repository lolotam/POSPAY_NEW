/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { drizzle } from 'drizzle-orm/pglite'
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'
import { and, eq } from 'drizzle-orm'
import * as schema from '@/lib/db/schema'
import { branches, restaurantDeliveryPolicies } from '@/lib/db/schema'
import { createMigratedPglite } from '@/lib/db/test-support/replay-migrations'
import { seedRestaurantDeliveryFixture } from '@/lib/db/test-support/restaurant-delivery-fixture'
import { lockDeliveryPolicy, type DeliveryPolicyLockMode } from '@/lib/pos/delivery/locks'

function fakeLockDb(script: Array<{ rows: unknown[] }>) {
  const calls: Array<{ table: string; mode: string }> = []
  const queued = [...script]
  const builderFor = (table: string) => {
    const builder = {
      where() { return builder },
      for(mode: string) {
        calls.push({ table, mode })
        const next = queued.shift()
        return Promise.resolve(next ? next.rows : [])
      },
    }
    return builder
  }
  const db = {
    select() {
      return {
        from(table: unknown) {
          return builderFor(table === restaurantDeliveryPolicies ? 'policy' : table === branches ? 'branch' : 'other')
        },
      }
    },
  } as unknown as PgDatabase<PgQueryResultHKT, typeof schema>
  return { db, calls }
}

describe('delivery policy slot 2b lock protocol (PGlite deterministic ordering)', () => {
  it.each<DeliveryPolicyLockMode>(['share', 'update'])(
    'locks an existing policy row once in %s mode without touching the parent branch',
    async (mode) => {
      const policy = { tenantId: 'tenant-a', branchId: 'branch-1', revision: 4, isActive: true }
      const { db, calls } = fakeLockDb([{ rows: [policy] }])

      const result = await lockDeliveryPolicy(db, 'tenant-a', 'branch-1', mode)

      expect(calls).toEqual([{ table: 'policy', mode }])
      expect(result).toEqual({ policy, branchFound: true, parentLocked: false, mode })
    },
  )

  it.each<DeliveryPolicyLockMode>(['share', 'update'])(
    'locks the missing-policy parent branch in %s mode and re-reads the policy',
    async (mode) => {
      const createdPolicy = { tenantId: 'tenant-a', branchId: 'branch-2', revision: 1, isActive: false }
      const { db, calls } = fakeLockDb([
        { rows: [] },
        { rows: [{ id: 'branch-2' }] },
        { rows: [createdPolicy] },
      ])

      const result = await lockDeliveryPolicy(db, 'tenant-a', 'branch-2', mode)

      expect(calls).toEqual([
        { table: 'policy', mode },
        { table: 'branch', mode },
        { table: 'policy', mode },
      ])
      expect(result).toEqual({
        policy: createdPolicy,
        branchFound: true,
        parentLocked: true,
        mode,
      })
    },
  )

  it('stops after the parent branch lock when the branch does not exist', async () => {
    const { db, calls } = fakeLockDb([{ rows: [] }, { rows: [] }])

    const result = await lockDeliveryPolicy(db, 'tenant-a', 'missing-branch', 'update')

    expect(calls).toEqual([
      { table: 'policy', mode: 'update' },
      { table: 'branch', mode: 'update' },
    ])
    expect(result).toEqual({
      policy: null,
      branchFound: false,
      parentLocked: false,
      mode: 'update',
    })
  })

  it('returns the policy that appeared after the parent lock was acquired', async () => {
    const appeared = { tenantId: 'tenant-a', branchId: 'branch-2', revision: 1, isActive: true }
    const { db, calls } = fakeLockDb([
      { rows: [] },
      { rows: [{ id: 'branch-2' }] },
      { rows: [appeared] },
    ])

    const result = await lockDeliveryPolicy(db, 'tenant-a', 'branch-2', 'share')

    expect(calls).toEqual([
      { table: 'policy', mode: 'share' },
      { table: 'branch', mode: 'share' },
      { table: 'policy', mode: 'share' },
    ])
    expect(result.policy).toEqual(appeared)
    expect(result.parentLocked).toBe(true)
    expect(result.branchFound).toBe(true)
  })
})

describe('delivery policy slot 2b lock helper persistence (PGlite)', () => {
  it('locks existing policies, falls back to the parent branch when absent and re-reads after creation', async () => {
    const pg = await createMigratedPglite()
    try {
      const f = await seedRestaurantDeliveryFixture(pg)
      const db = drizzle(pg, { schema })

      const existingShare = await lockDeliveryPolicy(db, f.a.tenantId, f.a1.branchId, 'share')
      expect(existingShare).toMatchObject({
        branchFound: true,
        parentLocked: false,
        mode: 'share',
        policy: { tenantId: f.a.tenantId, branchId: f.a1.branchId, revision: 3, isActive: true },
      })

      const existingUpdate = await lockDeliveryPolicy(db, f.a.tenantId, f.a1.branchId, 'update')
      expect(existingUpdate).toMatchObject({
        branchFound: true,
        parentLocked: false,
        mode: 'update',
        policy: { revision: 3 },
      })

      const missing = await lockDeliveryPolicy(db, f.b.tenantId, f.b2.branchId, 'update')
      expect(missing).toEqual({
        policy: null,
        branchFound: true,
        parentLocked: true,
        mode: 'update',
      })

      const absentBranch = await lockDeliveryPolicy(db, f.a.tenantId, randomUUID(), 'share')
      expect(absentBranch).toEqual({
        policy: null,
        branchFound: false,
        parentLocked: false,
        mode: 'share',
      })

      const crossTenant = await lockDeliveryPolicy(db, f.a.tenantId, f.b1.branchId, 'share')
      expect(crossTenant).toEqual({
        policy: null,
        branchFound: false,
        parentLocked: false,
        mode: 'share',
      })

      await pg.query(
        'insert into restaurant_delivery_policies (tenant_id, branch_id, is_active, revision, updated_by, updated_at) values ($1, $2, false, 1, $3, now())',
        [f.b.tenantId, f.b2.branchId, f.b.roles.owner.id],
      )
      const created = await lockDeliveryPolicy(db, f.b.tenantId, f.b2.branchId, 'update')
      expect(created).toMatchObject({
        branchFound: true,
        parentLocked: false,
        mode: 'update',
        policy: { tenantId: f.b.tenantId, branchId: f.b2.branchId, revision: 1, isActive: false },
      })

      await db.transaction(async (tx) => {
        const locked = await lockDeliveryPolicy(tx, f.a.tenantId, f.a1.branchId, 'update')
        expect(locked.policy?.revision).toBe(3)
        await tx
          .update(restaurantDeliveryPolicies)
          .set({ revision: 4, updatedAt: new Date() })
          .where(and(
            eq(restaurantDeliveryPolicies.tenantId, f.a.tenantId),
            eq(restaurantDeliveryPolicies.branchId, f.a1.branchId),
          ))
      })
      const [saved] = await db
        .select({ revision: restaurantDeliveryPolicies.revision })
        .from(restaurantDeliveryPolicies)
        .where(and(
          eq(restaurantDeliveryPolicies.tenantId, f.a.tenantId),
          eq(restaurantDeliveryPolicies.branchId, f.a1.branchId),
        ))
      expect(saved.revision).toBe(4)
    } finally {
      await pg.close()
    }
  }, 90_000)
})
