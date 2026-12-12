import { act, renderHook } from '@testing-library/react'

let mockIsConnected = false

jest.mock('@/hooks/useWebSocket', () => ({
  useWebSocket: () => ({ isConnected: mockIsConnected }),
  wsClient: null,
}))

import { useRealtimeData, useRealtimeDataMultiple } from '@/hooks/useRealtimeData'

describe('useRealtimeDataMultiple polling fallback', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['performance'] })
    jest.spyOn(Math, 'random').mockReturnValue(0)
    mockIsConnected = false
  })

  afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  it('calls fetch functions after initial delay and again every 15000 ms when WebSocket is disconnected', () => {
    const fn = jest.fn()

    renderHook(() =>
      useRealtimeDataMultiple([fn], {
        entityType: 'work-order',
        refreshOnMount: false,
      }),
    )

    expect(fn).not.toHaveBeenCalled()

    act(() => {
      jest.advanceTimersByTime(0)
    })
    expect(fn).toHaveBeenCalledTimes(1)

    act(() => {
      jest.advanceTimersByTime(14999)
    })
    expect(fn).toHaveBeenCalledTimes(1)

    act(() => {
      jest.advanceTimersByTime(1)
    })
    expect(fn).toHaveBeenCalledTimes(2)

    act(() => {
      jest.advanceTimersByTime(15000)
    })
    expect(fn).toHaveBeenCalledTimes(3)
  })
})

describe('the polling fallback of a surface that read its data', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['performance'] })
    jest.spyOn(Math, 'random').mockReturnValue(0)
    mockIsConnected = false
  })

  afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  it('waits one polling interval after a successful mount', () => {
    const fn = jest.fn()

    renderHook(() => useRealtimeData(fn, { entityType: 'work-order' }))

    // The mount read of the surface.
    expect(fn).toHaveBeenCalledTimes(1)

    act(() => {
      jest.advanceTimersByTime(14999)
    })
    expect(fn).toHaveBeenCalledTimes(1)

    act(() => {
      jest.advanceTimersByTime(1)
    })
    expect(fn).toHaveBeenCalledTimes(2)
  })

  it('stops polling when the realtime connection comes back', () => {
    const fn = jest.fn()

    const { rerender } = renderHook(() => useRealtimeData(fn, { entityType: 'work-order' }))

    act(() => {
      jest.advanceTimersByTime(15000)
    })
    expect(fn).toHaveBeenCalledTimes(2)

    mockIsConnected = true
    rerender()

    act(() => {
      jest.advanceTimersByTime(30000)
    })
    expect(fn).toHaveBeenCalledTimes(2)
  })
})
