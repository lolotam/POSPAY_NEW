/** @jest-environment node */

/**
 * The methods the list of the sales answers (fix round 2, R20).
 *
 * The header of a sale carries ONE method, so an invoice that was settled with
 * several tenders (3.000 in cash and 2.000 on a card) said only "cash" in the
 * list of the sales. The list now answers the methods that were really
 * received, so the row can name them.
 *
 * The suite proves the four cases of the reading:
 * - an invoice paid with two tenders carries the two methods;
 * - an invoice paid with one tender carries that one method;
 * - an invoice that carries no payment row (old data, paid before the tenders
 *   existed) carries none, and the screen falls back to the method of its
 *   header;
 * - a receipt that was voided is not money that came in.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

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

jest.mock('@/lib/auth', () => {
  const actual = jest.requireActual<typeof import('@/lib/auth/resolve-user')>('@/lib/auth/resolve-user')
  return {
    authWithCompany: jest.fn(),
    resolveUserId: actual.resolveUserId,
    resolveUserIdRequired: actual.resolveUserIdRequired,
  }
})

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
}))

jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(),
  checkRefundAnomalies: jest.fn(),
  checkDuplicateTransaction: jest.fn(),
}))

jest.mock('@/lib/ai/calculation-auditor', () => ({
  auditSaleCalculation: jest.fn(),
}))

jest.mock('@/lib/audit/realtime-hooks', () => ({
  auditSaleIntegrity: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

import { authWithCompany } from '@/lib/auth'
import { closeAllPools, db } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { GET as listSales } from '@/app/api/sales/route'
import { LEGACY_HEADER_PRIOR_ROWS_REFERENCE } from '@/lib/utils/pos-calculations'

const mockAuthWithCompany = authWithCompany as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-1111111111e1'
const ACT_ID = '33333333-3333-4333-8333-3333333333e1'
const BRANCH_ID = '44444444-4444-4444-8444-4444444444e1'
const WAREHOUSE_ID = '55555555-5555-4555-8555-5555555555e1'
const USER_ID = '22222222-2222-4222-8222-2222222222e1'
const CUSTOMER_ID = '66666666-6666-4666-8666-6666666666e1'

/** An invoice paid with two tenders: 3.000 in cash and 2.000 on a card. */
const SPLIT_SALE = '77777777-7777-4777-8777-7777777777e1'
/** An invoice paid with one tender. */
const SINGLE_SALE = '77777777-7777-4777-8777-7777777777e2'
/** An invoice that was paid before the tenders existed: no payment row. */
const OLD_SALE = '77777777-7777-4777-8777-7777777777e3'
/** An invoice whose only receipt was voided. */
const VOIDED_SALE = '77777777-7777-4777-8777-7777777777e4'
/** An invoice whose first receipt settled nothing of the invoice. */
const ZERO_APPLIED_SALE = '77777777-7777-4777-8777-7777777777e5'
/** An invoice that carries the row that pins the money of its header. */
const PRIOR_ROWS_SALE = '77777777-7777-4777-8777-7777777777e6'
/** An invoice paid with two receipts of the same method. */
const DUPLICATE_SALE = '77777777-7777-4777-8777-7777777777e7'
/** Another company, with its own invoice and its own receipt. */
const OTHER_TENANT_ID = '99999999-9999-4999-8999-9999999999e1'
const OTHER_BRANCH_ID = '99999999-9999-4999-8999-9999999999e2'
const OTHER_WAREHOUSE_ID = '99999999-9999-4999-8999-9999999999e3'
const OTHER_SALE = '99999999-9999-4999-8999-9999999999e4'

