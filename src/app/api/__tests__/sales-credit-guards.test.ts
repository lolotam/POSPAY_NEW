/** @jest-environment node */
import crypto from 'crypto'
import { NextRequest } from 'next/server'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { COMPANY_SCOPE, setRequestScope } from '@/lib/branches/scope'
import {
  sales,
  saleItems,
  customers,
  customerCreditTransactions,
  payments,
  warehouses,
  branches,
  activities,
  posOpeningEntries,
  posProfiles,
  posProfileUsers,
  salonCommissionActivations,
  itemUnits,
} from '@/lib/db/schema'
import { requireAccountingConfig } from '@/lib/accounting/validate-config'
import { requireQuota } from '@/lib/db/storage-quota'
import { recalculateDocumentTax } from '@/lib/utils/tax-recalculate'
import { POST as createSale } from '@/app/api/sales/route'
import { POST as addSalePayment } from '@/app/api/sales/[id]/payments/route'

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
}))

jest.mock('@/lib/db', () => ({
  withTenant: jest.fn(),
  db: {},
}))

jest.mock('@/lib/accounting/validate-config', () => ({
  requireAccountingConfig: jest.fn(),
}))

jest.mock('@/lib/accounting/auto-post', () => ({
  postSaleToGL: jest.fn(),
  postGiftCardSaleToGL: jest.fn(),
  postPaymentToGL: jest.fn(),
  postCreditPaymentToGL: jest.fn(),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/utils/tax-recalculate', () => ({
  recalculateDocumentTax: jest.fn(),
}))

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock
const mockWithTenant = withTenant as jest.Mock
const mockRequireAccountingConfig = requireAccountingConfig as jest.Mock
const mockRequireQuota = requireQuota as jest.Mock
const mockRecalculateDocumentTax = recalculateDocumentTax as jest.Mock

/**
 * The branch and the activity of the company of these tests. Station 1.8
 * makes the branch of a stock location mandatory, so the mock answers the
 * branch and the activity queries of the resolver as well.
 */
const BRANCH_ID = 'b1000000-0000-4000-8000-000000000001'
const ACTIVITY_ID = 'a1000000-0000-4000-8000-000000000001'

/**
 * The chain of a select of a mocked transaction.
 *
 * The route of a payment reads the payments of the sale, the payment entries
 * and the journal entries that were allocated to it, and the returns that
 * already took its receivable down (station 3.4, decision D4). The chain
 * therefore answers the joins as well as the lock of the sale: the awaited
 * value of a where is the rows of the query (empty here), and the rows of
 * the lock are the ones the test asked for.
 */
function mockSelectChain(rowsFor: (table: unknown) => unknown[]) {
  return jest.fn(() => {
    let table: unknown
    const chain: Record<string, jest.Mock> = {}
    chain.where = jest.fn(() => {
      const rows: unknown[] = []
      const locked = rows as unknown as { for: jest.Mock; limit: jest.Mock }
      locked.for = jest.fn().mockResolvedValue(rowsFor(table))
      // B8: the collection reads the branch of the invoice with a limited
      // select before it locks the row of the sale (the branch lock of the
      // open table bills is taken with that branch), so the chain answers a
      // limit the way Drizzle does: the rows of the query, cut to the limit.
      locked.limit = jest.fn((rowCount?: number) => {
        const all = rowsFor(table)
        return Promise.resolve(
          typeof rowCount === 'number' ? all.slice(0, rowCount) : all,
        )
      })
      return rows
    })
    chain.innerJoin = jest.fn(() => chain)
    chain.leftJoin = jest.fn(() => chain)
    return {
      from: jest.fn((fromTable: unknown) => {
        table = fromTable
        return chain
      }),
    }
  })
}

