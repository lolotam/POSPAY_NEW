/** @jest-environment node */
import { randomBytes } from 'node:crypto'
import {
  computeCoverageDigest,
  evaluateOrderReadiness,
  projectPreparation,
  type Coverage,
  type PreparationOrder,
  type Portion,
  type UnsentLine,
} from '../projection'
import { buildGuestBoardSnapshot, type SnapshotScope } from '../snapshot'

const previousDisplayKey = process.env.CUSTOMER_DISPLAY_KEY

beforeEach(() => {
  process.env.CUSTOMER_DISPLAY_KEY = randomBytes(32).toString('base64')
})

afterEach(() => {
  if (previousDisplayKey === undefined) delete process.env.CUSTOMER_DISPLAY_KEY
  else process.env.CUSTOMER_DISPLAY_KEY = previousDisplayKey
})

const scope = { tenantId: 't', branchId: 'b', orderTypes: ['takeaway'] as const }
function portion(id: string, status: Portion['status'] = 'ready'): Portion {
  return { id, status, restaurantOrderItemId: 'line', submittedQuantity: 1, legacyBaselineQuantity: null, voidedQuantity: 0 }
}
function order(...items: Portion[]): PreparationOrder {
  return {
    tenantId: 't', branchId: 'b', id: 'o', orderType: 'takeaway', orderNo: 'RO-000042',
    status: 'open', commercial: 'unbilled', underReview: false,
    items: [{ id: 'line', quantity: items.length }],
    kitchenOrders: items.map((item, i) => ({
      id: 'k' + i, createdAt: new Date(i), batchNo: i + 1, leftScreenAt: null, offlineHandoff: null, items: [item],
    })),
  }
}
const states = (...rows: PreparationOrder[]) => projectPreparation(scope, rows).map(row => row.state)

it('requires positive work and counts withdrawals once', () => {
  const row = order({ ...portion('a'), submittedQuantity: 3, voidedQuantity: 2, remainingQuantity: 1 })
  expect(projectPreparation(scope, [row])[0].coverage).toMatchObject([{ coveredQuantity: 1 }])
  expect(states(order(), order({ ...portion('a'), voidedQuantity: 1 }))).toEqual([])
  expect(states(order({ ...portion('a'), voidedQuantity: 2 }))).toEqual([])
  expect(states(order({ ...portion('a'), submittedQuantity: 2 }))).toEqual([])
  expect(states(order({ ...portion('a'), remainingQuantity: 0 }))).toEqual([])
})

it('uses the earliest legacy carrier and excludes completed history', () => {
  const legacy = { ...portion('a'), submittedQuantity: null }
  const row = order(legacy, { ...legacy, id: 'b', status: 'pending' })
  row.kitchenOrders.forEach(batch => { batch.batchNo = null })
  row.kitchenOrders.reverse()
  expect(states(row)).toEqual(['ready'])
  expect(projectPreparation(scope, [row])[0].coverage).toMatchObject([{ kitchenOrderItemId: 'a', coveredQuantity: 2 }])
  expect(states({ ...row, status: 'completed', commercial: 'live' })).toEqual([])
  row.kitchenOrders[1].items[0].legacyBaselineQuantity = 1
  expect(states(row)).toEqual(['preparing'])
})

it('combines active batches, terminal work and unsent additions', () => {
  for (const status of ['pending', 'preparing', 'ready', 'served', 'cancelled'] as const) {
    const row = order(portion('a'), portion('b', status))
    expect(states(row)).toEqual([['pending', 'preparing'].includes(status) ? 'preparing' : 'ready'])
    row.items[0].quantity++
    expect(states(row)).toEqual(['preparing'])
  }
  const row = order(portion('a', 'served'), portion('b'))
  row.kitchenOrders[1].leftScreenAt = new Date()
  expect(states(row)).toEqual([])
  expect(states(order({ ...portion('a'), collected: true }))).toEqual([])
  expect(states({ ...order(portion('a')), status: 'cancelled' })).toEqual([])
})

