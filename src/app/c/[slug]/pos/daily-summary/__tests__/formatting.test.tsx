/**
 * Station 2.7d (T038): the shift instants of the POS daily summary.
 *
 * The summary of a day shows the opening and the closing instant of every
 * shift. The instants belong to the authorized branch of the selection: the
 * zone of the branch comes with the summary response, and the page reads the
 * instants through the shared formatting layer, so the text of the screen never
 * depends on the zone of the machine that renders it.
 *
 * The zone of the host is never part of an expectation here: the shared
 * formatter writes the calendar day and the time of the day of the instant,
 * and the text of the host default carries no day at all.
 */

import * as React from 'react'
import { act, cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import DailySummaryPage from '../page'

/**
 * The store of the selected branch. The page observes it through
 * `useSelectedBranch`, so the suite can switch the branch the way the header
 * of the application does.
 */
const mockBranchStore = {
  branchId: null as string | null,
  listeners: new Set<() => void>(),
}

function mockSetBranch(branchId: string | null): void {
  mockBranchStore.branchId = branchId
  mockBranchStore.listeners.forEach((listener) => listener())
}

jest.mock('@/hooks/useSelectedBranch', () => {
  const react = jest.requireActual<typeof import('react')>('react')
  return {
    useSelectedBranch: () => {
      const branchId = react.useSyncExternalStore(
        (onChange: () => void) => {
          mockBranchStore.listeners.add(onChange)
          return () => {
            mockBranchStore.listeners.delete(onChange)
          }
        },
        () => mockBranchStore.branchId,
        () => null,
      )
      return { branchId, value: branchId ?? 'all', setBranchId: mockSetBranch }
    },
  }
})

jest.mock('@/hooks/useRealtimeData', () => ({
  // The real hook reads the data of the surface once at its mount; the suite
  // needs that first read and nothing else.
  useRealtimeData: (callback: () => void) => {
    const react = jest.requireActual<typeof import('react')>('react')
    const called = react.useRef(false)
    react.useEffect(() => {
      if (called.current) return
      called.current = true
      callback()
    }, [callback])
    return { isRealtime: false, refresh: jest.fn() }
  },
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: null, status: 'unauthenticated' }),
}))

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

const BASE_COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'retail',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '24h',
  // The zone of the tenant: the summary falls back to it.
  timezone: 'UTC',
}

/** The shift of the summary: both instants are UTC instants. */
const SHIFT = {
  id: 'shift-1',
  entryNumber: 'CL-0001',
  posProfile: { id: 'profile-1', name: 'Register A' },
  user: { id: 'user-1', name: 'Cashier' },
  openingTime: '2026-01-01T21:05:00.000Z',
  closingTime: '2026-01-01T23:30:00.000Z',
  totalSales: '105.000',
  totalReturns: '0.000',
  netSales: '105.000',
  totalTransactions: 1,
  status: 'submitted',
  reconciliation: [],
}

const SUMMARY = {
  date: '2026-01-02',
  totalShifts: 1,
  summary: {
    totalSales: '105.000',
    totalReturns: '0.000',
    netSales: '105.000',
    totalTransactions: 1,
    totalVariance: '0.000',
  },
  paymentMethodBreakdown: [],
  shifts: [SHIFT],
}

/** A response of the summary route, with the optional branch zone. */
function makeResponse(body: unknown, branchTimeZone: string | null) {
  return {
    ok: true,
    status: 200,
    headers: {
      get: (name: string) =>
        name.toLowerCase() === 'x-pospay-branch-timezone' ? branchTimeZone : null,
    },
    json: async () => body,
  }
}

/** A response the test resolves by hand. */
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

const mockFetch = jest.fn()

function renderSummary(
  options: { locale?: 'en' | 'ar'; timeFormat?: string; timezone?: string } = {},
) {
  const { locale = 'en', timeFormat = '24h', timezone = 'UTC' } = options
  return renderWithIntl(
    <CompanyContextProvider value={{ ...BASE_COMPANY, timeFormat, timezone }}>
      <DailySummaryPage />
    </CompanyContextProvider>,
    { locale },
  )
}

beforeEach(() => {
  mockBranchStore.branchId = null
  mockBranchStore.listeners.clear()
  mockFetch.mockReset()
  global.fetch = mockFetch as unknown as typeof fetch
})

afterEach(() => {
  cleanup()
  jest.clearAllMocks()
})

