/** @jest-environment node */

import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { POST as createCustomer } from '@/app/api/customers/route'
import { POST as previewBooking } from '@/app/api/service-appointments/preview/route'
import { POST as book } from '@/app/api/service-appointments/route'
import { POST as advanceBooking } from '@/app/api/service-appointments/[id]/status/route'
import { GET as bookingDraft } from '@/app/api/service-appointments/[id]/pos-draft/route'
import { POST as openShift } from '@/app/api/pos-opening-entries/route'
import { POST as sell } from '@/app/api/sales/route'
import { GET as invoice } from '@/app/api/sales/[id]/route'
import { POST as reprice } from '@/app/api/items/bulk-price-update/route'
import { seedBookingCompany, seedBookingShift } from '@/lib/appointments/booking/test-support/fixtures'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { ledger } from '@/lib/db/test-support/offline-ledger'
import { captureTenantSnapshot, expectUnchanged } from '@/lib/uom/test-support/fixtures'

let mockActor: { id: string; tenantId: string }
let mockPool: ReturnType<typeof pgliteAsPool>
jest.mock('@/lib/db/pool', () => ({ getTenantPool: () => mockPool, getSharedPool: () => mockPool, closeSharedPool: jest.fn() }))
jest.mock('@/lib/auth', () => ({
  auth: async () => ({ user: { ...mockActor, mode: 'company', businessType: 'salon', role: 'owner', isOwner: true } }),
  authWithCompany: async () => ({ user: { ...mockActor, mode: 'company', businessType: 'salon', role: 'owner', isOwner: true } }),
  resolveUserIdRequired: async () => mockActor.id,
  resolveUserId: async () => mockActor.id,
}))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: async () => null }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), broadcastChange: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn(), logWarning: jest.fn() }))
jest.mock('@/lib/ai/anomaly-detector', () => ({ checkSaleAnomalies: jest.fn(), checkRefundAnomalies: jest.fn(), checkDuplicateTransaction: jest.fn() }))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))
jest.mock('@/lib/notifications/auto-trigger', () => ({ triggerNotification: jest.fn() }))

