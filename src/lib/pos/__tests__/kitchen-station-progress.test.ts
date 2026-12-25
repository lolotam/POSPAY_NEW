/** @jest-environment node */
import { createStationProgressRefreshGuard, deriveOrderStationProgress, type OrderProgressInput } from '@/lib/pos/kitchen-station-progress'

type Batch = NonNullable<OrderProgressInput['kitchenOrders']>[number]
type Portion = NonNullable<Batch['portions']>[number]
type Allocation = NonNullable<Batch['items']>[number]

const drinks = { id: 'drinks-1', stationId: 'drinks', stationName: 'Drinks', stationNameAr: 'مشروبات' }
const grill = { id: 'grill-1', stationId: 'grill', stationName: 'Grill', stationNameAr: 'مشويات' }

function allocation(portion: Portion, status: Allocation['status'], remainingQuantity = 1) {
  return { stationPortionId: portion.id, status, remainingQuantity }
}

function mixedBatch(drinksStatus: Allocation['status'], grillStatus: Allocation['status']): Batch {
  return {
    routingVersion: 1,
    portions: [grill, drinks],
    items: [allocation(grill, grillStatus), allocation(drinks, drinksStatus)],
  }
}

it.each([
  ['pending', 1, 0],
  ['preparing', 0, 1],
] as const)('AC-040: keeps a KWD 6.250 order partially ready when Grill is %s', (status, pending, preparing) => {
  const order = { total: '6.250', currency: 'KWD', kitchenOrders: [mixedBatch('ready', status)] }
  expect(deriveOrderStationProgress(order)).toEqual({
    status: 'preparing', wholeOrderReady: false, partiallyReady: true,
    unsentQuantity: 0, unsentLineCount: 0, submittedQuantity: 2,
    pendingItems: pending, preparingItems: preparing, readyItems: 1, servedItems: 0, hasRoutedStations: true,
    stations: [
      { stationId: 'drinks', stationName: 'Drinks', stationNameAr: 'مشروبات', status: 'ready', pendingItems: 0,
        preparingItems: 0, readyItems: 1, servedItems: 0, totalItems: 1, activePortionCount: 1, departedPortionCount: 0 },
      { stationId: 'grill', stationName: 'Grill', stationNameAr: 'مشويات', status, pendingItems: pending,
        preparingItems: preparing, readyItems: 0, servedItems: 0, totalItems: 1, activePortionCount: 1, departedPortionCount: 0 },
    ],
  })
})

it('AC-041: retains served Drinks separately from pending Grill', () => {
  expect(deriveOrderStationProgress({ kitchenOrders: [mixedBatch('served', 'pending')] })).toMatchObject({
    status: 'preparing', wholeOrderReady: false, partiallyReady: true,
    submittedQuantity: 2, pendingItems: 1, readyItems: 0, servedItems: 1,
    stations: [
      { stationId: 'drinks', status: 'served', servedItems: 1, pendingItems: 0 },
      { stationId: 'grill', status: 'pending', servedItems: 0, pendingItems: 1 },
    ],
  })
})

const unsentCases: { label: string; status: 'ready' | 'served'; input: Pick<OrderProgressInput, 'items' | 'unsentQuantity'> }[] = [
  { label: 'line quantity takes precedence', status: 'ready', input: { items: [{ unsentQuantity: 0 }, { unsentQuantity: 1 }], unsentQuantity: 0 } },
  { label: 'order quantity is the fallback', status: 'ready', input: { items: [{}], unsentQuantity: 1 } },
  { label: 'submitted work was already served', status: 'served', input: { items: [{ unsentQuantity: 1 }] } },
]

it.each(unsentCases)('AC-042: one unsent line prevents readiness when $label', ({ status, input }) => {
  expect(deriveOrderStationProgress({ ...input, kitchenOrders: [mixedBatch(status, status)] })).toMatchObject({
    status: 'preparing', wholeOrderReady: false, partiallyReady: true, unsentQuantity: 1, unsentLineCount: 1,
    submittedQuantity: 2, readyItems: status === 'ready' ? 2 : 0, servedItems: status === 'served' ? 2 : 0,
  })
})

