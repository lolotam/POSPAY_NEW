/**
 * Station 4.6: a paid statement shows its settlement.
 *
 * The detail of a statement showed the amount due and nothing else, so a
 * reader of a PAID statement could not see what the transfer settled, what
 * the rounding difference was, which transfer it was, when it was recorded,
 * and whether the accounting entry was posted.
 *
 * The read of the statement already carries the settlement: the settled
 * amount, the difference, the transfer and the outcome of the posting. The
 * screen shows it, in the language of the reader and at the decimals of the
 * currency of the statement.
 *
 * The reason of an unavailable settlement is read in the language of the
 * reader too: the answer of the server names the reason in a code, and the
 * screen shows the sentence of the catalog.
 */

import fs from 'node:fs'
import path from 'node:path'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'

const STATEMENT_ID = '3f73cf5f-e7d0-4413-b503-f209753cb14e'
const REFERENCE = 'BANK-20261201-018'
/** The instant the transfer was recorded: 08:00 UTC is 11:00 in Kuwait. */
const PAID_AT = '2026-12-01T08:00:00.000Z'

jest.mock('next/navigation', () => ({
  usePathname: () => '/c/test-shop/settings/salon-statements/3f73cf5f-e7d0-4413-b503-f209753cb14e',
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

import { SalonStatementDetailScreen } from '@/components/commissions/SalonStatementDetailScreen'
import { CommissionSettlementsScreen } from '@/components/commissions/CommissionSettlementsScreen'

type Locale = 'ar' | 'en'

/** The message of one key of the commissions catalog of a language. */
function message(locale: Locale, key: string): string {
  const file = path.join(process.cwd(), 'messages', locale, 'commissions.json')
  const catalog = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>
  const value = key
    .split('.')
    .reduce<unknown>(
      (node, part) => (node as Record<string, unknown> | undefined)?.[part],
      catalog,
    )
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error('messages/' + locale + '/commissions.json must define ' + key)
  }
  return value
}

/**
 * The text of an amount: the separator of the fraction is the one of the
 * language of the reader, and the amount itself is the one of the statement.
 */
function amountOf(currency: string, amount: string): RegExp {
  const separator = '[.,\u066B]'
  return new RegExp('^' + currency + '\\s*' + amount.replace('.', separator) + '$')
}

/**
 * The answer of the API for a statement of the company: a two-decimal
 * currency, so the exact amount, the settled amount and the difference are
 * three different texts.
 */
function statementBody(status: 'DRAFT' | 'APPROVED' | 'PAID') {
  const paid = status === 'PAID'
  return {
    id: STATEMENT_ID,
    number: 'PAY-000123',
    employee: { id: 'employee-1', name: 'Stylist One' },
    month: '2026-11',
    edition: 1,
    currency: 'SAR',
    status,
    disposition: paid ? 'payable' : null,
    eventCount: 1,
    totals: {
      gross: '10.005',
      deductions: '0.000',
      net: '10.005',
      carryIn: '0.000',
      due: '10.005',
      payable: paid ? '10.01' : null,
      settled: paid ? '10.01' : null,
      difference: paid ? '0.005' : null,
    },
    carrySources: [],
    events: { items: [], page: 1, pageSize: 25, total: 0 },
    approvalEligible: !paid,
    earliestApprovalAt: null,
    approval: paid ? { actorId: 'approver-1', at: '2026-12-01T07:00:00.000Z' } : null,
    payment: paid
      ? {
          actorId: 'payer-1',
          at: PAID_AT,
          method: 'bank_transfer',
          reference: REFERENCE,
          settledAmount: '10.01',
          autoPosted: true,
          postingNote: null,
        }
      : null,
    createdBy: 'manager-1',
    createdAt: '2026-11-30T08:00:00.000Z',
    reviewDigest: '3132333435363738393031323334353637383930313233343536373839303132',
  }
}

/** The answer of the API. */
function json(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: async () => body,
  } as Response
}

describe('station 4.6: the settlement of a paid statement', () => {
  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
  })

  /** The API of the screen: the detail of the statement. */
  function mockApi(status: 'DRAFT' | 'APPROVED' | 'PAID'): void {
    global.fetch = jest.fn(async () => json(statementBody(status))) as unknown as typeof fetch
  }

  it('shows the settlement of a PAID statement in English', async () => {
    mockApi('PAID')
    renderWithIntl(<SalonStatementDetailScreen />, { locale: 'en' })

    // The section of the settlement is there.
    expect(
      await screen.findByText(message('en', 'salonStatements.settlement.title')),
    ).toBeInTheDocument()

    // The settled amount is at the decimals of the currency of the statement.
    expect(screen.getByText(amountOf('SAR', '10.01'))).toBeInTheDocument()
    // The difference of the rounding is the scale of the statement.
    expect(screen.getByText(amountOf('SAR', '0.005'))).toBeInTheDocument()
    // The transfer that settled the statement.
    expect(screen.getByText(REFERENCE)).toBeInTheDocument()
    // The instant of the settlement, read in the zone of the screen.
    const settledAt = screen.getByText(message('en', 'salonStatements.settlement.paidAt'))
    expect(settledAt.parentElement?.textContent ?? '').toMatch(/2026/)
    expect(settledAt.parentElement?.textContent ?? '').toMatch(/11:00/)
    // The outcome of the accounting entry.
    expect(
      screen.getByText(message('en', 'salonStatements.settlement.posting.on')),
    ).toBeInTheDocument()
  })

  it('shows the settlement of a PAID statement in Arabic', async () => {
    mockApi('PAID')
    renderWithIntl(<SalonStatementDetailScreen />, { locale: 'ar' })

    expect(
      await screen.findByText(message('ar', 'salonStatements.settlement.title')),
    ).toBeInTheDocument()

    expect(screen.getByText(amountOf('SAR', '10.01'))).toBeInTheDocument()
    expect(screen.getByText(amountOf('SAR', '0.005'))).toBeInTheDocument()
    expect(screen.getByText(REFERENCE)).toBeInTheDocument()
    const settledAt = screen.getByText(message('ar', 'salonStatements.settlement.paidAt'))
    expect(settledAt.parentElement?.textContent ?? '').toMatch(/2026/)
    expect(settledAt.parentElement?.textContent ?? '').toMatch(/11:00/)
    expect(
      screen.getByText(message('ar', 'salonStatements.settlement.posting.on')),
    ).toBeInTheDocument()
  })

  it('shows no settlement for a statement that is not paid', async () => {
    mockApi('DRAFT')
    renderWithIntl(<SalonStatementDetailScreen />, { locale: 'en' })

    expect(await screen.findByText('PAY-000123')).toBeInTheDocument()
    expect(
      screen.queryByText(message('en', 'salonStatements.settlement.title')),
    ).toBeNull()
    expect(screen.queryByText(amountOf('SAR', '10.01'))).toBeNull()
  })

  it('shows no settlement for an approved statement that is not paid', async () => {
    mockApi('APPROVED')
    renderWithIntl(<SalonStatementDetailScreen />, { locale: 'en' })

    expect(await screen.findByText('PAY-000123')).toBeInTheDocument()
    expect(
      screen.queryByText(message('en', 'salonStatements.settlement.title')),
    ).toBeNull()
  })
})

