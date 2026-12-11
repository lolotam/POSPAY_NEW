/** @jest-environment node */

/**
 * D6 PR 3c-ii: the deletion of a company that took money online.
 *
 * The rows of the gateway of a company belong to the company: they are
 * deleted with it, before the payments and the sales they name. A company
 * that took money and could not apply it to a sale is not deleted at all:
 * the money of the customer would disappear with the company, and nobody
 * would ever see it again.
 */

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import * as schema from '@/lib/db/schema'

const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

type PgQueryConfig = { text: string; values?: unknown[]; rowMode?: 'array' }

const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const TENANT_ID = '22222222-2222-4222-8222-222222222222'
const PLAN_ID = '33333333-3333-4333-8333-333333333331'
const SUBSCRIPTION_ID = '44444444-4444-4444-8444-444444444444'
const USER_ID = '55555555-5555-4555-8555-555555555555'
const BRANCH_ID = 'b0000000-0000-4000-8000-00000000000a'
const SALE_ID = '66666666-6666-4666-8666-666666666666'
const PAYMENT_ID = '77777777-7777-4777-8777-777777777777'
const LINK_ID = '88888888-8888-4888-8888-888888888888'

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>

function getTestDb() {
  if (!testDb) throw new Error('PGlite testDb is not initialized yet')
  return testDb
}

jest.mock('@/lib/db', () => {
  const dbProxy = new Proxy(
    {},
    {
      get(_target, prop) {
        const instance = getTestDb() as unknown as Record<string | symbol, unknown>
        const value = instance[prop]
        return typeof value === 'function' ? value.bind(instance) : value
      },
    },
  )

  return {
    db: dbProxy,
    withTenant: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      cb(getTestDb()),
    ),
    withTenantTransaction: jest.fn(
      async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
        getTestDb().transaction((tx) => cb(tx) as never),
    ),
    withoutTenant: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(getTestDb())),
  }
})

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
  logWarning: jest.fn(),
  logInfo: jest.fn(),
}))

import { cascadeDeleteTenant } from '@/lib/billing/delete-tenant'
import { UnsettledOnlinePaymentsError } from '@/lib/payments/gateways/tenant-online-payments'
import { applySalon45Draft } from '@/lib/db/test-support/replay-migrations'

beforeAll(async () => {
  pglite = new PGlite()

  const fakeClient = {
    async query(queryOrText: string | PgQueryConfig, values?: unknown[]) {
      const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
      const params =
        values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
      const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined
      const res = await pglite.query(
        text,
        params,
        rowMode === 'array' ? { rowMode: 'array' } : undefined,
      )
      return {
        rows: res.rows,
        rowCount: res.affectedRows ?? res.rows.length,
        fields: res.fields,
        command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
      }
    },
    release() {},
  }

  const drizzleDir = path.join(process.cwd(), 'drizzle')
  const journal = JSON.parse(
    fs.readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf8'),
  ) as { entries: Array<{ tag: string }> }

  for (const entry of journal.entries) {
    const rawSql = fs.readFileSync(path.join(drizzleDir, entry.tag + '.sql'), 'utf8')
    for (const piece of rawSql
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter((s) => s.length > 0)) {
      await pglite.exec(piece)
    }
  }
  // Station 4.5: the unnumbered draft of the station
  // (docs/pospay/specs/salon-4-5-migration.draft.sql) is applied on top of the
  // journal, because schema.ts declares its columns and its tables.
  await applySalon45Draft(pglite)


  testDb = drizzle(fakeClient as never, { schema })

  await testDb.insert(schema.accounts).values({
    id: ACCOUNT_ID,
    email: 'owner@example.com',
    passwordHash: 'hash',
    fullName: 'Owner',
    phone: '+96550000003',
    walletBalance: '0.000',
  })
  await testDb.delete(schema.subscriptionPlans)
  await testDb.insert(schema.subscriptionPlans).values({
    id: PLAN_ID,
    code: 'standard',
    priceYearly: '50.000',
  })
  await testDb.insert(schema.tenants).values({
    id: TENANT_ID,
    name: 'Gone Co',
    slug: 'gone-co',
    email: 'gone@example.com',
    primaryOwnerId: ACCOUNT_ID,
    currency: 'KWD',
  })
  await testDb.insert(schema.subscriptions).values({
    id: SUBSCRIPTION_ID,
    tenantId: TENANT_ID,
    billingAccountId: ACCOUNT_ID,
    planId: PLAN_ID,
    status: 'active',
  })
  await testDb.insert(schema.users).values({
    id: USER_ID,
    tenantId: TENANT_ID,
    email: 'gone-owner@example.com',
    passwordHash: 'hash',
    fullName: 'Gone Owner',
    role: 'owner',
  })
  await testDb.insert(schema.activities).values({
    id: BRANCH_ID,
    tenantId: TENANT_ID,
    name: 'retail',
    businessType: 'retail',
    isDefault: true,
    isActive: true,
  })
  await testDb.insert(schema.branches).values({
    id: BRANCH_ID,
    tenantId: TENANT_ID,
    activityId: BRANCH_ID,
    name: 'Main',
    code: 'MAIN',
    isDefault: true,
    isActive: true,
  })
  await testDb.insert(schema.sales).values({
    id: SALE_ID,
    tenantId: TENANT_ID,
    branchId: BRANCH_ID,
    invoiceNo: 'INV-GONE-1',
    subtotal: '100.000',
    total: '100.000',
    paidAmount: '100.000',
    status: 'completed',
  })
  await testDb.insert(schema.payments).values({
    id: PAYMENT_ID,
    tenantId: TENANT_ID,
    saleId: SALE_ID,
    branchId: BRANCH_ID,
    amount: '100.000',
    method: 'online',
    reference: 'myfatoorah:9001',
    receivedBy: USER_ID,
  })
}, 240_000)