it('AC-043: a later Grill batch preserves earlier ready work without leaving the whole order ready', () => {
  const firstBatch = mixedBatch('ready', 'ready')
  const laterGrill = { ...grill, id: 'grill-2' }
  expect(deriveOrderStationProgress({ kitchenOrders: [firstBatch] }).wholeOrderReady).toBe(true)
  expect(deriveOrderStationProgress({ kitchenOrders: [firstBatch, {
    routingVersion: 1, portions: [laterGrill], items: [allocation(laterGrill, 'pending')],
  }] })).toMatchObject({
    status: 'preparing', wholeOrderReady: false, partiallyReady: true,
    submittedQuantity: 3, pendingItems: 1, readyItems: 2,
    stations: [
      { stationId: 'drinks', status: 'ready', readyItems: 1, pendingItems: 0, totalItems: 1 },
      { stationId: 'grill', status: 'preparing', readyItems: 1, pendingItems: 1, totalItems: 2, activePortionCount: 2 },
    ],
  })
})

const summaryCases: { label: string; input: OrderProgressInput; status: string; ready: boolean }[] = [
  { label: 'all submitted work is ready', input: { kitchenOrders: [mixedBatch('ready', 'ready')] }, status: 'ready', ready: true },
  { label: 'all work is served', input: { kitchenOrders: [mixedBatch('served', 'served')] }, status: 'served', ready: false },
  { label: 'all allocations are cancelled', input: { kitchenOrders: [mixedBatch('cancelled', 'cancelled')] }, status: 'cancelled', ready: false },
  { label: 'all work was withdrawn', input: { kitchenOrders: [{ routingVersion: 1, portions: [grill], items: [allocation(grill, 'ready', 0)] }] }, status: 'cancelled', ready: false },
  { label: 'the order was cancelled despite ready allocations', input: { status: 'cancelled', kitchenOrders: [mixedBatch('ready', 'ready')] }, status: 'cancelled', ready: false },
  { label: 'all work is unsent', input: { items: [{ unsentQuantity: 1 }] }, status: 'unsent', ready: false },
  { label: 'the order is empty', input: {}, status: 'unsent', ready: false },
]

it.each(summaryCases)('FR-047: derives $status when $label', ({ input, status, ready }) => {
  expect(deriveOrderStationProgress(input)).toMatchObject({ status, wholeOrderReady: ready, partiallyReady: false })
})

it.each(['dismissed', 'settled'] as const)('excludes %s pending work but keeps its served quantities', departureReason => {
  const departedGrill = { ...grill, leftScreenAt: '2026-12-25T09:00:00Z', departureReason }
  expect(deriveOrderStationProgress({ kitchenOrders: [{
    routingVersion: 1, portions: [departedGrill, drinks],
    items: [allocation(departedGrill, 'pending'), allocation(departedGrill, 'served', 2), allocation(drinks, 'ready')],
  }] })).toMatchObject({
    status: 'ready', wholeOrderReady: true, submittedQuantity: 3, pendingItems: 0, readyItems: 1, servedItems: 2,
    stations: [
      { stationId: 'drinks', status: 'ready', activePortionCount: 1, departedPortionCount: 0 },
      { stationId: 'grill', status: 'served', pendingItems: 0, servedItems: 2, totalItems: 2, activePortionCount: 0, departedPortionCount: 1 },
    ],
  })
})

it('FR-047: historical legacy work left the screen without becoming ready or served', () => {
  const progress = deriveOrderStationProgress({ kitchenOrders: [{
    routingVersion: 0, historical: true, leftScreenAt: null, items: [{ status: 'ready', quantity: 2 }],
  }] })
  expect(progress).toMatchObject({
    status: 'departed', wholeOrderReady: false, partiallyReady: false,
    readyItems: 0, servedItems: 0, submittedQuantity: 0,
  })
})

