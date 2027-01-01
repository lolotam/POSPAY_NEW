/** @jest-environment node */

import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { POST as sell } from '@/app/api/sales/route'
import { db, closeAllPools } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { buildSession, saleBody, salesRequest, seedCompany, seedOpenShift, SHIFT_ID } from '@/lib/db/test-support/shift-checkout'
import { captureTenantSnapshot, expectUnchanged } from '@/lib/uom/test-support/fixtures'

let mockPg: Awaited<ReturnType<typeof createMigratedPglite>>
let mockAvailable = Promise.resolve()

jest.mock('@/lib/db/pool', () => {
  const connect = async () => {
    const previous = mockAvailable
    let release!: () => void
    mockAvailable = new Promise<void>(resolve => { release = resolve })
    await previous
    return { ...await pgliteAsPool(mockPg).connect(), release }
  }
  const pool = () => ({ connect, async query(...args: Parameters<Awaited<ReturnType<typeof connect>>['query']>) {
    const client = await connect()
    try { return await client.query(...args) } finally { client.release() }
  } })
  return { getTenantPool: pool, getSharedPool: pool, closeSharedPool: jest.fn() }
})
jest.mock('@/lib/auth', () => ({
  ...jest.requireActual('@/lib/auth/resolve-user'),
  authWithCompany: async () => {
    const session = buildSession()
    return { user: { ...session.user, businessType: 'salon' } }
  },
}))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: async () => null }))
jest.mock('@/lib/websocket/broadcast', () => ({ broadcastChange: jest.fn(), broadcastAccountChange: jest.fn(), logAndBroadcast: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn(), logWarning: jest.fn() }))
jest.mock('@/lib/ai/anomaly-detector', () => ({ checkSaleAnomalies: jest.fn(), checkRefundAnomalies: jest.fn(), checkDuplicateTransaction: jest.fn() }))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))
jest.mock('@/lib/notifications/auto-trigger', () => ({ triggerNotification: jest.fn() }))

it('S015 earns, spends and restores points for one customer without multiplying a same-key sale or return', async () => {
  const originalRole = process.env.DATABASE_APP_ROLE
  const noNetwork = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network disabled for loyalty fixture'))
  try {
    mockPg = await createMigratedPglite()
    process.env.DATABASE_APP_ROLE = 'app_user'
    const { user: { tenantId } } = buildSession()
    await seedCompany(db)
    await seedOpenShift(db)
    const baseSale = saleBody({ unitPrice: 10, total: 10, posOpeningEntryId: SHIFT_ID })
    const customerId = String(baseSale.customerId)
    const sameCustomer = and(eq(schema.customers.tenantId, tenantId), eq(schema.customers.id, customerId))
    await db.update(schema.tenants).set({ businessType: 'salon' }).where(eq(schema.tenants.id, tenantId))
    await db.update(schema.activities).set({ businessType: 'salon' }).where(eq(schema.activities.tenantId, tenantId))
    await mockPg.query(`INSERT INTO salon_commission_activations (tenant_id,epoch,activated_at,writer_version,pool_zone)
      VALUES ($1,1,now(),'salon-4-5/1','UTC')`, [tenantId])
    await db.update(schema.customers).set({ loyaltyPoints: 0, loyaltyTier: 'bronze' }).where(sameCustomer)
    await db.insert(schema.loyaltyPrograms).values({ tenantId, name: 'Synthetic rewards', collectionFactor: '10.0000',
      conversionFactor: '0.0100', minRedemptionPoints: 1, status: 'active' })
    await db.insert(schema.loyaltyTiers).values({ tenantId, tier: 'bronze', name: 'Bronze', minPoints: 0, earnRate: '1.00', redeemRate: '1.00', isActive: true })
    const control = randomUUID()
    await db.insert(schema.tenants).values({ id: control, slug: control, name: 'Synthetic control', email: 'control@example.test', currency: 'KWD' })
    await db.insert(schema.customers).values({ tenantId: control, name: 'Control points', loyaltyPoints: 123 })
    const tables = ['customers', 'loyalty_transactions', 'sales', 'sale_items', 'payments', 'refunds', 'gl_entries']
    const outside = await captureTenantSnapshot(mockPg, control, tables)
    const snapshot = () => captureTenantSnapshot(mockPg, tenantId, tables)
    const points = async () => (await db.select({ points: schema.customers.loyaltyPoints }).from(schema.customers).where(sameCustomer))[0].points
    const post = async (input: Record<string, unknown>, key: string, status = 200) => {
      const response = await sell(salesRequest(input, key))
      const body = await response.json() as { id: string; total: string }
      if (response.status !== status) throw Error(`Expected ${status}, received ${response.status}: ${JSON.stringify(body)}`)
      return { body, replay: response.headers.get('Idempotent-Replay') }
    }

    const earn = await post(baseSale, randomUUID())
    expect(earn.body.total).toBe('10.000')
    expect(await points()).toBe(100)
    const redemption = { ...saleBody({ unitPrice: 10, total: 9.6, posOpeningEntryId: SHIFT_ID }), loyaltyPointsRedeemed: 40 }
    const saleKey = randomUUID()
    const spend = await post(redemption, saleKey)
    expect(spend.body.total).toBe('9.600')
    expect(await points()).toBe(156)
    const spent = await snapshot()
    expect(spent.loyalty_transactions).toHaveLength(3)
    expect(spent.loyalty_transactions).toEqual(expect.arrayContaining([
      expect.objectContaining({ sale_id: earn.body.id, customer_id: customerId, type: 'earn', points: 100, balance_after: 100 }),
      expect.objectContaining({ sale_id: spend.body.id, customer_id: customerId, type: 'redeem', points: -40, balance_after: 60 }),
      expect.objectContaining({ sale_id: spend.body.id, customer_id: customerId, type: 'earn', points: 96, balance_after: 156 }),
    ]))
    expect(await post(redemption, saleKey)).toEqual({ body: spend.body, replay: 'true' })
    await expectUnchanged(mockPg, tenantId, spent)

    const lines = baseSale.cartItems as { itemId: string; name: string; unitPrice: number; quantity: number }[]
    const originalLine = spent.sale_items.find(row => row.sale_id === spend.body.id && row.item_id === lines[0].itemId)
    expect(originalLine?.id).toBeDefined()
    const returned = { ...baseSale, payments: undefined, cartItems: lines.map(line => ({ ...line, originalSaleItemId: originalLine!.id, quantity: -1 })),
      subtotal: -10, total: -10, isReturn: true, returnAgainst: spend.body.id, refundMethod: 'cash', paymentMethod: 'cash', amountPaid: 0 }
    const returnKey = randomUUID()
    const refund = await post(returned, returnKey)
    expect(await points()).toBe(100)
    const restored = await snapshot()
    expect(restored.sales).toHaveLength(3)
    const adjustments = restored.loyalty_transactions.filter(row => row.sale_id === refund.body.id)
    expect(adjustments).toHaveLength(2)
    expect(adjustments).toEqual(expect.arrayContaining([
      expect.objectContaining({ customer_id: customerId, type: 'reversal', points: -96 }),
      expect.objectContaining({ customer_id: customerId, type: 'restore', points: 40 }),
    ]))
    expect(await post(returned, returnKey)).toEqual({ body: refund.body, replay: 'true' })
    await expectUnchanged(mockPg, tenantId, restored)
    await expectUnchanged(mockPg, control, outside)
    expect(noNetwork).not.toHaveBeenCalled()
  } finally {
    noNetwork.mockRestore()
    await closeAllPools()
    await mockPg?.close()
    if (originalRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalRole
  }
}, 90000)
