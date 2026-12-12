import {
  __resetRealtimeRefreshForTests,
  cancelRealtimeRefresh,
  dropCompanyScopedRealtimeRefreshes,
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

  it('drops the listeners that need the company scope and asks the others once more', () => {
    const companyScoped = jest.fn()
    const chat = jest.fn()

    scheduleRealtimeRefresh('alerts', companyScoped)
    scheduleRealtimeRefresh('staff-chat:conversations', chat, Date.now(), {
      requiresCompanyScope: false,
    })
    // The context of the shell changed: the windows wait for the new scope.
    postponeAllRealtimeRefreshes()
    jest.advanceTimersByTime(300)
    expect(companyScoped).not.toHaveBeenCalled()
    expect(chat).not.toHaveBeenCalled()

    // The scope is narrowed: the listener of a company-only endpoint may not
    // read any more, so it is dropped. The listener of an endpoint that stays
    // readable is asked once more.
    dropCompanyScopedRealtimeRefreshes()
    expect(companyScoped).not.toHaveBeenCalled()
    expect(chat).toHaveBeenCalledTimes(1)
    expect(chat).toHaveBeenCalledWith({ fresh: true, since: expect.any(Number) })
  })
})
