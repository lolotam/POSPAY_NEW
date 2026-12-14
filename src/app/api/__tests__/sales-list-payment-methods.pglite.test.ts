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
    ])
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
})