it('withholds uncertainty and excludes only confirmed manual handoffs', () => {
  const row = order(portion('a'), portion('b', 'pending'))
  for (const value of ['uncertain', 'unspecified', 'unknown', 'handed', 'resolved', 'not_handed']) {
    row.kitchenOrders[1].offlineHandoff = value
    expect(states(row)).toEqual(value === 'not_handed' ? ['preparing'] : ['handed', 'resolved'].includes(value) ? ['ready'] : [])
  }
  expect(states({ ...row, underReview: true })).toEqual([])
  expect(states({ ...row, commercial: 'blocked' })).toEqual([])
})

it('preserves full scoped numbers and suppresses collisions', () => {
  const row = { ...order(portion('a')), orderNo: 'RO-0000042' }
  expect(projectPreparation(scope, [row])[0].orderNo).toBe(row.orderNo)
  for (const orderNo of ['', null, 'RO-1', 'RO-٠٠٠٠٤٢', 'RO-000042\n', '<b>42</b>', crypto.randomUUID()]) {
    expect(states({ ...row, orderNo })).toEqual([])
  }
  expect(states(row, { ...row, id: 'other' })).toEqual([])
  expect(states(row, { ...row, tenantId: 'other' }, { ...row, branchId: 'other' })).toEqual(['ready'])
  expect(states({ ...row, orderType: 'delivery' })).toEqual([])
})

it('computes canonical coverage digests independent of input order', () => {
  const coverage: Coverage[] = [
    { kitchenOrderId: 'k2', kitchenOrderItemId: 'i2', restaurantOrderItemId: 'l2', coveredQuantity: 2 },
    { kitchenOrderId: 'k1', kitchenOrderItemId: 'i1', restaurantOrderItemId: 'l1', coveredQuantity: 1 },
  ]
  const reorderedCoverage = [...coverage].reverse()
  const unsent: UnsentLine[] = [
    { restaurantOrderItemId: 'l2', quantity: 2 },
    { restaurantOrderItemId: 'l1', quantity: 1 },
  ]
  const reorderedUnsent = [...unsent].reverse()

  const readyDigest = computeCoverageDigest('ready', coverage, [])
  expect(/^[0-9a-f]{64}$/.test(readyDigest)).toBe(true)
  expect(computeCoverageDigest('ready', reorderedCoverage, []) === readyDigest).toBe(true)
  expect(computeCoverageDigest('preparing', coverage, []) === readyDigest).toBe(true)

  const preparingWithUnsent = computeCoverageDigest('preparing', coverage, unsent)
  expect(/^[0-9a-f]{64}$/.test(preparingWithUnsent)).toBe(true)
  expect(computeCoverageDigest('preparing', reorderedCoverage, reorderedUnsent) === preparingWithUnsent)
    .toBe(true)
  expect(computeCoverageDigest('preparing', coverage, [{ restaurantOrderItemId: 'l1', quantity: 1 }]) === readyDigest)
    .toBe(false)
  expect(computeCoverageDigest('inactive', [], []) === readyDigest).toBe(false)
  expect(computeCoverageDigest('inactive', [], []) === preparingWithUnsent).toBe(false)
})

