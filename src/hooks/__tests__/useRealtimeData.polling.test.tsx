import { act, renderHook } from '@testing-library/react'

jest.mock('@/hooks/useWebSocket', () => ({
  useWebSocket: () => ({ isConnected: false }),
  wsClient: null,
}))

import { useRealtimeDataMultiple } from '@/hooks/useRealtimeData'

describe('useRealtimeDataMultiple polling fallback', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['performance'] })
    jest.spyOn(Math, 'random').mockReturnValue(0)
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
