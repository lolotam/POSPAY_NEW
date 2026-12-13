/**
 * Station 4.6, P2-4: a late answer never rolls the screen back
 * (contracts/api.md sections 6 and 8).
 *
 * The answers of the station are not ordered: a reader who moves to another
 * page while the answer of the previous one is on its way must see the page he
 * asked for, and never the page of the answer that arrives last. The suite
 * holds the answer of one page back, lets the answer of another one arrive,
 * and releases the held one: the screen must not move back.
 *
 * The suite pins the other half of the finding as well: when the total of the
 * queue or of the evidence shrinks, the screen returns to the last page that
 * exists instead of showing an empty list.
 */

import fs from 'node:fs'
import path from 'node:path'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'

const STATEMENT_ID = '3f73cf5f-e7d0-4413-b503-f209753cb14e'
const EVENT_COUNT = 60

jest.mock('next/navigation', () => ({
  usePathname: () => '/c/test-shop/accounting/commission-settlements',
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ slug: 'test-shop', id: STATEMENT_ID }),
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

import { CommissionSettlementsScreen } from '@/components/commissions/CommissionSettlementsScreen'
import { SalonStatementDetailScreen } from '@/components/commissions/SalonStatementDetailScreen'

/** One payable statement of the queue. */
function queueItem(index: number) {
  const number = 'PAY-' + String(index).padStart(6, '0')
  return {
    id: 'statement-' + index,
    number,
    employeeId: 'employee-' + index,
    employeeName: 'Stylist ' + index,
    month: '2026-11',
    edition: 1,
    currency: 'KWD',
    amountDue: index + '.000',
    payableAmount: index + '.000',
    approval: { actorId: 'approver-' + number, at: '2026-12-01T08:00:00.000Z' },
    settlementEligible: true,
    unavailableReason: null,
  }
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

/** The answer of the API of the statement: it carries the page it was asked for. */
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
    reviewDigest: '3132333435363738393031323334353637383930313233343536373839303132',
  }
}

/** The message of one key of the catalog of the station. */
function message(key: string): string {
  const file = path.join(process.cwd(), 'messages', 'en', 'commissions.json')
  const catalog = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>
  const value = key
    .split('.')
    .reduce<unknown>(
      (node, part) => (node as Record<string, unknown> | undefined)?.[part],
      catalog,
    )
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error('messages/en/commissions.json must define ' + key)
  }
  return value
}

/** The control of the pager that moves the screen to a numbered page. */
function pageControl(page: number): HTMLElement {
  const numbered = screen.getAllByRole('button').find((button) => {
    const text = button.textContent?.trim() ?? ''
    return text === String(page)
  })
  if (!numbered) {
    throw new Error('the pager of the screen offers no control for the page ' + page)
  }
  return numbered
}

/** The numbers the queue shows. */
function listedNumbers(): string[] {
  const rows = screen.getAllByRole('row') as HTMLTableRowElement[]
  return rows.slice(1).map((row) => row.cells[0]?.textContent?.trim() ?? '')
}

