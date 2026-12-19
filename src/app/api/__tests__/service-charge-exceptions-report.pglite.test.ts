/** @jest-environment node */
import { splitScenario } from '@/lib/db/test-support/split-scenario'
import { NextRequest } from 'next/server'
import { errorContractHeaders } from '@/lib/errors/contract'
import {
  createDish, createOrder, settle, goodsLine, returnOf, setAutoPost, exceptionActivities,
} from '@/lib/db/test-support/service-charge-return-scenario'
import { authWithCompany } from '@/lib/auth'
import { GET as exceptionsRoute } from '../accounting/service-charge-exceptions/route'

jest.mock('@/lib/ai/anomaly-detector', () => ({
  checkSaleAnomalies: jest.fn(), checkRefundAnomalies: jest.fn(), checkDuplicateTransaction: jest.fn(),
}))
jest.mock('@/lib/ai/calculation-auditor', () => ({ auditSaleCalculation: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditSaleIntegrity: jest.fn() }))

type Scenario = ReturnType<typeof splitScenario>

function session(s: Scenario, role: string, tenant?: { tenantId: string; slug: string; userId: string }) {
  return {
    user: {
      id: tenant?.userId ?? s.f.cashier,
      tenantId: tenant?.tenantId ?? s.f.a.tenantId,
      tenantSlug: tenant?.slug ?? 'kitchen-a',
      role,
      mode: 'company',
      isOwner: role === 'owner',
      businessType: 'restaurant',
    },
  }
}

function listRequest(params: Record<string, string> = {}) {
  const search = new URLSearchParams(
    Object.entries(params).filter(([, value]) => value !== '') as [string, string][],
  )
  const suffix = search.toString() ? '?' + search.toString() : ''
  return new NextRequest('http://localhost/api/accounting/service-charge-exceptions' + suffix, {
    headers: { ...errorContractHeaders() },
  })
}

/** A return of 4.000 food that reverted 0.400 service with no GL voucher at all. */
async function missingPostingReturn(s: Scenario, name: string) {
  await setAutoPost(s, false)
  const dish = await createDish(s, name, '10.000')
  const order = await createOrder(s, {
    items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000', quantity: 10 }],
  })
  const invoice = await settle(s, order)
  const line = await goodsLine(s, invoice.id)
  const response = await returnOf(s, invoice.id, line, 4)
  expect(response.status).toBe(200)
  const returned = await response.json() as { id: string; invoiceNo: string }
  expect(await exceptionActivities(s, returned.id)).toHaveLength(1)
  return { invoice, returned }
}

/** Each scenario owns one civil day, so the shared database keeps the reports apart. */
async function pinDay(s: Scenario, saleId: string, day: string) {
  await s.rows(`update sales set created_at=$1::timestamptz where id=$2`, [day + ' 12:00+00', saleId])
}

function dayFilter(day: string) {
  return { fromDate: day, toDate: day }
}