afterAll(async () => {
  if (pglite) await pglite.close()
})

beforeEach(async () => {
  await testDb.delete(schema.gatewayTransactions)
})

/** The row of the link of a payment of the company. */
async function insertLink(
  status: string,
  options: { reviewRequired?: boolean; reviewReason?: string } = {},
) {
  await testDb.insert(schema.gatewayTransactions).values({
    id: LINK_ID,
    provider: 'myfatoorah',
    ownerScope: 'tenant',
    tenantId: TENANT_ID,
    connectionId: 'tenant:99999999-9999-4999-8999-999999999999:sandbox',
    saleId: SALE_ID,
    createdBy: USER_ID,
    orderRef: 'S-22222222-aaaaaaaaaaaa',
    providerRef: '9001',
    paymentId: PAYMENT_ID,
    amount: '100.000',
    currency: 'KWD',
    status: status as never,
    reviewRequired: options.reviewRequired ?? false,
    reviewReason: options.reviewReason ?? null,
  })
}

/**
 * The triggers that count the rows of a company.
 *
 * They are off while the company is deleted: they would write a row of usage
 * for a company that is gone, and the key of that row would break the
 * deletion.
 *
 * Every other trigger stays on, and so do the keys of the rows: the step
 * that deletes the rows of the gateway before the sales they name is really
 * tested.
 */
async function setUsageTriggers(enabled: boolean) {
  await pglite.exec(`
    DO $$
    DECLARE trig record;
    BEGIN
      FOR trig IN
        SELECT c.relname AS table_name, t.tgname AS trigger_name
        FROM pg_trigger t
        JOIN pg_class c ON c.oid = t.tgrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND t.tgname LIKE 'track%'
      LOOP
        EXECUTE format(
          'ALTER TABLE public.%I ' || (CASE WHEN ${enabled} THEN 'ENABLE' ELSE 'DISABLE' END) || ' TRIGGER %I',
          trig.table_name,
          trig.trigger_name
        );
      END LOOP;
    END $$;
  `)
}

/**
 * The deletion of the company.
 *
 * The triggers of the database are on: the keys of the rows are checked, so
 * the step that deletes the rows of the gateway before the sales they name
 * is really tested.
 */
