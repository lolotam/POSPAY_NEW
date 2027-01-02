/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { ledger } from '@/lib/db/test-support/offline-ledger'
import { captureTenantSnapshot, createLegacyItem, createUomTenant, expectUnchanged, setStock } from '@/lib/uom/test-support/fixtures'
import { POST as createProfile } from '@/app/api/pos-profiles/route'
import { POST as createMode, GET as listModes } from '@/app/api/accounting/modes-of-payment/route'
import { PUT as updateMode } from '@/app/api/accounting/modes-of-payment/[id]/route'
import { GET as current, POST as open } from '@/app/api/pos-opening-entries/route'
import { POST as sell } from '@/app/api/sales/route'

let mockActor: { id: string; tenantId: string; role: 'owner' | 'cashier' }
let mockPool: ReturnType<typeof pgliteAsPool>
jest.mock('@/lib/db/pool', () => ({ getTenantPool: () => mockPool, getSharedPool: () => mockPool, closeSharedPool: jest.fn() }))
jest.mock('@/lib/auth', () => ({
  authWithCompany: async () => ({ user: { ...mockActor, mode: 'company', businessType: 'salon', isOwner: mockActor.role === 'owner' } }),
  resolveUserIdRequired: async () => mockActor.id, resolveUserId: async () => mockActor.id,
}))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: async () => null }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), broadcastChange: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn(), logWarning: jest.fn() }))
jest.mock('@/lib/ai/anomaly-detector', () => ({ checkSaleAnomalies: jest.fn(), checkRefundAnomalies: jest.fn(), checkDuplicateTransaction: jest.fn() }))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))

const get = (path: string) => new NextRequest(`http://localhost/api/${path}`)
function write(path: string, body: object, method = 'POST', key = randomUUID()) {
  return new NextRequest(`http://localhost/api/${path}`, { method, body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key } })
}
async function data(result: Promise<Response | undefined>, status = 200) {
  const response = await result
  const body = await response?.json()
  if (response?.status !== status) throw new Error(`Expected ${status}, received ${response?.status}: ${body?.code ?? body?.error}`)
  return body
}

