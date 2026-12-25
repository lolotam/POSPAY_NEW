/**
 * Station 021 Slice 5 Batch 5B (T087) — deterministic customer-display
 * rotation contract (SC-008, AC-064, AC-113, AC-116).
 *
 * Exercises the pure rotation helpers directly: board capacity, page duration
 * bounds, deterministic ordering, modulo page slices, 60-order sweeps across
 * uneven columns, dynamic capacity changes, mid-sweep churn, and announced
 * overflow prioritization.
 */
import {
  MAX_PAGE_DURATION_MS,
  MIN_PAGE_DURATION_MS,
  ROTATION_CYCLE_MS,
  advanceRotationColumn,
  computeBoardCapacity,
  computePageDurationMs,
  createRotationColumnState,
  reconcileRotationColumn,
  sliceRotationPage,
  sortDeterministicEntries,
  type RotationColumnState,
} from '@/lib/restaurant/customer-display/rotation'

function makeOrders(count: number): string[] {
  return Array.from({ length: count }, (_value, index) =>
    `RO-${String(index + 1).padStart(6, '0')}`,
  )
}

function recordVisible(
  seen: Set<string>,
  state: RotationColumnState,
  items: readonly string[],
  capacity: number,
): string[] {
  const visible = sliceRotationPage(items, capacity, state.pageIndex).visible
  for (const orderNo of visible) seen.add(orderNo)
  return [...visible]
}

describe('computeBoardCapacity', () => {
  it('scales columns across 390, 820, 1024, 1440 and 1920x1080 viewports', () => {
    // width >= 768 => sideBySide=true, chromeHeight=216
    // width < 768  => sideBySide=false, chromeHeight=300
    // tilesPerRow = width >= 1280 ? 2 : 1
    // rowPitch = width >= 1920 ? 116 : width >= 1280 ? 96 : width >= 1024 ? 86 : 74
    // maxRows = width >= 1920 ? 6 : width >= 1440 ? 5 : 6
    expect(computeBoardCapacity({ width: 390, height: 844 })).toEqual({
      preparing: 3,
      ready: 3,
    })
    expect(computeBoardCapacity({ width: 820, height: 1180 })).toEqual({
      preparing: 6,
      ready: 6,
    })
    expect(computeBoardCapacity({ width: 1024, height: 768 })).toEqual({
      preparing: 6,
      ready: 6,
    })
    expect(computeBoardCapacity({ width: 1440, height: 900 })).toEqual({
      preparing: 10,
      ready: 10,
    })
    expect(computeBoardCapacity({ width: 1920, height: 1080 })).toEqual({
      preparing: 12,
      ready: 12,
    })
    // 1920x1080: 6 rows of 116px fit in 1080 - 216 = 864px.
    expect(6 * 116).toBeLessThanOrEqual(1080 - 216)
    // 1440x900: 5 rows of 96px fit in 900 - 216 = 684px.
    expect(5 * 96).toBeLessThanOrEqual(900 - 216)
  })

  it('floors low heights at one entry per column and ignores invalid heights', () => {
    // invalid/<=0 height falls back to 768; invalid/<=0 width falls back to 1024
    expect(computeBoardCapacity({ width: 1920, height: 599 })).toEqual({
      preparing: 6,
      ready: 6,
    })
    expect(computeBoardCapacity({ width: 1920, height: 600 })).toEqual({
      preparing: 6,
      ready: 6,
    })
    expect(computeBoardCapacity({ width: 1920, height: 300 })).toEqual({
      preparing: 2,
      ready: 2,
    })
    expect(computeBoardCapacity({ width: 1024, height: 150 })).toEqual({
      preparing: 1,
      ready: 1,
    })
    expect(computeBoardCapacity({ width: 1920, height: 1 })).toEqual({
      preparing: 2,
      ready: 2,
    })
    expect(computeBoardCapacity({ width: 390, height: 50 })).toEqual({
      preparing: 1,
      ready: 1,
    })
    expect(computeBoardCapacity({ width: 390, height: 0 })).toEqual({
      preparing: 3,
      ready: 3,
    })
    expect(computeBoardCapacity({ width: 390, height: -10 })).toEqual({
      preparing: 3,
      ready: 3,
    })
    expect(computeBoardCapacity({ width: 390, height: Number.NaN })).toEqual({
      preparing: 3,
      ready: 3,
    })
  })
})

