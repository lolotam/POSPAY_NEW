/** @jest-environment node */
import { NextRequest } from 'next/server'
import { f, pg, request } from '@/lib/db/test-support/kitchen-settlement'
import { fromMinor, toMinor } from '@/lib/money'
import { POST as createOrder } from '../restaurant-orders/route'
import { POST as postSale } from '../sales/route'
import { GET as getSale } from '../sales/[id]/route'
import { receiptDocument } from '@/lib/print/saved-receipt'
import { capturePrintContext, createPrintFormatting } from '@/lib/print/print-context'
import { publicNumber } from '@/lib/print/documents'
import { serviceChargeView } from '@/components/restaurant/ServiceChargeRow'
import { calculateServiceCharge } from '@/lib/pos/restaurant-service-charge'

type ReceiptSale = Parameters<typeof receiptDocument>[0]
type Policy = readonly [name: string, orderType: 'dine_in' | 'takeaway', enabled: boolean, rateBps: number | null, rateLabel: string]
type Line = readonly [unitPriceMinor: number, quantity: number]
interface OrderBill { id: string; updatedAt: string; items: Array<{ id: string; itemId: string; itemName: string }> }
interface Amounts { unitPrice: string; subtotal: string; base: string; service: string; total: string; subtotalMinor: bigint; baseMinor: bigint; serviceMinor: bigint; rateBps: number; eligible: boolean }

const ZERO = BigInt(0)
const CURRENCY = 'KWD'
const FMT = createPrintFormatting(capturePrintContext({ locale: 'en', currency: CURRENCY }))
const kwd = (minor: bigint) => fromMinor(minor, CURRENCY)
const POLICIES: readonly Policy[] = [
  ['dine-10', 'dine_in', true, 1000, '10'],
  ['dine-12.5', 'dine_in', true, 1250, '12.5'],
  ['dine-12.25', 'dine_in', true, 1225, '12.25'],
  ['dine-0.01', 'dine_in', true, 1, '0.01'],
  ['dine-off', 'dine_in', false, null, '0'],
  ['takeaway-15', 'takeaway', true, 1500, '15'],
]
const LINES: readonly Line[] = [[4, 1], [5, 1], [1, 5], [3, 5], [200, 1], [1004, 1], [1005, 1], [1250, 1], [1333, 3], [2500, 2]]

function expectedAmounts(policy: Policy, line: Line): Amounts {
  const eligible = policy[1] === 'dine_in'
  const rateBps = policy[2] ? policy[3]! : 0
  const unitPriceMinor = BigInt(line[0])
  const subtotalMinor = unitPriceMinor * BigInt(line[1])
  const baseMinor = eligible ? subtotalMinor : ZERO
  const serviceMinor = eligible && baseMinor > ZERO && rateBps > 0 ? (baseMinor * BigInt(rateBps) + BigInt(5000)) / BigInt(10000) : ZERO
  return { unitPrice: kwd(unitPriceMinor), subtotal: kwd(subtotalMinor), base: kwd(baseMinor), service: kwd(serviceMinor), total: kwd(subtotalMinor + serviceMinor), subtotalMinor, baseMinor, serviceMinor, rateBps, eligible }
}

function rowText(html: string, label: string): string[] {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(`<span>${escaped}</span><span[^>]*>(.*?)</span>`, 'g')
  return Array.from(html.matchAll(pattern), m => m[1].replace(/<[^>]+>/g, '').trim())
}

function saleRequest(body: object) {
  return new NextRequest('http://localhost/api/sales', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Idempotency-Key': crypto.randomUUID(), 'X-PosPay-Error-Contract': '1' },
    body: JSON.stringify(body),
  })
}

async function applySetup(unitPrice: string, policy: Policy, revision: number) {
  await pg.query('update items set track_stock=false, selling_price=$1 where tenant_id=$2 and id=$3', [unitPrice, f.a.tenantId, f.a1.line.itemId])
  await pg.query(
    `update tenants set service_charge_enabled=$1, service_charge_rate_bps=$2, service_charge_revision=$3, service_charge_updated_at=now() where id=$4`,
    [policy[2], policy[3], revision, f.a.tenantId],
  )
}