it.each(['dismissed', 'settled'] as const)('FR-045/AC-074: %s unserved Grill is departed while Drinks can make the order ready', departureReason => {
  const departedGrill = { ...grill, leftScreenAt: '2026-12-25T09:00:00Z', departureReason }
  const progress = deriveOrderStationProgress({ status: 'open', kitchenOrders: [{
    routingVersion: 1, portions: [departedGrill, drinks],
    items: [allocation(departedGrill, 'pending'), allocation(drinks, 'ready')],
  }] })
  expect(progress).toMatchObject({
    status: 'ready', wholeOrderReady: true, partiallyReady: false, readyItems: 1, servedItems: 0, submittedQuantity: 1,
    stations: [
      { stationId: 'drinks', status: 'ready', totalItems: 1 },
      { stationId: 'grill', status: 'departed', totalItems: 0 },
    ],
  })
})

it.each(['dismissed', 'settled'] as const)('FR-045/AC-074: fully %s unserved work is departed on a paid order', departureReason => {
  const portions = [grill, drinks].map(portion => ({ ...portion, leftScreenAt: '2026-12-25T09:00:00Z', departureReason }))
  const order = { status: 'completed', paid: true, unsentQuantity: 0, kitchenOrders: [{
    routingVersion: 1, portions, items: [allocation(grill, 'pending'), allocation(drinks, 'ready')],
  }] }
  expect(deriveOrderStationProgress(order)).toMatchObject({
    status: 'departed', wholeOrderReady: false, partiallyReady: false,
    readyItems: 0, servedItems: 0, submittedQuantity: 0,
    stations: [
      { stationId: 'drinks', status: 'departed', totalItems: 0 },
      { stationId: 'grill', status: 'departed', totalItems: 0 },
    ],
  })
})

it('AC-119: a slower successful refresh cannot replace a newer failure or survive invalidation', () => {
  const guard = createStationProgressRefreshGuard()
  const slowerSuccess = guard.begin()
  const newerFailure = guard.begin()
  expect(guard.isLatest(newerFailure)).toBe(true)
  expect(guard.isLatest(slowerSuccess)).toBe(false)

  guard.invalidate()
  expect(guard.isLatest(newerFailure)).toBe(false)
  expect(guard.isLatest(guard.begin())).toBe(true)
})

it.each([
  [0, 'ready', true],
  [1, 'preparing', false],
] as const)('derives legacy-only progress without station rows with %i unsent', (unsentQuantity, status, wholeOrderReady) => {
  expect(deriveOrderStationProgress({ unsentQuantity, kitchenOrders: [{
    routingVersion: 0, items: [{ status: 'ready', quantity: 2 }],
  }] })).toMatchObject({ status, wholeOrderReady, unsentQuantity, submittedQuantity: 2, readyItems: 2, hasRoutedStations: false, stations: [] })
})

it('sorts routed stations by name and ID before General, where legacy pending work blocks readiness', () => {
  const secondDrinks = { ...drinks, id: 'drinks-2', stationId: 'drinks-z' }
  expect(deriveOrderStationProgress({ kitchenOrders: [
    { routingVersion: 0, items: [{ status: 'pending', quantity: 2 }] },
    { routingVersion: 1, portions: [grill, secondDrinks, drinks], items: [grill, secondDrinks, drinks].map(portion => allocation(portion, 'ready')) },
  ] })).toMatchObject({
    status: 'preparing', hasRoutedStations: true, wholeOrderReady: false, partiallyReady: true,
    stations: [
      { stationId: 'drinks', status: 'ready' },
      { stationId: 'drinks-z', status: 'ready' },
      { stationId: 'grill', status: 'ready' },
      { stationId: null, stationName: 'General', stationNameAr: 'عام', status: 'pending', pendingItems: 2, totalItems: 2 },
    ],
  })
})

it('does not copy financial or guest contact fields from the order or its allocations', () => {
  const bill = { unitPrice: '6.250', total: '6.250', subtotal: '6.250', taxAmount: '0.000',
    phone: '5550100', email: 'guest@example.test', address: 'Private address' }
  const order = { ...bill, kitchenOrders: [{
    routingVersion: 1, portions: [{ ...grill, ...bill }], items: [{ ...allocation(grill, 'ready'), ...bill }],
  }] }
  const result = deriveOrderStationProgress(order)
  expect(result.wholeOrderReady).toBe(true)
  expect(JSON.stringify(result)).not.toMatch(/"(?:unitPrice|total|subtotal|taxAmount|phone|email|address)"\s*:/)
})
