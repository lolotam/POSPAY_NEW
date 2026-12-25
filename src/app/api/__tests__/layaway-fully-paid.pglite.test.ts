/** @jest-environment node */

/**
 * The layaway that is paid in full (station QA, P1).
 *
 * The status `fully_paid` was a dead end: the route of the payments wrote it,
 * and nothing could be done with a layaway that carried it. It is now a real
 * step of the life of a layaway:
 *
 *   - it can be completed, like a layaway that is paid in full in one go;
 *   - it can be cancelled, and the money goes back to the credit of the
 *     customer, never to the drawer of a shift;
 *   - it cannot be forfeited: the customer has paid everything, so there is
 *     nothing for the store to keep.
 */

import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { subMoney } from '@/lib/money'

let pglite: PGliteType

jest.mock('@/lib/db/pool', () => {
  const makePool = () => {
    const pool = pgliteAsPool(pglite)
    return {
      ...pool,
      query: async (
        q: string | { text: string; values?: unknown[]; rowMode?: 'array' },
        v?: unknown[],
      ) => (await pool.connect()).query(q, v),
    }
  }
  return {
    getSharedPool: makePool,
    getTenantPool: makePool,
    closeSharedPool: jest.fn(),
  }
})

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/audit/realtime-hooks', () => ({
  auditSaleIntegrity: jest.fn(),
}))

import { authWithCompany } from '@/lib/auth'
import { closeAllPools, db } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import * as schema from '@/lib/db/schema'
import { POST as completeLayaway } from '@/app/api/layaways/[id]/complete/route'
import { POST as forfeitLayaway } from '@/app/api/layaways/[id]/forfeit/route'
import { POST as addLayawayPayment } from '@/app/api/layaways/[id]/payments/route'
import { DELETE as deleteLayaway, PUT as updateLayaway } from '@/app/api/layaways/[id]/route'
import { POST as createLayaway } from '@/app/api/layaways/route'

const mockAuthWithCompany = authWithCompany as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const ACTIVITY_ID = '11111111-1111-4111-8111-111111111112'
const BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const WAREHOUSE_ID = '33333333-3333-4333-8333-333333333333'
const CUSTOMER_ID = '66666666-6666-4666-8666-666666666666'
const ITEM_ID = '77777777-7777-4777-8777-777777777771'
/** An item whose tax template adds a VAT of 10% to the price. */
const TAXED_ITEM_ID = '77777777-7777-4777-8777-777777777773'
const TAX_TEMPLATE_ID = '99999999-9999-4999-8999-999999999999'

/** The amount the customer paid, and the amount that goes back to the credit. */
const PAID = '10.000'