const context = (id: string) => ({ params: Promise.resolve({ id }) })
const read = (path: string) => new NextRequest(`http://localhost/api/${path}`)
const write = (path: string, body: object) => new NextRequest(`http://localhost/api/${path}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() }, body: JSON.stringify(body),
})
async function result<T>(operation: Promise<Response | undefined>, expected: number): Promise<T> {
  const response = await operation
  const body = await response?.json()
  if (response?.status !== expected) throw Error(`Expected ${expected}, got ${response?.status}: ${JSON.stringify(body)}`)
  return body as T
}

it('S012/S010 retains the booked customer and historical invoice line after repricing that visit’s service', async () => {
  const previousRole = process.env.DATABASE_APP_ROLE
  const pg = await createMigratedPglite()
  const network = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network disabled for phase 02 fixture'))
  try {
    process.env.DATABASE_APP_ROLE = 'app_user'
    const pool = pgliteAsPool(pg)
    mockPool = Object.assign(pool, { query: (await pool.connect()).query })
    const a = await seedBookingCompany(pg.query.bind(pg))
    const b = await seedBookingCompany(pg.query.bind(pg))
    const { tenantId, actor, east, staff, item, customer: controlCustomer } = a
    mockActor = { tenantId, id: actor }
    const day = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
    await seedBookingShift(pg.query.bind(pg), a, { day })
    await pg.query("UPDATE items SET selling_price='8.000' WHERE tenant_id=$1 AND id=$2", [tenantId, item])
    await pg.query(`INSERT INTO salon_commission_activations (tenant_id,epoch,activated_at,writer_version,pool_zone)
      VALUES ($1,1,now(),'salon-4-5/1','UTC')`, [tenantId])
    const [warehouseId, profileId, controlItem, planId] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()]
    const plan = JSON.stringify({ base: { enabled: true, calc: { kind: 'PCT', bps: 1000 } },
      tiers: { enabled: false }, package_sale: { enabled: false }, commissionableLines: 'services' })
    await pg.query("INSERT INTO commission_plans (tenant_id,id,name,plan) VALUES ($1,$2,'Fixture service commission',$3::jsonb)", [tenantId, planId, plan])
    await pg.query(`INSERT INTO commission_plan_versions (tenant_id,plan_id,user_id,version,effective_from,plan)
      VALUES ($1,$2,$3,1,'2020-01-01',$4::jsonb)`, [tenantId, planId, staff, plan])
    await pg.query(`INSERT INTO items (id,tenant_id,name,kind,duration_minutes,track_stock,selling_price)
      VALUES ($1,$2,'Control service','service',30,false,'4.000')`, [controlItem, tenantId])
    await pg.query("INSERT INTO warehouses (id,tenant_id,branch_id,name,code) VALUES ($1,$2,$3,'Fixture counter','CTR')", [warehouseId, tenantId, east])
    await pg.query("INSERT INTO pos_profiles (id,tenant_id,branch_id,warehouse_id,name) VALUES ($1,$2,$3,$4,'Fixture counter')", [profileId, tenantId, east, warehouseId])
    await pg.query('INSERT INTO pos_profile_users (tenant_id,pos_profile_id,user_id) VALUES ($1,$2,$3)', [tenantId, profileId, actor])
    await pg.query("INSERT INTO pos_profile_payment_methods (tenant_id,pos_profile_id,payment_method,sort_order) VALUES ($1,$2,'cash',0)", [tenantId, profileId])
    const { accounts } = await ledger({ pg, a }, false)
    await pg.query("INSERT INTO modes_of_payment (tenant_id,name,type,method_key,default_account_id) VALUES ($1,'Cash','cash','cash',$2)", [tenantId, accounts.cash])
    const controlTables = ['customers', 'service_appointments', 'service_deposit_events', 'sales', 'sale_items', 'payments', 'items']
    const foreign = await captureTenantSnapshot(pg, b.tenantId, controlTables)
    const customerName = 'Synthetic booked customer'
    const { id: customerId } = await result<{ id: string }>(createCustomer(write('customers', { name: customerName, phone: '00002012' })), 200)
    expect(customerId).not.toBe(controlCustomer)
    const readControl = async () => (await pg.query('SELECT id,name,balance FROM customers WHERE tenant_id=$1 AND id=$2', [tenantId, controlCustomer])).rows
    const controlBefore = await readControl()
    expect(controlBefore).toHaveLength(1)

    const selection = { branchId: east, staffUserId: staff, customerId, serviceItemIds: [item], scheduledDate: day, scheduledTime: '09:00' }
    const { previewRevision } = await result<{ previewRevision: string }>(previewBooking(write('service-appointments/preview', selection)), 200)
    const visit = await result<{ id: string; version: number }>(book(write('service-appointments', { ...selection, previewRevision })), 201)
    let version = visit.version
    for (const action of ['confirm', 'arrive']) {
      const next = await result<{ version: number }>(advanceBooking(write(`service-appointments/${visit.id}/status`, { action, expectedVersion: version }), context(visit.id)), 200)
      version = next.version
    }
    const draft = await result<{ appointment: { id: string; version: number; depositVersion: number | null }; customerId: string;
      lines: { itemId: string; performers: { userId: string; shareBps: number }[] }[] }>(
      bookingDraft(read(`service-appointments/${visit.id}/pos-draft?branchId=${east}&expectedVersion=${version}`), context(visit.id)), 200)
    expect(draft).toMatchObject({ customerId, appointment: { id: visit.id, version, depositVersion: null }, lines: [{ itemId: item }] })
    const { id: openingId } = await result<{ id: string }>(openShift(write('pos-opening-entries', { posProfileId: profileId, openingBalances: [{ paymentMethod: 'cash', amount: '0.000' }] })), 200)
    const payment = { appointment: draft.appointment, customerId: draft.customerId, warehouseId, posOpeningEntryId: openingId,
      cartItems: draft.lines.map(line => ({ ...line, name: 'Service', quantity: 1, unitPrice: '8.000', total: '8.000' })),
      subtotal: '8.000', total: '8.000', discount: 0, tax: 0, payments: [{ method: 'cash', amount: '8.000' }] }
    const sameCompanyBefore = await captureTenantSnapshot(pg, tenantId, ['sales', 'sale_items', 'payments', 'service_deposit_events'])
    await result(sell(write('sales', { ...payment, customerId: controlCustomer })), 409)
    await expectUnchanged(pg, tenantId, sameCompanyBefore)
    const { id: saleId } = await result<{ id: string }>(sell(write('sales', payment)), 200)
    expect((await pg.query(`SELECT v.customer_id AS booked_customer, s.customer_id AS billed_customer, v.branch_id AS booked_branch, s.branch_id AS billed_branch,
      e.amount::text AS deposit_applied, s.pos_opening_entry_id AS opening_id
      FROM service_appointments v JOIN service_deposits d ON d.tenant_id=v.tenant_id AND d.appointment_id=v.id
      JOIN service_deposit_events e ON e.tenant_id=d.tenant_id AND e.deposit_id=d.id AND e.kind='decision' AND e.reference='checkout'
      JOIN sales s ON s.tenant_id=e.tenant_id AND s.id=e.operation_id
      WHERE v.tenant_id=$1 AND v.id=$2 AND s.id=$3`, [tenantId, visit.id, saleId])).rows)
      .toEqual([{ booked_customer: customerId, billed_customer: customerId, booked_branch: east, billed_branch: east, deposit_applied: '0.000', opening_id: openingId }])

    type Invoice = { id: string; customerId: string; total: string; items: { id: string; itemId: string; unitPrice: string; total: string; quantity: string }[] }
    const receipt = () => result<Invoice>(invoice(read(`sales/${saleId}`), context(saleId)), 200)
    const invoiceLine = ({ items }: Invoice) => items.map(({ id, itemId, unitPrice, total, quantity }) => ({ id, itemId, unitPrice, total, quantity }))
    const before = await receipt()
    expect(before).toMatchObject({ id: saleId, customerId, total: '8.000' })
    expect(invoiceLine(before)).toEqual([expect.objectContaining({
      itemId: item, unitPrice: expect.stringMatching(/^8(?:\.0{1,3})?$/), total: expect.stringMatching(/^8(?:\.0{1,3})?$/),
    })])
    const invoiceFacts = await captureTenantSnapshot(pg, tenantId, ['sales', 'sale_items', 'payments', 'stock_movements', 'service_appointments', 'service_deposit_events'])
    expect(await result(reprice(write('items/bulk-price-update', { updates: [{ itemId: item, sellingPrice: '8.500' }] })), 200)).toMatchObject({ updated: 1 })
    const price = async (id: string) => (await pg.query<{ selling_price: string }>('SELECT selling_price FROM items WHERE tenant_id=$1 AND id=$2', [tenantId, id])).rows[0].selling_price
    expect(await price(item)).toBe('8.500')
    expect(await price(controlItem)).toBe('4.000')
    const after = await receipt()
    expect(after).toMatchObject({ id: before.id, customerId: before.customerId, total: before.total })
    expect(invoiceLine(after)).toEqual(invoiceLine(before))
    await expectUnchanged(pg, tenantId, invoiceFacts)
    expect(await readControl()).toEqual(controlBefore)
    mockActor = { tenantId: b.tenantId, id: b.actor }
    await result(invoice(read(`sales/${saleId}`), context(saleId)), 404)
    await expectUnchanged(pg, b.tenantId, foreign)
    expect(network).not.toHaveBeenCalled()
  } finally {
    network.mockRestore()
    if (previousRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = previousRole
    await pg.close()
  }
}, 90000)