it('evaluates active preparing, ready, unsent additions and inactive orders', () => {
  const preparing = evaluateOrderReadiness(order(portion('a', 'pending')))
  expect(preparing.state).toBe('preparing')
  expect(preparing.coverage).toHaveLength(1)
  expect(preparing.unsent).toEqual([])
  expect(preparing.coverageDigest ===
    computeCoverageDigest('preparing', preparing.coverage, preparing.unsent)).toBe(true)

  const ready = evaluateOrderReadiness(order(portion('a', 'ready')))
  expect(ready.state).toBe('ready')
  expect(ready.coverage).toHaveLength(1)
  expect(ready.unsent).toEqual([])
  expect(ready.coverageDigest === computeCoverageDigest('ready', ready.coverage, ready.unsent)).toBe(true)

  const added = order(portion('a', 'ready'))
  added.items[0].quantity += 1
  const withUnsent = evaluateOrderReadiness(added)
  expect(withUnsent.state).toBe('preparing')
  expect(withUnsent.coverage).toHaveLength(1)
  expect(withUnsent.unsent).toEqual([{ restaurantOrderItemId: 'line', quantity: 1 }])
  expect(withUnsent.coverageDigest ===
    computeCoverageDigest('preparing', withUnsent.coverage, withUnsent.unsent)).toBe(true)
  expect(withUnsent.coverageDigest === ready.coverageDigest).toBe(false)

  const inactiveRows: PreparationOrder[] = [
    { ...order(portion('a', 'ready')), status: 'cancelled' },
    { ...order(portion('a', 'ready')), commercial: 'blocked' },
    { ...order(portion('a', 'ready')), underReview: true },
    order(portion('a', 'served')),
  ]
  const inactiveDigest = computeCoverageDigest('inactive', [], [])
  for (const row of inactiveRows) {
    const evaluation = evaluateOrderReadiness(row)
    expect(evaluation.state).toBe('inactive')
    expect(evaluation.coverage).toEqual([])
    expect(evaluation.unsent).toEqual([])
    expect(evaluation.coverageDigest === inactiveDigest).toBe(true)
  }
})

const boardScope: SnapshotScope = {
  tenantId: 't',
  branchId: 'b',
  displayId: 'display-1',
  orderTypes: ['takeaway'],
  revision: 1,
  deviceRevision: 1,
}

function snapshotOrder(input: {
  id: string
  orderNo: string
  state: 'preparing' | 'ready'
  submittedAt: number
  readySince?: Date | null
  readyCycle?: number
  preparationRevision?: number
  readySinceMicros?: string | null
}): PreparationOrder {
  const status: Portion['status'] = input.state === 'ready' ? 'ready' : 'preparing'
  return {
    tenantId: 't',
    branchId: 'b',
    id: input.id,
    orderType: 'takeaway',
    orderNo: input.orderNo,
    status: 'open',
    commercial: 'unbilled',
    underReview: false,
    items: [{ id: 'line-' + input.id, quantity: 1 }],
    kitchenOrders: [{
      id: 'batch-' + input.id,
      createdAt: new Date(input.submittedAt),
      batchNo: 1,
      leftScreenAt: null,
      offlineHandoff: null,
      items: [{
        id: 'portion-' + input.id,
        status,
        restaurantOrderItemId: 'line-' + input.id,
        submittedQuantity: 1,
        legacyBaselineQuantity: null,
        voidedQuantity: 0,
      }],
    }],
    readiness: input.state === 'ready' || input.readyCycle !== undefined
      ? {
          preparationRevision: input.preparationRevision ?? 1,
          readyCycle: input.readyCycle ?? 1,
          readySince: input.readySince ?? null,
          readySinceMicros: input.readySinceMicros ?? null,
        }
      : null,
  }
}

it('assembles deterministic Preparing and Ready board order', () => {
  const preparingOrders = [
    snapshotOrder({ id: 'p3', orderNo: 'RO-000030', state: 'preparing', submittedAt: 200 }),
    snapshotOrder({ id: 'p1', orderNo: 'RO-000010', state: 'preparing', submittedAt: 100 }),
    snapshotOrder({ id: 'p2b', orderNo: 'RO-000021', state: 'preparing', submittedAt: 150 }),
    snapshotOrder({ id: 'p2a', orderNo: 'RO-000020', state: 'preparing', submittedAt: 150 }),
  ]
  const readyOrders = [
    snapshotOrder({
      id: 'r3', orderNo: 'RO-000130', state: 'ready', submittedAt: 900,
      readySince: new Date(900), readyCycle: 1,
    }),
    snapshotOrder({
      id: 'r1', orderNo: 'RO-000110', state: 'ready', submittedAt: 100,
      readySince: new Date(300), readyCycle: 1,
    }),
    snapshotOrder({
      id: 'r2', orderNo: 'RO-000120', state: 'ready', submittedAt: 900,
      readySince: new Date(250), readyCycle: 1,
    }),
    snapshotOrder({
      id: 'r4', orderNo: 'RO-000140', state: 'ready', submittedAt: 800,
      readySince: null, readyCycle: 1,
    }),
    snapshotOrder({
      id: 'r5', orderNo: 'RO-000145', state: 'ready', submittedAt: 800,
      readySince: null, readyCycle: 1,
    }),
  ]
  const board = buildGuestBoardSnapshot(boardScope, [...preparingOrders, ...readyOrders])
  expect(board.preparing).toEqual(['RO-000010', 'RO-000020', 'RO-000021', 'RO-000030'])
  expect(board.ready).toEqual([
    'RO-000120', 'RO-000110', 'RO-000140', 'RO-000145', 'RO-000130',
  ])
  expect(board.announcements).toEqual([])
})

