/** @jest-environment node */

/**
 * Slice 2E: purchase balance due & overpayment enforcement across the
 * accounting routes (payment entry submit/cancel, outstanding invoices,
 * payment reconciliation GET/reconcile/unreconcile), verified under real
 * PostgreSQL RLS (app_user) with two isolated KWD tenants.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { randomUUID } from 'node:crypto'
import { and, eq, inArray } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType

function buildTestPool() {
  const pool = pgliteAsPool(pglite)
  const connect = async () => pool.connect()
  return {
    ...pool,
    connect,
    query: async (
      q: string | { text: string; values?: unknown[]; rowMode?: 'array' },
      v?: unknown[],
    ) => (await connect()).query(q, v),
  }
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => buildTestPool(),
  getTenantPool: () => buildTestPool(),
  closeSharedPool: jest.fn(),
}))

type MockCompanySession = {
  user: {
    id: string
    accountId: null
    email: string
    name: string
    role: 'owner' | 'accounts_manager'
    tenantId: string
    tenantSlug: string
    tenantName: string
    businessType: 'retail'
    aiEnabled: false
    isSuperAdmin: false
    isOwner: boolean
    mode: 'company'
  }
}

let mockCompanySession: MockCompanySession | null = null

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(async () => mockCompanySession),
  resolveUserId: jest.fn(async () => null),
  resolveUserIdRequired: jest.fn(async () => {
    const id = mockCompanySession?.user.id
    if (!id) throw new Error('No user in test session')
    return id
  }),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  broadcastAccountChange: jest.fn(),
  logAndBroadcast: jest.fn(),
  notifyUserScopeChanged: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
  logWarning: jest.fn(),
  logInfo: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
  invalidateStorageCache: jest.fn(),
}))

jest.mock('@/lib/notifications/auto-trigger', () => ({
  triggerNotification: jest.fn(async () => undefined),
}))

import { closeAllPools, db } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import { getPurchaseBySupplier } from '@/lib/reports/inventory'
import { POST as submitPaymentEntry } from '@/app/api/accounting/payment-entries/[id]/submit/route'
import { POST as cancelPaymentEntry } from '@/app/api/accounting/payment-entries/[id]/cancel/route'
import { GET as listOutstandingInvoices } from '@/app/api/accounting/payment-entries/outstanding-invoices/route'
import { GET as listReconciliation } from '@/app/api/accounting/payment-reconciliation/route'
import { POST as submitW02PurchaseJournal } from '@/app/api/accounting/journal-entries/[id]/submit/route'
import { POST as cancelW02PurchaseJournal } from '@/app/api/accounting/journal-entries/[id]/cancel/route'
import { POST as reconcilePayments } from '@/app/api/accounting/payment-reconciliation/reconcile/route'
import { POST as unreconcilePayments } from '@/app/api/accounting/payment-reconciliation/unreconcile/route'
import { GET as listPurchases } from '@/app/api/purchases/route'

const CURRENCY = 'KWD'
const POSTING_DATE = '2026-12-15'
const BASE_URL = 'http://localhost/api/accounting'

interface SeededTenant {
  label: 'a' | 'b' | 'c'
  currency: string
  tenantId: string
  slug: string
  name: string
  email: string
  userId: string
  activityId: string
  branchId: string
  warehouseId: string
  supplierId: string
  fiscalYearId: string
  cashAccountId: string
  bankAccountId: string
  payableAccountId: string
  receivableAccountId: string
}

let tenantA: SeededTenant
let tenantB: SeededTenant
let tenantC: SeededTenant

function sessionFor(tenant: SeededTenant): MockCompanySession {
  return {
    user: {
      id: tenant.userId,
      accountId: null,
      email: tenant.email,
      name: `Owner ${tenant.label.toUpperCase()}`,
      role: 'owner',
      tenantId: tenant.tenantId,
      tenantSlug: tenant.slug,
      tenantName: tenant.name,
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company',
    },
  }
}

function idParams(id: string) {
  return { params: Promise.resolve({ id }) }
}

function postRequest(url: string, body?: unknown): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

async function readJson(res: Response | undefined): Promise<{ status: number; body: Record<string, unknown> | Array<Record<string, unknown>> | null }> {
  if (!res) throw new Error('Route handler returned undefined')
  const text = await res.text()
  return {
    status: res.status,
    body: text ? (JSON.parse(text) as Record<string, unknown> | Array<Record<string, unknown>>) : null,
  }
}

async function seedTenant(label: 'a' | 'b' | 'c', currency: string = CURRENCY): Promise<SeededTenant> {
  const tenantId = randomUUID()
  const slug = `slice2e-${label}`
  const name = `Slice 2E ${label.toUpperCase()}`
  const email = `owner-${label}@slice2e.test`
  const userId = randomUUID()
  const activityId = randomUUID()
  const branchId = randomUUID()
  const warehouseId = randomUUID()
  const supplierId = randomUUID()
  const fiscalYearId = randomUUID()
  const cashAccountId = randomUUID()
  const bankAccountId = randomUUID()
  const payableAccountId = randomUUID()
  const receivableAccountId = randomUUID()

  await db.insert(schema.tenants).values({
    id: tenantId,
    name,
    slug,
    email,
    businessType: 'retail',
    currency,
    timezone: 'UTC',
  })
  await db.insert(schema.activities).values({
    id: activityId,
    tenantId,
    name: `Main ${label}`,
    businessType: 'retail',
    isDefault: true,
    isActive: true,
  })
  await db.insert(schema.branches).values({
    id: branchId,
    tenantId,
    activityId,
    name: `Branch ${label}`,
    code: `BR-${label.toUpperCase()}`,
    isDefault: true,
    isActive: true,
  })
  await db.insert(schema.warehouses).values({
    id: warehouseId,
    tenantId,
    branchId,
    name: `Warehouse ${label}`,
    code: `WH-${label.toUpperCase()}`,
    isDefault: true,
    isActive: true,
  })
  await db.insert(schema.users).values({
    id: userId,
    tenantId,
    email,
    passwordHash: 'fixture',
    fullName: `Owner ${label.toUpperCase()}`,
    role: 'owner',
    accessMode: 'company',
    isActive: true,
  })
  await db.insert(schema.suppliers).values({
    id: supplierId,
    tenantId,
    name: `Supplier ${label.toUpperCase()}`,
    balance: '0.000',
  })
  await db.insert(schema.fiscalYears).values({
    id: fiscalYearId,
    tenantId,
    name: '2020-2035',
    startDate: '2020-01-01',
    endDate: '2035-12-31',
    isClosed: false,
  })
  await db.insert(schema.chartOfAccounts).values([
    { id: cashAccountId, tenantId, currency, name: 'Cash', accountNumber: '1200', rootType: 'asset', accountType: 'cash' },
    { id: bankAccountId, tenantId, currency, name: 'Bank', accountNumber: '1210', rootType: 'asset', accountType: 'bank' },
    { id: receivableAccountId, tenantId, currency, name: 'Accounts Receivable', accountNumber: '1100', rootType: 'asset', accountType: 'receivable' },
    { id: payableAccountId, tenantId, currency, name: 'Accounts Payable', accountNumber: '2100', rootType: 'liability', accountType: 'payable' },
  ])
  await db.insert(schema.accountingSettings).values({
    tenantId,
    defaultCashAccountId: cashAccountId,
    defaultBankAccountId: bankAccountId,
    defaultReceivableAccountId: receivableAccountId,
    defaultPayableAccountId: payableAccountId,
    currentFiscalYearId: fiscalYearId,
    autoPostSales: true,
    autoPostPurchases: true,
  })

  return {
    label,
    currency,
    tenantId,
    slug,
    name,
    email,
    userId,
    activityId,
    branchId,
    warehouseId,
    supplierId,
    fiscalYearId,
    cashAccountId,
    bankAccountId,
    payableAccountId,
    receivableAccountId,
  }
}

async function seedPurchase(
  tenant: SeededTenant,
  overrides: {
    purchaseNo: string
    total: string
    paidAmount: string
    status: 'draft' | 'pending' | 'partial' | 'paid' | 'cancelled'
    isReturn?: boolean
  },
) {
  const [row] = await db.insert(schema.purchases).values({
    tenantId: tenant.tenantId,
    branchId: tenant.branchId,
    warehouseId: tenant.warehouseId,
    supplierId: tenant.supplierId,
    purchaseNo: overrides.purchaseNo,
    subtotal: overrides.total,
    taxAmount: '0.000',
    total: overrides.total,
    paidAmount: overrides.paidAmount,
    status: overrides.status,
    isReturn: overrides.isReturn ?? false,
    createdBy: tenant.userId,
  }).returning()
  return row
}

async function seedPaymentEntry(
  tenant: SeededTenant,
  opts: {
    entryNumber: string
    paidAmount: string
    totalAllocatedAmount: string
    unallocatedAmount: string
    status: 'draft' | 'submitted' | 'cancelled'
  },
) {
  const [row] = await db.insert(schema.paymentEntries).values({
    tenantId: tenant.tenantId,
    entryNumber: opts.entryNumber,
    paymentType: 'pay',
    postingDate: POSTING_DATE,
    partyType: 'supplier',
    partyId: tenant.supplierId,
    paidFromAccountId: tenant.bankAccountId,
    paidToAccountId: tenant.payableAccountId,
    paidAmount: opts.paidAmount,
    receivedAmount: opts.paidAmount,
    totalAllocatedAmount: opts.totalAllocatedAmount,
    unallocatedAmount: opts.unallocatedAmount,
    status: opts.status,
    createdBy: tenant.userId,
  }).returning()
  return row
}

async function seedReference(
  tenant: SeededTenant,
  opts: {
    paymentEntryId: string
    purchaseId: string
    purchaseNo: string
    totalAmount: string
    outstandingAmount: string
    allocatedAmount: string
  },
) {
  const [row] = await db.insert(schema.paymentEntryReferences).values({
    tenantId: tenant.tenantId,
    paymentEntryId: opts.paymentEntryId,
    referenceType: 'purchase',
    referenceId: opts.purchaseId,
    referenceNumber: opts.purchaseNo,
    totalAmount: opts.totalAmount,
    outstandingAmount: opts.outstandingAmount,
    allocatedAmount: opts.allocatedAmount,
  }).returning()
  return row
}

async function glRowsFor(tenantId: string) {
  return db.select().from(schema.glEntries).where(eq(schema.glEntries.tenantId, tenantId))
}

async function ledgerRowsFor(tenantId: string) {
  return db.select().from(schema.paymentLedger).where(eq(schema.paymentLedger.tenantId, tenantId))
}

async function purchaseRow(purchaseId: string) {
  const [row] = await db.select().from(schema.purchases).where(eq(schema.purchases.id, purchaseId))
  return row
}

async function entryRow(entryId: string) {
  const [row] = await db.select().from(schema.paymentEntries).where(eq(schema.paymentEntries.id, entryId))
  return row
}

describe('purchase balance due accounting routes (PGlite + RLS)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    pglite = await createMigratedPglite()
    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()

    tenantA = await seedTenant('a', CURRENCY)
    tenantB = await seedTenant('b', CURRENCY)
    tenantC = await seedTenant('c', 'SAR')
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    __resetAppRoleCheckForTests()
    await closeAllPools()
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockCompanySession = sessionFor(tenantA)

    const tenantIds = [tenantA.tenantId, tenantB.tenantId, tenantC.tenantId]
    await db.delete(schema.paymentLedger).where(inArray(schema.paymentLedger.tenantId, tenantIds))
    await db.delete(schema.paymentEntryReferences).where(inArray(schema.paymentEntryReferences.tenantId, tenantIds))
    await db.delete(schema.paymentEntryDeductions).where(inArray(schema.paymentEntryDeductions.tenantId, tenantIds))
    await db.delete(schema.paymentEntries).where(inArray(schema.paymentEntries.tenantId, tenantIds))
    await db.delete(schema.glEntries).where(inArray(schema.glEntries.tenantId, tenantIds))
    await db.delete(schema.purchases).where(inArray(schema.purchases.tenantId, tenantIds))
  })

  describe('POST /api/accounting/payment-entries/[id]/submit', () => {
    it('settles the exact last fils (0.001 KWD) and marks the purchase paid', async () => {
      const purchase = await seedPurchase(tenantA, {
        purchaseNo: 'PI-LAST-FILS',
        total: '10.000',
        paidAmount: '9.999',
        status: 'partial',
      })
      const entry = await seedPaymentEntry(tenantA, {
        entryNumber: 'PE-0001',
        paidAmount: '0.001',
        totalAllocatedAmount: '0.001',
        unallocatedAmount: '0.000',
        status: 'draft',
      })
      await seedReference(tenantA, {
        paymentEntryId: entry.id,
        purchaseId: purchase.id,
        purchaseNo: purchase.purchaseNo,
        totalAmount: '10.000',
        outstandingAmount: '0.001',
        allocatedAmount: '0.001',
      })

      const res = await readJson(await submitPaymentEntry(
        postRequest(`${BASE_URL}/payment-entries/${entry.id}/submit`),
        idParams(entry.id),
      ))

      expect(res.status).toBe(200)
      expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '10.000', status: 'paid' })
      expect(await entryRow(entry.id)).toMatchObject({ status: 'submitted' })
      expect(await glRowsFor(tenantA.tenantId)).toHaveLength(2)
      expect(await ledgerRowsFor(tenantA.tenantId)).toHaveLength(1)
    })

    it('rejects a 0.002 KWD overpayment on 0.001 remaining before writing', async () => {
      const purchase = await seedPurchase(tenantA, {
        purchaseNo: 'PI-OVER-1',
        total: '10.000',
        paidAmount: '9.999',
        status: 'partial',
      })
      const entry = await seedPaymentEntry(tenantA, {
        entryNumber: 'PE-0002',
        paidAmount: '0.002',
        totalAllocatedAmount: '0.002',
        unallocatedAmount: '0.000',
        status: 'draft',
      })
      await seedReference(tenantA, {
        paymentEntryId: entry.id,
        purchaseId: purchase.id,
        purchaseNo: purchase.purchaseNo,
        totalAmount: '10.000',
        outstandingAmount: '0.001',
        allocatedAmount: '0.002',
      })

      const res = await readJson(await submitPaymentEntry(
        postRequest(`${BASE_URL}/payment-entries/${entry.id}/submit`),
        idParams(entry.id),
      ))

      expect(res.status).toBe(400)
      expect(res.body).toMatchObject({ code: 'AMOUNT_OVER_OUTSTANDING', outstanding: '0.001' })
      expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '9.999', status: 'partial' })
      expect(await entryRow(entry.id)).toMatchObject({ status: 'draft' })
      expect(await glRowsFor(tenantA.tenantId)).toHaveLength(0)
      expect(await ledgerRowsFor(tenantA.tenantId)).toHaveLength(0)
    })

    it('sums duplicate references to the same purchase (6.000 + 5.000 on 10.000) and rolls back', async () => {
      const purchase = await seedPurchase(tenantA, {
        purchaseNo: 'PI-DUP-REF',
        total: '10.000',
        paidAmount: '0.000',
        status: 'pending',
      })
      const entry = await seedPaymentEntry(tenantA, {
        entryNumber: 'PE-0003',
        paidAmount: '11.000',
        totalAllocatedAmount: '11.000',
        unallocatedAmount: '0.000',
        status: 'draft',
      })
      await seedReference(tenantA, {
        paymentEntryId: entry.id,
        purchaseId: purchase.id,
        purchaseNo: purchase.purchaseNo,
        totalAmount: '10.000',
        outstandingAmount: '10.000',
        allocatedAmount: '6.000',
      })
      await seedReference(tenantA, {
        paymentEntryId: entry.id,
        purchaseId: purchase.id,
        purchaseNo: purchase.purchaseNo,
        totalAmount: '10.000',
        outstandingAmount: '10.000',
        allocatedAmount: '5.000',
      })

      const res = await readJson(await submitPaymentEntry(
        postRequest(`${BASE_URL}/payment-entries/${entry.id}/submit`),
        idParams(entry.id),
      ))

      expect(res.status).toBe(400)
      expect(res.body).toMatchObject({ code: 'AMOUNT_OVER_OUTSTANDING', outstanding: '10.000' })
      expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '0.000', status: 'pending' })
      expect(await entryRow(entry.id)).toMatchObject({ status: 'draft' })
      expect(await glRowsFor(tenantA.tenantId)).toHaveLength(0)
      expect(await ledgerRowsFor(tenantA.tenantId)).toHaveLength(0)
    })

    it.each(['draft', 'cancelled'] as const)(
      'rejects a %s purchase with PURCHASE_NOT_PAYABLE and rolls back atomically',
      async (status) => {
        const purchase = await seedPurchase(tenantA, {
          purchaseNo: `PI-${status.toUpperCase()}`,
          total: '10.000',
          paidAmount: '0.000',
          status,
        })
        const entry = await seedPaymentEntry(tenantA, {
          entryNumber: `PE-${status.toUpperCase()}`,
          paidAmount: '5.000',
          totalAllocatedAmount: '5.000',
          unallocatedAmount: '0.000',
          status: 'draft',
        })
        await seedReference(tenantA, {
          paymentEntryId: entry.id,
          purchaseId: purchase.id,
          purchaseNo: purchase.purchaseNo,
          totalAmount: '10.000',
          outstandingAmount: '10.000',
          allocatedAmount: '5.000',
        })

        const res = await readJson(await submitPaymentEntry(
          postRequest(`${BASE_URL}/payment-entries/${entry.id}/submit`),
          idParams(entry.id),
        ))

        expect(res.status).toBe(400)
        expect(res.body).toMatchObject({ code: 'PURCHASE_NOT_PAYABLE' })
        expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '0.000', status })
        expect(await entryRow(entry.id)).toMatchObject({ status: 'draft' })
        expect(await glRowsFor(tenantA.tenantId)).toHaveLength(0)
        expect(await ledgerRowsFor(tenantA.tenantId)).toHaveLength(0)
      },
    )
  })

  describe('POST /api/accounting/payment-entries/[id]/cancel', () => {
    it('reverses 0.001 KWD exactly from 10.000 paid to 9.999 partial', async () => {
      const purchase = await seedPurchase(tenantA, {
        purchaseNo: 'PI-REV-FILS',
        total: '10.000',
        paidAmount: '9.999',
        status: 'partial',
      })
      const entry = await seedPaymentEntry(tenantA, {
        entryNumber: 'PE-REV-1',
        paidAmount: '0.001',
        totalAllocatedAmount: '0.001',
        unallocatedAmount: '0.000',
        status: 'draft',
      })
      await seedReference(tenantA, {
        paymentEntryId: entry.id,
        purchaseId: purchase.id,
        purchaseNo: purchase.purchaseNo,
        totalAmount: '10.000',
        outstandingAmount: '0.001',
        allocatedAmount: '0.001',
      })

      expect((await submitPaymentEntry(
        postRequest(`${BASE_URL}/payment-entries/${entry.id}/submit`),
        idParams(entry.id),
      )).status).toBe(200)
      expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '10.000', status: 'paid' })

      const cancelRes = await readJson(await cancelPaymentEntry(
        postRequest(`${BASE_URL}/payment-entries/${entry.id}/cancel`, { cancellationReason: 'Test reversal' }),
        idParams(entry.id),
      ))

      expect(cancelRes.status).toBe(200)
      expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '9.999', status: 'partial' })
      expect(await entryRow(entry.id)).toMatchObject({ status: 'cancelled' })
      expect(await ledgerRowsFor(tenantA.tenantId)).toHaveLength(0)
      const gl = await glRowsFor(tenantA.tenantId)
      expect(gl.length).toBe(4)
    })

    it('reverses a full 10.000 KWD payment to 0.000 pending', async () => {
      const purchase = await seedPurchase(tenantA, {
        purchaseNo: 'PI-REV-FULL',
        total: '10.000',
        paidAmount: '0.000',
        status: 'pending',
      })
      const entry = await seedPaymentEntry(tenantA, {
        entryNumber: 'PE-REV-2',
        paidAmount: '10.000',
        totalAllocatedAmount: '10.000',
        unallocatedAmount: '0.000',
        status: 'draft',
      })
      await seedReference(tenantA, {
        paymentEntryId: entry.id,
        purchaseId: purchase.id,
        purchaseNo: purchase.purchaseNo,
        totalAmount: '10.000',
        outstandingAmount: '10.000',
        allocatedAmount: '10.000',
      })

      expect((await submitPaymentEntry(
        postRequest(`${BASE_URL}/payment-entries/${entry.id}/submit`),
        idParams(entry.id),
      )).status).toBe(200)
      expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '10.000', status: 'paid' })

      const cancelRes = await readJson(await cancelPaymentEntry(
        postRequest(`${BASE_URL}/payment-entries/${entry.id}/cancel`, { cancellationReason: 'Full reversal' }),
        idParams(entry.id),
      ))

      expect(cancelRes.status).toBe(200)
      expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '0.000', status: 'pending' })
      expect(await entryRow(entry.id)).toMatchObject({ status: 'cancelled' })
      expect(await ledgerRowsFor(tenantA.tenantId)).toHaveLength(0)
    })
  })

  describe('GET outstanding-invoices and payment-reconciliation', () => {
    it('returns exact purchaseBalanceDue, omits settled/overpaid/non-payable rows, and isolates tenants', async () => {
      const legacyDue = await seedPurchase(tenantA, {
        purchaseNo: 'PI-LEGACY-DUE',
        total: '10.000',
        paidAmount: '9.999',
        status: 'paid',
      })
      await seedPurchase(tenantA, {
        purchaseNo: 'PI-EXACT-PAID',
        total: '10.000',
        paidAmount: '10.000',
        status: 'paid',
      })
      await seedPurchase(tenantA, {
        purchaseNo: 'PI-OVERPAID',
        total: '10.000',
        paidAmount: '10.001',
        status: 'paid',
      })
      await seedPurchase(tenantA, {
        purchaseNo: 'PI-DRAFT-HIDDEN',
        total: '10.000',
        paidAmount: '0.000',
        status: 'draft',
      })
      await seedPurchase(tenantA, {
        purchaseNo: 'PI-CANCELLED-HIDDEN',
        total: '10.000',
        paidAmount: '0.000',
        status: 'cancelled',
      })
      const foreignPurchase = await seedPurchase(tenantB, {
        purchaseNo: 'PI-TENANT-B',
        total: '5.000',
        paidAmount: '0.000',
        status: 'pending',
      })

      const queryA = `?partyType=supplier&partyId=${tenantA.supplierId}`
      const outA = await readJson(await listOutstandingInvoices(
        new NextRequest(`${BASE_URL}/payment-entries/outstanding-invoices${queryA}`),
      ))
      expect(outA.status).toBe(200)
      expect(outA.body).toEqual([
        expect.objectContaining({
          referenceType: 'purchase',
          referenceId: legacyDue.id,
          referenceNumber: 'PI-LEGACY-DUE',
          totalAmount: 10,
          paidAmount: 9.999,
          outstandingAmount: 0.001,
        }),
      ])

      const recA = await readJson(await listReconciliation(
        new NextRequest(`${BASE_URL}/payment-reconciliation${queryA}`),
      ))
      expect(recA.status).toBe(200)
      expect(recA.body).toMatchObject({
        invoices: [
          expect.objectContaining({
            referenceType: 'purchase',
            referenceId: legacyDue.id,
            referenceNumber: 'PI-LEGACY-DUE',
            totalAmount: 10,
            outstandingAmount: 0.001,
          }),
        ],
      })

      // Tenant B must never see tenant A's rows, even when querying tenant A's supplierId
      mockCompanySession = sessionFor(tenantB)
      const outBCross = await readJson(await listOutstandingInvoices(
        new NextRequest(`${BASE_URL}/payment-entries/outstanding-invoices${queryA}`),
      ))
      expect(outBCross).toEqual({ status: 200, body: [] })

      const recBCross = await readJson(await listReconciliation(
        new NextRequest(`${BASE_URL}/payment-reconciliation${queryA}`),
      ))
      expect(recBCross).toMatchObject({ status: 200, body: { payments: [], invoices: [] } })

      const queryB = `?partyType=supplier&partyId=${tenantB.supplierId}`
      const outB = await readJson(await listOutstandingInvoices(
        new NextRequest(`${BASE_URL}/payment-entries/outstanding-invoices${queryB}`),
      ))
      expect(outB.status).toBe(200)
      expect(outB.body).toEqual([
        expect.objectContaining({
          referenceType: 'purchase',
          referenceId: foreignPurchase.id,
          outstandingAmount: 5,
        }),
      ])
    })
  })

  describe('POST /api/accounting/payment-reconciliation/reconcile', () => {
    it('settles the exact last fils (0.001 KWD) and decrements unallocatedAmount', async () => {
      const purchase = await seedPurchase(tenantA, {
        purchaseNo: 'PI-REC-FILS',
        total: '10.000',
        paidAmount: '9.999',
        status: 'partial',
      })
      const pe = await seedPaymentEntry(tenantA, {
        entryNumber: 'PE-REC-1',
        paidAmount: '1.000',
        totalAllocatedAmount: '0.000',
        unallocatedAmount: '1.000',
        status: 'submitted',
      })

      const res = await readJson(await reconcilePayments(postRequest(`${BASE_URL}/payment-reconciliation/reconcile`, {
        allocations: [{
          paymentEntryId: pe.id,
          referenceType: 'purchase',
          referenceId: purchase.id,
          referenceNumber: purchase.purchaseNo,
          allocatedAmount: '0.001',
        }],
      })))

      expect(res).toEqual({ status: 200, body: { success: true, reconciled: 1 } })
      expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '10.000', status: 'paid' })
      expect(await entryRow(pe.id)).toMatchObject({ totalAllocatedAmount: '0.001', unallocatedAmount: '0.999' })
      expect(await ledgerRowsFor(tenantA.tenantId)).toHaveLength(1)
    })

    describe('fully consumed supplier purchase reconciliation', () => {
      type Source = { paymentEntryId: string } | { sourceJeItemId: string }
      type Allocation = Source & {
        referenceType: 'purchase'
        referenceId: string
        referenceNumber: string
        allocatedAmount: string
      }
      type SourceKind = 'payment entry' | 'journal source'

      let journalId: string | undefined
      let journalItemId: string | undefined

      afterEach(async () => {
        if (journalItemId) {
          await db.delete(schema.paymentEntryReferences).where(eq(schema.paymentEntryReferences.sourceJeItemId, journalItemId))
        }
        if (journalId) {
          await db.delete(schema.journalEntries).where(eq(schema.journalEntries.id, journalId))
        }
        journalItemId = undefined
        journalId = undefined
      })

      async function seedLastFilsSource(kind: SourceKind): Promise<{ source: Source; voucherType: string; voucherId: string }> {
        if (kind === 'payment entry') {
          const entry = await seedPaymentEntry(tenantA, {
            entryNumber: 'PE-REC-REPLAY-LAST-FILS',
            paidAmount: '0.001',
            totalAllocatedAmount: '0.000',
            unallocatedAmount: '0.001',
            status: 'submitted',
          })
          return { source: { paymentEntryId: entry.id }, voucherType: 'payment_entry', voucherId: entry.id }
        }

        const [journal] = await db.insert(schema.journalEntries).values({
          tenantId: tenantA.tenantId,
          entryNumber: 'JE-REC-REPLAY-LAST-FILS',
          entryType: 'journal',
          postingDate: POSTING_DATE,
          totalDebit: '0.001',
          totalCredit: '0.001',
          status: 'submitted',
          fiscalYearId: tenantA.fiscalYearId,
          submittedAt: new Date(),
          submittedBy: tenantA.userId,
          createdBy: tenantA.userId,
        }).returning()
        journalId = journal.id

        const [supplierLine] = await db.insert(schema.journalEntryItems).values([
          {
            tenantId: tenantA.tenantId,
            journalEntryId: journal.id,
            accountId: tenantA.payableAccountId,
            debit: '0.001',
            credit: '0.000',
            partyType: 'supplier',
            partyId: tenantA.supplierId,
          },
          {
            tenantId: tenantA.tenantId,
            journalEntryId: journal.id,
            accountId: tenantA.bankAccountId,
            debit: '0.000',
            credit: '0.001',
          },
        ]).returning()
        journalItemId = supplierLine.id
        return { source: { sourceJeItemId: supplierLine.id }, voucherType: 'journal_entry', voucherId: journal.id }
      }

      function reconcile(...allocations: Allocation[]) {
        return reconcilePayments(postRequest(BASE_URL + '/payment-reconciliation/reconcile', { allocations })).then(readJson)
      }

      async function postingState() {
        const references = await db.select().from(schema.paymentEntryReferences)
          .where(eq(schema.paymentEntryReferences.tenantId, tenantA.tenantId))
          .orderBy(schema.paymentEntryReferences.id)
        const ledger = await ledgerRowsFor(tenantA.tenantId)
        const gl = await glRowsFor(tenantA.tenantId)
        const [supplier] = await db.select({ balance: schema.suppliers.balance }).from(schema.suppliers)
          .where(eq(schema.suppliers.id, tenantA.supplierId))
        return { references, ledger, gl, supplier }
      }

      async function sourceRow(source: Source) {
        if ('paymentEntryId' in source) return entryRow(source.paymentEntryId)
        const [row] = await db.select().from(schema.journalEntryItems)
          .where(eq(schema.journalEntryItems.id, source.sourceJeItemId))
        return row
      }

      async function settleLastFils(kind: SourceKind) {
        const purchase = await seedPurchase(tenantA, {
          purchaseNo: 'PI-REC-REPLAY-LAST-FILS',
          total: '10.000',
          paidAmount: '9.999',
          status: 'partial',
        })
        const { source, voucherType, voucherId } = await seedLastFilsSource(kind)
        const allocation: Allocation = {
          ...source,
          referenceType: 'purchase',
          referenceId: purchase.id,
          referenceNumber: purchase.purchaseNo,
          allocatedAmount: '0.001',
        }
        const initial = await postingState()

        expect(await reconcile(allocation)).toEqual({ status: 200, body: { success: true, reconciled: 1 } })
        expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '10.000', status: 'paid' })
        if ('paymentEntryId' in source) {
          expect(await entryRow(source.paymentEntryId)).toMatchObject({
            totalAllocatedAmount: '0.001', unallocatedAmount: '0.000',
          })
        } else {
          expect(await sourceRow(source)).toMatchObject({ debit: '0.001', credit: '0.000' })
        }
        const posted = await postingState()
        expect(posted.references).toEqual([expect.objectContaining({
          ...source, referenceId: purchase.id, allocatedAmount: '0.001',
        })])
        expect(posted.ledger).toEqual([expect.objectContaining({
          voucherType, voucherId, againstVoucherId: purchase.id,
          partyId: tenantA.supplierId, amount: '-0.001',
        })])
        expect(posted.gl).toEqual(initial.gl)
        expect(posted.supplier).toEqual(initial.supplier)
        return { purchase, source, allocation, posted }
      }

      it.each([
        {
          amount: '0.001',
          expected: { status: 200, body: { success: true, reconciled: 0 } },
        },
        {
          amount: '0.002',
          expected: { status: 400, body: { code: 'AMOUNT_OVER_OUTSTANDING', outstanding: '0.001' } },
        },
      ])('checks a $amount purchase allocation from a cancelled journal source', async ({ amount, expected }) => {
        const purchase = await seedPurchase(tenantA, {
          purchaseNo: 'PI-REC-CANCELLED-SOURCE',
          total: '10.000',
          paidAmount: '9.999',
          status: 'partial',
        })
        const [journal] = await db.insert(schema.journalEntries).values({
          tenantId: tenantA.tenantId,
          entryNumber: 'JE-REC-CANCELLED-SOURCE',
          entryType: 'journal',
          postingDate: POSTING_DATE,
          totalDebit: '0.002',
          totalCredit: '0.002',
          status: 'cancelled',
          fiscalYearId: tenantA.fiscalYearId,
          submittedAt: new Date(),
          submittedBy: tenantA.userId,
          cancelledAt: new Date(),
          cancelledBy: tenantA.userId,
          createdBy: tenantA.userId,
        }).returning()
        journalId = journal.id

        const [supplierLine] = await db.insert(schema.journalEntryItems).values([
          {
            tenantId: tenantA.tenantId,
            journalEntryId: journal.id,
            accountId: tenantA.payableAccountId,
            debit: '0.002',
            credit: '0.000',
            partyType: 'supplier',
            partyId: tenantA.supplierId,
          },
          {
            tenantId: tenantA.tenantId,
            journalEntryId: journal.id,
            accountId: tenantA.bankAccountId,
            debit: '0.000',
            credit: '0.002',
          },
        ]).returning()
        journalItemId = supplierLine.id

        const source = { sourceJeItemId: supplierLine.id }
        const beforePosting = await postingState()
        const beforePurchase = await purchaseRow(purchase.id)
        expect(beforePurchase).toMatchObject({ total: '10.000', paidAmount: '9.999', status: 'partial' })

        const result = await reconcile({
          ...source,
          referenceType: 'purchase',
          referenceId: purchase.id,
          referenceNumber: purchase.purchaseNo,
          allocatedAmount: amount,
        })

        expect(await purchaseRow(purchase.id)).toEqual(beforePurchase)
        expect(await sourceRow(source)).toEqual(supplierLine)
        expect(await postingState()).toEqual(beforePosting)
        expect(result).toMatchObject(expected)
      })

      it.each(['payment entry', 'journal source'] as const)(
        'replays an identical %s settlement without another posting or a balance change',
        async (kind) => {
          const { purchase, source, allocation, posted } = await settleLastFils(kind)
          const settledPurchase = await purchaseRow(purchase.id)
          const settledSource = await sourceRow(source)

          const replay = await reconcile(allocation)

          expect(await purchaseRow(purchase.id)).toEqual(settledPurchase)
          expect(await sourceRow(source)).toEqual(settledSource)
          expect(await postingState()).toEqual(posted)
          expect(replay).toEqual({ status: 200, body: { success: true, reconciled: 0 } })
        },
      )

      it.each([
        ['payment entry', 'changed amount'],
        ['payment entry', 'extra repeat'],
        ['journal source', 'changed amount'],
        ['journal source', 'extra repeat'],
      ] as const)(
        'rejects a %s with a %s in a mixed batch without consuming its valid allocation',
        async (kind, variation) => {
          const { purchase, source, allocation, posted } = await settleLastFils(kind)
          const otherPurchase = await seedPurchase(tenantA, {
            purchaseNo: 'PI-REC-MIXED-VALID',
            total: '1.000',
            paidAmount: '0.000',
            status: 'pending',
          })
          const otherPayment = await seedPaymentEntry(tenantA, {
            entryNumber: 'PE-REC-MIXED-VALID',
            paidAmount: '1.000',
            totalAllocatedAmount: '0.000',
            unallocatedAmount: '1.000',
            status: 'submitted',
          })
          const validAllocation: Allocation = {
            paymentEntryId: otherPayment.id,
            referenceType: 'purchase',
            referenceId: otherPurchase.id,
            referenceNumber: otherPurchase.purchaseNo,
            allocatedAmount: '1.000',
          }
          const settledPurchase = await purchaseRow(purchase.id)
          const settledSource = await sourceRow(source)
          const changedAllocations = variation === 'changed amount'
            ? [{ ...allocation, allocatedAmount: '0.002' }]
            : [allocation, allocation]

          const mixed = await reconcile(validAllocation, ...changedAllocations)

          expect(mixed.status).toBe(400)
          expect(mixed.body).toMatchObject({ code: 'AMOUNT_OVER_OUTSTANDING', outstanding: '0.000' })
          expect(await purchaseRow(purchase.id)).toEqual(settledPurchase)
          expect(await sourceRow(source)).toEqual(settledSource)
          expect(await purchaseRow(otherPurchase.id)).toMatchObject({ paidAmount: '0.000', status: 'pending' })
          expect(await entryRow(otherPayment.id)).toMatchObject({
            totalAllocatedAmount: '0.000', unallocatedAmount: '1.000',
          })
          expect(await postingState()).toEqual(posted)

          expect(await reconcile(validAllocation)).toEqual({ status: 200, body: { success: true, reconciled: 1 } })
          expect(await purchaseRow(otherPurchase.id)).toMatchObject({ paidAmount: '1.000', status: 'paid' })
        },
      )
    })

    it('rejects a single overpayment (0.002 on 0.001) before writing', async () => {
      const purchase = await seedPurchase(tenantA, {
        purchaseNo: 'PI-REC-OVER',
        total: '10.000',
        paidAmount: '9.999',
        status: 'partial',
      })
      const pe = await seedPaymentEntry(tenantA, {
        entryNumber: 'PE-REC-OVER',
        paidAmount: '1.000',
        totalAllocatedAmount: '0.000',
        unallocatedAmount: '1.000',
        status: 'submitted',
      })

      const res = await readJson(await reconcilePayments(postRequest(`${BASE_URL}/payment-reconciliation/reconcile`, {
        allocations: [{
          paymentEntryId: pe.id,
          referenceType: 'purchase',
          referenceId: purchase.id,
          referenceNumber: purchase.purchaseNo,
          allocatedAmount: '0.002',
        }],
      })))

      expect(res.status).toBe(400)
      expect(res.body).toMatchObject({ code: 'AMOUNT_OVER_OUTSTANDING', outstanding: '0.001' })
      expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '9.999', status: 'partial' })
      expect(await entryRow(pe.id)).toMatchObject({ totalAllocatedAmount: '0.000', unallocatedAmount: '1.000' })
      expect(await db.select().from(schema.paymentEntryReferences).where(eq(schema.paymentEntryReferences.tenantId, tenantA.tenantId))).toHaveLength(0)
      expect(await glRowsFor(tenantA.tenantId)).toHaveLength(0)
      expect(await ledgerRowsFor(tenantA.tenantId)).toHaveLength(0)
    })

    it('rejects a same-purchase multi-allocation batch overpayment (6.000 + 6.000 on 10.000) and rolls back the first line too', async () => {
      const purchase = await seedPurchase(tenantA, {
        purchaseNo: 'PI-REC-BATCH',
        total: '10.000',
        paidAmount: '0.000',
        status: 'pending',
      })
      const pe1 = await seedPaymentEntry(tenantA, {
        entryNumber: 'PE-BATCH-1',
        paidAmount: '6.000',
        totalAllocatedAmount: '0.000',
        unallocatedAmount: '6.000',
        status: 'submitted',
      })
      const pe2 = await seedPaymentEntry(tenantA, {
        entryNumber: 'PE-BATCH-2',
        paidAmount: '6.000',
        totalAllocatedAmount: '0.000',
        unallocatedAmount: '6.000',
        status: 'submitted',
      })

      const res = await readJson(await reconcilePayments(postRequest(`${BASE_URL}/payment-reconciliation/reconcile`, {
        allocations: [
          {
            paymentEntryId: pe1.id,
            referenceType: 'purchase',
            referenceId: purchase.id,
            referenceNumber: purchase.purchaseNo,
            allocatedAmount: '6.000',
          },
          {
            paymentEntryId: pe2.id,
            referenceType: 'purchase',
            referenceId: purchase.id,
            referenceNumber: purchase.purchaseNo,
            allocatedAmount: '6.000',
          },
        ],
      })))

      expect(res.status).toBe(400)
      expect(res.body).toMatchObject({ code: 'AMOUNT_OVER_OUTSTANDING' })
      expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '0.000', status: 'pending' })
      expect(await entryRow(pe1.id)).toMatchObject({ totalAllocatedAmount: '0.000', unallocatedAmount: '6.000' })
      expect(await entryRow(pe2.id)).toMatchObject({ totalAllocatedAmount: '0.000', unallocatedAmount: '6.000' })
      expect(await db.select().from(schema.paymentEntryReferences).where(eq(schema.paymentEntryReferences.tenantId, tenantA.tenantId))).toHaveLength(0)
      expect(await glRowsFor(tenantA.tenantId)).toHaveLength(0)
      expect(await ledgerRowsFor(tenantA.tenantId)).toHaveLength(0)
    })

    it.each(['draft', 'cancelled'] as const)(
      'rejects reconciling against a %s purchase with PURCHASE_NOT_PAYABLE and rolls back',
      async (status) => {
        const purchase = await seedPurchase(tenantA, {
          purchaseNo: `PI-REC-${status.toUpperCase()}`,
          total: '10.000',
          paidAmount: '0.000',
          status,
        })
        const pe = await seedPaymentEntry(tenantA, {
          entryNumber: `PE-REC-${status.toUpperCase()}`,
          paidAmount: '5.000',
          totalAllocatedAmount: '0.000',
          unallocatedAmount: '5.000',
          status: 'submitted',
        })

        const res = await readJson(await reconcilePayments(postRequest(`${BASE_URL}/payment-reconciliation/reconcile`, {
          allocations: [{
            paymentEntryId: pe.id,
            referenceType: 'purchase',
            referenceId: purchase.id,
            referenceNumber: purchase.purchaseNo,
            allocatedAmount: '5.000',
          }],
        })))

        expect(res.status).toBe(400)
        expect(res.body).toMatchObject({ code: 'PURCHASE_NOT_PAYABLE' })
        expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '0.000', status })
        expect(await entryRow(pe.id)).toMatchObject({ totalAllocatedAmount: '0.000', unallocatedAmount: '5.000' })
        expect(await db.select().from(schema.paymentEntryReferences).where(eq(schema.paymentEntryReferences.tenantId, tenantA.tenantId))).toHaveLength(0)
        expect(await ledgerRowsFor(tenantA.tenantId)).toHaveLength(0)
      },
    )
  })

  describe('POST /api/accounting/payment-reconciliation/unreconcile', () => {
    it('preserves cancelled status on cancel and unreconcile and refuses subsequent submit', async () => {
      const cancelledOnCancel = await seedPurchase(tenantA, {
        purchaseNo: 'PI-CANCEL-KEEP-1',
        total: '10.000',
        paidAmount: '0.000',
        status: 'pending',
      })
      const peCancel = await seedPaymentEntry(tenantA, {
        entryNumber: 'PE-CANCEL-KEEP-1',
        paidAmount: '4.000',
        totalAllocatedAmount: '4.000',
        unallocatedAmount: '0.000',
        status: 'draft',
      })
      await seedReference(tenantA, {
        paymentEntryId: peCancel.id,
        purchaseId: cancelledOnCancel.id,
        purchaseNo: cancelledOnCancel.purchaseNo,
        totalAmount: '10.000',
        outstandingAmount: '10.000',
        allocatedAmount: '4.000',
      })

      expect((await submitPaymentEntry(
        postRequest(`${BASE_URL}/payment-entries/${peCancel.id}/submit`),
        idParams(peCancel.id),
      )).status).toBe(200)
      await db.update(schema.purchases)
        .set({ status: 'cancelled' })
        .where(eq(schema.purchases.id, cancelledOnCancel.id))

      expect((await cancelPaymentEntry(
        postRequest(`${BASE_URL}/payment-entries/${peCancel.id}/cancel`, { cancellationReason: 'After purchase cancel' }),
        idParams(peCancel.id),
      )).status).toBe(200)
      expect(await purchaseRow(cancelledOnCancel.id)).toMatchObject({ paidAmount: '0.000', status: 'cancelled' })

      const cancelledOnUnrec = await seedPurchase(tenantA, {
        purchaseNo: 'PI-CANCEL-KEEP-2',
        total: '10.000',
        paidAmount: '4.000',
        status: 'partial',
      })
      const peUnrec = await seedPaymentEntry(tenantA, {
        entryNumber: 'PE-CANCEL-KEEP-2',
        paidAmount: '10.000',
        totalAllocatedAmount: '0.000',
        unallocatedAmount: '10.000',
        status: 'submitted',
      })
      expect((await reconcilePayments(postRequest(`${BASE_URL}/payment-reconciliation/reconcile`, {
        allocations: [{
          paymentEntryId: peUnrec.id,
          referenceType: 'purchase',
          referenceId: cancelledOnUnrec.id,
          referenceNumber: cancelledOnUnrec.purchaseNo,
          allocatedAmount: '4.000',
        }],
      }))).status).toBe(200)
      const [unrecRef] = await db.select().from(schema.paymentEntryReferences).where(and(
        eq(schema.paymentEntryReferences.tenantId, tenantA.tenantId),
        eq(schema.paymentEntryReferences.paymentEntryId, peUnrec.id),
      ))
      await db.update(schema.purchases)
        .set({ status: 'cancelled' })
        .where(eq(schema.purchases.id, cancelledOnUnrec.id))

      const unrecRes = await readJson(await unreconcilePayments(postRequest(`${BASE_URL}/payment-reconciliation/unreconcile`, {
        paymentEntryReferenceIds: [unrecRef.id],
      })))
      expect(unrecRes).toEqual({ status: 200, body: { success: true, unreconciled: 1 } })
      expect(await purchaseRow(cancelledOnUnrec.id)).toMatchObject({ paidAmount: '4.000', status: 'cancelled' })

      const latePe = await seedPaymentEntry(tenantA, {
        entryNumber: 'PE-LATE-CANCELLED',
        paidAmount: '1.000',
        totalAllocatedAmount: '1.000',
        unallocatedAmount: '0.000',
        status: 'draft',
      })
      await seedReference(tenantA, {
        paymentEntryId: latePe.id,
        purchaseId: cancelledOnCancel.id,
        purchaseNo: cancelledOnCancel.purchaseNo,
        totalAmount: '10.000',
        outstandingAmount: '10.000',
        allocatedAmount: '1.000',
      })

      const lateSubmit = await readJson(await submitPaymentEntry(
        postRequest(`${BASE_URL}/payment-entries/${latePe.id}/submit`),
        idParams(latePe.id),
      ))
      expect(lateSubmit.status).toBe(400)
      expect(lateSubmit.body).toMatchObject({ code: 'PURCHASE_NOT_PAYABLE' })
      expect(await purchaseRow(cancelledOnCancel.id)).toMatchObject({ paidAmount: '0.000', status: 'cancelled' })
      expect(await entryRow(latePe.id)).toMatchObject({ status: 'draft' })
    })

    it('reconciles a purchase when referenceId is uppercase', async () => {
      const purchase = await seedPurchase(tenantA, {
        purchaseNo: 'PI-REC-UPPER',
        total: '10.000',
        paidAmount: '0.000',
        status: 'pending',
      })
      const pe = await seedPaymentEntry(tenantA, {
        entryNumber: 'PE-REC-UPPER',
        paidAmount: '4.000',
        totalAllocatedAmount: '0.000',
        unallocatedAmount: '4.000',
        status: 'submitted',
      })

      const res = await readJson(await reconcilePayments(postRequest(`${BASE_URL}/payment-reconciliation/reconcile`, {
        allocations: [{
          paymentEntryId: pe.id,
          referenceType: 'purchase',
          referenceId: purchase.id.toUpperCase(),
          referenceNumber: purchase.purchaseNo,
          allocatedAmount: '4.000',
        }],
      })))

      expect(res).toEqual({ status: 200, body: { success: true, reconciled: 1 } })
      expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '4.000', status: 'partial' })
      expect(await entryRow(pe.id)).toMatchObject({ totalAllocatedAmount: '4.000', unallocatedAmount: '0.000' })
      expect(await ledgerRowsFor(tenantA.tenantId)).toHaveLength(1)
    })

    it.each(['draft', 'cancelled'] as const)(
      'skips a %s (non-submitted) PE reference pointing to a purchase without mutating balances',
      async (peStatus) => {
        if (peStatus === 'draft') {
          const purchase = await seedPurchase(tenantA, {
            purchaseNo: 'PI-UNREC-DRAFT',
            total: '10.000',
            paidAmount: '5.000',
            status: 'partial',
          })
          const draftPe = await seedPaymentEntry(tenantA, {
            entryNumber: 'PE-UNREC-DRAFT',
            paidAmount: '5.000',
            totalAllocatedAmount: '5.000',
            unallocatedAmount: '0.000',
            status: 'draft',
          })
          const draftRef = await seedReference(tenantA, {
            paymentEntryId: draftPe.id,
            purchaseId: purchase.id,
            purchaseNo: purchase.purchaseNo,
            totalAmount: '10.000',
            outstandingAmount: '5.000',
            allocatedAmount: '5.000',
          })

          const res = await readJson(await unreconcilePayments(postRequest(`${BASE_URL}/payment-reconciliation/unreconcile`, {
            paymentEntryReferenceIds: [draftRef.id],
          })))

          expect(res).toEqual({ status: 200, body: { success: true, unreconciled: 0 } })
          expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '5.000', status: 'partial' })
          expect(await entryRow(draftPe.id)).toMatchObject({ totalAllocatedAmount: '5.000', unallocatedAmount: '0.000', status: 'draft' })
          expect(await db.select().from(schema.paymentEntryReferences).where(and(
            eq(schema.paymentEntryReferences.tenantId, tenantA.tenantId),
            eq(schema.paymentEntryReferences.id, draftRef.id),
          ))).toHaveLength(1)
          return
        }

        const purchase = await seedPurchase(tenantA, {
          purchaseNo: 'PI-UNREC-CANCELLED',
          total: '10.000',
          paidAmount: '0.000',
          status: 'pending',
        })
        const pe = await seedPaymentEntry(tenantA, {
          entryNumber: 'PE-UNREC-CANCELLED',
          paidAmount: '4.000',
          totalAllocatedAmount: '4.000',
          unallocatedAmount: '0.000',
          status: 'draft',
        })
        const cancelledRef = await seedReference(tenantA, {
          paymentEntryId: pe.id,
          purchaseId: purchase.id,
          purchaseNo: purchase.purchaseNo,
          totalAmount: '10.000',
          outstandingAmount: '10.000',
          allocatedAmount: '4.000',
        })

        expect((await submitPaymentEntry(
          postRequest(`${BASE_URL}/payment-entries/${pe.id}/submit`),
          idParams(pe.id),
        )).status).toBe(200)
        expect((await cancelPaymentEntry(
          postRequest(`${BASE_URL}/payment-entries/${pe.id}/cancel`, { cancellationReason: 'Already reversed' }),
          idParams(pe.id),
        )).status).toBe(200)
        expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '0.000', status: 'pending' })

        const res = await readJson(await unreconcilePayments(postRequest(`${BASE_URL}/payment-reconciliation/unreconcile`, {
          paymentEntryReferenceIds: [cancelledRef.id],
        })))

        expect(res).toEqual({ status: 200, body: { success: true, unreconciled: 0 } })
        expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '0.000', status: 'pending' })
        expect(await entryRow(pe.id)).toMatchObject({ totalAllocatedAmount: '4.000', unallocatedAmount: '0.000', status: 'cancelled' })
        expect(await db.select().from(schema.paymentEntryReferences).where(and(
          eq(schema.paymentEntryReferences.tenantId, tenantA.tenantId),
          eq(schema.paymentEntryReferences.id, cancelledRef.id),
        ))).toHaveLength(1)
      },
    )

    it('removes only one payment_ledger row when unreconciling one of two refs on the same PE and purchase', async () => {
      const purchase = await seedPurchase(tenantA, {
        purchaseNo: 'PI-UNREC-SIBLING',
        total: '10.000',
        paidAmount: '7.000',
        status: 'partial',
      })
      const pe = await seedPaymentEntry(tenantA, {
        entryNumber: 'PE-UNREC-SIBLING',
        paidAmount: '7.000',
        totalAllocatedAmount: '7.000',
        unallocatedAmount: '0.000',
        status: 'submitted',
      })
      const ref1 = await seedReference(tenantA, {
        paymentEntryId: pe.id,
        purchaseId: purchase.id,
        purchaseNo: purchase.purchaseNo,
        totalAmount: '10.000',
        outstandingAmount: '10.000',
        allocatedAmount: '3.000',
      })
      const ref2 = await seedReference(tenantA, {
        paymentEntryId: pe.id,
        purchaseId: purchase.id,
        purchaseNo: purchase.purchaseNo,
        totalAmount: '10.000',
        outstandingAmount: '7.000',
        allocatedAmount: '4.000',
      })
      await db.insert(schema.paymentLedger).values([
        {
          tenantId: tenantA.tenantId,
          postingDate: POSTING_DATE,
          accountType: 'payable',
          accountId: tenantA.payableAccountId,
          partyType: 'supplier',
          partyId: tenantA.supplierId,
          voucherType: 'payment_entry',
          voucherId: pe.id,
          againstVoucherType: 'purchase',
          againstVoucherId: purchase.id,
          amount: '-3.000',
        },
        {
          tenantId: tenantA.tenantId,
          postingDate: POSTING_DATE,
          accountType: 'payable',
          accountId: tenantA.payableAccountId,
          partyType: 'supplier',
          partyId: tenantA.supplierId,
          voucherType: 'payment_entry',
          voucherId: pe.id,
          againstVoucherType: 'purchase',
          againstVoucherId: purchase.id,
          amount: '-4.000',
        },
      ])

      const res = await readJson(await unreconcilePayments(postRequest(`${BASE_URL}/payment-reconciliation/unreconcile`, {
        paymentEntryReferenceIds: [ref1.id],
      })))

      expect(res).toEqual({ status: 200, body: { success: true, unreconciled: 1 } })
      expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '4.000', status: 'partial' })
      expect(await entryRow(pe.id)).toMatchObject({ totalAllocatedAmount: '4.000', unallocatedAmount: '3.000' })
      const remainingRefs = await db.select().from(schema.paymentEntryReferences).where(eq(schema.paymentEntryReferences.tenantId, tenantA.tenantId))
      expect(remainingRefs).toHaveLength(1)
      expect(remainingRefs[0].id).toBe(ref2.id)
      const remainingLedger = await ledgerRowsFor(tenantA.tenantId)
      expect(remainingLedger).toHaveLength(1)
      expect(remainingLedger[0]).toMatchObject({ amount: '-4.000' })
    })

    it('unreconciles a submitted PE reference cleanly to 0.000 pending and restores unallocatedAmount', async () => {
      const purchase = await seedPurchase(tenantA, {
        purchaseNo: 'PI-UNREC-SUB',
        total: '10.000',
        paidAmount: '0.000',
        status: 'pending',
      })
      const pe = await seedPaymentEntry(tenantA, {
        entryNumber: 'PE-UNREC-SUB',
        paidAmount: '10.000',
        totalAllocatedAmount: '0.000',
        unallocatedAmount: '10.000',
        status: 'submitted',
      })

      expect((await reconcilePayments(postRequest(`${BASE_URL}/payment-reconciliation/reconcile`, {
        allocations: [{
          paymentEntryId: pe.id,
          referenceType: 'purchase',
          referenceId: purchase.id,
          referenceNumber: purchase.purchaseNo,
          allocatedAmount: '10.000',
        }],
      }))).status).toBe(200)
      expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '10.000', status: 'paid' })

      const [ref] = await db.select().from(schema.paymentEntryReferences).where(eq(schema.paymentEntryReferences.tenantId, tenantA.tenantId))
      expect(ref).toBeDefined()

      const res = await readJson(await unreconcilePayments(postRequest(`${BASE_URL}/payment-reconciliation/unreconcile`, {
        paymentEntryReferenceIds: [ref.id],
      })))

      expect(res).toEqual({ status: 200, body: { success: true, unreconciled: 1 } })
      expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '0.000', status: 'pending' })
      expect(await entryRow(pe.id)).toMatchObject({ totalAllocatedAmount: '0.000', unallocatedAmount: '10.000' })
      expect(await db.select().from(schema.paymentEntryReferences).where(eq(schema.paymentEntryReferences.tenantId, tenantA.tenantId))).toHaveLength(0)
      expect(await glRowsFor(tenantA.tenantId)).toHaveLength(0)
      expect(await ledgerRowsFor(tenantA.tenantId)).toHaveLength(0)
    })

    it('preserves a sibling payment_ledger row when unreconciling a legacy JE-based ref on a multi-item journal entry', async () => {
      const [je] = await db.insert(schema.journalEntries).values({
        tenantId: tenantA.tenantId,
        entryNumber: 'JE-UNREC-MULTI',
        entryType: 'journal',
        postingDate: POSTING_DATE,
        totalDebit: '7.000',
        totalCredit: '7.000',
        status: 'submitted',
        fiscalYearId: tenantA.fiscalYearId,
        submittedAt: new Date(),
        submittedBy: tenantA.userId,
        createdBy: tenantA.userId,
      }).returning()

      try {
        const [jeItem1, jeItem2] = await db.insert(schema.journalEntryItems).values([
          {
            tenantId: tenantA.tenantId,
            journalEntryId: je.id,
            accountId: tenantA.payableAccountId,
            debit: '3.000',
            credit: '0.000',
            partyType: 'supplier',
            partyId: tenantA.supplierId,
          },
          {
            tenantId: tenantA.tenantId,
            journalEntryId: je.id,
            accountId: tenantA.payableAccountId,
            debit: '4.000',
            credit: '0.000',
            partyType: 'supplier',
            partyId: tenantA.supplierId,
          },
        ]).returning()

        const purchase = await seedPurchase(tenantA, {
          purchaseNo: 'PI-UNREC-JE-MULTI',
          total: '10.000',
          paidAmount: '7.000',
          status: 'partial',
        })

        const [ref1, ref2] = await db.insert(schema.paymentEntryReferences).values([
          {
            tenantId: tenantA.tenantId,
            paymentEntryId: null,
            sourceJeItemId: jeItem1.id,
            referenceType: 'purchase',
            referenceId: purchase.id,
            referenceNumber: purchase.purchaseNo,
            totalAmount: '10.000',
            outstandingAmount: '10.000',
            allocatedAmount: '3.000',
          },
          {
            tenantId: tenantA.tenantId,
            paymentEntryId: null,
            sourceJeItemId: jeItem2.id,
            referenceType: 'purchase',
            referenceId: purchase.id,
            referenceNumber: purchase.purchaseNo,
            totalAmount: '10.000',
            outstandingAmount: '7.000',
            allocatedAmount: '4.000',
          },
        ]).returning()

        await db.insert(schema.paymentLedger).values({
          tenantId: tenantA.tenantId,
          postingDate: POSTING_DATE,
          accountType: 'payable',
          accountId: tenantA.payableAccountId,
          partyType: 'supplier',
          partyId: tenantA.supplierId,
          voucherType: 'journal_entry',
          voucherId: je.id,
          againstVoucherType: 'purchase',
          againstVoucherId: purchase.id,
          amount: '-4.000',
        })

        const res1 = await readJson(await unreconcilePayments(postRequest(`${BASE_URL}/payment-reconciliation/unreconcile`, {
          paymentEntryReferenceIds: [ref1.id],
        })))

        expect(res1).toEqual({ status: 200, body: { success: true, unreconciled: 1 } })
        expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '4.000', status: 'partial' })
        const remainingRefs = await db.select().from(schema.paymentEntryReferences).where(eq(schema.paymentEntryReferences.tenantId, tenantA.tenantId))
        expect(remainingRefs).toHaveLength(1)
        expect(remainingRefs[0].id).toBe(ref2.id)
        const remainingLedgerAfterRef1 = await ledgerRowsFor(tenantA.tenantId)
        expect(remainingLedgerAfterRef1).toHaveLength(1)
        expect(remainingLedgerAfterRef1[0]).toMatchObject({ amount: '-4.000' })

        const res2 = await readJson(await unreconcilePayments(postRequest(`${BASE_URL}/payment-reconciliation/unreconcile`, {
          paymentEntryReferenceIds: [ref2.id],
        })))

        expect(res2).toEqual({ status: 200, body: { success: true, unreconciled: 1 } })
        expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '0.000', status: 'pending' })
        expect(await ledgerRowsFor(tenantA.tenantId)).toHaveLength(0)
      } finally {
        await db.delete(schema.paymentLedger).where(eq(schema.paymentLedger.tenantId, tenantA.tenantId))
        await db.delete(schema.paymentEntryReferences).where(eq(schema.paymentEntryReferences.tenantId, tenantA.tenantId))
        await db.delete(schema.journalEntryItems).where(eq(schema.journalEntryItems.journalEntryId, je.id))
        await db.delete(schema.journalEntries).where(eq(schema.journalEntries.id, je.id))
      }
    })

    it('sweeps extra orphan purchase payment_ledger rows on the last ref while preserving unallocated advances', async () => {
      const purchase = await seedPurchase(tenantA, {
        purchaseNo: 'PI-UNREC-ORPHAN-SWEEP',
        total: '10.000',
        paidAmount: '4.000',
        status: 'partial',
      })
      const pe = await seedPaymentEntry(tenantA, {
        entryNumber: 'PE-UNREC-ORPHAN-SWEEP',
        paidAmount: '10.000',
        totalAllocatedAmount: '4.000',
        unallocatedAmount: '6.000',
        status: 'submitted',
      })
      const lastRef = await seedReference(tenantA, {
        paymentEntryId: pe.id,
        purchaseId: purchase.id,
        purchaseNo: purchase.purchaseNo,
        totalAmount: '10.000',
        outstandingAmount: '10.000',
        allocatedAmount: '4.000',
      })
      await db.insert(schema.paymentLedger).values([
        {
          tenantId: tenantA.tenantId,
          postingDate: POSTING_DATE,
          accountType: 'payable',
          accountId: tenantA.payableAccountId,
          partyType: 'supplier',
          partyId: tenantA.supplierId,
          voucherType: 'payment_entry',
          voucherId: pe.id,
          againstVoucherType: 'purchase',
          againstVoucherId: purchase.id,
          amount: '-4.000',
        },
        {
          tenantId: tenantA.tenantId,
          postingDate: POSTING_DATE,
          accountType: 'payable',
          accountId: tenantA.payableAccountId,
          partyType: 'supplier',
          partyId: tenantA.supplierId,
          voucherType: 'payment_entry',
          voucherId: pe.id,
          againstVoucherType: 'purchase',
          againstVoucherId: purchase.id,
          amount: '-1.000',
        },
        {
          tenantId: tenantA.tenantId,
          postingDate: POSTING_DATE,
          accountType: 'payable',
          accountId: tenantA.payableAccountId,
          partyType: 'supplier',
          partyId: tenantA.supplierId,
          voucherType: 'payment_entry',
          voucherId: pe.id,
          againstVoucherType: null,
          againstVoucherId: null,
          amount: '-6.000',
        },
      ])

      const res = await readJson(await unreconcilePayments(postRequest(`${BASE_URL}/payment-reconciliation/unreconcile`, {
        paymentEntryReferenceIds: [lastRef.id],
      })))

      expect(res).toEqual({ status: 200, body: { success: true, unreconciled: 1 } })
      expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '0.000', status: 'pending' })
      expect(await entryRow(pe.id)).toMatchObject({ totalAllocatedAmount: '0.000', unallocatedAmount: '10.000' })
      expect(await db.select().from(schema.paymentEntryReferences).where(eq(schema.paymentEntryReferences.tenantId, tenantA.tenantId))).toHaveLength(0)
      const remainingLedger = await ledgerRowsFor(tenantA.tenantId)
      expect(remainingLedger).toHaveLength(1)
      expect(remainingLedger[0]).toMatchObject({
        amount: '-6.000',
        againstVoucherType: null,
        againstVoucherId: null,
      })
    })
  })

  describe('tenant B RLS isolation on write routes', () => {
    it('prevents tenant B from submitting, cancelling, reconciling, or unreconciling tenant A records', async () => {
      const purchaseA = await seedPurchase(tenantA, {
        purchaseNo: 'PI-A-ISO',
        total: '10.000',
        paidAmount: '0.000',
        status: 'pending',
      })
      const draftPeA = await seedPaymentEntry(tenantA, {
        entryNumber: 'PE-A-DRAFT',
        paidAmount: '5.000',
        totalAllocatedAmount: '5.000',
        unallocatedAmount: '0.000',
        status: 'draft',
      })
      await seedReference(tenantA, {
        paymentEntryId: draftPeA.id,
        purchaseId: purchaseA.id,
        purchaseNo: purchaseA.purchaseNo,
        totalAmount: '10.000',
        outstandingAmount: '10.000',
        allocatedAmount: '5.000',
      })
      const submittedPeA = await seedPaymentEntry(tenantA, {
        entryNumber: 'PE-A-SUB',
        paidAmount: '4.000',
        totalAllocatedAmount: '0.000',
        unallocatedAmount: '4.000',
        status: 'submitted',
      })
      expect((await reconcilePayments(postRequest(`${BASE_URL}/payment-reconciliation/reconcile`, {
        allocations: [{
          paymentEntryId: submittedPeA.id,
          referenceType: 'purchase',
          referenceId: purchaseA.id,
          referenceNumber: purchaseA.purchaseNo,
          allocatedAmount: '4.000',
        }],
      }))).status).toBe(200)
      const [refA] = await db.select().from(schema.paymentEntryReferences).where(and(
        eq(schema.paymentEntryReferences.tenantId, tenantA.tenantId),
        eq(schema.paymentEntryReferences.paymentEntryId, submittedPeA.id),
      ))

      // Switch to tenant B
      mockCompanySession = sessionFor(tenantB)

      const peB = await seedPaymentEntry(tenantB, {
        entryNumber: 'PE-B-SUB',
        paidAmount: '2.000',
        totalAllocatedAmount: '0.000',
        unallocatedAmount: '2.000',
        status: 'submitted',
      })

      expect((await submitPaymentEntry(
        postRequest(`${BASE_URL}/payment-entries/${draftPeA.id}/submit`),
        idParams(draftPeA.id),
      )).status).toBe(404)

      expect((await cancelPaymentEntry(
        postRequest(`${BASE_URL}/payment-entries/${submittedPeA.id}/cancel`, { cancellationReason: 'Cross tenant' }),
        idParams(submittedPeA.id),
      )).status).toBe(404)

      expect((await reconcilePayments(postRequest(`${BASE_URL}/payment-reconciliation/reconcile`, {
        allocations: [{
          paymentEntryId: peB.id,
          referenceType: 'purchase',
          referenceId: purchaseA.id,
          referenceNumber: purchaseA.purchaseNo,
          allocatedAmount: '2.000',
        }],
      }))).status).toBe(404)

      const unrecCross = await readJson(await unreconcilePayments(postRequest(`${BASE_URL}/payment-reconciliation/unreconcile`, {
        paymentEntryReferenceIds: [refA.id],
      })))
      expect(unrecCross).toEqual({ status: 200, body: { success: true, unreconciled: 0 } })

      // Verify tenant A's rows remain completely untouched
      expect(await purchaseRow(purchaseA.id)).toMatchObject({ paidAmount: '4.000', status: 'partial' })
      expect(await entryRow(draftPeA.id)).toMatchObject({ status: 'draft' })
      expect(await entryRow(submittedPeA.id)).toMatchObject({ status: 'submitted', unallocatedAmount: '0.000' })
      expect(await entryRow(peB.id)).toMatchObject({ unallocatedAmount: '2.000' })
    })

    it('returns 404 when tenant B submits a payment entry referencing tenant A purchase', async () => {
      const purchaseA = await seedPurchase(tenantA, {
        purchaseNo: 'PI-A-CROSS-REF',
        total: '10.000',
        paidAmount: '0.000',
        status: 'pending',
      })

      mockCompanySession = sessionFor(tenantB)
      const peB = await seedPaymentEntry(tenantB, {
        entryNumber: 'PE-B-CROSS-REF',
        paidAmount: '5.000',
        totalAllocatedAmount: '5.000',
        unallocatedAmount: '0.000',
        status: 'draft',
      })
      await seedReference(tenantB, {
        paymentEntryId: peB.id,
        purchaseId: purchaseA.id,
        purchaseNo: purchaseA.purchaseNo,
        totalAmount: '10.000',
        outstandingAmount: '10.000',
        allocatedAmount: '5.000',
      })

      const res = await readJson(await submitPaymentEntry(
        postRequest(`${BASE_URL}/payment-entries/${peB.id}/submit`),
        idParams(peB.id),
      ))

      expect(res.status).toBe(404)
      expect(await purchaseRow(purchaseA.id)).toMatchObject({ paidAmount: '0.000', status: 'pending' })
      expect(await entryRow(peB.id)).toMatchObject({ status: 'draft' })
      expect(await glRowsFor(tenantB.tenantId)).toHaveLength(0)
      expect(await ledgerRowsFor(tenantB.tenantId)).toHaveLength(0)
    })
  })

  describe('negative supplier returns', () => {
    it('omits negative and positive supplier returns from GET outstanding-invoices and payment-reconciliation while listing normal invoices', async () => {
      await seedPurchase(tenantA, {
        purchaseNo: 'PI-NEG-RET',
        total: '-10.000',
        paidAmount: '0.000',
        status: 'pending',
        isReturn: true,
      })
      await seedPurchase(tenantA, {
        purchaseNo: 'PI-POS-RET',
        total: '10.000',
        paidAmount: '0.000',
        status: 'pending',
        isReturn: true,
      })
      const normalInvoice = await seedPurchase(tenantA, {
        purchaseNo: 'PI-NORMAL-PAYABLE',
        total: '15.000',
        paidAmount: '0.000',
        status: 'pending',
        isReturn: false,
      })

      const queryA = `?partyType=supplier&partyId=${tenantA.supplierId}`
      const outA = await readJson(await listOutstandingInvoices(
        new NextRequest(`${BASE_URL}/payment-entries/outstanding-invoices${queryA}`),
      ))
      expect(outA.status).toBe(200)
      expect(outA.body).toEqual([
        expect.objectContaining({
          referenceType: 'purchase',
          referenceId: normalInvoice.id,
          referenceNumber: 'PI-NORMAL-PAYABLE',
          totalAmount: 15,
          outstandingAmount: 15,
        }),
      ])

      const recA = await readJson(await listReconciliation(
        new NextRequest(`${BASE_URL}/payment-reconciliation${queryA}`),
      ))
      expect(recA.status).toBe(200)
      expect(recA.body).toMatchObject({
        invoices: [
          expect.objectContaining({
            referenceType: 'purchase',
            referenceId: normalInvoice.id,
            referenceNumber: 'PI-NORMAL-PAYABLE',
            totalAmount: 15,
            outstandingAmount: 15,
          }),
        ],
      })
    })

    it('rejects POST /payment-entries/[id]/submit against a purchase return with PURCHASE_NOT_PAYABLE and zero writes', async () => {
      const ret = await seedPurchase(tenantA, {
        purchaseNo: 'PI-NEG-SUB-BLOCKED',
        total: '-10.000',
        paidAmount: '0.000',
        status: 'pending',
        isReturn: true,
      })
      const pe = await seedPaymentEntry(tenantA, {
        entryNumber: 'PE-NEG-SUB-BLOCKED',
        paidAmount: '4.000',
        totalAllocatedAmount: '4.000',
        unallocatedAmount: '0.000',
        status: 'draft',
      })
      await seedReference(tenantA, {
        paymentEntryId: pe.id,
        purchaseId: ret.id,
        purchaseNo: ret.purchaseNo,
        totalAmount: '-10.000',
        outstandingAmount: '-10.000',
        allocatedAmount: '4.000',
      })

      const res = await readJson(await submitPaymentEntry(
        postRequest(`${BASE_URL}/payment-entries/${pe.id}/submit`),
        idParams(pe.id),
      ))

      expect(res.status).toBe(400)
      expect(res.body).toMatchObject({ code: 'PURCHASE_NOT_PAYABLE' })
      expect(await glRowsFor(tenantA.tenantId)).toHaveLength(0)
      expect(await ledgerRowsFor(tenantA.tenantId)).toHaveLength(0)
      expect(await entryRow(pe.id)).toMatchObject({ status: 'draft' })
      expect(await purchaseRow(ret.id)).toMatchObject({ paidAmount: '0.000', status: 'pending' })
    })

    it('rejects POST /payment-reconciliation/reconcile against a purchase return with PURCHASE_NOT_PAYABLE and full rollback', async () => {
      const ret = await seedPurchase(tenantA, {
        purchaseNo: 'PI-NEG-REC-BLOCKED',
        total: '-10.000',
        paidAmount: '0.000',
        status: 'pending',
        isReturn: true,
      })
      const pe = await seedPaymentEntry(tenantA, {
        entryNumber: 'PE-NEG-REC-BLOCKED',
        paidAmount: '6.000',
        totalAllocatedAmount: '0.000',
        unallocatedAmount: '6.000',
        status: 'submitted',
      })

      const res = await readJson(await reconcilePayments(postRequest(`${BASE_URL}/payment-reconciliation/reconcile`, {
        allocations: [{
          paymentEntryId: pe.id,
          referenceType: 'purchase',
          referenceId: ret.id,
          referenceNumber: ret.purchaseNo,
          allocatedAmount: '4.000',
        }],
      })))

      expect(res.status).toBe(400)
      expect(res.body).toMatchObject({ code: 'PURCHASE_NOT_PAYABLE' })
      expect(await db.select().from(schema.paymentEntryReferences).where(eq(schema.paymentEntryReferences.tenantId, tenantA.tenantId))).toHaveLength(0)
      expect(await glRowsFor(tenantA.tenantId)).toHaveLength(0)
      expect(await ledgerRowsFor(tenantA.tenantId)).toHaveLength(0)
      expect(await entryRow(pe.id)).toMatchObject({ totalAllocatedAmount: '0.000', unallocatedAmount: '6.000' })
      expect(await purchaseRow(ret.id)).toMatchObject({ paidAmount: '0.000', status: 'pending' })
    })

    it('reverses legacy allocations on negative returns during cancel and unreconcile without breaking siblings or status', async () => {
      const retCancel = await seedPurchase(tenantA, {
        purchaseNo: 'PI-NEG-LEGACY-CANCEL',
        total: '-10.000',
        paidAmount: '4.000',
        status: 'partial',
        isReturn: true,
      })
      const peCancel = await seedPaymentEntry(tenantA, {
        entryNumber: 'PE-NEG-LEGACY-CANCEL',
        paidAmount: '2.000',
        totalAllocatedAmount: '2.000',
        unallocatedAmount: '0.000',
        status: 'submitted',
      })
      const peCancelSibling = await seedPaymentEntry(tenantA, {
        entryNumber: 'PE-NEG-LEGACY-CANCEL-SIB',
        paidAmount: '2.000',
        totalAllocatedAmount: '2.000',
        unallocatedAmount: '0.000',
        status: 'submitted',
      })
      await seedReference(tenantA, {
        paymentEntryId: peCancel.id,
        purchaseId: retCancel.id,
        purchaseNo: retCancel.purchaseNo,
        totalAmount: '-10.000',
        outstandingAmount: '-6.000',
        allocatedAmount: '2.000',
      })
      await seedReference(tenantA, {
        paymentEntryId: peCancelSibling.id,
        purchaseId: retCancel.id,
        purchaseNo: retCancel.purchaseNo,
        totalAmount: '-10.000',
        outstandingAmount: '-8.000',
        allocatedAmount: '2.000',
      })
      await db.insert(schema.paymentLedger).values([
        {
          tenantId: tenantA.tenantId,
          postingDate: POSTING_DATE,
          accountType: 'payable',
          accountId: tenantA.payableAccountId,
          partyType: 'supplier',
          partyId: tenantA.supplierId,
          voucherType: 'payment_entry',
          voucherId: peCancel.id,
          againstVoucherType: 'purchase',
          againstVoucherId: retCancel.id,
          amount: '-2.000',
        },
        {
          tenantId: tenantA.tenantId,
          postingDate: POSTING_DATE,
          accountType: 'payable',
          accountId: tenantA.payableAccountId,
          partyType: 'supplier',
          partyId: tenantA.supplierId,
          voucherType: 'payment_entry',
          voucherId: peCancelSibling.id,
          againstVoucherType: 'purchase',
          againstVoucherId: retCancel.id,
          amount: '-2.000',
        },
      ])

      const cancelRes = await readJson(await cancelPaymentEntry(
        postRequest(`${BASE_URL}/payment-entries/${peCancel.id}/cancel`, { cancellationReason: 'Legacy return cancel' }),
        idParams(peCancel.id),
      ))
      expect(cancelRes.status).toBe(200)
      expect(await purchaseRow(retCancel.id)).toMatchObject({ paidAmount: '-2.000', status: 'partial' })
      expect(await entryRow(peCancel.id)).toMatchObject({ status: 'cancelled' })
      const ledgerAfterCancel = await ledgerRowsFor(tenantA.tenantId)
      expect(ledgerAfterCancel).toHaveLength(1)
      expect(ledgerAfterCancel[0]).toMatchObject({ voucherId: peCancelSibling.id, amount: '-2.000' })

      const retUnrec = await seedPurchase(tenantA, {
        purchaseNo: 'PI-NEG-LEGACY-UNREC',
        total: '-10.000',
        paidAmount: '4.000',
        status: 'partial',
        isReturn: true,
      })
      const peUnrec = await seedPaymentEntry(tenantA, {
        entryNumber: 'PE-NEG-LEGACY-UNREC',
        paidAmount: '4.000',
        totalAllocatedAmount: '4.000',
        unallocatedAmount: '0.000',
        status: 'submitted',
      })
      const revRef = await seedReference(tenantA, {
        paymentEntryId: peUnrec.id,
        purchaseId: retUnrec.id,
        purchaseNo: retUnrec.purchaseNo,
        totalAmount: '-10.000',
        outstandingAmount: '-6.000',
        allocatedAmount: '2.000',
      })
      const siblingRef = await seedReference(tenantA, {
        paymentEntryId: peUnrec.id,
        purchaseId: retUnrec.id,
        purchaseNo: retUnrec.purchaseNo,
        totalAmount: '-10.000',
        outstandingAmount: '-8.000',
        allocatedAmount: '2.000',
      })
      await db.insert(schema.paymentLedger).values([
        {
          tenantId: tenantA.tenantId,
          postingDate: POSTING_DATE,
          accountType: 'payable',
          accountId: tenantA.payableAccountId,
          partyType: 'supplier',
          partyId: tenantA.supplierId,
          voucherType: 'payment_entry',
          voucherId: peUnrec.id,
          againstVoucherType: 'purchase',
          againstVoucherId: retUnrec.id,
          amount: '-2.000',
        },
        {
          tenantId: tenantA.tenantId,
          postingDate: POSTING_DATE,
          accountType: 'payable',
          accountId: tenantA.payableAccountId,
          partyType: 'supplier',
          partyId: tenantA.supplierId,
          voucherType: 'payment_entry',
          voucherId: peUnrec.id,
          againstVoucherType: 'purchase',
          againstVoucherId: retUnrec.id,
          amount: '-2.000',
        },
      ])

      const unrecRes = await readJson(await unreconcilePayments(postRequest(`${BASE_URL}/payment-reconciliation/unreconcile`, {
        paymentEntryReferenceIds: [revRef.id],
      })))
      expect(unrecRes).toEqual({ status: 200, body: { success: true, unreconciled: 1 } })
      expect(await purchaseRow(retUnrec.id)).toMatchObject({ paidAmount: '-2.000', status: 'partial' })
      expect(await entryRow(peUnrec.id)).toMatchObject({ totalAllocatedAmount: '2.000', unallocatedAmount: '2.000' })
      const unrecRefsLeft = await db.select().from(schema.paymentEntryReferences).where(and(
        eq(schema.paymentEntryReferences.tenantId, tenantA.tenantId),
        eq(schema.paymentEntryReferences.paymentEntryId, peUnrec.id),
      ))
      expect(unrecRefsLeft).toHaveLength(1)
      expect(unrecRefsLeft[0].id).toBe(siblingRef.id)
      const unrecLedgerLeft = await db.select().from(schema.paymentLedger).where(and(
        eq(schema.paymentLedger.tenantId, tenantA.tenantId),
        eq(schema.paymentLedger.voucherId, peUnrec.id),
      ))
      expect(unrecLedgerLeft).toHaveLength(1)
      expect(unrecLedgerLeft[0]).toMatchObject({ amount: '-2.000' })

      const cancelledReturn = await seedPurchase(tenantA, {
        purchaseNo: 'PI-NEG-LEGACY-CANCELLED',
        total: '-10.000',
        paidAmount: '4.000',
        status: 'cancelled',
        isReturn: true,
      })
      const peOnCancelled = await seedPaymentEntry(tenantA, {
        entryNumber: 'PE-NEG-ON-CANCELLED',
        paidAmount: '2.000',
        totalAllocatedAmount: '2.000',
        unallocatedAmount: '0.000',
        status: 'submitted',
      })
      await seedReference(tenantA, {
        paymentEntryId: peOnCancelled.id,
        purchaseId: cancelledReturn.id,
        purchaseNo: cancelledReturn.purchaseNo,
        totalAmount: '-10.000',
        outstandingAmount: '-6.000',
        allocatedAmount: '2.000',
      })
      const cancelOnCancelledRes = await readJson(await cancelPaymentEntry(
        postRequest(`${BASE_URL}/payment-entries/${peOnCancelled.id}/cancel`, { cancellationReason: 'Keep cancelled status' }),
        idParams(peOnCancelled.id),
      ))
      expect(cancelOnCancelledRes.status).toBe(200)
      expect(await purchaseRow(cancelledReturn.id)).toMatchObject({ paidAmount: '-2.000', status: 'cancelled' })

      const draftReturn = await seedPurchase(tenantA, {
        purchaseNo: 'PI-NEG-LEGACY-DRAFT',
        total: '-10.000',
        paidAmount: '4.000',
        status: 'draft',
        isReturn: true,
      })
      const peOnDraft = await seedPaymentEntry(tenantA, {
        entryNumber: 'PE-NEG-ON-DRAFT',
        paidAmount: '2.000',
        totalAllocatedAmount: '2.000',
        unallocatedAmount: '0.000',
        status: 'submitted',
      })
      const refOnDraft = await seedReference(tenantA, {
        paymentEntryId: peOnDraft.id,
        purchaseId: draftReturn.id,
        purchaseNo: draftReturn.purchaseNo,
        totalAmount: '-10.000',
        outstandingAmount: '-6.000',
        allocatedAmount: '2.000',
      })
      const unrecOnDraftRes = await readJson(await unreconcilePayments(postRequest(`${BASE_URL}/payment-reconciliation/unreconcile`, {
        paymentEntryReferenceIds: [refOnDraft.id],
      })))
      expect(unrecOnDraftRes).toEqual({ status: 200, body: { success: true, unreconciled: 1 } })
      expect(await purchaseRow(draftReturn.id)).toMatchObject({ paidAmount: '-2.000', status: 'draft' })
    })
  })

  describe('SAR (2-decimal) currency rounding and settlement', () => {
    beforeEach(() => {
      mockCompanySession = sessionFor(tenantC)
    })

    it('omits a 10.004 SAR purchase with 10.000 paid from outstanding-invoices and payment-reconciliation', async () => {
      await seedPurchase(tenantC, {
        purchaseNo: 'PI-SAR-SETTLED',
        total: '10.004',
        paidAmount: '10.000',
        status: 'partial',
      })

      const queryC = `?partyType=supplier&partyId=${tenantC.supplierId}`
      const outC = await readJson(await listOutstandingInvoices(
        new NextRequest(`${BASE_URL}/payment-entries/outstanding-invoices${queryC}`),
      ))
      expect(outC).toEqual({ status: 200, body: [] })

      const recC = await readJson(await listReconciliation(
        new NextRequest(`${BASE_URL}/payment-reconciliation${queryC}`),
      ))
      expect(recC).toMatchObject({ status: 200, body: { payments: [], invoices: [] } })
    })

    it('marks a 10.004 SAR purchase paid after submitting a 10.00 payment', async () => {
      const purchase = await seedPurchase(tenantC, {
        purchaseNo: 'PI-SAR-PAY',
        total: '10.004',
        paidAmount: '0.000',
        status: 'pending',
      })
      const pe = await seedPaymentEntry(tenantC, {
        entryNumber: 'PE-SAR-PAY',
        paidAmount: '10.00',
        totalAllocatedAmount: '10.00',
        unallocatedAmount: '0.00',
        status: 'draft',
      })
      await seedReference(tenantC, {
        paymentEntryId: pe.id,
        purchaseId: purchase.id,
        purchaseNo: purchase.purchaseNo,
        totalAmount: '10.004',
        outstandingAmount: '10.00',
        allocatedAmount: '10.00',
      })

      const res = await readJson(await submitPaymentEntry(
        postRequest(`${BASE_URL}/payment-entries/${pe.id}/submit`),
        idParams(pe.id),
      ))

      expect(res.status).toBe(200)
      expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '10.000', status: 'paid' })
    })

    it('reverses exact 1.005 when cancelling a historic 1.005 SAR payment allocation', async () => {
      const purchase = await seedPurchase(tenantC, {
        purchaseNo: 'PI-SAR-HIST',
        total: '10.000',
        paidAmount: '5.000',
        status: 'partial',
      })
      const pe = await seedPaymentEntry(tenantC, {
        entryNumber: 'PE-SAR-HIST',
        paidAmount: '1.005',
        totalAllocatedAmount: '1.005',
        unallocatedAmount: '0.000',
        status: 'submitted',
      })
      await seedReference(tenantC, {
        paymentEntryId: pe.id,
        purchaseId: purchase.id,
        purchaseNo: purchase.purchaseNo,
        totalAmount: '10.000',
        outstandingAmount: '10.000',
        allocatedAmount: '1.005',
      })

      const res = await readJson(await cancelPaymentEntry(
        postRequest(`${BASE_URL}/payment-entries/${pe.id}/cancel`, { cancellationReason: 'Historic SAR reversal' }),
        idParams(pe.id),
      ))

      expect(res.status).toBe(200)
      expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '3.995', status: 'partial' })
      expect(await entryRow(pe.id)).toMatchObject({ status: 'cancelled' })
    })

    it('rounds SAR purchases per row in getPurchaseBySupplier SQL (10.006 - 10.004 = 0.01)', async () => {
      await seedPurchase(tenantC, {
        purchaseNo: 'PI-SAR-SUPPLIER-ROUND',
        total: '10.006',
        paidAmount: '10.004',
        status: 'partial',
      })

      const dayMs = 86_400_000
      const fromDate = new Date(Date.now() - dayMs).toISOString().slice(0, 10)
      const toDate = new Date(Date.now() + dayMs).toISOString().slice(0, 10)

      const rows = await getPurchaseBySupplier(db, tenantC.tenantId, { fromDate, toDate }, 'SAR', COMPANY_SCOPE)
      expect(rows).toEqual([
        expect.objectContaining({
          supplierId: tenantC.supplierId,
          outstanding: 0.01,
        }),
      ])
    })

    it('matches and deletes historic 3-decimal SAR payment_ledger rows (-1.005 and -2.005) on unreconcile', async () => {
      const purchase = await seedPurchase(tenantC, {
        purchaseNo: 'PI-SAR-HIST-UNREC',
        total: '10.000',
        paidAmount: '3.020',
        status: 'partial',
      })
      const pe = await seedPaymentEntry(tenantC, {
        entryNumber: 'PE-SAR-HIST-UNREC',
        paidAmount: '3.010',
        totalAllocatedAmount: '3.010',
        unallocatedAmount: '0.000',
        status: 'submitted',
      })
      const ref1 = await seedReference(tenantC, {
        paymentEntryId: pe.id,
        purchaseId: purchase.id,
        purchaseNo: purchase.purchaseNo,
        totalAmount: '10.000',
        outstandingAmount: '10.000',
        allocatedAmount: '1.005',
      })
      const ref2 = await seedReference(tenantC, {
        paymentEntryId: pe.id,
        purchaseId: purchase.id,
        purchaseNo: purchase.purchaseNo,
        totalAmount: '10.000',
        outstandingAmount: '8.990',
        allocatedAmount: '2.005',
      })
      await db.insert(schema.paymentLedger).values([
        {
          tenantId: tenantC.tenantId,
          postingDate: POSTING_DATE,
          accountType: 'payable',
          accountId: tenantC.payableAccountId,
          partyType: 'supplier',
          partyId: tenantC.supplierId,
          voucherType: 'payment_entry',
          voucherId: pe.id,
          againstVoucherType: 'purchase',
          againstVoucherId: purchase.id,
          amount: '-1.005',
        },
        {
          tenantId: tenantC.tenantId,
          postingDate: POSTING_DATE,
          accountType: 'payable',
          accountId: tenantC.payableAccountId,
          partyType: 'supplier',
          partyId: tenantC.supplierId,
          voucherType: 'payment_entry',
          voucherId: pe.id,
          againstVoucherType: 'purchase',
          againstVoucherId: purchase.id,
          amount: '-2.005',
        },
      ])

      const unrec1Res = await readJson(await unreconcilePayments(postRequest(`${BASE_URL}/payment-reconciliation/unreconcile`, {
        paymentEntryReferenceIds: [ref1.id],
      })))
      expect(unrec1Res).toEqual({ status: 200, body: { success: true, unreconciled: 1 } })
      const ledgerAfterRef1 = await ledgerRowsFor(tenantC.tenantId)
      expect(ledgerAfterRef1).toHaveLength(1)
      expect(ledgerAfterRef1[0]).toMatchObject({ amount: '-2.005' })
      expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '2.015', status: 'partial' })
      expect(await entryRow(pe.id)).toMatchObject({ totalAllocatedAmount: '2.005', unallocatedAmount: '1.005' })

      const unrec2Res = await readJson(await unreconcilePayments(postRequest(`${BASE_URL}/payment-reconciliation/unreconcile`, {
        paymentEntryReferenceIds: [ref2.id],
      })))
      expect(unrec2Res).toEqual({ status: 200, body: { success: true, unreconciled: 1 } })
      expect(await ledgerRowsFor(tenantC.tenantId)).toHaveLength(0)
      expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '0.010', status: 'partial' })
      expect(await entryRow(pe.id)).toMatchObject({ totalAllocatedAmount: '0.000', unallocatedAmount: '3.010' })
    })

    it('preserves the rounded sibling payment_ledger row (-1.010) when unreconciling a historic 1.005 SAR ref', async () => {
      const purchase = await seedPurchase(tenantC, {
        purchaseNo: 'PI-SAR-MIXED-UNREC',
        total: '10.000',
        paidAmount: '2.020',
        status: 'partial',
      })
      const pe = await seedPaymentEntry(tenantC, {
        entryNumber: 'PE-SAR-MIXED-UNREC',
        paidAmount: '2.015',
        totalAllocatedAmount: '2.015',
        unallocatedAmount: '0.000',
        status: 'submitted',
      })
      const ref1 = await seedReference(tenantC, {
        paymentEntryId: pe.id,
        purchaseId: purchase.id,
        purchaseNo: purchase.purchaseNo,
        totalAmount: '10.000',
        outstandingAmount: '10.000',
        allocatedAmount: '1.005',
      })
      const ref2 = await seedReference(tenantC, {
        paymentEntryId: pe.id,
        purchaseId: purchase.id,
        purchaseNo: purchase.purchaseNo,
        totalAmount: '10.000',
        outstandingAmount: '8.990',
        allocatedAmount: '1.010',
      })
      await db.insert(schema.paymentLedger).values([
        {
          tenantId: tenantC.tenantId,
          postingDate: POSTING_DATE,
          accountType: 'payable',
          accountId: tenantC.payableAccountId,
          partyType: 'supplier',
          partyId: tenantC.supplierId,
          voucherType: 'payment_entry',
          voucherId: pe.id,
          againstVoucherType: 'purchase',
          againstVoucherId: purchase.id,
          amount: '-1.005',
        },
        {
          tenantId: tenantC.tenantId,
          postingDate: POSTING_DATE,
          accountType: 'payable',
          accountId: tenantC.payableAccountId,
          partyType: 'supplier',
          partyId: tenantC.supplierId,
          voucherType: 'payment_entry',
          voucherId: pe.id,
          againstVoucherType: 'purchase',
          againstVoucherId: purchase.id,
          amount: '-1.010',
        },
      ])

      const unrec1Res = await readJson(await unreconcilePayments(postRequest(`${BASE_URL}/payment-reconciliation/unreconcile`, {
        paymentEntryReferenceIds: [ref1.id],
      })))
      expect(unrec1Res).toEqual({ status: 200, body: { success: true, unreconciled: 1 } })
      const ledgerAfterRef1 = await ledgerRowsFor(tenantC.tenantId)
      expect(ledgerAfterRef1).toHaveLength(1)
      expect(ledgerAfterRef1[0]).toMatchObject({ amount: '-1.010' })
      expect(await entryRow(pe.id)).toMatchObject({ totalAllocatedAmount: '1.010', unallocatedAmount: '1.005' })

      const unrec2Res = await readJson(await unreconcilePayments(postRequest(`${BASE_URL}/payment-reconciliation/unreconcile`, {
        paymentEntryReferenceIds: [ref2.id],
      })))
      expect(unrec2Res).toEqual({ status: 200, body: { success: true, unreconciled: 1 } })
      expect(await ledgerRowsFor(tenantC.tenantId)).toHaveLength(0)
      expect(await entryRow(pe.id)).toMatchObject({ totalAllocatedAmount: '0.000', unallocatedAmount: '2.015' })
    })

    it('preserves the sibling rounded payment_ledger row (-1.010) when unreconciling a 1.010 SAR ref without a ledger row', async () => {
      const purchase = await seedPurchase(tenantC, {
        purchaseNo: 'PI-SAR-MIXED-NO-LEDGER',
        total: '10.000',
        paidAmount: '2.020',
        status: 'partial',
      })
      const pe = await seedPaymentEntry(tenantC, {
        entryNumber: 'PE-SAR-MIXED-NO-LEDGER',
        paidAmount: '2.015',
        totalAllocatedAmount: '2.015',
        unallocatedAmount: '0.000',
        status: 'submitted',
      })
      const ref1 = await seedReference(tenantC, {
        paymentEntryId: pe.id,
        purchaseId: purchase.id,
        purchaseNo: purchase.purchaseNo,
        totalAmount: '10.000',
        outstandingAmount: '10.000',
        allocatedAmount: '1.010',
      })
      const ref2 = await seedReference(tenantC, {
        paymentEntryId: pe.id,
        purchaseId: purchase.id,
        purchaseNo: purchase.purchaseNo,
        totalAmount: '10.000',
        outstandingAmount: '8.990',
        allocatedAmount: '1.005',
      })
      await db.insert(schema.paymentLedger).values([
        {
          tenantId: tenantC.tenantId,
          postingDate: POSTING_DATE,
          accountType: 'payable',
          accountId: tenantC.payableAccountId,
          partyType: 'supplier',
          partyId: tenantC.supplierId,
          voucherType: 'payment_entry',
          voucherId: pe.id,
          againstVoucherType: 'purchase',
          againstVoucherId: purchase.id,
          amount: '-1.010',
        },
      ])

      const unrec1Res = await readJson(await unreconcilePayments(postRequest(`${BASE_URL}/payment-reconciliation/unreconcile`, {
        paymentEntryReferenceIds: [ref1.id],
      })))
      expect(unrec1Res).toEqual({ status: 200, body: { success: true, unreconciled: 1 } })
      const ledgerAfterRef1 = await ledgerRowsFor(tenantC.tenantId)
      expect(ledgerAfterRef1).toHaveLength(1)
      expect(ledgerAfterRef1[0]).toMatchObject({ amount: '-1.010' })
      expect(await entryRow(pe.id)).toMatchObject({ totalAllocatedAmount: '1.005', unallocatedAmount: '1.010' })

      const unrec2Res = await readJson(await unreconcilePayments(postRequest(`${BASE_URL}/payment-reconciliation/unreconcile`, {
        paymentEntryReferenceIds: [ref2.id],
      })))
      expect(unrec2Res).toEqual({ status: 200, body: { success: true, unreconciled: 1 } })
      expect(await ledgerRowsFor(tenantC.tenantId)).toHaveLength(0)
      expect(await entryRow(pe.id)).toMatchObject({ totalAllocatedAmount: '0.000', unallocatedAmount: '2.015' })
    })

    it('reverses summed historic SAR allocations (1.005 + 2.005 = 3.010) on cancel without double-rounding', async () => {
      const purchase = await seedPurchase(tenantC, {
        purchaseNo: 'PI-SAR-HIST-MULTI-CANCEL',
        total: '10.000',
        paidAmount: '4.010',
        status: 'partial',
      })
      const pe = await seedPaymentEntry(tenantC, {
        entryNumber: 'PE-SAR-HIST-MULTI-CANCEL',
        paidAmount: '3.010',
        totalAllocatedAmount: '3.010',
        unallocatedAmount: '0.000',
        status: 'submitted',
      })
      await seedReference(tenantC, {
        paymentEntryId: pe.id,
        purchaseId: purchase.id,
        purchaseNo: purchase.purchaseNo,
        totalAmount: '10.000',
        outstandingAmount: '10.000',
        allocatedAmount: '1.005',
      })
      await seedReference(tenantC, {
        paymentEntryId: pe.id,
        purchaseId: purchase.id,
        purchaseNo: purchase.purchaseNo,
        totalAmount: '10.000',
        outstandingAmount: '8.990',
        allocatedAmount: '2.005',
      })

      const res = await readJson(await cancelPaymentEntry(
        postRequest(`${BASE_URL}/payment-entries/${pe.id}/cancel`, { cancellationReason: 'Historic multi-ref SAR reversal' }),
        idParams(pe.id),
      ))

      expect(res.status).toBe(200)
      expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '1.000', status: 'partial' })
    })

    it('preserves the exact sibling payment_ledger row (-1.005) when unreconciling a 1.010 SAR ref', async () => {
      const purchase = await seedPurchase(tenantC, {
        purchaseNo: 'PI-SAR-SIBLING-EXACT-1005',
        total: '10.000',
        paidAmount: '2.015',
        status: 'partial',
      })
      const pe = await seedPaymentEntry(tenantC, {
        entryNumber: 'PE-SAR-SIBLING-EXACT-1005',
        paidAmount: '2.015',
        totalAllocatedAmount: '2.015',
        unallocatedAmount: '0.000',
        status: 'submitted',
      })
      const ref1 = await seedReference(tenantC, {
        paymentEntryId: pe.id,
        purchaseId: purchase.id,
        purchaseNo: purchase.purchaseNo,
        totalAmount: '10.000',
        outstandingAmount: '10.000',
        allocatedAmount: '1.010',
      })
      const ref2 = await seedReference(tenantC, {
        paymentEntryId: pe.id,
        purchaseId: purchase.id,
        purchaseNo: purchase.purchaseNo,
        totalAmount: '10.000',
        outstandingAmount: '8.990',
        allocatedAmount: '1.005',
      })
      await db.insert(schema.paymentLedger).values([
        {
          tenantId: tenantC.tenantId,
          postingDate: POSTING_DATE,
          accountType: 'payable',
          accountId: tenantC.payableAccountId,
          partyType: 'supplier',
          partyId: tenantC.supplierId,
          voucherType: 'payment_entry',
          voucherId: pe.id,
          againstVoucherType: 'purchase',
          againstVoucherId: purchase.id,
          amount: '-1.010',
        },
        {
          tenantId: tenantC.tenantId,
          postingDate: POSTING_DATE,
          accountType: 'payable',
          accountId: tenantC.payableAccountId,
          partyType: 'supplier',
          partyId: tenantC.supplierId,
          voucherType: 'payment_entry',
          voucherId: pe.id,
          againstVoucherType: 'purchase',
          againstVoucherId: purchase.id,
          amount: '-1.005',
        },
      ])

      const unrec1Res = await readJson(await unreconcilePayments(postRequest(`${BASE_URL}/payment-reconciliation/unreconcile`, {
        paymentEntryReferenceIds: [ref1.id],
      })))
      expect(unrec1Res).toEqual({ status: 200, body: { success: true, unreconciled: 1 } })
      const ledgerAfterRef1 = await ledgerRowsFor(tenantC.tenantId)
      expect(ledgerAfterRef1).toHaveLength(1)
      expect(ledgerAfterRef1[0]).toMatchObject({ amount: '-1.005' })
      expect(await entryRow(pe.id)).toMatchObject({ totalAllocatedAmount: '1.005', unallocatedAmount: '1.010' })

      const unrec2Res = await readJson(await unreconcilePayments(postRequest(`${BASE_URL}/payment-reconciliation/unreconcile`, {
        paymentEntryReferenceIds: [ref2.id],
      })))
      expect(unrec2Res).toEqual({ status: 200, body: { success: true, unreconciled: 1 } })
      expect(await ledgerRowsFor(tenantC.tenantId)).toHaveLength(0)
      expect(await entryRow(pe.id)).toMatchObject({ totalAllocatedAmount: '0.000', unallocatedAmount: '2.015' })
    })

    it('matches cancel when unreconciling historic SAR allocations (1.005 then 2.005) from 4.010', async () => {
      const purchase = await seedPurchase(tenantC, {
        purchaseNo: 'PI-SAR-HIST-MULTI-UNREC',
        total: '10.000',
        paidAmount: '4.010',
        status: 'partial',
      })
      const pe = await seedPaymentEntry(tenantC, {
        entryNumber: 'PE-SAR-HIST-MULTI-UNREC',
        paidAmount: '3.010',
        totalAllocatedAmount: '3.010',
        unallocatedAmount: '0.000',
        status: 'submitted',
      })
      const ref1 = await seedReference(tenantC, {
        paymentEntryId: pe.id,
        purchaseId: purchase.id,
        purchaseNo: purchase.purchaseNo,
        totalAmount: '10.000',
        outstandingAmount: '10.000',
        allocatedAmount: '1.005',
      })
      const ref2 = await seedReference(tenantC, {
        paymentEntryId: pe.id,
        purchaseId: purchase.id,
        purchaseNo: purchase.purchaseNo,
        totalAmount: '10.000',
        outstandingAmount: '8.990',
        allocatedAmount: '2.005',
      })

      const unrec1Res = await readJson(await unreconcilePayments(postRequest(`${BASE_URL}/payment-reconciliation/unreconcile`, {
        paymentEntryReferenceIds: [ref1.id],
      })))
      expect(unrec1Res).toEqual({ status: 200, body: { success: true, unreconciled: 1 } })
      expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '3.005', status: 'partial' })

      const unrec2Res = await readJson(await unreconcilePayments(postRequest(`${BASE_URL}/payment-reconciliation/unreconcile`, {
        paymentEntryReferenceIds: [ref2.id],
      })))
      expect(unrec2Res).toEqual({ status: 200, body: { success: true, unreconciled: 1 } })
      expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '1.000', status: 'partial' })
    })

    it('matches full cancel and full unreconcile on mixed path unreconcile(1.005) then cancel(2.005) from 4.010', async () => {
      const purchase = await seedPurchase(tenantC, {
        purchaseNo: 'PI-SAR-HIST-MIXED-PATH',
        total: '10.000',
        paidAmount: '4.010',
        status: 'partial',
      })
      const pe = await seedPaymentEntry(tenantC, {
        entryNumber: 'PE-SAR-HIST-MIXED-PATH',
        paidAmount: '3.010',
        totalAllocatedAmount: '3.010',
        unallocatedAmount: '0.000',
        status: 'submitted',
      })
      const ref1 = await seedReference(tenantC, {
        paymentEntryId: pe.id,
        purchaseId: purchase.id,
        purchaseNo: purchase.purchaseNo,
        totalAmount: '10.000',
        outstandingAmount: '10.000',
        allocatedAmount: '1.005',
      })
      await seedReference(tenantC, {
        paymentEntryId: pe.id,
        purchaseId: purchase.id,
        purchaseNo: purchase.purchaseNo,
        totalAmount: '10.000',
        outstandingAmount: '8.990',
        allocatedAmount: '2.005',
      })

      const unrec1Res = await readJson(await unreconcilePayments(postRequest(`${BASE_URL}/payment-reconciliation/unreconcile`, {
        paymentEntryReferenceIds: [ref1.id],
      })))
      expect(unrec1Res).toEqual({ status: 200, body: { success: true, unreconciled: 1 } })
      expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '3.005', status: 'partial' })
      expect(await entryRow(pe.id)).toMatchObject({ totalAllocatedAmount: '2.005', unallocatedAmount: '1.005' })

      const cancelRes = await readJson(await cancelPaymentEntry(
        postRequest(`${BASE_URL}/payment-entries/${pe.id}/cancel`, { cancellationReason: 'Mixed path SAR reversal' }),
        idParams(pe.id),
      ))
      expect(cancelRes.status).toBe(200)
      expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '1.000', status: 'partial' })
    })

    it('preserves historic 1.005 paidAmount across SAR reconcile(1.00) and unreconcile back to 0.000 pending', async () => {
      const purchase = await seedPurchase(tenantC, {
        purchaseNo: 'PI-SAR-HIST-ROUNDTRIP',
        total: '10.000',
        paidAmount: '1.005',
        status: 'partial',
      })
      const pe1 = await seedPaymentEntry(tenantC, {
        entryNumber: 'PE-SAR-HIST-RT-1',
        paidAmount: '1.005',
        totalAllocatedAmount: '1.005',
        unallocatedAmount: '0.000',
        status: 'submitted',
      })
      const ref1 = await seedReference(tenantC, {
        paymentEntryId: pe1.id,
        purchaseId: purchase.id,
        purchaseNo: purchase.purchaseNo,
        totalAmount: '10.000',
        outstandingAmount: '10.000',
        allocatedAmount: '1.005',
      })
      const pe2 = await seedPaymentEntry(tenantC, {
        entryNumber: 'PE-SAR-HIST-RT-2',
        paidAmount: '1.000',
        totalAllocatedAmount: '0.000',
        unallocatedAmount: '1.000',
        status: 'submitted',
      })

      const recRes = await readJson(await reconcilePayments(postRequest(`${BASE_URL}/payment-reconciliation/reconcile`, {
        allocations: [{
          paymentEntryId: pe2.id,
          referenceType: 'purchase',
          referenceId: purchase.id,
          referenceNumber: purchase.purchaseNo,
          allocatedAmount: '1.00',
        }],
      })))
      expect(recRes).toEqual({ status: 200, body: { success: true, reconciled: 1 } })
      expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '2.005', status: 'partial' })

      const [ref2] = await db.select().from(schema.paymentEntryReferences).where(and(
        eq(schema.paymentEntryReferences.tenantId, tenantC.tenantId),
        eq(schema.paymentEntryReferences.paymentEntryId, pe2.id),
      ))
      expect(ref2).toBeDefined()

      const unrec2Res = await readJson(await unreconcilePayments(postRequest(`${BASE_URL}/payment-reconciliation/unreconcile`, {
        paymentEntryReferenceIds: [ref2.id],
      })))
      expect(unrec2Res).toEqual({ status: 200, body: { success: true, unreconciled: 1 } })
      expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '1.005', status: 'partial' })

      const unrec1Res = await readJson(await unreconcilePayments(postRequest(`${BASE_URL}/payment-reconciliation/unreconcile`, {
        paymentEntryReferenceIds: [ref1.id],
      })))
      expect(unrec1Res).toEqual({ status: 200, body: { success: true, unreconciled: 1 } })
      expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '0.000', status: 'pending' })
    })

    it('rejects submitting a historic SAR draft PE with 1.005 purchase allocation with MONEY_INPUT and zero writes', async () => {
      const purchase = await seedPurchase(tenantC, {
        purchaseNo: 'PI-SAR-SUB-REJECT-1005',
        total: '10.000',
        paidAmount: '0.000',
        status: 'pending',
      })
      const pe = await seedPaymentEntry(tenantC, {
        entryNumber: 'PE-SAR-SUB-REJECT-1005',
        paidAmount: '1.005',
        totalAllocatedAmount: '1.005',
        unallocatedAmount: '0.000',
        status: 'draft',
      })
      await seedReference(tenantC, {
        paymentEntryId: pe.id,
        purchaseId: purchase.id,
        purchaseNo: purchase.purchaseNo,
        totalAmount: '10.000',
        outstandingAmount: '10.000',
        allocatedAmount: '1.005',
      })

      const glCountBefore = (await glRowsFor(tenantC.tenantId)).length
      const ledgerCountBefore = (await ledgerRowsFor(tenantC.tenantId)).length
      const submitRes = await readJson(await submitPaymentEntry(
        postRequest(`${BASE_URL}/payment-entries/${pe.id}/submit`),
        idParams(pe.id),
      ))
      expect(submitRes.status).toBe(400)
      expect(submitRes.body).toMatchObject({ code: 'MONEY_INPUT' })
      expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '0.000', status: 'pending' })
      expect(await entryRow(pe.id)).toMatchObject({ status: 'draft' })
      expect(await glRowsFor(tenantC.tenantId)).toHaveLength(glCountBefore)
      expect(await ledgerRowsFor(tenantC.tenantId)).toHaveLength(ledgerCountBefore)
    })

    it('rejects submitting a historic SAR draft PE with 1.004 purchase allocation before any invoice or ledger drift', async () => {
      const purchase = await seedPurchase(tenantC, {
        purchaseNo: 'PI-SAR-SUB-REJECT-1004',
        total: '2.000',
        paidAmount: '0.000',
        status: 'pending',
      })
      const pe = await seedPaymentEntry(tenantC, {
        entryNumber: 'PE-SAR-SUB-REJECT-1004',
        paidAmount: '1.004',
        totalAllocatedAmount: '1.004',
        unallocatedAmount: '0.000',
        status: 'draft',
      })
      await seedReference(tenantC, {
        paymentEntryId: pe.id,
        purchaseId: purchase.id,
        purchaseNo: purchase.purchaseNo,
        totalAmount: '2.000',
        outstandingAmount: '2.000',
        allocatedAmount: '1.004',
      })

      const glCountBefore = (await glRowsFor(tenantC.tenantId)).length
      const ledgerCountBefore = (await ledgerRowsFor(tenantC.tenantId)).length
      const submitRes = await readJson(await submitPaymentEntry(
        postRequest(`${BASE_URL}/payment-entries/${pe.id}/submit`),
        idParams(pe.id),
      ))
      expect(submitRes.status).toBe(400)
      expect(submitRes.body).toMatchObject({ code: 'MONEY_INPUT' })
      expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '0.000', status: 'pending' })
      expect(await entryRow(pe.id)).toMatchObject({ status: 'draft' })
      expect(await glRowsFor(tenantC.tenantId)).toHaveLength(glCountBefore)
      expect(await ledgerRowsFor(tenantC.tenantId)).toHaveLength(ledgerCountBefore)
    })

    it('keeps valid SAR purchase submit (1.000) exact across purchase, payment_ledger, unreconcile, and cancel on a historic 1.005 purchase', async () => {
      const purchase = await seedPurchase(tenantC, {
        purchaseNo: 'PI-SAR-SUB-VALID-1000',
        total: '10.000',
        paidAmount: '1.005',
        status: 'partial',
      })
      const pe1 = await seedPaymentEntry(tenantC, {
        entryNumber: 'PE-SAR-SUB-VALID-1000-1',
        paidAmount: '1.000',
        totalAllocatedAmount: '1.000',
        unallocatedAmount: '0.000',
        status: 'draft',
      })
      const ref1 = await seedReference(tenantC, {
        paymentEntryId: pe1.id,
        purchaseId: purchase.id,
        purchaseNo: purchase.purchaseNo,
        totalAmount: '10.000',
        outstandingAmount: '8.990',
        allocatedAmount: '1.000',
      })

      const submit1Res = await readJson(await submitPaymentEntry(
        postRequest(`${BASE_URL}/payment-entries/${pe1.id}/submit`),
        idParams(pe1.id),
      ))
      expect(submit1Res.status).toBe(200)
      expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '2.005', status: 'partial' })
      expect(await ledgerRowsFor(tenantC.tenantId)).toEqual(expect.arrayContaining([
        expect.objectContaining({
          voucherId: pe1.id,
          againstVoucherId: purchase.id,
          amount: '-1.000',
        }),
      ]))

      const unrecRes = await readJson(await unreconcilePayments(postRequest(`${BASE_URL}/payment-reconciliation/unreconcile`, {
        paymentEntryReferenceIds: [ref1.id],
      })))
      expect(unrecRes).toEqual({ status: 200, body: { success: true, unreconciled: 1 } })
      expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '1.005', status: 'partial' })

      const pe2 = await seedPaymentEntry(tenantC, {
        entryNumber: 'PE-SAR-SUB-VALID-1000-2',
        paidAmount: '1.000',
        totalAllocatedAmount: '1.000',
        unallocatedAmount: '0.000',
        status: 'draft',
      })
      await seedReference(tenantC, {
        paymentEntryId: pe2.id,
        purchaseId: purchase.id,
        purchaseNo: purchase.purchaseNo,
        totalAmount: '10.000',
        outstandingAmount: '8.990',
        allocatedAmount: '1.000',
      })

      const submit2Res = await readJson(await submitPaymentEntry(
        postRequest(`${BASE_URL}/payment-entries/${pe2.id}/submit`),
        idParams(pe2.id),
      ))
      expect(submit2Res.status).toBe(200)
      expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '2.005', status: 'partial' })

      const cancelRes = await readJson(await cancelPaymentEntry(
        postRequest(`${BASE_URL}/payment-entries/${pe2.id}/cancel`, { cancellationReason: 'Valid 1.000 SAR cancel on historic 1.005 purchase' }),
        idParams(pe2.id),
      ))
      expect(cancelRes.status).toBe(200)
      expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '1.005', status: 'partial' })
    })
  })

  describe('GET /api/purchases status filter alignment', () => {
    it('aligns KWD ?status=paid|partial with purchasePaymentState', async () => {
      mockCompanySession = sessionFor(tenantA)
      const kwdPartial = await seedPurchase(tenantA, {
        purchaseNo: 'PI-KWD-LIST-PARTIAL',
        total: '10.000',
        paidAmount: '9.999',
        status: 'paid',
      })
      const kwdSettled = await seedPurchase(tenantA, {
        purchaseNo: 'PI-KWD-LIST-SETTLED',
        total: '10.000',
        paidAmount: '10.000',
        status: 'paid',
      })

      const paidRes = await readJson(await listPurchases(
        new NextRequest('http://localhost/api/purchases?status=paid'),
      ))
      expect(paidRes).toMatchObject({
        status: 200,
        body: {
          data: [expect.objectContaining({ id: kwdSettled.id, purchaseNo: 'PI-KWD-LIST-SETTLED' })],
          pagination: { total: 1 },
        },
      })

      const partialRes = await readJson(await listPurchases(
        new NextRequest('http://localhost/api/purchases?status=partial'),
      ))
      expect(partialRes).toMatchObject({
        status: 200,
        body: {
          data: [expect.objectContaining({ id: kwdPartial.id, purchaseNo: 'PI-KWD-LIST-PARTIAL' })],
          pagination: { total: 1 },
        },
      })
    })

    it('aligns SAR ?status=paid|partial with purchasePaymentState', async () => {
      mockCompanySession = sessionFor(tenantC)
      const sarSettled = await seedPurchase(tenantC, {
        purchaseNo: 'PI-SAR-LIST-SETTLED',
        total: '10.004',
        paidAmount: '10.000',
        status: 'paid',
      })
      const sarPartial = await seedPurchase(tenantC, {
        purchaseNo: 'PI-SAR-LIST-PARTIAL',
        total: '10.006',
        paidAmount: '10.004',
        status: 'paid',
      })

      const paidRes = await readJson(await listPurchases(
        new NextRequest('http://localhost/api/purchases?status=paid'),
      ))
      expect(paidRes).toMatchObject({
        status: 200,
        body: {
          data: [expect.objectContaining({ id: sarSettled.id, purchaseNo: 'PI-SAR-LIST-SETTLED' })],
          pagination: { total: 1 },
        },
      })

      const partialRes = await readJson(await listPurchases(
        new NextRequest('http://localhost/api/purchases?status=partial'),
      ))
      expect(partialRes).toMatchObject({
        status: 200,
        body: {
          data: [expect.objectContaining({ id: sarPartial.id, purchaseNo: 'PI-SAR-LIST-PARTIAL' })],
          pagination: { total: 1 },
        },
      })
    })

    it('aligns KWD negative return ?status=paid|partial with purchasePaymentState', async () => {
      mockCompanySession = sessionFor(tenantA)
      const returnPartial = await seedPurchase(tenantA, {
        purchaseNo: 'PI-KWD-RET-LIST-PARTIAL',
        total: '-10.000',
        paidAmount: '-9.999',
        status: 'paid',
        isReturn: true,
      })
      const returnSettled = await seedPurchase(tenantA, {
        purchaseNo: 'PI-KWD-RET-LIST-SETTLED',
        total: '-10.000',
        paidAmount: '-10.000',
        status: 'paid',
        isReturn: true,
      })

      const partialRes = await readJson(await listPurchases(
        new NextRequest('http://localhost/api/purchases?status=partial'),
      ))
      expect(partialRes).toMatchObject({
        status: 200,
        body: {
          data: [expect.objectContaining({ id: returnPartial.id, purchaseNo: 'PI-KWD-RET-LIST-PARTIAL' })],
          pagination: { total: 1 },
        },
      })

      const paidRes = await readJson(await listPurchases(
        new NextRequest('http://localhost/api/purchases?status=paid'),
      ))
      expect(paidRes).toMatchObject({
        status: 200,
        body: {
          data: [expect.objectContaining({ id: returnSettled.id, purchaseNo: 'PI-KWD-RET-LIST-SETTLED' })],
          pagination: { total: 1 },
        },
      })
    })
  })

  describe('W02 supplier reconciliation eligibility', () => {
    async function reconcileW02(allocations: Array<Record<string, unknown>>, key: string) {
      return readJson(await reconcilePayments(new NextRequest(BASE_URL + '/payment-reconciliation/reconcile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
        body: JSON.stringify({ allocations }),
      })))
    }

    async function supplierOffers(tenant: SeededTenant) {
      const response = await listReconciliation(new NextRequest(
        BASE_URL + '/payment-reconciliation?partyType=supplier&partyId=' + tenant.supplierId,
      ))
      expect(response.status).toBe(200)
      return await response.json() as {
        payments: Array<{ id: string; sourceType: string; unallocatedAmount: string }>
        invoices: Array<{ referenceId: string; outstandingAmount: number }>
      }
    }

    async function supplierState(tenantId: string) {
      const references = await db.select().from(schema.paymentEntryReferences)
        .where(eq(schema.paymentEntryReferences.tenantId, tenantId)).orderBy(schema.paymentEntryReferences.id)
      const ledger = await db.select().from(schema.paymentLedger)
        .where(eq(schema.paymentLedger.tenantId, tenantId)).orderBy(schema.paymentLedger.id)
      const gl = await db.select().from(schema.glEntries)
        .where(eq(schema.glEntries.tenantId, tenantId)).orderBy(schema.glEntries.id)
      const suppliers = await db.select({ id: schema.suppliers.id, balance: schema.suppliers.balance }).from(schema.suppliers)
        .where(eq(schema.suppliers.tenantId, tenantId)).orderBy(schema.suppliers.id)
      return { references, ledger, gl, suppliers }
    }

    it('does not list or consume a draft or reversed supplier journal, and uses the posted debit item', async () => {
      const tenant = tenantA
      const target = await seedPurchase(tenant, {
        purchaseNo: 'PI-W02-REVERSED', total: '10.000', paidAmount: '0.000', status: 'pending',
      })
      const good = await seedPaymentEntry(tenant, {
        entryNumber: 'PE-W02-REVERSED-CONTROL', paidAmount: '10.000', unallocatedAmount: '10.000',
        totalAllocatedAmount: '0.000', status: 'submitted',
      })
      const [journal] = await db.insert(schema.journalEntries).values({
        tenantId: tenant.tenantId, entryNumber: 'JE-W02-REVERSE-LIVE', postingDate: POSTING_DATE,
        totalDebit: '10.000', totalCredit: '10.000', status: 'draft', fiscalYearId: tenant.fiscalYearId,
        createdBy: tenant.userId,
      }).returning()
      const items = await db.insert(schema.journalEntryItems).values([
        { tenantId: tenant.tenantId, journalEntryId: journal.id, accountId: tenant.payableAccountId,
          debit: '10.000', credit: '0.000', partyType: 'supplier', partyId: tenant.supplierId },
        { tenantId: tenant.tenantId, journalEntryId: journal.id, accountId: tenant.bankAccountId,
          debit: '0.000', credit: '10.000' },
      ]).returning()
      const partyLine = items.find(item => item.accountId === tenant.payableAccountId)!
      const bankLine = items.find(item => item.accountId === tenant.bankAccountId)!
      const allocation = { referenceType: 'purchase', referenceId: target.id, referenceNumber: target.purchaseNo }
      const goodLine = { ...allocation, paymentEntryId: good.id, allocatedAmount: '4.000' }
      const journalLine = { ...allocation, sourceJeItemId: partyLine.id, allocatedAmount: '6.000' }
      const key = randomUUID()
      const effects = async () => ({
        ...await supplierState(tenant.tenantId), source: await entryRow(good.id), target: await purchaseRow(target.id),
      })
      const isSuggested = async () => (await supplierOffers(tenant)).payments.some(payment => payment.id === partyLine.id)
      const broadcast = jest.requireMock('@/lib/websocket/broadcast').logAndBroadcast as jest.Mock

      expect(await isSuggested()).toBe(false)
      const draft = await effects()
      const draftQuiet = broadcast.mock.calls.length
      expect(await reconcileW02([goodLine, journalLine], key)).toEqual({
        status: 400, body: { error: 'Journal entry source is not posted' },
      })
      expect(await effects()).toEqual(draft)
      expect(broadcast.mock.calls).toHaveLength(draftQuiet)

      const posted = await readJson(await submitW02PurchaseJournal(
        postRequest(BASE_URL + '/journal-entries/' + journal.id + '/submit'), idParams(journal.id),
      ))
      expect(posted.status).toBe(200)
      const offers = await supplierOffers(tenant)
      expect(offers.payments).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: good.id, sourceType: 'payment_entry', unallocatedAmount: '10.000' }),
        expect.objectContaining({ id: partyLine.id, sourceType: 'journal_entry_item', unallocatedAmount: '10.000' }),
      ]))
      expect(offers.payments.some(payment => [bankLine.id, journal.id].includes(payment.id))).toBe(false)
      expect(offers.invoices).toEqual(expect.arrayContaining([
        expect.objectContaining({ referenceId: target.id, outstandingAmount: 10 }),
      ]))

      const cancelled = await readJson(await cancelW02PurchaseJournal(
        postRequest(BASE_URL + '/journal-entries/' + journal.id + '/cancel', { cancellationReason: 'W02 reversal' }),
        idParams(journal.id),
      ))
      expect(cancelled).toMatchObject({ status: 200, body: { status: 'cancelled' } })
      expect(await isSuggested()).toBe(false)
      const reversed = await effects()
      expect(reversed.gl.filter(row => row.voucherId === journal.id)).toEqual(expect.arrayContaining([
        expect.objectContaining({ accountId: tenant.payableAccountId, voucherNumber: journal.entryNumber,
          voucherType: 'journal_entry', partyType: 'supplier', partyId: tenant.supplierId, debit: '10.000', credit: '0.000' }),
        expect.objectContaining({ accountId: tenant.bankAccountId, voucherNumber: journal.entryNumber,
          voucherType: 'journal_entry', debit: '0.000', credit: '10.000' }),
        expect.objectContaining({ accountId: tenant.payableAccountId, voucherNumber: 'REV-' + journal.entryNumber,
          voucherType: 'journal_entry', partyType: 'supplier', partyId: tenant.supplierId, debit: '0.000', credit: '10.000' }),
        expect.objectContaining({ accountId: tenant.bankAccountId, voucherNumber: 'REV-' + journal.entryNumber,
          voucherType: 'journal_entry', debit: '10.000', credit: '0.000' }),
      ]))
      expect(reversed.gl.filter(row => row.voucherId === journal.id)).toHaveLength(4)
      const reversedQuiet = broadcast.mock.calls.length
      expect(await reconcileW02([goodLine, journalLine], key)).toEqual({
        status: 400, body: { error: 'Journal entry source is not posted' },
      })
      expect(await effects()).toEqual(reversed)
      expect(broadcast.mock.calls).toHaveLength(reversedQuiet)
      expect(await reconcileW02([{ ...goodLine, allocatedAmount: '10.000' }], key)).toEqual({
        status: 200, body: { success: true, reconciled: 1 },
      })
      const settled = await effects()
      expect(settled.gl).toEqual(reversed.gl)
      expect(settled.target).toMatchObject({ paidAmount: '10.000', status: 'paid' })
      expect(settled.source).toMatchObject({ unallocatedAmount: '0.000', totalAllocatedAmount: '10.000' })
      expect(settled.ledger).toEqual([expect.objectContaining({
        tenantId: tenant.tenantId, accountId: tenant.payableAccountId, partyId: tenant.supplierId,
        voucherType: 'payment_entry', voucherId: good.id, againstVoucherType: 'purchase',
        againstVoucherId: target.id, amount: '-10.000',
      })])
    })

    it('refuses missing, draft, cancelled, different supplier and foreign-currency tenant sources without a posting', async () => {
      const tenant = tenantA
      const target = await seedPurchase(tenant, {
        purchaseNo: 'PI-W02-IDENTITY', total: '10.000', paidAmount: '0.000', status: 'pending',
      })
      const [other] = await db.insert(schema.suppliers).values({
        tenantId: tenant.tenantId, name: 'W02 different supplier',
      }).returning()
      const pe = (owner: SeededTenant, name: string, status: 'draft' | 'submitted' | 'cancelled') => seedPaymentEntry(owner, {
        entryNumber: name, paidAmount: '10.000', totalAllocatedAmount: '0.000', unallocatedAmount: '10.000', status,
      })
      const valid = await pe(tenant, 'PE-W02-ELIGIBLE', 'submitted')
      const draft = await pe(tenant, 'PE-W02-DRAFT', 'draft')
      const cancelled = await pe(tenant, 'PE-W02-CANCELLED', 'cancelled')
      const wrongParty = await pe({ ...tenant, supplierId: other.id }, 'PE-W02-WRONG-SUPPLIER', 'submitted')
      const foreign = await pe(tenantC, 'PE-W02-SAR', 'submitted')
      const sourceIds = [valid.id, draft.id, cancelled.id, wrongParty.id, foreign.id]
      const offers = await supplierOffers(tenant)
      expect(offers.payments.map(row => row.id)).toEqual([valid.id])
      const effects = async () => ({
        kwd: await supplierState(tenant.tenantId), sar: await supplierState(tenantC.tenantId),
        sources: await Promise.all(sourceIds.map(entryRow)), target: await purchaseRow(target.id),
      })
      const before = await effects()
      const broadcast = jest.requireMock('@/lib/websocket/broadcast').logAndBroadcast as jest.Mock
      const quiet = broadcast.mock.calls.length
      const key = randomUUID()
      const allocation = { referenceType: 'purchase', referenceId: target.id, allocatedAmount: '1.000' }

      for (const sourceId of [randomUUID(), draft.id, cancelled.id, foreign.id]) {
        expect(await reconcileW02([{ ...allocation, paymentEntryId: sourceId }], key)).toEqual({
          status: 400, body: { error: 'Payment entry source is not posted' },
        })
        expect(await effects()).toEqual(before)
        expect(broadcast.mock.calls).toHaveLength(quiet)
      }
      expect(await reconcileW02([{ ...allocation, paymentEntryId: wrongParty.id }], key)).toEqual({
        status: 400, body: { error: 'Purchase does not belong to the selected supplier' },
      })
      expect(await reconcileW02([{ ...allocation, paymentEntryId: valid.id, referenceId: randomUUID() }], key))
        .toMatchObject({ status: 404 })
      expect(await effects()).toEqual(before)
      expect(broadcast.mock.calls).toHaveLength(quiet)

      expect(await reconcileW02([{ ...allocation, paymentEntryId: valid.id }], key)).toEqual({
        status: 200, body: { success: true, reconciled: 1 },
      })
      expect(await entryRow(valid.id)).toMatchObject({ unallocatedAmount: '9.000', totalAllocatedAmount: '1.000' })
      expect(await purchaseRow(target.id)).toMatchObject({ paidAmount: '1.000', status: 'partial' })
      expect(await supplierState(tenantC.tenantId)).toEqual(before.sar)
      expect((await supplierState(tenant.tenantId)).gl).toEqual(before.kwd.gl)
    })


    it('rolls back both purchase allocations when the second ledger insert fails, then retries once', async () => {
      const tenant = tenantA
      const [first, second] = await Promise.all(['FIRST', 'SECOND'].map(suffix => seedPurchase(tenant, {
        purchaseNo: 'PI-W02-DB-FAULT-' + suffix, total: '10.000', paidAmount: '0.000', status: 'pending',
      })))
      const source = await seedPaymentEntry(tenant, {
        entryNumber: 'PE-W02-DB-FAULT', paidAmount: '10.000', unallocatedAmount: '10.000',
        totalAllocatedAmount: '0.000', status: 'submitted',
      })
      const key = randomUUID()
      const effects = async () => ({
        ...await supplierState(tenant.tenantId),
        source: await entryRow(source.id),
        targets: await Promise.all([purchaseRow(first.id), purchaseRow(second.id)]),
      })
      const broadcast = jest.requireMock('@/lib/websocket/broadcast').logAndBroadcast as jest.Mock
      const quiet = broadcast.mock.calls.length
      const before = await effects()
      const allocations = [first, second].map((purchase, index) => ({
        paymentEntryId: source.id, referenceType: 'purchase', referenceId: purchase.id,
        referenceNumber: purchase.purchaseNo, allocatedAmount: index === 0 ? '4.000' : '6.000',
      }))
      // Valid request. The fault fires only when the second target's payment ledger row
      // is written, after both source/reference and purchase-header mutations.
      await pglite.exec("alter table payment_ledger add constraint w02_injected_second_ledger_failure " +
        "check (against_voucher_id is distinct from '" + second.id + "'::uuid) not valid")
      try {
        await expect(reconcileW02(allocations, key)).rejects.toMatchObject({
          cause: { code: '23514', constraint: 'w02_injected_second_ledger_failure' },
        })
        expect(await effects()).toEqual(before)
        expect(broadcast.mock.calls).toHaveLength(quiet)
      } finally {
        await pglite.exec('alter table payment_ledger drop constraint w02_injected_second_ledger_failure')
      }

      expect(await reconcileW02(allocations, key)).toEqual({ status: 200, body: { success: true, reconciled: 2 } })
      const after = await effects()
      expect(after.source).toMatchObject({ unallocatedAmount: '0.000', totalAllocatedAmount: '10.000' })
      expect(after.targets).toMatchObject([
        { paidAmount: '4.000', status: 'partial' },
        { paidAmount: '6.000', status: 'partial' },
      ])
      expect(after.references).toHaveLength(2)
      expect(after.ledger).toHaveLength(2)
      expect(after.ledger).toEqual(expect.arrayContaining([
        expect.objectContaining({ accountId: tenant.payableAccountId, partyId: tenant.supplierId, voucherId: source.id,
          againstVoucherType: 'purchase', againstVoucherId: first.id, amount: '-4.000' }),
        expect.objectContaining({ accountId: tenant.payableAccountId, partyId: tenant.supplierId, voucherId: source.id,
          againstVoucherType: 'purchase', againstVoucherId: second.id, amount: '-6.000' }),
      ]))
      expect(after.gl).toEqual(before.gl)
      expect(after.suppliers).toEqual(before.suppliers)
      const replayQuiet = broadcast.mock.calls.length
      expect((await reconcileW02(allocations, key)).status).toBe(200)
      expect(await effects()).toEqual(after)
      expect(broadcast.mock.calls).toHaveLength(replayQuiet)
    })

    it('refuses a scoped accounting manager before allocating a company-wide source', async () => {
      const tenant = tenantA
      const [otherBranch] = await db.insert(schema.branches).values({
        tenantId: tenant.tenantId, activityId: tenant.activityId, name: 'W02 scope', code: 'W02-SCOPE',
        isActive: true, isDefault: false,
      }).returning()
      const [manager] = await db.insert(schema.users).values({
        tenantId: tenant.tenantId, email: 'w02-manager@fixture.test', passwordHash: 'fixture',
        fullName: 'W02 scoped accounts manager', role: 'accounts_manager', accessMode: 'scoped', isActive: true,
      }).returning()
      await db.insert(schema.userScopes).values({
        tenantId: tenant.tenantId, userId: manager.id, branchId: otherBranch.id,
      })
      const purchase = await seedPurchase(tenant, {
        purchaseNo: 'PI-W02-SCOPED', total: '10.000', paidAmount: '0.000', status: 'pending',
      })
      const source = await seedPaymentEntry(tenant, {
        entryNumber: 'PE-W02-SCOPED', paidAmount: '10.000', unallocatedAmount: '10.000',
        totalAllocatedAmount: '0.000', status: 'submitted',
      })
      const before = await supplierState(tenant.tenantId)
      const broadcast = jest.requireMock('@/lib/websocket/broadcast').logAndBroadcast as jest.Mock
      const quiet = broadcast.mock.calls.length
      mockCompanySession = { user: {
        ...sessionFor(tenant).user, id: manager.id, email: manager.email, role: 'accounts_manager', isOwner: false,
      } }
      const result = await reconcileW02([{
        paymentEntryId: source.id, referenceType: 'purchase', referenceId: purchase.id, allocatedAmount: '4.000',
      }], randomUUID())
      expect(result).toMatchObject({ status: 403, body: { reason: 'COMPANY_SCOPE_REQUIRED' } })
      expect(await supplierState(tenant.tenantId)).toEqual(before)
      expect(await entryRow(source.id)).toMatchObject({ unallocatedAmount: '10.000', totalAllocatedAmount: '0.000' })
      expect(await purchaseRow(purchase.id)).toMatchObject({ paidAmount: '0.000', status: 'pending' })
      expect(broadcast.mock.calls).toHaveLength(quiet)
    })
  })


})
