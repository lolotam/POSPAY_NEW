/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { createMigratedPglite } from '../test-support/replay-migrations'
import { DELIVERY_PLATFORM_WRITES } from '../test-support/app-user-grant-expectations'
import {
  insertPlatformCollectionSale,
  insertPlatformOrderRow,
  insertPlatformRefundSale,
  seedDeliveryPlatformFixture,
  seedPlatformCatalog,
} from '../test-support/delivery-platform-fixture'

const ALL_NEW_TABLES = [
  'restaurant_delivery_platforms',
  'restaurant_delivery_platform_branches',
  'restaurant_platform_financials',
  'restaurant_platform_financial_lines',
] as const

const BRANCH_SCOPED_TABLES = [
  'restaurant_delivery_platform_branches',
  'restaurant_platform_financials',
  'restaurant_platform_financial_lines',
] as const

const PLATFORM_GUARD_FUNCTIONS = [
  'guard_rdp_mutation',
  'guard_rdpb_mutation',
  'guard_restaurant_order_platform_identity',
  'guard_sales_platform_marker',
  'guard_platform_sale_no_payments',
  'guard_platform_sale_items_immutable',
  'guard_rpf_write',
  'guard_rpfl_write',
  'guard_waste_log_platform_link',
] as const

async function setScope(pg: PGlite, tenantId: string | null, branchIds: string) {
  await pg.query("select set_config('app.tenant_id', $1, false)", [tenantId ?? ''])
  await pg.query("select set_config('app.branch_ids', $1, false)", [branchIds])
}

async function seedFinancialPair(
  pg: PGlite,
  input: {
    tenantId: string
    branchId: string
    orderNo: string
    invoiceNo: string
    platformId: string
    platformName: string
    platformReference: string
    commissionBps: number
    itemId: string
    itemName: string
    createdBy: string
    clearingAccountId: string | null
  },
) {
  const orderId = await insertPlatformOrderRow(pg, {
    tenantId: input.tenantId,
    branchId: input.branchId,
    orderNo: input.orderNo,
    platformId: input.platformId,
    platformReference: input.platformReference,
    platformNameSnapshot: input.platformName,
    commissionBps: input.commissionBps,
    createdBy: input.createdBy,
    subtotal: '10.000',
    taxAmount: '0.500',
    total: '10.500',
    status: 'completed',
  })
  const sale = await insertPlatformCollectionSale(pg, {
    tenantId: input.tenantId,
    branchId: input.branchId,
    orderId,
    orderNo: input.orderNo,
    platformId: input.platformId,
    invoiceNo: input.invoiceNo,
    itemId: input.itemId,
    itemName: input.itemName,
    quantity: '5.000',
    unitPrice: '2.000',
    subtotal: '10.000',
    taxAmount: '0.500',
    total: '10.500',
    createdBy: input.createdBy,
  })
  await pg.query('update restaurant_orders set sale_id = $2 where id = $1', [orderId, sale.saleId])
  const opKey = randomUUID()
  const commission = ((10000 * input.commissionBps) / 10000 / 1000).toFixed(3)
  await pg.query(
    `insert into restaurant_platform_financials
       (tenant_id, branch_id, sale_id, order_id, platform_id, kind, original_sale_id,
        currency, commission_bps, eligible_base, restaurant_discount, tax_amount,
        gross_amount, estimated_commission, confirmed_by, confirmed_at, reason,
        clearing_account_id, posted, operation_key)
     values
       ($1, $2, $3, $4, $5, 'collection', null,
        'KWD', $6, '10.000', '0.000', '0.500',
        '10.500', $7, $8, now(), null,
        $9, $10, $11)`,
    [
      input.tenantId,
      input.branchId,
      sale.saleId,
      orderId,
      input.platformId,
      input.commissionBps,
      commission,
      input.createdBy,
      input.clearingAccountId,
      input.clearingAccountId !== null,
      opKey,
    ],
  )
  await pg.query(
    `insert into restaurant_platform_financial_lines
       (tenant_id, branch_id, sale_id, sale_item_id, original_sale_item_id,
        eligible_base, discount_share, tax_share, gross_share, restock_quantity, waste_quantity)
     values ($1, $2, $3, $4, null, '10.000', '0.000', '0.500', '10.500', '0.000', '0.000')`,
    [input.tenantId, input.branchId, sale.saleId, sale.saleItemId],
  )
  return { orderId, saleId: sale.saleId, saleItemId: sale.saleItemId, opKey }
}