async function createAndVerifyOrder(policy: Policy, line: Line, revision: number, a: Amounts): Promise<OrderBill> {
  const preview = calculateServiceCharge({ lines: [{ gross: a.subtotal, discountShare: '0.000' }], rateBps: a.rateBps, eligible: a.eligible, currency: CURRENCY })
  expect({ base: preview.base, amount: preview.amount, baseMinor: preview.baseMinor, amountMinor: preview.amountMinor, payable: kwd(a.subtotalMinor + preview.amountMinor) })
    .toEqual({ base: a.base, amount: a.service, baseMinor: a.baseMinor, amountMinor: a.serviceMinor, payable: a.total })
  let tableId: string | undefined
  if (a.eligible) {
    tableId = crypto.randomUUID()
    await pg.query('insert into restaurant_tables(id,tenant_id,name) values($1,$2,$3)', [tableId, f.a.tenantId, tableId])
  }
  const res = await createOrder(request('restaurant-orders', 'POST', {
    ...(tableId ? { tableId } : {}), orderType: policy[1], posOpeningEntryId: f.openings[0].id,
    items: [{ itemId: f.a1.line.itemId, itemName: 'Hummus', quantity: line[1], unitPrice: a.unitPrice, notes: null, modifiers: [] }],
  }))
  expect(res.status).toBe(200)
  const bill = await res.json()
  expect(bill).toMatchObject({
    orderType: policy[1], subtotal: a.subtotal, total: a.total, servicePolicyRevision: revision,
    serviceRateBps: a.rateBps, serviceBase: a.base, serviceAmount: a.service, serviceCurrency: CURRENCY,
  })
  expect(serviceChargeView(bill, CURRENCY)).toMatchObject({
    available: true, eligible: a.eligible, removed: false, visible: a.eligible && (a.serviceMinor > ZERO || a.rateBps > 0),
    rateBps: a.rateBps, amount: a.service, currency: CURRENCY,
  })
  const { rows: [orderRow] } = await pg.query(
    `select id, subtotal, total, service_policy_revision, service_rate_bps, service_base, service_amount, service_currency from restaurant_orders where tenant_id=$1 and id=$2`,
    [f.a.tenantId, bill.id],
  )
  expect(orderRow).toEqual({
    id: bill.id, subtotal: a.subtotal, total: a.total, service_policy_revision: revision,
    service_rate_bps: a.rateBps, service_base: a.base, service_amount: a.service, service_currency: CURRENCY,
  })
  return bill
}

async function settleAndVerifySale(bill: OrderBill, policy: Policy, line: Line, revision: number, a: Amounts) {
  const item = bill.items[0]
  const res = await postSale(saleRequest({
    restaurantOrderId: bill.id, orderType: policy[1], expectedUpdatedAt: bill.updatedAt,
    warehouseId: f.a1.warehouseId, posOpeningEntryId: f.openings[0].id,
    cartItems: [{ restaurantOrderItemId: item.id, itemId: item.itemId, name: item.itemName, quantity: line[1], unitPrice: a.unitPrice, total: a.subtotal, modifiers: [], discount: '0.000', taxAmount: '0.000' }],
    subtotal: a.subtotal, discount: '0.000', tax: '0.000', tipAmount: '0.000', total: a.total,
    serviceAmount: a.service, serviceBase: a.base, serviceRateBps: a.rateBps, servicePolicyRevision: String(revision),
    payments: [{ method: 'cash', amount: a.total }],
  }))
  expect(res.status).toBe(200)
  const { id: saleId } = await res.json() as { id: string }
  const { rows: [saleRow] } = await pg.query<{ id: string; invoice_no: string; restaurant_order_id: string; subtotal: string; total: string; service_policy_revision: number; service_rate_bps: number; service_base: string; service_amount: string }>(
    `select id, invoice_no, restaurant_order_id, subtotal, total, service_policy_revision, service_rate_bps, service_base, service_amount from sales where tenant_id=$1 and id=$2`,
    [f.a.tenantId, saleId],
  )
  expect(saleRow).toMatchObject({
    id: saleId, restaurant_order_id: bill.id, subtotal: a.subtotal, total: a.total,
    service_policy_revision: revision, service_rate_bps: a.rateBps, service_base: a.base, service_amount: a.service,
  })
  const { rows: saleItems } = await pg.query<{ id: string; line_kind: string | null; item_id: string | null; total: string }>(
    `select id, line_kind, item_id, total from sale_items where tenant_id=$1 and sale_id=$2`, [f.a.tenantId, saleId],
  )
  const serviceLines = saleItems
    .filter(row => row.line_kind === 'service_charge')
    .map(({ line_kind, item_id, total }) => ({ line_kind, item_id, total }))
  if (a.serviceMinor > ZERO) {
    expect(serviceLines).toEqual([{ line_kind: 'service_charge', item_id: null, total: a.service }])
  } else {
    expect(serviceLines).toEqual([])
  }
  const merchandiseRows = saleItems.filter(row => row.line_kind !== 'service_charge')
  expect(merchandiseRows).toHaveLength(1)
  expect(merchandiseRows[0]).toMatchObject({ item_id: f.a1.line.itemId, total: a.subtotal })
  const detailRes = await getSale(new NextRequest('http://localhost/api/sales/' + saleId), { params: Promise.resolve({ id: saleId }) })
  expect(detailRes.status).toBe(200)
  const saleDetail = await detailRes.json() as ReceiptSale & { id: string }
  expect(saleDetail).toMatchObject({ id: saleId, invoiceNo: saleRow.invoice_no, subtotal: a.subtotal, total: a.total, serviceAmount: a.service, serviceRateBps: a.rateBps })
  expect(saleDetail.items.filter(item => item.lineKind === 'service_charge')).toEqual([])
  expect(saleDetail.items).toHaveLength(merchandiseRows.length)
  expect(saleDetail.items[0].total).toMatch(/^\d+(?:\.\d{1,3})?$/)
  expect(saleDetail.items.map(({ id, total }) => ({ id, totalMinor: toMinor(total, CURRENCY) }))).toEqual([{ id: merchandiseRows[0].id, totalMinor: a.subtotalMinor }])
  return { saleRow, saleDetail }
}

