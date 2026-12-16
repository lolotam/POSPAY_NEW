import { act, fireEvent, screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { AdminSessionTimer } from '@/components/admin/AdminSessionTimer'

const mockPush = jest.fn()

jest.mock('next/navigation', () => ({
  useRouter: () => ({
    push: mockPush,
  }),
}))

const MINUTE_MS = 60 * 1000

describe('AdminSessionTimer', () => {
  const originalGetEntriesByType = performance.getEntriesByType

  beforeAll(() => {
    Element.prototype.getAnimations = () => []
    global.CSS = {
      ...(global.CSS || {}),
      supports: () => false,
    } as typeof CSS
    if (typeof global.ResizeObserver === 'undefined') {
      global.ResizeObserver = class ResizeObserver {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    }
    if (typeof performance.getEntriesByType !== 'function') {
      Object.defineProperty(performance, 'getEntriesByType', {
        configurable: true,
        writable: true,
        value: () => [],
      })
    }
  })

  afterAll(() => {
    if (originalGetEntriesByType) {
      Object.defineProperty(performance, 'getEntriesByType', {
        configurable: true,
        writable: true,
        value: originalGetEntriesByType,
      })
    } else {
      delete (performance as unknown as Record<string, unknown>).getEntriesByType
    }
  })

  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['performance'] })
    jest.setSystemTime(new Date('2026-12-04T00:00:00.000Z'))
    mockPush.mockReset()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it('shows the initial 15:00 countdown on mount without opening the warning dialog', () => {
    renderWithIntl(<AdminSessionTimer />)

    expect(screen.getByRole('timer')).toHaveTextContent('15:00')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByText('Session Expiring')).toBeNull()
  })

  it('opens the Session Expiring dialog with Stay Logged In after 13 minutes and a few seconds of inactivity', () => {
    renderWithIntl(<AdminSessionTimer />)

    act(() => {
      jest.advanceTimersByTime(13 * MINUTE_MS + 5000)
    })

    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByText('Session Expiring')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Stay Logged In' })).toBeInTheDocument()
    expect(mockPush).not.toHaveBeenCalled()
  })

  it('hides the dialog and resets remaining time near 15:00 when Stay Logged In is pressed', () => {
    renderWithIntl(<AdminSessionTimer />)

    act(() => {
      jest.advanceTimersByTime(13 * MINUTE_MS + 5000)
    })

    expect(screen.getByRole('dialog')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Stay Logged In' }))

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByText('Session Expiring')).toBeNull()

    act(() => {
      jest.advanceTimersByTime(1000)
    })

    expect(screen.getByRole('timer')).toHaveTextContent(/^1[45]:/)
  })

  it('navigates to /sys-control/login?session=expired after 15 minutes of inactivity', () => {
    renderWithIntl(<AdminSessionTimer />)

    act(() => {
      jest.advanceTimersByTime(15 * MINUTE_MS)
    })

    expect(mockPush).toHaveBeenCalledWith('/sys-control/login?session=expired')
  })

  it('resets the countdown on window user activity before the warning threshold', () => {
    renderWithIntl(<AdminSessionTimer />)

    act(() => {
      jest.advanceTimersByTime(10 * MINUTE_MS)
    })

    act(() => {
      window.dispatchEvent(new MouseEvent('mousedown'))
    })

    act(() => {
      jest.advanceTimersByTime(5 * MINUTE_MS)
    })

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(mockPush).not.toHaveBeenCalled()

    act(() => {
      jest.advanceTimersByTime(8 * MINUTE_MS + 5000)
    })

    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByText('Session Expiring')).toBeInTheDocument()
  })
})