describe('computePageDurationMs', () => {
  it('returns zero for one or fewer pages and non-finite counts', () => {
    expect(computePageDurationMs(0)).toBe(0)
    expect(computePageDurationMs(1)).toBe(0)
    expect(computePageDurationMs(-3)).toBe(0)
    expect(computePageDurationMs(Number.NaN)).toBe(0)
    expect(computePageDurationMs(Number.POSITIVE_INFINITY)).toBe(0)
  })

  it('bounds page durations and keeps a full cycle within ROTATION_CYCLE_MS', () => {
    expect(computePageDurationMs(2)).toBe(MAX_PAGE_DURATION_MS)
    expect(computePageDurationMs(3)).toBe(10000)
    expect(computePageDurationMs(5)).toBe(6000)
    expect(computePageDurationMs(6)).toBe(5000)
    expect(computePageDurationMs(60)).toBe(500)
    expect(computePageDurationMs(120)).toBe(MIN_PAGE_DURATION_MS)
    expect(computePageDurationMs(1000)).toBe(MIN_PAGE_DURATION_MS)

    for (const pageCount of [2, 3, 4, 5, 6, 12, 30, 60, 120]) {
      const duration = computePageDurationMs(pageCount)
      expect(duration).toBeGreaterThanOrEqual(MIN_PAGE_DURATION_MS)
      expect(duration).toBeLessThanOrEqual(MAX_PAGE_DURATION_MS)
      expect(duration * pageCount).toBeLessThanOrEqual(ROTATION_CYCLE_MS)
    }
  })
})

describe('60-order rotation window', () => {
  it.each([
    ['even (30, 30)', 30, 30],
    ['all preparing (60, 0)', 60, 0],
    ['all ready (0, 60)', 0, 60],
    ['preparing-heavy (50, 10)', 50, 10],
    ['ready-heavy (10, 50)', 10, 50],
  ] as const)(
    'shows every eligible order at least once within 30s for %s (SC-008, AC-064)',
    (_label, preparingCount, _readyCount) => {
      const allOrders = makeOrders(60)
      const preparing = allOrders.slice(0, preparingCount)
      const ready = allOrders.slice(preparingCount)
      const capacity = 12

      for (const column of [preparing, ready]) {
        const pageCount = sliceRotationPage(column, capacity, 0).pageCount
        const duration = computePageDurationMs(pageCount)
        const seen = new Set<string>()
        let state = createRotationColumnState()
        recordVisible(seen, state, column, capacity)

        let elapsed = 0
        while (duration > 0 && elapsed + duration <= ROTATION_CYCLE_MS) {
          elapsed += duration
          state = advanceRotationColumn(state, column, capacity)
          recordVisible(seen, state, column, capacity)
        }

        if (column.length > 0) {
          expect(pageCount).toBe(Math.ceil(column.length / capacity))
          expect(duration * pageCount).toBeLessThanOrEqual(ROTATION_CYCLE_MS)
        }
        if (pageCount > 1) {
          expect(duration).toBeGreaterThan(0)
          expect(elapsed).toBeGreaterThan(0)
        } else {
          expect(duration).toBe(0)
          expect(elapsed).toBe(0)
        }
        expect(seen.size).toBe(column.length)
        for (const orderNo of column) {
          expect(seen.has(orderNo)).toBe(true)
        }
      }
    },
  )
})