it('keeps announcements silent until a tracked Ready cycle advances once', () => {
  const preparing = snapshotOrder({
    id: 'r',
    orderNo: 'RO-000200',
    state: 'preparing',
    submittedAt: 100,
    readySince: null,
    readyCycle: 0,
  })
  const baseline = buildGuestBoardSnapshot(boardScope, [preparing])
  expect(baseline.announcements).toEqual([])
  expect(baseline.preparing).toEqual(['RO-000200'])
  expect(baseline.ready).toEqual([])

  const cycle1 = snapshotOrder({
    id: 'r',
    orderNo: 'RO-000200',
    state: 'ready',
    submittedAt: 100,
    readySince: new Date(200),
    readyCycle: 1,
    preparationRevision: 1,
  })
  const transitioned = buildGuestBoardSnapshot(boardScope, [cycle1], baseline.cursor)
  expect(transitioned.announcements).toEqual(['RO-000200'])
  const duplicatePoll = buildGuestBoardSnapshot(boardScope, [cycle1], transitioned.cursor)
  expect(duplicatePoll.announcements).toEqual([])

  const cycle2 = snapshotOrder({
    id: 'r',
    orderNo: 'RO-000200',
    state: 'ready',
    submittedAt: 100,
    readySince: new Date(300),
    readyCycle: 2,
    preparationRevision: 2,
  })
  const retransitioned = buildGuestBoardSnapshot(boardScope, [cycle2], duplicatePoll.cursor)
  expect(retransitioned.announcements).toEqual(['RO-000200'])
  expect(buildGuestBoardSnapshot(boardScope, [cycle2], retransitioned.cursor).announcements).toEqual([])

  const emptyBaseline = buildGuestBoardSnapshot(boardScope, [])
  expect(emptyBaseline.announcements).toEqual([])
  const legacyReady = snapshotOrder({
    id: 'r',
    orderNo: 'RO-000200',
    state: 'ready',
    submittedAt: 100,
    readySince: null,
    readyCycle: 0,
  })
  expect(buildGuestBoardSnapshot(boardScope, [legacyReady], emptyBaseline.cursor).announcements).toEqual([])
})

it('treats tampered, forged and rebased cursors as a silent baseline', () => {
  const current = snapshotOrder({
    id: 'r-bad',
    orderNo: 'RO-000300',
    state: 'ready',
    submittedAt: 100,
    readySince: new Date(200),
    readyCycle: 1,
  })
  const next = snapshotOrder({
    id: 'r-bad',
    orderNo: 'RO-000300',
    state: 'ready',
    submittedAt: 100,
    readySince: new Date(300),
    readyCycle: 2,
  })
  const valid = buildGuestBoardSnapshot(boardScope, [current]).cursor
  const tampered = valid.slice(0, -1) + (valid.endsWith('A') ? 'B' : 'A')
  const forged = randomBytes(64).toString('base64url')
  const badCursors: ReadonlyArray<{ scope: SnapshotScope; cursor: string }> = [
    { scope: boardScope, cursor: tampered },
    { scope: boardScope, cursor: forged },
    { scope: { ...boardScope, revision: boardScope.revision + 1 }, cursor: valid },
    { scope: { ...boardScope, deviceRevision: (boardScope.deviceRevision ?? 0) + 1 }, cursor: valid },
    { scope: { ...boardScope, displayId: 'display-2' }, cursor: valid },
  ]
  for (const entry of badCursors) {
    const board = buildGuestBoardSnapshot(entry.scope, [next], entry.cursor)
    expect(board.announcements).toEqual([])
    expect(board.ready).toEqual(['RO-000300'])
  }
  expect(buildGuestBoardSnapshot(boardScope, [next], valid).announcements).toEqual(['RO-000300'])
})