it('S014/S090: disabling a used card mode removes it from the cashier choices without changing prior posting or accepting a cash fallback', async () => {
  const pg = await createMigratedPglite()
  const role = process.env.DATABASE_APP_ROLE
  const network = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network disabled'))
  try {
    process.env.DATABASE_APP_ROLE = 'app_user'
    const pool = pgliteAsPool(pg)
    mockPool = Object.assign(pool, { query: (await pool.connect()).query })
    const a = await createUomTenant(pg, 'p08-modes')
    const b = await createUomTenant(pg, 'p08-modes-control')
    const { tenantId, userId, customerId, warehouseId, branchId } = a
    const owner = { tenantId, id: userId, role: 'owner' as const }
    const cashier = { tenantId, id: randomUUID(), role: 'cashier' as const }
    const other = { ...cashier, id: randomUUID() }
    const bank = randomUUID()
    const costCenterId = randomUUID()
    const { accounts } = await ledger({ pg, a }, true)
    const tables = ['sales', 'sale_items', 'payments', 'gl_entries', 'stock_movements', 'warehouse_stock', 'salon_commission_entries']
    const control = await captureTenantSnapshot(pg, b.tenantId, tables)
    await pg.query("UPDATE tenants SET business_type='salon' WHERE id=$1", [tenantId])
    await pg.query("UPDATE activities SET business_type='salon' WHERE tenant_id=$1", [tenantId])
    await pg.query(`INSERT INTO salon_commission_activations (tenant_id,epoch,activated_at,writer_version,pool_zone)
      VALUES ($1,1,now(),'salon-4-5/1','UTC')`, [tenantId])
    for (const actor of [cashier, other]) {
      await pg.query(`INSERT INTO users (tenant_id,id,full_name,email,password_hash,role,access_mode)
        VALUES ($1,$2,'Cashier',$3,'fixture','cashier','company')`, [tenantId, actor.id, `${actor.id}@example.test`])
    }
    await pg.query(`INSERT INTO cost_centers (tenant_id,id,name) VALUES ($1,$2,'Sales')`, [tenantId, costCenterId])
    await pg.query(`INSERT INTO chart_of_accounts (tenant_id,id,account_number,name,root_type,account_type,currency)
      VALUES ($1,$2,'1210','Counter card','asset','bank','KWD')`, [tenantId, bank])
    const itemId = await createLegacyItem(pg, tenantId, { name: 'Comb', sellingPrice: '3.500', costPrice: '1.000' })
    await setStock(pg, tenantId, warehouseId, itemId, '5.000')
    mockActor = owner
    const modes = 'accounting/modes-of-payment'
    const add = (methodKey: string, type: string, defaultAccountId: string) =>
      data(createMode(write(modes, { name: methodKey, methodKey, type, defaultAccountId })), 201)
    expect(await add('cash', 'cash', accounts.cash)).toMatchObject({ methodKey: 'cash', defaultAccountId: accounts.cash })
    const card = await add('card', 'bank', bank)
    expect(card).toMatchObject({ methodKey: 'card', isEnabled: true, defaultAccountId: bank })
    const profile = await data(createProfile(write('pos-profiles', { warehouseId, costCenterId, name: 'Counter',
      userIds: [cashier.id], paymentMethods: ['cash', 'card'] })))
    expect(profile).toMatchObject({ branchId, warehouseId, users: [{ userId: cashier.id }] })
    const start = () => open(write('pos-opening-entries', { posProfileId: profile.id, openingBalances: [{ paymentMethod: 'cash', amount: '20.000' }] }))
    const load = () => data(current(get('pos-opening-entries?current=true')))
    mockActor = other
    await data(start(), 403)
    mockActor = cashier
    const shift = await data(start())
    expect(shift).toMatchObject({ posProfileId: profile.id, branchId, warehouseId, userId: cashier.id, status: 'open' })
    const choices = async () => {
      const refreshed = await load()
      expect(refreshed).toMatchObject({ hasOpenShift: true, shift: { id: shift.id, posProfileId: profile.id } })
      return refreshed.shift.posProfile.paymentMethods.map((row: { paymentMethod: string }) => row.paymentMethod).sort()
    }
    expect(await choices()).toEqual(['card', 'cash'])
    const sale = { customerId, warehouseId, posOpeningEntryId: shift.id, subtotal: '3.500', total: '3.500', tax: 0, discount: 0,
      cartItems: [{ itemId, name: 'Comb', quantity: 1, unitPrice: '3.500' }], payments: [{ method: 'card', amount: '3.500' }] }
    const before = await captureTenantSnapshot(pg, tenantId, tables)
    mockActor = other
    expect(await load()).toMatchObject({ hasOpenShift: false, shift: null })
    expect(await data(sell(write('sales', sale)), 403)).toMatchObject({ reason: 'CASHIER_NOT_OWNER' })
    await expectUnchanged(pg, tenantId, before)
    mockActor = cashier
    const key = randomUUID()
    const submit = () => sell(write('sales', sale, 'POST', key))
    const invoice = await data(submit())
    const posted = await captureTenantSnapshot(pg, tenantId, tables)
    expect(posted.payments).toMatchObject([{ sale_id: invoice.id, method: 'card', amount: '3.500' }])
    expect(posted.gl_entries.filter(row => row.account_id === bank)).toMatchObject([{ voucher_id: invoice.id, debit: '3.500' }])
    expect(posted.gl_entries.filter(row => row.account_id === accounts.cash)).toEqual([])
    const disable = () => updateMode(write(`${modes}/${card.id}`, { isEnabled: false }, 'PUT'), { params: Promise.resolve({ id: card.id }) })
    await data(disable(), 403)
    mockActor = owner
    expect(await data(disable())).toMatchObject({ id: card.id, isEnabled: false, defaultAccountId: bank })
    expect(await data(listModes(get(`${modes}?enabled=true&all=true`)))).toMatchObject([{ methodKey: 'cash' }])
    mockActor = cashier
    const reloaded = await choices()
    const replay = await submit()
    expect(replay.headers.get('Idempotent-Replay')).toBe('true')
    expect(await data(Promise.resolve(replay))).toEqual(invoice)
    await expectUnchanged(pg, tenantId, posted)
    const next = await sell(write('sales', sale))
    const after = await captureTenantSnapshot(pg, tenantId, tables)
    await expectUnchanged(pg, b.tenantId, control)
    expect(network).not.toHaveBeenCalled()
    expect({ reloaded, accepted: next.ok, invoices: after.sales.length, stock: after.warehouse_stock[0].current_stock,
      cashDebits: after.gl_entries.filter(row => row.account_id === accounts.cash).map(row => row.debit),
      bankDebits: after.gl_entries.filter(row => row.account_id === bank).map(row => row.debit),
    }).toEqual({ reloaded: ['cash'], accepted: false, invoices: 1, stock: '4.000', cashDebits: [], bankDebits: ['3.500'] })
    await expectUnchanged(pg, tenantId, posted)
  } finally {
    network.mockRestore()
    if (role === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = role
    await pg.close()
  }
}, 90000)
