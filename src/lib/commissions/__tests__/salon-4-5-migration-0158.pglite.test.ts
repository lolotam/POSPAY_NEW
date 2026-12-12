/** @jest-environment node */

/**
 * Station 4.5: the numbered migration 0158 inside the transaction drizzle-kit
 * migrate opens for the pending files.
 *
 * `PgDialect.migrate` runs every pending migration inside ONE transaction, and
 * the file of the station carries no BEGIN/COMMIT of its own. The suite applies
 * the whole journal that way, seeds the companies that existed before 0158
 * inside that same transaction, then checks the cutover (one activation record
 * per company, epoch 1, the pool zone fixed from the persisted timezone, the
 * classifier trigger armed) and that a salon sale posts afterwards.
 *
 * The last test applies the file of 0158 a second time, the way a rerun of a
 * migration does: it must neither fail nor provision a second record.
 */

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

// PGlite's CJS bundle uses dynamic import(), which Jest's VM rejects without
// --experimental-vm-modules, so it is loaded through Node's own loader.
const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

const MIGRATION_TAG = '0158_salon_automatic_commission'

let pglite: PGliteType

type QueryConfig = string | { text: string; values?: unknown[]; rowMode?: 'array' }

let testPool: {
  connect: () => Promise<{
    query: (queryOrText: QueryConfig, values?: unknown[]) => Promise<unknown>
    release: () => void
  }>
  query: (queryOrText: QueryConfig, values?: unknown[]) => Promise<unknown>
}

function getTestPool() {
  if (!testPool) throw new Error('PGlite testPool is not initialized yet')
  return testPool
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => getTestPool(),
  getTenantPool: () => getTestPool(),
  closeSharedPool: jest.fn(),
}))

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
  adjustFileStorage: jest.fn(async () => {}),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(),
  checkRefundAnomalies: jest.fn(),
  checkDuplicateTransaction: jest.fn(),
}))

jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))

jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))

import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { POST as createSale } from '@/app/api/sales/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111115801'
const RETAIL_TENANT_ID = '11111111-1111-4111-8111-111111115802'
const ACT_SALON = 'aaaa1111-1111-4111-8111-111111115801'
const BRANCH_SALON = 'bbbb1111-1111-4111-8111-111111115801'
const WH_SALON = 'cccc1111-1111-4111-8111-111111115801'
const USER_OWNER = 'dddd1111-1111-4111-8111-111111115801'
const USER_STYLIST = 'dddd2222-2222-4222-8222-111111115802'
const CUSTOMER_ID = 'eeee1111-1111-4111-8111-111111115801'
const SERVICE_ITEM_ID = 'ffff1111-1111-4111-8111-111111115801'
const PLAN_ID = '9999aaaa-1111-4111-8111-111111115801'
const VERSION_ID = '9999bbbb-1111-4111-8111-111111115802'

// Owner decision A of 2026-12-11: a sale that takes cash needs the open shift
// of the cashier.
const POS_PROFILE_SALON = 'aaaa3333-3333-4333-8333-111111115801'
const SHIFT_SALON = 'aaaa4444-4444-4444-8444-111111115801'

const PLAN_BODY = JSON.stringify({
  base: { enabled: true, calc: { kind: 'PCT', bps: 1000 } },
  tiers: { enabled: false },
  package_sale: { enabled: false },
  commissionableLines: 'services',
})

/** What a company of the product already had before the fence of 0158. */
const PRE_0158_FIXTURE = [
  "INSERT INTO public.tenants (id, name, slug, email, business_type, currency, tax_rate, tax_inclusive, timezone) VALUES" +
    " ('" + TENANT_ID + "', 'Salon 0158', 'salon-0158', 'owner@salon0158.test', 'salon', 'KWD', '0', false, 'Asia/Kuwait')," +
    " ('" + RETAIL_TENANT_ID + "', 'Retail 0158', 'retail-0158', 'owner@retail0158.test', 'retail', 'KWD', '0', false, 'Asia/Dubai')",
  "INSERT INTO public.activities (id, tenant_id, name, business_type, is_default, is_active) VALUES" +
    " ('" + ACT_SALON + "', '" + TENANT_ID + "', 'Salon', 'salon', true, true)",
  "INSERT INTO public.branches (id, tenant_id, activity_id, name, code, is_default, is_active, timezone) VALUES" +
    " ('" + BRANCH_SALON + "', '" + TENANT_ID + "', '" + ACT_SALON + "', 'Salon branch', 'BR-S', true, true, 'Asia/Kuwait')",
  "INSERT INTO public.warehouses (id, tenant_id, branch_id, name, code, is_default, is_active) VALUES" +
    " ('" + WH_SALON + "', '" + TENANT_ID + "', '" + BRANCH_SALON + "', 'WH salon', 'WH-S', true, true)",
  "INSERT INTO public.users (id, tenant_id, email, password_hash, full_name, role, access_mode, is_active) VALUES" +
    " ('" + USER_OWNER + "', '" + TENANT_ID + "', 'owner@salon0158.test', 'h', 'Owner', 'owner', 'company', true)," +
    " ('" + USER_STYLIST + "', '" + TENANT_ID + "', 'stylist@salon0158.test', 'h', 'Stylist', 'cashier', 'company', true)",
  "INSERT INTO public.customers (id, tenant_id, name) VALUES ('" + CUSTOMER_ID + "', '" + TENANT_ID + "', 'Noura')",
  "INSERT INTO public.items (id, tenant_id, name, selling_price, cost_price, kind, duration_minutes, track_stock, track_batches, track_serial_numbers) VALUES" +
    " ('" + SERVICE_ITEM_ID + "', '" + TENANT_ID + "', 'Blowout', '10.000', '0', 'service', 30, false, false, false)",
  "INSERT INTO public.commission_plans (id, tenant_id, name, plan) VALUES" +
    " ('" + PLAN_ID + "', '" + TENANT_ID + "', 'Salon plan', '" + PLAN_BODY + "')",
  "INSERT INTO public.commission_plan_versions (id, tenant_id, plan_id, user_id, version, effective_from, plan) VALUES" +
    " ('" + VERSION_ID + "', '" + TENANT_ID + "', '" + PLAN_ID + "', '" + USER_STYLIST + "', 1, '2020-01-01', '" + PLAN_BODY + "')",
]