describe('sortDeterministicEntries', () => {
  it('sorts by timestamp, orderNo then tieKey without mutating the input (AC-116)', () => {
    const input = [
      { orderNo: 'RO-000010', timestampMs: 1000, tieKey: 'b' },
      { orderNo: 'RO-000002', timestampMs: 500, tieKey: 'z' },
      { orderNo: 'RO-000002', timestampMs: 1000, tieKey: 'b' },
      { orderNo: 'RO-000010', timestampMs: 1000, tieKey: 'a' },
      { orderNo: 'RO-000010', timestampMs: 1000 },
    ]
    const snapshot = input.map((entry) => ({ ...entry }))

    const sorted = sortDeterministicEntries(input)

    expect(sorted).not.toBe(input)
    expect(input).toEqual(snapshot)
    expect(sorted).toEqual([
      { orderNo: 'RO-000002', timestampMs: 500, tieKey: 'z' },
      { orderNo: 'RO-000002', timestampMs: 1000, tieKey: 'b' },
      { orderNo: 'RO-000010', timestampMs: 1000 },
      { orderNo: 'RO-000010', timestampMs: 1000, tieKey: 'a' },
      { orderNo: 'RO-000010', timestampMs: 1000, tieKey: 'b' },
    ])
  })

  it('keeps input order for entries with identical timestamp, orderNo and tieKey', () => {
    const first = {
      orderNo: 'RO-000001',
      timestampMs: 500,
      tieKey: 'x',
      marker: 'first',
    }
    const earliest = {
      orderNo: 'RO-000002',
      timestampMs: 100,
      tieKey: 'x',
      marker: 'earliest',
    }
    const second = {
      orderNo: 'RO-000001',
      timestampMs: 500,
      tieKey: 'x',
      marker: 'second',
    }
    const third = {
      orderNo: 'RO-000001',
      timestampMs: 500,
      tieKey: 'x',
      marker: 'third',
    }

    const sorted = sortDeterministicEntries([first, earliest, second, third])

    expect(sorted.map((entry) => entry.marker)).toEqual([
      'earliest',
      'first',
      'second',
      'third',
    ])
  })
})

describe('sliceRotationPage', () => {
  it('wraps page indexes modulo pageCount and reports overflow', () => {
    const items = ['A', 'B', 'C', 'D', 'E', 'F', 'G']

    expect(sliceRotationPage(items, 3, 0)).toEqual({
      visible: ['A', 'B', 'C'],
      pageIndex: 0,
      pageCount: 3,
      hasOverflow: true,
    })
    expect(sliceRotationPage(items, 3, 1)).toEqual({
      visible: ['D', 'E', 'F'],
      pageIndex: 1,
      pageCount: 3,
      hasOverflow: true,
    })
    expect(sliceRotationPage(items, 3, 2)).toEqual({
      visible: ['G'],
      pageIndex: 2,
      pageCount: 3,
      hasOverflow: true,
    })
    expect(sliceRotationPage(items, 3, 3)).toEqual({
      visible: ['A', 'B', 'C'],
      pageIndex: 0,
      pageCount: 3,
      hasOverflow: true,
    })
    expect(sliceRotationPage(items, 3, -1)).toEqual({
      visible: ['G'],
      pageIndex: 2,
      pageCount: 3,
      hasOverflow: true,
    })
    expect(sliceRotationPage(items, 3, 7)).toEqual({
      visible: ['D', 'E', 'F'],
      pageIndex: 1,
      pageCount: 3,
      hasOverflow: true,
    })
    expect(sliceRotationPage(items, 3, Number.NaN)).toEqual({
      visible: ['A', 'B', 'C'],
      pageIndex: 0,
      pageCount: 3,
      hasOverflow: true,
    })
  })

  it('handles empty lists, single pages and invalid capacities safely', () => {
    expect(sliceRotationPage([], 4, 2)).toEqual({
      visible: [],
      pageIndex: 0,
      pageCount: 0,
      hasOverflow: false,
    })
    expect(sliceRotationPage(['A', 'B'], 4, 5)).toEqual({
      visible: ['A', 'B'],
      pageIndex: 0,
      pageCount: 1,
      hasOverflow: false,
    })
    expect(sliceRotationPage(['A', 'B'], 2, 0)).toEqual({
      visible: ['A', 'B'],
      pageIndex: 0,
      pageCount: 1,
      hasOverflow: false,
    })
    expect(sliceRotationPage(['A', 'B', 'C', 'D', 'E', 'F', 'G'], 0, 2)).toEqual({
      visible: ['C'],
      pageIndex: 2,
      pageCount: 7,
      hasOverflow: true,
    })
    expect(sliceRotationPage(['A', 'B', 'C'], -1, 1)).toEqual({
      visible: ['B'],
      pageIndex: 1,
      pageCount: 3,
      hasOverflow: true,
    })
  })
})

