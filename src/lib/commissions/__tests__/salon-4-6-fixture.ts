/**
 * Station 4.6 — the isolated test fixture of the salon commission statement
 * (tasks.md T003, quickstart.md section 4).
 *
 * Two companies, three salon branches (Kuwait and Dubai in company A, one in
 * company B), the station 4.5 activation records, the commission plans of the
 * performers, real ledger evidence written through the station 4.5 posting and
 * reversal paths, isolated accounting settings, the effective permission
 * combinations of the actors and a deterministic operation clock.
 *
 * The fixture never imports `@/lib/db`: it owns its PGlite session, so a suite
 * that mocks the pools or the tenant helpers keeps its own wiring. Everything
 * that exists today is written with the columns of today's schema; the salon
 * columns and the membership table of station 4.6 are reached with raw SQL by
 * the suites that apply the station migration.
 */

import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import type { PoolClient } from 'pg'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import * as schema from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { createMigratedPglite } from '@/lib/db/test-support/replay-migrations'
import { postSalonCommission } from '@/lib/commissions/posting'
import { prepareSalonReturnReversals, postSalonReversals } from '@/lib/commissions/reversals'
import { __setOperationClockSourceForTests } from '@/lib/commissions/posting-rules'

/** The provisional name of the station migration until the PM assigns its number. */
export const PROVISIONAL_SALON_STATEMENT_MIGRATION = '0160_salon_commission_statements'

/** The journal of the repository. */
function journalTags(): string[] {
  const journal = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'drizzle', 'meta', '_journal.json'), 'utf8'),
  ) as { entries: Array<{ tag: string }> }
  return journal.entries.map((entry) => entry.tag)
}

/** True for the journaled tag of the station migration, whatever number the PM gave it. */
function isSalonStatementTag(tag: string): boolean {
  return /_salon_commission_statements$/.test(tag)
}

/**
 * The tag of the station migration: the journaled one when the PM registered
 * it, the provisional name until then. The suites therefore renumber
 * mechanically.
 */
export function salonStatementMigrationTag(): string {
  return journalTags().find(isSalonStatementTag) ?? PROVISIONAL_SALON_STATEMENT_MIGRATION
}

/** The last migration that is applied BEFORE the station migration. */
export function preStationMigrationTag(): string {
  const tags = journalTags().filter((tag) => !isSalonStatementTag(tag))
  const last = tags[tags.length - 1]
  if (!last) throw new Error('The migration journal carries no migration before the station')
  return last
}

/** The statements of one migration, in the order of its breakpoints, as drizzle reads them. */
export function statementsOf(tag: string): string[] {
  const file = path.join(process.cwd(), 'drizzle', `${tag}.sql`)
  if (!fs.existsSync(file)) {
    throw new Error(
      `The station 4.6 migration drizzle/${tag}.sql is not in the repository yet: ` +
        'the schema of the salon commission statement does not exist.',
    )
  }
  return fs
    .readFileSync(file, 'utf8')
    .split('--> statement-breakpoint')
    .map((statement) => statement.trim())
    .filter(Boolean)
}