describe('station 4.6: the reason of an unavailable settlement is translated', () => {
  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
  })

  /** The API of the queue: one statement the company currency cannot settle. */
  function mockApi(): void {
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      const parsed = new URL(url, 'http://localhost')
      if (parsed.pathname === '/api/salon-statements/payable') {
        return json({
          items: [
            {
              id: STATEMENT_ID,
              number: 'PAY-000123',
              employeeId: 'employee-1',
              employeeName: 'Stylist One',
              month: '2026-11',
              edition: 1,
              currency: 'SAR',
              amountDue: '10.005',
              payableAmount: null,
              approval: { actorId: 'approver-1', at: '2026-12-01T07:00:00.000Z' },
              settlementEligible: false,
              // The server names the reason in a code and in English: the
              // screen shows the sentence of the catalog of the reader.
              unavailableReasonCode: 'CURRENCY_MISMATCH',
              unavailableReason: 'The company currency cannot settle SAR.',
            },
          ],
          page: 1,
          pageSize: 25,
          total: 1,
        })
      }
      return json({})
    }) as unknown as typeof fetch
  }

  it('shows the reason in the language of the reader', async () => {
    mockApi()
    renderWithIntl(<CommissionSettlementsScreen />, { locale: 'en' })

    // The payer opens the statement: the panel of its settlement is there.
    fireEvent.click(
      await screen.findByRole('button', { name: message('en', 'salonStatements.actions.open') }),
    )

    expect(
      await screen.findByText(message('en', 'salonStatements.settlement.unavailable.title')),
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        message('en', 'salonStatements.settlement.unavailable.reasons.currencyMismatch'),
      ),
    ).toBeInTheDocument()
    // The English sentence of the server is not shown as it is.
    expect(screen.queryByText('The company currency cannot settle SAR.')).toBeNull()
  })

  it('shows the reason in Arabic', async () => {
    mockApi()
    renderWithIntl(<CommissionSettlementsScreen />, { locale: 'ar' })

    // The payer opens the statement: the panel of its settlement is there.
    fireEvent.click(
      await screen.findByRole('button', { name: message('ar', 'salonStatements.actions.open') }),
    )

    await waitFor(() =>
      expect(
        screen.getByText(
          message('ar', 'salonStatements.settlement.unavailable.reasons.currencyMismatch'),
        ),
      ).toBeInTheDocument(),
    )
    expect(screen.queryByText('The company currency cannot settle SAR.')).toBeNull()
  })
})
