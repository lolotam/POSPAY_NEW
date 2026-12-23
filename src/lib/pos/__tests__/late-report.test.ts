/** @jest-environment node */
import { lateSales } from '@/lib/pos/offline/late-report'
import { COMPANY_SCOPE, setRequestScope } from '@/lib/branches/scope'
import type { Context } from '@/lib/pos/offline/device'

interface OfflineRow {
  saleId: string
  invoiceNo: string
  offlineReceiptNo: string | null
  serviceAmount: string | null
  openingEntryId: string
  closingEntryId: string
  branchId: string
  amount: string
  currency: string
  cashAlreadyCounted: string
  cashReceivedSeparately: string
  adjustmentVoucherId: string | null
  capturedAt: string
  receivedAt: string
  decidedAt: string
  decidedBy: string
  autoPostSales: boolean
  details: {
    tender: string
    historicalCashier: string
    evidenceReference: string
    terminalReference?: string
  }
}

interface ReviewedMetadata {
  late: {
    amount: string
    cashAlreadyCounted: string
    cashReceivedSeparately: string
    autoPostSales: boolean
    adjustmentVoucherId: string | null
  }
  attempt: {
    actor: string
    terms: {
      operation?: string
      currency: string
      payments: Array<{ method: string }>
    }
  }
  command: {
    evidenceReference: string
    terminalResults: Array<{ reference: string }>
  }
  closed: {
    paymentId?: string | null
  }
}

interface ReviewedRow {
  saleId: string
  invoiceNo: string
  offlineReceiptNo: string | null
  serviceAmount: string | null
  openingEntryId: string
  closingEntryId: string
  branchId: string
  decidedAt: string
  decidedBy: string
  metadata: ReviewedMetadata
}

interface OfflineQueryChain {
  from: () => OfflineQueryChain
  innerJoin: () => OfflineQueryChain
  where: () => OfflineQueryChain
  orderBy: () => Promise<OfflineRow[]>
}

interface ReviewedQueryChain {
  from: () => ReviewedQueryChain
  innerJoin: () => ReviewedQueryChain
  where: () => Promise<ReviewedRow[]>
}

function createOwnerSession(): Context['session'] {
  const session = {
    user: { id: 'u1', tenantId: 't1', role: 'owner' },
  } as unknown as Context['session']
  setRequestScope(session, COMPANY_SCOPE)
  return session
}

function createMockDb(offlineRows: OfflineRow[], reviewedRows: ReviewedRow[]) {
  let call = 0
  const select = jest.fn((): OfflineQueryChain | ReviewedQueryChain => {
    call += 1
    if (call === 1) {
      const chain: OfflineQueryChain = {
        from: () => chain,
        innerJoin: () => chain,
        where: () => chain,
        orderBy: () => Promise.resolve(offlineRows),
      }
      return chain
    }
    if (call === 2) {
      const chain: ReviewedQueryChain = {
        from: () => chain,
        innerJoin: () => chain,
        where: () => Promise.resolve(reviewedRows),
      }
      return chain
    }
    throw new Error(`Unexpected db.select call #${call}`)
  })
  return { db: { select } as unknown as Context['db'], select }
}

function makeReviewedRow(input: {
  saleId: string
  invoiceNo: string
  serviceAmount: string | null
  terms: { operation?: string }
  closed: { paymentId?: string | null }
}): ReviewedRow {
  return {
    saleId: input.saleId,
    invoiceNo: input.invoiceNo,
    offlineReceiptNo: null,
    serviceAmount: input.serviceAmount,
    openingEntryId: 'open-1',
    closingEntryId: 'close-1',
    branchId: 'b1',
    decidedAt: '2026-12-20T10:15:00Z',
    decidedBy: 'mgr-1',
    metadata: {
      late: {
        amount: '5.000',
        cashAlreadyCounted: '5.000',
        cashReceivedSeparately: '0.000',
        autoPostSales: true,
        adjustmentVoucherId: null,
      },
      attempt: {
        actor: 'c2',
        terms: {
          ...input.terms,
          currency: 'KWD',
          payments: [{ method: 'cash' }],
        },
      },
      command: {
        evidenceReference: 'ev-split',
        terminalResults: [],
      },
      closed: input.closed,
    },
  }
}