describe('dynamic capacity and mid-sweep churn', () => {
  it('keeps valid bounds and visits every entry when capacity shrinks from 12 to 6 and expands back', () => {
    const items = makeOrders(24)
    const initialCapacity = 12
    const shrunkCapacity = 6
    let state = createRotationColumnState()

    state = advanceRotationColumn(state, items, initialCapacity)
    expect(state.pageIndex).toBe(1)
    state = advanceRotationColumn(state, items, initialCapacity)
    expect(state.pageIndex).toBe(0)
    state = advanceRotationColumn(state, items, initialCapacity)
    expect(state.pageIndex).toBe(1)

    state = reconcileRotationColumn(state, items, shrunkCapacity)
    expect(state.pageIndex).toBeGreaterThanOrEqual(0)
    expect(state.pageIndex).toBeLessThan(4)
    expect(state.visitedPages.every((page) => page >= 0 && page < 4)).toBe(true)

    const seenSmall = new Set<string>()
    recordVisible(seenSmall, state, items, shrunkCapacity)
    for (let step = 0; step < 8; step += 1) {
      state = advanceRotationColumn(state, items, shrunkCapacity)
      expect(state.pageIndex).toBeGreaterThanOrEqual(0)
      expect(state.pageIndex).toBeLessThan(4)
      expect(state.visitedPages.every((page) => page >= 0 && page < 4)).toBe(true)
      recordVisible(seenSmall, state, items, shrunkCapacity)
    }
    expect(seenSmall.size).toBe(items.length)
    for (const orderNo of items) expect(seenSmall.has(orderNo)).toBe(true)

    // A stale page index from the narrow layout clamps when capacity expands.
    state = reconcileRotationColumn({ ...state, pageIndex: 3 }, items, initialCapacity)
    expect(state.pageIndex).toBe(1)
    expect(state.visitedPages.every((page) => page >= 0 && page < 2)).toBe(true)

    const seenLarge = new Set<string>()
    recordVisible(seenLarge, state, items, initialCapacity)
    for (let step = 0; step < 4; step += 1) {
      state = advanceRotationColumn(state, items, initialCapacity)
      expect(state.pageIndex).toBeGreaterThanOrEqual(0)
      expect(state.pageIndex).toBeLessThan(2)
      expect(state.visitedPages.every((page) => page >= 0 && page < 2)).toBe(true)
      recordVisible(seenLarge, state, items, initialCapacity)
    }
    expect(seenLarge.size).toBe(items.length)
    for (const orderNo of items) expect(seenLarge.has(orderNo)).toBe(true)
  })

  it('does not starve older entries when orders are added and removed mid-sweep', () => {
    const base = makeOrders(18)
    const capacity = 6
    let state = createRotationColumnState()
    state = advanceRotationColumn(state, base, capacity)
    expect(state.pageIndex).toBe(1)

    const added = ['RO-000019', 'RO-000020', 'RO-000021']
    const currentItems = [...added, ...base.slice(2)]
    expect(currentItems).toHaveLength(19)

    state = reconcileRotationColumn(state, currentItems, capacity)
    expect(state.pageIndex).toBeGreaterThanOrEqual(0)
    expect(state.pageIndex).toBeLessThan(4)

    const seen = new Set<string>()
    recordVisible(seen, state, currentItems, capacity)
    for (let step = 0; step < 8; step += 1) {
      state = advanceRotationColumn(state, currentItems, capacity)
      expect(state.pageIndex).toBeGreaterThanOrEqual(0)
      expect(state.pageIndex).toBeLessThan(4)
      recordVisible(seen, state, currentItems, capacity)
    }

    expect(seen.size).toBe(currentItems.length)
    for (const orderNo of base.slice(2)) {
      expect(seen.has(orderNo)).toBe(true)
    }
    for (const orderNo of added) {
      expect(seen.has(orderNo)).toBe(true)
    }
  })

  it('clamps the page index when removals shrink the page count', () => {
    const items = makeOrders(18)
    const capacity = 6
    let state = createRotationColumnState()
    state = advanceRotationColumn(state, items, capacity)
    state = advanceRotationColumn(state, items, capacity)
    expect(state.pageIndex).toBe(2)

    const remaining = items.slice(0, 7)
    state = reconcileRotationColumn(state, remaining, capacity)
    expect(state.pageIndex).toBe(1)
    expect(state.visitedPages).toEqual([0, 1])

    const seen = new Set<string>()
    recordVisible(seen, state, remaining, capacity)
    for (let step = 0; step < 4; step += 1) {
      state = advanceRotationColumn(state, remaining, capacity)
      expect(state.pageIndex).toBeGreaterThanOrEqual(0)
      expect(state.pageIndex).toBeLessThan(2)
      recordVisible(seen, state, remaining, capacity)
    }
    expect(seen.size).toBe(remaining.length)
    for (const orderNo of remaining) expect(seen.has(orderNo)).toBe(true)
  })
})

