import {
  __resetRealtimeRefreshForTests,
  cancelRealtimeRefresh,
  flushPostponedRealtimeRefreshes,
  getRealtimeRefreshStateCount,
  postponeAllRealtimeRefreshes,
  scheduleRealtimeRefresh,
} from '@/lib/client/realtime-refresh'

describe('the coalescer of the realtime refetches', () => {
  beforeEach(() => {
    __resetRealtimeRefreshForTests()
    jest.useFakeTimers()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it('asks every listener of the key once when the window closes', () => {
    const first = jest.fn()
    const second = jest.fn()

    scheduleRealtimeRefresh('alerts', first)
    scheduleRealtimeRefresh('alerts', second)
    jest.advanceTimersByTime(300)

    expect(first).toHaveBeenCalledTimes(1)
    expect(second).toHaveBeenCalledTimes(1)
  })

  it('forgets the state of a key nobody listens to any more', () => {
    const listener = jest.fn()

    scheduleRealtimeRefresh('alerts', listener)
    expect(getRealtimeRefreshStateCount()).toBe(1)

    jest.advanceTimersByTime(300)
    expect(listener).toHaveBeenCalledTimes(1)
    // The state of the key is dropped when its window closed, so the map
    // does not grow with every conversation of the session.
    expect(getRealtimeRefreshStateCount()).toBe(0)
  })

  it('forgets the state of a key whose listener is gone', () => {
    const listener = jest.fn()

    scheduleRealtimeRefresh('alerts', listener)
    cancelRealtimeRefresh('alerts', listener)

    expect(getRealtimeRefreshStateCount()).toBe(0)
    jest.advanceTimersByTime(300)
    expect(listener).not.toHaveBeenCalled()
  })

  it('keeps the listeners of a postponed window and asks them once more', () => {
    const listener = jest.fn()

    scheduleRealtimeRefresh('alerts', listener)
    // The context of the shell changed: the window waits for the new scope.
    postponeAllRealtimeRefreshes()
    jest.advanceTimersByTime(300)
    expect(listener).not.toHaveBeenCalled()

    // The new scope is known: the surface is asked once more.
    flushPostponedRealtimeRefreshes()
    expect(listener).toHaveBeenCalledTimes(1)
    expect(listener).toHaveBeenCalledWith({ fresh: true, since: expect.any(Number) })

    // The window is not asked twice.
    flushPostponedRealtimeRefreshes()
    expect(listener).toHaveBeenCalledTimes(1)
  })
})