export const SALON_46_IDS = {
  tenantA: '11111111-1111-4111-8111-111111114601',
  tenantB: '11111111-1111-4111-8111-111111114602',
  activityA: 'aaaa1111-1111-4111-8111-111111114601',
  activityB: 'aaaa2222-2222-4222-8222-111111114602',
  branchKuwait: 'bbbb1111-1111-4111-8111-111111114601',
  branchDubai: 'bbbb2222-2222-4222-8222-111111114602',
  branchB: 'bbbb3333-3333-4333-8333-111111114603',
  warehouseKuwait: 'cccc1111-1111-4111-8111-111111114601',
  warehouseDubai: 'cccc2222-2222-4222-8222-111111114602',
  warehouseB: 'cccc3333-3333-4333-8333-111111114603',
  itemA: 'dddd1111-1111-4111-8111-111111114601',
  itemB: 'dddd2222-2222-4222-8222-111111114602',
  customerA: 'eeee1111-1111-4111-8111-111111114601',
  customerB: 'eeee2222-2222-4222-8222-111111114602',
  planA: 'ffff1111-1111-4111-8111-111111114601',
  planB: 'ffff2222-2222-4222-8222-111111114602',
  /**
   * Company-wide commission manager of A. `sales_manager` holds
   * manageCommissions and not manageAccounting, so the separation of the two
   * permissions is observable (a `manager` holds both).
   */
  managerA: '0000a001-1111-4111-8111-111111114601',
  /** Company-wide accounting payer of A. */
  payerA: '0000a002-1111-4111-8111-111111114601',
  /** Actor of A holding both permissions, through an account membership. */
  dualA: '0000a003-1111-4111-8111-111111114601',
  /** Branch-limited commission manager of A (Kuwait only). */
  scopedA: '0000a004-1111-4111-8111-111111114601',
  /** Actor of A with neither permission. */
  nobodyA: '0000a005-1111-4111-8111-111111114601',
  /** The employee of the two-branch fixture. */
  stylistA: '0000a006-1111-4111-8111-111111114601',
  /** The second performer of a split service. */
  stylistA2: '0000a007-1111-4111-8111-111111114601',
  /** A deactivated employee of A with historic evidence. */
  formerA: '0000a008-1111-4111-8111-111111114601',
  /** The owner of company B. */
  ownerB: '0000b001-1111-4111-8111-111111114602',
  /** The employee of company B. */
  stylistB: '0000b002-1111-4111-8111-111111114602',
  /** The account of the dual actor, so a membership can be revoked. */
  accountDualA: '0000c001-1111-4111-8111-111111114601',
} as const

/** The user of a company session, in the shape the routes read. */
export interface Salon46SessionUser {
  id: string
  accountId: string | null
  email: string
  name: string
  role: string
  tenantId: string
  tenantSlug: string
  tenantName: string
  businessType: string
  aiEnabled: boolean
  isSuperAdmin: boolean
  isOwner: boolean
  mode: 'company'
}

export interface Salon46Session {
  user: Salon46SessionUser
}

/** The raw query of the transaction a callback runs in. */
export type Salon46TxQuery = <T = Record<string, unknown>>(
  text: string,
  params?: unknown[],
) => Promise<T[]>

export type Salon46LegacyPayoutStatus = 'draft' | 'approved' | 'paid' | 'cancelled'

export interface Salon46Fixture {
  readonly pglite: PGliteType
  readonly ids: typeof SALON_46_IDS
  /** A privileged query: no tenant context, no RLS. */
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>
  /** A privileged statement. */
  exec(text: string): Promise<void>
  /** A transaction of the application role, with the tenant and branch scope of the actor. */
  inTenantTransaction<T>(
    tenantId: string,
    branchScope: string,
    callback: (tx: TenantDb, run: Salon46TxQuery) => Promise<T>,
  ): Promise<T>
  /** The session of an actor of the fixture. */
  session(userId: string, tenantId: string): Promise<Salon46Session>
  /** Fixes the instant every operation of the fixture samples. */
  setOperationInstant(instant: string): void
  /** Posts a salon earn through the station 4.5 writer. */
  postEarn(input: {
    tenantId: string
    branchId: string
    performers: Array<{ userId: string; shareBps: number }>
    amount: string
    quantity?: string
    itemId?: string
    /** The currency of the earning; the company currency of the fixture when omitted. */
    currency?: string
  }): Promise<{ saleId: string; lineId: string }>
  /**
   * Posts a salon return through station 4.5. The ledger then carries a
   * `return` event even when the quantity is the whole sold one; a `void`
   * event comes from the void path of 4.5 (prepareSalonVoidReversals and
   * postSalonReversals), which a suite drives itself.
   */
  postReturn(input: {
    tenantId: string
    originalSaleId: string
    originalLineId: string
    branchId: string
    quantity: string
  }): Promise<{ returnSaleId: string; returnLineId: string }>
  /** A legacy commission payout, written with the columns that exist today. */
  seedLegacyPayout(input: {
    id?: string
    tenantId: string
    payoutNo: string
    userId: string
    totalAmount: string
    commissionsCount: number
    status: Salon46LegacyPayoutStatus
    periodStart?: string
    periodEnd?: string
    createdBy?: string | null
    approvedBy?: string | null
    approvedAt?: string | null
    paidBy?: string | null
    paidAt?: string | null
    paymentMethod?: string | null
    paymentReference?: string | null
    notes?: string | null
    createdAt?: string
  }): Promise<string>
  /** Activates or revokes the account membership of an actor. */
  setMembershipActive(accountId: string, tenantId: string, active: boolean): Promise<void>
  /** The shared conditional posting switch of the company. */
  setAutoPostSales(tenantId: string, enabled: boolean): Promise<void>
  /** Applies the station migration inside ONE transaction, the way drizzle migrate does. */
  applySalonStatementMigration(): Promise<void>
  close(): Promise<void>
}