describe('The shift instants of the daily summary (T038)', () => {
  it('reads the opening and the closing instant in the zone of the authorized branch', async () => {
    mockBranchStore.branchId = 'branch-1'
    mockFetch.mockResolvedValue(makeResponse(SUMMARY, 'Asia/Kuwait'))

    renderSummary()

    // 21:05 UTC is 00:05 in Kuwait, and 23:30 UTC is 02:30 there.
    expect(
      await screen.findByText(/02\/01\/2026 00:05 - 02\/01\/2026 02:30/),
    ).toBeInTheDocument()
    // The zone of the host never decides the text of the screen.
    expect(screen.queryByText(/09:05 PM/)).toBeNull()
    expect(screen.queryByText(/12:05 AM/)).toBeNull()
  })

  it('writes the localized day period of the language of the screen under the 12h clock', async () => {
    mockBranchStore.branchId = 'branch-1'
    mockFetch.mockResolvedValue(makeResponse(SUMMARY, 'Asia/Kuwait'))

    renderSummary({ locale: 'ar', timeFormat: '12h' })

    expect(
      await screen.findByText(/02\/01\/2026 12:05 ص - 02\/01\/2026 2:30 ص/),
    ).toBeInTheDocument()
  })

  it('falls back to the zone of the tenant when the selection is every branch', async () => {
    mockBranchStore.branchId = null
    mockFetch.mockResolvedValue(makeResponse(SUMMARY, null))

    renderSummary()

    // No branch candidate: the aggregate rule of PM5 applies, so the zone of
    // the tenant reads the instants.
    expect(
      await screen.findByText(/01\/01\/2026 21:05 - 01\/01\/2026 23:30/),
    ).toBeInTheDocument()
  })

  it('falls back to the zone of the tenant when the branch zone is invalid', async () => {
    mockBranchStore.branchId = 'branch-1'
    mockFetch.mockResolvedValue(makeResponse(SUMMARY, 'Not/AZone'))

    renderSummary()

    expect(
      await screen.findByText(/01\/01\/2026 21:05 - 01\/01\/2026 23:30/),
    ).toBeInTheDocument()
  })

  it('reloads the summary and the zone of the branch together when the branch changes', async () => {
    mockBranchStore.branchId = 'branch-1'
    mockFetch.mockResolvedValueOnce(makeResponse(SUMMARY, 'Asia/Kuwait'))

    renderSummary()

    expect(
      await screen.findByText(/02\/01\/2026 00:05 - 02\/01\/2026 02:30/),
    ).toBeInTheDocument()

    const second = {
      ...SUMMARY,
      shifts: [{ ...SHIFT, id: 'shift-2', entryNumber: 'CL-0002' }],
    }
    mockFetch.mockResolvedValueOnce(makeResponse(second, 'Asia/Tokyo'))

    await act(async () => {
      mockSetBranch('branch-2')
    })

    // The zone of the new branch reads the instants of the new shift.
    expect(
      await screen.findByText(/02\/01\/2026 06:05 - 02\/01\/2026 08:30/),
    ).toBeInTheDocument()
    // The old shift is gone: the summary and the zone travel together.
    expect(screen.queryByText(/00:05/)).toBeNull()
  })

  it('takes the totals and the shifts of the previous branch off the screen while the new one is loading', async () => {
    mockBranchStore.branchId = 'branch-1'
    mockFetch.mockResolvedValue(makeResponse(SUMMARY, 'Asia/Kuwait'))

    renderSummary()

    expect(
      await screen.findByText(/02\/01\/2026 00:05 - 02\/01\/2026 02:30/),
    ).toBeInTheDocument()

    mockFetch.mockImplementation(() => new Promise(() => {}))

    await act(async () => {
      mockSetBranch('branch-2')
    })

    // The numbers of the previous branch belong to another branch: they never
    // stay under the branch of the header, not even while the new read is in
    // the air (review round 1, P1).
    await waitFor(() => {
      expect(screen.queryByText('CL-0001')).toBeNull()
    })
    expect(screen.queryByText(/02\/01\/2026 00:05 - 02\/01\/2026 02:30/)).toBeNull()
    expect(screen.queryByText(/105\.000/)).toBeNull()
  })

  it('never shows the numbers of the previous branch when the new branch refuses the read', async () => {
    mockBranchStore.branchId = 'branch-1'
    mockFetch.mockResolvedValue(makeResponse(SUMMARY, 'Asia/Kuwait'))

    renderSummary()

    expect(
      await screen.findByText(/02\/01\/2026 00:05 - 02\/01\/2026 02:30/),
    ).toBeInTheDocument()

    mockFetch.mockResolvedValue({
      ok: false,
      status: 403,
      headers: { get: () => null },
      json: async () => ({ error: 'Forbidden' }),
    })

    await act(async () => {
      mockSetBranch('branch-2')
    })

    // The read of the new branch failed: the screen says so and shows the
    // numbers of no branch at all.
    expect(await screen.findAllByRole('alert')).not.toHaveLength(0)
    expect(screen.queryByText('CL-0001')).toBeNull()
    expect(screen.queryByText(/105\.000/)).toBeNull()
  })

  it('never shows the numbers of a branch whose new read failed after the branch came back', async () => {
    // Review round 2, P2-9: the key of the day and of the branch is not
    // enough. A, then B, then A again gives the key of the first read back,
    // so the numbers of the first read answered for the third selection
    // when its read failed, and the print waited for them.
    mockBranchStore.branchId = 'branch-1'
    mockFetch.mockResolvedValue(makeResponse(SUMMARY, 'Asia/Kuwait'))

    renderSummary()

    expect(
      await screen.findByText(/02\/01\/2026 00:05 - 02\/01\/2026 02:30/),
    ).toBeInTheDocument()

    const refused = {
      ok: false,
      status: 403,
      headers: { get: () => null },
      json: async () => ({ error: 'Forbidden' }),
    }

    mockFetch.mockResolvedValue(refused)
    await act(async () => {
      mockSetBranch('branch-2')
    })
    expect(await screen.findAllByRole('alert')).not.toHaveLength(0)

    // The branch comes back, and its new read is refused as well.
    mockFetch.mockResolvedValue(refused)
    await act(async () => {
      mockSetBranch('branch-1')
    })

    // The numbers of the first read of the branch never stay under the branch
    // of the header when its new read failed.
    await waitFor(() => {
      expect(screen.queryByText('CL-0001')).toBeNull()
    })
    expect(screen.queryByText(/105\.000/)).toBeNull()
    // The screen says that the read failed.
    expect(screen.getAllByRole('alert')).not.toHaveLength(0)
    // And the print waits for a summary that is on the screen.
    expect(screen.getByRole('button', { name: /print/i })).toBeDisabled()
  })

  it('ignores the answer of a superseded request that returns to the branch of the screen', async () => {
    mockBranchStore.branchId = 'branch-1'
    const first = deferred<ReturnType<typeof makeResponse>>()
    const second = deferred<ReturnType<typeof makeResponse>>()
    const third = deferred<ReturnType<typeof makeResponse>>()
    mockFetch
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise)
      .mockImplementationOnce(() => third.promise)

    renderSummary()

    await act(async () => {
      mockSetBranch('branch-2')
    })
    await act(async () => {
      mockSetBranch('branch-1')
    })

    const newerSummary = {
      ...SUMMARY,
      shifts: [{ ...SHIFT, id: 'shift-3', entryNumber: 'CL-0003' }],
    }

    // The answer of the newest read of the branch arrives.
    await act(async () => {
      third.resolve(makeResponse(newerSummary, 'Asia/Kuwait'))
    })
    expect(await screen.findByText('CL-0003')).toBeInTheDocument()

    // The answer of the first read of the same branch arrives late: the key of
    // the request is the key the screen waits for, and it still restores
    // nothing.
    await act(async () => {
      first.resolve(makeResponse(SUMMARY, 'Asia/Kuwait'))
    })

    await waitFor(() => {
      expect(screen.getByText('CL-0003')).toBeInTheDocument()
    })
    expect(screen.queryByText('CL-0001')).toBeNull()
  })

  it('ignores the answer of a superseded request', async () => {
    mockBranchStore.branchId = 'branch-1'
    const first = deferred<ReturnType<typeof makeResponse>>()
    const second = deferred<ReturnType<typeof makeResponse>>()
    mockFetch
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise)

    renderSummary()

    await act(async () => {
      mockSetBranch('branch-2')
    })

    const secondSummary = {
      ...SUMMARY,
      shifts: [{ ...SHIFT, id: 'shift-2', entryNumber: 'CL-0002' }],
    }

    // The answer of the newer selection arrives first.
    await act(async () => {
      second.resolve(makeResponse(secondSummary, 'Asia/Tokyo'))
    })

    expect(
      await screen.findByText(/02\/01\/2026 06:05 - 02\/01\/2026 08:30/),
    ).toBeInTheDocument()

    // The answer of the older selection arrives late: it restores nothing.
    await act(async () => {
      first.resolve(makeResponse(SUMMARY, 'Asia/Kuwait'))
    })

    expect(
      await screen.findByText(/02\/01\/2026 06:05 - 02\/01\/2026 08:30/),
    ).toBeInTheDocument()
    expect(screen.queryByText(/00:05/)).toBeNull()
  })

  it('keeps the totals of the summary and the source timestamps untouched', async () => {
    mockBranchStore.branchId = 'branch-1'
    mockFetch.mockResolvedValue(makeResponse(SUMMARY, 'Asia/Kuwait'))

    renderSummary()

    await waitFor(() =>
      expect(screen.getAllByText(/105\.000/).length).toBeGreaterThan(0),
    )
    expect(screen.getByText('CL-0001')).toBeInTheDocument()
    // The request keeps the parameters it always sent.
    expect(String(mockFetch.mock.calls[0][0])).toContain('branchId=branch-1')
    expect(String(mockFetch.mock.calls[0][0])).toContain('date=')
  })

  it('keeps focus on the named shift trigger when expanding by keyboard', async () => {
    mockFetch.mockResolvedValue(makeResponse(SUMMARY, 'Asia/Kuwait'))
    const user = userEvent.setup()
    renderSummary()
    const shift = await screen.findByRole('button', { name: /CL-0001/ })
    expect(shift).toHaveAttribute('aria-expanded', 'false')
    shift.focus()
    await user.keyboard('{Enter}')
    expect(shift).toHaveAttribute('aria-expanded', 'true')
    expect(shift).toHaveFocus()
  })
})