function buildSession() {
  return {
    user: {
      id: USER_ID,
      accountId: null,
      email: 'cashier@example.com',
      name: 'Cashier',
      role: 'owner',
      tenantId: TENANT_ID,
      tenantSlug: 'method-store',
      tenantName: 'Method Store',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

function listRequest(): NextRequest {
  return new NextRequest('http://localhost/api/sales?page=1&pageSize=20', { method: 'GET' })
}

describe('the methods the list of the sales answers (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()

    await db.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Method Store',
      slug: 'method-store',
      email: 'cashier@example.com',
      currency: 'KWD',
    })
    await db.insert(schema.activities).values({
      id: ACT_ID,
      tenantId: TENANT_ID,
      name: 'retail',
      businessType: 'retail',
      isDefault: true,
      isActive: true,
    })
    await db.insert(schema.branches).values({
      id: BRANCH_ID,
      tenantId: TENANT_ID,
      activityId: ACT_ID,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
      isActive: true,
    })
    await db.insert(schema.warehouses).values({
      id: WAREHOUSE_ID,
      tenantId: TENANT_ID,
      branchId: BRANCH_ID,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
    })
    await db.insert(schema.users).values({
      id: USER_ID,
      tenantId: TENANT_ID,
      email: 'cashier@example.com',
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'Cashier',
      role: 'owner',
      accessMode: 'company',
    })
    await db.insert(schema.customers).values({
      id: CUSTOMER_ID,
      tenantId: TENANT_ID,
      name: 'Customer',
      balance: '0.000',
    })

    await db.insert(schema.sales).values([
      {
        id: SPLIT_SALE,
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        warehouseId: WAREHOUSE_ID,
        invoiceNo: 'INV-M-1',
        customerId: CUSTOMER_ID,
        customerName: 'Customer',
        subtotal: '5.000',
        total: '5.000',
        paidAmount: '5.000',
        // The header carries ONE method: the lie the list used to tell.
        paymentMethod: 'cash',
        status: 'completed',
      },
      {
        id: SINGLE_SALE,
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        warehouseId: WAREHOUSE_ID,
        invoiceNo: 'INV-M-2',
        customerId: CUSTOMER_ID,
        customerName: 'Customer',
        subtotal: '10.000',
        total: '10.000',
        paidAmount: '10.000',
        paymentMethod: 'cash',
        status: 'completed',
      },
      {
        id: OLD_SALE,
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        warehouseId: WAREHOUSE_ID,
        invoiceNo: 'INV-M-3',
        customerId: CUSTOMER_ID,
        customerName: 'Customer',
        subtotal: '20.000',
        total: '20.000',
        paidAmount: '20.000',
        paymentMethod: 'card',
        status: 'completed',
      },
      {
        id: VOIDED_SALE,
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        warehouseId: WAREHOUSE_ID,
        invoiceNo: 'INV-M-4',
        customerId: CUSTOMER_ID,
        customerName: 'Customer',
        subtotal: '30.000',
        total: '30.000',
        paidAmount: '0.000',
        paymentMethod: 'cash',
        status: 'pending',
      },
      {
        id: ZERO_APPLIED_SALE,
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        warehouseId: WAREHOUSE_ID,
        invoiceNo: 'INV-M-5',
        customerId: CUSTOMER_ID,
        customerName: 'Customer',
        subtotal: '5.000',
        total: '5.000',
        paidAmount: '5.000',
        paymentMethod: 'cash',
        status: 'completed',
      },
      {
        id: PRIOR_ROWS_SALE,
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        warehouseId: WAREHOUSE_ID,
        invoiceNo: 'INV-M-6',
        customerId: CUSTOMER_ID,
        customerName: 'Customer',
        subtotal: '5.000',
        total: '5.000',
        paidAmount: '5.000',
        paymentMethod: 'cash',
        status: 'completed',
      },
      {
        id: DUPLICATE_SALE,
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        warehouseId: WAREHOUSE_ID,
        invoiceNo: 'INV-M-7',
        customerId: CUSTOMER_ID,
        customerName: 'Customer',
        subtotal: '5.000',
        total: '5.000',
        paidAmount: '5.000',
        paymentMethod: 'cash',
        status: 'completed',
      },
    ])

    await db.insert(schema.payments).values([
      // The two tenders of the split invoice, in the order they were given.
      {
        tenantId: TENANT_ID,
        saleId: SPLIT_SALE,
        branchId: BRANCH_ID,
        amount: '3.000',
        appliedAmount: '3.000',
        method: 'cash',
        receivedBy: USER_ID,
        sortOrder: 0,
      },
      {
        tenantId: TENANT_ID,
        saleId: SPLIT_SALE,
        branchId: BRANCH_ID,
        amount: '2.000',
        appliedAmount: '2.000',
        method: 'card',
        receivedBy: USER_ID,
        sortOrder: 1,
      },
      {
        tenantId: TENANT_ID,
        saleId: SINGLE_SALE,
        branchId: BRANCH_ID,
        amount: '10.000',
        appliedAmount: '10.000',
        method: 'cash',
        receivedBy: USER_ID,
        sortOrder: 0,
      },
      // The row that pins the money the header carried before the tenders
      // existed: it is not a tender, and the invoice carries no method.
      {
        tenantId: TENANT_ID,
        saleId: OLD_SALE,
        branchId: BRANCH_ID,
        amount: '20.000',
        method: 'cash',
        reference: 'LEGACY_HEADER',
        receivedBy: null,
        sortOrder: 0,
      },
      // A receipt that was voided is not money that came in.
      {
        tenantId: TENANT_ID,
        saleId: VOIDED_SALE,
        branchId: BRANCH_ID,
        amount: '30.000',
        appliedAmount: '30.000',
        method: 'cash',
        receivedBy: USER_ID,
        voidedAt: new Date('2026-12-02T08:00:00Z'),
        sortOrder: 0,
      },
      // A receipt that settled nothing of the invoice is not a method the
      // invoice was paid with. The card did settle it, so the invoice
      // carries the card only.
      {
        tenantId: TENANT_ID,
        saleId: ZERO_APPLIED_SALE,
        branchId: BRANCH_ID,
        amount: '3.000',
        appliedAmount: '0.000',
        method: 'cash',
        receivedBy: USER_ID,
        sortOrder: 0,
      },
      {
        tenantId: TENANT_ID,
        saleId: ZERO_APPLIED_SALE,
        branchId: BRANCH_ID,
        amount: '5.000',
        appliedAmount: '5.000',
        method: 'card',
        receivedBy: USER_ID,
        sortOrder: 1,
      },
      // The row that pins the money the header carried before the tenders
      // existed is not a tender: the invoice carries the card only.
      {
        tenantId: TENANT_ID,
        saleId: PRIOR_ROWS_SALE,
        branchId: BRANCH_ID,
        amount: '5.000',
        method: 'cash',
        reference: LEGACY_HEADER_PRIOR_ROWS_REFERENCE,
        receivedBy: null,
        sortOrder: 0,
      },
      {
        tenantId: TENANT_ID,
        saleId: PRIOR_ROWS_SALE,
        branchId: BRANCH_ID,
        amount: '5.000',
        appliedAmount: '5.000',
        method: 'card',
        receivedBy: USER_ID,
        sortOrder: 1,
      },
      // Two receipts of the same method: the method is named once.
      {
        tenantId: TENANT_ID,
        saleId: DUPLICATE_SALE,
        branchId: BRANCH_ID,
        amount: '3.000',
        appliedAmount: '3.000',
        method: 'cash',
        receivedBy: USER_ID,
        sortOrder: 0,
      },
      {
        tenantId: TENANT_ID,
        saleId: DUPLICATE_SALE,
        branchId: BRANCH_ID,
        amount: '2.000',
        appliedAmount: '2.000',
        method: 'cash',
        receivedBy: USER_ID,
        sortOrder: 1,
      },
    ])

    // Another company, with its own invoice and its own receipt: the
    // reading is scoped to the company of the session, so the receipt of the
    // other company never appears in the list of this one.
    await db.insert(schema.tenants).values({
      id: OTHER_TENANT_ID,
      name: 'Other Store',
      slug: 'other-store',
      email: 'other@example.com',
      currency: 'KWD',
    })
    await db.insert(schema.activities).values({
      id: OTHER_BRANCH_ID,
      tenantId: OTHER_TENANT_ID,
      name: 'retail',
      businessType: 'retail',
      isDefault: true,
      isActive: true,
    })
    await db.insert(schema.branches).values({
      id: OTHER_BRANCH_ID,
      tenantId: OTHER_TENANT_ID,
      activityId: OTHER_BRANCH_ID,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
      isActive: true,
    })
    await db.insert(schema.warehouses).values({
      id: OTHER_WAREHOUSE_ID,
      tenantId: OTHER_TENANT_ID,
      branchId: OTHER_BRANCH_ID,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
    })
    await db.insert(schema.sales).values({
      id: OTHER_SALE,
      tenantId: OTHER_TENANT_ID,
      branchId: OTHER_BRANCH_ID,
      warehouseId: OTHER_WAREHOUSE_ID,
      invoiceNo: 'INV-O-1',
      customerName: 'Other Customer',
      subtotal: '7.000',
      total: '7.000',
      paidAmount: '7.000',
      paymentMethod: 'knet',
      status: 'completed',
    })
    await db.insert(schema.payments).values({
      tenantId: OTHER_TENANT_ID,
      saleId: OTHER_SALE,
      branchId: OTHER_BRANCH_ID,
      amount: '7.000',
      appliedAmount: '7.000',
      method: 'knet',
      receivedBy: null,
      sortOrder: 0,
    })
  }, 240_000)

  afterAll(async () => {
    await closeAllPools()
    if (pglite) await pglite.close()
  })

  beforeEach(() => {
    jest.clearAllMocks()
    mockAuthWithCompany.mockResolvedValue(buildSession())
  })

  it('answers the methods every invoice really received', async () => {
    const res = await listSales(listRequest())
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      data: Array<{ id: string; paymentMethod: string; paymentMethods: string[] }>
    }

    const rows = new Map(body.data.map((row) => [row.id, row]))

    // The invoice that was paid with two tenders carries the two methods, in
    // the order the cashier gave them.
    const split = rows.get(SPLIT_SALE)
    expect(split?.paymentMethods).toEqual(['cash', 'card'])
    // The header still carries one method: the screen is what reads the
    // methods, not the header.
    expect(split?.paymentMethod).toBe('cash')

    // An invoice paid with one tender carries that one method.
    expect(rows.get(SINGLE_SALE)?.paymentMethods).toEqual(['cash'])

    // Old data: the row that pins the money of the header is not a tender, so
    // the invoice carries no method and the screen falls back to the header.
    expect(rows.get(OLD_SALE)?.paymentMethods).toEqual([])
    expect(rows.get(OLD_SALE)?.paymentMethod).toBe('card')

    // A voided receipt is not money that came in.
    expect(rows.get(VOIDED_SALE)?.paymentMethods).toEqual([])
  })

  it('leaves out the receipts that are not money that came in', async () => {
    const res = await listSales(listRequest())
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      data: Array<{ id: string; paymentMethod: string; paymentMethods: string[] }>
    }

    const rows = new Map(body.data.map((row) => [row.id, row]))

    // A receipt that settled nothing of the invoice is not a method the
    // invoice was paid with: the card did settle it, so the invoice carries
    // the card only.
    expect(rows.get(ZERO_APPLIED_SALE)?.paymentMethods).toEqual(['card'])

    // The row that pins the money the header carried before the tenders
    // existed is not a tender: the invoice carries the card only.
    expect(rows.get(PRIOR_ROWS_SALE)?.paymentMethods).toEqual(['card'])

    // Two receipts of the same method: the method is named once.
    expect(rows.get(DUPLICATE_SALE)?.paymentMethods).toEqual(['cash'])

    // The receipt of another company is never read: the reading is scoped
    // to the company of the session, so the receipt of the other company
    // never names a method of a row of this list. The invoice of the other
    // company may be on the page (the rows of the other company are hidden
    // by the database itself), and it carries no method either.
    for (const row of body.data) {
      expect(row.paymentMethods).not.toContain('knet')
    }
    expect(rows.get(OTHER_SALE)?.paymentMethods ?? []).toEqual([])
  })
})