async function deleteCompany(tenantId: string = TENANT_ID) {
  await setUsageTriggers(false)
  try {
    await cascadeDeleteTenant(tenantId)
  } finally {
    await setUsageTriggers(true)
  }
}

describe('the deletion of a company that took money online (PGlite)', () => {
  it('refuses to delete a company whose online payment waits for a person', async () => {
    await insertLink('needs_review')

    await expect(deleteCompany()).rejects.toBeInstanceOf(UnsettledOnlinePaymentsError)

    // The company and its money are still there: the customer paid.
    const [tenant] = await testDb.select().from(schema.tenants).where(eq(schema.tenants.id, TENANT_ID))
    expect(tenant).toBeDefined()
    const links = await testDb.select().from(schema.gatewayTransactions)
    expect(links).toHaveLength(1)
    expect(links[0].status).toBe('needs_review')
  })

  it.each(['duplicate', 'refunded', 'charged_back'])(
    'refuses to delete a company with an online payment in %s',
    async (status) => {
      await insertLink(status)

      await expect(deleteCompany()).rejects.toBeInstanceOf(UnsettledOnlinePaymentsError)

      const [tenant] = await testDb
        .select()
        .from(schema.tenants)
        .where(eq(schema.tenants.id, TENANT_ID))
      expect(tenant).toBeDefined()
    },
  )

  it('refuses to delete a company whose payment was refunded', async () => {
    // The payment of the sale is a success, and the provider reported a
    // refund afterwards: the money of the customer came back, and nobody
    // looked at it yet. The status of the row says nothing about that, and
    // the flag of the review does.
    await insertLink('success', { reviewRequired: true, reviewReason: 'refund' })

    await expect(deleteCompany()).rejects.toBeInstanceOf(UnsettledOnlinePaymentsError)

    // The company and its money are still there: the customer is waiting.
    const [tenant] = await testDb
      .select()
      .from(schema.tenants)
      .where(eq(schema.tenants.id, TENANT_ID))
    expect(tenant).toBeDefined()
    const links = await testDb.select().from(schema.gatewayTransactions)
    expect(links).toHaveLength(1)
    expect(links[0].reviewReason).toBe('refund')
  })

  it('deletes the rows of the gateway with the company when the money is settled', async () => {
    await insertLink('success')

    await deleteCompany()

    const [tenant] = await testDb.select().from(schema.tenants).where(eq(schema.tenants.id, TENANT_ID))
    expect(tenant).toBeUndefined()

    const links = await testDb.select().from(schema.gatewayTransactions)
    expect(links).toHaveLength(0)
    const payments = await testDb.select().from(schema.payments)
    expect(payments).toHaveLength(0)
    const sales = await testDb.select().from(schema.sales)
    expect(sales).toHaveLength(0)
  })

  it('removes 4.4 commission plans, versions, and overrides for the deleted tenant without touching other tenants', async () => {
    // The tables of the station are created by migration 0153, which the
    // journaled migrations of the replay above apply like any other
    // migration.
    const targetTenantId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    const survivorTenantId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
    const targetUserId = 'aaaa1111-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    const survivorUserId = 'bbbb1111-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
    const targetServiceId = 'aaaa2222-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    const survivorServiceId = 'bbbb2222-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
    const targetPlanId = 'aaaa3333-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    const survivorPlanId = 'bbbb3333-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

    const samplePlan = {
      base: { enabled: true, calc: { kind: 'PCT' as const, bps: 1500 } },
      tiers: { enabled: false },
      package_sale: { enabled: false },
    }

    await testDb.insert(schema.tenants).values([
      {
        id: targetTenantId,
        name: 'Commission Gone Co',
        slug: 'commission-gone-co',
        email: 'comm-gone@example.com',
        businessType: 'salon',
        currency: 'KWD',
      },
      {
        id: survivorTenantId,
        name: 'Commission Survivor Co',
        slug: 'commission-survivor-co',
        email: 'comm-surv@example.com',
        businessType: 'salon',
        currency: 'KWD',
      },
    ])

    await testDb.insert(schema.users).values([
      {
        id: targetUserId,
        tenantId: targetTenantId,
        email: 'target-staff@example.com',
        passwordHash: 'hash',
        fullName: 'Target Staff',
        role: 'owner',
      },
      {
        id: survivorUserId,
        tenantId: survivorTenantId,
        email: 'survivor-staff@example.com',
        passwordHash: 'hash',
        fullName: 'Survivor Staff',
        role: 'owner',
      },
    ])

    await testDb.insert(schema.items).values([
      {
        id: targetServiceId,
        tenantId: targetTenantId,
        name: 'Target Service',
        sellingPrice: '15.000',
        costPrice: '0',
        kind: 'service',
        durationMinutes: 30,
        trackStock: false,
        trackBatches: false,
        trackSerialNumbers: false,
      },
      {
        id: survivorServiceId,
        tenantId: survivorTenantId,
        name: 'Survivor Service',
        sellingPrice: '20.000',
        costPrice: '0',
        kind: 'service',
        durationMinutes: 45,
        trackStock: false,
        trackBatches: false,
        trackSerialNumbers: false,
      },
    ])

    await testDb.insert(schema.commissionPlans).values([
      {
        id: targetPlanId,
        tenantId: targetTenantId,
        name: 'Target Plan',
        plan: samplePlan,
        createdBy: targetUserId,
      },
      {
        id: survivorPlanId,
        tenantId: survivorTenantId,
        name: 'Survivor Plan',
        plan: samplePlan,
        createdBy: survivorUserId,
      },
    ])

    await testDb.insert(schema.commissionPlanVersions).values([
      {
        tenantId: targetTenantId,
        planId: targetPlanId,
        userId: targetUserId,
        version: 1,
        effectiveFrom: '2026-12-01',
        wholePeriod: false,
        plan: samplePlan,
        createdBy: targetUserId,
      },
      {
        tenantId: survivorTenantId,
        planId: survivorPlanId,
        userId: survivorUserId,
        version: 1,
        effectiveFrom: '2026-12-01',
        wholePeriod: false,
        plan: samplePlan,
        createdBy: survivorUserId,
      },
    ])

    await testDb.insert(schema.commissionServiceOverrides).values([
      {
        tenantId: targetTenantId,
        userId: targetUserId,
        serviceId: targetServiceId,
        ruleKind: 'PCT',
        rulePctBps: 2000,
        effectiveFrom: '2026-12-01',
        createdBy: targetUserId,
      },
      {
        tenantId: survivorTenantId,
        userId: survivorUserId,
        serviceId: survivorServiceId,
        ruleKind: 'ZERO',
        effectiveFrom: '2026-12-01',
        createdBy: survivorUserId,
      },
    ])

    await deleteCompany(targetTenantId)

    expect(
      await testDb.select().from(schema.tenants).where(eq(schema.tenants.id, targetTenantId)),
    ).toHaveLength(0)
    expect(
      await testDb
        .select()
        .from(schema.commissionServiceOverrides)
        .where(eq(schema.commissionServiceOverrides.tenantId, targetTenantId)),
    ).toHaveLength(0)
    expect(
      await testDb
        .select()
        .from(schema.commissionPlanVersions)
        .where(eq(schema.commissionPlanVersions.tenantId, targetTenantId)),
    ).toHaveLength(0)
    expect(
      await testDb
        .select()
        .from(schema.commissionPlans)
        .where(eq(schema.commissionPlans.tenantId, targetTenantId)),
    ).toHaveLength(0)

    expect(
      await testDb
        .select()
        .from(schema.commissionServiceOverrides)
        .where(eq(schema.commissionServiceOverrides.tenantId, survivorTenantId)),
    ).toHaveLength(1)
    expect(
      await testDb
        .select()
        .from(schema.commissionPlanVersions)
        .where(eq(schema.commissionPlanVersions.tenantId, survivorTenantId)),
    ).toHaveLength(1)
    expect(
      await testDb
        .select()
        .from(schema.commissionPlans)
        .where(eq(schema.commissionPlans.tenantId, survivorTenantId)),
    ).toHaveLength(1)
  })
})
