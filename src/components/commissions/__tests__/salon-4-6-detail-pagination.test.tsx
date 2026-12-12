/**
 * Station 4.6, P2-7: the evidence of a statement is paginated
 * (contracts/api.md section 6).
 *
 * The answer of the statement carries the page of the evidence it shows, the
 * size of that page and the number of the events the statement holds. The
 * suite pins what the screen does with that pagination: the reviewer of a
 * statement of 26 events reaches the last event before approving it, because
 * the screen reads the pagination of the answer and offers the next page.
 *
 * The component does not change: the suite binds the behaviour of the screen
 * to the shapes of the contract, and it fails today because the screen asks
 * for one page and offers no way to ask for another.
 */

import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'

const STATEMENT_ID = '3f73cf5f-e7d0-4413-b503-f209753cb14e'
const EVENT_COUNT = 26
const REVIEW_DIGEST = '3132333435363738393031323334353637383930313233343536373839303132'

jest.mock('next/navigation', () => ({
  usePathname: () => '/c/test-shop/settings/salon-statements/3f73cf5f-e7d0-4413-b503-f209753cb14e',
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ slug: 'test-shop', id: '3f73cf5f-e7d0-4413-b503-f209753cb14e' }),
}))

jest.mock('@/components/ui/toast', () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn(), info: jest.fn() },
}))

// The screen reads its statement through the realtime hook, so the hook reads
// it once at the mount, like the real one does.
jest.mock('@/hooks', () => {
  const { useEffect } = jest.requireActual<typeof import('react')>('react')
  return {
    useRealtimeData: (fetchFn: () => void | Promise<void>) => {
      useEffect(() => {
        void fetchFn()
      }, [fetchFn])
      return { refresh: fetchFn, isRealtime: false, isConnected: false }
    },
  }
})

import { SalonStatementDetailScreen } from '@/components/commissions/SalonStatementDetailScreen'

interface RecordedCall {
  url: string
  method: string
}

/** One event of the evidence of a statement. */
function evidenceEvent(index: number) {
  const day = String(index).padStart(2, '0')
  return {
    id: 'event-' + index,
    kind: 'earn',
    postedAt: '2026-11-' + day + 'T08:00:00.000Z',
    businessDate: '2026-11-' + day,
    postingZone: 'Asia/Kuwait',
    earningBranchId: 'branch-1',
    eventBranchId: 'branch-1',
    sourceSaleId: 'sale-' + index,
    sourceLineId: 'line-' + index,
    itemId: 'item-1',
    shareBps: 1000,
    commissionAmount: index + '.000',
    parentId: null,
    originalEarningDate: null,
  }
}

/** The answer of the API: it carries the page of the evidence it shows. */
function statementBody(page: number, pageSize: number) {
  const events = Array.from({ length: EVENT_COUNT }, (_, index) => evidenceEvent(index + 1))
  const first = (page - 1) * pageSize
  return {
    id: STATEMENT_ID,
    number: 'PAY-000123',
    employee: { id: 'employee-1', name: 'Stylist One' },
    month: '2026-11',
    edition: 1,
    currency: 'KWD',
    status: 'DRAFT',
    disposition: null,
    eventCount: EVENT_COUNT,
    totals: {
      gross: '351.000',
      deductions: '0.000',
      net: '351.000',
      carryIn: '0.000',
      due: '351.000',
      payable: null,
      settled: null,
      difference: null,
    },
    carrySources: [],
    events: {
      items: events.slice(first, first + pageSize),
      page,
      pageSize,
      total: EVENT_COUNT,
    },
    approvalEligible: true,
    earliestApprovalAt: null,
    approval: null,
    reviewDigest: REVIEW_DIGEST,
  }
}

describe('station 4.6 P2-7: the pages of the evidence of a statement', () => {
  const originalFetch = global.fetch
  let calls: RecordedCall[]

  /** The API of the station: the answer carries the page it was asked for. */
  function mockStatement(): void {
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      calls.push({ url, method: 'GET' })

      const parsed = new URL(url, 'http://localhost')
      const page = Number(parsed.searchParams.get('page') ?? '1')
      const pageSize = Number(parsed.searchParams.get('pageSize') ?? '25')

      return {
        ok: true,
        status: 200,
        json: async () => statementBody(page, pageSize),
      } as Response
    }) as unknown as typeof fetch
  }

  /** The page of the evidence a request asked for. */
  function pageOf(url: string): number {
    return Number(new URL(url, 'http://localhost').searchParams.get('page') ?? '1')
  }

  /**
   * The control that moves the evidence to the next page. The pager of the
   * application is the reference, and the suite accepts any control a reader
   * would call the next page.
   */
  function nextPageControl(): HTMLElement {
    const navigation = screen.queryAllByRole('navigation')[0]
    if (navigation) {
      const inside = within(navigation)
        .queryAllByRole('button')
        .find((button) => isNextName(button))
      if (inside) return inside
    }
    const everywhere = screen.queryAllByRole('button').find((button) => isNextName(button))
    if (everywhere) return everywhere
    const numbered = screen.queryAllByRole('button').find((button) => {
      const text = button.textContent?.trim() ?? ''
      return /^\d+$/.test(text) && Number(text) > 1
    })
    if (numbered) return numbered
    throw new Error(
      'the detail of a statement offers no control that moves its evidence to the next page',
    )
  }

  function isNextName(element: HTMLElement): boolean {
    const name = element.getAttribute('aria-label') ?? element.textContent ?? ''
    return /next|التالي|الصفحة التالية/i.test(name)
  }

  beforeEach(() => {
    jest.clearAllMocks()
    calls = []
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('lets the reviewer reach the last event of the evidence', async () => {
    mockStatement()
    renderWithIntl(<SalonStatementDetailScreen />)

    // The first page of the evidence is the page the API answered.
    expect(await screen.findByText('+1.000')).toBeInTheDocument()
    expect(screen.queryByText('+26.000')).toBeNull()

    // The screen reads the pagination of the answer and moves to the next page.
    fireEvent.click(nextPageControl())
    await waitFor(() => expect(calls.some((call) => pageOf(call.url) === 2)).toBe(true))

    // The last event of the statement is readable before it is approved.
    expect(await screen.findByText('+26.000')).toBeInTheDocument()
  })
})
