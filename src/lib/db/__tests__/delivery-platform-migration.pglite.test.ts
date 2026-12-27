/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import {
  applyJournaledMigration,
  applyPendingMigrations,
  createMigratedPglite,
} from '../test-support/replay-migrations'
import {
  insertPlatformCollectionSale,
  insertPlatformOrderRow,
  insertPlatformRefundSale,
  seedDeliveryPlatformFixture,
  seedPlatformCatalog,
} from '../test-support/delivery-platform-fixture'

const PREDECESSOR = '0191_kitchen_stations'
const MIGRATION = '0192_restaurant_delivery_platforms'
const PREDECESSOR_SNAPSHOT_ID = 'b1ce892a-a38d-415c-b566-75f48cd4265e'

const NEW_TABLES = [
  'restaurant_delivery_platforms',
  'restaurant_delivery_platform_branches',
  'restaurant_platform_financials',
  'restaurant_platform_financial_lines',
] as const

const ALTERED_TABLES = [
  'accounting_settings',
  'restaurant_orders',
  'sales',
  'waste_log',
] as const

const journal = JSON.parse(readFileSync('drizzle/meta/_journal.json', 'utf8')) as {
  entries: Array<{ idx: number; version: string; when: number; tag: string; breakpoints: boolean }>
}

const snapshot = JSON.parse(readFileSync('drizzle/meta/0192_snapshot.json', 'utf8')) as {
  id: string
  prevId: string
  version: string
  dialect: string
  tables: Record<string, {
    columns: Record<string, { name: string; type: string; notNull: boolean }>
    checkConstraints?: Record<string, { name: string; value: string }>
    indexes?: Record<string, { name: string; isUnique: boolean; where?: string }>
    foreignKeys?: Record<string, { name: string; tableFrom: string; tableTo: string }>
  }>
}

async function createPredecessorDb() {
  const pg = await createMigratedPglite({ until: PREDECESSOR })
  const fixture = await seedDeliveryPlatformFixture(pg)
  return { pg, fixture }
}

async function insertRawOrder(
  pg: PGlite,
  tenantId: string,
  branchId: string,
  orderNo: string,
  columns: Record<string, unknown>,
) {
  const names = Object.keys(columns)
  const values: unknown[] = [tenantId, branchId, orderNo]
  const placeholders = ['$1', '$2', '$3']
  for (const [index, name] of names.entries()) {
    placeholders.push(`$${index + 4}`)
    values.push(columns[name])
  }
  const result = await pg.query<{ id: string }>(
    `insert into restaurant_orders (tenant_id, branch_id, order_no, ${names.join(', ')})
     values (${placeholders.join(', ')}) returning id`,
    values,
  )
  return result.rows[0].id
}

function validPlatformColumns(platformId: string, ref: string, extra: Record<string, unknown> = {}) {
  return {
    order_type: 'delivery',
    delivery_policy_state: 'unclassified',
    delivery_decision_revision: 0,
    delivery_fee: '0.000',
    tip_amount: '0.000',
    delivery_status: 'pending',
    delivery_platform_id: platformId,
    platform_reference: ref,
    platform_name_snapshot: 'Talabat',
    platform_origin: 'manual',
    platform_commission_bps: 2000,
    platform_policy_revision: 1,
    platform_currency: 'KWD',
    platform_accepted_at: '2026-12-26T00:00:00.000Z',
    ...extra,
  }
}

