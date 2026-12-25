/** @jest-environment node */
import { createTranslator } from 'next-intl'
import enCheckout from '../../../../messages/en/posCheckout.json'
import arCheckout from '../../../../messages/ar/posCheckout.json'
import { evaluateOrderReadiness, projectPreparation, type PreparationOrder } from '@/lib/restaurant/customer-display/projection'
import { buildGuestBoardSnapshot, type SnapshotScope } from '@/lib/restaurant/customer-display/snapshot'
import { capturePrintContext, createPrintFormatting } from '../print-context'

jest.mock('@/components/ui/toast', () => ({ toast: { error: jest.fn() } }))
jest.mock('@/hooks/usePrint', () => ({ quickPrint: jest.fn() }))

import { receiptDocument } from '../saved-receipt'

const stations = [
  { stationName: 'Grill', stationNameAr: 'مشويات', stationId: '10000000-0000-4000-8000-000000000001',
    stationPortionId: '20000000-0000-4000-8000-000000000001', itemName: 'Kofta', amount: '4.250' },
  { stationName: 'Drinks', stationNameAr: 'مشروبات', stationId: '10000000-0000-4000-8000-000000000002',
    stationPortionId: '20000000-0000-4000-8000-000000000002', itemName: 'Lemonade', amount: '1.250' },
  { stationName: 'Dessert', stationNameAr: 'حلويات', stationId: '10000000-0000-4000-8000-000000000003',
    stationPortionId: '20000000-0000-4000-8000-000000000003', itemName: 'Kunafa', amount: '0.750' },
]
const retraction = 'Internal retraction: remove this allocation from the original station'
const controlLabels = ['All Ready', 'Mark Served', 'Bump']
const stationProgress = { stations, wholeOrderReady: true, controls: controlLabels }
const withdrawals = [{ id: '30000000-0000-4000-8000-000000000001', notice: retraction }]
const stationEvidence = { routingVersion: 1, routingRevision: 4, stationProgress, withdrawals }
const hidden = [
  ...stations.flatMap(({ stationName, stationNameAr, stationId, stationPortionId }) =>
    [stationName, stationNameAr, stationId, stationPortionId]),
  'routingVersion', 'routingRevision', 'stationPortionId', 'stationProgress', 'kitchenOrders', 'withdrawals',
  withdrawals[0].id, retraction, ...controlLabels,
]

function expectNoKitchenEvidence(output: string) {
  for (const value of hidden) expect(output).not.toContain(value)
}

const sale = {
  ...stationEvidence,
  restaurantOrderNo: 'ORD-1001', restaurantOrderType: 'takeaway', invoiceNo: 'INV-2026-001',
  createdAt: '2026-12-25T09:00:00Z', subtotal: '6.250', total: '6.250', discountAmount: '0', taxAmount: '0',
  kitchenOrders: [{ ...stationEvidence, portions: stations }],
  items: stations.map((station, i) => ({
    ...station, id: `line-${i}`, quantity: '1', unitPrice: station.amount, total: station.amount, discount: '0',
  })),
  payments: [{ id: 'payment-1', method: 'cash', amount: '6.250' }],
}

it.each([
  ['en', false, 'ltr', 'Cash', 'COPY'],
  ['en', true, 'ltr', 'Cash', 'COPY'],
  ['ar', false, 'rtl', 'نقداً', 'نسخة'],
  ['ar', true, 'rtl', 'نقداً', 'نسخة'],
] as const)('AC-045: %s receipt (copy=%s) discloses only the approved order and payment data', (locale, copy, dir, cash, copyMark) => {
  const t = createTranslator({ locale, messages: { posCheckout: locale === 'ar' ? arCheckout : enCheckout }, namespace: 'posCheckout' })
  const { html, title } = receiptDocument(sale, {
    locale, copy, fallbackCurrency: 'KWD',
    t: (key, values) => t(key as Parameters<typeof t>[0], values as Parameters<typeof t>[1]),
    formatting: createPrintFormatting(capturePrintContext({ locale, currency: 'KWD' })),
  }, new Map())

  expect(html).toContain(`lang="${locale}" dir="${dir}"`)
  for (const value of ['ORD-1001', 'INV-2026-001', '6.250', cash, ...stations.map(station => station.itemName)]) {
    expect(html).toContain(value)
  }
  expect(html.includes(`<strong>${copyMark}</strong>`)).toBe(copy)
  expectNoKitchenEvidence(html + title)
})

const scope: SnapshotScope = {
  tenantId: 'tenant-1', branchId: 'branch-1', displayId: 'display-1', orderTypes: ['takeaway'], revision: 1,
}
const originalDisplayKey = process.env.CUSTOMER_DISPLAY_KEY

function guestOrder(grillStatus: 'pending' | 'ready', extraUnsent: boolean) {
  const items = stations.map((station, i) => ({ ...station, id: `line-${i}`, quantity: 1 }))
  const batch = {
    ...stationEvidence, id: 'private-batch-id', createdAt: new Date('2026-12-25T09:00:00Z'),
    batchNo: 1, leftScreenAt: null, offlineHandoff: null, portions: stations,
    items: items.map((station, i) => ({
      ...station, id: `private-allocation-${i}`, restaurantOrderItemId: station.id,
      status: i === 0 ? grillStatus : 'ready' as const, submittedQuantity: 1,
      legacyBaselineQuantity: null, voidedQuantity: 0, remainingQuantity: 1,
    })),
  }
  return {
    ...stationEvidence,
    tenantId: scope.tenantId, branchId: scope.branchId, id: 'private-order-id',
    orderType: 'takeaway', orderNo: 'RO-001001', status: 'open', commercial: 'unbilled', underReview: false,
    items: extraUnsent ? [...items, { ...items[0], id: 'unsent-line' }] : items,
    kitchenOrders: [batch],
  } satisfies PreparationOrder & typeof stationEvidence
}

it.each([
  ['pending', false, 'preparing'],
  ['ready', true, 'preparing'],
  ['ready', false, 'ready'],
] as const)('FR-049: with Grill %s and extra unsent=%s, publishes only the order number as %s', (grillStatus, extraUnsent, state) => {
  process.env.CUSTOMER_DISPLAY_KEY = Buffer.alloc(32, 7).toString('base64')
  try {
    const order = guestOrder(grillStatus, extraUnsent)
    expect(evaluateOrderReadiness(order)).toMatchObject({ state, unsent: extraUnsent ? [{ restaurantOrderItemId: 'unsent-line', quantity: 1 }] : [] })
    expect(projectPreparation(scope, [order])).toMatchObject([{ orderNo: 'RO-001001', state }])
    const board = buildGuestBoardSnapshot(scope, [order])
    expect(board).toEqual({
      preparing: state === 'preparing' ? ['RO-001001'] : [],
      ready: state === 'ready' ? ['RO-001001'] : [],
      announcements: [], cursor: expect.any(String),
    })
    const output = JSON.stringify(board)
    expectNoKitchenEvidence(output)
    expect(output).not.toContain('private-order-id')
    expect(output).not.toContain('private-batch-id')
    expect(output).not.toContain('private-allocation-')
  } finally {
    if (originalDisplayKey === undefined) delete process.env.CUSTOMER_DISPLAY_KEY
    else process.env.CUSTOMER_DISPLAY_KEY = originalDisplayKey
  }
})