it('keeps cursors inside the 40..4096 bound and suppresses overflow announcements when truncated', () => {
  const specs = Array.from({ length: 260 }, (_, index) => ({
    id: 'cursor-' + index,
    orderNo: 'RO-' + String(100000 + index),
    submittedAt: 1000 + index,
    readySince: new Date(10_000 + index),
  }))
  const makeReady = (cycle: number, overrides: ReadonlyMap<number, number> = new Map()) =>
    specs.map((spec, index) => snapshotOrder({
      ...spec,
      state: 'ready',
      readyCycle: overrides.get(index) ?? cycle,
    }))
  const cursorPattern = /^[A-Za-z0-9_-]{40,4096}$/

  for (const count of [0, 60, 260]) {
    const { cursor } = buildGuestBoardSnapshot(boardScope, makeReady(1).slice(0, count))
    expect(cursorPattern.test(cursor)).toBe(true)
    expect(cursor.length).toBeGreaterThanOrEqual(40)
    expect(cursor.length).toBeLessThanOrEqual(4096)
  }

  const baseline = buildGuestBoardSnapshot(boardScope, makeReady(1))
  expect(baseline.announcements).toEqual([])
  expect(cursorPattern.test(baseline.cursor)).toBe(true)
  expect(baseline.cursor.length).toBeLessThanOrEqual(4096)

  const overflowAdvanced = makeReady(1, new Map([[259, 2]]))
  expect(buildGuestBoardSnapshot(boardScope, overflowAdvanced, baseline.cursor).announcements).toEqual([])

  const trackedAdvanced = makeReady(1, new Map([[0, 2]]))
  expect(buildGuestBoardSnapshot(boardScope, trackedAdvanced, baseline.cursor).announcements)
    .toEqual(['RO-100000'])
})

it('retains a tracked Preparing-after-Ready order through a truncated cursor and announces its next Ready cycle', () => {
  const specs = Array.from({ length: 260 }, (_, index) => ({
    id: 'cursor-' + index,
    orderNo: 'RO-' + String(100000 + index),
    submittedAt: 1000 + index,
    readySince: new Date(10_000 + index),
  }))
  const readyOrder = (index: number, cycle = 1) => snapshotOrder({
    ...specs[index]!,
    state: 'ready',
    readyCycle: cycle,
    preparationRevision: 2,
  })
  const baseline = buildGuestBoardSnapshot(boardScope, specs.map((_, index) => readyOrder(index)))
  expect(baseline.announcements).toEqual([])
  expect(baseline.ready).toHaveLength(260)

  const preparingAfterReady = [
    snapshotOrder({
      ...specs[0]!,
      state: 'preparing',
      readyCycle: 1,
      preparationRevision: 2,
      readySince: null,
    }),
    ...specs.slice(1).map((_, offset) => readyOrder(offset + 1)),
  ]
  const intermediate = buildGuestBoardSnapshot(boardScope, preparingAfterReady, baseline.cursor)
  expect(intermediate.preparing).toEqual(['RO-100000'])
  expect(intermediate.announcements).toEqual([])

  const readyAgain = [
    snapshotOrder({
      ...specs[0]!,
      state: 'ready',
      readyCycle: 2,
      preparationRevision: 3,
      readySince: new Date(20_000),
    }),
    ...specs.slice(1).map((_, offset) => readyOrder(offset + 1)),
  ]
  const announced = buildGuestBoardSnapshot(boardScope, readyAgain, intermediate.cursor)
  expect(announced.announcements).toEqual(['RO-100000'])
})