function buildSession() {
  return {
    user: {
      id: USER_ID,
      accountId: null,
      email: 'owner@example.com',
      name: 'Owner',
      role: 'owner',
      tenantId: TENANT_ID,
      tenantSlug: 'layaway-store',
      tenantName: 'Layaway Store',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

function postRequest(url: string, body?: unknown): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

function putRequest(url: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function deleteRequest(url: string): NextRequest {
  return new NextRequest(url, { method: 'DELETE' })
}

/** A layaway that is paid in full: the customer owes nothing. */
async function seedFullyPaidLayaway(): Promise<string> {
  const layawayId = randomUUID()
  await db.insert(schema.layaways).values({
    id: layawayId,
    tenantId: TENANT_ID,
    layawayNo: 'LW-FULL-001',
    customerId: CUSTOMER_ID,
    subtotal: PAID,
    taxAmount: '0.000',
    total: PAID,
    depositAmount: '5.000',
    paidAmount: PAID,
    balanceDue: '0.000',
    status: 'fully_paid',
    createdBy: USER_ID,
  })
  await db.insert(schema.layawayItems).values({
    tenantId: TENANT_ID,
    layawayId,
    itemId: ITEM_ID,
    itemName: 'Layaway Item',
    quantity: '1.000',
    unitPrice: PAID,
    total: PAID,
  })
  await db.insert(schema.layawayPayments).values({
    tenantId: TENANT_ID,
    layawayId,
    amount: PAID,
    paymentMethod: 'cash',
    receivedBy: USER_ID,
  })
  return layawayId
}

/**
 * A layaway that was written before the rule of the paid-in-full status
 * existed: the row says 'active' while the customer has paid the whole
 * total. The rule reads the amounts, so this layaway is paid in full.
 */
async function seedActiveButPaidLayaway(): Promise<string> {
  const layawayId = randomUUID()
  await db.insert(schema.layaways).values({
    id: layawayId,
    tenantId: TENANT_ID,
    layawayNo: 'LW-OLD-001',
    customerId: CUSTOMER_ID,
    subtotal: PAID,
    taxAmount: '0.000',
    total: PAID,
    depositAmount: '0.000',
    paidAmount: PAID,
    balanceDue: '0.000',
    status: 'active',
    createdBy: USER_ID,
  })
  await db.insert(schema.layawayItems).values({
    tenantId: TENANT_ID,
    layawayId,
    itemId: ITEM_ID,
    itemName: 'Layaway Item',
    quantity: '1.000',
    unitPrice: PAID,
    total: PAID,
  })
  return layawayId
}

/** A layaway that owes its whole total. */
async function seedUnpaidLayaway(): Promise<string> {
  const layawayId = randomUUID()
  await db.insert(schema.layaways).values({
    id: layawayId,
    tenantId: TENANT_ID,
    layawayNo: 'LW-OPEN-001',
    customerId: CUSTOMER_ID,
    subtotal: PAID,
    taxAmount: '0.000',
    total: PAID,
    depositAmount: '0.000',
    paidAmount: '0.000',
    balanceDue: PAID,
    status: 'active',
    createdBy: USER_ID,
  })
  await db.insert(schema.layawayItems).values({
    tenantId: TENANT_ID,
    layawayId,
    itemId: ITEM_ID,
    itemName: 'Layaway Item',
    quantity: '1.000',
    unitPrice: PAID,
    total: PAID,
  })
  return layawayId
}

/**
 * A layaway whose row says `fully_paid` while the customer still owes
 * money: the row is stale, the amounts are the truth. The rule of the
 * paid-in-full status reads the amounts, so this layaway is NOT paid in
 * full: it takes a payment, and it is not completed.
 */
async function seedStaleFullyPaidLayaway(due: string): Promise<string> {
  const layawayId = randomUUID()
  const paid = subMoney(PAID, due, 'KWD')
  await db.insert(schema.layaways).values({
    id: layawayId,
    tenantId: TENANT_ID,
    layawayNo: `LW-STALE-${due}`,
    customerId: CUSTOMER_ID,
    subtotal: PAID,
    taxAmount: '0.000',
    total: PAID,
    depositAmount: paid,
    paidAmount: paid,
    balanceDue: due,
    status: 'fully_paid',
    createdBy: USER_ID,
  })
  await db.insert(schema.layawayItems).values({
    tenantId: TENANT_ID,
    layawayId,
    itemId: ITEM_ID,
    itemName: 'Layaway Item',
    quantity: '1.000',
    unitPrice: PAID,
    total: PAID,
  })
  return layawayId
}

/**
 * An item whose tax template adds a VAT of 10% to the price: the total
 * of a layaway of this item is 11.000, whatever the request says about
 * the tax.
 */
async function seedTaxedItem() {
  await db.delete(schema.taxTemplateItems).where(eq(schema.taxTemplateItems.taxTemplateId, TAX_TEMPLATE_ID))
  await db.delete(schema.taxTemplates).where(eq(schema.taxTemplates.id, TAX_TEMPLATE_ID))
  await db.delete(schema.items).where(eq(schema.items.id, TAXED_ITEM_ID))
  await db.insert(schema.taxTemplates).values({
    id: TAX_TEMPLATE_ID,
    tenantId: TENANT_ID,
    name: 'VAT 10%',
    isActive: true,
  })
  await db.insert(schema.taxTemplateItems).values({
    tenantId: TENANT_ID,
    taxTemplateId: TAX_TEMPLATE_ID,
    taxName: 'VAT',
    rate: '10.00',
    includedInPrice: false,
  })
  await db.insert(schema.items).values({
    id: TAXED_ITEM_ID,
    tenantId: TENANT_ID,
    name: 'Taxed Item',
    sellingPrice: '10.000',
    costPrice: '4.000',
    trackStock: false,
    trackSerialNumbers: false,
    taxTemplateId: TAX_TEMPLATE_ID,
  })
}

async function layawayRow(layawayId: string) {
  const [layaway] = await db
    .select()
    .from(schema.layaways)
    .where(eq(schema.layaways.id, layawayId))
  return layaway
}

describe('the layaway that is paid in full (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    process.env.DATABASE_APP_ROLE = 'app_user'
    pglite = await createMigratedPglite()
    __resetAppRoleCheckForTests()

    await db.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Layaway Store',
      slug: 'layaway-store',
      email: 'owner@example.com',
      currency: 'KWD',
      businessType: 'retail',
    })
    await db.insert(schema.activities).values({
      id: ACTIVITY_ID,
      tenantId: TENANT_ID,
      name: 'Main',
      businessType: 'retail',
      isDefault: true,
      isActive: true,
    })
    await db.insert(schema.branches).values({
      id: BRANCH_ID,
      tenantId: TENANT_ID,
      activityId: ACTIVITY_ID,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
      isActive: true,
    })
    await db.insert(schema.users).values({
      id: USER_ID,
      tenantId: TENANT_ID,
      email: 'owner@example.com',
      passwordHash: 'h',
      fullName: 'Owner',
      role: 'owner',
      accessMode: 'company',
      isActive: true,
    })
    await db.insert(schema.warehouses).values({
      id: WAREHOUSE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
      isActive: true,
    })
    await db.insert(schema.customers).values({
      id: CUSTOMER_ID,
      tenantId: TENANT_ID,
      name: 'Layaway Customer',
      balance: '0.000',
    })
    await db.insert(schema.items).values({
      id: ITEM_ID,
      tenantId: TENANT_ID,
      name: 'Layaway Item',
      sellingPrice: PAID,
      costPrice: '4.000',
      trackStock: false,
      trackSerialNumbers: false,
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    await closeAllPools()
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockAuthWithCompany.mockResolvedValue(buildSession())
    await db.delete(schema.glEntries)
    await db.delete(schema.activityLogs)
    await db.delete(schema.documentCounters)
    await db.delete(schema.customerCreditTransactions)
    await db.delete(schema.layawayPayments)
    await db.delete(schema.layawayItems)
    await db.delete(schema.layaways)
    await db.delete(schema.payments)
    await db.delete(schema.saleItems)
    await db.delete(schema.sales)
    await db.update(schema.customers).set({ balance: '0.000' }).where(eq(schema.customers.id, CUSTOMER_ID))
    await db.update(schema.tenants).set({ currency: 'KWD' }).where(eq(schema.tenants.id, TENANT_ID))
  })

  it('completes a layaway that is paid in full', async () => {
    const layawayId = await seedFullyPaidLayaway()

    const response = await completeLayaway(
      postRequest(`http://localhost/api/layaways/${layawayId}/complete`),
      { params: Promise.resolve({ id: layawayId }) },
    )

    expect(response?.status).toBe(200)
    const body = await response?.json()
    expect(body.layaway.status).toBe('completed')

    const layaway = await layawayRow(layawayId)
    expect(layaway.status).toBe('completed')

    // The layaway became a sale: the goods leave the stock of the company.
    const sales = await db.select().from(schema.sales).where(eq(schema.sales.id, body.sale.id))
    expect(sales).toHaveLength(1)
    expect(sales[0].invoiceNo).toBeTruthy()
  })

  it('cancels a layaway that is paid in full and pays the money back to the credit of the customer', async () => {
    const layawayId = await seedFullyPaidLayaway()

    const response = await updateLayaway(
      putRequest(`http://localhost/api/layaways/${layawayId}`, {
        status: 'cancelled',
        cancellationReason: 'The customer changed their mind',
      }),
      { params: Promise.resolve({ id: layawayId }) },
    )

    expect(response?.status).toBe(200)

    const layaway = await layawayRow(layawayId)
    expect(layaway.status).toBe('cancelled')

    // The money goes back to the credit of the customer, and to nowhere else:
    // the store credit of a customer is not money of a drawer.
    const [customer] = await db
      .select()
      .from(schema.customers)
      .where(eq(schema.customers.id, CUSTOMER_ID))
    expect(customer.balance).toBe(PAID)

    const credits = await db
      .select()
      .from(schema.customerCreditTransactions)
      .where(eq(schema.customerCreditTransactions.referenceId, layawayId))
    expect(credits).toHaveLength(1)
    expect(credits[0].type).toBe('refund')
    expect(credits[0].amount).toBe(PAID)
    expect(credits[0].referenceType).toBe('layaway')

    // No receipt of a drawer was written for the refund.
    const payments = await db
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.saleId, layawayId))
    expect(payments).toHaveLength(0)
  })

  it('refuses the forfeit of a layaway that is paid in full', async () => {
    const layawayId = await seedFullyPaidLayaway()

    const response = await forfeitLayaway(
      postRequest(`http://localhost/api/layaways/${layawayId}/forfeit`, {
        refundPercentage: 100,
        refundToCredit: true,
        reason: 'The customer did not come back',
      }),
      { params: Promise.resolve({ id: layawayId }) },
    )

    expect(response?.status).toBe(400)
    const body = await response?.json()
    expect(body.code).toBe('LAYAWAY_FULLY_PAID_CANNOT_FORFEIT')

    // Nothing happened: the layaway is still paid in full.
    const layaway = await layawayRow(layawayId)
    expect(layaway.status).toBe('fully_paid')

    const credits = await db
      .select()
      .from(schema.customerCreditTransactions)
      .where(eq(schema.customerCreditTransactions.referenceId, layawayId))
    expect(credits).toHaveLength(0)
  })
  it('writes a layaway whose deposit is the whole total as paid in full', async () => {
    const response = await createLayaway(
      postRequest('http://localhost/api/layaways', {
        customerId: CUSTOMER_ID,
        items: [{ itemId: ITEM_ID, itemName: 'Layaway Item', quantity: 1, unitPrice: 10 }],
        depositAmount: 10,
        taxAmount: 0,
      }),
    )

    expect(response?.status).toBe(200)
    const body = await response?.json()
    // The rule of the paid-in-full status: the deposit that is the whole
    // total pays the layaway in full.
    expect(body.status).toBe('fully_paid')

    const layaway = await layawayRow(body.id)
    expect(layaway.status).toBe('fully_paid')
    expect(layaway.paidAmount).toBe('10.000')
    expect(layaway.balanceDue).toBe('0.000')
  })

  it('keeps a layaway active when a payment leaves 0.010 KWD due', async () => {
    const layawayId = await seedUnpaidLayaway()

    const response = await addLayawayPayment(
      postRequest(`http://localhost/api/layaways/${layawayId}/payments`, {
        amount: 9.99,
        paymentMethod: 'cash',
      }),
      { params: Promise.resolve({ id: layawayId }) },
    )

    expect(response?.status).toBe(200)
    const body = await response?.json()
    // A layaway that is short of a thousandth of a dinar is not paid in
    // full: the tolerance of a cent is gone.
    expect(body.layawayStatus).toBe('active')
    expect(body.remaining).toBe('0.010')

    const layaway = await layawayRow(layawayId)
    expect(layaway.status).toBe('active')
    expect(layaway.balanceDue).toBe('0.010')
  })

  it('refuses the forfeit of a layaway that says active but is paid in full', async () => {
    const layawayId = await seedActiveButPaidLayaway()

    const response = await forfeitLayaway(
      postRequest(`http://localhost/api/layaways/${layawayId}/forfeit`, {
        refundPercentage: 100,
        refundToCredit: true,
        reason: 'The customer did not come back',
      }),
      { params: Promise.resolve({ id: layawayId }) },
    )

    expect(response?.status).toBe(400)
    const body = await response?.json()
    expect(body.code).toBe('LAYAWAY_FULLY_PAID_CANNOT_FORFEIT')

    // Nothing happened: the layaway is still open and still paid in full.
    const layaway = await layawayRow(layawayId)
    expect(layaway.status).toBe('active')

    const credits = await db
      .select()
      .from(schema.customerCreditTransactions)
      .where(eq(schema.customerCreditTransactions.referenceId, layawayId))
    expect(credits).toHaveLength(0)
  })

  // Station QA (fix round 3, P1-1): a layaway that still owes money is not
  // completed, not even a thousandth of a dinar. The check of the route used
  // to let a balance of up to 0.010 KWD through.
  it('refuses the completion of a layaway that still owes 0.010 KWD', async () => {
    const layawayId = await seedStaleFullyPaidLayaway('0.010')

    const response = await completeLayaway(
      postRequest(`http://localhost/api/layaways/${layawayId}/complete`),
      { params: Promise.resolve({ id: layawayId }) },
    )

    expect(response?.status).toBe(400)
    const body = await response?.json()
    expect(body.error).toContain('0.010')

    // Nothing happened: the layaway was not completed.
    const layaway = await layawayRow(layawayId)
    expect(layaway.status).toBe('fully_paid')
    const sales = await db.select().from(schema.sales)
    expect(sales).toHaveLength(0)
  })

  it('refuses the completion of a layaway that still owes 0.001 KWD', async () => {
    const layawayId = await seedStaleFullyPaidLayaway('0.001')

    const response = await completeLayaway(
      postRequest(`http://localhost/api/layaways/${layawayId}/complete`),
      { params: Promise.resolve({ id: layawayId }) },
    )

    expect(response?.status).toBe(400)
    const body = await response?.json()
    expect(body.error).toContain('0.001')

    // Nothing happened: the layaway was not completed.
    const layaway = await layawayRow(layawayId)
    expect(layaway.status).toBe('fully_paid')
    const sales = await db.select().from(schema.sales)
    expect(sales).toHaveLength(0)
  })

  it('takes a payment on a layaway that says fully_paid while the customer still owes 0.010', async () => {
    const layawayId = await seedStaleFullyPaidLayaway('0.010')

    const response = await addLayawayPayment(
      postRequest(`http://localhost/api/layaways/${layawayId}/payments`, {
        amount: 0.010,
        paymentMethod: 'cash',
      }),
      { params: Promise.resolve({ id: layawayId }) },
    )

    expect(response?.status).toBe(200)
    const body = await response?.json()
    // The payment covered the whole total, so the rule of the paid-in-full
    // status says the layaway is paid in full.
    expect(body.layawayStatus).toBe('fully_paid')
    expect(body.remaining).toBe('0.000')

    const layaway = await layawayRow(layawayId)
    expect(layaway.status).toBe('fully_paid')
    expect(layaway.paidAmount).toBe('10.000')
    expect(layaway.balanceDue).toBe('0.000')
  })

  // Verify of fix round 3: the stored balance of an old row can disagree with
  // its amounts. The amounts are the truth: a layaway whose paid amount equals
  // its total owes nothing, so a payment is refused even though the stored
  // balance still says 0.010.
  it('refuses a payment when the amounts say paid in full but the stored balance says 0.010', async () => {
    const layawayId = await seedStaleFullyPaidLayaway('0.000')
    await db.update(schema.layaways)
      .set({ balanceDue: '0.010' })
      .where(eq(schema.layaways.id, layawayId))

    const response = await addLayawayPayment(
      postRequest(`http://localhost/api/layaways/${layawayId}/payments`, {
        amount: 0.010,
        paymentMethod: 'cash',
      }),
      { params: Promise.resolve({ id: layawayId }) },
    )

    expect(response?.status).toBe(400)
    const layaway = await layawayRow(layawayId)
    expect(layaway.paidAmount).toBe('10.000')
  })

  // Station QA (fix round 3, P1-2): the total of the layaway is the total
  // the template of the tax computes, and the deposit is measured against
  // that total: the deposit of the whole total pays the layaway in full,
  // and a deposit above the total is refused.
  it('writes a layaway whose deposit is the whole recomputed total as paid in full', async () => {
    await seedTaxedItem()

    const response = await createLayaway(
      postRequest('http://localhost/api/layaways', {
        customerId: CUSTOMER_ID,
        items: [{ itemId: TAXED_ITEM_ID, itemName: 'Taxed Item', quantity: 1, unitPrice: 10 }],
        depositAmount: 11,
        taxAmount: 0,
      }),
    )

    expect(response?.status).toBe(200)
    const body = await response?.json()
    // The total of the layaway is the total the template computes: 10.000
    // plus the VAT of 10%. The request said nothing about the tax.
    expect(body.total).toBe('11.000')
    // The deposit is that whole total, so the layaway is paid in full.
    expect(body.status).toBe('fully_paid')

    const layaway = await layawayRow(body.id)
    expect(layaway.status).toBe('fully_paid')
    expect(layaway.total).toBe('11.000')
    expect(layaway.balanceDue).toBe('0.000')
  })

  it('refuses a deposit that is above the total of the layaway', async () => {
    await seedTaxedItem()

    const response = await createLayaway(
      postRequest('http://localhost/api/layaways', {
        customerId: CUSTOMER_ID,
        items: [{ itemId: TAXED_ITEM_ID, itemName: 'Taxed Item', quantity: 1, unitPrice: 10 }],
        depositAmount: 11.001,
        taxAmount: 0,
      }),
    )

    expect(response?.status).toBe(400)
    const body = await response?.json()
    expect(body.error).toBe('Deposit cannot exceed total amount')

    // Nothing was written.
    const layaways = await db.select().from(schema.layaways)
    expect(layaways).toHaveLength(0)
  })

  it('refuses cancellation with 409 LAYAWAY_BALANCE_MISMATCH when paidAmount disagrees with layaway_payments', async () => {
    const layawayId = randomUUID()
    await db.insert(schema.layaways).values({
      id: layawayId,
      tenantId: TENANT_ID,
      layawayNo: 'LW-MISMATCH-001',
      customerId: CUSTOMER_ID,
      subtotal: PAID,
      taxAmount: '0.000',
      total: PAID,
      depositAmount: PAID,
      paidAmount: PAID,
      balanceDue: '0.000',
      status: 'fully_paid',
      createdBy: USER_ID,
    })

    const response = await updateLayaway(
      putRequest(`http://localhost/api/layaways/${layawayId}`, {
        status: 'cancelled',
        cancellationReason: 'Mismatch test',
      }),
      { params: Promise.resolve({ id: layawayId }) },
    )

    expect(response?.status).toBe(409)
    const body = await response?.json()
    expect(body.code).toBe('LAYAWAY_BALANCE_MISMATCH')

    const layaway = await layawayRow(layawayId)
    expect(layaway.status).toBe('fully_paid')

    const credits = await db
      .select()
      .from(schema.customerCreditTransactions)
      .where(eq(schema.customerCreditTransactions.referenceId, layawayId))
    expect(credits).toHaveLength(0)
  })

  it('cancels a paid layaway cleanly for a 2-decimal currency (SAR) with numeric(14,3) trailing zeros', async () => {
    await db.update(schema.tenants).set({ currency: 'SAR' }).where(eq(schema.tenants.id, TENANT_ID))
    try {
      const layawayId = await seedFullyPaidLayaway()

      const response = await updateLayaway(
        putRequest(`http://localhost/api/layaways/${layawayId}`, {
          status: 'cancelled',
          cancellationReason: 'SAR cancellation',
        }),
        { params: Promise.resolve({ id: layawayId }) },
      )

      expect(response?.status).toBe(200)

      const layaway = await layawayRow(layawayId)
      expect(layaway.status).toBe('cancelled')

      const [customer] = await db
        .select()
        .from(schema.customers)
        .where(eq(schema.customers.id, CUSTOMER_ID))
      expect(customer.balance).toBe(PAID)
    } finally {
      await db.update(schema.tenants).set({ currency: 'KWD' }).where(eq(schema.tenants.id, TENANT_ID))
    }
  })

  it('refuses cancellation for a 2-decimal currency (SAR) when stored paidAmount has a non-zero third decimal', async () => {
    await db.update(schema.tenants).set({ currency: 'SAR' }).where(eq(schema.tenants.id, TENANT_ID))
    try {
      const layawayId = randomUUID()
      await db.insert(schema.layaways).values({
        id: layawayId,
        tenantId: TENANT_ID,
        layawayNo: 'LW-SAR-3DP-001',
        customerId: CUSTOMER_ID,
        subtotal: '10.005',
        taxAmount: '0.000',
        total: '10.005',
        depositAmount: '10.005',
        paidAmount: '10.005',
        balanceDue: '0.000',
        status: 'active',
        createdBy: USER_ID,
      })
      await db.insert(schema.layawayPayments).values({
        tenantId: TENANT_ID,
        layawayId,
        amount: '10.005',
        paymentMethod: 'cash',
        receivedBy: USER_ID,
      })

      const response = await updateLayaway(
        putRequest(`http://localhost/api/layaways/${layawayId}`, {
          status: 'cancelled',
          cancellationReason: 'Sub-minor precision mismatch',
        }),
        { params: Promise.resolve({ id: layawayId }) },
      )

      expect(response?.status).toBe(409)
      const body = await response?.json()
      expect(body.code).toBe('LAYAWAY_BALANCE_MISMATCH')
    } finally {
      await db.update(schema.tenants).set({ currency: 'KWD' }).where(eq(schema.tenants.id, TENANT_ID))
    }
  })

  it('DELETE refuses an active layaway with collected receipts (409 LAYAWAY_HAS_RECEIPTS) and deletes an unpaid active layaway', async () => {
    const fundedId = await seedUnpaidLayaway()
    await db.insert(schema.layawayPayments).values({
      tenantId: TENANT_ID,
      layawayId: fundedId,
      amount: '5.000',
      paymentMethod: 'cash',
      receivedBy: USER_ID,
    })

    const refused = await deleteLayaway(
      deleteRequest(`http://localhost/api/layaways/${fundedId}`),
      { params: Promise.resolve({ id: fundedId }) },
    )
    expect(refused?.status).toBe(409)
    const refusedBody = await refused?.json()
    expect(refusedBody.code).toBe('LAYAWAY_HAS_RECEIPTS')
    expect(await layawayRow(fundedId)).toBeDefined()

    const unpaidId = randomUUID()
    await db.insert(schema.layaways).values({
      id: unpaidId,
      tenantId: TENANT_ID,
      layawayNo: 'LW-DELETE-OPEN-001',
      customerId: CUSTOMER_ID,
      subtotal: PAID,
      taxAmount: '0.000',
      total: PAID,
      depositAmount: '0.000',
      paidAmount: '0.000',
      balanceDue: PAID,
      status: 'active',
      createdBy: USER_ID,
    })

    const deleted = await deleteLayaway(
      deleteRequest(`http://localhost/api/layaways/${unpaidId}`),
      { params: Promise.resolve({ id: unpaidId }) },
    )
    expect(deleted?.status).toBe(200)
    expect(await layawayRow(unpaidId)).toBeUndefined()
  })
})