describe('migration 0192 delivery platform RLS, grants, and composite FK isolation', () => {
  it('enforces forced RLS, exact table/column grants matching DELIVERY_PLATFORM_WRITES, and no SECURITY DEFINER guards', async () => {
    const pg = await createMigratedPglite()
    try {
      const rlsRows = await pg.query<{ name: string; enabled: boolean; forced: boolean }>(
        `select relname as name, relrowsecurity as enabled, relforcerowsecurity as forced
         from pg_class where relnamespace = 'public'::regnamespace and relname = any($1::text[])
         order by relname`,
        [ALL_NEW_TABLES],
      )
      expect(rlsRows.rows).toEqual(
        [...ALL_NEW_TABLES].sort().map(name => ({ name, enabled: true, forced: true })),
      )

      for (const [table, expectedGrants] of Object.entries(DELIVERY_PLATFORM_WRITES)) {
        for (const priv of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
          const check = await pg.query<{ ok: boolean }>(
            `select has_table_privilege('app_user', $1, $2) as ok`,
            [table, priv],
          )
          // Note: column-level UPDATE shows false on has_table_privilege unless table-wide UPDATE is granted.
          if (priv === 'UPDATE' && expectedGrants.includes('UPDATE')) {
            const colCheck = await pg.query<{ ok: boolean }>(
              `select exists(
                 select 1 from pg_attribute
                 where attrelid = ($1::regclass) and attnum > 0 and not attisdropped
                   and has_column_privilege('app_user', $1::regclass, attnum, 'UPDATE')
               ) as ok`,
              [table],
            )
            expect(colCheck.rows).toEqual([{ ok: true }])
          } else {
            expect(check.rows).toEqual([{ ok: expectedGrants.includes(priv) }])
          }
        }
      }

      const updateCols = await pg.query<{ name: string; updates: string[] }>(
        `select relname as name,
           array(select attname from pg_attribute
             where attrelid = pg_class.oid and attnum > 0 and not attisdropped
               and has_column_privilege('app_user', pg_class.oid, attnum, 'UPDATE')
             order by attname) as updates
         from pg_class
         where relnamespace = 'public'::regnamespace and relname = any($1::text[])
         order by relname`,
        [ALL_NEW_TABLES],
      )
      expect(updateCols.rows).toEqual([
        {
          name: 'restaurant_delivery_platform_branches',
          updates: ['commission_bps', 'enabled', 'revision', 'updated_at', 'updated_by'],
        },
        {
          name: 'restaurant_delivery_platforms',
          updates: ['active', 'name', 'name_key', 'revision', 'updated_at', 'updated_by'],
        },
        {
          name: 'restaurant_platform_financial_lines',
          updates: [],
        },
        {
          name: 'restaurant_platform_financials',
          updates: [],
        },
      ])

      // Catalogue is tenant-wide (no branch_scope_policy); the other 3 carry RESTRICTIVE branch_scope_policy.
      const policies = await pg.query<{
        tablename: string
        policyname: string
        permissive: string
        cmd: string
        roles: string[]
      }>(
        `select tablename, policyname, permissive, cmd, roles::text[] as roles
         from pg_policies
         where schemaname = 'public' and tablename = any($1::text[])
         order by tablename, policyname`,
        [ALL_NEW_TABLES],
      )
      for (const table of ALL_NEW_TABLES) {
        expect(policies.rows.find(p => p.tablename === table && p.policyname === 'tenant_isolation_policy')).toMatchObject({
          permissive: 'PERMISSIVE',
          cmd: 'ALL',
          roles: ['app_user'],
        })
      }
      expect(
        policies.rows.find(p => p.tablename === 'restaurant_delivery_platforms' && p.policyname === 'branch_scope_policy'),
      ).toBeUndefined()
      for (const table of BRANCH_SCOPED_TABLES) {
        expect(
          policies.rows.find(p => p.tablename === table && p.policyname === 'branch_scope_policy'),
        ).toMatchObject({
          permissive: 'RESTRICTIVE',
          cmd: 'ALL',
          roles: ['app_user'],
        })
      }

      // Zero SECURITY DEFINER guard functions introduced by 0192.
      const fns = await pg.query<{ proname: string; prosecdef: boolean }>(
        `select proname, prosecdef from pg_proc
         where pronamespace = 'public'::regnamespace and proname = any($1::text[])
         order by proname`,
        [PLATFORM_GUARD_FUNCTIONS],
      )
      expect(fns.rows.length).toBe(PLATFORM_GUARD_FUNCTIONS.length)
      for (const fn of fns.rows) {
        expect(fn.prosecdef).toBe(false)
      }
    } finally {
      await pg.close()
    }
  }, 120_000)

  it('isolates tenants and branches under app_user and enforces least-privilege rejections', async () => {
    const pg = await createMigratedPglite()
    try {
      const f = await seedDeliveryPlatformFixture(pg)
      const catalog = await seedPlatformCatalog(pg, f)

      const finA1 = await seedFinancialPair(pg, {
        tenantId: f.a.tenantId,
        branchId: f.a1.branchId,
        orderNo: 'RO-ISO-A1',
        invoiceNo: 'INV-ISO-A1',
        platformId: catalog.platforms.aTalabat.id,
        platformName: 'Talabat',
        platformReference: 'TB-008451',
        commissionBps: 2000,
        itemId: f.a1.items.burger.id,
        itemName: 'Burger',
        createdBy: f.a.roles.cashier.id,
        clearingAccountId: f.a.accounts.platformClearing,
      })
      const finA2 = await seedFinancialPair(pg, {
        tenantId: f.a.tenantId,
        branchId: f.a2.branchId,
        orderNo: 'RO-ISO-A2',
        invoiceNo: 'INV-ISO-A2',
        platformId: catalog.platforms.aTalabat.id,
        platformName: 'Talabat',
        platformReference: 'TB-008451',
        commissionBps: 2250,
        itemId: f.a2.items.burger.id,
        itemName: 'Burger',
        createdBy: f.a.roles.cashier.id,
        clearingAccountId: f.a.accounts.platformClearing,
      })
      const finB1 = await seedFinancialPair(pg, {
        tenantId: f.b.tenantId,
        branchId: f.b1.branchId,
        orderNo: 'RO-ISO-B1',
        invoiceNo: 'INV-ISO-B1',
        platformId: catalog.platforms.bTalabat.id,
        platformName: 'Talabat',
        platformReference: 'TB-008451',
        commissionBps: 2000,
        itemId: f.b1.items.burger.id,
        itemName: 'Burger',
        createdBy: f.b.roles.cashier.id,
        clearingAccountId: null,
      })

      // Seed ordinary sale on Branch A2 (control for cross-branch ordinary return) and
      // platform-linked A2 waste + ordinary null-branch waste (for waste_log SELECT branch isolation).
      const ordinarySaleA2Id = (
        await pg.query<{ id: string }>(
          `insert into sales
             (tenant_id, branch_id, invoice_no, status, is_return,
              subtotal, discount_amount, tax_amount, total, paid_amount, payment_method, created_by)
           values ($1, $2, 'INV-ORD-A2-ISO', 'completed', false,
                   '4.000', '0.000', '0.000', '4.000', '4.000', 'cash', $3)
           returning id`,
          [f.a.tenantId, f.a2.branchId, f.a.roles.cashier.id],
        )
      ).rows[0].id
      const unbilledOrderA2Id = await insertPlatformOrderRow(pg, {
        tenantId: f.a.tenantId,
        branchId: f.a2.branchId,
        orderNo: 'RO-ISO-A2-UNBILLED',
        platformId: catalog.platforms.aTalabat.id,
        platformReference: 'TB-008452',
        platformNameSnapshot: 'Talabat',
        commissionBps: 2250,
        createdBy: f.a.roles.cashier.id,
      })
      const refundA2 = await insertPlatformRefundSale(pg, {
        tenantId: f.a.tenantId,
        branchId: f.a2.branchId,
        originalBranchId: f.a2.branchId,
        orderId: finA2.orderId,
        orderNo: 'RO-ISO-A2',
        platformId: catalog.platforms.aTalabat.id,
        originalSaleId: finA2.saleId,
        originalSaleItemId: finA2.saleItemId,
        invoiceNo: 'RET-ISO-A2',
        itemId: f.a2.items.burger.id,
        itemName: 'Burger',
        quantity: '-1.000',
        subtotal: '-2.000',
        taxAmount: '-0.100',
        total: '-2.100',
        createdBy: f.a.roles.manager.id,
      })
      const refundA2OpKey = randomUUID()
      await pg.query(
        `insert into restaurant_platform_financials
           (tenant_id, branch_id, sale_id, order_id, platform_id, kind, original_sale_id,
            currency, commission_bps, eligible_base, restaurant_discount, tax_amount,
            gross_amount, estimated_commission, confirmed_by, confirmed_at, reason,
            clearing_account_id, posted, operation_key)
         values
           ($1, $2, $3, $4, $5, 'refund', $6,
            'KWD', 2250, '2.000', '0.000', '0.100',
            '2.100', '0.450', $7, now(), 'Branch A2 waste isolation',
            $8, true, $9)`,
        [f.a.tenantId, f.a2.branchId, refundA2.saleId, finA2.orderId, catalog.platforms.aTalabat.id, finA2.saleId, f.a.roles.manager.id, f.a.accounts.platformClearing, refundA2OpKey],
      )
      await pg.query(
        `insert into restaurant_platform_financial_lines
           (tenant_id, branch_id, sale_id, sale_item_id, original_sale_item_id,
            eligible_base, discount_share, tax_share, gross_share, restock_quantity, waste_quantity)
         values ($1, $2, $3, $4, $5, '2.000', '0.000', '0.100', '2.100', '0.000', '1.000')`,
        [f.a.tenantId, f.a2.branchId, refundA2.saleId, refundA2.saleItemId, finA2.saleItemId],
      )
      const wasteA2PlatformId = (
        await pg.query<{ id: string }>(
          `insert into waste_log
             (tenant_id, item_id, quantity, unit, reason, recorded_by,
              branch_id, source_sale_id, source_sale_item_id, source_operation_key)
           values ($1, $2, '1.0000', 'pcs', 'Platform A2 waste', $3, $4, $5, $6, $7)
           returning id`,
          [f.a.tenantId, f.a2.items.burger.id, f.a.roles.manager.id, f.a2.branchId, refundA2.saleId, refundA2.saleItemId, refundA2OpKey],
        )
      ).rows[0].id
      const ordinaryWasteAId = (
        await pg.query<{ id: string }>(
          `insert into waste_log (tenant_id, item_id, quantity, unit, reason, recorded_by)
           values ($1, $2, '1.0000', 'pcs', 'Ordinary null-branch waste', $3)
           returning id`,
          [f.a.tenantId, f.a1.items.burger.id, f.a.roles.manager.id],
        )
      ).rows[0].id

      await pg.exec('SET ROLE app_user')

      // No tenant context: zero rows across all 4 tables.
      await setScope(pg, null, '')
      for (const table of ALL_NEW_TABLES) {
        expect((await pg.query<{ n: number }>(`select count(*)::int as n from ${table}`)).rows).toEqual([{ n: 0 }])
      }

      // Tenant A company-wide scope sees only Tenant A rows (AC-079).
      await setScope(pg, f.a.tenantId, '*')
      expect((await pg.query<{ tenant_id: string }>('select distinct tenant_id from restaurant_delivery_platforms')).rows)
        .toEqual([{ tenant_id: f.a.tenantId }])
      expect((await pg.query<{ n: number }>('select count(*)::int as n from restaurant_delivery_platforms')).rows)
        .toEqual([{ n: 2 }])
      expect((await pg.query<{ n: number }>('select count(*)::int as n from restaurant_delivery_platform_branches')).rows)
        .toEqual([{ n: 3 }])
      expect((await pg.query<{ sale_id: string }>('select sale_id from restaurant_platform_financials order by sale_id')).rows)
        .toEqual(
          [{ sale_id: finA1.saleId }, { sale_id: finA2.saleId }, { sale_id: refundA2.saleId }].sort((l, r) =>
            l.sale_id < r.sale_id ? -1 : 1,
          ),
        )
      expect((await pg.query<{ sale_id: string }>('select sale_id from restaurant_platform_financials where sale_id = $1', [finB1.saleId])).rows)
        .toEqual([])

      // Cross-tenant INSERT refused by RLS WITH CHECK (42501).
      await expect(
        pg.query(
          `insert into restaurant_delivery_platforms
             (tenant_id, name, name_key, active, revision, created_by, updated_by)
           values ($1, 'Foreign', 'foreign', true, 1, $2, $2)`,
          [f.b.tenantId, f.b.roles.owner.id],
        ),
      ).rejects.toMatchObject({ code: '42501' })

      // Branch-scoped A1 hides A2 rows on all 3 branch-scoped tables and blocks cross-branch INSERT.
      await setScope(pg, f.a.tenantId, f.a1.branchId)
      expect((await pg.query<{ branch_id: string }>('select distinct branch_id from restaurant_delivery_platform_branches')).rows)
        .toEqual([{ branch_id: f.a1.branchId }])
      expect((await pg.query<{ sale_id: string }>('select sale_id from restaurant_platform_financials')).rows)
        .toEqual([{ sale_id: finA1.saleId }])
      expect((await pg.query<{ sale_id: string }>('select sale_id from restaurant_platform_financial_lines')).rows)
        .toEqual([{ sale_id: finA1.saleId }])

      // Cross-branch and post-acceptance sale_items immutability under branch-scoped app_user
      // (Sol R3 P1 #2, DeepSeek R3 F1 P2).
      await expect(
        pg.query(`update sale_items set item_name = 'Tampered' where id = $1`, [finA2.saleItemId]),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_FINANCIAL_IMMUTABLE/) })
      await expect(
        pg.query('delete from sale_items where id = $1', [finA2.saleItemId]),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_FINANCIAL_IMMUTABLE/) })
      await expect(
        pg.query(
          `insert into sale_items
             (tenant_id, sale_id, item_id, item_name, quantity, unit_price, discount, tax, tax_amount, total)
           values ($1, $2, $3, 'Injected', '1.000', '1.000', '0.000', '0.000', '0.000', '1.000')`,
          [f.a.tenantId, finA2.saleId, f.a2.items.burger.id],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_FINANCIAL_IMMUTABLE/) })
      await expect(
        pg.query(
          `insert into sale_items
             (tenant_id, sale_id, item_id, item_name, quantity, unit_price, discount, tax, tax_amount, total)
           values ($1, $2, $3, 'Injected', '1.000', '1.000', '0.000', '0.000', '0.000', '1.000')`,
          [f.a.tenantId, finA1.saleId, f.a1.items.burger.id],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_FINANCIAL_IMMUTABLE/) })

      // Positive control: an ordinary Branch A1 sale's sale_items row remains insertable and editable under app_user.
      const ordinarySaleA1Id = (
        await pg.query<{ id: string }>(
          `insert into sales
             (tenant_id, branch_id, invoice_no, status, is_return,
              subtotal, discount_amount, tax_amount, total, paid_amount, payment_method,
              delivery_platform_id, created_by)
           values ($1, $2, 'INV-ORD-A1-CTRL', 'completed', false,
                   '4.000', '0.000', '0.000', '4.000', '4.000', 'cash',
                   null, $3)
           returning id`,
          [f.a.tenantId, f.a1.branchId, f.a.roles.cashier.id],
        )
      ).rows[0].id
      const ordinarySaleItemA1Id = (
        await pg.query<{ id: string }>(
          `insert into sale_items
             (tenant_id, sale_id, item_id, item_name, quantity, unit_price, discount, tax, tax_amount, total)
           values ($1, $2, $3, 'Ordinary burger', '1.000', '4.000', '0.000', '0.000', '0.000', '4.000')
           returning id`,
          [f.a.tenantId, ordinarySaleA1Id, f.a1.items.burger.id],
        )
      ).rows[0].id
      await pg.query(`update sale_items set item_name = 'Updated ordinary item' where id = $1`, [ordinarySaleItemA1Id])
      expect(
        (await pg.query<{ item_name: string }>('select item_name from sale_items where id = $1', [ordinarySaleItemA1Id])).rows,
      ).toEqual([{ item_name: 'Updated ordinary item' }])
      await expect(
        pg.query(
          `insert into restaurant_delivery_platform_branches
             (tenant_id, platform_id, branch_id, enabled, commission_bps, revision, updated_by)
           values ($1, $2, $3, true, 1500, 1, $4)`,
          [f.a.tenantId, catalog.platforms.aDeliveroo.id, f.a2.branchId, f.a.roles.owner.id],
        ),
      ).rejects.toMatchObject({ code: '42501' })
      await expect(
        pg.query(
          `insert into waste_log
             (tenant_id, item_id, quantity, unit, reason, recorded_by,
              branch_id, source_sale_id, source_sale_item_id, source_operation_key)
           values ($1, $2, '1.0000', 'pcs', 'Cross-branch waste', $3, $4, $5, $6, $7)`,
          [f.a.tenantId, f.a2.items.burger.id, f.a.roles.manager.id, f.a2.branchId, finA2.saleId, finA2.saleItemId, randomUUID()],
        ),
      ).rejects.toMatchObject({ code: '42501', message: expect.stringMatching(/PLATFORM_WASTE_SCOPE_DENIED/) })

      // waste_log SELECT branch isolation under branch-limited app_user (Sol R2 P2 #2).
      const visibleWasteIds = (await pg.query<{ id: string }>('select id from waste_log')).rows.map(r => r.id)
      expect(visibleWasteIds).toContain(ordinaryWasteAId)
      expect(visibleWasteIds).not.toContain(wasteA2PlatformId)

      // Cross-branch UPDATE on Branch A2's platform-linked waste row under A1 app_user
      // affects 0 rows and leaves the row's reason intact (DeepSeek R2 P1 #2: waste_log_platform_branch_scope_policy).
      const crossBranchWasteUpdate = await pg.query(
        `update waste_log set reason = 'cross-branch-tamper' where id = $1`,
        [wasteA2PlatformId],
      )
      expect(crossBranchWasteUpdate.affectedRows ?? 0).toBe(0)
      let wasteA2Reason: string | undefined
      try {
        await pg.exec('RESET ROLE')
        wasteA2Reason = (
          await pg.query<{ reason: string }>('select reason from waste_log where id = $1', [wasteA2PlatformId])
        ).rows[0]?.reason
      } finally {
        await pg.exec('SET ROLE app_user')
      }
      expect(wasteA2Reason).toBe('Platform A2 waste')

      // Cross-branch source-kind isolation under branch-limited app_user (Sol R2 P1 #3).
      // Target the unbilled A2 platform order so sale_live_order (23505) does not pre-empt
      // the deferred sales_order_platform_source_fk (23503).
      await expect(
        pg.query(
          `insert into sales
             (tenant_id, branch_id, invoice_no, status, is_return, return_against,
              subtotal, discount_amount, tax_amount, total, paid_amount, payment_method,
              restaurant_order_id, restaurant_order_no, restaurant_order_type,
              delivery_platform_id, created_by)
           values
             ($1, $2, 'INV-ORD-A1-ON-PLAT-A2', 'completed', false, null,
              '10.000', '0.000', '0.500', '10.500', '10.500', 'cash',
              $3, 'RO-ISO-A2-UNBILLED', 'delivery',
              null, $4)`,
          [f.a.tenantId, f.a1.branchId, unbilledOrderA2Id, f.a.roles.cashier.id],
        ),
      ).rejects.toMatchObject({ code: '23503', constraint: 'sales_order_platform_source_fk' })

      await expect(
        pg.query(
          `insert into sales
             (tenant_id, branch_id, original_branch_id, invoice_no, status, is_return, return_against,
              subtotal, discount_amount, tax_amount, total, paid_amount, payment_method,
              delivery_platform_id, created_by)
           values
             ($1, $2, $3, 'RET-ORD-A1-ON-PLAT-A2', 'completed', true, $4,
              '-2.000', '0.000', '-0.100', '-2.100', '-2.100', 'cash',
              null, $5)`,
          [f.a.tenantId, f.a1.branchId, f.a2.branchId, finA2.saleId, f.a.roles.manager.id],
        ),
      ).rejects.toMatchObject({ code: '23503', constraint: 'sales_return_platform_source_fk' })

      // Control case: ordinary cross-branch return on A1 referencing ordinary sale on A2 succeeds.
      const ordinaryCrossBranchReturn = await pg.query<{ id: string }>(
        `insert into sales
           (tenant_id, branch_id, original_branch_id, invoice_no, status, is_return, return_against,
            subtotal, discount_amount, tax_amount, total, paid_amount, payment_method,
            delivery_platform_id, created_by)
         values
           ($1, $2, $3, 'RET-ORD-A1-ON-ORD-A2', 'completed', true, $4,
            '-4.000', '0.000', '0.000', '-4.000', '-4.000', 'cash',
            null, $5)
         returning id`,
        [f.a.tenantId, f.a1.branchId, f.a2.branchId, ordinarySaleA2Id, f.a.roles.manager.id],
      )
      expect(ordinaryCrossBranchReturn.rows).toHaveLength(1)

      // Empty branch scope sees 0 rows on branch-scoped tables.
      await setScope(pg, f.a.tenantId, '')
      for (const table of BRANCH_SCOPED_TABLES) {
        expect((await pg.query<{ n: number }>(`select count(*)::int as n from ${table}`)).rows).toEqual([{ n: 0 }])
      }

      // Grant rejections as app_user (42501).
      await setScope(pg, f.a.tenantId, '*')
      await expect(
        pg.query('delete from restaurant_delivery_platforms where id = $1', [catalog.platforms.aTalabat.id]),
      ).rejects.toMatchObject({ code: '42501' })
      await expect(
        pg.query(
          `delete from restaurant_delivery_platform_branches where tenant_id = $1 and platform_id = $2 and branch_id = $3`,
          [f.a.tenantId, catalog.platforms.aTalabat.id, f.a1.branchId],
        ),
      ).rejects.toMatchObject({ code: '42501' })
      await expect(
        pg.query(
          `update restaurant_platform_financials set gross_amount = '1.000' where tenant_id = $1 and sale_id = $2`,
          [f.a.tenantId, finA1.saleId],
        ),
      ).rejects.toMatchObject({ code: '42501' })
      await expect(
        pg.query(
          `delete from restaurant_platform_financials where tenant_id = $1 and sale_id = $2`,
          [f.a.tenantId, finA1.saleId],
        ),
      ).rejects.toMatchObject({ code: '42501' })
      await expect(
        pg.query(
          `update restaurant_platform_financial_lines set gross_share = '1.000' where tenant_id = $1 and sale_item_id = $2`,
          [f.a.tenantId, finA1.saleItemId],
        ),
      ).rejects.toMatchObject({ code: '42501' })
      await expect(
        pg.query(
          `delete from restaurant_platform_financial_lines where tenant_id = $1 and sale_item_id = $2`,
          [f.a.tenantId, finA1.saleItemId],
        ),
      ).rejects.toMatchObject({ code: '42501' })
    } finally {
      await pg.close()
    }
  }, 120_000)

  it('rejects cross-tenant and cross-branch composite foreign key references', async () => {
    const pg = await createMigratedPglite()
    try {
      const f = await seedDeliveryPlatformFixture(pg)
      const catalog = await seedPlatformCatalog(pg, f)

      const finA1 = await seedFinancialPair(pg, {
        tenantId: f.a.tenantId,
        branchId: f.a1.branchId,
        orderNo: 'RO-FK-A1',
        invoiceNo: 'INV-FK-A1',
        platformId: catalog.platforms.aTalabat.id,
        platformName: 'Talabat',
        platformReference: 'TB-FK-1',
        commissionBps: 2000,
        itemId: f.a1.items.burger.id,
        itemName: 'Burger',
        createdBy: f.a.roles.cashier.id,
        clearingAccountId: f.a.accounts.platformClearing,
      })
      const finB1 = await seedFinancialPair(pg, {
        tenantId: f.b.tenantId,
        branchId: f.b1.branchId,
        orderNo: 'RO-FK-B1',
        invoiceNo: 'INV-FK-B1',
        platformId: catalog.platforms.bTalabat.id,
        platformName: 'Talabat',
        platformReference: 'TB-FK-1',
        commissionBps: 2000,
        itemId: f.b1.items.burger.id,
        itemName: 'Burger',
        createdBy: f.b.roles.cashier.id,
        clearingAccountId: null,
      })

      // restaurant_delivery_platform_branches foreign platform, branch, or user -> 23503.
      await expect(
        pg.query(
          `insert into restaurant_delivery_platform_branches
             (tenant_id, platform_id, branch_id, enabled, commission_bps, revision, updated_by)
           values ($1, $2, $3, true, 1000, 1, $4)`,
          [f.a.tenantId, catalog.platforms.bTalabat.id, f.a1.branchId, f.a.roles.owner.id],
        ),
      ).rejects.toMatchObject({ code: '23503' })
      await expect(
        pg.query(
          `insert into restaurant_delivery_platform_branches
             (tenant_id, platform_id, branch_id, enabled, commission_bps, revision, updated_by)
           values ($1, $2, $3, true, 1000, 1, $4)`,
          [f.a.tenantId, catalog.platforms.aTalabat.id, f.b1.branchId, f.a.roles.owner.id],
        ),
      ).rejects.toMatchObject({ code: '23503' })
      await expect(
        pg.query(
          `insert into restaurant_delivery_platform_branches
             (tenant_id, platform_id, branch_id, enabled, commission_bps, revision, updated_by)
           values ($1, $2, $3, true, 1000, 1, $4)`,
          [f.a.tenantId, catalog.platforms.aDeliveroo.id, f.a2.branchId, f.b.roles.owner.id],
        ),
      ).rejects.toMatchObject({ code: '23503' })

      // accounting_settings.platform_clearing_account_id referencing Tenant B account -> 23503.
      await expect(
        pg.query(
          'update accounting_settings set platform_clearing_account_id = $2 where tenant_id = $1',
          [f.a.tenantId, f.b.accounts.platformClearing],
        ),
      ).rejects.toMatchObject({ code: '23503' })

      // restaurant_orders referencing unassigned branch (Deliveroo on A2) or foreign platform -> 23503.
      await expect(
        insertPlatformOrderRow(pg, {
          tenantId: f.a.tenantId,
          branchId: f.a2.branchId,
          orderNo: 'RO-FK-UNASSIGNED',
          platformId: catalog.platforms.aDeliveroo.id,
          platformReference: 'DLV-UNASSIGNED',
          platformNameSnapshot: 'Deliveroo',
          commissionBps: 1500,
          createdBy: f.a.roles.cashier.id,
        }),
      ).rejects.toMatchObject({ code: '23503' })
      await expect(
        insertPlatformOrderRow(pg, {
          tenantId: f.a.tenantId,
          branchId: f.a1.branchId,
          orderNo: 'RO-FK-FOREIGN-PLAT',
          platformId: catalog.platforms.bTalabat.id,
          platformReference: 'TB-FOREIGN',
          platformNameSnapshot: 'Talabat',
          commissionBps: 2000,
          createdBy: f.a.roles.cashier.id,
        }),
      ).rejects.toMatchObject({ code: '23503' })

      // restaurant_platform_financials referencing foreign original_sale (caught by BEFORE INSERT guard) / clearing_account (23503).
      const dummyRefund = await insertPlatformRefundSale(pg, {
        tenantId: f.a.tenantId,
        branchId: f.a1.branchId,
        originalBranchId: f.a1.branchId,
        orderId: finA1.orderId,
        orderNo: 'RO-FK-A1',
        platformId: catalog.platforms.aTalabat.id,
        originalSaleId: finA1.saleId,
        originalSaleItemId: finA1.saleItemId,
        invoiceNo: 'RET-FK-A1',
        itemId: f.a1.items.burger.id,
        itemName: 'Burger',
        quantity: '-1.000',
        subtotal: '-2.000',
        taxAmount: '-0.100',
        total: '-2.100',
        createdBy: f.a.roles.manager.id,
      })
      // guard_rpf_write (BEFORE INSERT) validates invoice.return_against IS DISTINCT FROM
      // NEW.original_sale_id before PostgreSQL evaluates the AFTER INSERT composite FK rpf_original_sale_fk.
      await expect(
        pg.query(
          `insert into restaurant_platform_financials
             (tenant_id, branch_id, sale_id, order_id, platform_id, kind, original_sale_id,
              currency, commission_bps, eligible_base, restaurant_discount, tax_amount,
              gross_amount, estimated_commission, confirmed_by, confirmed_at, reason,
              clearing_account_id, posted, operation_key)
           values
             ($1, $2, $3, $4, $5, 'refund', $6,
              'KWD', 2000, '2.000', '0.000', '0.100',
              '2.100', '0.400', $7, now(), 'Foreign orig',
              $8, true, $9)`,
          [
            f.a.tenantId,
            f.a1.branchId,
            dummyRefund.saleId,
            finA1.orderId,
            catalog.platforms.aTalabat.id,
            finB1.saleId,
            f.a.roles.manager.id,
            f.a.accounts.platformClearing,
            randomUUID(),
          ],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_INELIGIBLE/) })

      await expect(
        pg.query(
          `insert into restaurant_platform_financials
             (tenant_id, branch_id, sale_id, order_id, platform_id, kind, original_sale_id,
              currency, commission_bps, eligible_base, restaurant_discount, tax_amount,
              gross_amount, estimated_commission, confirmed_by, confirmed_at, reason,
              clearing_account_id, posted, operation_key)
           values
             ($1, $2, $3, $4, $5, 'refund', $6,
              'KWD', 2000, '2.000', '0.000', '0.100',
              '2.100', '0.400', $7, now(), 'Foreign clearing',
              $8, true, $9)`,
          [
            f.a.tenantId,
            f.a1.branchId,
            dummyRefund.saleId,
            finA1.orderId,
            catalog.platforms.aTalabat.id,
            finA1.saleId,
            f.a.roles.manager.id,
            f.b.accounts.platformClearing,
            randomUUID(),
          ],
        ),
      ).rejects.toMatchObject({ code: '23503' })

      // Insert a valid parent rpf row for dummyRefund so the rpfl test below genuinely exercises
      // the sale_items ownership check rather than failing on missing parent rpf.
      await pg.query(
        `insert into restaurant_platform_financials
           (tenant_id, branch_id, sale_id, order_id, platform_id, kind, original_sale_id,
            currency, commission_bps, eligible_base, restaurant_discount, tax_amount,
            gross_amount, estimated_commission, confirmed_by, confirmed_at, reason,
            clearing_account_id, posted, operation_key)
         values
           ($1, $2, $3, $4, $5, 'refund', $6,
            'KWD', 2000, '2.000', '0.000', '0.100',
            '2.100', '0.400', $7, now(), 'Local refund',
            $8, true, $9)`,
        [
          f.a.tenantId,
          f.a1.branchId,
          dummyRefund.saleId,
          finA1.orderId,
          catalog.platforms.aTalabat.id,
          finA1.saleId,
          f.a.roles.manager.id,
          f.a.accounts.platformClearing,
          randomUUID(),
        ],
      )

      // guard_rpfl_write (BEFORE INSERT) verifies sale_items matches (tenant_id, sale_id, sale_item_id)
      // before PostgreSQL evaluates the AFTER INSERT composite FK rpfl_sale_item_fk.
      await expect(
        pg.query(
          `insert into restaurant_platform_financial_lines
             (tenant_id, branch_id, sale_id, sale_item_id, original_sale_item_id,
              eligible_base, discount_share, tax_share, gross_share, restock_quantity, waste_quantity)
           values ($1, $2, $3, $4, $5, '2.000', '0.000', '0.100', '2.100', '0.000', '1.000')`,
          [f.a.tenantId, f.a1.branchId, dummyRefund.saleId, finB1.saleItemId, finA1.saleItemId],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_INELIGIBLE/) })

      // Valid local dummyRefund line succeeds.
      await pg.query(
        `insert into restaurant_platform_financial_lines
           (tenant_id, branch_id, sale_id, sale_item_id, original_sale_item_id,
            eligible_base, discount_share, tax_share, gross_share, restock_quantity, waste_quantity)
         values ($1, $2, $3, $4, $5, '2.000', '0.000', '0.100', '2.100', '0.000', '1.000')`,
        [f.a.tenantId, f.a1.branchId, dummyRefund.saleId, dummyRefund.saleItemId, finA1.saleItemId],
      )

      // Verify all 12 composite FKs across rpf, rpfl, and waste_log exist in pg_constraint
      // with tenant_id as the first ordered referencing AND referenced column.
      const expectedFinancialFks: Array<{ name: string; table_name: string }> = [
        { name: 'rpf_branch_fk', table_name: 'restaurant_platform_financials' },
        { name: 'rpf_clearing_account_fk', table_name: 'restaurant_platform_financials' },
        { name: 'rpf_confirmed_by_fk', table_name: 'restaurant_platform_financials' },
        { name: 'rpf_order_fk', table_name: 'restaurant_platform_financials' },
        { name: 'rpf_original_sale_fk', table_name: 'restaurant_platform_financials' },
        { name: 'rpf_platform_branch_fk', table_name: 'restaurant_platform_financials' },
        { name: 'rpf_sale_fk', table_name: 'restaurant_platform_financials' },
        { name: 'rpfl_financial_fk', table_name: 'restaurant_platform_financial_lines' },
        { name: 'rpfl_original_sale_item_fk', table_name: 'restaurant_platform_financial_lines' },
        { name: 'rpfl_sale_item_fk', table_name: 'restaurant_platform_financial_lines' },
        { name: 'waste_log_branch_fk', table_name: 'waste_log' },
        { name: 'waste_log_platform_financial_line_fk', table_name: 'waste_log' },
      ]
      const fkCatalog = await pg.query<{
        name: string
        table_name: string
        contype: string
        cols: string[]
        ref_cols: string[]
      }>(
        `select c.conname as name,
                cls.relname as table_name,
                c.contype::text as contype,
                (select array_agg(a.attname::text order by k.ord)
                 from unnest(c.conkey) with ordinality as k(attnum, ord)
                 join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum) as cols,
                (select array_agg(ra.attname::text order by rk.ord)
                 from unnest(c.confkey) with ordinality as rk(attnum, ord)
                 join pg_attribute ra on ra.attrelid = c.confrelid and ra.attnum = rk.attnum) as ref_cols
         from pg_constraint c
         join pg_class cls on cls.oid = c.conrelid
         where cls.relnamespace = 'public'::regnamespace
           and cls.relname in ('restaurant_platform_financials', 'restaurant_platform_financial_lines', 'waste_log')
           and c.contype = 'f'
           and c.conname = any($1::text[])
         order by c.conname`,
        [expectedFinancialFks.map(fk => fk.name)],
      )
      expect(fkCatalog.rows.map(({ name, table_name, contype }) => ({ name, table_name, contype }))).toEqual(
        expectedFinancialFks.map(fk => ({ ...fk, contype: 'f' })),
      )
      for (const row of fkCatalog.rows) {
        expect(row.cols[0]).toBe('tenant_id')
        expect(row.ref_cols[0]).toBe('tenant_id')
      }

      // waste_log referencing foreign branch_id or foreign financial line tuple -> 23514 PLATFORM_INELIGIBLE
      // (guard_waste_log_platform_link runs BEFORE INSERT before the AFTER INSERT composite FKs).
      await expect(
        pg.query(
          `insert into waste_log
             (tenant_id, item_id, quantity, unit, reason, recorded_by,
              branch_id, source_sale_id, source_sale_item_id, source_operation_key)
           values ($1, $2, '1.0000', 'pcs', 'Foreign branch', $3, $4, $5, $6, $7)`,
          [f.a.tenantId, f.a1.items.burger.id, f.a.roles.manager.id, f.b1.branchId, finA1.saleId, finA1.saleItemId, randomUUID()],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_INELIGIBLE/) })
      await expect(
        pg.query(
          `insert into waste_log
             (tenant_id, item_id, quantity, unit, reason, recorded_by,
              branch_id, source_sale_id, source_sale_item_id, source_operation_key)
           values ($1, $2, '1.0000', 'pcs', 'Foreign line', $3, $4, $5, $6, $7)`,
          [f.a.tenantId, f.a1.items.burger.id, f.a.roles.manager.id, f.a1.branchId, finB1.saleId, finB1.saleItemId, randomUUID()],
        ),
      ).rejects.toMatchObject({ code: '23514', message: expect.stringMatching(/PLATFORM_INELIGIBLE/) })
    } finally {
      await pg.close()
    }
  }, 120_000)
})