describe('announced Ready overflow prioritization (AC-113)', () => {
  it('prioritizes a newly announced overflow entry on the next advance and prunes it once visible', () => {
    const items = makeOrders(25)
    const capacity = 12
    const announced = 'RO-000025'
    const initial = createRotationColumnState()

    const visibleBefore = sliceRotationPage(items, capacity, initial.pageIndex).visible
    expect(visibleBefore).not.toContain(announced)

    const reconciled = reconcileRotationColumn(initial, items, capacity, [announced])
    expect(reconciled.pageIndex).toBe(0)
    expect(reconciled.pendingPriority).toEqual([announced])

    const next = advanceRotationColumn(reconciled, items, capacity)
    expect(next.pageIndex).toBe(2)
    expect(sliceRotationPage(items, capacity, next.pageIndex).visible).toEqual([announced])
    expect(next.pendingPriority).toEqual([])

    const stalePending = reconcileRotationColumn(
      { ...next, pendingPriority: [announced] },
      items,
      capacity,
    )
    expect(stalePending.pendingPriority).toEqual([])
    expect(stalePending.pageIndex).toBe(2)

    const afterVisible = reconcileRotationColumn(next, items, capacity)
    expect(afterVisible.pendingPriority).toEqual([])
    expect(afterVisible.pageIndex).toBe(2)
  })

  it('prunes pending priority entries once removed from items', () => {
    const items = makeOrders(25)
    const capacity = 12
    const announced = 'RO-000025'
    const pending = reconcileRotationColumn(createRotationColumnState(), items, capacity, [
      announced,
    ])
    expect(pending.pendingPriority).toEqual([announced])

    const remaining = items.slice(0, 24)
    const reconciled = reconcileRotationColumn(pending, remaining, capacity)
    expect(reconciled.pendingPriority).toEqual([])
    expect(reconciled.pageIndex).toBe(0)
    expect(reconciled.visitedPages).toEqual([0])

    const afterAdvance = advanceRotationColumn(reconciled, remaining, capacity)
    expect(afterAdvance.pageIndex).toBe(1)
    expect(afterAdvance.pendingPriority).toEqual([])
    const visible = sliceRotationPage(remaining, capacity, afterAdvance.pageIndex).visible
    expect(visible).toContain('RO-000013')
    expect(visible).not.toContain(announced)
  })
})
