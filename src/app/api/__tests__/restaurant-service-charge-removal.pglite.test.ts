/** @jest-environment node */
import { isDate } from 'node:util/types'
import { NextRequest } from 'next/server'
import { f, pg, pay, request } from '@/lib/db/test-support/kitchen-settlement'
import { ledger } from '@/lib/db/test-support/offline-ledger'
import {
  assertRemovedBillFinancials,
  type RemovedBillLedgerAccounts,
} from '@/lib/db/test-support/service-charge-removed-financials'
import { authWithCompany } from '@/lib/auth'
import { POST as createOrder } from '../restaurant-orders/route'
import { POST as removeServiceChargeRoute } from '../restaurant-orders/[id]/service-charge/remove/route'
import { POST as addItem } from '../restaurant-orders/[id]/items/route'
import { GET as getOrder } from '../restaurant-orders/[id]/route'
import { GET as getSale } from '../sales/[id]/route'
import { toMinor } from '@/lib/money'
import { receiptDocument } from '@/lib/print/saved-receipt'
import { capturePrintContext, createPrintFormatting } from '@/lib/print/print-context'
import { publicNumber } from '@/lib/print/documents'

type ReceiptSale = Parameters<typeof receiptDocument>[0]
const FMT = createPrintFormatting(capturePrintContext({ locale: 'en', currency: 'KWD' }))

function rowText(html: string, label: string): string[] {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(`<span>${escaped}</span><span[^>]*>(.*?)</span>`, 'g')
  return Array.from(html.matchAll(pattern), (m) => m[1].replace(/<[^>]+>/g, '').trim())
}

interface BillJson {
  id: string
  orderNo: string
  updatedAt: string
  subtotal: string
  taxAmount: string
  total: string
  servicePolicyRevision: number | null
  serviceRateBps: number | null
  serviceBase: string | null
  serviceAmount: string | null
  serviceCurrency: string | null
  items: Array<{ id: string; itemId: string | null; itemName: string }>
}

interface RemovalRow {
  service_amount: string | null
  service_removed_amount: string | null
  service_removal_id: string | null
  service_removed_at: Date | null
  service_rate_bps: number | null
  service_policy_revision: number | null
  service_currency: string | null
  service_base: string | null
  total: string
}

interface ActivityRow {
  user_id: string | null
  action: string
  entity_type: string
  entity_id: string | null
  entity_name: string | null
  metadata: Record<string, unknown>
}

async function resetPolicy(enabled = true, rateBps: number | null = 1000, revision = 1) {
  await pg.query(
    `update tenants set service_charge_enabled=$1, service_charge_rate_bps=$2,
      service_charge_revision=$3, service_charge_updated_at=now() where id=$4`,
    [enabled, rateBps, revision, f.a.tenantId],
  )
}

async function createBill(quantity = 8): Promise<BillJson> {
  const tableId = crypto.randomUUID()
  await pg.query('insert into restaurant_tables(id,tenant_id,name) values($1,$2,$3)',
    [tableId, f.a.tenantId, tableId])
  const response = await createOrder(request('restaurant-orders', 'POST', {
    tableId,
    orderType: 'dine_in',
    posOpeningEntryId: f.openings[0].id,
    items: [{
      itemId: f.a1.line.itemId, itemName: 'Hummus', quantity, unitPrice: '1.250',
      notes: null, modifiers: [],
    }],
  }))
  if (response.status !== 200) throw new Error('Could not create the bill: ' + response.status)
  return await response.json() as BillJson
}

function removalRequest(orderId: string, body: unknown, key?: string | null) {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (key !== null) headers['Idempotency-Key'] = key ?? crypto.randomUUID()
  return new NextRequest('http://localhost/api/restaurant-orders/' + orderId + '/service-charge/remove', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })
}

function remove(orderId: string, body: unknown, key?: string | null) {
  return removeServiceChargeRoute(
    removalRequest(orderId, body, key),
    { params: Promise.resolve({ id: orderId }) },
  )
}

async function orderRow(orderId: string): Promise<RemovalRow> {
  const { rows } = await pg.query<RemovalRow>(
    `select service_amount, service_removed_amount, service_removal_id, service_removed_at,
      service_rate_bps, service_policy_revision, service_currency, service_base, total
     from restaurant_orders where id=$1`,
    [orderId],
  )
  return rows[0]
}

async function removalActivities(orderId: string): Promise<ActivityRow[]> {
  const { rows } = await pg.query<ActivityRow>(
    `select user_id, action, entity_type, entity_id, entity_name, metadata
     from activity_logs
     where tenant_id=$1 and entity_id=$2 and metadata->>'event'='service_charge_removed'`,
    [f.a.tenantId, orderId],
  )
  return rows
}

let ledgerAccounts!: RemovedBillLedgerAccounts

function ownerSession() {
  return {
    user: {
      id: f.cashier, tenantId: f.a.tenantId, tenantSlug: 'kitchen-a',
      role: 'owner', mode: 'company', isOwner: true, businessType: 'restaurant',
    },
  }
}

