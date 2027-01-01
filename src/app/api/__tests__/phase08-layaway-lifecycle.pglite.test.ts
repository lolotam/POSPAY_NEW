/** @jest-environment node */
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { captureTenantSnapshot, createLegacyItem, createUomTenant, expectUnchanged, setStock } from '@/lib/uom/test-support/fixtures'
import { ledger } from '@/lib/db/test-support/offline-ledger'
import { POST as create } from '@/app/api/layaways/route'
import { GET as read, PUT as change } from '@/app/api/layaways/[id]/route'
import { POST as instalment } from '@/app/api/layaways/[id]/payments/route'
import { POST as complete } from '@/app/api/layaways/[id]/complete/route'

let mockPool: ReturnType<typeof pgliteAsPool>
let mockActor: { id: string; tenantId: string }
jest.mock('@/lib/db/pool', () => ({ getTenantPool: () => mockPool, getSharedPool: () => mockPool, closeSharedPool: jest.fn() }))
jest.mock('@/lib/auth', () => ({
  authWithCompany: async () => ({ user: { ...mockActor, mode: 'company', businessType: 'salon', role: 'owner', isOwner: true } }),
  resolveUserIdRequired: async () => mockActor.id,
}))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: async () => null }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), broadcastChange: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn(), logWarning: jest.fn() }))

