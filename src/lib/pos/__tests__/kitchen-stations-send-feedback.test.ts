import { getPendingAttempt } from '@/lib/pos/checkout-intent'
import { createRestaurantQueue, type ConfirmedBill } from '@/lib/pos/restaurant-queue'

interface StationSummary {
  batchId: string
  stationId: string
  stationName: string
  stationNameAr: string
  stationPortionId: string
  routingRevision: number
  submittedQuantity: number
}

interface FallbackWarning {
  restaurantOrderItemId: string
  stationId: string
}

const ORDER_ID = 'order-1'
const BRANCH_ID = 'branch-a1'
const ACTOR = { tenantId: 'tenant-1', userId: 'user-1' }
const SEND_SCOPE = { ...ACTOR, kind: 'sale' as const, billId: `command-${ORDER_ID}` }

const V1 = '2026-12-22T10:00:00.000Z'
const V2 = '2026-12-22T10:00:01.000Z'
const V3 = '2026-12-22T10:00:02.000Z'
const V4 = '2026-12-22T10:00:03.000Z'

const STATIONS = {
  general: 'station-general',
  grill: 'station-grill',
  drinks: 'station-drinks',
} as const

const LINE_INPUT = { itemId: 'item-1', quantity: 1, unitPrice: '2.500' }

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body })
const fail = (status: number, body: unknown) => ({ ok: false, status, json: async () => body })

function makeLine(
  id: string,
  quantity: number,
  sentQuantity: number,
  unitPrice = '2.500',
  notes: string | null = null,
): ConfirmedBill['items'][number] {
  return {
    id,
    quantity,
    unitPrice,
    notes,
    modifiers: [],
    sentQuantity,
    unsentQuantity: quantity - sentQuantity,
    voidedQuantity: 0,
  }
}

function makeBill(
  updatedAt: string,
  items: ConfirmedBill['items'],
  overrides: Partial<ConfirmedBill> = {},
): ConfirmedBill {
  return {
    id: ORDER_ID,
    updatedAt,
    items,
    status: 'open',
    orderType: 'takeaway',
    hasSent: items.some(item => item.sentQuantity > 0),
    ...overrides,
  }
}

function makeBatch(id: string, batchNo: number, routingVersion: number) {
  return {
    id,
    restaurantOrderId: ORDER_ID,
    batchNo,
    routingVersion,
    status: 'pending',
    leftScreenAt: null,
  }
}

function makeSummary(
  batchId: string,
  stationId: string,
  stationName: string,
  stationNameAr: string,
  stationPortionId: string,
  routingRevision: number,
  submittedQuantity: number,
): StationSummary {
  return {
    batchId,
    stationId,
    stationName,
    stationNameAr,
    stationPortionId,
    routingRevision,
    submittedQuantity,
  }
}

function readOwnField(value: object, key: string): { present: boolean; value: unknown } {
  if (!Object.prototype.hasOwnProperty.call(value, key)) {
    return { present: false, value: undefined }
  }
  return { present: true, value: Object.getOwnPropertyDescriptor(value, key)?.value }
}

function expectFeedback(
  result: object,
  stationSummaries: readonly StationSummary[],
  fallbackWarnings: readonly FallbackWarning[],
) {
  expect(readOwnField(result, 'stationSummaries')).toEqual({ present: true, value: stationSummaries })
  expect(readOwnField(result, 'fallbackWarnings')).toEqual({ present: true, value: fallbackWarnings })
}

function expectLegacySendShape(result: object) {
  expect(readOwnField(result, 'stationSummaries').present).toBe(false)
  expect(readOwnField(result, 'fallbackWarnings').present).toBe(false)
  expect(Object.keys(result).sort()).toEqual(['batch', 'order', 'sentQuantity'])
}