describe('service charge exceptions report (US5, D4)', () => {
  it('lets the accounts manager read the report without a viewReports grant (AC-087)', async () => {
    const s = splitScenario()
    const { invoice, returned } = await missingPostingReturn(s, 'Accountant 10')
    await pinDay(s, returned.id, '2031-01-05')
    ;(authWithCompany as jest.Mock).mockResolvedValueOnce(session(s, 'accounts_manager'))
    const response = await exceptionsRoute(listRequest(dayFilter('2031-01-05')))
    expect(response.status).toBe(200)
    const report = await response.json() as {
      data: Array<Record<string, unknown>>
      voided: Array<Record<string, unknown>>
      summary: Record<string, unknown>
    }
    const row = report.data.find((candidate) => candidate.returnId === returned.id)
    expect(row).toBeTruthy()
    expect(row).toMatchObject({
      originalSaleId: invoice.id,
      returnInvoiceNumber: returned.invoiceNo,
      currency: 'KWD',
      originalServiceAmount: '1.000',
      refundedServiceAmount: '0.400',
      evidenceStatus: 'missing',
      postingBasis: 'posting_disabled',
      exceptionMarker: 'SERVICE_CHARGE_ORIGINAL_POSTING_MISSING',
      returnVoucherNumber: null,
    })
    expect(report.voided).toEqual([])
    expect(report.summary).toMatchObject({
      count: 1,
      voidedCount: 0,
      originalServiceTotal: '1.000',
      reversedServiceTotal: '0.400',
    })
  })

  it('refuses a cashier without accounting access with 403 (AC-087)', async () => {
    const s = splitScenario()
    ;(authWithCompany as jest.Mock).mockResolvedValueOnce(session(s, 'cashier'))
    const response = await exceptionsRoute(listRequest())
    expect(response.status).toBe(403)
  })

  it('carries the refund voucher reference only when a voucher exists', async () => {
    const s = splitScenario()
    await setAutoPost(s, false)
    const dish = await createDish(s, 'Voucher 10', '10.000')
    const order = await createOrder(s, {
      items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000', quantity: 10 }],
    })
    const invoice = await settle(s, order)
    const line = await goodsLine(s, invoice.id)
    await setAutoPost(s, true)
    const posted = await returnOf(s, invoice.id, line, 4)
    expect(posted.status).toBe(200)
    const postedReturn = await posted.json() as { id: string; invoiceNo: string }
    const silent = await missingPostingReturn(s, 'Voucher Off 10')
    await pinDay(s, postedReturn.id, '2031-01-06')
    await pinDay(s, silent.returned.id, '2031-01-06')
    ;(authWithCompany as jest.Mock).mockResolvedValueOnce(session(s, 'accounts_manager'))
    const report = await (await exceptionsRoute(listRequest(dayFilter('2031-01-06')))).json() as {
      data: Array<{ returnId: string; returnVoucherNumber: string | null }>
    }
    const postedRow = report.data.find((row) => row.returnId === postedReturn.id)
    expect(postedRow?.returnVoucherNumber).toBe(postedReturn.invoiceNo)
    const silentRow = report.data.find((row) => row.returnId === silent.returned.id)
    expect(silentRow?.returnVoucherNumber).toBeNull()
  })

  it('isolates the exceptions by branch filter (AC-087)', async () => {
    const s = splitScenario()
    const { returned } = await missingPostingReturn(s, 'Branch 10')
    await pinDay(s, returned.id, '2031-01-07')
    ;(authWithCompany as jest.Mock).mockResolvedValueOnce(session(s, 'accounts_manager'))
    const otherBranch = await exceptionsRoute(listRequest({ ...dayFilter('2031-01-07'), branchId: s.f.a2.branchId }))
    expect(otherBranch.status).toBe(200)
    expect(((await otherBranch.json()) as { data: unknown[] }).data).toEqual([])
    const ownBranch = await exceptionsRoute(listRequest({ ...dayFilter('2031-01-07'), branchId: s.f.a1.branchId }))
    const rows = ((await ownBranch.json()) as { data: Array<{ returnId: string }> }).data
    expect(rows.map((row) => row.returnId)).toContain(returned.id)
  })

  it('filters the exceptions by the requested civil days', async () => {
    const s = splitScenario()
    const { returned } = await missingPostingReturn(s, 'Dates 10')
    await s.rows(`update sales set created_at='2030-05-10 12:00+00' where id=$1`, [returned.id])
    ;(authWithCompany as jest.Mock).mockResolvedValueOnce(session(s, 'accounts_manager'))
    const inside = await exceptionsRoute(listRequest({ fromDate: '2030-05-10', toDate: '2030-05-10' }))
    const insideRows = ((await inside.json()) as { data: Array<{ returnId: string; returnDate: string }> }).data
    expect(insideRows.map((row) => row.returnId)).toContain(returned.id)
    expect(insideRows.find((row) => row.returnId === returned.id)?.returnDate).toBe('2030-05-10')
    const outside = await exceptionsRoute(listRequest({ fromDate: '2030-05-11', toDate: '2030-05-11' }))
    expect(((await outside.json()) as { data: unknown[] }).data).toEqual([])
  })

  it('never shows another tenant exception to a foreign reader (AC-068)', async () => {
    const s = splitScenario()
    const { returned } = await missingPostingReturn(s, 'Tenant 10')
    ;(authWithCompany as jest.Mock).mockResolvedValueOnce(
      session(s, 'owner', { tenantId: s.f.b.tenantId, slug: 'kitchen-b', userId: s.f.foreign }),
    )
    const response = await exceptionsRoute(listRequest())
    expect(response.status).toBe(200)
    const report = await response.json() as { data: Array<{ returnId: string }> }
    expect(report.data.map((row) => row.returnId)).not.toContain(returned.id)
    expect(report.data).toEqual([])
  })

  it('keeps a voided flagged return apart from the effective exceptions', async () => {
    const s = splitScenario()
    const { returned } = await missingPostingReturn(s, 'Voided 10')
    await pinDay(s, returned.id, '2031-01-08')
    await s.rows(`update sales set status='void' where id=$1`, [returned.id])
    ;(authWithCompany as jest.Mock).mockResolvedValueOnce(session(s, 'accounts_manager'))
    const report = await (await exceptionsRoute(listRequest(dayFilter('2031-01-08')))).json() as {
      data: Array<{ returnId: string }>
      voided: Array<{ returnId: string; refundedServiceAmount: string }>
      summary: { count: number; voidedCount: number; reversedServiceTotal: string }
    }
    expect(report.data).toEqual([])
    expect(report.voided.map((row) => row.returnId)).toContain(returned.id)
    expect(report.voided.find((row) => row.returnId === returned.id)).toMatchObject({
      refundedServiceAmount: '0.400',
    })
    expect(report.summary).toMatchObject({ count: 0, voidedCount: 1, reversedServiceTotal: '0.000' })
  })

  it('lists no exception for a zero-service or a correctly posted return', async () => {
    const s = splitScenario()
    const plain = await createDish(s, 'Clean 10', '10.000')
    const plainOrder = await createOrder(s, {
      items: [{ itemId: plain.itemId, itemName: plain.itemName, unitPrice: '10.000' }], rateBps: 0,
    })
    const plainInvoice = await settle(s, plainOrder)
    const plainLine = await goodsLine(s, plainInvoice.id)
    const clean = await returnOf(s, plainInvoice.id, plainLine, 1)
    expect(clean.status).toBe(200)
    const dish = await createDish(s, 'Posted 10', '10.000')
    const order = await createOrder(s, {
      items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000', quantity: 10 }],
    })
    const invoice = await settle(s, order)
    const line = await goodsLine(s, invoice.id)
    const posted = await returnOf(s, invoice.id, line, 4)
    expect(posted.status).toBe(200)
    const postedReturn = await posted.json() as { id: string }
    const cleanReturn = await clean.json() as { id: string }
    await pinDay(s, cleanReturn.id, '2031-01-09')
    await pinDay(s, postedReturn.id, '2031-01-09')
    ;(authWithCompany as jest.Mock).mockResolvedValueOnce(session(s, 'accounts_manager'))
    const report = await (await exceptionsRoute(listRequest(dayFilter('2031-01-09')))).json() as {
      data: Array<{ returnId: string; exceptionMarker: string }>
    }
    expect(report.data).toEqual([])
  })

  it('deduplicates the exception by return identity on an idempotent retry (AC-088)', async () => {
    const s = splitScenario()
    await setAutoPost(s, false)
    const dish = await createDish(s, 'Dedupe 10', '10.000')
    const order = await createOrder(s, {
      items: [{ itemId: dish.itemId, itemName: dish.itemName, unitPrice: '10.000', quantity: 10 }],
    })
    const invoice = await settle(s, order)
    const line = await goodsLine(s, invoice.id)
    const key = crypto.randomUUID()
    const first = await returnOf(s, invoice.id, line, 4, {}, key)
    expect(first.status).toBe(200)
    const firstReturn = await first.json() as { id: string }
    const retry = await returnOf(s, invoice.id, line, 4, {}, key)
    expect(retry.status).toBe(200)
    expect((await retry.json()).id).toBe(firstReturn.id)
    await pinDay(s, firstReturn.id, '2031-01-10')
    ;(authWithCompany as jest.Mock).mockResolvedValueOnce(session(s, 'accounts_manager'))
    const report = await (await exceptionsRoute(listRequest(dayFilter('2031-01-10')))).json() as {
      data: Array<{ returnId: string }>
      summary: { count: number }
    }
    expect(report.data.filter((row) => row.returnId === firstReturn.id)).toHaveLength(1)
    expect(report.summary.count).toBe(1)
  })
})