let pg: Awaited<ReturnType<typeof createMigratedPglite>>
const role = process.env.DATABASE_APP_ROLE
beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  pg = await createMigratedPglite()
  const pool = pgliteAsPool(pg)
  mockPool = Object.assign(pool, { query: (await pool.connect()).query })
}, 90000)
afterAll(async () => {
  if (role === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = role
  await pg?.close()
})
beforeEach(() => { jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network disabled')) })
afterEach(() => {
  expect(globalThis.fetch).not.toHaveBeenCalled()
  jest.restoreAllMocks()
})

function write(path: string, body: object, method = 'POST') {
  return new NextRequest(`http://localhost/api/layaways${path}`, { method, body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' } })
}
async function data(result: Promise<Response | undefined>, status = 200) {
  const response = await result
  const body = await response?.json()
  if (response?.status !== status) throw new Error(`Expected ${status}, received ${response?.status}: ${body?.code ?? body?.error}`)
  return body
}

it.each(['complete', 'cancel', 'one-fil-over'] as const)('S020: reconciles deposit, final instalment and original receipts through %s', async scenario => {
  const a = await createUomTenant(pg, `p08-lay-${scenario}`)
  const b = await createUomTenant(pg, `p08-control-${scenario}`)
  const { tenantId, userId, customerId, warehouseId, branchId } = a
  mockActor = { tenantId, id: userId }
  await pg.query("UPDATE tenants SET business_type='salon' WHERE id=$1", [tenantId])
  await pg.query("UPDATE activities SET business_type='salon' WHERE tenant_id=$1", [tenantId])
  await pg.query(`INSERT INTO salon_commission_activations (tenant_id,epoch,activated_at,writer_version,pool_zone)
    VALUES ($1,1,now(),'salon-4-5/1','UTC')`, [tenantId])
  const { accounts } = await ledger({ pg, a }, true)
  const { cash, advance, receivable, stock, cogs, income } = accounts
  const itemId = await createLegacyItem(pg, tenantId, { name: 'Styling kit', costPrice: '4.000', sellingPrice: '10.000' })
  await setStock(pg, tenantId, warehouseId, itemId, '5.000')
  const tables = ['layaways', 'layaway_items', 'layaway_payments', 'sales', 'sale_items', 'payments', 'gl_entries',
    'stock_movements', 'warehouse_stock', 'customers', 'customer_credit_transactions']
  const control = await captureTenantSnapshot(pg, b.tenantId, tables)
  const snapshot = () => captureTenantSnapshot(pg, tenantId, tables)
  const balances = async () => Object.fromEntries((await pg.query<{ id: string; net: string }>(
    `SELECT account_id AS id,sum(debit-credit)::numeric(16,3)::text AS net FROM gl_entries WHERE tenant_id=$1 GROUP BY account_id`,
    [tenantId])).rows.map(row => [row.id, row.net]))
  const { id, layawayNo } = await data(create(write('', { customerId, depositAmount: '3.000', taxAmount: 0,
    items: [{ itemId, itemName: 'Styling kit', quantity: 1, unitPrice: 10 }] })))
  const context = { params: Promise.resolve({ id }) }
  const detail = () => read(new NextRequest(`http://localhost/api/layaways/${id}`), context)
  const pay = (amount: string) => instalment(write(`/${id}/payments`, { amount, paymentMethod: 'cash' }), context)
  const convert = () => complete(write(`/${id}/complete`, { warehouseId }), context)
  expect(await data(detail())).toMatchObject({ id, layawayNo, status: 'active', paidAmount: '3.000', balanceDue: '7.000',
    items: [{ itemId }], payments: [{ amount: '3.000', paymentMethod: 'cash' }] })
  expect(await balances()).toEqual({ [cash]: '3.000', [advance]: '-3.000' })
  const active = await snapshot()
  expect(active.sales).toEqual([])
  expect(active.stock_movements).toEqual([])
  mockActor = { tenantId: b.tenantId, id: b.userId }
  await data(detail(), 404)
  mockActor = { tenantId, id: userId }
  await data(convert(), 400)
  expect(await data(pay('7.011'), 400)).toMatchObject({ error: expect.stringContaining('7.000') })
  await expectUnchanged(pg, tenantId, active)
  const amount = scenario === 'one-fil-over' ? '7.001' : '7.000'
  expect(await data(pay(amount))).toMatchObject({ layawayStatus: 'fully_paid', remaining: '0.000', newPaidAmount: '10.000', payment: { amount: '7.000' } })
  const paid = await snapshot()
  expect(paid.layaway_payments).toHaveLength(2)
  expect(paid.layaway_payments.map(row => row.amount).sort()).toEqual(['3.000', '7.000'])
  expect(await balances()).toEqual({ [cash]: '10.000', [advance]: '-10.000' })
  await data(pay(amount), 400)
  await expectUnchanged(pg, tenantId, paid)
  if (scenario === 'cancel') {
    const cancel = () => change(write(`/${id}`, { status: 'cancelled', cancellationReason: 'Customer request' }, 'PUT'), context)
    await data(cancel())
    const cancelled = await snapshot()
    expect(cancelled.layaways).toMatchObject([{ id, status: 'cancelled' }])
    expect(cancelled.customers).toMatchObject([{ id: customerId, balance: '10.000' }])
    expect(cancelled.customer_credit_transactions).toMatchObject([{ reference_id: id, reference_type: 'layaway', type: 'refund', amount: '10.000' }])
    expect(cancelled.sales).toEqual([])
    expect(cancelled.payments).toEqual([])
    expect(cancelled.stock_movements).toEqual([])
    expect(cancelled.warehouse_stock).toEqual(active.warehouse_stock)
    expect(await balances()).toEqual({ [cash]: '10.000', [advance]: '-10.000' })
    await data(cancel(), 400)
    await data(convert(), 400)
    await expectUnchanged(pg, tenantId, cancelled)
  } else {
    const { sale } = await data(convert())
    expect(sale).toMatchObject({ id: expect.any(String), invoiceNo: expect.any(String) })
    const completed = await snapshot()
    expect(completed.layaways).toMatchObject([{ id, status: 'completed', balance_due: '0.000' }])
    expect(completed.layaway_payments).toEqual(paid.layaway_payments)
    expect(completed.sales).toMatchObject([{ id: sale.id, invoice_no: sale.invoiceNo, branch_id: branchId, paid_amount: '10.000', total: '10.000' }])
    expect(completed.payments).toMatchObject([{ sale_id: sale.id, amount: '10.000', reference: `LAYAWAY_SUMMARY:${layawayNo}`, received_by: null }])
    expect(completed.stock_movements).toMatchObject([{ reference_id: sale.id, type: 'out', item_id: itemId, quantity: '1.000' }])
    expect(completed.warehouse_stock).toMatchObject([{ current_stock: '4.000' }])
    expect(completed.customer_credit_transactions).toEqual([])
    expect(await balances()).toEqual({ [cash]: '10.000', [advance]: '0.000', [receivable]: '0.000', [income]: '-10.000', [cogs]: '4.000', [stock]: '-4.000' })
    await data(convert(), 400)
    await expectUnchanged(pg, tenantId, completed)
  }
  await expectUnchanged(pg, b.tenantId, control)
}, 60000)
