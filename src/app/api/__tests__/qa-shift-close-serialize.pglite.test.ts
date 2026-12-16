/** @jest-environment node */

/**
 * The close of a shift and the checkout of a cash sale are serialized
 * (station QA, `close_and_checkout_serialize`).
 *
 * The close of a shift locks the shift row FOR UPDATE before it reads the
 * money of the drawer, so a checkout cannot slip between the read and the
 * close: the cash of the sale is either inside the close or the sale is
 * refused. It is never inside and refused at the same time.
 *
 * The retry of a request whose answer never reached the cashier is answered
 * with the answer of the first attempt: the key of the request is the same
 * one, and the body is the same one too.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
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
  const actual = jest.requireActual('@/lib/auth/resolve-user')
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
import { POST as createSale } from '@/app/api/sales/route'
import { POST as closeShift } from '@/app/api/pos-opening-entries/[id]/close/route'

const mockAuthWithCompany = authWithCompany as jest.Mock

import {
  SHIFT_ID, buildSession, closeRequest, countRows, saleBody, salesRequest, seedCompany, seedOpenShift,
} from '@/lib/db/test-support/shift-checkout'

const IDEMPOTENCY_KEY = 'aaaaaaaa-1111-4111-8111-111111111111'

describe('The close of a shift and the checkout of a cash sale are serialized (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()

    await seedCompany(db)
  }, 240_000)

  afterAll(async () => {
    await closeAllPools()
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    mockAuthWithCompany.mockResolvedValue(buildSession())

    await db.delete(schema.idempotencyKeys)
    await db.delete(schema.activityLogs)
    await db.delete(schema.documentCounters)
    await db.delete(schema.glEntries)
    await db.delete(schema.customerCreditTransactions)
    await db.delete(schema.payments)
    await db.delete(schema.refunds)
    await db.delete(schema.saleItems)
    await db.delete(schema.sales)
    await db.delete(schema.posClosingReconciliation)
    await db.delete(schema.posClosingEntries)
    await db.delete(schema.posOpeningBalances)
    await db.delete(schema.posOpeningEntries)
  })

  it('refuses a cash sale when the shift was closed first', async () => {
    await seedOpenShift(db)

    const closed = await closeShift(closeRequest(SHIFT_ID, '0.000'), {
      params: Promise.resolve({ id: SHIFT_ID }),
    })
    expect(closed.status).toBe(200)

    const before = await countRows(db)

    // The request names the closed shift: the shift is not open any more.
    const named = await createSale(
      salesRequest(saleBody({ unitPrice: 10, total: 10, posOpeningEntryId: SHIFT_ID })),
    )
    expect(named.status).toBe(409)
    const namedBody = await named.json()
    expect(namedBody.reason).toBe('SHIFT_NOT_OPEN')

    // The request names no shift: the cashier has no open shift any more.
    const unnamed = await createSale(salesRequest(saleBody({ unitPrice: 10, total: 10 })))
    expect(unnamed.status).toBe(400)
    const unnamedBody = await unnamed.json()
    expect(unnamedBody.code).toBe('OPEN_SHIFT_REQUIRED')

    expect(await countRows(db)).toEqual(before)
  })

  it('counts the cash of a sale exactly once in the close that follows it', async () => {
    await seedOpenShift(db)

    const sale = await createSale(
      salesRequest(saleBody({ unitPrice: 10, total: 10, posOpeningEntryId: SHIFT_ID })),
    )
    expect(sale.status).toBe(200)

    const closed = await closeShift(closeRequest(SHIFT_ID, '10.000'), {
      params: Promise.resolve({ id: SHIFT_ID }),
    })
    expect(closed.status).toBe(200)
    const body = await closed.json()

    expect(body.summary).toMatchObject({sentItemVoidCount:0,sentItemVoidValue:'0.000',sentItemVoidsByUser:[]})
    // The cash of the sale is in the drawer of the shift, exactly once.
    const cash = body.reconciliation.find(
      (row: { paymentMethod: string }) => row.paymentMethod === 'cash',
    )
    expect(cash.openingAmount).toBe('0.000')
    expect(cash.expectedAmount).toBe('10.000')
    expect(cash.actualAmount).toBe('10.000')
    expect(cash.difference).toBe(0)

    expect(body.paymentMethodBreakdown.salesByMethod.cash.totalSales).toBe(10)
    expect(body.paymentMethodBreakdown.expectedAmounts.cash).toBe(10)

    // One sale and one tender row: the cash is counted once.
    expect(await countRows(db)).toEqual({ sales: 1, payments: 1 })
  })

  it('replays the committed answer of a sale when the shift is closed in between', async () => {
    await seedOpenShift(db)

    const first = await createSale(
      salesRequest(saleBody({ unitPrice: 10, total: 10, posOpeningEntryId: SHIFT_ID }), IDEMPOTENCY_KEY),
    )
    expect(first.status).toBe(200)
    const firstBody = await first.json()

    const closed = await closeShift(closeRequest(SHIFT_ID, '10.000'), {
      params: Promise.resolve({ id: SHIFT_ID }),
    })
    expect(closed.status).toBe(200)

    // The answer of the first attempt never reached the cashier, so the same
    // body is sent again with the same key. The shift is closed now, so a
    // fresh write would be refused: the key answers with the first answer.
    const replay = await createSale(
      salesRequest(saleBody({ unitPrice: 10, total: 10, posOpeningEntryId: SHIFT_ID }), IDEMPOTENCY_KEY),
    )
    expect(replay.status).toBe(200)
    expect(replay.headers.get('Idempotent-Replay')).toBe('true')
    const replayBody = await replay.json()
    expect(replayBody.id).toBe(firstBody.id)

    // The replay wrote nothing: there is still one sale and one tender row.
    expect(await countRows(db)).toEqual({ sales: 1, payments: 1 })
  })

  it('refuses the same key with another body instead of writing a second sale', async () => {
    await seedOpenShift(db)

    const first = await createSale(
      salesRequest(saleBody({ unitPrice: 10, total: 10, posOpeningEntryId: SHIFT_ID }), IDEMPOTENCY_KEY),
    )
    expect(first.status).toBe(200)

    // The same key with another body is another request: it never replays.
    const other = await createSale(
      salesRequest(saleBody({ unitPrice: 12, total: 12, posOpeningEntryId: SHIFT_ID }), IDEMPOTENCY_KEY),
    )
    expect(other.status).toBe(422)
    const otherBody = await other.json()
    expect(otherBody.error).toContain('Idempotency-Key')

    expect(await countRows(db)).toEqual({ sales: 1, payments: 1 })
  })

  it('stops selecting the personal opening once it closes',async()=>{
    const {findOpenShiftOfCashier}=await import('@/lib/branches/operations')
    const {withTenant}=await import('@/lib/db')
    await seedOpenShift(db)
    const session=buildSession()
    const [opening]=await db.select().from(schema.posOpeningEntries)
    const choose=()=>withTenant(session,tx=>findOpenShiftOfCashier(tx,session.user.tenantId,session.user.id,opening.branchId))
    expect(await choose()).toMatchObject({id:SHIFT_ID})
    expect((await closeShift(closeRequest(SHIFT_ID,'0.000'),{params:Promise.resolve({id:SHIFT_ID})})).status).toBe(200)
    expect(await choose()).toBeNull()
  })

  it('locks the opening before withdrawing and rejects another withdrawal after close',async()=>{
    await seedOpenShift(db)
    const session=buildSession()
    const [opening]=await db.select().from(schema.posOpeningEntries)
    const { NextRequest } = await import('next/server')
    const { PUT } = await import('../restaurant-orders/[id]/items/[itemId]/route')
    const { tenantId, branchId } = opening
    const [item] = await db.select().from(schema.items)
    const [order] = await db.insert(schema.restaurantOrders).values({
      tenantId, branchId, orderNo:'WITHDRAW-SHIFT', orderType:'takeaway', status:'open',
      subtotal:'20.000', total:'20.000', createdBy:session.user.id,
    }).returning()
    const [line] = await db.insert(schema.restaurantOrderItems).values({
      tenantId, orderId:order.id, itemId:item.id, itemName:item.name, quantity:2, unitPrice:'10.000',
    }).returning()
    const [batch] = await db.insert(schema.kitchenOrders).values({
      tenantId, restaurantOrderId:order.id, batchNo:1,
    }).returning()
    await db.insert(schema.kitchenOrderItems).values({
      tenantId, kitchenOrderId:batch.id, restaurantOrderItemId:line.id, submittedQuantity:2,
    })
    const withdraw = (quantity:number, expectedUpdatedAt:string) => PUT(new NextRequest(
      'http://localhost/api/restaurant-orders/'+order.id+'/items/'+line.id, {
        method:'PUT', headers:{'content-type':'application/json','Idempotency-Key':crypto.randomUUID()},
        body:JSON.stringify({quantity,expectedUpdatedAt,cancellationReason:'Wrong order'}),
      }), {params:Promise.resolve({id:order.id,itemId:line.id})})
    const queries = jest.spyOn(pglite, 'query')
    const first = await withdraw(1,order.updatedAt.toISOString())
    const statements = queries.mock.calls.map(([statement]) => String(statement))
    queries.mockRestore()
    const openingLock = statements.findIndex(sql => /from "pos_opening_entries"[\s\S]*for share/i.test(sql))
    const orderLock = statements.findIndex(sql => /from "restaurant_orders"[\s\S]*for update/i.test(sql))
    expect(openingLock).toBeGreaterThanOrEqual(0)
    expect(orderLock).toBeGreaterThan(openingLock)
    expect(first.status).toBe(200)
    const version = (await first.json()).updatedAt
    const facts = () => db.select().from(schema.restaurantOrderItemVoids)
    expect(await facts()).toMatchObject([{posOpeningEntryId:SHIFT_ID,quantity:1}])
    expect((await closeShift(closeRequest(SHIFT_ID,'0.000'),{params:Promise.resolve({id:SHIFT_ID})})).status).toBe(200)
    expect((await withdraw(0,version)).status).toBe(409)
    expect(await facts()).toMatchObject([{posOpeningEntryId:SHIFT_ID,quantity:1}])
    expect(await db.select().from(schema.restaurantOrderItems)).toMatchObject([{id:line.id,quantity:1}])
  })
})
