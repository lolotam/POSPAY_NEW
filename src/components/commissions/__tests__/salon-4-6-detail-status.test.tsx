/**
 * QA-022: the status of the statement is read in the language of the reader.
 *
 * The detail of a statement showed the raw state of the server ("DRAFT",
 * "APPROVED") on an Arabic screen, while the list of the statements showed
 * the same states in the language of the reader.
 */

import fs from 'node:fs'
import path from 'node:path'
import { screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'

jest.mock('next/navigation', () => ({
  usePathname: () => '/c/test-shop/settings/salon-statements/3f73cf5f-e7d0-4413-b503-f209753cb14e',
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ slug: 'test-shop', id: '3f73cf5f-e7d0-4413-b503-f209753cb14e' }),
}))

jest.mock('@/components/ui/toast', () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn(), info: jest.fn() },
}))

// The hooks of the application read the permissions from the server, and the
// server is not the subject of this test.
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

/** The answer of the API, whatever the screen asks for. */
function json(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: async () => body,
  } as Response
}

/** The answer of the API for the statement of the given state. */
function statementOf(state: string): Record<string, unknown> {
  return {
    id: '3f73cf5f-e7d0-4413-b503-f209753cb14e',
    number: 'PAY-000123',
    employee: { id: 'employee-1', name: 'Stylist One' },
    month: '2026-11',
    edition: 1,
    currency: 'KWD',
    status: state,
    disposition: null,
    eventCount: 3,
    totals: {
      gross: '10.005',
      deductions: '0.000',
      net: '10.005',
      carryIn: '0.000',
      due: '10.005',
      payable: null,
      settled: null,
      difference: null,
    },
    carrySources: [],
    events: { items: [], page: 1, pageSize: 25, total: 0 },
    approvalEligible: true,
    earliestApprovalAt: null,
    approval: null,
    reviewDigest: '3132333435363738393031323334353637383930313233343536373839303132',
  }
}

describe('the status of the detail of a statement', () => {
  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
  })

  function mockApi(state: string): void {
    global.fetch = jest.fn(async () => json(statementOf(state))) as unknown as typeof fetch
  }

  it('is read in English', async () => {
    mockApi('DRAFT')

    renderWithIntl(<SalonStatementDetailScreen />)

    expect(await screen.findByText(message('en', 'salonStatements.states.DRAFT'))).toBeInTheDocument()
    expect(screen.queryByText('DRAFT')).toBeNull()
  })

  it('is read in Arabic', async () => {
    mockApi('DRAFT')

    renderWithIntl(<SalonStatementDetailScreen />, { locale: 'ar' })

    expect(await screen.findByText(message('ar', 'salonStatements.states.DRAFT'))).toBeInTheDocument()
    expect(screen.queryByText('DRAFT')).toBeNull()
  })

  it('names an approved statement in the language of the reader', async () => {
    mockApi('APPROVED')

    renderWithIntl(<SalonStatementDetailScreen />)

    expect(
      await screen.findByText(message('en', 'salonStatements.states.APPROVED')),
    ).toBeInTheDocument()
    expect(screen.queryByText('APPROVED')).toBeNull()
  })
})