describe('station 4.6 P2-4: a late answer never rolls the screen back', () => {
  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('keeps the page of the queue the reader asked for when an older answer arrives late', async () => {
    // The answer of the second page is held back; the answers of the other
    // pages are immediate.
    let releaseSecond: () => void = () => {}
    const secondAnswer = new Promise<void>((resolve) => {
      releaseSecond = resolve
    })
    let deliveredSecond: () => void = () => {}
    const secondDelivered = new Promise<void>((resolve) => {
      deliveredSecond = resolve
    })

    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      const parsed = new URL(url, 'http://localhost')
      const page = Number(parsed.searchParams.get('page') ?? '1')
      const pageSize = Number(parsed.searchParams.get('pageSize') ?? '25')

      if (page === 2) {
        await secondAnswer
        deliveredSecond()
      }

      const first = (page - 1) * pageSize
      const items = Array.from({ length: 60 }, (_, index) => queueItem(index + 1)).slice(first, first + pageSize)
      return {
        ok: true,
        status: 200,
        json: async () => ({ items, page, pageSize, total: 60 }),
      } as Response
    }) as unknown as typeof fetch

    renderWithIntl(<CommissionSettlementsScreen />)

    // The first page of the queue is the page the API answered.
    expect(await screen.findByText('PAY-000001')).toBeInTheDocument()

    // The reader moves to the second page, whose answer is on its way, and
    // then to the third one, whose answer arrives at once.
    fireEvent.click(pageControl(2))
    await waitFor(() =>
      expect(
        screen.getAllByRole('button').some((button) => button.textContent?.trim() === '2'),
      ).toBe(true),
    )
    fireEvent.click(pageControl(3))
    expect(await screen.findByText('PAY-000051')).toBeInTheDocument()

    // The held answer of the second page arrives last: it changes nothing.
    releaseSecond()
    await secondDelivered
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(listedNumbers()).toContain('PAY-000051')
    expect(listedNumbers()).not.toContain('PAY-000026')
  })

  it('returns to the last page that exists when the queue shrinks', async () => {
    // The queue holds one page of statements; the reader is on the second
    // page when the queue shrinks under them.
    const requested: number[] = []
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      const parsed = new URL(url, 'http://localhost')
      const page = Number(parsed.searchParams.get('page') ?? '1')
      const pageSize = Number(parsed.searchParams.get('pageSize') ?? '25')
      requested.push(page)

      if (page === 1) {
        const items = Array.from({ length: 25 }, (_, index) => queueItem(index + 1))
        return {
          ok: true,
          status: 200,
          json: async () => ({ items, page, pageSize, total: 26 }),
        } as Response
      }

      // The second page is gone: the queue shrank under the reader.
      return {
        ok: true,
        status: 200,
        json: async () => ({ items: [], page, pageSize, total: 25 }),
      } as Response
    }) as unknown as typeof fetch

    renderWithIntl(<CommissionSettlementsScreen />)
    expect(await screen.findByText('PAY-000001')).toBeInTheDocument()

    // The reader moves to the second page, and the queue shrinks.
    fireEvent.click(pageControl(2))

    // The screen returns to the last page that exists: it asks for that
    // page again, and the statements of it are readable.
    await waitFor(() =>
      expect(requested.filter((page) => page === 1).length).toBeGreaterThan(1),
    )
    expect(await screen.findByText('PAY-000001')).toBeInTheDocument()
    expect(listedNumbers()).toContain('PAY-000001')
    expect(listedNumbers()).not.toContain('PAY-000026')
  })

  it('keeps the page of the evidence the reader asked for when an older answer arrives late', async () => {
    let releaseSecond: () => void = () => {}
    const secondAnswer = new Promise<void>((resolve) => {
      releaseSecond = resolve
    })
    let deliveredSecond: () => void = () => {}
    const secondDelivered = new Promise<void>((resolve) => {
      deliveredSecond = resolve
    })

    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      const parsed = new URL(url, 'http://localhost')
      const page = Number(parsed.searchParams.get('page') ?? '1')
      const pageSize = Number(parsed.searchParams.get('pageSize') ?? '25')

      if (page === 2) {
        await secondAnswer
        deliveredSecond()
      }

      return {
        ok: true,
        status: 200,
        json: async () => statementBody(page, pageSize),
      } as Response
    }) as unknown as typeof fetch

    renderWithIntl(<SalonStatementDetailScreen />)

    // The first page of the evidence is the page the API answered.
    expect(await screen.findByText('+1.000')).toBeInTheDocument()

    fireEvent.click(pageControl(2))
    await waitFor(() =>
      expect(
        screen.getAllByRole('button').some((button) => button.textContent?.trim() === '2'),
      ).toBe(true),
    )
    fireEvent.click(pageControl(3))
    expect(await screen.findByText('+51.000')).toBeInTheDocument()

    // The held answer of the second page arrives last: it changes nothing.
    releaseSecond()
    await secondDelivered
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(screen.getByText('+51.000')).toBeInTheDocument()
    expect(screen.queryByText('+26.000')).toBeNull()
  })
})