function verifyReceipt(saleDetail: ReceiptSale, invoiceNo: string, policy: Policy, a: Amounts) {
  const { html } = receiptDocument(saleDetail, {
    locale: 'en', copy: false, fallbackCurrency: CURRENCY,
    t: (key, values) => (values ? key + JSON.stringify(values) : key), formatting: FMT,
  }, new Map())
  expect(rowText(html, 'receipt.receiptLabel')).toEqual([publicNumber(invoiceNo)])
  expect(rowText(html, 'receipt.subtotalLabel')).toEqual([FMT.formatMoney(a.subtotal, { symbol: false })])
  if (a.serviceMinor > ZERO) {
    expect(rowText(html, `service.serviceCharge{&quot;rate&quot;:&quot;${policy[4]}%&quot;}`)).toEqual([FMT.formatMoney(a.service, { symbol: false })])
  } else {
    expect(html).not.toContain('service.serviceCharge')
  }
  expect(html).not.toContain('Service charge')
  expect(rowText(html, 'receipt.totalLabel')).toEqual([FMT.formatMoney(a.total, { symbol: true })])
}

describe('service charge consistency across preview, order, invoice and receipt (SC-001)', () => {
  it('keeps 60 distinct bills consistent to the KWD minor unit across all links', async () => {
    const signatures = new Set<string>()
    const orderIds = new Set<string>()
    const saleIds = new Set<string>()
    const invoiceNos = new Set<string>()
    let revision = 0
    for (const policy of POLICIES) {
      for (const line of LINES) {
        revision += 1
        const sig = `${policy[0]}|${line[0]}|${line[1]}`
        expect(signatures.has(sig)).toBe(false)
        signatures.add(sig)
        const a = expectedAmounts(policy, line)
        await applySetup(a.unitPrice, policy, revision)
        const bill = await createAndVerifyOrder(policy, line, revision, a)
        const { saleRow, saleDetail } = await settleAndVerifySale(bill, policy, line, revision, a)
        verifyReceipt(saleDetail, saleRow.invoice_no, policy, a)
        orderIds.add(bill.id); saleIds.add(saleRow.id); invoiceNos.add(saleRow.invoice_no)
      }
    }
    expect([signatures.size, orderIds.size, saleIds.size, invoiceNos.size]).toEqual([60, 60, 60, 60])
  }, 180000)

  it('keeps a saved 10% invoice receipt and COPY reprint at 10% after policy changes to 15% (AC-037)', async () => {
    const { rows: [previousPolicy] } = await pg.query<{
      service_charge_enabled: boolean
      service_charge_rate_bps: number | null
      service_charge_revision: string | number
      service_charge_updated_at: Date | null
    }>(
      `select service_charge_enabled, service_charge_rate_bps, service_charge_revision,
         service_charge_updated_at
       from tenants where id=$1`,
      [f.a.tenantId],
    )
    const { rows: [previousItem] } = await pg.query<{ track_stock: boolean; selling_price: string }>(
      'select track_stock, selling_price from items where tenant_id=$1 and id=$2',
      [f.a.tenantId, f.a1.line.itemId],
    )

    try {
      const policy = POLICIES[0]
      const line: Line = [2500, 4]
      const revision = 100
      const a = expectedAmounts(policy, line)
      expect([a.subtotal, a.service, a.total, a.rateBps]).toEqual(['10.000', '1.000', '11.000', 1000])

      await applySetup(a.unitPrice, policy, revision)
      const bill = await createAndVerifyOrder(policy, line, revision, a)
      const { saleRow, saleDetail } = await settleAndVerifySale(bill, policy, line, revision, a)

      const render = (sale: ReceiptSale, copy: boolean) => receiptDocument(sale, {
        locale: 'en', copy, fallbackCurrency: CURRENCY,
        t: (key, values) => (values ? key + JSON.stringify(values) : key), formatting: FMT,
      }, new Map()).html

      const originalHtml = render(saleDetail, false)
      expect(originalHtml).not.toContain('<strong>printCopy.mark</strong>')
      expect(rowText(originalHtml, 'receipt.receiptLabel')).toEqual([publicNumber(saleRow.invoice_no)])
      expect(rowText(originalHtml, 'receipt.subtotalLabel')).toEqual([FMT.formatMoney('10.000', { symbol: false })])
      expect(rowText(originalHtml, 'service.serviceCharge{&quot;rate&quot;:&quot;10%&quot;}')).toEqual([FMT.formatMoney('1.000', { symbol: false })])
      expect(rowText(originalHtml, 'receipt.totalLabel')).toEqual([FMT.formatMoney('11.000', { symbol: true })])
      for (const token of ['15%', '1.500', '11.500', 'Service charge']) {
        expect(originalHtml).not.toContain(token)
      }

      // Change the tenant live service policy to 15% without modifying the saved invoice.
      await pg.query(
        `update tenants set service_charge_enabled=true, service_charge_rate_bps=1500,
           service_charge_revision=101, service_charge_updated_at=now() where id=$1`,
        [f.a.tenantId],
      )
      const { rows: [reloadedSale] } = await pg.query<{
        id: string; invoice_no: string; subtotal: string; total: string
        service_policy_revision: number; service_rate_bps: number; service_base: string; service_amount: string
      }>(
        `select id, invoice_no, subtotal, total, service_policy_revision, service_rate_bps,
           service_base, service_amount
         from sales where tenant_id=$1 and id=$2`,
        [f.a.tenantId, saleRow.id],
      )
      expect(reloadedSale).toEqual({
        id: saleRow.id, invoice_no: saleRow.invoice_no, subtotal: '10.000', total: '11.000',
        service_policy_revision: revision, service_rate_bps: 1000, service_base: '10.000', service_amount: '1.000',
      })

      // Reload sale details via GET after policy change and regenerate the COPY reprint.
      const reprintRes = await getSale(
        new NextRequest('http://localhost/api/sales/' + saleRow.id),
        { params: Promise.resolve({ id: saleRow.id }) },
      )
      expect(reprintRes.status).toBe(200)
      const reprintDetail = await reprintRes.json() as ReceiptSale & { id: string }
      expect(reprintDetail).toMatchObject({
        id: saleRow.id, invoiceNo: saleRow.invoice_no, subtotal: '10.000', total: '11.000',
        serviceAmount: '1.000', serviceRateBps: 1000,
      })
      expect(reprintDetail.items.filter(item => item.lineKind === 'service_charge')).toEqual([])
      expect(reprintDetail.items).toHaveLength(1)
      expect(toMinor(reprintDetail.items[0].total, CURRENCY)).toBe(a.subtotalMinor)

      const copyHtml = render(reprintDetail, true)
      expect(copyHtml).toContain('<strong>printCopy.mark</strong>')
      expect(rowText(copyHtml, 'receipt.receiptLabel')).toEqual([publicNumber(saleRow.invoice_no)])
      expect(rowText(copyHtml, 'receipt.subtotalLabel')).toEqual([FMT.formatMoney('10.000', { symbol: false })])
      expect(rowText(copyHtml, 'service.serviceCharge{&quot;rate&quot;:&quot;10%&quot;}')).toEqual([FMT.formatMoney('1.000', { symbol: false })])
      expect(rowText(copyHtml, 'receipt.totalLabel')).toEqual([FMT.formatMoney('11.000', { symbol: true })])
      for (const token of ['service.serviceCharge{&quot;rate&quot;:&quot;15%&quot;}', '15%', '1.500', '11.500', 'Service charge']) {
        expect(copyHtml).not.toContain(token)
      }
    } finally {
      await pg.query(
        `update tenants set service_charge_enabled=$1, service_charge_rate_bps=$2,
           service_charge_revision=$3, service_charge_updated_at=$4 where id=$5`,
        [
          previousPolicy.service_charge_enabled,
          previousPolicy.service_charge_rate_bps,
          previousPolicy.service_charge_revision,
          previousPolicy.service_charge_updated_at,
          f.a.tenantId,
        ],
      )
      await pg.query(
        'update items set track_stock=$1, selling_price=$2 where tenant_id=$3 and id=$4',
        [previousItem.track_stock, previousItem.selling_price, f.a.tenantId, f.a1.line.itemId],
      )
    }
  }, 120000)
})