function buildSession() {
  return {
    user: {
      id: crypto.randomUUID(),
      email: 'cashier@example.com',
      name: 'Cashier User',
      role: 'owner',
      tenantId: crypto.randomUUID(),
      tenantSlug: 'test-tenant',
      tenantName: 'Test Tenant',
      businessType: 'retail',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      accountId: crypto.randomUUID(),
      mode: 'company' as const,
    },
  }
}

/**
 * The chain of a select on the mock handle of this file.
 *
 * Station 1.8: the routes resolve the branch of the company before they price
 * a cart, so the mock answers the branch and the stock location queries of the
 * resolver as well. The branch of the company of these tests is active, so the
 * stamps of the writes carry it.
 */
function makeSelectChain(rowsFor: (table: unknown) => unknown[]) {
  const build = (table?: unknown) => {
    const chain: Record<string, unknown> = {}
    chain.from = jest.fn((nextTable: unknown) => build(nextTable))
    chain.innerJoin = jest.fn(() => chain)
    chain.where = jest.fn(() => chain)
    chain.limit = jest.fn(() => chain)
    chain.orderBy = jest.fn(() => chain)
    chain.for = jest.fn(() => chain)
    chain.groupBy = jest.fn(() => Promise.resolve([]))
    chain.then = (resolve: (value: unknown[]) => void) => {
      resolve(rowsFor(table))
      return chain
    }
    return chain
  }
  return build()
}

/** Sets the request scope inside the mocked `withTenant`, matching production. */
function applyWithTenantMock(dbHandle: unknown) {
  mockWithTenant.mockImplementation(
    async (sessionOrContext: object, cb: (tx: unknown) => Promise<unknown>) => {
      if (typeof sessionOrContext === 'object' && sessionOrContext !== null) {
        setRequestScope(sessionOrContext, COMPANY_SCOPE)
      }
      return cb(dbHandle)
    }
  )
}

