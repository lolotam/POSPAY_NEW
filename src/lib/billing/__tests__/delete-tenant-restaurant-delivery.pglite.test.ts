/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedRestaurantFixture } from '@/lib/db/test-support/restaurant-fixture'
import { cascadeDeleteTenant } from '../delete-tenant'

let pg: PGlite
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))
jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => {
    const pool = pgliteAsPool(pg)
    return {
      ...pool,
      query: async (q: string, values?: unknown[]) => (await pool.connect()).query(q, values),
    }
  },
  getTenantPool: () => pgliteAsPool(pg),
  closeSharedPool: jest.fn(),
}))

const DELIVERY_TABLES = [
  ['restaurant_delivery_policies', 'branch_id'],
  ['restaurant_delivery_areas', 'id'],
  ['restaurant_delivery_calendar_exceptions', 'id'],
  ['restaurant_orders', 'id'],
] as const

type DeliveryTable = (typeof DELIVERY_TABLES)[number][0]

interface DeliverySeedInput {
  tenantId: string
  branchId: string
  updatedBy: string
  revision: number
  open: string
  close: string
  activatedAt: string
  updatedAt: string
  activeArea: {
    fee: string
    minimumOrder: string
    freeDeliveryFrom: string
    updatedAt: string
  }
  inactiveArea: {
    fee: string
    minimumOrder: string
    updatedAt: string
  }
  exceptions: Array<{
    localDate: string
    hours:
      | { mode: 'closed' }
      | { mode: 'all_day' }
      | { mode: 'periods'; periods: Array<{ open: string; close: string }> }
    updatedAt: string
  }>
  order: {
    orderNo: string
    eligibleAmount: string
    total: string
    acceptedAt: string
    address: string
    phone: string
  }
}

function weeklyHours(open: string, close: string) {
  const day = { mode: 'periods', periods: [{ open, close }] }
  return {
    sunday: day,
    monday: day,
    tuesday: day,
    wednesday: day,
    thursday: day,
    friday: day,
    saturday: day,
  }
}

async function seedDeliveryData(input: DeliverySeedInput): Promise<string> {
  await pg.query(
    `insert into restaurant_delivery_policies (
       tenant_id, branch_id, is_active, revision, weekly_hours, activated_at, updated_by, updated_at
     ) values ($1::uuid, $2::uuid, true, $3::integer, $4::jsonb, $5::timestamptz, $6::uuid, $7::timestamptz)`,
    [
      input.tenantId,
      input.branchId,
      input.revision,
      JSON.stringify(weeklyHours(input.open, input.close)),
      input.activatedAt,
      input.updatedBy,
      input.updatedAt,
    ],
  )

  const activeArea = await pg.query<{ id: string }>(
    `insert into restaurant_delivery_areas (
       tenant_id, branch_id, name_ar, name_en, normalized_name_ar, normalized_name_en,
       fee, minimum_order, free_delivery_from, is_active, updated_at
     ) values ($1::uuid, $2::uuid, 'السالمية', 'Salmiya', 'السالمية', 'salmiya',
       $3::numeric, $4::numeric, $5::numeric, true, $6::timestamptz)
     returning id`,
    [
      input.tenantId,
      input.branchId,
      input.activeArea.fee,
      input.activeArea.minimumOrder,
      input.activeArea.freeDeliveryFrom,
      input.activeArea.updatedAt,
    ],
  )
  const activeAreaId = activeArea.rows[0].id

  await pg.query(
    `insert into restaurant_delivery_areas (
       tenant_id, branch_id, name_ar, name_en, normalized_name_ar, normalized_name_en,
       fee, minimum_order, free_delivery_from, is_active, updated_at
     ) values ($1::uuid, $2::uuid, 'السالمية القديمة', 'Old Salmiya', 'السالمية القديمة', 'old salmiya',
       $3::numeric, $4::numeric, null::numeric, false, $5::timestamptz)`,
    [
      input.tenantId,
      input.branchId,
      input.inactiveArea.fee,
      input.inactiveArea.minimumOrder,
      input.inactiveArea.updatedAt,
    ],
  )

  for (const exception of input.exceptions) {
    await pg.query(
      `insert into restaurant_delivery_calendar_exceptions (
         tenant_id, branch_id, local_date, hours, updated_at
       ) values ($1::uuid, $2::uuid, $3::date, $4::jsonb, $5::timestamptz)`,
      [
        input.tenantId,
        input.branchId,
        exception.localDate,
        JSON.stringify(exception.hours),
        exception.updatedAt,
      ],
    )
  }

  await pg.query(
    `insert into restaurant_orders (
       tenant_id, branch_id, order_no, order_type, subtotal, total,
       delivery_policy_state, delivery_area_id, delivery_accepted_at,
       delivery_policy_revision, delivery_decision_revision,
       delivery_eligible_amount, delivery_base_fee, delivery_minimum_order,
       delivery_free_from, delivery_ordinary_fee, delivery_fee,
       delivery_decision, delivery_address, delivery_phone
     ) values (
       $1::uuid, $2::uuid, $3::varchar, 'delivery', $4::numeric, $5::numeric,
       'accepted', $6::uuid, $7::timestamptz,
       $8::integer, 1,
       $4::numeric, $9::numeric, $10::numeric,
       $11::numeric, $9::numeric, $9::numeric,
       $12::jsonb, $13::text, $14::varchar
     )`,
    [
      input.tenantId,
      input.branchId,
      input.order.orderNo,
      input.order.eligibleAmount,
      input.order.total,
      activeAreaId,
      input.order.acceptedAt,
      input.revision,
      input.activeArea.fee,
      input.activeArea.minimumOrder,
      input.activeArea.freeDeliveryFrom,
      JSON.stringify({ schemaVersion: 1, policyMode: 'governed' }),
      input.order.address,
      input.order.phone,
    ],
  )

  return activeAreaId
}