describe('lateSales', () => {
  it('returns an empty array without querying when closingIds is empty', async () => {
    const session = createOwnerSession()
    const { db, select } = createMockDb([], [])

    const result = await lateSales(db, session, [])

    expect(result).toEqual([])
    expect(select).not.toHaveBeenCalled()
  })

  it('nulls serviceAmount for later-collection split rows and preserves offline and initial split serviceAmount', async () => {
    const session = createOwnerSession()
    const offlineRows: OfflineRow[] = [
      {
        saleId: 'offline-1',
        invoiceNo: 'INV-OFF-1',
        offlineReceiptNo: 'OFF-1',
        serviceAmount: '0.500',
        openingEntryId: 'open-1',
        closingEntryId: 'close-1',
        branchId: 'b1',
        amount: '5.500',
        currency: 'KWD',
        cashAlreadyCounted: '5.500',
        cashReceivedSeparately: '0.000',
        adjustmentVoucherId: null,
        capturedAt: '2026-12-20T10:00:00Z',
        receivedAt: '2026-12-20T10:05:00Z',
        decidedAt: '2026-12-20T10:10:00Z',
        decidedBy: 'mgr-1',
        autoPostSales: true,
        details: {
          tender: 'cash',
          historicalCashier: 'c1',
          evidenceReference: 'ev-off',
        },
      },
    ]
    const reviewedRows: ReviewedRow[] = [
      makeReviewedRow({
        saleId: 'split-init',
        invoiceNo: 'INV-SP-1',
        serviceAmount: '1.000',
        terms: { operation: 'pos_settlement' },
        closed: { paymentId: null },
      }),
      makeReviewedRow({
        saleId: 'split-later-both',
        invoiceNo: 'INV-SP-2',
        serviceAmount: '1.000',
        terms: { operation: 'later_collection' },
        closed: { paymentId: 'pay-1' },
      }),
      makeReviewedRow({
        saleId: 'split-later-op',
        invoiceNo: 'INV-SP-3',
        serviceAmount: '1.000',
        terms: { operation: 'later_collection' },
        closed: {},
      }),
      makeReviewedRow({
        saleId: 'split-later-pay',
        invoiceNo: 'INV-SP-4',
        serviceAmount: '1.000',
        terms: {},
        closed: { paymentId: 'pay-2' },
      }),
    ]
    const { db, select } = createMockDb(offlineRows, reviewedRows)

    const result = await lateSales(db, session, ['close-1'])

    expect(select).toHaveBeenCalledTimes(2)
    expect(result).toHaveLength(5)

    const bySale = new Map(result.map((entry) => [entry.saleId, entry]))
    const requireEntry = (saleId: string) => {
      const entry = bySale.get(saleId)
      if (!entry) throw new Error(`Missing entry for ${saleId}`)
      return entry
    }
    const paymentIdOf = (entry: (typeof result)[number]) =>
      'paymentId' in entry ? entry.paymentId : undefined

    const splitInit = requireEntry('split-init')
    expect(splitInit.serviceAmount).toBe('1.000')
    expect(paymentIdOf(splitInit)).toBeUndefined()
    expect(splitInit.canViewLedger).toBe(true)

    const splitLaterBoth = requireEntry('split-later-both')
    expect(splitLaterBoth.serviceAmount).toBeNull()
    expect(paymentIdOf(splitLaterBoth)).toBe('pay-1')

    const splitLaterOp = requireEntry('split-later-op')
    expect(splitLaterOp.serviceAmount).toBeNull()
    expect(paymentIdOf(splitLaterOp)).toBeUndefined()

    const splitLaterPay = requireEntry('split-later-pay')
    expect(splitLaterPay.serviceAmount).toBeNull()
    expect(paymentIdOf(splitLaterPay)).toBe('pay-2')

    const offlineEntry = requireEntry('offline-1')
    expect(offlineEntry).toMatchObject({
      serviceAmount: '0.500',
      canViewLedger: true,
      tender: 'cash',
      historicalCashier: 'c1',
      evidenceReference: 'ev-off',
    })
  })
})
