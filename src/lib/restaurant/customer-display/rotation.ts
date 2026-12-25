export const ROTATION_CYCLE_MS = 30000
export const MAX_PAGE_DURATION_MS = 10000
export const MIN_PAGE_DURATION_MS = 250

export type ColumnCapacity = {
  preparing: number
  ready: number
}

export type RotationPageSlice = {
  visible: readonly string[]
  pageIndex: number
  pageCount: number
  hasOverflow: boolean
}

export type RotationColumnState = {
  pageIndex: number
  visitedPages: number[]
  pendingPriority: string[]
}

export type SortableDisplayEntry = {
  orderNo: string
  timestampMs: number
  tieKey?: string
}

function compareCodeUnits(left: string, right: string): number {
  if (left < right) return -1
  if (left > right) return 1
  return 0
}

export function sortDeterministicEntries<T extends SortableDisplayEntry>(
  entries: readonly T[],
): T[] {
  return [...entries].sort((left, right) => {
    if (left.timestampMs !== right.timestampMs) {
      return left.timestampMs < right.timestampMs ? -1 : 1
    }
    const byOrderNo = compareCodeUnits(left.orderNo, right.orderNo)
    if (byOrderNo !== 0) return byOrderNo
    return compareCodeUnits(left.tieKey ?? '', right.tieKey ?? '')
  })
}

export function computeBoardCapacity(viewport: { width: number; height: number }): ColumnCapacity {
  const width = Number.isFinite(viewport.width) && viewport.width > 0 ? viewport.width : 1024
  const height = Number.isFinite(viewport.height) && viewport.height > 0 ? viewport.height : 768
  const sideBySide = width >= 768
  const tilesPerRow = width >= 1280 ? 2 : 1
  const chromeHeight = sideBySide ? 216 : 300
  const rowPitch = width >= 1920 ? 116 : width >= 1280 ? 96 : width >= 1024 ? 86 : 74
  const maxRows = width >= 1920 ? 6 : width >= 1440 ? 5 : 6
  const availableHeight = sideBySide
    ? Math.max(rowPitch, height - chromeHeight)
    : Math.max(rowPitch, Math.floor((height - chromeHeight) / 2))
  const rows = Math.max(1, Math.min(maxRows, Math.floor(availableHeight / rowPitch)))
  const perColumn = rows * tilesPerRow
  return { preparing: perColumn, ready: perColumn }
}

export function computePageDurationMs(pageCount: number, cycleMs = ROTATION_CYCLE_MS): number {
  if (!Number.isFinite(pageCount) || pageCount <= 1) return 0
  return Math.max(
    MIN_PAGE_DURATION_MS,
    Math.min(MAX_PAGE_DURATION_MS, Math.floor(cycleMs / pageCount)),
  )
}

export function sliceRotationPage(
  items: readonly string[],
  capacity: number,
  pageIndex: number,
): RotationPageSlice {
  const safeCapacity = Math.max(1, Math.floor(capacity || 1))
  if (items.length === 0) {
    return { visible: [], pageIndex: 0, pageCount: 0, hasOverflow: false }
  }
  const pageCount = Math.ceil(items.length / safeCapacity)
  const numericIndex = Number.isFinite(pageIndex) ? Math.trunc(pageIndex) : 0
  const safeIndex = ((numericIndex % pageCount) + pageCount) % pageCount
  const start = safeIndex * safeCapacity
  return {
    visible: items.slice(start, start + safeCapacity),
    pageIndex: safeIndex,
    pageCount,
    hasOverflow: pageCount > 1,
  }
}

export function createRotationColumnState(): RotationColumnState {
  return { pageIndex: 0, visitedPages: [0], pendingPriority: [] }
}

export function reconcileRotationColumn(
  state: RotationColumnState,
  items: readonly string[],
  capacity: number,
  newAnnouncements: readonly string[] = [],
): RotationColumnState {
  const { pageCount } = sliceRotationPage(items, capacity, state.pageIndex)
  const nextPageIndex =
    pageCount <= 1
      ? 0
      : Math.min(
          Math.max(0, Number.isFinite(state.pageIndex) ? Math.trunc(state.pageIndex) : 0),
          pageCount - 1,
        )

  const visitedPages: number[] = []
  if (pageCount > 0) {
    const seen = new Set<number>()
    for (const page of state.visitedPages) {
      if (Number.isInteger(page) && page >= 0 && page < pageCount && !seen.has(page)) {
        seen.add(page)
        visitedPages.push(page)
      }
    }
    if (!seen.has(nextPageIndex)) {
      visitedPages.push(nextPageIndex)
    }
  }

  const itemSet = new Set(items)
  const visibleSet = new Set(sliceRotationPage(items, capacity, nextPageIndex).visible)
  const pendingPriority: string[] = []
  const pendingSeen = new Set<string>()

  for (const orderNo of state.pendingPriority) {
    if (itemSet.has(orderNo) && !visibleSet.has(orderNo) && !pendingSeen.has(orderNo)) {
      pendingSeen.add(orderNo)
      pendingPriority.push(orderNo)
    }
  }
  for (const orderNo of newAnnouncements) {
    if (itemSet.has(orderNo) && !visibleSet.has(orderNo) && !pendingSeen.has(orderNo)) {
      pendingSeen.add(orderNo)
      pendingPriority.push(orderNo)
    }
  }

  return { pageIndex: nextPageIndex, visitedPages, pendingPriority }
}

export function advanceRotationColumn(
  state: RotationColumnState,
  items: readonly string[],
  capacity: number,
): RotationColumnState {
  const { pageCount } = sliceRotationPage(items, capacity, 0)
  if (pageCount <= 1) {
    return {
      pageIndex: 0,
      visitedPages: pageCount === 1 ? [0] : [],
      pendingPriority: [],
    }
  }

  const reconciled = reconcileRotationColumn(state, items, capacity)
  const currentPage = reconciled.pageIndex
  const pendingPriority = reconciled.pendingPriority

  if (pendingPriority.length > 0) {
    for (let offset = 1; offset < pageCount; offset += 1) {
      const candidate = (currentPage + offset) % pageCount
      const candidateVisible = sliceRotationPage(items, capacity, candidate).visible
      if (candidateVisible.some((orderNo) => pendingPriority.includes(orderNo))) {
        const allVisited = reconciled.visitedPages.length >= pageCount
        const visitedPages = allVisited
          ? [candidate]
          : reconciled.visitedPages.includes(candidate)
            ? reconciled.visitedPages
            : [...reconciled.visitedPages, candidate]
        const visibleSet = new Set(candidateVisible)
        return {
          pageIndex: candidate,
          visitedPages,
          pendingPriority: pendingPriority.filter((orderNo) => !visibleSet.has(orderNo)),
        }
      }
    }
  }

  const visitedSet = new Set(reconciled.visitedPages)
  let nextPage = (currentPage + 1) % pageCount
  let foundUnvisited = false
  for (let offset = 1; offset <= pageCount; offset += 1) {
    const candidate = (currentPage + offset) % pageCount
    if (!visitedSet.has(candidate)) {
      nextPage = candidate
      foundUnvisited = true
      break
    }
  }

  if (!foundUnvisited) {
    return { pageIndex: nextPage, visitedPages: [nextPage], pendingPriority }
  }
  return {
    pageIndex: nextPage,
    visitedPages: [...reconciled.visitedPages, nextPage],
    pendingPriority,
  }
}