const PLAN_BODY = JSON.stringify({
  base: { enabled: true, calc: { kind: 'PCT', bps: 1000 } },
  tiers: { enabled: false },
  package_sale: { enabled: false },
  commissionableLines: 'services',
})

export interface Salon46FixtureOptions {
  /**
   * 'pre-station' stops the replay at the migration before the station one
   * (T004 seeds the payouts that existed before it); 'all' applies the whole
   * journal, which contains the station migration once the PM numbers it.
   */
  migrations?: 'pre-station' | 'all'
}

/** Builds the isolated fixture of the station. */
export async function createSalon46Fixture(
  options: Salon46FixtureOptions = {},
): Promise<Salon46Fixture> {
  const migrations = options.migrations ?? 'all'
  const pglite = await createMigratedPglite(
    migrations === 'pre-station' ? { until: preStationMigrationTag() } : {},
  )

  let operationInstant = '2026-11-10T09:00:00.000Z'
  let invoiceCounter = 0

  __setOperationClockSourceForTests(async () => operationInstant)

  async function query<T = Record<string, unknown>>(
    text: string,
    params: unknown[] = [],
  ): Promise<T[]> {
    const result = await pglite.query<T>(text, params)
    return result.rows
  }

  async function exec(text: string): Promise<void> {
    await pglite.exec(text)
  }

  async function inTenantTransaction<T>(
    tenantId: string,
    branchScope: string,
    callback: (tx: TenantDb, run: Salon46TxQuery) => Promise<T>,
  ): Promise<T> {
    return pglite.transaction(async (pgTx) => {
      await pgTx.exec('SET LOCAL ROLE app_user')
      await pgTx.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId])
      await pgTx.query("SELECT set_config('app.branch_ids', $1, true)", [branchScope])

      const run: Salon46TxQuery = async <R = Record<string, unknown>>(
        text: string,
        params: unknown[] = [],
      ) => {
        const result = await pgTx.query(text, params)
        return result.rows as R[]
      }

      const client = {
        async query(
          queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
          values?: unknown[],
        ) {
          const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
          const params =
            values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
          const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined
          const result = await pgTx.query(
            text,
            params,
            rowMode === 'array' ? { rowMode: 'array' } : undefined,
          )
          return {
            rows: result.rows,
            rowCount: result.affectedRows ?? result.rows.length,
            fields: result.fields,
            command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
          }
        },
        release: () => {},
      }

      const db = drizzle(client as unknown as PoolClient, { schema })
      return callback(db as unknown as TenantDb, run)
    })
  }

  const ids = SALON_46_IDS

  await query(
    'INSERT INTO public.tenants (id, name, slug, email, business_type, currency, tax_rate, tax_inclusive, timezone)' +
      " VALUES ($1, 'Salon 4.6 A', 'salon-46-a', 'owner@salon46a.test', 'salon', 'KWD', '0', false, 'Asia/Kuwait')," +
      " ($2, 'Salon 4.6 B', 'salon-46-b', 'owner@salon46b.test', 'salon', 'KWD', '0', false, 'Asia/Kuwait')",
    [ids.tenantA, ids.tenantB],
  )

  await query(
    'INSERT INTO public.activities (id, tenant_id, name, business_type, is_default, is_active) VALUES' +
      ' ($1, $3, $5, $6, true, true), ($2, $4, $5, $6, true, true)',
    [ids.activityA, ids.activityB, ids.tenantA, ids.tenantB, 'Salon', 'salon'],
  )

  await query(
    'INSERT INTO public.branches (id, tenant_id, activity_id, name, code, is_default, is_active, timezone) VALUES' +
      " ($1, $4, $6, 'Kuwait branch', 'KW', true, true, 'Asia/Kuwait')," +
      " ($2, $4, $6, 'Dubai branch', 'DU', false, true, 'Asia/Dubai')," +
      " ($3, $5, $7, 'Company B branch', 'BB', true, true, 'Asia/Kuwait')",
    [
      ids.branchKuwait,
      ids.branchDubai,
      ids.branchB,
      ids.tenantA,
      ids.tenantB,
      ids.activityA,
      ids.activityB,
    ],
  )

  await query(
    'INSERT INTO public.warehouses (id, tenant_id, branch_id, name, code, is_default, is_active) VALUES' +
      " ($1, $4, $6, 'WH Kuwait', 'WH-KW', true, true)," +
      " ($2, $4, $7, 'WH Dubai', 'WH-DU', false, true)," +
      " ($3, $5, $8, 'WH B', 'WH-BB', true, true)",
    [
      ids.warehouseKuwait,
      ids.warehouseDubai,
      ids.warehouseB,
      ids.tenantA,
      ids.tenantB,
      ids.branchKuwait,
      ids.branchDubai,
      ids.branchB,
    ],
  )

  await query(
    'INSERT INTO public.customers (id, tenant_id, name) VALUES' +
      " ($1, $3, 'Noura'), ($2, $4, 'Salma')",
    [ids.customerA, ids.customerB, ids.tenantA, ids.tenantB],
  )

  await query(
    'INSERT INTO public.items (id, tenant_id, name, selling_price, cost_price, kind, duration_minutes,' +
      ' track_stock, track_batches, track_serial_numbers) VALUES' +
      " ($1, $3, 'Blowout', '100.000', '0', 'service', 30, false, false, false)," +
      " ($2, $4, 'Blowout B', '100.000', '0', 'service', 30, false, false, false)",
    [ids.itemA, ids.itemB, ids.tenantA, ids.tenantB],
  )

  // The account of the dual actor exists before the user that points at it.
  await query(
    'INSERT INTO public.accounts (id, email, password_hash, full_name) VALUES' +
      " ($1, 'dual@salon46a.test', 'h', 'Dual actor')",
    [ids.accountDualA],
  )

  await query(
    'INSERT INTO public.users (id, tenant_id, email, password_hash, full_name, role, access_mode, is_active, account_id) VALUES' +
      " ($1, $9, 'manager@salon46a.test', 'h', 'Commission manager', 'sales_manager', 'company', true, NULL)," +
      " ($2, $9, 'payer@salon46a.test', 'h', 'Accounting payer', 'accounts_manager', 'company', true, NULL)," +
      " ($3, $9, 'dual@salon46a.test', 'h', 'Dual actor', 'owner', 'company', true, $11)," +
      " ($4, $9, 'scoped@salon46a.test', 'h', 'Branch manager', 'sales_manager', 'scoped', true, NULL)," +
      " ($5, $9, 'nobody@salon46a.test', 'h', 'Cashier', 'cashier', 'company', true, NULL)," +
      " ($6, $9, 'stylist@salon46a.test', 'h', 'Stylist One', 'cashier', 'company', true, NULL)," +
      " ($7, $9, 'stylist2@salon46a.test', 'h', 'Stylist Two', 'cashier', 'company', true, NULL)," +
      " ($8, $9, 'former@salon46a.test', 'h', 'Former stylist', 'cashier', 'company', false, NULL)," +
      " ($12, $10, 'owner@salon46b.test', 'h', 'Owner B', 'owner', 'company', true, NULL)," +
      " ($13, $10, 'stylist@salon46b.test', 'h', 'Stylist B', 'cashier', 'company', true, NULL)",
    [
      ids.managerA,
      ids.payerA,
      ids.dualA,
      ids.scopedA,
      ids.nobodyA,
      ids.stylistA,
      ids.stylistA2,
      ids.formerA,
      ids.tenantA,
      ids.tenantB,
      ids.accountDualA,
      ids.ownerB,
      ids.stylistB,
    ],
  )

  await query(
    'INSERT INTO public.user_scopes (id, tenant_id, user_id, branch_id, created_by) VALUES' +
      ' ($1, $2, $3, $4, $5)',
    [randomUUID(), ids.tenantA, ids.scopedA, ids.branchKuwait, ids.dualA],
  )

  await query(
    'INSERT INTO public.account_tenants (id, account_id, tenant_id, role, is_owner, is_active) VALUES' +
      " ($1, $2, $3, 'owner', true, true)",
    [randomUUID(), ids.accountDualA, ids.tenantA],
  )

  await query(
    'INSERT INTO public.salon_commission_activations (tenant_id, epoch, activated_at, writer_version, pool_zone) VALUES' +
      " ($1, 1, '2026-01-01T00:00:00.000Z', 'salon-4-5/1', 'Asia/Kuwait')," +
      " ($2, 1, '2026-01-01T00:00:00.000Z', 'salon-4-5/1', 'Asia/Kuwait')",
    [ids.tenantA, ids.tenantB],
  )

  await query('INSERT INTO public.commission_plans (id, tenant_id, name, plan) VALUES' +
    " ($1, $3, 'Salon plan A', $5), ($2, $4, 'Salon plan B', $5)",
    [ids.planA, ids.planB, ids.tenantA, ids.tenantB, PLAN_BODY],
  )

  for (const [tenantId, planId, userId] of [
    [ids.tenantA, ids.planA, ids.stylistA],
    [ids.tenantA, ids.planA, ids.stylistA2],
    [ids.tenantA, ids.planA, ids.formerA],
    [ids.tenantB, ids.planB, ids.stylistB],
  ] as const) {
    await query(
      'INSERT INTO public.commission_plan_versions (id, tenant_id, plan_id, user_id, version, effective_from, plan) VALUES' +
        ' ($1, $2, $3, $4, 1, $5, $6)',
      [randomUUID(), tenantId, planId, userId, '2020-01-01', PLAN_BODY],
    )
  }

  // The accounting settings of the two companies are isolated and OFF: a
  // foundation suite never posts a voucher by accident.
  await query(
    'INSERT INTO public.accounting_settings (id, tenant_id, auto_post_sales, auto_post_purchases) VALUES' +
      ' ($1, $2, false, false), ($3, $4, false, false)',
    [randomUUID(), ids.tenantA, randomUUID(), ids.tenantB],
  )

  async function session(userId: string, tenantId: string): Promise<Salon46Session> {
    const [user] = await query<{
      id: string
      email: string
      full_name: string
      role: string
      account_id: string | null
    }>('SELECT id, email, full_name, role, account_id FROM public.users WHERE id = $1 AND tenant_id = $2', [
      userId,
      tenantId,
    ])
    if (!user) throw new Error(`The fixture has no user ${userId} in company ${tenantId}`)

    const [tenant] = await query<{ name: string; slug: string; business_type: string }>(
      'SELECT name, slug, business_type FROM public.tenants WHERE id = $1',
      [tenantId],
    )
    if (!tenant) throw new Error(`The fixture has no company ${tenantId}`)

    return {
      user: {
        id: user.id,
        accountId: user.account_id,
        email: user.email,
        name: user.full_name,
        role: user.role,
        tenantId,
        tenantSlug: tenant.slug,
        tenantName: tenant.name,
        businessType: tenant.business_type,
        aiEnabled: false,
        isSuperAdmin: false,
        isOwner: user.role === 'owner',
        mode: 'company',
      },
    }
  }

  async function postEarn(input: {
    tenantId: string
    branchId: string
    performers: Array<{ userId: string; shareBps: number }>
    amount: string
    quantity?: string
    itemId?: string
    currency?: string
  }): Promise<{ saleId: string; lineId: string }> {
    const saleId = randomUUID()
    const lineId = randomUUID()
    const quantity = input.quantity ?? '1.000'
    const itemId = input.itemId ?? (input.tenantId === ids.tenantB ? ids.itemB : ids.itemA)
    invoiceCounter += 1

    await inTenantTransaction(input.tenantId, '*', async (tx, run) => {
      await run(
        'INSERT INTO public.sales (id, tenant_id, invoice_no, branch_id, subtotal, discount_amount,' +
          ' tax_amount, total, paid_amount, status, is_return, salon_posting_epoch,' +
          ' salon_posting_writer, salon_commission_owner)' +
          " VALUES ($1, $2, $3, $4, $5, '0.000', '0.000', $5, $5, 'completed', false, 1, 'pos', 'salon_v1')",
        [saleId, input.tenantId, `INV-${invoiceCounter}`, input.branchId, input.amount],
      )
      await run(
        'INSERT INTO public.sale_items (id, tenant_id, sale_id, item_id, item_name, quantity, unit_price, total)' +
          ' VALUES ($1, $2, $3, $4, $5, $6, $7, $7)',
        [lineId, input.tenantId, saleId, itemId, 'Blowout', quantity, input.amount],
      )
      for (const performer of input.performers) {
        await run(
          'INSERT INTO public.sale_item_performers (tenant_id, sale_item_id, user_id, share_bps)' +
            ' VALUES ($1, $2, $3, $4)',
          [input.tenantId, lineId, performer.userId, performer.shareBps],
        )
      }

      await postSalonCommission(tx, {
        tenantId: input.tenantId,
        saleId,
        currency: input.currency ?? 'KWD',
        invoiceDiscount: '0.000',
        loyaltyRedeemed: '0.000',
        operationInstant,
        lines: [
          {
            lineId,
            ordinal: 0,
            gross: input.amount,
            quantity,
            taxFacts: { kind: 'none' as const },
            clientTax: null,
          },
        ],
      })

      await run(
        'UPDATE public.sale_items SET salon_commission_expected_count = $1,' +
          ' salon_commission_expected_staff = $2::jsonb WHERE id = $3 AND tenant_id = $4',
        [
          input.performers.length,
          JSON.stringify(input.performers.map((performer) => ({
            userId: performer.userId,
            shareBps: performer.shareBps,
          }))),
          lineId,
          input.tenantId,
        ],
      )
    })

    return { saleId, lineId }
  }

  async function postReturn(input: {
    tenantId: string
    originalSaleId: string
    originalLineId: string
    branchId: string
    quantity: string
  }): Promise<{ returnSaleId: string; returnLineId: string }> {
    const returnSaleId = randomUUID()
    const returnLineId = randomUUID()
    invoiceCounter += 1

    await inTenantTransaction(input.tenantId, '*', async (tx, run) => {
      const [sale] = await tx
        .select()
        .from(schema.sales)
        .where(and(eq(schema.sales.tenantId, input.tenantId), eq(schema.sales.id, input.originalSaleId)))
        .for('update')
      if (!sale) throw new Error('The return names an original invoice that does not exist')

      const originals = await tx
        .select()
        .from(schema.saleItems)
        .where(and(eq(schema.saleItems.tenantId, input.tenantId), eq(schema.saleItems.saleId, input.originalSaleId)))
      const original = originals.find((line) => line.id === input.originalLineId)
      if (!original) throw new Error('The return names an original invoice line that does not exist')

      const prepared = await prepareSalonReturnReversals(
        tx,
        sale,
        originals,
        [
          {
            originalSaleItemId: input.originalLineId,
            itemId: original.itemId,
            quantity: `-${input.quantity}`,
          },
        ],
        'KWD',
        operationInstant,
      )

      await run(
        'INSERT INTO public.sales (id, tenant_id, invoice_no, branch_id, original_branch_id, subtotal,' +
          ' discount_amount, tax_amount, total, paid_amount, status, is_return, return_against,' +
          ' salon_posting_epoch, salon_posting_writer, salon_commission_owner)' +
          " VALUES ($1, $2, $3, $4, $5, '0.000', '0.000', '0.000', '0.000', '0.000', 'completed', true," +
          " $6, 1, 'pos', 'salon_v1')",
        [
          returnSaleId,
          input.tenantId,
          `RTN-${invoiceCounter}`,
          input.branchId,
          sale.branchId,
          input.originalSaleId,
        ],
      )
      await run(
        'INSERT INTO public.sale_items (id, tenant_id, sale_id, item_id, item_name, quantity, unit_price,' +
          ' total, original_sale_item_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)',
        [
          returnLineId,
          input.tenantId,
          returnSaleId,
          original.itemId,
          original.itemName,
          `-${input.quantity}`,
          original.unitPrice,
          `-${input.quantity}`,
          input.originalLineId,
        ],
      )

      await postSalonReversals(tx, prepared, {
        saleId: returnSaleId,
        branchId: input.branchId,
        lineIds: [returnLineId],
      })
    })

    return { returnSaleId, returnLineId }
  }

  async function seedLegacyPayout(input: {
    id?: string
    tenantId: string
    payoutNo: string
    userId: string
    totalAmount: string
    commissionsCount: number
    status: Salon46LegacyPayoutStatus
    periodStart?: string
    periodEnd?: string
    createdBy?: string | null
    approvedBy?: string | null
    approvedAt?: string | null
    paidBy?: string | null
    paidAt?: string | null
    paymentMethod?: string | null
    paymentReference?: string | null
    notes?: string | null
    createdAt?: string
  }): Promise<string> {
    const id = input.id ?? randomUUID()
    await query(
      'INSERT INTO public.commission_payouts (id, tenant_id, payout_no, user_id, period_start, period_end,' +
        ' total_amount, commissions_count, status, payment_method, payment_reference, paid_at, paid_by,' +
        ' approved_by, approved_at, notes, created_by, created_at)' +
        ' VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)',
      [
        id,
        input.tenantId,
        input.payoutNo,
        input.userId,
        input.periodStart ?? '2026-10-01',
        input.periodEnd ?? '2026-10-31',
        input.totalAmount,
        input.commissionsCount,
        input.status,
        input.paymentMethod ?? null,
        input.paymentReference ?? null,
        input.paidAt ?? null,
        input.paidBy ?? null,
        input.approvedBy ?? null,
        input.approvedAt ?? null,
        input.notes ?? null,
        input.createdBy ?? null,
        input.createdAt ?? '2026-11-01T08:00:00.000Z',
      ],
    )
    return id
  }

  async function setMembershipActive(
    accountId: string,
    tenantId: string,
    active: boolean,
  ): Promise<void> {
    await query(
      'UPDATE public.account_tenants SET is_active = $1 WHERE account_id = $2 AND tenant_id = $3',
      [active, accountId, tenantId],
    )
  }

  async function setAutoPostSales(tenantId: string, enabled: boolean): Promise<void> {
    const [existing] = await query<{ id: string }>(
      'SELECT id FROM public.accounting_settings WHERE tenant_id = $1',
      [tenantId],
    )
    if (existing) {
      await query('UPDATE public.accounting_settings SET auto_post_sales = $1 WHERE tenant_id = $2', [
        enabled,
        tenantId,
      ])
      return
    }
    await query(
      'INSERT INTO public.accounting_settings (id, tenant_id, auto_post_sales, auto_post_purchases)' +
        ' VALUES ($1, $2, $3, $3)',
      [randomUUID(), tenantId, enabled],
    )
  }

  async function applySalonStatementMigration(): Promise<void> {
    const tag = salonStatementMigrationTag()
    const statements = statementsOf(tag)
    await pglite.transaction(async (tx) => {
      for (const statement of statements) {
        await tx.exec(statement)
      }
    })
  }

  async function close(): Promise<void> {
    __setOperationClockSourceForTests(null)
    await pglite.close()
  }

  return {
    pglite,
    ids,
    query,
    exec,
    inTenantTransaction,
    session,
    setOperationInstant(instant: string) {
      operationInstant = instant
    },
    postEarn,
    postReturn,
    seedLegacyPayout,
    setMembershipActive,
    setAutoPostSales,
    applySalonStatementMigration,
    close,
  }
}