function journalTags(): string[] {
  const journal = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'drizzle', 'meta', '_journal.json'), 'utf8'),
  ) as { entries: Array<{ tag: string }> }
  return journal.entries.map((entry) => entry.tag)
}

/** The statements of one migration, in the order of its breakpoints, as drizzle reads them. */
function statementsOf(tag: string): string[] {
  return fs
    .readFileSync(path.join(process.cwd(), 'drizzle', `${tag}.sql`), 'utf8')
    .split('--> statement-breakpoint')
    .map((statement) => statement.trim())
    .filter(Boolean)
}

function actAsOwner() {
  mockAuthWithCompany.mockImplementation(async () => ({
    user: {
      id: USER_OWNER,
      accountId: null,
      email: 'owner@salon0158.test',
      name: 'Owner',
      role: 'owner',
      tenantId: TENANT_ID,
      tenantSlug: 'salon-0158',
      tenantName: 'Salon 0158',
      businessType: 'salon',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }))
  mockResolveUserIdRequired.mockResolvedValue(USER_OWNER)
}

function makeRequest(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function salePayload() {
  return {
    customerId: CUSTOMER_ID,
    warehouseId: WH_SALON,
    cartItems: [
      {
        itemId: SERVICE_ITEM_ID,
        name: 'Blowout',
        quantity: 1,
        unitPrice: 10,
        discount: 0,
        performers: [{ userId: USER_STYLIST, shareBps: 10000 }],
      },
    ],
    paymentMethod: 'cash',
    subtotal: 10,
    discount: 0,
    tax: 0,
    total: 10,
    amountPaid: 10,
  }
}

/**
 * The open shift of the cashier (owner decision A of 2026-12-11): the register
 * of the branch, the assignment of the cashier on it and the shift the cashier
 * works in. A sale that takes cash is taken in that shift.
 *
 * The rows are seeded after the migration chain, so the cutover of 0158 sees
 * the committed companies exactly as it sees them in production.
 */
async function openShiftForCashier() {
  await withoutTenant(async (tx) => {
    await tx.insert(schema.posProfiles).values({
      id: POS_PROFILE_SALON,
      tenantId: TENANT_ID,
      branchId: BRANCH_SALON,
      name: 'Salon POS',
      warehouseId: WH_SALON,
      allowRateChange: true,
      allowDiscountChange: true,
      maxDiscountPercent: '100',
    })
    await tx.insert(schema.posProfileUsers).values({
      tenantId: TENANT_ID,
      posProfileId: POS_PROFILE_SALON,
      userId: USER_OWNER,
    })
    await tx.insert(schema.posOpeningEntries).values({
      id: SHIFT_SALON,
      tenantId: TENANT_ID,
      branchId: BRANCH_SALON,
      entryNumber: 'OPEN-SALON-1',
      posProfileId: POS_PROFILE_SALON,
      userId: USER_OWNER,
      warehouseId: WH_SALON,
      status: 'open',
      openingTime: new Date('2026-01-01T00:00:00.000Z'),
    })
    // The cash the drawer of the shift holds when it opens: a cash refund is
    // refused when it is more than the cash of that drawer.
    await tx.insert(schema.posOpeningBalances).values({
      tenantId: TENANT_ID,
      openingEntryId: SHIFT_SALON,
      paymentMethod: 'cash',
      openingAmount: '100.000',
    })
  })
}

describe('station 4.5: migration 0158 inside the single transaction of drizzle migrate (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    pglite = new PGlite()

    // The whole chain in ONE transaction, the way PgDialect.migrate runs the
    // pending files. The companies of the product are seeded inside it, before
    // the statements of 0158.
    await pglite.transaction(async (tx) => {
      for (const tag of journalTags()) {
        if (tag === MIGRATION_TAG) {
          for (const statement of PRE_0158_FIXTURE) {
            await tx.exec(statement)
          }
        }
        for (const statement of statementsOf(tag)) {
          await tx.exec(statement)
        }
      }
    })

    const basePool = pgliteAsPool(pglite)
    testPool = {
      connect: () => basePool.connect(),
      async query(queryOrText: QueryConfig, values?: unknown[]) {
        const client = await basePool.connect()
        try {
          return await client.query(queryOrText, values)
        } finally {
          client.release()
        }
      },
    }

    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()
    actAsOwner()

    await openShiftForCashier()
  }, 600_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    if (pglite) await pglite.close()
  })

  it('provisions exactly one epoch-1 activation record per committed company, with the pool zone of its timezone', async () => {
    const records = await withoutTenant((tx) => tx.select().from(schema.salonCommissionActivations))
    expect(
      records
        .map((record) => ({
          tenantId: record.tenantId,
          epoch: record.epoch,
          poolZone: record.poolZone,
          writerVersion: record.writerVersion,
        }))
        .sort((a, b) => a.tenantId.localeCompare(b.tenantId)),
    ).toEqual([
      { tenantId: TENANT_ID, epoch: 1, poolZone: 'Asia/Kuwait', writerVersion: 'salon-4-5/1' },
      { tenantId: RETAIL_TENANT_ID, epoch: 1, poolZone: 'Asia/Dubai', writerVersion: 'salon-4-5/1' },
    ])
  })

  it('arms the live classifier of the invoice and validates the constraints it added', async () => {
    const triggers = await withoutTenant((tx) =>
      tx.execute(`
        SELECT tgname FROM pg_trigger
        WHERE tgname = 'salon_invoice_writer_check_trigger'
          AND tgrelid = 'public.sales'::regclass
      `),
    )
    expect(triggers.rows).toEqual([{ tgname: 'salon_invoice_writer_check_trigger' }])

    const constraints = await withoutTenant((tx) =>
      tx.execute(`
        SELECT conname, convalidated FROM pg_constraint
        WHERE conname IN ('sc_plan_lines_ck', 'sc_version_lines_ck', 'sc_sale_epoch_ck', 'sc_line_expectation_ck')
        ORDER BY conname
      `),
    )
    expect(constraints.rows).toEqual([
      { conname: 'sc_line_expectation_ck', convalidated: true },
      { conname: 'sc_plan_lines_ck', convalidated: true },
      { conname: 'sc_sale_epoch_ck', convalidated: true },
      { conname: 'sc_version_lines_ck', convalidated: true },
    ])
  })

  it('posts a salon sale for a company that existed before the migration', async () => {
    const res = await createSale(makeRequest(salePayload()))
    expect(res.status).toBe(200)
    const created = (await res.json()) as { id: string }

    const state = await withoutTenant(async (tx) => ({
      sale: (await tx.select().from(schema.sales).where(eq(schema.sales.id, created.id)))[0],
      entries: await tx.select().from(schema.salonCommissionEntries).where(eq(schema.salonCommissionEntries.sourceSaleId, created.id)),
    }))

    expect(state.sale.salonPostingEpoch).toBe(1)
    expect(state.sale.salonPostingWriter).toBe('pos')
    expect(state.sale.salonCommissionOwner).toBe('salon_v1')
    expect(state.entries).toHaveLength(1)
    expect(state.entries[0].kind).toBe('earn')
    expect(state.entries[0].commissionAmount).toBe('1.000')
  })

  it('is rerun-safe: applying 0158 again fails nothing, provisions no second record and keeps the classifier armed', async () => {
    await pglite.transaction(async (tx) => {
      for (const statement of statementsOf(MIGRATION_TAG)) {
        await tx.exec(statement)
      }
    })

    const records = await withoutTenant((tx) => tx.select().from(schema.salonCommissionActivations))
    expect(
      records
        .map((record) => ({ tenantId: record.tenantId, epoch: record.epoch, poolZone: record.poolZone }))
        .sort((a, b) => a.tenantId.localeCompare(b.tenantId)),
    ).toEqual([
      { tenantId: TENANT_ID, epoch: 1, poolZone: 'Asia/Kuwait' },
      { tenantId: RETAIL_TENANT_ID, epoch: 1, poolZone: 'Asia/Dubai' },
    ])

    const triggers = await withoutTenant((tx) =>
      tx.execute(`
        SELECT count(*)::int AS armed FROM pg_trigger
        WHERE tgname = 'salon_invoice_writer_check_trigger'
          AND tgrelid = 'public.sales'::regclass
      `),
    )
    expect(triggers.rows).toEqual([{ armed: 1 }])
  })
})