function expectBillClean(bill: ConfirmedBill | null, expected: ConfirmedBill) {
  expect(bill).toEqual(expected)
  if (bill) {
    expect(readOwnField(bill, 'stationSummaries').present).toBe(false)
    expect(readOwnField(bill, 'fallbackWarnings').present).toBe(false)
  }
}

function expectSendPost(fetcher: jest.Mock, callIndex: number, expectedUpdatedAt: string) {
  const [url, init] = fetcher.mock.calls[callIndex]
  expect(url).toBe(`/api/restaurant-orders/${ORDER_ID}/send`)
  expect(init.method).toBe('POST')
  expect(init.headers['Content-Type']).toBe('application/json')
  expect(init.headers['Idempotency-Key']).toBeTruthy()
  const parsedBody: unknown = JSON.parse(init.body)
  expect(parsedBody).toStrictEqual({ expectedUpdatedAt })
  expect(parsedBody).not.toHaveProperty('stationId')
  expect(parsedBody).not.toHaveProperty('stationSummaries')
  expect(parsedBody).not.toHaveProperty('fallbackWarnings')
  expect(parsedBody).not.toHaveProperty('routingRevision')
}

describe('createRestaurantQueue.send station feedback (T039 / AC-017)', () => {
  afterEach(() => {
    window.sessionStorage.clear()
  })

  it('forwards stationSummaries and empty fallbackWarnings for a mixed routed send without client routing fields', async () => {
    const draft = makeBill(V1, [
      makeLine('line-burger-1', 1, 0, '2.500', 'no onion'),
      makeLine('line-burger-2', 1, 0, '2.500', 'no cheese'),
      makeLine('line-juice-1', 1, 0, '1.250', 'no ice'),
    ], { total: '6.250', subtotal: '6.250' })
    const sentBill = makeBill(V2, [
      makeLine('line-burger-1', 1, 1, '2.500', 'no onion'),
      makeLine('line-burger-2', 1, 1, '2.500', 'no cheese'),
      makeLine('line-juice-1', 1, 1, '1.250', 'no ice'),
    ], { total: '6.250', subtotal: '6.250' })
    const batch = makeBatch('batch-1', 1, 1)
    const stationSummaries: StationSummary[] = [
      makeSummary(batch.id, STATIONS.grill, 'Grill', 'مشويات', 'portion-grill-1', 1, 2),
      makeSummary(batch.id, STATIONS.drinks, 'Drinks', 'مشروبات', 'portion-drinks-1', 1, 1),
    ]
    const fetcher = jest.fn()
      .mockResolvedValueOnce(ok(draft))
      .mockResolvedValueOnce(ok({
        order: sentBill,
        batch,
        sentQuantity: 3,
        stationSummaries,
        fallbackWarnings: [],
      }))

    const queue = createRestaurantQueue(fetcher)
    await queue.add({ orderType: 'takeaway', branchId: BRANCH_ID }, LINE_INPUT)
    const result = await queue.send()

    expect(result.order).toEqual(sentBill)
    expect(result.batch).toEqual(batch)
    expect(result.sentQuantity).toBe(3)
    expectFeedback(result, stationSummaries, [])
    expectBillClean(queue.current(), sentBill)
    expectSendPost(fetcher, 1, V1)
  })

  it('forwards explicit General station summary with no fallback warning', async () => {
    const draft = makeBill(V1, [makeLine('line-bread-1', 1, 0, '0.750')], { total: '0.750' })
    const sentBill = makeBill(V2, [makeLine('line-bread-1', 1, 1, '0.750')], { total: '0.750' })
    const batch = makeBatch('batch-general', 1, 1)
    const stationSummaries: StationSummary[] = [
      makeSummary(batch.id, STATIONS.general, 'General', 'عام', 'portion-general-1', 3, 1),
    ]
    const fetcher = jest.fn()
      .mockResolvedValueOnce(ok(draft))
      .mockResolvedValueOnce(ok({
        order: sentBill,
        batch,
        sentQuantity: 1,
        stationSummaries,
        fallbackWarnings: [],
      }))

    const queue = createRestaurantQueue(fetcher)
    await queue.add({ orderType: 'takeaway' }, { itemId: 'item-bread', quantity: 1, unitPrice: '0.750' })
    const result = await queue.send()

    expect(result.order).toEqual(sentBill)
    expect(result.batch).toEqual(batch)
    expect(result.sentQuantity).toBe(1)
    expectFeedback(result, stationSummaries, [])
    expectBillClean(queue.current(), sentBill)
    expectSendPost(fetcher, 1, V1)
  })

  it('forwards exactly one fallback warning per unassigned order item ID without warning explicit General items', async () => {
    const draft = makeBill(V1, [
      makeLine('line-unmapped-1', 1, 0, '0.500'),
      makeLine('line-unmapped-2', 1, 0, '0.500'),
      makeLine('line-explicit-general', 1, 0, '0.750'),
    ], { total: '1.750' })
    const sentBill = makeBill(V2, [
      makeLine('line-unmapped-1', 1, 1, '0.500'),
      makeLine('line-unmapped-2', 1, 1, '0.500'),
      makeLine('line-explicit-general', 1, 1, '0.750'),
    ], { total: '1.750' })
    const batch = makeBatch('batch-fallback', 1, 1)
    const stationSummaries: StationSummary[] = [
      makeSummary(batch.id, STATIONS.general, 'General', 'عام', 'portion-general-rev3', 3, 3),
    ]
    const fallbackWarnings: FallbackWarning[] = [
      { restaurantOrderItemId: 'line-unmapped-1', stationId: STATIONS.general },
      { restaurantOrderItemId: 'line-unmapped-2', stationId: STATIONS.general },
    ]
    const fetcher = jest.fn()
      .mockResolvedValueOnce(ok(draft))
      .mockResolvedValueOnce(ok({
        order: sentBill,
        batch,
        sentQuantity: 3,
        stationSummaries,
        fallbackWarnings,
      }))

    const queue = createRestaurantQueue(fetcher)
    await queue.add({ orderType: 'takeaway' }, { itemId: 'item-unmapped', quantity: 1, unitPrice: '0.500' })
    const result = await queue.send()

    expect(result.order).toEqual(sentBill)
    expect(result.batch).toEqual(batch)
    expect(result.sentQuantity).toBe(3)
    expectFeedback(result, stationSummaries, fallbackWarnings)
    const warningsField = readOwnField(result, 'fallbackWarnings').value as FallbackWarning[]
    expect(warningsField.map(warning => warning.restaurantOrderItemId)).toEqual([
      'line-unmapped-1',
      'line-unmapped-2',
    ])
    expect(new Set(warningsField.map(warning => warning.restaurantOrderItemId)).size).toBe(2)
    expectBillClean(queue.current(), sentBill)
    expectSendPost(fetcher, 1, V1)
  })

  it.each([
    ['non-empty legacy send', makeBatch('batch-legacy', 1, 0), 1],
    ['empty legacy send', null, 0],
  ] as const)('preserves the legacy response shape with no spurious feedback on %s', async (_label, batch, sentQuantity) => {
    const draft = makeBill(V1, [makeLine('line-1', 1, sentQuantity === 0 ? 1 : 0)])
    const sentBill = makeBill(V2, [makeLine('line-1', 1, 1)])
    const fetcher = jest.fn()
      .mockResolvedValueOnce(ok(draft))
      .mockResolvedValueOnce(ok({ order: sentBill, batch, sentQuantity }))

    const queue = createRestaurantQueue(fetcher)
    await queue.add({ orderType: 'takeaway' }, LINE_INPUT)
    const result = await queue.send()

    expect(result).toStrictEqual({ order: sentBill, batch, sentQuantity })
    expectLegacySendShape(result)
    expectBillClean(queue.current(), sentBill)
    expectSendPost(fetcher, 1, V1)
  })

  it('forwards empty summaries and warnings with no spurious feedback on a successful routed empty send', async () => {
    const alreadySent = makeBill(V1, [makeLine('line-1', 1, 1)])
    const fetcher = jest.fn().mockResolvedValueOnce(ok({
      order: alreadySent,
      batch: null,
      sentQuantity: 0,
      stationSummaries: [],
      fallbackWarnings: [],
    }))

    const queue = createRestaurantQueue(fetcher)
    queue.hydrate(alreadySent)
    const result = await queue.send()

    expect(result.order).toEqual(alreadySent)
    expect(result.batch).toBeNull()
    expect(result.sentQuantity).toBe(0)
    expectFeedback(result, [], [])
    expectBillClean(queue.current(), alreadySent)
    expectSendPost(fetcher, 0, V1)
  })

  it('does not retain stale fallback warnings on later routed or empty sends', async () => {
    const draft1 = makeBill(V1, [makeLine('line-unmapped-1', 1, 0, '0.500')])
    const sent1 = makeBill(V2, [makeLine('line-unmapped-1', 1, 1, '0.500')])
    const draft2 = makeBill(V3, [
      makeLine('line-unmapped-1', 1, 1, '0.500'),
      makeLine('line-water-1', 1, 0, '0.750'),
    ])
    const sent2 = makeBill(V4, [
      makeLine('line-unmapped-1', 1, 1, '0.500'),
      makeLine('line-water-1', 1, 1, '0.750'),
    ])
    const batch1 = makeBatch('batch-1', 1, 1)
    const batch2 = makeBatch('batch-2', 2, 1)
    const generalSummary = makeSummary(batch1.id, STATIONS.general, 'General', 'عام', 'portion-general-1', 1, 1)
    const drinksSummary = makeSummary(batch2.id, STATIONS.drinks, 'Drinks', 'مشروبات', 'portion-drinks-2', 1, 1)
    const fallbackWarnings: FallbackWarning[] = [
      { restaurantOrderItemId: 'line-unmapped-1', stationId: STATIONS.general },
    ]
    const fetcher = jest.fn()
      .mockResolvedValueOnce(ok(draft1))
      .mockResolvedValueOnce(ok({
        order: sent1,
        batch: batch1,
        sentQuantity: 1,
        stationSummaries: [generalSummary],
        fallbackWarnings,
      }))
      .mockResolvedValueOnce(ok(draft2))
      .mockResolvedValueOnce(ok({
        order: sent2,
        batch: batch2,
        sentQuantity: 1,
        stationSummaries: [drinksSummary],
        fallbackWarnings: [],
      }))
      .mockResolvedValueOnce(ok({
        order: sent2,
        batch: null,
        sentQuantity: 0,
        stationSummaries: [],
        fallbackWarnings: [],
      }))

    const queue = createRestaurantQueue(fetcher)
    await queue.add({ orderType: 'takeaway' }, { itemId: 'item-unmapped', quantity: 1, unitPrice: '0.500' })
    const first = await queue.send()
    expectFeedback(first, [generalSummary], fallbackWarnings)
    expectSendPost(fetcher, 1, V1)

    await queue.add({ orderType: 'takeaway' }, { itemId: 'item-water', quantity: 1, unitPrice: '0.750' })
    const second = await queue.send()
    expect(second.order).toEqual(sent2)
    expect(second.batch).toEqual(batch2)
    expect(second.sentQuantity).toBe(1)
    expectFeedback(second, [drinksSummary], [])
    expectSendPost(fetcher, 3, V3)

    const empty = await queue.send()
    expect(empty.order).toEqual(sent2)
    expect(empty.batch).toBeNull()
    expect(empty.sentQuantity).toBe(0)
    expectFeedback(empty, [], [])
    expectSendPost(fetcher, 4, V4)
    expectBillClean(queue.current(), sent2)
  })

  it('does not leak prior fallback warnings into a subsequent legacy send with absent fields', async () => {
    const draft1 = makeBill(V1, [makeLine('line-unmapped-1', 1, 0, '0.500')])
    const sent1 = makeBill(V2, [makeLine('line-unmapped-1', 1, 1, '0.500')])
    const draft2 = makeBill(V3, [
      makeLine('line-unmapped-1', 1, 1, '0.500'),
      makeLine('line-2', 1, 0, '1.250'),
    ])
    const sent2 = makeBill(V4, [
      makeLine('line-unmapped-1', 1, 1, '0.500'),
      makeLine('line-2', 1, 1, '1.250'),
    ])
    const batch1 = makeBatch('batch-1', 1, 1)
    const legacyBatch = makeBatch('batch-2', 2, 0)
    const generalSummary = makeSummary(batch1.id, STATIONS.general, 'General', 'عام', 'portion-general-1', 1, 1)
    const fallbackWarnings: FallbackWarning[] = [
      { restaurantOrderItemId: 'line-unmapped-1', stationId: STATIONS.general },
    ]
    const fetcher = jest.fn()
      .mockResolvedValueOnce(ok(draft1))
      .mockResolvedValueOnce(ok({
        order: sent1,
        batch: batch1,
        sentQuantity: 1,
        stationSummaries: [generalSummary],
        fallbackWarnings,
      }))
      .mockResolvedValueOnce(ok(draft2))
      .mockResolvedValueOnce(ok({ order: sent2, batch: legacyBatch, sentQuantity: 1 }))

    const queue = createRestaurantQueue(fetcher)
    await queue.add({ orderType: 'takeaway' }, { itemId: 'item-unmapped', quantity: 1, unitPrice: '0.500' })
    expectFeedback(await queue.send(), [generalSummary], fallbackWarnings)

    await queue.add({ orderType: 'takeaway' }, { itemId: 'item-2', quantity: 1, unitPrice: '1.250' })
    const second = await queue.send()

    expect(second).toStrictEqual({ order: sent2, batch: legacyBatch, sentQuantity: 1 })
    expectLegacySendShape(second)
    expectBillClean(queue.current(), sent2)
    expectSendPost(fetcher, 3, V3)
  })

  it('keeps state clean and drops decoy warnings on a 400 refused send before a subsequent clean send', async () => {
    const draft1 = makeBill(V1, [makeLine('line-unmapped-1', 1, 0, '0.500')])
    const sent1 = makeBill(V2, [makeLine('line-unmapped-1', 1, 1, '0.500')])
    const draft2 = makeBill(V3, [
      makeLine('line-unmapped-1', 1, 1, '0.500'),
      makeLine('line-water-1', 1, 0, '0.750'),
    ])
    const sent2 = makeBill(V4, [
      makeLine('line-unmapped-1', 1, 1, '0.500'),
      makeLine('line-water-1', 1, 1, '0.750'),
    ])
    const batch1 = makeBatch('batch-1', 1, 1)
    const batch2 = makeBatch('batch-2', 2, 1)
    const generalSummary = makeSummary(batch1.id, STATIONS.general, 'General', 'عام', 'portion-general-1', 1, 1)
    const drinksSummary = makeSummary(batch2.id, STATIONS.drinks, 'Drinks', 'مشروبات', 'portion-drinks-2', 1, 1)
    const staleWarnings: FallbackWarning[] = [
      { restaurantOrderItemId: 'line-unmapped-1', stationId: STATIONS.general },
    ]
    const fetcher = jest.fn()
      .mockResolvedValueOnce(ok(draft1))
      .mockResolvedValueOnce(ok({
        order: sent1,
        batch: batch1,
        sentQuantity: 1,
        stationSummaries: [generalSummary],
        fallbackWarnings: staleWarnings,
      }))
      .mockResolvedValueOnce(ok(draft2))
      .mockResolvedValueOnce(fail(400, {
        error: 'Table required',
        stationSummaries: [generalSummary],
        fallbackWarnings: [{ restaurantOrderItemId: 'decoy-line', stationId: STATIONS.general }],
      }))
      .mockResolvedValueOnce(ok({
        order: sent2,
        batch: batch2,
        sentQuantity: 1,
        stationSummaries: [drinksSummary],
        fallbackWarnings: [],
      }))

    const queue = createRestaurantQueue(fetcher)
    await queue.add({ orderType: 'takeaway' }, { itemId: 'item-unmapped', quantity: 1, unitPrice: '0.500' })
    expectFeedback(await queue.send(), [generalSummary], staleWarnings)

    await queue.add({ orderType: 'takeaway' }, { itemId: 'item-water', quantity: 1, unitPrice: '0.750' })
    await expect(queue.send()).rejects.toThrow('Order refused')
    expectBillClean(queue.current(), draft2)
    expectSendPost(fetcher, 3, V3)

    const recovered = await queue.send()
    expect(recovered.order).toEqual(sent2)
    expect(recovered.batch).toEqual(batch2)
    expect(recovered.sentQuantity).toBe(1)
    expectFeedback(recovered, [drinksSummary], [])
    expectBillClean(queue.current(), sent2)
    expectSendPost(fetcher, 4, V3)
  })

  it('records only the clean command body on a 409 conflict without leaking warnings or routing fields', async () => {
    const draft1 = makeBill(V1, [makeLine('line-unmapped-1', 1, 0, '0.500')])
    const sent1 = makeBill(V2, [makeLine('line-unmapped-1', 1, 1, '0.500')])
    const draft2 = makeBill(V3, [
      makeLine('line-unmapped-1', 1, 1, '0.500'),
      makeLine('line-water-1', 1, 0, '0.750'),
    ])
    const batch1 = makeBatch('batch-1', 1, 1)
    const generalSummary = makeSummary(batch1.id, STATIONS.general, 'General', 'عام', 'portion-general-1', 1, 1)
    const staleWarnings: FallbackWarning[] = [
      { restaurantOrderItemId: 'line-unmapped-1', stationId: STATIONS.general },
    ]
    const fetcher = jest.fn()
      .mockResolvedValueOnce(ok(draft1))
      .mockResolvedValueOnce(ok({
        order: sent1,
        batch: batch1,
        sentQuantity: 1,
        stationSummaries: [generalSummary],
        fallbackWarnings: staleWarnings,
      }))
      .mockResolvedValueOnce(ok(draft2))
      .mockResolvedValueOnce(fail(409, {
        error: 'CONFLICT',
        stationSummaries: [generalSummary],
        fallbackWarnings: [{ restaurantOrderItemId: 'decoy-line', stationId: STATIONS.general }],
      }))

    const queue = createRestaurantQueue(fetcher)
    await queue.add({ orderType: 'takeaway' }, { itemId: 'item-unmapped', quantity: 1, unitPrice: '0.500' })
    expectFeedback(await queue.send(), [generalSummary], staleWarnings)

    await queue.add({ orderType: 'takeaway' }, { itemId: 'item-water', quantity: 1, unitPrice: '0.750' })
    await expect(queue.send()).rejects.toThrow('Order refused')
    expectBillClean(queue.current(), draft2)
    expect(queue.disputed()).toStrictEqual({
      path: `/${ORDER_ID}/send`,
      data: { expectedUpdatedAt: V3 },
      method: 'POST',
    })
    expectSendPost(fetcher, 3, V3)

    await expect(queue.send()).rejects.toThrow('Review changes before retry')
    expect(fetcher).toHaveBeenCalledTimes(4)
  })

  it('rejects a malformed 200 send carrying decoy warnings and retries cleanly with the same Idempotency-Key', async () => {
    const draft1 = makeBill(V1, [makeLine('line-unmapped-1', 1, 0, '0.500')])
    const sent1 = makeBill(V2, [makeLine('line-unmapped-1', 1, 1, '0.500')])
    const draft2 = makeBill(V3, [
      makeLine('line-unmapped-1', 1, 1, '0.500'),
      makeLine('line-water-1', 1, 0, '0.750'),
    ])
    const sent2 = makeBill(V4, [
      makeLine('line-unmapped-1', 1, 1, '0.500'),
      makeLine('line-water-1', 1, 1, '0.750'),
    ])
    const batch1 = makeBatch('batch-1', 1, 1)
    const batch2 = makeBatch('batch-2', 2, 1)
    const generalSummary = makeSummary(batch1.id, STATIONS.general, 'General', 'عام', 'portion-general-1', 1, 1)
    const drinksSummary = makeSummary(batch2.id, STATIONS.drinks, 'Drinks', 'مشروبات', 'portion-drinks-2', 1, 1)
    const staleWarnings: FallbackWarning[] = [
      { restaurantOrderItemId: 'line-unmapped-1', stationId: STATIONS.general },
    ]
    const fetcher = jest.fn()
      .mockResolvedValueOnce(ok(draft1))
      .mockResolvedValueOnce(ok({
        order: sent1,
        batch: batch1,
        sentQuantity: 1,
        stationSummaries: [generalSummary],
        fallbackWarnings: staleWarnings,
      }))
      .mockResolvedValueOnce(ok(draft2))
      .mockResolvedValueOnce(ok({
        stationSummaries: [generalSummary],
        fallbackWarnings: [{ restaurantOrderItemId: 'decoy-line', stationId: STATIONS.general }],
      }))
      .mockResolvedValueOnce(ok({
        order: sent2,
        batch: batch2,
        sentQuantity: 1,
        stationSummaries: [drinksSummary],
        fallbackWarnings: [],
      }))

    const queue = createRestaurantQueue(fetcher)
    await queue.add({ orderType: 'takeaway' }, { itemId: 'item-unmapped', quantity: 1, unitPrice: '0.500' })
    expectFeedback(await queue.send(), [generalSummary], staleWarnings)

    await queue.add({ orderType: 'takeaway' }, { itemId: 'item-water', quantity: 1, unitPrice: '0.750' })
    await expect(queue.send()).rejects.toThrow('Invalid submission')
    expectBillClean(queue.current(), draft2)
    expectSendPost(fetcher, 3, V3)

    const retry = await queue.send()
    expect(retry.order).toEqual(sent2)
    expect(retry.batch).toEqual(batch2)
    expect(retry.sentQuantity).toBe(1)
    expectFeedback(retry, [drinksSummary], [])
    expectBillClean(queue.current(), sent2)
    expectSendPost(fetcher, 4, V3)
    expect(fetcher.mock.calls[4][1].headers['Idempotency-Key']).toBe(
      fetcher.mock.calls[3][1].headers['Idempotency-Key'],
    )
  })

  const validSummaries: StationSummary[] = [
    makeSummary('batch-1', STATIONS.grill, 'Grill', 'مشويات', 'portion-grill-1', 1, 1),
  ]
  const validWarnings: FallbackWarning[] = [
    { restaurantOrderItemId: 'line-1', stationId: STATIONS.general },
  ]

  it.each([
    ['non-array object stationSummaries and string fallbackWarnings', { invalid: true }, 'bad-warnings'],
    ['[null] stationSummaries and [null] fallbackWarnings', [null], [null]],
    ['null stationSummaries and null fallbackWarnings', null, null],
  ] as const)(
    'accepts a confirmed send, clears the attempt, and omits unusable optional metadata for %s',
    async (_label, stationSummaries, fallbackWarnings) => {
      const draft = makeBill(V1, [makeLine('line-1', 1, 0, '2.500', 'extra crispy')], {
        subtotal: '2.500',
        discountAmount: '0.000',
        taxAmount: '0.000',
        total: '2.500',
        tipAmount: '0.250',
        deliveryNotes: 'Call on arrival',
      })
      const sentBill = makeBill(V2, [makeLine('line-1', 1, 1, '2.500', 'extra crispy')], {
        subtotal: '2.500',
        discountAmount: '0.000',
        taxAmount: '0.000',
        total: '2.500',
        tipAmount: '0.250',
        deliveryNotes: 'Call on arrival',
      })
      const batch = makeBatch('batch-1', 1, 1)
      const fetcher = jest.fn()
        .mockResolvedValueOnce(ok(draft))
        .mockResolvedValueOnce(ok({
          order: sentBill,
          batch,
          sentQuantity: 1,
          stationSummaries,
          fallbackWarnings,
        }))

      const queue = createRestaurantQueue(fetcher, () => ACTOR)
      await queue.add({ orderType: 'takeaway' }, LINE_INPUT)
      const result = await queue.send()

      expect(result).toStrictEqual({ order: sentBill, batch, sentQuantity: 1 })
      expectLegacySendShape(result)
      expectBillClean(queue.current(), sentBill)
      expect(queue.hasUnresolvedCommand()).toBe(false)
      expect(getPendingAttempt(SEND_SCOPE)).toBeNull()
      expectSendPost(fetcher, 1, V1)
    },
  )

  it.each([
    [
      'valid stationSummaries with string fallbackWarnings',
      { stationSummaries: validSummaries, fallbackWarnings: 'bad-warnings' },
      'stationSummaries',
      validSummaries,
      'fallbackWarnings',
    ],
    [
      'valid stationSummaries with [null] fallbackWarnings',
      { stationSummaries: validSummaries, fallbackWarnings: [null] },
      'stationSummaries',
      validSummaries,
      'fallbackWarnings',
    ],
    [
      'non-array object stationSummaries with valid fallbackWarnings',
      { stationSummaries: { invalid: true }, fallbackWarnings: validWarnings },
      'fallbackWarnings',
      validWarnings,
      'stationSummaries',
    ],
    [
      '[null] stationSummaries with valid fallbackWarnings',
      { stationSummaries: [null], fallbackWarnings: validWarnings },
      'fallbackWarnings',
      validWarnings,
      'stationSummaries',
    ],
  ] as const)(
    'preserves the usable optional array and omits only the unusable field for %s',
    async (_label, feedback, keptKey, keptValue, droppedKey) => {
      const draft = makeBill(V1, [makeLine('line-1', 1, 0, '2.500', 'extra crispy')], {
        subtotal: '2.500',
        total: '2.500',
        deliveryNotes: 'Leave at counter',
      })
      const sentBill = makeBill(V2, [makeLine('line-1', 1, 1, '2.500', 'extra crispy')], {
        subtotal: '2.500',
        total: '2.500',
        deliveryNotes: 'Leave at counter',
      })
      const batch = makeBatch('batch-1', 1, 1)
      const fetcher = jest.fn()
        .mockResolvedValueOnce(ok(draft))
        .mockResolvedValueOnce(ok({
          order: sentBill,
          batch,
          sentQuantity: 1,
          ...feedback,
        }))

      const queue = createRestaurantQueue(fetcher, () => ACTOR)
      await queue.add({ orderType: 'takeaway' }, LINE_INPUT)
      const result = await queue.send()

      expect(result.order).toEqual(sentBill)
      expect(result.batch).toEqual(batch)
      expect(result.sentQuantity).toBe(1)
      expect(readOwnField(result, keptKey)).toEqual({ present: true, value: keptValue })
      expect(readOwnField(result, droppedKey).present).toBe(false)
      expect(Object.keys(result).sort()).toEqual(['batch', keptKey, 'order', 'sentQuantity'].sort())
      expectBillClean(queue.current(), sentBill)
      expect(queue.hasUnresolvedCommand()).toBe(false)
      expect(getPendingAttempt(SEND_SCOPE)).toBeNull()
      expectSendPost(fetcher, 1, V1)
    },
  )
})