async function deliveryState(tenantId: string): Promise<Record<DeliveryTable, Record<string, unknown>[]>> {
  const state = {} as Record<DeliveryTable, Record<string, unknown>[]>
  for (const [table, orderBy] of DELIVERY_TABLES) {
    state[table] = (await pg.query<Record<string, unknown>>(
      `select * from ${table} where tenant_id = $1 order by ${orderBy}`,
      [tenantId],
    )).rows
  }
  return state
}

it('erases delivery policies, areas and calendar exceptions only for the target tenant', async () => {
  pg = await createMigratedPglite()
  try {
    const { deletion, b1, foreign } = await seedRestaurantFixture(pg)
    const target = await deletion.branch('D1')
    const actor = await deletion.actor('manager')
    const targetTenantId = deletion.tenantId
    const otherTenantId = b1.order.tenantId
    expect(targetTenantId).not.toBe(otherTenantId)

    const targetActiveAreaId = await seedDeliveryData({
      tenantId: targetTenantId,
      branchId: target.branchId,
      updatedBy: actor,
      revision: 2,
      open: '10:00',
      close: '23:00',
      activatedAt: '2026-12-18T08:00:00.000Z',
      updatedAt: '2026-12-19T09:00:00.000Z',
      activeArea: {
        fee: '0.750',
        minimumOrder: '3.000',
        freeDeliveryFrom: '8.000',
        updatedAt: '2026-12-19T09:05:00.000Z',
      },
      inactiveArea: {
        fee: '1.000',
        minimumOrder: '5.000',
        updatedAt: '2026-12-19T09:06:00.000Z',
      },
      exceptions: [
        { localDate: '2026-12-31', hours: { mode: 'closed' }, updatedAt: '2026-12-19T09:07:00.000Z' },
        {
          localDate: '2027-01-02',
          hours: { mode: 'periods', periods: [{ open: '12:00', close: '20:00' }] },
          updatedAt: '2026-12-19T09:08:00.000Z',
        },
      ],
      order: {
        orderNo: 'DEL-TARGET-1',
        eligibleAmount: '6.000',
        total: '6.750',
        acceptedAt: '2026-12-19T10:00:00.000Z',
        address: 'Salmiya Block 1',
        phone: '+96550000001',
      },
    })

    const otherActiveAreaId = await seedDeliveryData({
      tenantId: otherTenantId,
      branchId: b1.branchId,
      updatedBy: foreign,
      revision: 3,
      open: '09:00',
      close: '22:00',
      activatedAt: '2026-12-17T08:00:00.000Z',
      updatedAt: '2026-12-19T09:10:00.000Z',
      activeArea: {
        fee: '0.900',
        minimumOrder: '2.000',
        freeDeliveryFrom: '10.000',
        updatedAt: '2026-12-19T09:15:00.000Z',
      },
      inactiveArea: {
        fee: '1.500',
        minimumOrder: '4.000',
        updatedAt: '2026-12-19T09:16:00.000Z',
      },
      exceptions: [
        { localDate: '2026-12-30', hours: { mode: 'closed' }, updatedAt: '2026-12-19T09:17:00.000Z' },
        { localDate: '2027-01-03', hours: { mode: 'all_day' }, updatedAt: '2026-12-19T09:18:00.000Z' },
      ],
      order: {
        orderNo: 'DEL-OTHER-1',
        eligibleAmount: '6.000',
        total: '6.900',
        acceptedAt: '2026-12-19T10:05:00.000Z',
        address: 'Salmiya Block 2',
        phone: '+96550000002',
      },
    })

    const targetBefore = await deliveryState(targetTenantId)
    const otherBefore = await deliveryState(otherTenantId)

    expect(targetBefore.restaurant_delivery_policies).toHaveLength(1)
    expect(targetBefore.restaurant_delivery_policies[0]).toMatchObject({
      tenant_id: targetTenantId,
      branch_id: target.branchId,
      is_active: true,
      revision: 2,
      updated_by: actor,
    })
    expect(targetBefore.restaurant_delivery_areas).toHaveLength(2)
    expect(targetBefore.restaurant_delivery_areas.filter(row => row.is_active === true)).toHaveLength(1)
    expect(targetBefore.restaurant_delivery_areas.filter(row => row.is_active === false)).toHaveLength(1)
    expect(targetBefore.restaurant_delivery_calendar_exceptions).toHaveLength(2)
    expect(targetBefore.restaurant_orders).toHaveLength(2)
    expect(targetBefore.restaurant_orders.some(row => row.delivery_area_id === targetActiveAreaId)).toBe(true)

    expect(otherBefore.restaurant_delivery_policies).toHaveLength(1)
    expect(otherBefore.restaurant_delivery_policies[0]).toMatchObject({
      tenant_id: otherTenantId,
      branch_id: b1.branchId,
      is_active: true,
      revision: 3,
      updated_by: foreign,
    })
    expect(otherBefore.restaurant_delivery_areas).toHaveLength(2)
    expect(otherBefore.restaurant_delivery_areas.filter(row => row.is_active === true)).toHaveLength(1)
    expect(otherBefore.restaurant_delivery_areas.filter(row => row.is_active === false)).toHaveLength(1)
    expect(otherBefore.restaurant_delivery_calendar_exceptions).toHaveLength(2)
    expect(otherBefore.restaurant_orders).toHaveLength(2)
    expect(otherBefore.restaurant_orders.some(row => row.delivery_area_id === otherActiveAreaId)).toBe(true)

    try {
      await cascadeDeleteTenant(targetTenantId)
    } catch (error) {
      // Migration 0096 can recreate tenant_usage after the tenant is gone.
      // Verify that specific platform rollback before isolating the delivery FKs.
      expect(error).toMatchObject({ cause: { code: '23503', constraint: 'tenant_usage_tenant_id_fkey' } })
      expect(await deliveryState(targetTenantId)).toEqual(targetBefore)
      expect(await deliveryState(otherTenantId)).toEqual(otherBefore)
      // Limit isolation to the self-tracking table in this disposable database.
      // Keep all restaurant, delivery and other storage triggers enabled.
      await pg.exec('ALTER TABLE tenant_usage DISABLE TRIGGER track_storage')
      await cascadeDeleteTenant(targetTenantId)
    }

    expect((await pg.query('select id from tenants where id = $1', [targetTenantId])).rows).toEqual([])
    expect((await pg.query('select id from tenants where id = $1', [otherTenantId])).rows).toEqual([{ id: otherTenantId }])
    const targetAfter = await deliveryState(targetTenantId)
    for (const [table] of DELIVERY_TABLES) {
      expect(targetAfter[table]).toEqual([])
    }
    expect(await deliveryState(otherTenantId)).toEqual(otherBefore)
  } finally {
    await pg.close()
  }
}, 120000)