it('retains a tracked legacy Ready order through Preparing under a truncated cursor and announces its next Ready cycle', () => {
  const specs = Array.from({ length: 260 }, (_, index) => ({
    id: 'legacy-cursor-' + index,
    orderNo: 'RO-' + String(200000 + index),
    submittedAt: 1000 + index,
    readySince: new Date(20_000 + index),
  }))
  const readyOrders = specs.map((spec, index) => index === 0
    ? {
        ...snapshotOrder({
          ...spec,
          state: 'ready',
          readyCycle: 0,
          preparationRevision: 0,
        }),
        readiness: null,
      }
    : snapshotOrder({
        ...spec,
        state: 'ready',
        readyCycle: 1,
        preparationRevision: 2,
      }))
  const baseline = buildGuestBoardSnapshot(boardScope, readyOrders)
  expect(baseline.announcements).toEqual([])
  expect(baseline.ready.length).toBe(260)

  const preparingLegacy = [
    snapshotOrder({
      ...specs[0]!,
      state: 'preparing',
      readySince: null,
      readyCycle: 0,
      preparationRevision: 0,
    }),
    ...specs.slice(1).map(spec => snapshotOrder({
      ...spec,
      state: 'ready',
      readyCycle: 1,
      preparationRevision: 2,
    })),
  ]
  const intermediate = buildGuestBoardSnapshot(boardScope, preparingLegacy, baseline.cursor)
  expect(intermediate.preparing).toEqual(['RO-200000'])
  expect(intermediate.announcements).toEqual([])

  const readyAgain = [
    snapshotOrder({
      ...specs[0]!,
      state: 'ready',
      readySince: new Date(20_000),
      readyCycle: 2,
      preparationRevision: 2,
    }),
    ...specs.slice(1).map((spec, offset) => snapshotOrder({
      ...spec,
      state: 'ready',
      readyCycle: offset === 238 ? 2 : 1,
      preparationRevision: 2,
    })),
  ]
  const announced = buildGuestBoardSnapshot(boardScope, readyAgain, intermediate.cursor)
  expect(announced.announcements).toEqual(['RO-200000', 'RO-200239'])
})

it('keeps 240 tracked Ready entries ahead of 241 untracked Preparing orders in a truncated cursor', () => {
  const specs = Array.from({ length: 240 }, (_, index) => ({
    id: 'tracked-ready-' + index,
    orderNo: 'RO-' + String(300000 + index),
    submittedAt: 1000 + index,
    readySince: new Date(40_000 + index),
  }))
  const readyOrders = specs.map(spec => snapshotOrder({
    ...spec,
    state: 'ready',
    readyCycle: 1,
    preparationRevision: 2,
  }))
  const baseline = buildGuestBoardSnapshot(boardScope, readyOrders)
  expect(baseline.announcements).toEqual([])
  expect(baseline.ready.length).toBe(240)

  const untrackedPreparing = Array.from({ length: 241 }, (_, index) => snapshotOrder({
    id: 'untracked-preparing-' + index,
    orderNo: 'RO-' + String(300999 + index),
    state: 'preparing',
    submittedAt: 5000 + index,
    readySince: null,
    readyCycle: 1,
    preparationRevision: 2,
  }))
  const intermediate = buildGuestBoardSnapshot(
    boardScope,
    [...readyOrders, ...untrackedPreparing],
    baseline.cursor,
  )
  expect(intermediate.ready).toHaveLength(240)
  expect(intermediate.preparing).toEqual(untrackedPreparing.map(order => order.orderNo))
  expect(intermediate.announcements).toEqual([])

  const advancedLastTracked = [
    ...specs.map((spec, index) => snapshotOrder({
      ...spec,
      state: 'ready',
      readyCycle: index === 239 ? 2 : 1,
      preparationRevision: 2,
    })),
    ...untrackedPreparing,
  ]
  const announced = buildGuestBoardSnapshot(boardScope, advancedLastTracked, intermediate.cursor)
  expect(announced.announcements).toEqual(['RO-300239'])
})