describe('migration 0192 restaurant delivery platforms', () => {
  it('is journaled after 0191 with a newer timestamp and linked snapshot covering all 4 new and 4 altered tables', () => {
    const position = journal.entries.findIndex(entry => entry.tag === MIGRATION)
    expect(position).toBeGreaterThan(0)
    const entry = journal.entries[position]
    const previous = journal.entries[position - 1]
    expect(previous).toMatchObject({ idx: 191, tag: PREDECESSOR })
    expect(entry).toMatchObject({ idx: 192, version: '7', tag: MIGRATION, breakpoints: true })
    expect(entry.when).toBeGreaterThan(previous.when)

    expect(snapshot.prevId).toBe(PREDECESSOR_SNAPSHOT_ID)
    expect(snapshot.version).toBe('7')
    expect(snapshot.dialect).toBe('postgresql')

    for (const table of [...NEW_TABLES, ...ALTERED_TABLES]) {
      expect(snapshot.tables[`public.${table}`]).toBeDefined()
    }

    expect(snapshot.tables['public.accounting_settings'].columns.platform_clearing_account_id).toBeDefined()
    expect(Object.keys(snapshot.tables['public.restaurant_orders'].columns)).toEqual(
      expect.arrayContaining([
        'delivery_platform_id',
        'platform_reference',
        'platform_name_snapshot',
        'platform_origin',
        'platform_commission_bps',
        'platform_policy_revision',
        'platform_currency',
        'platform_accepted_at',
      ]),
    )
    expect(snapshot.tables['public.sales'].columns.delivery_platform_id).toBeDefined()
    expect(Object.keys(snapshot.tables['public.waste_log'].columns)).toEqual(
      expect.arrayContaining([
        'branch_id',
        'source_sale_id',
        'source_sale_item_id',
        'source_operation_key',
      ]),
    )
  })

  it('rolls back atomically on error and preserves historical rows on replay', async () => {
    const { pg, fixture } = await createPredecessorDb()
    try {
      const orderBefore = (
        await pg.query<Record<string, unknown>>(
          'select * from restaurant_orders where id = $1',
          [fixture.historicalDirectOrderId],
        )
      ).rows[0]
      const saleBefore = (
        await pg.query<Record<string, unknown>>(
          'select * from sales where id = $1',
          [fixture.historicalOrdinarySaleId],
        )
      ).rows[0]
      const paymentBefore = (
        await pg.query<Record<string, unknown>>(
          'select * from payments where id = $1',
          [fixture.historicalOrdinaryPaymentId],
        )
      ).rows[0]
      const wasteBefore = (
        await pg.query<Record<string, unknown>>(
          'select * from waste_log where id = $1',
          [fixture.historicalWasteLogId],
        )
      ).rows[0]

      await expect(
        pg.transaction(async tx => {
          await applyJournaledMigration(tx, MIGRATION)
          throw new Error('abort after 0192 DDL')
        }),
      ).rejects.toThrow('abort after 0192 DDL')

      for (const table of NEW_TABLES) {
        const reg = await pg.query<{ rel: string | null }>('select to_regclass($1) as rel', [table])
        expect(reg.rows).toEqual([{ rel: null }])
      }
      expect(
        (await pg.query<Record<string, unknown>>('select * from restaurant_orders where id = $1', [fixture.historicalDirectOrderId])).rows[0],
      ).toEqual(orderBefore)
      expect(
        (await pg.query<Record<string, unknown>>('select * from sales where id = $1', [fixture.historicalOrdinarySaleId])).rows[0],
      ).toEqual(saleBefore)
      expect(
        (await pg.query<Record<string, unknown>>('select * from payments where id = $1', [fixture.historicalOrdinaryPaymentId])).rows[0],
      ).toEqual(paymentBefore)
      expect(
        (await pg.query<Record<string, unknown>>('select * from waste_log where id = $1', [fixture.historicalWasteLogId])).rows[0],
      ).toEqual(wasteBefore)

      await applyPendingMigrations(pg, PREDECESSOR)

      const orderAfter = (
        await pg.query<Record<string, unknown>>(
          'select * from restaurant_orders where id = $1',
          [fixture.historicalDirectOrderId],
        )
      ).rows[0]
      expect(orderAfter).toMatchObject({
        ...orderBefore,
        delivery_platform_id: null,
        platform_reference: null,
        platform_name_snapshot: null,
        platform_origin: null,
        platform_commission_bps: null,
        platform_policy_revision: null,
        platform_currency: null,
        platform_accepted_at: null,
        platform_source: false,
      })

      const saleAfter = (
        await pg.query<Record<string, unknown>>(
          'select * from sales where id = $1',
          [fixture.historicalOrdinarySaleId],
        )
      ).rows[0]
      expect(saleAfter).toMatchObject({
        ...saleBefore,
        delivery_platform_id: null,
        platform_source: false,
      })

      const paymentAfter = (
        await pg.query<Record<string, unknown>>(
          'select * from payments where id = $1',
          [fixture.historicalOrdinaryPaymentId],
        )
      ).rows[0]
      expect(paymentAfter).toEqual(paymentBefore)

      const wasteAfter = (
        await pg.query<Record<string, unknown>>(
          'select * from waste_log where id = $1',
          [fixture.historicalWasteLogId],
        )
      ).rows[0]
      expect(wasteAfter).toMatchObject({
        ...wasteBefore,
        branch_id: null,
        source_sale_id: null,
        source_sale_item_id: null,
        source_operation_key: null,
      })
    } finally {
      await pg.close()
    }
  }, 120_000)

  it('enforces platform catalogue and branch config constraints and mutation guards', async () => {
    const { pg, fixture } = await createPredecessorDb()
    try {
      await applyPendingMigrations(pg, PREDECESSOR)
      const catalog = await seedPlatformCatalog(pg, fixture)
      const aTalabatId = catalog.platforms.aTalabat.id
      const aOwnerId = fixture.a.roles.owner.id

      // Duplicate name_key per tenant rejected even when inactive (AC-005).
      await pg.query(
        `update restaurant_delivery_platforms
         set active = false, revision = revision + 1, updated_by = $2, updated_at = now()
         where id = $1`,
        [catalog.platforms.aDeliveroo.id, aOwnerId],
      )
      await expect(
        pg.query(
          `insert into restaurant_delivery_platforms
             (tenant_id, name, name_key, active, revision, created_by, updated_by)
           values ($1, 'deliveroo', 'deliveroo', true, 1, $2, $2)`,
          [fixture.a.tenantId, aOwnerId],
        ),
      ).rejects.toMatchObject({ code: '23505' })

      // Trimmed, non-empty, no control characters.
      for (const badName of ['', '   ', ' Talabat', 'Talabat ', 'Talabat\n1', 'Talabat\u0007']) {
        await expect(
          pg.query(
            `insert into restaurant_delivery_platforms
               (tenant_id, name, name_key, active, revision, created_by, updated_by)
             values ($1, $2, $3, true, 1, $4, $4)`,
            [fixture.a.tenantId, badName, `bad-${randomUUID()}`, aOwnerId],
          ),
        ).rejects.toMatchObject({ code: '23514' })
      }

      // Immutable identity and revision +1 guard on restaurant_delivery_platforms.
      await expect(
        pg.query(
          'update restaurant_delivery_platforms set id = $2, revision = revision + 1 where id = $1',
          [aTalabatId, randomUUID()],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_IDENTITY_LOCKED/) })
      await expect(
        pg.query(
          'update restaurant_delivery_platforms set tenant_id = $2, revision = revision + 1 where id = $1',
          [aTalabatId, fixture.b.tenantId],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_IDENTITY_LOCKED/) })
      await expect(
        pg.query(
          'update restaurant_delivery_platforms set created_by = $2, revision = revision + 1 where id = $1',
          [aTalabatId, fixture.a.roles.manager.id],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_IDENTITY_LOCKED/) })
      await expect(
        pg.query(
          `update restaurant_delivery_platforms set created_at = '2020-01-01T00:00:00.000Z', revision = revision + 1 where id = $1`,
          [aTalabatId],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_IDENTITY_LOCKED/) })
      await expect(
        pg.query(
          `update restaurant_delivery_platforms set name = 'Renamed', revision = revision where id = $1`,
          [aTalabatId],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_REVISION_INVALID/) })
      await expect(
        pg.query(
          `update restaurant_delivery_platforms set name = 'Renamed', revision = revision + 2 where id = $1`,
          [aTalabatId],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_REVISION_INVALID/) })

      // Branch commission_bps boundaries: 0, 2000, 2250, 10000 allowed; -1 and 10001 rejected (AC-004).
      for (const bps of [0, 2000, 2250, 10000]) {
        const res = await pg.query<{ commission_bps: number }>(
          `update restaurant_delivery_platform_branches
           set commission_bps = $3, revision = revision + 1, updated_by = $4, updated_at = now()
           where tenant_id = $1 and platform_id = $2 and branch_id = $5
           returning commission_bps`,
          [fixture.a.tenantId, aTalabatId, bps, aOwnerId, fixture.a1.branchId],
        )
        expect(res.rows[0].commission_bps).toBe(bps)
      }
      for (const badBps of [-1, 10001]) {
        await expect(
          pg.query(
            `update restaurant_delivery_platform_branches
             set commission_bps = $3, revision = revision + 1, updated_by = $4, updated_at = now()
             where tenant_id = $1 and platform_id = $2 and branch_id = $5`,
            [fixture.a.tenantId, aTalabatId, badBps, aOwnerId, fixture.a1.branchId],
          ),
        ).rejects.toMatchObject({ code: '23514' })
      }
      // Disabled row remains durable and revision +1 is enforced.
      await pg.query(
        `update restaurant_delivery_platform_branches
         set enabled = false, revision = revision + 1, updated_by = $3, updated_at = now()
         where tenant_id = $1 and platform_id = $2 and branch_id = $4`,
        [fixture.a.tenantId, aTalabatId, aOwnerId, fixture.a1.branchId],
      )
      await expect(
        pg.query(
          `update restaurant_delivery_platform_branches
           set enabled = true, revision = revision
           where tenant_id = $1 and platform_id = $2 and branch_id = $3`,
          [fixture.a.tenantId, aTalabatId, fixture.a1.branchId],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_REVISION_INVALID/) })
      const stillDisabled = await pg.query<{ enabled: boolean }>(
        `select enabled from restaurant_delivery_platform_branches
         where tenant_id = $1 and platform_id = $2 and branch_id = $3`,
        [fixture.a.tenantId, aTalabatId, fixture.a1.branchId],
      )
      expect(stillDisabled.rows).toEqual([{ enabled: false }])
    } finally {
      await pg.close()
    }
  }, 120_000)

  it('enforces restaurant_orders platform identity checks, uniqueness, and immutability', async () => {
    const { pg, fixture } = await createPredecessorDb()
    try {
      await applyPendingMigrations(pg, PREDECESSOR)
      const catalog = await seedPlatformCatalog(pg, fixture)
      const aTalabatId = catalog.platforms.aTalabat.id
      const aDeliverooId = catalog.platforms.aDeliveroo.id
      const tA = fixture.a.tenantId
      const a1 = fixture.a1.branchId
      const a2 = fixture.a2.branchId
      const cashierId = fixture.a.roles.cashier.id

      // Incomplete platform column set rejected.
      await expect(
        insertRawOrder(pg, tA, a1, 'PLAT-PARTIAL', {
          order_type: 'delivery',
          delivery_platform_id: aTalabatId,
          platform_reference: 'TB-PARTIAL',
        }),
      ).rejects.toMatchObject({ code: '23514' })

      // Incompatible order attributes rejected.
      const invalidVariants: Array<[string, Record<string, unknown>]> = [
        ['non-delivery', { order_type: 'takeaway' }],
        ['non-zero delivery_fee', { delivery_fee: '0.500' }],
        ['non-zero tip_amount', { tip_amount: '0.250' }],
        ['non-unclassified delivery_policy_state', { delivery_policy_state: 'manual' }],
        ['null delivery_policy_state', { delivery_policy_state: null }],
        ['non-manual origin', { platform_origin: 'api' }],
        ['unsupported currency', { platform_currency: 'USD' }],
        ['non-null delivery_address', { delivery_address: 'Salmiya' }],
        ['non-null delivery_phone', { delivery_phone: '+96550000000' }],
        ['non-null delivery_notes', { delivery_notes: 'Ring bell' }],
        ['non-null driver_name', { driver_name: 'Driver 1' }],
        ['non-null driver_phone', { driver_phone: '+96550000009' }],
        ['non-null split_mode', { split_mode: 'equal' }],
        ['non-null client_order_id', { client_order_id: randomUUID() }],
      ]
      for (const [label, override] of invalidVariants) {
        await expect(
          insertRawOrder(
            pg,
            tA,
            a1,
            `PLAT-BAD-${randomUUID().slice(0, 8)}`,
            validPlatformColumns(aTalabatId, `BAD-${label}-${randomUUID().slice(0, 6)}`, {
              created_by: cashierId,
              ...override,
            }),
          ),
        ).rejects.toMatchObject({ code: '23514' })
      }

      // Case sensitivity, leading zeros, different platform, and different branch all succeed (AC-014, AC-083).
      const ord1 = await insertPlatformOrderRow(pg, {
        tenantId: tA,
        branchId: a1,
        orderNo: 'RO-P-1',
        platformId: aTalabatId,
        platformReference: 'TB-84',
        platformNameSnapshot: 'Talabat',
        commissionBps: 2000,
        createdBy: cashierId,
        status: 'cancelled',
      })
      const ord2 = await insertPlatformOrderRow(pg, {
        tenantId: tA,
        branchId: a1,
        orderNo: 'RO-P-2',
        platformId: aTalabatId,
        platformReference: 'tb-84',
        platformNameSnapshot: 'Talabat',
        commissionBps: 2000,
        createdBy: cashierId,
      })
      const ord3 = await insertPlatformOrderRow(pg, {
        tenantId: tA,
        branchId: a1,
        orderNo: 'RO-P-3',
        platformId: aTalabatId,
        platformReference: '00084',
        platformNameSnapshot: 'Talabat',
        commissionBps: 2000,
        createdBy: cashierId,
      })
      const ord4 = await insertPlatformOrderRow(pg, {
        tenantId: tA,
        branchId: a1,
        orderNo: 'RO-P-4',
        platformId: aTalabatId,
        platformReference: '84',
        platformNameSnapshot: 'Talabat',
        commissionBps: 2000,
        createdBy: cashierId,
      })
      const ord5 = await insertPlatformOrderRow(pg, {
        tenantId: tA,
        branchId: a1,
        orderNo: 'RO-P-5',
        platformId: aDeliverooId,
        platformReference: 'TB-84',
        platformNameSnapshot: 'Deliveroo',
        commissionBps: 1500,
        createdBy: cashierId,
      })
      const ord6 = await insertPlatformOrderRow(pg, {
        tenantId: tA,
        branchId: a2,
        orderNo: 'RO-P-6',
        platformId: aTalabatId,
        platformReference: 'TB-84',
        platformNameSnapshot: 'Talabat',
        commissionBps: 2250,
        createdBy: cashierId,
      })
      expect([ord1, ord2, ord3, ord4, ord5, ord6].every(Boolean)).toBe(true)

      // Duplicate on same (tenant, branch, platform, reference) fails even after cancellation (AC-015).
      await expect(
        insertPlatformOrderRow(pg, {
          tenantId: tA,
          branchId: a1,
          orderNo: 'RO-P-DUP',
          platformId: aTalabatId,
          platformReference: 'TB-84',
          platformNameSnapshot: 'Talabat',
          commissionBps: 2000,
          createdBy: cashierId,
        }),
      ).rejects.toMatchObject({ code: '23505', constraint: 'ro_platform_identity_uidx' })

      // Direct order cannot be converted to platform order (AC-018).
      await expect(
        pg.query(
          `update restaurant_orders
           set delivery_platform_id = $2, platform_reference = 'TB-CONVERT',
               platform_name_snapshot = 'Talabat', platform_origin = 'manual',
               platform_commission_bps = 2000, platform_policy_revision = 1,
               platform_currency = 'KWD', platform_accepted_at = now(),
               delivery_fee = '0.000', delivery_policy_state = 'unclassified',
               delivery_address = null, delivery_phone = null
           where id = $1`,
          [fixture.historicalDirectOrderId, aTalabatId],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_IDENTITY_LOCKED/) })

      // New platform order inserted with a pre-existing non-null sale_id is rejected (Sol R2 P1 #3).
      await expect(
        insertRawOrder(
          pg,
          tA,
          a1,
          'PLAT-WITH-SALE',
          validPlatformColumns(aTalabatId, 'TB-WITH-SALE', {
            created_by: cashierId,
            sale_id: fixture.historicalOrdinarySaleId,
          }),
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_INELIGIBLE/) })

      // Platform immutable fields cannot change after save.
      for (const assignment of [
        `platform_reference = 'TB-CHANGED'`,
        `platform_name_snapshot = 'Other'`,
        `platform_commission_bps = 2500`,
        `delivery_platform_id = '${aDeliverooId}'`,
      ]) {
        await expect(
          pg.query(`update restaurant_orders set ${assignment} where id = $1`, [ord2]),
        ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_IDENTITY_LOCKED/) })
      }

      // Deleting a platform order as non-super app_user is rejected.
      let inTx = false
      try {
        await pg.query('BEGIN')
        inTx = true
        await pg.query(`select set_config('app.tenant_id', $1, true)`, [tA])
        await pg.query(`select set_config('app.branch_ids', $1, true)`, [a1])
        await pg.query('SET LOCAL ROLE app_user')
        let err: { code?: string; message?: string } | undefined
        try {
          await pg.query('delete from restaurant_orders where id = $1', [ord2])
        } catch (e) {
          err = e as { code?: string; message?: string }
        }
        expect(['23514', '42501']).toContain(err?.code)
      } finally {
        if (inTx) await pg.query('ROLLBACK')
      }
    } finally {
      await pg.close()
    }
  }, 120_000)

  it('enforces sales marker, payment ban, financial immutability, refund bounds, line dispositions, and waste links', async () => {
    const { pg, fixture } = await createPredecessorDb()
    try {
      await applyPendingMigrations(pg, PREDECESSOR)
      const catalog = await seedPlatformCatalog(pg, fixture)
      const tA = fixture.a.tenantId
      const a1 = fixture.a1.branchId
      const platformId = catalog.platforms.aTalabat.id
      const cashierId = fixture.a.roles.cashier.id
      const managerId = fixture.a.roles.manager.id
      const burger = fixture.a1.items.burger
      const fries = fixture.a1.items.fries

      const orderId = await insertPlatformOrderRow(pg, {
        tenantId: tA,
        branchId: a1,
        orderNo: 'RO-FIN-1',
        platformId,
        platformReference: 'TB-FIN-001',
        platformNameSnapshot: 'Talabat',
        commissionBps: 2000,
        createdBy: cashierId,
        subtotal: '10.000',
        taxAmount: '0.500',
        total: '10.500',
        status: 'completed',
      })

      // NULL restaurant_order_type on a platform sale must be rejected by sales_platform_marker_check
      // (regression guard for SQL three-valued logic in CHECK constraints).
      await expect(
        pg.query(
          `insert into sales
             (tenant_id, branch_id, invoice_no, status, is_return, return_against,
              subtotal, discount_amount, tax_amount, total, paid_amount, payment_method,
              customer_id, restaurant_order_id, restaurant_order_no, restaurant_order_type,
              delivery_platform_id, delivery_fee_charged, tip_amount, service_amount,
              cash_tendered, change_amount, restaurant_bill_part_id, restaurant_receipt_evidence,
              offline_receipt_no, created_by)
           values
             ($1, $2, 'INV-PLAT-NULL-TYPE', 'completed', false, null,
              '10.000', '0.000', '0.500', '10.500', '10.500', null,
              null, $3, 'RO-FIN-1', null,
              $4, '0.000', '0.000', '0.000',
              null, null, null, null,
              null, $5)`,
          [tA, a1, orderId, platformId, cashierId],
        ),
      ).rejects.toMatchObject({ code: '23514', constraint: 'sales_platform_marker_check' })

      // Unmarked ordinary sale pointing at a platform order rejected by guard_sales_platform_marker.
      await expect(
        pg.query(
          `insert into sales
             (tenant_id, branch_id, invoice_no, status, is_return, return_against,
              subtotal, discount_amount, tax_amount, total, paid_amount, payment_method,
              restaurant_order_id, restaurant_order_no, restaurant_order_type,
              delivery_platform_id, created_by)
           values
             ($1, $2, 'INV-ORD-ON-PLAT', 'completed', false, null,
              '10.000', '0.000', '0.500', '10.500', '10.500', 'cash',
              $3, 'RO-FIN-1', 'delivery',
              null, $4)`,
          [tA, a1, orderId, cashierId],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_INELIGIBLE/) })

      // Platform collection INSERT must require status = 'completed' (Sol R3 P1 #3).
      const expectNonCompletedRejected = async (promise: Promise<unknown>) => {
        let err: { code?: string; constraint?: string; message?: string } | undefined
        try {
          await promise
        } catch (e) {
          err = e as { code?: string; constraint?: string; message?: string }
        }
        expect(err?.code).toBe('23514')
        expect(
          err?.constraint === 'sales_platform_marker_check' || /PLATFORM_INELIGIBLE/.test(err?.message ?? ''),
        ).toBe(true)
      }
      for (const [badStatus, invoiceNo] of [
        ['pending', 'INV-PLAT-PENDING'],
        ['void', 'INV-PLAT-VOID-INS'],
      ] as const) {
        await expectNonCompletedRejected(
          pg.query(
            `insert into sales
               (tenant_id, branch_id, invoice_no, status, is_return, return_against,
                subtotal, discount_amount, tax_amount, total, paid_amount, payment_method,
                customer_id, restaurant_order_id, restaurant_order_no, restaurant_order_type,
                delivery_platform_id, delivery_fee_charged, tip_amount, service_amount,
                cash_tendered, change_amount, restaurant_bill_part_id, restaurant_receipt_evidence,
                offline_receipt_no, created_by)
             values
               ($1, $2, $3, $4::sale_status, false, null,
                '10.000', '0.000', '0.500', '10.500', '10.500', null,
                null, $5, 'RO-FIN-1', 'delivery',
                $6, '0.000', '0.000', '0.000',
                null, null, null, null,
                null, $7)`,
            [tA, a1, invoiceNo, badStatus, orderId, platformId, cashierId],
          ),
        )
      }

      const collection = await insertPlatformCollectionSale(pg, {
        tenantId: tA,
        branchId: a1,
        orderId,
        orderNo: 'RO-FIN-1',
        platformId,
        invoiceNo: 'INV-PLAT-1',
        itemId: burger.id,
        itemName: burger.name,
        quantity: '5.000',
        unitPrice: '2.000',
        subtotal: '10.000',
        taxAmount: '0.500',
        total: '10.500',
        createdBy: cashierId,
      })

      // Platform return INSERT must require status = 'completed' (Sol R3 P1 #3).
      for (const [badStatus, invoiceNo] of [
        ['pending', 'RET-PLAT-PENDING'],
        ['void', 'RET-PLAT-VOID-INS'],
      ] as const) {
        await expectNonCompletedRejected(
          pg.query(
            `insert into sales
               (tenant_id, branch_id, original_branch_id, invoice_no, status, is_return, return_against,
                subtotal, discount_amount, tax_amount, total, paid_amount, payment_method,
                customer_id, restaurant_order_id, restaurant_order_no, restaurant_order_type,
                delivery_platform_id, delivery_fee_charged, tip_amount, service_amount,
                cash_tendered, change_amount, restaurant_bill_part_id, restaurant_receipt_evidence,
                offline_receipt_no, created_by)
             values
               ($1, $2, $2, $3, $4::sale_status, true, $5,
                '-2.000', '0.000', '-0.100', '-2.100', '-2.100', null,
                null, $6, 'RO-FIN-1', 'delivery',
                $7, '0.000', '0.000', '0.000',
                null, null, null, null,
                null, $8)`,
            [tA, a1, invoiceNo, badStatus, collection.saleId, orderId, platformId, managerId],
          ),
        )
      }

      // Unreferenced platform collection sale (no sale_items, no rpf row, no restaurant_orders.sale_id link)
      // cannot be deleted by non-super app_user (DeepSeek R2 P2 #4: exercises trigger/grant rather than FK).
      const unreferencedOrderId = await insertPlatformOrderRow(pg, {
        tenantId: tA,
        branchId: a1,
        orderNo: 'RO-FIN-DEL',
        platformId,
        platformReference: 'TB-FIN-DEL',
        platformNameSnapshot: 'Talabat',
        commissionBps: 2000,
        createdBy: cashierId,
        subtotal: '2.000',
        taxAmount: '0.100',
        total: '2.100',
        status: 'completed',
      })
      const unreferencedSaleId = (
        await pg.query<{ id: string }>(
          `insert into sales
             (tenant_id, branch_id, invoice_no, status, is_return, return_against,
              subtotal, discount_amount, tax_amount, total, paid_amount, payment_method,
              customer_id, restaurant_order_id, restaurant_order_no, restaurant_order_type,
              delivery_platform_id, delivery_fee_charged, tip_amount, service_amount,
              cash_tendered, change_amount, restaurant_bill_part_id, restaurant_receipt_evidence,
              offline_receipt_no, created_by)
           values
             ($1, $2, 'INV-PLAT-DEL', 'completed', false, null,
              '2.000', '0.000', '0.100', '2.100', '2.100', null,
              null, $3, 'RO-FIN-DEL', 'delivery',
              $4, '0.000', '0.000', '0.000',
              null, null, null, null,
              null, $5)
           returning id`,
          [tA, a1, unreferencedOrderId, platformId, cashierId],
        )
      ).rows[0].id
      let inDelTx = false
      try {
        await pg.query('BEGIN')
        inDelTx = true
        await pg.query(`select set_config('app.tenant_id', $1, true)`, [tA])
        await pg.query(`select set_config('app.branch_ids', $1, true)`, [a1])
        await pg.query('SET LOCAL ROLE app_user')
        let err: { code?: string; message?: string } | undefined
        try {
          await pg.query('delete from sales where id = $1', [unreferencedSaleId])
        } catch (e) {
          err = e as { code?: string; message?: string }
        }
        expect(['23514', '42501']).toContain(err?.code)
      } finally {
        if (inDelTx) await pg.query('ROLLBACK')
      }
      expect(
        (await pg.query<{ id: string }>('select id from sales where id = $1', [unreferencedSaleId])).rows,
      ).toEqual([{ id: unreferencedSaleId }])

      // Unmarked ordinary return pointing at a platform sale rejected by guard_sales_platform_marker.
      await expect(
        pg.query(
          `insert into sales
             (tenant_id, branch_id, original_branch_id, invoice_no, status, is_return, return_against,
              subtotal, discount_amount, tax_amount, total, paid_amount, payment_method,
              delivery_platform_id, created_by)
           values
             ($1, $2, $2, 'RET-ORD-ON-PLAT', 'completed', true, $3,
              '-2.000', '0.000', '-0.100', '-2.100', '-2.100', 'cash',
              null, $4)`,
          [tA, a1, collection.saleId, managerId],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_INELIGIBLE/) })

      // First-time link of an ordinary/foreign sale onto a platform order rejected before sale_id is set.
      await expect(
        pg.query('update restaurant_orders set sale_id = $2 where id = $1', [orderId, fixture.historicalOrdinarySaleId]),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_INELIGIBLE/) })

      // Linking sale_id once succeeds; changing or clearing sale_id afterwards is rejected.
      await pg.query('update restaurant_orders set sale_id = $2 where id = $1', [orderId, collection.saleId])
      await expect(
        pg.query('update restaurant_orders set sale_id = null where id = $1', [orderId]),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_IDENTITY_LOCKED/) })

      // Second live collection sale for the same platform order fails with unique violation (23505)
      // (sale_live_order and sales_platform_order_once_uidx both guard live invoices).
      await expect(
        insertPlatformCollectionSale(pg, {
          tenantId: tA,
          branchId: a1,
          orderId,
          orderNo: 'RO-FIN-1',
          platformId,
          invoiceNo: 'INV-PLAT-DUP',
          itemId: burger.id,
          itemName: burger.name,
          createdBy: cashierId,
        }),
      ).rejects.toMatchObject({ code: '23505' })

      // Voided-invoice scenario: voiding releases sale_live_order (WHERE status <> 'void'), so
      // sales_platform_order_once_uidx specifically blocks a second non-return platform sale.
      const orderVoidedId = await insertPlatformOrderRow(pg, {
        tenantId: tA,
        branchId: a1,
        orderNo: 'RO-FIN-VOID',
        platformId,
        platformReference: 'TB-FIN-VOID',
        platformNameSnapshot: 'Talabat',
        commissionBps: 2000,
        createdBy: cashierId,
        subtotal: '4.000',
        taxAmount: '0.200',
        total: '4.200',
        status: 'completed',
      })
      const voidedCollection = await insertPlatformCollectionSale(pg, {
        tenantId: tA,
        branchId: a1,
        orderId: orderVoidedId,
        orderNo: 'RO-FIN-VOID',
        platformId,
        invoiceNo: 'INV-PLAT-VOID',
        itemId: burger.id,
        itemName: burger.name,
        quantity: '2.000',
        unitPrice: '2.000',
        subtotal: '4.000',
        taxAmount: '0.200',
        total: '4.200',
        createdBy: cashierId,
      })
      await pg.query('update restaurant_orders set sale_id = $2 where id = $1', [orderVoidedId, voidedCollection.saleId])
      const voidedOpKey = randomUUID()
      await pg.query(
        `insert into restaurant_platform_financials
           (tenant_id, branch_id, sale_id, order_id, platform_id, kind, original_sale_id,
            currency, commission_bps, eligible_base, restaurant_discount, tax_amount,
            gross_amount, estimated_commission, confirmed_by, confirmed_at, reason,
            clearing_account_id, posted, operation_key)
         values
           ($1, $2, $3, $4, $5, 'collection', null,
            'KWD', 2000, '4.000', '0.000', '0.200',
            '4.200', '0.800', $6, now(), null,
            $7, true, $8)`,
        [tA, a1, voidedCollection.saleId, orderVoidedId, platformId, cashierId, fixture.a.accounts.platformClearing, voidedOpKey],
      )
      await pg.query(
        `insert into restaurant_platform_financial_lines
           (tenant_id, branch_id, sale_id, sale_item_id, original_sale_item_id,
            eligible_base, discount_share, tax_share, gross_share, restock_quantity, waste_quantity)
         values ($1, $2, $3, $4, null, '4.000', '0.000', '0.200', '4.200', '0.000', '0.000')`,
        [tA, a1, voidedCollection.saleId, voidedCollection.saleItemId],
      )
      await pg.query(`update sales set status = 'void' where id = $1`, [voidedCollection.saleId])

      await expect(
        insertPlatformCollectionSale(pg, {
          tenantId: tA,
          branchId: a1,
          orderId: orderVoidedId,
          orderNo: 'RO-FIN-VOID',
          platformId,
          invoiceNo: 'INV-PLAT-VOID-DUP',
          itemId: burger.id,
          itemName: burger.name,
          quantity: '2.000',
          unitPrice: '2.000',
          subtotal: '4.000',
          taxAmount: '0.200',
          total: '4.200',
          createdBy: cashierId,
        }),
      ).rejects.toMatchObject({ code: '23505', constraint: 'sales_platform_order_once_uidx' })

      // Flipping a voided platform sale back to completed is rejected.
      await expect(
        pg.query(`update sales set status = 'completed' where id = $1`, [voidedCollection.saleId]),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_FINANCIAL_IMMUTABLE/) })

      // Mutually exclusive refund and void: returning against a voided platform sale is rejected (Sol R2 P1 #5).
      await expect(
        insertPlatformRefundSale(pg, {
          tenantId: tA,
          branchId: a1,
          originalBranchId: a1,
          orderId: orderVoidedId,
          orderNo: 'RO-FIN-VOID',
          platformId,
          originalSaleId: voidedCollection.saleId,
          originalSaleItemId: voidedCollection.saleItemId,
          invoiceNo: 'RET-ON-VOIDED',
          itemId: burger.id,
          itemName: burger.name,
          quantity: '-1.000',
          subtotal: '-2.000',
          taxAmount: '-0.100',
          total: '-2.100',
          createdBy: managerId,
        }),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_INELIGIBLE/) })

      // Ordinary payment on a platform sale rejected by guard_platform_sale_no_payments (AC-044).
      await expect(
        pg.query(
          `insert into payments (tenant_id, sale_id, branch_id, amount, method, reference)
           values ($1, $2, $3, '10.500', 'cash', 'illegal')`,
          [tA, collection.saleId, a1],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_TENDER_NOT_ALLOWED/) })

      // Financial parity: gross_amount disagreeing with sales.total rejected.
      await expect(
        pg.query(
          `insert into restaurant_platform_financials
             (tenant_id, branch_id, sale_id, order_id, platform_id, kind, original_sale_id,
              currency, commission_bps, eligible_base, restaurant_discount, tax_amount,
              gross_amount, estimated_commission, confirmed_by, confirmed_at, reason,
              clearing_account_id, posted, operation_key)
           values
             ($1, $2, $3, $4, $5, 'collection', null,
              'KWD', 2000, '10.000', '0.000', '0.500',
              '9.999', '2.000', $6, now(), null,
              $7, true, $8)`,
          [tA, a1, collection.saleId, orderId, platformId, cashierId, fixture.a.accounts.platformClearing, randomUUID()],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_INELIGIBLE/) })

      // Platform sale amounts are immutable.
      await expect(
        pg.query(
          `update sales set total = '11.000', paid_amount = '11.000' where id = $1`,
          [collection.saleId],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_FINANCIAL_IMMUTABLE/) })
      await expect(
        pg.query(
          `update sales set tax_amount = '0.600' where id = $1`,
          [collection.saleId],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_FINANCIAL_IMMUTABLE/) })

      // Platform sale_items rows are immutable (Sol R2 P1 #6, Sol R3 P1 #2).
      await expect(
        pg.query(
          `update sale_items set quantity = '9.000' where id = $1`,
          [collection.saleItemId],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_FINANCIAL_IMMUTABLE/) })
      await expect(
        pg.query(
          `update sale_items set item_id = $2 where id = $1`,
          [collection.saleItemId, fries.id],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_FINANCIAL_IMMUTABLE/) })
      await expect(
        pg.query(
          `update sale_items set item_name = 'Tampered' where id = $1`,
          [collection.saleItemId],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_FINANCIAL_IMMUTABLE/) })

      // Valid collection financial row & line.
      const opKey1 = randomUUID()
      await pg.query(
        `insert into restaurant_platform_financials
           (tenant_id, branch_id, sale_id, order_id, platform_id, kind, original_sale_id,
            currency, commission_bps, eligible_base, restaurant_discount, tax_amount,
            gross_amount, estimated_commission, confirmed_by, confirmed_at, reason,
            clearing_account_id, posted, operation_key)
         values
           ($1, $2, $3, $4, $5, 'collection', null,
            'KWD', 2000, '10.000', '0.000', '0.500',
            '10.500', '2.000', $6, now(), null,
            $7, true, $8)`,
        [tA, a1, collection.saleId, orderId, platformId, cashierId, fixture.a.accounts.platformClearing, opKey1],
      )
      await pg.query(
        `insert into restaurant_platform_financial_lines
           (tenant_id, branch_id, sale_id, sale_item_id, original_sale_item_id,
            eligible_base, discount_share, tax_share, gross_share, restock_quantity, waste_quantity)
         values ($1, $2, $3, $4, null, '10.000', '0.000', '0.500', '10.500', '0.000', '0.000')`,
        [tA, a1, collection.saleId, collection.saleItemId],
      )

      // Post-acceptance INSERT into sale_items on accepted collection is rejected (DeepSeek R3 F1 P2).
      await expect(
        pg.query(
          `insert into sale_items
             (tenant_id, sale_id, item_id, item_name, quantity, unit_price, discount, tax, tax_amount, total)
           values ($1, $2, $3, 'Injected', '1.000', '1.000', '0.000', '0.000', '0.000', '1.000')`,
          [tA, collection.saleId, burger.id],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_FINANCIAL_IMMUTABLE/) })

      // Superuser UPDATE on immutable financial tables rejected by trigger (23514).
      await expect(
        pg.query(
          `update restaurant_platform_financials set gross_amount = '9.000' where tenant_id = $1 and sale_id = $2`,
          [tA, collection.saleId],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_FINANCIAL_IMMUTABLE/) })
      await expect(
        pg.query(
          `update restaurant_platform_financial_lines set gross_share = '9.000' where tenant_id = $1 and sale_item_id = $2`,
          [tA, collection.saleItemId],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_FINANCIAL_IMMUTABLE/) })

      // Valid partial refund (2 of 5 units: 4.000 base, 0.200 tax, 4.200 gross, 0.800 commission).
      const refund1 = await insertPlatformRefundSale(pg, {
        tenantId: tA,
        branchId: a1,
        originalBranchId: a1,
        orderId,
        orderNo: 'RO-FIN-1',
        platformId,
        originalSaleId: collection.saleId,
        originalSaleItemId: collection.saleItemId,
        invoiceNo: 'RET-PLAT-1',
        itemId: burger.id,
        itemName: burger.name,
        quantity: '-2.000',
        subtotal: '-4.000',
        taxAmount: '-0.200',
        total: '-4.200',
        createdBy: managerId,
      })
      const refundOp1 = randomUUID()
      await pg.query(
        `insert into restaurant_platform_financials
           (tenant_id, branch_id, sale_id, order_id, platform_id, kind, original_sale_id,
            currency, commission_bps, eligible_base, restaurant_discount, tax_amount,
            gross_amount, estimated_commission, confirmed_by, confirmed_at, reason,
            clearing_account_id, posted, operation_key)
         values
           ($1, $2, $3, $4, $5, 'refund', $6,
            'KWD', 2000, '4.000', '0.000', '0.200',
            '4.200', '0.800', $7, now(), 'Confirmed refund',
            $8, true, $9)`,
        [tA, a1, refund1.saleId, orderId, platformId, collection.saleId, managerId, fixture.a.accounts.platformClearing, refundOp1],
      )

      // Zero disposition, under-disposition, and over-quantity disposition rejected on refund lines (AC-104).
      await expect(
        pg.query(
          `insert into restaurant_platform_financial_lines
             (tenant_id, branch_id, sale_id, sale_item_id, original_sale_item_id,
              eligible_base, discount_share, tax_share, gross_share, restock_quantity, waste_quantity)
           values ($1, $2, $3, $4, $5, '4.000', '0.000', '0.200', '4.200', '0.000', '0.000')`,
          [tA, a1, refund1.saleId, refund1.saleItemId, collection.saleItemId],
        ),
      ).rejects.toMatchObject({ code: '23514' })
      await expect(
        pg.query(
          `insert into restaurant_platform_financial_lines
             (tenant_id, branch_id, sale_id, sale_item_id, original_sale_item_id,
              eligible_base, discount_share, tax_share, gross_share, restock_quantity, waste_quantity)
           values ($1, $2, $3, $4, $5, '4.000', '0.000', '0.200', '4.200', '0.000', '1.000')`,
          [tA, a1, refund1.saleId, refund1.saleItemId, collection.saleItemId],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_INELIGIBLE/) })
      await expect(
        pg.query(
          `insert into restaurant_platform_financial_lines
             (tenant_id, branch_id, sale_id, sale_item_id, original_sale_item_id,
              eligible_base, discount_share, tax_share, gross_share, restock_quantity, waste_quantity)
           values ($1, $2, $3, $4, $5, '4.000', '0.000', '0.200', '4.200', '1.000', '2.000')`,
          [tA, a1, refund1.saleId, refund1.saleItemId, collection.saleItemId],
        ),
      ).rejects.toMatchObject({ code: '23514' })

      // Valid refund line disposition (2.000 waste).
      await pg.query(
        `insert into restaurant_platform_financial_lines
           (tenant_id, branch_id, sale_id, sale_item_id, original_sale_item_id,
            eligible_base, discount_share, tax_share, gross_share, restock_quantity, waste_quantity)
         values ($1, $2, $3, $4, $5, '4.000', '0.000', '0.200', '4.200', '0.000', '2.000')`,
        [tA, a1, refund1.saleId, refund1.saleItemId, collection.saleItemId],
      )

      // Mutually exclusive refund and void: voiding a platform sale after a refund exists is rejected (Sol R2 P1 #5).
      await expect(
        pg.query(`update sales set status = 'void' where id = $1`, [collection.saleId]),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_INELIGIBLE/) })

      // Cumulative refund line quantity exceeding original sold quantity (2 + 4 = 6 > 5)
      // while the financial header stays within monetary bounds (4.000/4.200).
      const qtyExcessRefund = await insertPlatformRefundSale(pg, {
        tenantId: tA,
        branchId: a1,
        originalBranchId: a1,
        orderId,
        orderNo: 'RO-FIN-1',
        platformId,
        originalSaleId: collection.saleId,
        originalSaleItemId: collection.saleItemId,
        invoiceNo: 'RET-PLAT-QTY-EXCESS',
        itemId: burger.id,
        itemName: burger.name,
        quantity: '-4.000',
        unitPrice: '1.000',
        subtotal: '-4.000',
        taxAmount: '-0.200',
        total: '-4.200',
        createdBy: managerId,
      })
      await pg.query(
        `insert into restaurant_platform_financials
           (tenant_id, branch_id, sale_id, order_id, platform_id, kind, original_sale_id,
            currency, commission_bps, eligible_base, restaurant_discount, tax_amount,
            gross_amount, estimated_commission, confirmed_by, confirmed_at, reason,
            clearing_account_id, posted, operation_key)
         values
           ($1, $2, $3, $4, $5, 'refund', $6,
            'KWD', 2000, '4.000', '0.000', '0.200',
            '4.200', '0.800', $7, now(), 'Qty excess refund',
            $8, true, $9)`,
        [tA, a1, qtyExcessRefund.saleId, orderId, platformId, collection.saleId, managerId, fixture.a.accounts.platformClearing, randomUUID()],
      )
      await expect(
        pg.query(
          `insert into restaurant_platform_financial_lines
             (tenant_id, branch_id, sale_id, sale_item_id, original_sale_item_id,
              eligible_base, discount_share, tax_share, gross_share, restock_quantity, waste_quantity)
           values ($1, $2, $3, $4, $5, '4.000', '0.000', '0.200', '4.200', '0.000', '4.000')`,
          [tA, a1, qtyExcessRefund.saleId, qtyExcessRefund.saleItemId, collection.saleItemId],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_REFUND_EXCEEDED/) })

      // Refund line item_id must match original_sale_line.item_id (Sol R2 P1 #6).
      const wrongItemRefund = await insertPlatformRefundSale(pg, {
        tenantId: tA,
        branchId: a1,
        originalBranchId: a1,
        orderId,
        orderNo: 'RO-FIN-1',
        platformId,
        originalSaleId: collection.saleId,
        originalSaleItemId: collection.saleItemId,
        invoiceNo: 'RET-PLAT-WRONG-ITEM',
        itemId: fries.id,
        itemName: fries.name,
        quantity: '-1.000',
        unitPrice: '2.000',
        subtotal: '-2.000',
        taxAmount: '-0.100',
        total: '-2.100',
        createdBy: managerId,
      })
      await pg.query(
        `insert into restaurant_platform_financials
           (tenant_id, branch_id, sale_id, order_id, platform_id, kind, original_sale_id,
            currency, commission_bps, eligible_base, restaurant_discount, tax_amount,
            gross_amount, estimated_commission, confirmed_by, confirmed_at, reason,
            clearing_account_id, posted, operation_key)
         values
           ($1, $2, $3, $4, $5, 'refund', $6,
            'KWD', 2000, '2.000', '0.000', '0.100',
            '2.100', '0.400', $7, now(), 'Wrong item refund',
            $8, true, $9)`,
        [tA, a1, wrongItemRefund.saleId, orderId, platformId, collection.saleId, managerId, fixture.a.accounts.platformClearing, randomUUID()],
      )
      await expect(
        pg.query(
          `insert into restaurant_platform_financial_lines
             (tenant_id, branch_id, sale_id, sale_item_id, original_sale_item_id,
              eligible_base, discount_share, tax_share, gross_share, restock_quantity, waste_quantity)
           values ($1, $2, $3, $4, $5, '2.000', '0.000', '0.100', '2.100', '0.000', '1.000')`,
          [tA, a1, wrongItemRefund.saleId, wrongItemRefund.saleItemId, collection.saleItemId],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_INELIGIBLE/) })

      // Over-refund exceeding original remaining bounds rejected (AC-070).
      const excessRefund = await insertPlatformRefundSale(pg, {
        tenantId: tA,
        branchId: a1,
        originalBranchId: a1,
        orderId,
        orderNo: 'RO-FIN-1',
        platformId,
        originalSaleId: collection.saleId,
        originalSaleItemId: collection.saleItemId,
        invoiceNo: 'RET-PLAT-EXCESS',
        itemId: burger.id,
        itemName: burger.name,
        quantity: '-4.000',
        subtotal: '-8.000',
        taxAmount: '-0.400',
        total: '-8.400',
        createdBy: managerId,
      })
      await expect(
        pg.query(
          `insert into restaurant_platform_financials
             (tenant_id, branch_id, sale_id, order_id, platform_id, kind, original_sale_id,
              currency, commission_bps, eligible_base, restaurant_discount, tax_amount,
              gross_amount, estimated_commission, confirmed_by, confirmed_at, reason,
              clearing_account_id, posted, operation_key)
           values
             ($1, $2, $3, $4, $5, 'refund', $6,
              'KWD', 2000, '8.000', '0.000', '0.400',
              '8.400', '1.600', $7, now(), 'Excess refund',
              $8, true, $9)`,
          [tA, a1, excessRefund.saleId, orderId, platformId, collection.saleId, managerId, fixture.a.accounts.platformClearing, randomUUID()],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_REFUND_EXCEEDED/) })

      // Cumulative tax_amount refund bound on a fresh order (Sol R2 P1 #7).
      const taxBoundOrderId = await insertPlatformOrderRow(pg, {
        tenantId: tA,
        branchId: a1,
        orderNo: 'RO-FIN-TAX-BOUND',
        platformId,
        platformReference: 'TB-FIN-TAX-BOUND',
        platformNameSnapshot: 'Talabat',
        commissionBps: 2000,
        createdBy: cashierId,
        subtotal: '10.000',
        taxAmount: '0.500',
        total: '10.500',
        status: 'completed',
      })
      const taxBoundCollection = await insertPlatformCollectionSale(pg, {
        tenantId: tA,
        branchId: a1,
        orderId: taxBoundOrderId,
        orderNo: 'RO-FIN-TAX-BOUND',
        platformId,
        invoiceNo: 'INV-PLAT-TAX-BOUND',
        itemId: burger.id,
        itemName: burger.name,
        quantity: '5.000',
        unitPrice: '2.000',
        subtotal: '10.000',
        taxAmount: '0.500',
        total: '10.500',
        createdBy: cashierId,
      })
      await pg.query('update restaurant_orders set sale_id = $2 where id = $1', [taxBoundOrderId, taxBoundCollection.saleId])
      await pg.query(
        `insert into restaurant_platform_financials
           (tenant_id, branch_id, sale_id, order_id, platform_id, kind, original_sale_id,
            currency, commission_bps, eligible_base, restaurant_discount, tax_amount,
            gross_amount, estimated_commission, confirmed_by, confirmed_at, reason,
            clearing_account_id, posted, operation_key)
         values
           ($1, $2, $3, $4, $5, 'collection', null,
            'KWD', 2000, '10.000', '0.000', '0.500',
            '10.500', '2.000', $6, now(), null,
            $7, true, $8)`,
        [tA, a1, taxBoundCollection.saleId, taxBoundOrderId, platformId, cashierId, fixture.a.accounts.platformClearing, randomUUID()],
      )
      await pg.query(
        `insert into restaurant_platform_financial_lines
           (tenant_id, branch_id, sale_id, sale_item_id, original_sale_item_id,
            eligible_base, discount_share, tax_share, gross_share, restock_quantity, waste_quantity)
         values ($1, $2, $3, $4, null, '10.000', '0.000', '0.500', '10.500', '0.000', '0.000')`,
        [tA, a1, taxBoundCollection.saleId, taxBoundCollection.saleItemId],
      )
      const taxExcessRefund = await insertPlatformRefundSale(pg, {
        tenantId: tA,
        branchId: a1,
        originalBranchId: a1,
        orderId: taxBoundOrderId,
        orderNo: 'RO-FIN-TAX-BOUND',
        platformId,
        originalSaleId: taxBoundCollection.saleId,
        originalSaleItemId: taxBoundCollection.saleItemId,
        invoiceNo: 'RET-PLAT-TAX-EXCESS',
        itemId: burger.id,
        itemName: burger.name,
        quantity: '-5.000',
        unitPrice: '1.960',
        subtotal: '-9.800',
        taxAmount: '-0.700',
        total: '-10.500',
        createdBy: managerId,
      })
      await expect(
        pg.query(
          `insert into restaurant_platform_financials
             (tenant_id, branch_id, sale_id, order_id, platform_id, kind, original_sale_id,
              currency, commission_bps, eligible_base, restaurant_discount, tax_amount,
              gross_amount, estimated_commission, confirmed_by, confirmed_at, reason,
              clearing_account_id, posted, operation_key)
           values
             ($1, $2, $3, $4, $5, 'refund', $6,
              'KWD', 2000, '9.800', '0.000', '0.700',
              '10.500', '1.960', $7, now(), 'Tax excess refund',
              $8, true, $9)`,
          [tA, a1, taxExcessRefund.saleId, taxBoundOrderId, platformId, taxBoundCollection.saleId, managerId, fixture.a.accounts.platformClearing, randomUUID()],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_REFUND_EXCEEDED/) })

      // 2-refund cumulative header bounds (tax_amount & restaurant_discount) and isolated line bounds (Sol R3 P2 #3).
      const cumulOrderId = await insertPlatformOrderRow(pg, {
        tenantId: tA,
        branchId: a1,
        orderNo: 'RO-FIN-CUMUL-BOUNDS',
        platformId,
        platformReference: 'TB-FIN-CUMUL-BOUNDS',
        platformNameSnapshot: 'Talabat',
        commissionBps: 2000,
        createdBy: cashierId,
        subtotal: '12.000',
        taxAmount: '0.500',
        total: '10.500',
        status: 'completed',
      })
      const cumulSaleId = (
        await pg.query<{ id: string }>(
          `insert into sales
             (tenant_id, branch_id, invoice_no, status, is_return, return_against,
              subtotal, discount_amount, tax_amount, total, paid_amount, payment_method,
              customer_id, restaurant_order_id, restaurant_order_no, restaurant_order_type,
              delivery_platform_id, delivery_fee_charged, tip_amount, service_amount,
              cash_tendered, change_amount, restaurant_bill_part_id, restaurant_receipt_evidence,
              offline_receipt_no, created_by)
           values
             ($1, $2, 'INV-PLAT-CUMUL-BOUNDS', 'completed', false, null,
              '12.000', '2.000', '0.500', '10.500', '10.500', null,
              null, $3, 'RO-FIN-CUMUL-BOUNDS', 'delivery',
              $4, '0.000', '0.000', '0.000',
              null, null, null, null,
              null, $5)
           returning id`,
          [tA, a1, cumulOrderId, platformId, cashierId],
        )
      ).rows[0].id
      const cumulSaleItemId = (
        await pg.query<{ id: string }>(
          `insert into sale_items
             (tenant_id, sale_id, item_id, item_name, quantity, unit_price, discount,
              tax_amount, tax_rate, total, original_sale_item_id)
           values
             ($1, $2, $3, $4, '4.000', '3.000', '2.000', '0.500', '5.00', '10.500', null)
           returning id`,
          [tA, cumulSaleId, burger.id, burger.name],
        )
      ).rows[0].id
      await pg.query('update restaurant_orders set sale_id = $2 where id = $1', [cumulOrderId, cumulSaleId])
      await pg.query(
        `insert into restaurant_platform_financials
           (tenant_id, branch_id, sale_id, order_id, platform_id, kind, original_sale_id,
            currency, commission_bps, eligible_base, restaurant_discount, tax_amount,
            gross_amount, estimated_commission, confirmed_by, confirmed_at, reason,
            clearing_account_id, posted, operation_key)
         values
           ($1, $2, $3, $4, $5, 'collection', null,
            'KWD', 2000, '10.000', '2.000', '0.500',
            '10.500', '2.000', $6, now(), null,
            $7, true, $8)`,
        [tA, a1, cumulSaleId, cumulOrderId, platformId, cashierId, fixture.a.accounts.platformClearing, randomUUID()],
      )
      await pg.query(
        `insert into restaurant_platform_financial_lines
           (tenant_id, branch_id, sale_id, sale_item_id, original_sale_item_id,
            eligible_base, discount_share, tax_share, gross_share, restock_quantity, waste_quantity)
         values ($1, $2, $3, $4, null, '10.000', '2.000', '0.500', '10.500', '0.000', '0.000')`,
        [tA, a1, cumulSaleId, cumulSaleItemId],
      )

      const insertRawPlatformRefund = async (input: {
        orderId: string
        orderNo: string
        originalSaleId: string
        originalSaleItemId: string
        invoiceNo: string
        itemId: string
        itemName: string
        quantity: string
        unitPrice: string
        subtotal: string
        discount: string
        taxAmount: string
        total: string
      }) => {
        const saleId = (
          await pg.query<{ id: string }>(
            `insert into sales
               (tenant_id, branch_id, original_branch_id, invoice_no, status, is_return, return_against,
                subtotal, discount_amount, tax_amount, total, paid_amount, payment_method,
                customer_id, restaurant_order_id, restaurant_order_no, restaurant_order_type,
                delivery_platform_id, delivery_fee_charged, tip_amount, service_amount,
                cash_tendered, change_amount, restaurant_bill_part_id, restaurant_receipt_evidence,
                offline_receipt_no, created_by)
             values
               ($1, $2, $2, $3, 'completed', true, $4,
                $5, $6, $7, $8, $8, null,
                null, $9, $10, 'delivery',
                $11, '0.000', '0.000', '0.000',
                null, null, null, null,
                null, $12)
             returning id`,
            [tA, a1, input.invoiceNo, input.originalSaleId, input.subtotal, input.discount, input.taxAmount, input.total, input.orderId, input.orderNo, platformId, managerId],
          )
        ).rows[0].id
        const saleItemId = (
          await pg.query<{ id: string }>(
            `insert into sale_items
               (tenant_id, sale_id, item_id, item_name, quantity, unit_price, discount,
                tax_amount, tax_rate, total, original_sale_item_id)
             values
               ($1, $2, $3, $4, $5, $6, $7, $8, '5.00', $9, $10)
             returning id`,
            [tA, saleId, input.itemId, input.itemName, input.quantity, input.unitPrice, input.discount, input.taxAmount, input.total, input.originalSaleItemId],
          )
        ).rows[0].id
        return { saleId, saleItemId }
      }

      // Valid Refund #1.
      const cumulRef1 = await insertRawPlatformRefund({
        orderId: cumulOrderId,
        orderNo: 'RO-FIN-CUMUL-BOUNDS',
        originalSaleId: cumulSaleId,
        originalSaleItemId: cumulSaleItemId,
        invoiceNo: 'RET-CUMUL-1',
        itemId: burger.id,
        itemName: burger.name,
        quantity: '-1.000',
        unitPrice: '3.000',
        subtotal: '-3.000',
        discount: '-1.000',
        taxAmount: '-0.300',
        total: '-2.300',
      })
      await pg.query(
        `insert into restaurant_platform_financials
           (tenant_id, branch_id, sale_id, order_id, platform_id, kind, original_sale_id,
            currency, commission_bps, eligible_base, restaurant_discount, tax_amount,
            gross_amount, estimated_commission, confirmed_by, confirmed_at, reason,
            clearing_account_id, posted, operation_key)
         values
           ($1, $2, $3, $4, $5, 'refund', $6,
            'KWD', 2000, '2.000', '1.000', '0.300',
            '2.300', '0.400', $7, now(), 'Cumulative refund #1',
            $8, true, $9)`,
        [tA, a1, cumulRef1.saleId, cumulOrderId, platformId, cumulSaleId, managerId, fixture.a.accounts.platformClearing, randomUUID()],
      )
      await pg.query(
        `insert into restaurant_platform_financial_lines
           (tenant_id, branch_id, sale_id, sale_item_id, original_sale_item_id,
            eligible_base, discount_share, tax_share, gross_share, restock_quantity, waste_quantity)
         values ($1, $2, $3, $4, $5, '2.000', '1.000', '0.300', '2.300', '1.000', '0.000')`,
        [tA, a1, cumulRef1.saleId, cumulRef1.saleItemId, cumulSaleItemId],
      )

      // Refund #2A fails ONLY on cumulative header tax_amount (0.300 + 0.300 = 0.600 > 0.500).
      const cumulRef2A = await insertRawPlatformRefund({
        orderId: cumulOrderId,
        orderNo: 'RO-FIN-CUMUL-BOUNDS',
        originalSaleId: cumulSaleId,
        originalSaleItemId: cumulSaleItemId,
        invoiceNo: 'RET-CUMUL-2A',
        itemId: burger.id,
        itemName: burger.name,
        quantity: '-1.000',
        unitPrice: '2.500',
        subtotal: '-2.500',
        discount: '-0.500',
        taxAmount: '-0.300',
        total: '-2.300',
      })
      await expect(
        pg.query(
          `insert into restaurant_platform_financials
             (tenant_id, branch_id, sale_id, order_id, platform_id, kind, original_sale_id,
              currency, commission_bps, eligible_base, restaurant_discount, tax_amount,
              gross_amount, estimated_commission, confirmed_by, confirmed_at, reason,
              clearing_account_id, posted, operation_key)
           values
             ($1, $2, $3, $4, $5, 'refund', $6,
              'KWD', 2000, '2.000', '0.500', '0.300',
              '2.300', '0.400', $7, now(), 'Cumulative tax excess',
              $8, true, $9)`,
          [tA, a1, cumulRef2A.saleId, cumulOrderId, platformId, cumulSaleId, managerId, fixture.a.accounts.platformClearing, randomUUID()],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_REFUND_EXCEEDED/) })

      // Refund #2B fails ONLY on cumulative header restaurant_discount (1.000 + 1.500 = 2.500 > 2.000).
      const cumulRef2B = await insertRawPlatformRefund({
        orderId: cumulOrderId,
        orderNo: 'RO-FIN-CUMUL-BOUNDS',
        originalSaleId: cumulSaleId,
        originalSaleItemId: cumulSaleItemId,
        invoiceNo: 'RET-CUMUL-2B',
        itemId: burger.id,
        itemName: burger.name,
        quantity: '-1.000',
        unitPrice: '3.500',
        subtotal: '-3.500',
        discount: '-1.500',
        taxAmount: '-0.100',
        total: '-2.100',
      })
      await expect(
        pg.query(
          `insert into restaurant_platform_financials
             (tenant_id, branch_id, sale_id, order_id, platform_id, kind, original_sale_id,
              currency, commission_bps, eligible_base, restaurant_discount, tax_amount,
              gross_amount, estimated_commission, confirmed_by, confirmed_at, reason,
              clearing_account_id, posted, operation_key)
           values
             ($1, $2, $3, $4, $5, 'refund', $6,
              'KWD', 2000, '2.000', '1.500', '0.100',
              '2.100', '0.400', $7, now(), 'Cumulative discount excess',
              $8, true, $9)`,
          [tA, a1, cumulRef2B.saleId, cumulOrderId, platformId, cumulSaleId, managerId, fixture.a.accounts.platformClearing, randomUUID()],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_REFUND_EXCEEDED/) })

      // Fresh 2-line collection for isolated line-level tax_share & discount_share bounds (Sol R3 P2 #3).
      const lineBoundOrderId = await insertPlatformOrderRow(pg, {
        tenantId: tA,
        branchId: a1,
        orderNo: 'RO-FIN-LINE-BOUNDS',
        platformId,
        platformReference: 'TB-FIN-LINE-BOUNDS',
        platformNameSnapshot: 'Talabat',
        commissionBps: 2000,
        createdBy: cashierId,
        subtotal: '12.000',
        taxAmount: '0.500',
        total: '10.500',
        status: 'completed',
      })
      const lineBoundSaleId = (
        await pg.query<{ id: string }>(
          `insert into sales
             (tenant_id, branch_id, invoice_no, status, is_return, return_against,
              subtotal, discount_amount, tax_amount, total, paid_amount, payment_method,
              customer_id, restaurant_order_id, restaurant_order_no, restaurant_order_type,
              delivery_platform_id, delivery_fee_charged, tip_amount, service_amount,
              cash_tendered, change_amount, restaurant_bill_part_id, restaurant_receipt_evidence,
              offline_receipt_no, created_by)
           values
             ($1, $2, 'INV-PLAT-LINE-BOUNDS', 'completed', false, null,
              '12.000', '2.000', '0.500', '10.500', '10.500', null,
              null, $3, 'RO-FIN-LINE-BOUNDS', 'delivery',
              $4, '0.000', '0.000', '0.000',
              null, null, null, null,
              null, $5)
           returning id`,
          [tA, a1, lineBoundOrderId, platformId, cashierId],
        )
      ).rows[0].id
      const lineBoundBurgerItemId = (
        await pg.query<{ id: string }>(
          `insert into sale_items
             (tenant_id, sale_id, item_id, item_name, quantity, unit_price, discount,
              tax_amount, tax_rate, total, original_sale_item_id)
           values
             ($1, $2, $3, $4, '2.000', '2.750', '0.500', '0.200', '5.00', '5.200', null)
           returning id`,
          [tA, lineBoundSaleId, burger.id, burger.name],
        )
      ).rows[0].id
      const lineBoundFriesItemId = (
        await pg.query<{ id: string }>(
          `insert into sale_items
             (tenant_id, sale_id, item_id, item_name, quantity, unit_price, discount,
              tax_amount, tax_rate, total, original_sale_item_id)
           values
             ($1, $2, $3, $4, '2.000', '3.250', '1.500', '0.300', '5.00', '5.300', null)
           returning id`,
          [tA, lineBoundSaleId, fries.id, fries.name],
        )
      ).rows[0].id
      await pg.query('update restaurant_orders set sale_id = $2 where id = $1', [lineBoundOrderId, lineBoundSaleId])
      await pg.query(
        `insert into restaurant_platform_financials
           (tenant_id, branch_id, sale_id, order_id, platform_id, kind, original_sale_id,
            currency, commission_bps, eligible_base, restaurant_discount, tax_amount,
            gross_amount, estimated_commission, confirmed_by, confirmed_at, reason,
            clearing_account_id, posted, operation_key)
         values
           ($1, $2, $3, $4, $5, 'collection', null,
            'KWD', 2000, '10.000', '2.000', '0.500',
            '10.500', '2.000', $6, now(), null,
            $7, true, $8)`,
        [tA, a1, lineBoundSaleId, lineBoundOrderId, platformId, cashierId, fixture.a.accounts.platformClearing, randomUUID()],
      )
      await pg.query(
        `insert into restaurant_platform_financial_lines
           (tenant_id, branch_id, sale_id, sale_item_id, original_sale_item_id,
            eligible_base, discount_share, tax_share, gross_share, restock_quantity, waste_quantity)
         values
           ($1, $2, $3, $4, null, '5.000', '0.500', '0.200', '5.200', '0.000', '0.000'),
           ($1, $2, $3, $5, null, '5.000', '1.500', '0.300', '5.300', '0.000', '0.000')`,
        [tA, a1, lineBoundSaleId, lineBoundBurgerItemId, lineBoundFriesItemId],
      )

      // Refund A: rpf header fits within header bounds; rpfl line 1 rejects ONLY on tax_share (0.300 > 0.200).
      const lineRefA = await insertRawPlatformRefund({
        orderId: lineBoundOrderId,
        orderNo: 'RO-FIN-LINE-BOUNDS',
        originalSaleId: lineBoundSaleId,
        originalSaleItemId: lineBoundBurgerItemId,
        invoiceNo: 'RET-LINE-TAX-EXCESS',
        itemId: burger.id,
        itemName: burger.name,
        quantity: '-1.000',
        unitPrice: '3.000',
        subtotal: '-3.000',
        discount: '0.000',
        taxAmount: '-0.300',
        total: '-3.300',
      })
      await pg.query(
        `insert into restaurant_platform_financials
           (tenant_id, branch_id, sale_id, order_id, platform_id, kind, original_sale_id,
            currency, commission_bps, eligible_base, restaurant_discount, tax_amount,
            gross_amount, estimated_commission, confirmed_by, confirmed_at, reason,
            clearing_account_id, posted, operation_key)
         values
           ($1, $2, $3, $4, $5, 'refund', $6,
            'KWD', 2000, '3.000', '0.000', '0.300',
            '3.300', '0.600', $7, now(), 'Line tax_share excess',
            $8, true, $9)`,
        [tA, a1, lineRefA.saleId, lineBoundOrderId, platformId, lineBoundSaleId, managerId, fixture.a.accounts.platformClearing, randomUUID()],
      )
      await expect(
        pg.query(
          `insert into restaurant_platform_financial_lines
             (tenant_id, branch_id, sale_id, sale_item_id, original_sale_item_id,
              eligible_base, discount_share, tax_share, gross_share, restock_quantity, waste_quantity)
           values ($1, $2, $3, $4, $5, '3.000', '0.000', '0.300', '3.300', '1.000', '0.000')`,
          [tA, a1, lineRefA.saleId, lineRefA.saleItemId, lineBoundBurgerItemId],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_REFUND_EXCEEDED/) })

      // Refund B: rpf header fits within header bounds; rpfl line 1 rejects ONLY on discount_share (0.600 > 0.500).
      const lineRefB = await insertRawPlatformRefund({
        orderId: lineBoundOrderId,
        orderNo: 'RO-FIN-LINE-BOUNDS',
        originalSaleId: lineBoundSaleId,
        originalSaleItemId: lineBoundBurgerItemId,
        invoiceNo: 'RET-LINE-DISC-EXCESS',
        itemId: burger.id,
        itemName: burger.name,
        quantity: '-1.000',
        unitPrice: '3.600',
        subtotal: '-3.600',
        discount: '-0.600',
        taxAmount: '0.000',
        total: '-3.000',
      })
      await pg.query(
        `insert into restaurant_platform_financials
           (tenant_id, branch_id, sale_id, order_id, platform_id, kind, original_sale_id,
            currency, commission_bps, eligible_base, restaurant_discount, tax_amount,
            gross_amount, estimated_commission, confirmed_by, confirmed_at, reason,
            clearing_account_id, posted, operation_key)
         values
           ($1, $2, $3, $4, $5, 'refund', $6,
            'KWD', 2000, '3.000', '0.600', '0.000',
            '3.000', '0.600', $7, now(), 'Line discount_share excess',
            $8, true, $9)`,
        [tA, a1, lineRefB.saleId, lineBoundOrderId, platformId, lineBoundSaleId, managerId, fixture.a.accounts.platformClearing, randomUUID()],
      )
      await expect(
        pg.query(
          `insert into restaurant_platform_financial_lines
             (tenant_id, branch_id, sale_id, sale_item_id, original_sale_item_id,
              eligible_base, discount_share, tax_share, gross_share, restock_quantity, waste_quantity)
           values ($1, $2, $3, $4, $5, '3.000', '0.600', '0.000', '3.000', '1.000', '0.000')`,
          [tA, a1, lineRefB.saleId, lineRefB.saleItemId, lineBoundBurgerItemId],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_REFUND_EXCEEDED/) })

      // Commission formula (0% branch) and 2-dp currency minor-unit precision (SAR) checks (Sol R2 P2 #1).
      const deliverooId = catalog.platforms.aDeliveroo.id
      await pg.query(
        `update restaurant_delivery_platform_branches
         set commission_bps = 0, revision = revision + 1, updated_by = $3, updated_at = now()
         where tenant_id = $1 and platform_id = $2 and branch_id = $4`,
        [tA, deliverooId, fixture.a.roles.owner.id, a1],
      )
      const zeroBpsOrderId = await insertPlatformOrderRow(pg, {
        tenantId: tA,
        branchId: a1,
        orderNo: 'RO-ZERO-BPS',
        platformId: deliverooId,
        platformReference: 'DLV-ZERO-BPS',
        platformNameSnapshot: 'Deliveroo',
        commissionBps: 0,
        createdBy: cashierId,
        subtotal: '10.000',
        taxAmount: '0.500',
        total: '10.500',
        status: 'completed',
      })
      const zeroBpsCollection = await insertPlatformCollectionSale(pg, {
        tenantId: tA,
        branchId: a1,
        orderId: zeroBpsOrderId,
        orderNo: 'RO-ZERO-BPS',
        platformId: deliverooId,
        invoiceNo: 'INV-ZERO-BPS',
        itemId: burger.id,
        itemName: burger.name,
        quantity: '5.000',
        unitPrice: '2.000',
        subtotal: '10.000',
        taxAmount: '0.500',
        total: '10.500',
        createdBy: cashierId,
      })
      await pg.query('update restaurant_orders set sale_id = $2 where id = $1', [zeroBpsOrderId, zeroBpsCollection.saleId])
      await expect(
        pg.query(
          `insert into restaurant_platform_financials
             (tenant_id, branch_id, sale_id, order_id, platform_id, kind, original_sale_id,
              currency, commission_bps, eligible_base, restaurant_discount, tax_amount,
              gross_amount, estimated_commission, confirmed_by, confirmed_at, reason,
              clearing_account_id, posted, operation_key)
           values
             ($1, $2, $3, $4, $5, 'collection', null,
              'KWD', 0, '10.000', '0.000', '0.500',
              '10.500', '0.100', $6, now(), null,
              $7, true, $8)`,
          [tA, a1, zeroBpsCollection.saleId, zeroBpsOrderId, deliverooId, cashierId, fixture.a.accounts.platformClearing, randomUUID()],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_INELIGIBLE/) })

      // Valid 0%-bps collection followed by 0%-bps refund attempting non-zero commission (Sol R3 P2 #3).
      await pg.query(
        `insert into restaurant_platform_financials
           (tenant_id, branch_id, sale_id, order_id, platform_id, kind, original_sale_id,
            currency, commission_bps, eligible_base, restaurant_discount, tax_amount,
            gross_amount, estimated_commission, confirmed_by, confirmed_at, reason,
            clearing_account_id, posted, operation_key)
         values
           ($1, $2, $3, $4, $5, 'collection', null,
            'KWD', 0, '10.000', '0.000', '0.500',
            '10.500', '0.000', $6, now(), null,
            $7, true, $8)`,
        [tA, a1, zeroBpsCollection.saleId, zeroBpsOrderId, deliverooId, cashierId, fixture.a.accounts.platformClearing, randomUUID()],
      )
      const zeroBpsRefund = await insertPlatformRefundSale(pg, {
        tenantId: tA,
        branchId: a1,
        originalBranchId: a1,
        orderId: zeroBpsOrderId,
        orderNo: 'RO-ZERO-BPS',
        platformId: deliverooId,
        originalSaleId: zeroBpsCollection.saleId,
        originalSaleItemId: zeroBpsCollection.saleItemId,
        invoiceNo: 'RET-ZERO-BPS-REF',
        itemId: burger.id,
        itemName: burger.name,
        quantity: '-1.000',
        unitPrice: '2.000',
        subtotal: '-2.000',
        taxAmount: '-0.100',
        total: '-2.100',
        createdBy: managerId,
      })
      await expect(
        pg.query(
          `insert into restaurant_platform_financials
             (tenant_id, branch_id, sale_id, order_id, platform_id, kind, original_sale_id,
              currency, commission_bps, eligible_base, restaurant_discount, tax_amount,
              gross_amount, estimated_commission, confirmed_by, confirmed_at, reason,
              clearing_account_id, posted, operation_key)
           values
             ($1, $2, $3, $4, $5, 'refund', $6,
              'KWD', 0, '2.000', '0.000', '0.100',
              '2.100', '0.100', $7, now(), 'Zero bps non-zero comm refund',
              $8, true, $9)`,
          [tA, a1, zeroBpsRefund.saleId, zeroBpsOrderId, deliverooId, zeroBpsCollection.saleId, managerId, fixture.a.accounts.platformClearing, randomUUID()],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_INELIGIBLE/) })

      // Half-up commission rounding boundary: 10% on KWD 1.005 = 100.5 fils -> 0.101 (0.100 rejected) (Sol R3 P2 #3).
      await pg.query(
        `update restaurant_delivery_platform_branches
         set commission_bps = 1000, revision = revision + 1, updated_by = $3, updated_at = now()
         where tenant_id = $1 and platform_id = $2 and branch_id = $4`,
        [tA, deliverooId, fixture.a.roles.owner.id, a1],
      )
      const halfUpOrderId = await insertPlatformOrderRow(pg, {
        tenantId: tA,
        branchId: a1,
        orderNo: 'RO-HALF-UP',
        platformId: deliverooId,
        platformReference: 'DLV-HALF-UP',
        platformNameSnapshot: 'Deliveroo',
        commissionBps: 1000,
        createdBy: cashierId,
        subtotal: '1.005',
        taxAmount: '0.000',
        total: '1.005',
        status: 'completed',
      })
      const halfUpCollection = await insertPlatformCollectionSale(pg, {
        tenantId: tA,
        branchId: a1,
        orderId: halfUpOrderId,
        orderNo: 'RO-HALF-UP',
        platformId: deliverooId,
        invoiceNo: 'INV-HALF-UP',
        itemId: burger.id,
        itemName: burger.name,
        quantity: '1.000',
        unitPrice: '1.005',
        subtotal: '1.005',
        taxAmount: '0.000',
        total: '1.005',
        createdBy: cashierId,
      })
      await pg.query('update restaurant_orders set sale_id = $2 where id = $1', [halfUpOrderId, halfUpCollection.saleId])
      await expect(
        pg.query(
          `insert into restaurant_platform_financials
             (tenant_id, branch_id, sale_id, order_id, platform_id, kind, original_sale_id,
              currency, commission_bps, eligible_base, restaurant_discount, tax_amount,
              gross_amount, estimated_commission, confirmed_by, confirmed_at, reason,
              clearing_account_id, posted, operation_key)
           values
             ($1, $2, $3, $4, $5, 'collection', null,
              'KWD', 1000, '1.005', '0.000', '0.000',
              '1.005', '0.100', $6, now(), null,
              $7, true, $8)`,
          [tA, a1, halfUpCollection.saleId, halfUpOrderId, deliverooId, cashierId, fixture.a.accounts.platformClearing, randomUUID()],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_INELIGIBLE/) })
      await pg.query(
        `insert into restaurant_platform_financials
           (tenant_id, branch_id, sale_id, order_id, platform_id, kind, original_sale_id,
            currency, commission_bps, eligible_base, restaurant_discount, tax_amount,
            gross_amount, estimated_commission, confirmed_by, confirmed_at, reason,
            clearing_account_id, posted, operation_key)
         values
           ($1, $2, $3, $4, $5, 'collection', null,
            'KWD', 1000, '1.005', '0.000', '0.000',
            '1.005', '0.101', $6, now(), null,
            $7, true, $8)`,
        [tA, a1, halfUpCollection.saleId, halfUpOrderId, deliverooId, cashierId, fixture.a.accounts.platformClearing, randomUUID()],
      )

      const sarOrderId = await insertPlatformOrderRow(pg, {
        tenantId: tA,
        branchId: a1,
        orderNo: 'RO-SAR-PREC',
        platformId: deliverooId,
        platformReference: 'DLV-SAR-PREC',
        platformNameSnapshot: 'Deliveroo',
        commissionBps: 0,
        platformCurrency: 'SAR',
        createdBy: cashierId,
        subtotal: '10.001',
        taxAmount: '0.000',
        total: '10.001',
        status: 'completed',
      })
      const sarCollection = await insertPlatformCollectionSale(pg, {
        tenantId: tA,
        branchId: a1,
        orderId: sarOrderId,
        orderNo: 'RO-SAR-PREC',
        platformId: deliverooId,
        invoiceNo: 'INV-SAR-PREC',
        itemId: burger.id,
        itemName: burger.name,
        quantity: '1.000',
        unitPrice: '10.001',
        subtotal: '10.001',
        taxAmount: '0.000',
        total: '10.001',
        createdBy: cashierId,
      })
      await pg.query('update restaurant_orders set sale_id = $2 where id = $1', [sarOrderId, sarCollection.saleId])
      await expect(
        pg.query(
          `insert into restaurant_platform_financials
             (tenant_id, branch_id, sale_id, order_id, platform_id, kind, original_sale_id,
              currency, commission_bps, eligible_base, restaurant_discount, tax_amount,
              gross_amount, estimated_commission, confirmed_by, confirmed_at, reason,
              clearing_account_id, posted, operation_key)
           values
             ($1, $2, $3, $4, $5, 'collection', null,
              'SAR', 0, '10.001', '0.000', '0.000',
              '10.001', '0.000', $6, now(), null,
              $7, true, $8)`,
          [tA, a1, sarCollection.saleId, sarOrderId, deliverooId, cashierId, fixture.a.accounts.platformClearing, randomUUID()],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_INELIGIBLE/) })

      // Waste log: ordinary null row still works, partial source cols rejected, valid 4-col link works,
      // duplicate (tenant, source_operation_key, source_sale_item_id) rejected, link mutation rejected.
      await pg.query(
        `insert into waste_log (tenant_id, item_id, quantity, unit, reason, recorded_by)
         values ($1, $2, '1.0000', 'pcs', 'Ordinary waste', $3)`,
        [tA, burger.id, managerId],
      )
      await expect(
        pg.query(
          `insert into waste_log (tenant_id, item_id, quantity, unit, reason, recorded_by, source_sale_id)
           values ($1, $2, '1.0000', 'pcs', 'Partial link', $3, $4)`,
          [tA, burger.id, managerId, refund1.saleId],
        ),
      ).rejects.toMatchObject({ code: '23514', constraint: 'waste_log_platform_source_check' })

      // Platform-linked waste_log BEFORE INSERT guard: live collection line and wrong operation key rejected.
      await expect(
        pg.query(
          `insert into waste_log
             (tenant_id, item_id, quantity, unit, reason, recorded_by,
              branch_id, source_sale_id, source_sale_item_id, source_operation_key)
           values ($1, $2, '1.0000', 'pcs', 'Live collection waste', $3, $4, $5, $6, $7)`,
          [tA, burger.id, managerId, a1, collection.saleId, collection.saleItemId, opKey1],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_INELIGIBLE/) })
      await expect(
        pg.query(
          `insert into waste_log
             (tenant_id, item_id, quantity, unit, reason, recorded_by,
              branch_id, source_sale_id, source_sale_item_id, source_operation_key)
           values ($1, $2, '2.0000', 'pcs', 'Wrong op key waste', $3, $4, $5, $6, $7)`,
          [tA, burger.id, managerId, a1, refund1.saleId, refund1.saleItemId, randomUUID()],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_INELIGIBLE/) })

      // Voided collection line allows one linked waste_log row with a distinct void operation_key;
      // a second row with a different operation_key for the same voided line is rejected.
      const voidWasteOpKey = randomUUID()
      await pg.query(
        `insert into waste_log
           (tenant_id, item_id, quantity, unit, reason, recorded_by,
            branch_id, source_sale_id, source_sale_item_id, source_operation_key)
         values ($1, $2, '2.0000', 'pcs', 'Voided collection waste', $3, $4, $5, $6, $7)`,
        [tA, burger.id, managerId, a1, voidedCollection.saleId, voidedCollection.saleItemId, voidWasteOpKey],
      )
      let dupVoidWasteErr: { code?: string; constraint?: string; message?: string } | undefined
      try {
        await pg.query(
          `insert into waste_log
             (tenant_id, item_id, quantity, unit, reason, recorded_by,
              branch_id, source_sale_id, source_sale_item_id, source_operation_key)
           values ($1, $2, '1.0000', 'pcs', 'Duplicate void waste diff op', $3, $4, $5, $6, $7)`,
          [tA, burger.id, managerId, a1, voidedCollection.saleId, voidedCollection.saleItemId, randomUUID()],
        )
      } catch (e) {
        dupVoidWasteErr = e as { code?: string; constraint?: string; message?: string }
      }
      expect(['23505', '23514']).toContain(dupVoidWasteErr?.code)
      if (dupVoidWasteErr?.code === '23505') {
        expect(dupVoidWasteErr.constraint).toBe('waste_log_platform_source_line_uidx')
      } else {
        expect(dupVoidWasteErr?.message).toMatch(/PLATFORM_INELIGIBLE/)
      }

      const wasteRes = await pg.query<{ id: string }>(
        `insert into waste_log
           (tenant_id, item_id, quantity, unit, reason, recorded_by,
            branch_id, source_sale_id, source_sale_item_id, source_operation_key)
         values ($1, $2, '2.0000', 'pcs', 'Platform refund waste', $3, $4, $5, $6, $7)
         returning id`,
        [tA, burger.id, managerId, a1, refund1.saleId, refund1.saleItemId, refundOp1],
      )
      const linkedWasteId = wasteRes.rows[0].id

      await expect(
        pg.query(
          `insert into waste_log
             (tenant_id, item_id, quantity, unit, reason, recorded_by,
              branch_id, source_sale_id, source_sale_item_id, source_operation_key)
           values ($1, $2, '2.0000', 'pcs', 'Duplicate waste', $3, $4, $5, $6, $7)`,
          [tA, burger.id, managerId, a1, refund1.saleId, refund1.saleItemId, refundOp1],
        ),
      ).rejects.toMatchObject({ code: '23505', constraint: 'waste_log_platform_operation_line_uidx' })

      await expect(
        pg.query(
          'update waste_log set source_operation_key = $2 where id = $1',
          [linkedWasteId, randomUUID()],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_WASTE_LINK_IMMUTABLE/) })
      await expect(
        pg.query(
          `update waste_log set reason = 'tampered' where id = $1`,
          [linkedWasteId],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_WASTE_LINK_IMMUTABLE/) })
      await expect(
        pg.query(
          `update waste_log set quantity = '1.0000' where id = $1`,
          [linkedWasteId],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_WASTE_LINK_IMMUTABLE/) })
    } finally {
      await pg.close()
    }
  }, 120_000)

  it('erases all Tenant A platform rows in cascadeDeleteTenant order without affecting Tenant B', async () => {
    const { pg, fixture } = await createPredecessorDb()
    try {
      await applyPendingMigrations(pg, PREDECESSOR)
      const catalog = await seedPlatformCatalog(pg, fixture)
      const tA = fixture.a.tenantId
      const tB = fixture.b.tenantId
      const a1 = fixture.a1.branchId
      const b1 = fixture.b1.branchId
      const platformAId = catalog.platforms.aTalabat.id
      const platformBId = catalog.platforms.bTalabat.id
      const cashierAId = fixture.a.roles.cashier.id
      const managerAId = fixture.a.roles.manager.id
      const cashierBId = fixture.b.roles.cashier.id
      const burgerA = fixture.a1.items.burger
      const burgerB = fixture.b1.items.burger

      const orderAId = await insertPlatformOrderRow(pg, {
        tenantId: tA,
        branchId: a1,
        orderNo: 'RO-ERASE-A1',
        platformId: platformAId,
        platformReference: 'TB-ERASE-A1',
        platformNameSnapshot: 'Talabat',
        commissionBps: 2000,
        createdBy: cashierAId,
        subtotal: '10.000',
        taxAmount: '0.500',
        total: '10.500',
        status: 'completed',
      })
      const saleA = await insertPlatformCollectionSale(pg, {
        tenantId: tA,
        branchId: a1,
        orderId: orderAId,
        orderNo: 'RO-ERASE-A1',
        platformId: platformAId,
        invoiceNo: 'INV-ERASE-A1',
        itemId: burgerA.id,
        itemName: burgerA.name,
        quantity: '5.000',
        unitPrice: '2.000',
        subtotal: '10.000',
        taxAmount: '0.500',
        total: '10.500',
        createdBy: cashierAId,
      })
      await pg.query('update restaurant_orders set sale_id = $2 where id = $1', [orderAId, saleA.saleId])
      await pg.query(
        `insert into restaurant_platform_financials
           (tenant_id, branch_id, sale_id, order_id, platform_id, kind, original_sale_id,
            currency, commission_bps, eligible_base, restaurant_discount, tax_amount,
            gross_amount, estimated_commission, confirmed_by, confirmed_at, reason,
            clearing_account_id, posted, operation_key)
         values
           ($1, $2, $3, $4, $5, 'collection', null,
            'KWD', 2000, '10.000', '0.000', '0.500',
            '10.500', '2.000', $6, now(), null,
            $7, true, $8)`,
        [tA, a1, saleA.saleId, orderAId, platformAId, cashierAId, fixture.a.accounts.platformClearing, randomUUID()],
      )
      await pg.query(
        `insert into restaurant_platform_financial_lines
           (tenant_id, branch_id, sale_id, sale_item_id, original_sale_item_id,
            eligible_base, discount_share, tax_share, gross_share, restock_quantity, waste_quantity)
         values ($1, $2, $3, $4, null, '10.000', '0.000', '0.500', '10.500', '0.000', '0.000')`,
        [tA, a1, saleA.saleId, saleA.saleItemId],
      )

      const refundA = await insertPlatformRefundSale(pg, {
        tenantId: tA,
        branchId: a1,
        originalBranchId: a1,
        orderId: orderAId,
        orderNo: 'RO-ERASE-A1',
        platformId: platformAId,
        originalSaleId: saleA.saleId,
        originalSaleItemId: saleA.saleItemId,
        invoiceNo: 'RET-ERASE-A1',
        itemId: burgerA.id,
        itemName: burgerA.name,
        quantity: '-2.000',
        subtotal: '-4.000',
        taxAmount: '-0.200',
        total: '-4.200',
        createdBy: managerAId,
      })
      const refundAOp = randomUUID()
      await pg.query(
        `insert into restaurant_platform_financials
           (tenant_id, branch_id, sale_id, order_id, platform_id, kind, original_sale_id,
            currency, commission_bps, eligible_base, restaurant_discount, tax_amount,
            gross_amount, estimated_commission, confirmed_by, confirmed_at, reason,
            clearing_account_id, posted, operation_key)
         values
           ($1, $2, $3, $4, $5, 'refund', $6,
            'KWD', 2000, '4.000', '0.000', '0.200',
            '4.200', '0.800', $7, now(), 'Erasure test refund',
            $8, true, $9)`,
        [tA, a1, refundA.saleId, orderAId, platformAId, saleA.saleId, managerAId, fixture.a.accounts.platformClearing, refundAOp],
      )
      await pg.query(
        `insert into restaurant_platform_financial_lines
           (tenant_id, branch_id, sale_id, sale_item_id, original_sale_item_id,
            eligible_base, discount_share, tax_share, gross_share, restock_quantity, waste_quantity)
         values ($1, $2, $3, $4, $5, '4.000', '0.000', '0.200', '4.200', '0.000', '2.000')`,
        [tA, a1, refundA.saleId, refundA.saleItemId, saleA.saleItemId],
      )
      await pg.query(
        `insert into waste_log
           (tenant_id, item_id, quantity, unit, reason, recorded_by,
            branch_id, source_sale_id, source_sale_item_id, source_operation_key)
         values ($1, $2, '2.0000', 'pcs', 'Erasure refund waste', $3, $4, $5, $6, $7)`,
        [tA, burgerA.id, managerAId, a1, refundA.saleId, refundA.saleItemId, refundAOp],
      )

      const orderBId = await insertPlatformOrderRow(pg, {
        tenantId: tB,
        branchId: b1,
        orderNo: 'RO-KEEP-B1',
        platformId: platformBId,
        platformReference: 'TB-KEEP-B1',
        platformNameSnapshot: 'Talabat',
        commissionBps: 2000,
        createdBy: cashierBId,
        subtotal: '10.000',
        taxAmount: '0.500',
        total: '10.500',
        status: 'completed',
      })
      const saleB = await insertPlatformCollectionSale(pg, {
        tenantId: tB,
        branchId: b1,
        orderId: orderBId,
        orderNo: 'RO-KEEP-B1',
        platformId: platformBId,
        invoiceNo: 'INV-KEEP-B1',
        itemId: burgerB.id,
        itemName: burgerB.name,
        quantity: '5.000',
        unitPrice: '2.000',
        subtotal: '10.000',
        taxAmount: '0.500',
        total: '10.500',
        createdBy: cashierBId,
      })
      await pg.query('update restaurant_orders set sale_id = $2 where id = $1', [orderBId, saleB.saleId])
      await pg.query(
        `insert into restaurant_platform_financials
           (tenant_id, branch_id, sale_id, order_id, platform_id, kind, original_sale_id,
            currency, commission_bps, eligible_base, restaurant_discount, tax_amount,
            gross_amount, estimated_commission, confirmed_by, confirmed_at, reason,
            clearing_account_id, posted, operation_key)
         values
           ($1, $2, $3, $4, $5, 'collection', null,
            'KWD', 2000, '10.000', '0.000', '0.500',
            '10.500', '2.000', $6, now(), null,
            null, false, $7)`,
        [tB, b1, saleB.saleId, orderBId, platformBId, cashierBId, randomUUID()],
      )
      await pg.query(
        `insert into restaurant_platform_financial_lines
           (tenant_id, branch_id, sale_id, sale_item_id, original_sale_item_id,
            eligible_base, discount_share, tax_share, gross_share, restock_quantity, waste_quantity)
         values ($1, $2, $3, $4, null, '10.000', '0.000', '0.500', '10.500', '0.000', '0.000')`,
        [tB, b1, saleB.saleId, saleB.saleItemId],
      )

      // Execute privileged erasure of Tenant A in ONE transaction in the exact cascadeDeleteTenant order
      // so deferred FKs (sales_restaurant_order_id_fkey, sales_order_platform_source_fk, ro_sale_platform_source_fk) resolve at commit.
      // Note (DeepSeek F4 P3): this 11-statement sequence mirrors cascadeDeleteTenant (src/lib/billing/delete-tenant.ts),
      // while delete-tenant-fk-coverage.pglite.test.ts runs cascadeDeleteTenant directly against the migrated schema.
      await pg.transaction(async tx => {
        await tx.query('delete from waste_log where tenant_id = $1', [tA])
        await tx.query('delete from restaurant_platform_financial_lines where tenant_id = $1 and original_sale_item_id is not null', [tA])
        await tx.query('delete from restaurant_platform_financial_lines where tenant_id = $1', [tA])
        await tx.query('delete from restaurant_platform_financials where tenant_id = $1 and original_sale_id is not null', [tA])
        await tx.query('delete from restaurant_platform_financials where tenant_id = $1', [tA])
        await tx.query('delete from restaurant_orders where tenant_id = $1', [tA])
        await tx.query('delete from payments where tenant_id = $1', [tA])
        await tx.query('delete from sale_items where tenant_id = $1', [tA])
        await tx.query('delete from sales where tenant_id = $1', [tA])
        await tx.query('delete from restaurant_delivery_platform_branches where tenant_id = $1', [tA])
        await tx.query('delete from restaurant_delivery_platforms where tenant_id = $1', [tA])
      })

      for (const table of [
        'waste_log',
        'restaurant_platform_financial_lines',
        'restaurant_platform_financials',
        'restaurant_orders',
        'payments',
        'sale_items',
        'sales',
        'restaurant_delivery_platform_branches',
        'restaurant_delivery_platforms',
      ]) {
        const res = await pg.query<{ n: number }>(`select count(*)::int as n from ${table} where tenant_id = $1`, [tA])
        expect(res.rows).toEqual([{ n: 0 }])
      }

      // Tenant B's platform catalogue, branch configs, orders, and financial rows stay completely intact.
      expect((await pg.query<{ n: number }>('select count(*)::int as n from restaurant_delivery_platforms where tenant_id = $1', [tB])).rows).toEqual([{ n: 1 }])
      expect((await pg.query<{ n: number }>('select count(*)::int as n from restaurant_delivery_platform_branches where tenant_id = $1', [tB])).rows).toEqual([{ n: 2 }])
      expect((await pg.query<{ n: number }>('select count(*)::int as n from restaurant_orders where tenant_id = $1', [tB])).rows).toEqual([{ n: 1 }])
      expect((await pg.query<{ n: number }>('select count(*)::int as n from restaurant_platform_financials where tenant_id = $1', [tB])).rows).toEqual([{ n: 1 }])
      expect((await pg.query<{ n: number }>('select count(*)::int as n from restaurant_platform_financial_lines where tenant_id = $1', [tB])).rows).toEqual([{ n: 1 }])
    } finally {
      await pg.close()
    }
  }, 120_000)
})