describe('station 4.6 P2-5: the completion of an operation refreshes the page the reader is on', () => {
  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('refreshes the page of the queue the reader is on when a payment ends after the reader moved on', async () => {
    const requested: number[] = []
    let releasePayment: () => void = () => {}
    const paymentAnswer = new Promise<void>((resolve) => {
      releasePayment = resolve
    })
    let paymentDelivered: () => void = () => {}
    const paymentSent = new Promise<void>((resolve) => {
      paymentDelivered = resolve
    })

    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      const parsed = new URL(url, 'http://localhost')

      if (parsed.pathname.endsWith('/pay')) {
        await paymentAnswer
        paymentDelivered()
        return {
          ok: true,
          status: 200,
          json: async () => ({ id: STATEMENT_ID, status: 'PAID' }),
        } as Response
      }

      const page = Number(parsed.searchParams.get('page') ?? '1')
      const pageSize = Number(parsed.searchParams.get('pageSize') ?? '25')
      requested.push(page)
      const first = (page - 1) * pageSize
      const items = Array.from({ length: 60 }, (_, index) => queueItem(index + 1)).slice(
        first,
        first + pageSize,
      )
      return {
        ok: true,
        status: 200,
        json: async () => ({ items, page, pageSize, total: 60 }),
      } as Response
    }) as unknown as typeof fetch

    renderWithIntl(<CommissionSettlementsScreen />)
    expect(await screen.findByText('PAY-000001')).toBeInTheDocument()

    // The payer opens the statement and confirms the payment; the answer of
    // the payment is on its way.
    fireEvent.click(
      (await screen.findAllByRole('button', { name: message('salonStatements.actions.open') }))[0],
    )
    fireEvent.click(
      await screen.findByRole('button', { name: message('salonStatements.settlement.pay') }),
    )
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'BANK-20261201-018' } })
    fireEvent.click(
      screen.getByRole('button', { name: message('salonStatements.settlement.confirm') }),
    )

    // The reader moves to the second page while the payment is on its way.
    fireEvent.click(pageControl(2))
    await waitFor(() => expect(requested).toContain(2))
    const before = requested.length

    // The payment ends now: the screen refreshes the page the reader is on,
    // and not the page the payment was started from.
    releasePayment()
    await paymentSent
    await waitFor(() => expect(requested.length).toBeGreaterThan(before))
    expect(requested[requested.length - 1]).toBe(2)
  })

  it('refreshes the page of the evidence the reader is on when an approval ends after the reader moved on', async () => {
    const requested: number[] = []
    let releaseApproval: () => void = () => {}
    const approvalAnswer = new Promise<void>((resolve) => {
      releaseApproval = resolve
    })
    let approvalDelivered: () => void = () => {}
    const approvalSent = new Promise<void>((resolve) => {
      approvalDelivered = resolve
    })

    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      const parsed = new URL(url, 'http://localhost')

      if (parsed.pathname.endsWith('/approve')) {
        await approvalAnswer
        approvalDelivered()
        return {
          ok: true,
          status: 200,
          json: async () => ({ id: STATEMENT_ID, status: 'APPROVED' }),
        } as Response
      }

      const page = Number(parsed.searchParams.get('page') ?? '1')
      const pageSize = Number(parsed.searchParams.get('pageSize') ?? '25')
      requested.push(page)
      return {
        ok: true,
        status: 200,
        json: async () => statementBody(page, pageSize),
      } as Response
    }) as unknown as typeof fetch

    renderWithIntl(<SalonStatementDetailScreen />)
    expect(await screen.findByText('+1.000')).toBeInTheDocument()

    // The reviewer approves the statement; the answer of the approval is on
    // its way.
    fireEvent.click(
      await screen.findByRole('button', { name: message('salonStatements.approval.approve') }),
    )
    fireEvent.click(
      await screen.findByRole('button', { name: message('salonStatements.approval.confirm') }),
    )

    // The reader moves to the second page of the evidence while the approval
    // is on its way.
    fireEvent.click(pageControl(2))
    await waitFor(() => expect(requested).toContain(2))
    const before = requested.length

    // The approval ends now: the screen refreshes the page the reader is on,
    // and not the page the approval was started from.
    releaseApproval()
    await approvalSent
    await waitFor(() => expect(requested.length).toBeGreaterThan(before))
    expect(requested[requested.length - 1]).toBe(2)
  })
})

describe('station 4.6 P1-3: the refresh of a stale review re-prepares the draft', () => {
  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('prepares the draft again before it reads the statement, so the next approval is not stale again', async () => {
    const calls: Array<{ method: string; path: string; body: unknown }> = []

    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      const parsed = new URL(url, 'http://localhost')
      const method = init?.method ?? 'GET'
      calls.push({ method, path: parsed.pathname, body: init?.body })

      if (method === 'POST' && parsed.pathname.endsWith('/approve')) {
        return {
          ok: false,
          status: 409,
          json: async () => ({
            code: 'STALE_REVIEW',
            error: 'The statement changed. Refresh and review it.',
          }),
        } as Response
      }

      if (method === 'POST') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ id: STATEMENT_ID, reviewDigest: 'fresh' }),
        } as Response
      }

      const page = Number(parsed.searchParams.get('page') ?? '1')
      const pageSize = Number(parsed.searchParams.get('pageSize') ?? '25')
      return {
        ok: true,
        status: 200,
        json: async () => statementBody(page, pageSize),
      } as Response
    }) as unknown as typeof fetch

    renderWithIntl(<SalonStatementDetailScreen />)
    expect(await screen.findByText('+1.000')).toBeInTheDocument()

    // The reviewer approves the statement: the evidence changed under them.
    fireEvent.click(
      await screen.findByRole('button', { name: message('salonStatements.approval.approve') }),
    )
    fireEvent.click(
      await screen.findByRole('button', { name: message('salonStatements.approval.confirm') }),
    )
    expect(
      await screen.findByText(message('salonStatements.approval.stale.title')),
    ).toBeInTheDocument()

    // The refresh of a stale review prepares the draft again: a read alone
    // would leave the draft as it is, and every approval would answer 409.
    fireEvent.click(
      screen.getByRole('button', { name: message('salonStatements.approval.refresh') }),
    )

    await waitFor(() =>
      expect(
        calls.some(
          (call) => call.method === 'POST' && call.path === '/api/salon-statements',
        ),
      ).toBe(true),
    )
    const prepareIndex = calls.findIndex(
      (call) => call.method === 'POST' && call.path === '/api/salon-statements',
    )
    const prepare = calls[prepareIndex]
    expect(JSON.parse(String(prepare.body))).toEqual({
      userId: 'employee-1',
      month: '2026-11',
      currency: 'KWD',
    })

    // The read of the statement comes AFTER the preparation of the draft.
    const lastRead = calls
      .map((call) => call.path)
      .lastIndexOf('/api/salon-statements/' + STATEMENT_ID)
    expect(lastRead).toBeGreaterThan(prepareIndex)
  })
})