it('seals a legacy Ready order at cycle 1 and announces only a genuine later Ready cycle', () => {
  const legacyReady = {
    ...snapshotOrder({
      id: 'legacy-ready',
      orderNo: 'RO-000400',
      state: 'ready',
      submittedAt: 100,
      readySince: null,
      readyCycle: 0,
      preparationRevision: 0,
    }),
    readiness: null,
  }
  const baseline = buildGuestBoardSnapshot(boardScope, [legacyReady])
  expect(baseline.announcements).toEqual([])
  expect(baseline.ready).toEqual(['RO-000400'])

  const firstReadiness = snapshotOrder({
    id: 'legacy-ready',
    orderNo: 'RO-000400',
    state: 'ready',
    submittedAt: 100,
    readySince: new Date(200),
    readyCycle: 1,
    preparationRevision: 1,
  })
  const suppressed = buildGuestBoardSnapshot(boardScope, [firstReadiness], baseline.cursor)
  expect(suppressed.announcements).toEqual([])

  const secondRevision = snapshotOrder({
    id: 'legacy-ready',
    orderNo: 'RO-000400',
    state: 'ready',
    submittedAt: 100,
    readySince: new Date(200),
    readyCycle: 1,
    preparationRevision: 2,
  })
  const stillSuppressed = buildGuestBoardSnapshot(boardScope, [secondRevision], suppressed.cursor)
  expect(stillSuppressed.announcements).toEqual([])

  const nextCycle = snapshotOrder({
    id: 'legacy-ready',
    orderNo: 'RO-000400',
    state: 'ready',
    submittedAt: 100,
    readySince: new Date(300),
    readyCycle: 2,
    preparationRevision: 3,
  })
  const announced = buildGuestBoardSnapshot(boardScope, [nextCycle], stillSuppressed.cursor)
  expect(announced.announcements).toEqual(['RO-000400'])
})

it('orders Ready orders by sub-millisecond readySinceMicros before the public number', () => {
  const sameMillisecond = '2026-12-22T12:00:00.000Z'
  const earlierMicrosOrder = snapshotOrder({
    id: 'micro-earlier',
    orderNo: 'RO-000501',
    state: 'ready',
    submittedAt: 100,
    readySince: new Date(sameMillisecond),
    readyCycle: 1,
    preparationRevision: 2,
    readySinceMicros: '2026-12-22T12:00:00.000100Z',
  })
  const laterMicrosOrder = snapshotOrder({
    id: 'micro-later',
    orderNo: 'RO-000500',
    state: 'ready',
    submittedAt: 100,
    readySince: new Date(sameMillisecond),
    readyCycle: 1,
    preparationRevision: 2,
    readySinceMicros: '2026-12-22T12:00:00.000900Z',
  })
  const board = buildGuestBoardSnapshot(boardScope, [laterMicrosOrder, earlierMicrosOrder])
  expect(board.ready).toEqual(['RO-000501', 'RO-000500'])
  expect(board.announcements).toEqual([])
})

it('clamps readyCycle above uint32 max so an overflow cycle announces once and then stays silent', () => {
  const baselineOrder = snapshotOrder({
    id: 'overflow',
    orderNo: 'RO-000600',
    state: 'ready',
    submittedAt: 100,
    readySince: new Date(100),
    readyCycle: 1,
    preparationRevision: 2,
  })
  const baseline = buildGuestBoardSnapshot(boardScope, [baselineOrder])
  expect(baseline.announcements).toEqual([])

  const overflowOrder = snapshotOrder({
    id: 'overflow',
    orderNo: 'RO-000600',
    state: 'ready',
    submittedAt: 100,
    readySince: new Date(200),
    readyCycle: 0x100000000,
    preparationRevision: 2,
  })
  const announced = buildGuestBoardSnapshot(boardScope, [overflowOrder], baseline.cursor)
  expect(announced.announcements).toEqual(['RO-000600'])

  const repeated = buildGuestBoardSnapshot(boardScope, [overflowOrder], announced.cursor)
  expect(repeated.announcements).toEqual([])
})