describe('Sales and payment store-credit guards', () => {
  /** The session of the test: its user is the cashier of the tests. */
  let session: ReturnType<typeof buildSession>

  beforeEach(() => {
    jest.clearAllMocks()
    session = buildSession()
    mockAuthWithCompany.mockResolvedValue(session)
    mockResolveUserIdRequired.mockResolvedValue(session.user.id)
    mockRequireAccountingConfig.mockResolvedValue(null)
    mockRequireQuota.mockResolvedValue(null)
    mockRecalculateDocumentTax.mockResolvedValue({ taxBreakdown: null, totalTax: 0 })
  })

  // Regression: E-2 walk-in sale cannot use store credit or add overpayment to store credit without a customer
  describe('E-2: POST /api/sales requires customerId for store credit', () => {
    function setupSaleDbMocks() {
      const warehouseId = crypto.randomUUID()
      const itemId = crypto.randomUUID()
      const transactionSpy = jest.fn()
      const insertSpy = jest.fn()

      const selectChain = makeSelectChain((table) => {
        if (table === warehouses) return [{ id: warehouseId, branchId: BRANCH_ID }]
        if (table === branches) {
          return [{ id: BRANCH_ID, activityId: ACTIVITY_ID, isActive: true }]
        }
        if (table === activities) return [{ isActive: true }]
        return []
      })

      applyWithTenantMock({
        query: {
          warehouses: {
            findFirst: jest.fn().mockResolvedValue({ id: warehouseId, isActive: true }),
          },
          items: {
            findMany: jest.fn().mockResolvedValue([
              { id: itemId, name: 'Test Item', costPrice: '50', trackStock: false },
            ]),
            findFirst: jest.fn().mockResolvedValue({
              id: itemId,
              name: 'Test Item',
              trackStock: false,
            }),
          },
          heldSales: {
            findMany: jest.fn().mockResolvedValue([]),
          },
        },
        select: jest.fn(() => selectChain),
        transaction: transactionSpy,
        insert: insertSpy,
      })

      return { warehouseId, itemId, transactionSpy, insertSpy }
    }

    it('rejects sale with creditAmount > 0 and no customerId with 400 and performs no db writes', async () => {
      const { warehouseId, itemId, transactionSpy, insertSpy } = setupSaleDbMocks()

      const request = new NextRequest('http://localhost/api/sales', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          warehouseId,
          cartItems: [{ itemId, name: 'Test Item', quantity: 1, unitPrice: 100 }],
          paymentMethod: 'cash',
          subtotal: 100,
          total: 100,
          amountPaid: 80,
          creditAmount: 20,
        }),
      })

      const response = await createSale(request)
      expect(response.status).toBe(400)
      const body = await response.json()
      expect(body).toEqual({ error: 'A customer is required to use or add store credit' })
      expect(transactionSpy).not.toHaveBeenCalled()
      expect(insertSpy).not.toHaveBeenCalled()
    })

    it('rejects sale with addOverpaymentToCredit true, an overpayment, and no customerId with 400 and performs no db writes', async () => {
      const { warehouseId, itemId, transactionSpy, insertSpy } = setupSaleDbMocks()

      const request = new NextRequest('http://localhost/api/sales', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          warehouseId,
          cartItems: [{ itemId, name: 'Test Item', quantity: 1, unitPrice: 100 }],
          paymentMethod: 'cash',
          subtotal: 100,
          total: 100,
          amountPaid: 120,
          creditAmount: 0,
          addOverpaymentToCredit: true,
        }),
      })

      const response = await createSale(request)
      expect(response.status).toBe(400)
      const body = await response.json()
      expect(body).toEqual({ error: 'A customer is required to use or add store credit' })
      expect(transactionSpy).not.toHaveBeenCalled()
      expect(insertSpy).not.toHaveBeenCalled()
    })
  })

  // Regression: E-1 payment on a walk-in sale (customerId null) cannot use store credit
  describe('E-1: POST /api/sales/[id]/payments requires customer on sale to use credit', () => {
    it('rejects payment using credit when loaded sale has customerId null', async () => {
      const saleId = crypto.randomUUID()

      applyWithTenantMock({
        transaction: async (txCb: (tx: unknown) => Promise<unknown>) => {
          const tx = {
            select: mockSelectChain((table) =>
              table === sales
                ? [
                    {
                      id: saleId,
                      customerId: null,
                      total: '100.00',
                      status: 'pending',
                      invoiceNo: 'INV-001',
                      costCenterId: null,
                    },
                  ]
                : []
            ),
            query: {
              payments: { findMany: jest.fn().mockResolvedValue([]) },
              // Station 3.4 (fix round 6): the balances of a sale that
              // carries no payment row are read from the header of the sale.
              sales: { findFirst: jest.fn().mockResolvedValue(undefined) },
            },
            // Station 3.4 (decision D4, fix round 6): the route lifts the
            // branch scope for the reads of the balances, so the mocked
            // transaction answers the statements of the elevation.
            execute: jest.fn().mockResolvedValue({ rows: [] }),
          }
          return txCb(tx)
        },
      })

      const request = new NextRequest(`http://localhost/api/sales/${saleId}/payments`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          amount: 0,
          method: 'cash',
          creditAmount: 25,
        }),
      })

      const response = await addSalePayment(request, {
        params: Promise.resolve({ id: saleId }),
      })

      expect(response.status).toBe(400)
      const body = await response.json()
      expect(body).toEqual({ error: 'A customer is required to use or add store credit' })
    })
  })

  // Regression: E-3 (payments route) locked customer balance must be checked inside the transaction
  describe('E-3: POST /api/sales/[id]/payments checks locked customer credit balance', () => {
    it('rejects payment when locked customer balance is below creditAmount', async () => {
      const saleId = crypto.randomUUID()
      const customerId = crypto.randomUUID()

      applyWithTenantMock({
        transaction: async (txCb: (tx: unknown) => Promise<unknown>) => {
          const tx = {
            select: mockSelectChain((table) => {
              if (table === sales) {
                return [
                  {
                    id: saleId,
                    customerId,
                    total: '100.00',
                    status: 'pending',
                    invoiceNo: 'INV-002',
                    costCenterId: null,
                  },
                ]
              }
              if (table === customers) {
                return [{ id: customerId, balance: '10.00' }]
              }
              return []
            }),
            query: {
              payments: { findMany: jest.fn().mockResolvedValue([]) },
              // Station 3.4 (fix round 6): the balances of a sale that
              // carries no payment row are read from the header of the sale.
              sales: { findFirst: jest.fn().mockResolvedValue(undefined) },
            },
            // Station 3.4 (decision D4, fix round 6): the route lifts the
            // branch scope for the reads of the balances, so the mocked
            // transaction answers the statements of the elevation.
            execute: jest.fn().mockResolvedValue({ rows: [] }),
          }
          return txCb(tx)
        },
      })

      const request = new NextRequest(`http://localhost/api/sales/${saleId}/payments`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          amount: 0,
          method: 'cash',
          creditAmount: 50,
        }),
      })

      const response = await addSalePayment(request, {
        params: Promise.resolve({ id: saleId }),
      })

      expect(response.status).toBe(400)
      const body = await response.json()
      expect(body).toEqual({ error: 'Insufficient customer credit balance' })
    })
  })

  // Regression: E-3 race — POST /api/sales re-checks credit against the row-locked balance
  describe('E-3 race: POST /api/sales re-checks credit against the row-locked balance', () => {
    it('returns 400 and does not insert customerCreditTransactions when locked balance drops below creditAmount', async () => {
      const warehouseId = crypto.randomUUID()
      const itemId = crypto.randomUUID()
      const customerId = crypto.randomUUID()
      const saleId = crypto.randomUUID()

      // Owner decision A (2026-12-11): the cashier opens a shift before he
      // sells, so the mock answers the shift, its register and the
      // assignment of the cashier on that register.
      const shiftId = crypto.randomUUID()
      const profileId = crypto.randomUUID()

      const selectChain = makeSelectChain((table) => {
        if (table === warehouses) return [{ id: warehouseId, branchId: BRANCH_ID }]
        if (table === branches) {
          return [{ id: BRANCH_ID, activityId: ACTIVITY_ID, isActive: true }]
        }
        if (table === activities) return [{ isActive: true }]
        if (table === posOpeningEntries) {
          return [
            {
              id: shiftId,
              userId: session.user.id,
              posProfileId: profileId,
              warehouseId,
              branchId: BRANCH_ID,
              status: 'open',
              // The rules of the register, read from the same row by the join
              // of the rules of the sale.
              name: 'Test POS',
              allowRateChange: true,
              allowDiscountChange: true,
              maxDiscountPercent: '100',
            },
          ]
        }
        if (table === posProfiles) {
          return [{ id: profileId, branchId: BRANCH_ID, warehouseId, status: 'active' }]
        }
        if (table === posProfileUsers) return [{ id: crypto.randomUUID() }]
        return []
      })

      const txInsertSpy = jest.fn((table: unknown) => ({
        values: jest.fn(() => {
          if (table === sales) {
            return {
              returning: jest.fn().mockResolvedValue([{ id: saleId, invoiceNo: 'INV-000001' }]),
            }
          }
          if (table === saleItems) {
            return {
              returning: jest.fn().mockResolvedValue([{ id: crypto.randomUUID() }]),
            }
          }
          // B9: the tenders of the sale are written as payment rows, and the
          // row answers the columns the caller reads back.
          if (table === payments) {
            return {
              returning: jest.fn().mockResolvedValue([
                {
                  id: crypto.randomUUID(),
                  method: 'cash',
                  amount: '50',
                  appliedAmount: '50',
                },
              ]),
            }
          }
          return Promise.resolve(undefined)
        }),
      }))

      applyWithTenantMock({
        query: {
          warehouses: {
            findFirst: jest.fn().mockResolvedValue({ id: warehouseId, isActive: true }),
          },
          // The shift of the sale and the register of that shift.
          posOpeningEntries: {
            findFirst: jest.fn().mockResolvedValue({ id: shiftId, posProfileId: profileId }),
          },
          posProfiles: {
            findFirst: jest.fn().mockResolvedValue({ id: profileId, costCenterId: null }),
          },
          customers: {
            // Pre-transaction unlocked read passes with balance 100.00 >= 50
            findFirst: jest.fn().mockResolvedValue({
              id: customerId,
              name: 'Concurrent Customer',
              balance: '100.00',
            }),
          },
          items: {
            findMany: jest.fn().mockResolvedValue([
              // The catalogue row carries the price of the catalogue: the
              // rules of the register read it when the register rules the
              // sale (QA-014).
              { id: itemId, name: 'Test Item', costPrice: '50', sellingPrice: '100', trackStock: false },
            ]),
            findFirst: jest.fn().mockResolvedValue({
              id: itemId,
              name: 'Test Item',
              trackStock: false,
            }),
          },
          heldSales: {
            findMany: jest.fn().mockResolvedValue([]),
          },
        },
        select: jest.fn(() => selectChain),
        transaction: async (txCb: (tx: unknown) => Promise<unknown>) => {
          const tx = {
            // The invoice number comes from the per-tenant counter: the counter insert
            // answers with the new last_value.
            execute: jest.fn().mockResolvedValue({ rows: [{ last_value: '1' }] }),
            // The route reads the active loyalty program before the counter, to know
            // whether the customer row has to be locked for update (station 1.10, F6).
            query: {
              loyaltyPrograms: {
                findFirst: jest.fn().mockResolvedValue(null),
              },
            },
            select: jest.fn(() => ({
              from: jest.fn((table: unknown) => {
                // Station 4.5: the route reads the activation record of the
                // company and the business type of the branch of the sale inside
                // the transaction, so the chain answers joins and limits too.
                const chain: Record<string, unknown> = {}
                chain.innerJoin = jest.fn(() => chain)
                chain.where = jest.fn(() => chain)
                chain.limit = jest.fn(() => chain)
                chain.orderBy = jest.fn(() => chain)
                chain.for = jest.fn(() =>
                  table === customers
                    ? // Locked read inside transaction sees concurrent spend (10.00 < 50)
                      Promise.resolve([{ id: customerId, balance: '10.00' }])
                    : Promise.resolve([]),
                )
                chain.then = (resolve: (value: unknown[]) => void) => {
                  if (table === salonCommissionActivations) resolve([])
                  // Station 4.5: the branch of the sale joined to its activity
                  // answers the business type the route classifies the invoice
                  // with. This fixture is a retail branch, so the sale takes
                  // the non-salon path on purpose and not because the read
                  // answered a bogus row.
                  else if (table === branches) resolve([{ businessType: 'retail' }])
                  else if (table === itemUnits) resolve([])
                  else resolve([{ maxNo: null }])
                  return chain
                }
                return chain
              }),
            })),
            insert: txInsertSpy,
          }
          return txCb(tx)
        },
      })

      const request = new NextRequest('http://localhost/api/sales', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          warehouseId,
          customerId,
          cartItems: [{ itemId, name: 'Test Item', quantity: 1, unitPrice: 100 }],
          paymentMethod: 'cash',
          subtotal: 100,
          total: 100,
          amountPaid: 50,
          creditAmount: 50,
        }),
      })

      const response = await createSale(request)
      expect(response.status).toBe(400)
      const body = await response.json()
      expect(body).toEqual({ error: 'Insufficient customer credit balance' })
      expect(txInsertSpy).not.toHaveBeenCalledWith(customerCreditTransactions)
    })
  })
})