async function expectRemovedBillFinancials(
  orderId: string,
  expected: {
    subtotal: string
    removedAmount: string
    removalId: string
    lineCount: number
  },
) {
  ;(authWithCompany as jest.Mock).mockResolvedValue(ownerSession())
  await assertRemovedBillFinancials(
    {
      pg,
      tenantId: f.a.tenantId,
      warehouseId: f.a1.warehouseId,
      posOpeningEntryId: f.openings[0].id,
      accounts: ledgerAccounts,
      pay,
    },
    { orderId, ...expected },
  )
}

beforeAll(async () => {
  const created = await ledger({ pg, a: f.a }, true, 'KWD')
  ledgerAccounts = {
    income: created.accounts.income,
    cash: created.accounts.cash,
    receivable: created.accounts.receivable,
    cogs: created.accounts.cogs,
    stock: created.accounts.stock,
  }
  await pg.query('update items set track_stock=false where tenant_id=$1 and id=$2', [
    f.a.tenantId, f.a1.line.itemId,
  ])
})

beforeEach(async () => {
  jest.clearAllMocks()
  await resetPolicy()
})

describe('online service charge removal route', () => {
  it('removes the whole service with a trimmed reason, advances the version and records the activity', async () => {
    const bill = await createBill()
    expect(bill).toMatchObject({
      subtotal: '10.000', serviceBase: '10.000', serviceAmount: '1.000',
      serviceRateBps: 1000, servicePolicyRevision: 1, serviceCurrency: 'KWD', total: '11.000',
    })

    const removalReason = 'T073-internal-reason-' + crypto.randomUUID()
    const response = await remove(bill.id, {
      expectedUpdatedAt: bill.updatedAt, reason: '  ' + removalReason + '  ',
    })
    expect(response.status).toBe(200)
    const result = await response.json()
    expect(result).toMatchObject({
      id: bill.id,
      serviceCharge: {
        percentage: '10.00', base: '10.000', amount: '0.000', removed: true,
      },
      total: '10.000',
    })
    expect(typeof result.serviceCharge.removalId).toBe('string')
    expect(result.updatedAt).not.toBe(bill.updatedAt)

    const row = await orderRow(bill.id)
    expect(row).toMatchObject({
      service_amount: '0.000', service_removed_amount: '1.000',
      service_removal_id: result.serviceCharge.removalId,
      service_rate_bps: 1000, service_policy_revision: 1, service_currency: 'KWD',
      service_base: '10.000', total: '10.000',
    })
    expect(isDate(row.service_removed_at)).toBe(true)
    expect(Number.isFinite(row.service_removed_at?.getTime())).toBe(true)

    const activities = await removalActivities(bill.id)
    expect(activities).toHaveLength(1)
    expect(activities[0]).toMatchObject({
      user_id: f.cashier, action: 'update', entity_type: 'restaurant_order',
      entity_id: bill.id, entity_name: bill.orderNo,
    })
    expect(activities[0].metadata).toMatchObject({
      event: 'service_charge_removed',
      removalId: result.serviceCharge.removalId,
      branchId: f.a1.branchId,
      currency: 'KWD',
      removedAmount: '1.000',
      reason: removalReason,
      beforeTotal: '11.000',
      afterTotal: '10.000',
      policyRevision: '1',
    })
    await expectRemovedBillFinancials(bill.id, {
      subtotal: '10.000',
      removedAmount: '1.000',
      removalId: result.serviceCharge.removalId,
      lineCount: 1,
    })

    const { rows: saleRows } = await pg.query<{
      id: string
      invoice_no: string
      restaurant_order_id: string
      subtotal: string
      total: string
      service_amount: string
      service_rate_bps: number
      service_removal_id: string
    }>(
      `select id, invoice_no, restaurant_order_id, subtotal, total,
         service_amount, service_rate_bps, service_removal_id
       from sales where tenant_id=$1 and restaurant_order_id=$2 and is_return=false`,
      [f.a.tenantId, bill.id],
    )
    expect(saleRows).toHaveLength(1)
    const saleRow = saleRows[0]
    expect(saleRow).toMatchObject({
      restaurant_order_id: bill.id,
      subtotal: '10.000',
      total: '10.000',
      service_amount: '0.000',
      service_rate_bps: 1000,
      service_removal_id: result.serviceCharge.removalId,
    })

    const detailRes = await getSale(
      new NextRequest('http://localhost/api/sales/' + saleRow.id),
      { params: Promise.resolve({ id: saleRow.id }) },
    )
    expect(detailRes.status).toBe(200)
    const detailText = await detailRes.text()
    expect(detailText).not.toContain(removalReason)
    const saleDetail = JSON.parse(detailText) as ReceiptSale & {
      id: string
      restaurantOrderId: string
      serviceRemovalId: string
    }
    expect(saleDetail).toMatchObject({
      id: saleRow.id,
      invoiceNo: saleRow.invoice_no,
      restaurantOrderId: bill.id,
      subtotal: '10.000',
      total: '10.000',
      serviceAmount: '0.000',
      serviceRateBps: 1000,
      serviceRemovalId: result.serviceCharge.removalId,
    })
    expect(saleDetail.items.filter((item) => item.lineKind === 'service_charge')).toEqual([])
    expect(saleDetail.items).toHaveLength(1)
    expect(saleDetail.items[0].itemName).toBe('Hummus')
    expect(toMinor(saleDetail.items[0].total, 'KWD')).toBe(BigInt(10000))

    for (const copy of [false, true]) {
      const { html, title } = receiptDocument(saleDetail, {
        locale: 'en',
        copy,
        fallbackCurrency: 'KWD',
        t: (key, values) => (values ? key + JSON.stringify(values) : key),
        formatting: FMT,
      }, new Map())
      expect(html.includes('printCopy.mark')).toBe(copy)
      expect(rowText(html, 'receipt.receiptLabel')).toEqual([publicNumber(saleRow.invoice_no)])
      expect(rowText(html, 'receipt.subtotalLabel')).toEqual([FMT.formatMoney('10.000', { symbol: false })])
      expect(html).not.toContain('service.serviceCharge')
      expect(html).not.toContain('Service charge')
      expect(rowText(html, 'receipt.totalLabel')).toEqual([FMT.formatMoney('10.000', { symbol: true })])
      expect(html).toContain('Hummus')
      expect(html + title).not.toContain(removalReason)
      expect(html + title).not.toContain(result.serviceCharge.removalId)
      expect(html + title).not.toContain('serviceRemovalId')
    }
  })

  it('refuses missing, blank, non-string and over-long reasons without touching the bill', async () => {
    const bill = await createBill()
    const cases: Array<{ body: unknown; status: number; code: string }> = [
      { body: { expectedUpdatedAt: bill.updatedAt }, status: 400, code: 'SERVICE_CHARGE_REASON_REQUIRED' },
      { body: { expectedUpdatedAt: bill.updatedAt, reason: '' }, status: 400, code: 'SERVICE_CHARGE_REASON_REQUIRED' },
      { body: { expectedUpdatedAt: bill.updatedAt, reason: '   ' }, status: 400, code: 'SERVICE_CHARGE_REASON_REQUIRED' },
      { body: { expectedUpdatedAt: bill.updatedAt, reason: 12 }, status: 400, code: 'SERVICE_CHARGE_REASON_INVALID' },
      { body: { expectedUpdatedAt: bill.updatedAt, reason: 'x'.repeat(501) }, status: 400, code: 'SERVICE_CHARGE_REASON_INVALID' },
    ]
    for (const entry of cases) {
      const response = await remove(bill.id, entry.body)
      expect(response.status).toBe(entry.status)
      expect(await response.json()).toMatchObject({ code: entry.code })
    }
    // Missing and malformed idempotency keys are refused before any write.
    const missingKey = await remove(bill.id, { expectedUpdatedAt: bill.updatedAt, reason: 'Guest complaint' }, null)
    expect(missingKey.status).toBe(400)
    const invalidKey = await remove(bill.id, { expectedUpdatedAt: bill.updatedAt, reason: 'Guest complaint' }, 'not-a-uuid')
    expect(invalidKey.status).toBe(400)

    const row = await orderRow(bill.id)
    expect(row).toMatchObject({
      service_amount: '1.000', service_removed_amount: null, service_removal_id: null,
      service_removed_at: null, total: '11.000',
    })
    expect(await removalActivities(bill.id)).toEqual([])
  })

  it('refuses every manual override and restoration field in the body', async () => {
    const bill = await createBill()
    const overrides = [
      { serviceAmount: '0.000' },
      { serviceAmount: '0.500' },
      { serviceRateBps: 500 },
      { removedAmount: '0.500' },
      { removalId: crypto.randomUUID() },
      { actorId: f.colleague },
      { branchId: f.a1.branchId },
      { restore: true },
      { removed: false },
      { unknown: 'value' },
    ]
    for (const extra of overrides) {
      const response = await remove(bill.id, {
        expectedUpdatedAt: bill.updatedAt, reason: 'Guest complaint', ...extra,
      })
      expect(response.status).toBe(403)
      expect(await response.json()).toMatchObject({ code: 'SERVICE_CHARGE_OVERRIDE_FORBIDDEN' })
    }
    const row = await orderRow(bill.id)
    expect(row).toMatchObject({ service_amount: '1.000', service_removal_id: null, total: '11.000' })
    expect(await removalActivities(bill.id)).toEqual([])
  })

  it('refuses a bill whose accepted service is zero', async () => {
    await resetPolicy(false, null, 4)
    const bill = await createBill()
    expect(bill.serviceAmount).toBe('0.000')
    const response = await remove(bill.id, {
      expectedUpdatedAt: bill.updatedAt, reason: 'Nothing charged',
    })
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ code: 'SERVICE_CHARGE_NOT_APPLIED' })
    const row = await orderRow(bill.id)
    expect(row).toMatchObject({ service_amount: '0.000', service_removal_id: null })
    expect(await removalActivities(bill.id)).toEqual([])
  })

  it('refuses a stale expected version with CONFLICT and keeps the bill unchanged', async () => {
    const bill = await createBill()
    const stale = new Date(Date.parse(bill.updatedAt) - 1000).toISOString()
    const response = await remove(bill.id, {
      expectedUpdatedAt: stale, reason: 'Guest complaint',
    })
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ code: 'CONFLICT' })
    const row = await orderRow(bill.id)
    expect(row).toMatchObject({
      service_amount: '1.000', service_removed_amount: null, service_removal_id: null,
      service_removed_at: null, total: '11.000',
    })
    expect(await removalActivities(bill.id)).toEqual([])
  })

  it('attributes the accepted removal to the authenticated actor and refuses roles without the permission', async () => {
    const bill = await createBill()
    const otherBill = await createBill()
    await pg.query("update users set role='cashier' where id=$1", [f.waiter])
    ;(authWithCompany as jest.Mock).mockResolvedValue({
      user: {
        id: f.waiter, tenantId: f.a.tenantId, tenantSlug: 'kitchen-a',
        role: 'cashier', mode: 'company', isOwner: false, businessType: 'restaurant',
      },
    })
    try {
      expect(bill.serviceAmount).toBe('1.000')
      const response = await remove(bill.id, {
        expectedUpdatedAt: bill.updatedAt, reason: 'Guest complaint',
      })
      expect(response.status).toBe(200)
      const accepted = await response.json() as { serviceCharge: { removalId: string } }
      const activities = await removalActivities(bill.id)
      expect(activities).toHaveLength(1)
      expect(activities[0].user_id).toBe(f.waiter)

      // A role that lost the effective permission is refused without a result.
      await pg.query("update users set role='waiter' where id=$1", [f.waiter])
      ;(authWithCompany as jest.Mock).mockResolvedValue({
        user: {
          id: f.waiter, tenantId: f.a.tenantId, tenantSlug: 'kitchen-a',
          role: 'waiter', mode: 'company', isOwner: false, businessType: 'restaurant',
        },
      })
      const refused = await remove(otherBill.id, {
        expectedUpdatedAt: otherBill.updatedAt, reason: 'Guest complaint',
      })
      expect(refused.status).toBe(403)
      expect(await refused.json()).toMatchObject({ code: 'SERVICE_CHARGE_REMOVAL_FORBIDDEN' })
      expect((await orderRow(otherBill.id)).service_removal_id).toBeNull()
      expect(await removalActivities(otherBill.id)).toEqual([])
      await expectRemovedBillFinancials(bill.id, {
        subtotal: '10.000',
        removedAmount: '1.000',
        removalId: accepted.serviceCharge.removalId,
        lineCount: 1,
      })
    } finally {
      await pg.query("update users set role='manager' where id=$1", [f.waiter])
    }
  })

  it('checks fresh order access for removal and replay after revocation', async () => {
    const first = await createBill()
    const other = await createBill()
    const tenantId = f.a.tenantId
    ;(authWithCompany as jest.Mock).mockResolvedValue({
      user: {
        id: f.waiter, tenantId, tenantSlug: 'kitchen-a',
        role: 'manager', mode: 'company', isOwner: false, businessType: 'restaurant',
      },
    })
    const key = crypto.randomUUID()
    const retry = () => remove(first.id, { expectedUpdatedAt: first.updatedAt, reason: 'Delay' }, key)
    const acceptedRes = await retry()
    expect(acceptedRes.status).toBe(200)
    const accepted = await acceptedRes.json() as { serviceCharge: { removalId: string } }
    const override = crypto.randomUUID()
    await pg.query(
      "insert into role_permission_overrides (id,tenant_id,role,permission_key,is_granted) values ($1,$2,'manager','takeRestaurantOrders',false)",
      [override, tenantId],
    )
    try {
      const fresh = await remove(other.id, { expectedUpdatedAt: other.updatedAt, reason: 'Delay' })
      for (const response of [fresh, await retry()]) {
        expect(response.status).toBe(403)
        expect(await response.json()).toMatchObject({ code: 'ORDER_TYPE_NOT_ALLOWED' })
      }
      expect((await orderRow(other.id)).service_amount).toBe('1.000')
      expect(await removalActivities(other.id)).toHaveLength(0)
      expect(await removalActivities(first.id)).toHaveLength(1)
    } finally {
      await pg.query('delete from role_permission_overrides where id=$1', [override])
    }
    await expectRemovedBillFinancials(first.id, {
      subtotal: '10.000',
      removedAmount: '1.000',
      removalId: accepted.serviceCharge.removalId,
      lineCount: 1,
    })
  })

  it('replays an identical authorized retry without a second removal and refuses changed content', async () => {
    const bill = await createBill()
    const key = crypto.randomUUID()
    const body = { expectedUpdatedAt: bill.updatedAt, reason: 'Guest complaint' }
    const first = await remove(bill.id, body, key)
    expect(first.status).toBe(200)
    const result = await first.json()

    const replay = await remove(bill.id, body, key)
    expect(replay.status).toBe(200)
    expect(replay.headers.get('Idempotent-Replay')).toBe('true')
    expect(await replay.json()).toEqual(result)
    expect(await removalActivities(bill.id)).toHaveLength(1)

    const changed = await remove(bill.id, {
      expectedUpdatedAt: bill.updatedAt, reason: 'Another reason',
    }, key)
    expect(changed.status).toBe(422)

    // A fresh key against an accepted removed bill never removes twice.
    const fresh = await remove(bill.id, body, crypto.randomUUID())
    expect(fresh.status).toBe(409)
    expect(await fresh.json()).toMatchObject({ code: 'SERVICE_CHARGE_ALREADY_REMOVED' })
    expect(await removalActivities(bill.id)).toHaveLength(1)
    await expectRemovedBillFinancials(bill.id, {
      subtotal: '10.000',
      removedAmount: '1.000',
      removalId: result.serviceCharge.removalId,
      lineCount: 1,
    })
  })

  it('keeps the accepted removal across later additions and refuses restoration', async () => {
    const bill = await createBill()
    const removed = await remove(bill.id, {
      expectedUpdatedAt: bill.updatedAt, reason: 'Guest complaint',
    })
    expect(removed.status).toBe(200)
    const result = await removed.json()

    const added = await addItem(request('restaurant-orders/' + bill.id + '/items', 'POST', {
      expectedUpdatedAt: result.updatedAt,
      itemId: f.a1.line.itemId,
      itemName: 'Hummus',
      quantity: 1,
      unitPrice: '1.250',
      modifiers: [],
    }), { params: Promise.resolve({ id: bill.id }) })
    expect(added.status).toBe(200)
    const afterAddition = await orderRow(bill.id)
    expect(afterAddition).toMatchObject({
      service_amount: '0.000', service_removed_amount: '1.000',
      service_removal_id: result.serviceCharge.removalId, total: '11.250',
    })
    expect(await removalActivities(bill.id)).toHaveLength(1)

    // A fresh command after the addition still answers ALREADY_REMOVED.
    const again = await remove(bill.id, {
      expectedUpdatedAt: result.updatedAt, reason: 'Guest complaint',
    })
    expect(again.status).toBe(409)
    expect(await again.json()).toMatchObject({ code: 'SERVICE_CHARGE_ALREADY_REMOVED' })

    // A restoration body is refused, and the stored marker is immutable.
    const restore = await remove(bill.id, {
      expectedUpdatedAt: result.updatedAt, reason: 'Restore', restore: true,
    })
    expect(restore.status).toBe(403)
    expect(await restore.json()).toMatchObject({ code: 'SERVICE_CHARGE_OVERRIDE_FORBIDDEN' })
    await expect(pg.query(
      `update restaurant_orders set service_removal_id=null, service_removed_at=null,
        service_removed_amount=null, service_amount='1.000' where id=$1`,
      [bill.id],
    )).rejects.toThrow(/RESTAURANT_SERVICE_REMOVAL_IMMUTABLE/)
    await expect(pg.query(
      "update restaurant_orders set service_amount='1.000' where id=$1", [bill.id],
    )).rejects.toThrow(/RESTAURANT_SERVICE_REMOVAL_IMMUTABLE/)
    expect(await removalActivities(bill.id)).toHaveLength(1)
    await expectRemovedBillFinancials(bill.id, {
      subtotal: '11.250',
      removedAmount: '1.000',
      removalId: result.serviceCharge.removalId,
      lineCount: 2,
    })
  })

  async function policyRow() {
    const { rows } = await pg.query<{
      service_charge_enabled: boolean
      service_charge_rate_bps: number | null
      service_charge_revision: string | number
      service_charge_updated_at: Date | null
    }>(
      `select service_charge_enabled, service_charge_rate_bps,
         service_charge_revision, service_charge_updated_at
       from tenants where id=$1`,
      [f.a.tenantId],
    )
    return rows[0]
  }

  async function billSnapshot(orderId: string) {
    const { rows } = await pg.query<RemovalRow & { updated_at: Date }>(
      `select service_amount, service_removed_amount, service_removal_id, service_removed_at,
         service_rate_bps, service_policy_revision, service_currency, service_base, total, updated_at
       from restaurant_orders where tenant_id=$1 and id=$2`,
      [f.a.tenantId, orderId],
    )
    return rows[0]
  }

  async function withWaiterRole<T>(role: 'manager' | 'cashier' | 'waiter' | 'chef', run: () => Promise<T>): Promise<T> {
    const { rows: [previous] } = await pg.query<{ role: string; custom_role_id: string | null }>(
      'select role, custom_role_id from users where tenant_id=$1 and id=$2',
      [f.a.tenantId, f.waiter],
    )
    await pg.query('update users set role=$1, custom_role_id=null where tenant_id=$2 and id=$3', [
      role, f.a.tenantId, f.waiter,
    ])
    ;(authWithCompany as jest.Mock).mockResolvedValue({
      user: {
        id: f.waiter, tenantId: f.a.tenantId, tenantSlug: 'kitchen-a',
        role, mode: 'company', isOwner: false, businessType: 'restaurant',
      },
    })
    try {
      return await run()
    } finally {
      await pg.query('update users set role=$1, custom_role_id=$2 where tenant_id=$3 and id=$4', [
        previous.role, previous.custom_role_id, f.a.tenantId, f.waiter,
      ])
      ;(authWithCompany as jest.Mock).mockResolvedValue(ownerSession())
    }
  }

  async function withRoleOverride<T>(
    role: 'cashier' | 'waiter',
    permissionKey: string,
    isGranted: boolean,
    run: () => Promise<T>,
  ): Promise<T> {
    const overrideId = crypto.randomUUID()
    await pg.query(
      `insert into role_permission_overrides (id, tenant_id, role, permission_key, is_granted)
       values ($1,$2,$3,$4,$5)`,
      [overrideId, f.a.tenantId, role, permissionKey, isGranted],
    )
    try {
      return await run()
    } finally {
      await pg.query('delete from role_permission_overrides where tenant_id=$1 and id=$2', [
        f.a.tenantId, overrideId,
      ])
    }
  }

  it('allows owner, manager and cashier to remove service from independent bills without changing policy or other bills (AC-053)', async () => {
    const ownerBill = await createBill()
    const managerBill = await createBill()
    const cashierBill = await createBill()
    const beforePolicy = await policyRow()
    const beforeManager = await billSnapshot(managerBill.id)
    const beforeCashier = await billSnapshot(cashierBill.id)

    const ownerRes = await remove(ownerBill.id, {
      expectedUpdatedAt: ownerBill.updatedAt, reason: 'Owner approved removal',
    })
    expect(ownerRes.status).toBe(200)
    const ownerResult = await ownerRes.json() as { serviceCharge: { removalId: string }; total: string }
    expect(ownerResult).toMatchObject({
      id: ownerBill.id,
      serviceCharge: { percentage: '10.00', base: '10.000', amount: '0.000', removed: true },
      total: '10.000',
    })
    expect(await orderRow(ownerBill.id)).toMatchObject({
      service_amount: '0.000', service_removed_amount: '1.000',
      service_removal_id: ownerResult.serviceCharge.removalId, total: '10.000',
    })
    expect(await removalActivities(ownerBill.id)).toMatchObject([{ user_id: f.cashier }])
    expect(await billSnapshot(managerBill.id)).toEqual(beforeManager)
    expect(await billSnapshot(cashierBill.id)).toEqual(beforeCashier)
    expect(await removalActivities(managerBill.id)).toEqual([])
    expect(await removalActivities(cashierBill.id)).toEqual([])
    expect(await policyRow()).toEqual(beforePolicy)

    const managerResult = await withWaiterRole('manager', async () => {
      const response = await remove(managerBill.id, {
        expectedUpdatedAt: managerBill.updatedAt, reason: 'Manager approved removal',
      })
      expect(response.status).toBe(200)
      return await response.json() as { serviceCharge: { removalId: string }; total: string }
    })
    expect(managerResult).toMatchObject({
      id: managerBill.id,
      serviceCharge: { percentage: '10.00', base: '10.000', amount: '0.000', removed: true },
      total: '10.000',
    })
    expect(await orderRow(managerBill.id)).toMatchObject({
      service_amount: '0.000', service_removed_amount: '1.000',
      service_removal_id: managerResult.serviceCharge.removalId, total: '10.000',
    })
    expect(await removalActivities(managerBill.id)).toMatchObject([{ user_id: f.waiter }])
    expect(await billSnapshot(cashierBill.id)).toEqual(beforeCashier)
    expect(await removalActivities(cashierBill.id)).toEqual([])
    expect(await policyRow()).toEqual(beforePolicy)

    const cashierResult = await withWaiterRole('cashier', async () => {
      const response = await remove(cashierBill.id, {
        expectedUpdatedAt: cashierBill.updatedAt, reason: 'Cashier approved removal',
      })
      expect(response.status).toBe(200)
      return await response.json() as { serviceCharge: { removalId: string }; total: string }
    })
    expect(cashierResult).toMatchObject({
      id: cashierBill.id,
      serviceCharge: { percentage: '10.00', base: '10.000', amount: '0.000', removed: true },
      total: '10.000',
    })
    expect(await orderRow(cashierBill.id)).toMatchObject({
      service_amount: '0.000', service_removed_amount: '1.000',
      service_removal_id: cashierResult.serviceCharge.removalId, total: '10.000',
    })
    expect(await removalActivities(cashierBill.id)).toMatchObject([{ user_id: f.waiter }])
    expect(await orderRow(ownerBill.id)).toMatchObject({
      service_amount: '0.000', service_removed_amount: '1.000',
      service_removal_id: ownerResult.serviceCharge.removalId, total: '10.000',
    })
    expect(await orderRow(managerBill.id)).toMatchObject({
      service_amount: '0.000', service_removed_amount: '1.000',
      service_removal_id: managerResult.serviceCharge.removalId, total: '10.000',
    })
    expect(new Set([
      ownerResult.serviceCharge.removalId,
      managerResult.serviceCharge.removalId,
      cashierResult.serviceCharge.removalId,
    ]).size).toBe(3)
    expect(await policyRow()).toEqual(beforePolicy)
  })

  it.each(['waiter', 'chef'] as const)(
    'refuses default %s role without mutating the bill, policy or audit trail (AC-054)',
    async (role) => {
      const bill = await createBill()
      const beforeBill = await billSnapshot(bill.id)
      const beforePolicy = await policyRow()

      const response = await withWaiterRole(role, () => remove(bill.id, {
        expectedUpdatedAt: bill.updatedAt, reason: 'Guest complaint',
      }))
      expect(response.status).toBe(403)
      expect(await response.json()).toMatchObject({ code: 'SERVICE_CHARGE_REMOVAL_FORBIDDEN' })
      expect(await billSnapshot(bill.id)).toEqual(beforeBill)
      expect(await policyRow()).toEqual(beforePolicy)
      expect(await removalActivities(bill.id)).toEqual([])
    },
  )

  it('honors revoked cashier and granted waiter removeServiceCharge overrides on accessible bills (AC-055)', async () => {
    const revokedBill = await createBill()
    const grantedBill = await createBill()
    const beforePolicy = await policyRow()
    const beforeRevoked = await billSnapshot(revokedBill.id)
    const beforeGranted = await billSnapshot(grantedBill.id)

    const revokedRes = await withRoleOverride('cashier', 'removeServiceCharge', false, () =>
      withWaiterRole('cashier', () => remove(revokedBill.id, {
        expectedUpdatedAt: revokedBill.updatedAt, reason: 'Guest complaint',
      })),
    )
    expect(revokedRes.status).toBe(403)
    expect(await revokedRes.json()).toMatchObject({ code: 'SERVICE_CHARGE_REMOVAL_FORBIDDEN' })
    expect(await billSnapshot(revokedBill.id)).toEqual(beforeRevoked)
    expect(await billSnapshot(grantedBill.id)).toEqual(beforeGranted)
    expect(await removalActivities(revokedBill.id)).toEqual([])
    expect(await policyRow()).toEqual(beforePolicy)

    const grantedRes = await withRoleOverride('waiter', 'removeServiceCharge', true, () =>
      withWaiterRole('waiter', () => remove(grantedBill.id, {
        expectedUpdatedAt: grantedBill.updatedAt, reason: 'Manager granted waiter',
      })),
    )
    expect(grantedRes.status).toBe(200)
    const grantedResult = await grantedRes.json() as { serviceCharge: { removalId: string }; total: string }
    expect(grantedResult).toMatchObject({
      id: grantedBill.id,
      serviceCharge: { percentage: '10.00', base: '10.000', amount: '0.000', removed: true },
      total: '10.000',
    })
    expect(await orderRow(grantedBill.id)).toMatchObject({
      service_amount: '0.000', service_removed_amount: '1.000',
      service_removal_id: grantedResult.serviceCharge.removalId, total: '10.000',
    })
    expect(await removalActivities(grantedBill.id)).toMatchObject([{
      user_id: f.waiter,
      metadata: {
        event: 'service_charge_removed',
        removalId: grantedResult.serviceCharge.removalId,
        removedAmount: '1.000',
        reason: 'Manager granted waiter',
      },
    }])
    expect(await billSnapshot(revokedBill.id)).toEqual(beforeRevoked)
    expect(await removalActivities(revokedBill.id)).toEqual([])
    expect(await policyRow()).toEqual(beforePolicy)
  })

  it('keeps the accepted removal at 0.000 after a waiter adds 2.000 to a 10.000 bill and another permitted session resumes it (AC-058)', async () => {
    const bill = await createBill()
    expect(bill).toMatchObject({
      subtotal: '10.000', serviceBase: '10.000', serviceAmount: '1.000', total: '11.000',
    })

    const removed = await remove(bill.id, {
      expectedUpdatedAt: bill.updatedAt, reason: 'Guest complaint',
    })
    expect(removed.status).toBe(200)
    const removalResult = await removed.json() as { updatedAt: string; serviceCharge: { removalId: string } }
    const removalId = removalResult.serviceCharge.removalId

    const extraItemId = crypto.randomUUID()
    await pg.query(
      `insert into items (id, tenant_id, name, sku, selling_price, cost_price, track_stock)
       values ($1,$2,'AC-058 Extra 2.000',$3,'2.000','0.000',false)`,
      [extraItemId, f.a.tenantId, 'AC058-' + extraItemId],
    )

    const added = await withWaiterRole('waiter', () =>
      addItem(request('restaurant-orders/' + bill.id + '/items', 'POST', {
        expectedUpdatedAt: removalResult.updatedAt,
        itemId: extraItemId,
        itemName: 'AC-058 Extra 2.000',
        quantity: 1,
        unitPrice: '2.000',
        modifiers: [],
      }), { params: Promise.resolve({ id: bill.id }) }),
    )
    expect(added.status).toBe(200)

    ;(authWithCompany as jest.Mock).mockResolvedValue({
      user: {
        id: f.colleague, tenantId: f.a.tenantId, tenantSlug: 'kitchen-a',
        role: 'owner', mode: 'company', isOwner: true, businessType: 'restaurant',
      },
    })
    try {
      const resumed = await getOrder(
        new NextRequest('http://localhost/api/restaurant-orders/' + bill.id),
        { params: Promise.resolve({ id: bill.id }) },
      )
      expect(resumed.status).toBe(200)
      const resumedBill = await resumed.json()
      expect(resumedBill).toMatchObject({
        id: bill.id,
        subtotal: '12.000',
        serviceBase: '12.000',
        serviceAmount: '0.000',
        serviceRemovedAmount: '1.000',
        serviceRemovalId: removalId,
        total: '12.000',
      })
    } finally {
      ;(authWithCompany as jest.Mock).mockResolvedValue(ownerSession())
    }

    expect(await orderRow(bill.id)).toMatchObject({
      service_base: '12.000',
      service_amount: '0.000',
      service_removed_amount: '1.000',
      service_removal_id: removalId,
      total: '12.000',
    })
    const activities = await removalActivities(bill.id)
    expect(activities).toHaveLength(1)
    expect(activities[0].metadata).toMatchObject({
      event: 'service_charge_removed',
      removalId,
      removedAmount: '1.000',
      beforeTotal: '11.000',
      afterTotal: '10.000',
    })
  })

  it.each([
    {
      label: 'rounds to KWD 0.000 on an eligible dine-in bill',
      orderType: 'dine_in' as const,
      unitPrice: '0.004',
      expectedServiceBase: '0.004',
      expectedStatus: 409,
      expectedCode: 'SERVICE_CHARGE_NOT_APPLIED',
      reason: 'Rounded to zero',
    },
    {
      label: 'targets an ineligible takeaway order',
      orderType: 'takeaway' as const,
      unitPrice: '1.250',
      expectedServiceBase: '0.000',
      expectedStatus: 400,
      expectedCode: 'SERVICE_CHARGE_INELIGIBLE',
      reason: 'Not eligible',
    },
  ])('refuses removal when service $label (AC-065)', async ({
    orderType,
    unitPrice,
    expectedServiceBase,
    expectedStatus,
    expectedCode,
    reason,
  }) => {
    const beforePolicy = await policyRow()
    let itemId = f.a1.line.itemId
    let tableId: string | undefined
    if (orderType === 'dine_in') {
      itemId = crypto.randomUUID()
      await pg.query(
        `insert into items (id, tenant_id, name, sku, selling_price, cost_price, track_stock)
         values ($1,$2,'AC-065 Rounded Zero',$3,$4,'0.000',false)`,
        [itemId, f.a.tenantId, 'AC065-' + itemId, unitPrice],
      )
      tableId = crypto.randomUUID()
      await pg.query('insert into restaurant_tables(id,tenant_id,name) values($1,$2,$3)',
        [tableId, f.a.tenantId, tableId])
    }
    const created = await createOrder(request('restaurant-orders', 'POST', {
      ...(tableId ? { tableId } : {}),
      orderType,
      posOpeningEntryId: f.openings[0].id,
      items: [{
        itemId,
        itemName: orderType === 'dine_in' ? 'AC-065 Rounded Zero' : 'Hummus',
        quantity: 1,
        unitPrice,
        notes: null,
        modifiers: [],
      }],
    }))
    expect(created.status).toBe(200)
    const bill = await created.json() as BillJson
    expect(bill).toMatchObject({
      servicePolicyRevision: 1,
      serviceRateBps: 1000,
      serviceBase: expectedServiceBase,
      serviceAmount: '0.000',
      total: unitPrice,
    })
    const beforeBill = await billSnapshot(bill.id)

    const response = await remove(bill.id, {
      expectedUpdatedAt: bill.updatedAt, reason,
    })
    expect(response.status).toBe(expectedStatus)
    expect(await response.json()).toMatchObject({ code: expectedCode })
    expect(await billSnapshot(bill.id)).toEqual(beforeBill)
    expect(await policyRow()).toEqual(beforePolicy)
    expect(await removalActivities(bill.id)).toEqual([])
  })
})
