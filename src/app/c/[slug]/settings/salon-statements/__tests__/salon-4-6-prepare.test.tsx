/**
 * Station 4.6, T015: the preparation screens of the salon commission statement
 * in Arabic and in English (specs/003-salon-commission-statement/spec.md US1,
 * FR-045 and FR-047, contracts/api.md sections 3-6).
 *
 * The suite renders the two screens of tasks.md T020 with the real message
 * catalogs of the application and a mocked API that answers with the shapes of
 * the contract. It asserts what a manager has to read: the filters, the
 * reconciliation of the summary, the readable evidence, and the empty, loading
 * and denied states.
 *
 * The screens do not exist yet, so they are resolved at run time: the suite
 * fails with the name of the missing module until T020 lands, and the type
 * check of the repository stays green meanwhile.
 */

import { Suspense } from 'react'
import type { ComponentType } from 'react'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('next/navigation', () => ({
  usePathname: () => '/c/test-shop/settings/salon-statements',
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ slug: 'test-shop', id: '3f73cf5f-e7d0-4413-b503-f209753cb14e' }),
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({
    data: {
      user: {
        id: 'user-1',
        name: 'Ada Lovelace',
        email: 'ada@test.shop',
        role: 'owner',
        businessType: 'salon',
        tenantId: 'tenant-1',
        tenantSlug: 'test-shop',
        tenantName: 'Test Shop',
        aiEnabled: false,
      },
    },
    status: 'authenticated',
  }),
  signOut: jest.fn(),
}))

jest.mock('@/components/ui/toast', () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn(), info: jest.fn() },
}))

jest.mock('@/hooks', () => {
  let actual: Record<string, unknown> = {}
  try {
    actual = jest.requireActual('@/hooks') as Record<string, unknown>
  } catch {
    actual = {}
  }
  return {
    ...actual,
    useRealtimeData: (fetchFn: () => void | Promise<void>, options?: { enabled?: boolean }) => {
      const { useEffect } = jest.requireActual<typeof import('react')>('react')
      useEffect(() => {
        if (options?.enabled !== false) void fetchFn()
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [])
    },
  }
})

// The pages mount the screens inside <CompanyScopeGuard>, which reads the
// scope of the caller: the screens are rendered for a person at company level.
jest.mock('@/hooks/useMyScope', () => ({
  useMyScope: () => ({ scope: { mode: 'company' }, loading: false }),
}))

// The detail page mounts the screen inside the permission gate of the station
// (tasks.md T049): the person of these tests holds Manage Commissions.
jest.mock('@/hooks/useEffectivePermissions', () => ({
  useEffectivePermissions: () => ({
    permissions: { manageCommissions: true, manageAccounting: true },
    loading: false,
    stale: false,
    hasPermission: (permission: string) =>
      permission === 'manageCommissions' || permission === 'manageAccounting',
    refresh: jest.fn(),
  }),
}))

const LIST_SCREEN = '@/app/c/[slug]/settings/salon-statements/page'
const DETAIL_SCREEN = '@/app/c/[slug]/settings/salon-statements/[id]/page'

const STATEMENT_ID = '3f73cf5f-e7d0-4413-b503-f209753cb14e'
const EMPLOYEE_ID = '1fd69cca-20de-4fe0-b8d7-e0fc646cd24d'
const EARN_ID = 'ec80e378-4e97-40d6-9b14-276b8007d6f0'
const RETURN_ID = '2a0b6a1c-9a1e-4a1a-9c1a-1f2b3c4d5e6f'

const COMPANY: CompanyContext = {
  userId: 'user-1',
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'salon',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

type Locale = 'ar' | 'en'

/** The message of one key of the commissions catalog of a language. */
function message(locale: Locale, path: string): string {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const catalog = require(`${process.cwd()}/messages/${locale}/commissions.json`) as Record<
    string,
    unknown
  >
  const value = path
    .split('.')
    .reduce<unknown>(
      (node, key) => (node as Record<string, unknown> | undefined)?.[key],
      catalog,
    )
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(
      `messages/${locale}/commissions.json must define "${path}" for the salon statement screens (tasks.md T020)`,
    )
  }
  return value
}

async function loadScreen(specifier: string): Promise<ComponentType<Record<string, unknown>>> {
  try {
    const loaded = (await import(specifier)) as { default?: ComponentType<Record<string, unknown>> }
    if (!loaded.default) throw new Error('the module exports no default screen')
    return loaded.default
  } catch (error) {
    throw new Error(
      `The salon statement screen ${specifier} does not exist yet (tasks.md T020): ${String(error)}`,
    )
  }
}

const STAFF = {
  items: [
    { id: EMPLOYEE_ID, name: 'Stylist One', active: true, currencies: ['KWD'] },
    { id: 'aa11bb22-cc33-4d44-8e55-ff6677889900', name: 'Former stylist', active: false, currencies: ['KWD'] },
  ],
  page: 1,
  pageSize: 25,
  total: 2,
}

const HISTORY = {
  items: [
    {
      id: STATEMENT_ID,
      number: 'PAY-000123',
      employeeId: EMPLOYEE_ID,
      employeeName: 'Stylist One',
      month: '2026-11',
      edition: 1,
      currency: 'KWD',
      state: 'DRAFT',
      disposition: null,
      eventCount: 2,
      net: '18.000',
      carryIn: '0.000',
      due: '18.000',
    },
  ],
  page: 1,
  pageSize: 25,
  total: 1,
}

const DETAIL = {
  id: STATEMENT_ID,
  number: 'PAY-000123',
  employee: { id: EMPLOYEE_ID, name: 'Stylist One' },
  month: '2026-11',
  edition: 1,
  currency: 'KWD',
  status: 'DRAFT',
  disposition: null,
  eventCount: 2,
  totals: {
    gross: '20.750',
    deductions: '2.750',
    net: '18.000',
    carryIn: '0.000',
    due: '18.000',
    payable: null,
    settled: null,
    difference: null,
  },
  carrySources: [],
  events: {
    page: 1,
    pageSize: 25,
    total: 2,
    items: [
      {
        id: EARN_ID,
        kind: 'earn',
        postedAt: '2026-11-10T09:00:00Z',
        businessDate: '2026-11-10',
        postingZone: 'Asia/Kuwait',
        earningBranchId: '9e6fa83c-67cc-42f7-8195-248242b854b5',
        eventBranchId: '9e6fa83c-67cc-42f7-8195-248242b854b5',
        sourceSaleId: 'aa69902e-645f-430f-adcc-efdb4082ace0',
        sourceLineId: 'edae0f8a-573f-4851-bedd-35a9047f0028',
        itemId: '9449aa24-9040-4b62-b3bd-59b4e0b14235',
        shareBps: 10000,
        commissionAmount: '20.750',
        parentId: null,
        originalEarningDate: null,
      },
      {
        id: RETURN_ID,
        kind: 'return',
        postedAt: '2026-11-12T09:00:00Z',
        businessDate: '2026-11-12',
        postingZone: 'Asia/Kuwait',
        earningBranchId: '9e6fa83c-67cc-42f7-8195-248242b854b5',
        eventBranchId: 'b0b0b0b0-67cc-42f7-8195-248242b854b5',
        sourceSaleId: 'aa69902e-645f-430f-adcc-efdb4082ace0',
        sourceLineId: 'edae0f8a-573f-4851-bedd-35a9047f0028',
        itemId: '9449aa24-9040-4b62-b3bd-59b4e0b14235',
        shareBps: 10000,
        commissionAmount: '-2.750',
        parentId: EARN_ID,
        originalEarningDate: '2026-11-10',
      },
    ],
  },
  approval: null,
  payment: null,
  reviewDigest: '3132333435363738393031323334353637383930313233343536373839303132',
}

function ok(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response
}

function refused(): Response {
  return {
    ok: false,
    status: 403,
    json: async () => ({ code: 'COMPANY_SCOPE_REQUIRED', error: 'Forbidden' }),
  } as Response
}

interface FetchLog {
  calls: Array<{ url: string; method: string }>
}

describe('station 4.6 US1: the preparation screens of the salon commission statement', () => {
  const originalFetch = global.fetch
  let log: FetchLog

  /** The API of the station, answering with the shapes of contracts/api.md. */
  function mockApi(options: {
    staff?: unknown
    history?: unknown
    detail?: unknown
    prepare?: { status: number; body: unknown }
    refuse?: boolean
    pending?: boolean
  } = {}): { resolvePending: () => void } {
    let resolvePending: () => void = () => {}
    const pending = new Promise<void>((resolve) => {
      resolvePending = () => resolve()
    })

    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      const method = (init?.method ?? 'GET').toUpperCase()
      log.calls.push({ url, method })

      if (options.refuse) return refused()

      if (options.pending) await pending

      if (method === 'POST' && url.startsWith('/api/salon-statements')) {
        const answer = options.prepare ?? {
          status: 201,
          body: {
            id: STATEMENT_ID,
            number: 'PAY-000123',
            status: 'DRAFT',
            edition: 1,
            month: '2026-11',
            currency: 'KWD',
            eventCount: 2,
            gross: '20.750',
            deductions: '2.750',
            net: '18.000',
            carryIn: '0.000',
            due: '18.000',
            reviewDigest: DETAIL.reviewDigest,
          },
        }
        return {
          ok: answer.status < 400,
          status: answer.status,
          json: async () => answer.body,
        } as Response
      }

      if (url.startsWith('/api/salon-statements/staff')) return ok(options.staff ?? STAFF)
      if (url.startsWith(`/api/salon-statements/${STATEMENT_ID}`)) return ok(options.detail ?? DETAIL)
      if (url.startsWith('/api/salon-statements')) return ok(options.history ?? HISTORY)
      return ok({})
    }) as unknown as typeof fetch

    return { resolvePending }
  }

  beforeEach(() => {
    jest.clearAllMocks()
    log = { calls: [] }
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  async function renderList(locale: Locale = 'en') {
    const Screen = await loadScreen(LIST_SCREEN)
    return renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <Suspense fallback={null}>
          <Screen />
        </Suspense>
      </CompanyContextProvider>,
      { locale },
    )
  }

  async function renderDetail(locale: Locale = 'en') {
    const Screen = await loadScreen(DETAIL_SCREEN)
    const params = Promise.resolve({ slug: 'test-shop', id: STATEMENT_ID })
    return renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <Suspense fallback={null}>
          <Screen params={params} />
        </Suspense>
      </CompanyContextProvider>,
      { locale },
    )
  }

  it('shows the staff picker and the history, and sends the filters to the API', async () => {
    mockApi()
    await renderList('en')

    expect(await screen.findByText(message('en', 'salonStatements.title'))).toBeInTheDocument()
    expect(await screen.findByText('Stylist One')).toBeInTheDocument()
    expect(screen.getByText('PAY-000123')).toBeInTheDocument()
    expect(screen.getByText('18.000')).toBeInTheDocument()

    const month = screen.getByLabelText(message('en', 'salonStatements.filters.month'))
    fireEvent.change(month, { target: { value: '2026-10' } })
    await waitFor(() => {
      expect(log.calls.some((call) => call.url.includes('month=2026-10'))).toBe(true)
    })

    const employee = screen.getByLabelText(message('en', 'salonStatements.filters.employee'))
    fireEvent.change(employee, { target: { value: EMPLOYEE_ID } })
    await waitFor(() => {
      expect(log.calls.some((call) => call.url.includes(`userId=${EMPLOYEE_ID}`))).toBe(true)
    })

    const status = screen.getByLabelText(message('en', 'salonStatements.filters.status'))
    fireEvent.change(status, { target: { value: 'DRAFT' } })
    await waitFor(() => {
      expect(log.calls.some((call) => call.url.includes('status=DRAFT'))).toBe(true)
    })
  })

  it('reconciles the summary of a prepared statement', async () => {
    mockApi()
    await renderDetail('en')

    expect(await screen.findByText('Stylist One')).toBeInTheDocument()
    expect(screen.getByText('PAY-000123')).toBeInTheDocument()

    // Every total of data-model.md section 5 is readable next to its label.
    expect(screen.getByText(message('en', 'salonStatements.summary.gross'))).toBeInTheDocument()
    expect(screen.getByText(message('en', 'salonStatements.summary.deductions'))).toBeInTheDocument()
    expect(screen.getByText(message('en', 'salonStatements.summary.net'))).toBeInTheDocument()
    expect(screen.getByText(message('en', 'salonStatements.summary.carryIn'))).toBeInTheDocument()
    expect(screen.getByText(message('en', 'salonStatements.summary.due'))).toBeInTheDocument()

    expect(screen.getByText('20.750')).toBeInTheDocument()
    expect(screen.getByText('2.750')).toBeInTheDocument()
    expect(screen.getByText('18.000')).toBeInTheDocument()
    expect(screen.getByText('0.000')).toBeInTheDocument()
  })

  it('renders readable evidence, a reversal with its original earning included', async () => {
    mockApi()
    await renderDetail('en')

    expect(await screen.findByText(message('en', 'salonStatements.evidence.title'))).toBeInTheDocument()

    // Both events of the statement are readable. The earning date of 10 November
    // reads twice, as the date of the earning and as the original date the
    // reversal names: exactly two occurrences, no more.
    expect(screen.getAllByText('2026-11-10')).toHaveLength(2)
    expect(screen.getByText('2026-11-12')).toBeInTheDocument()
    expect(screen.getByText('20.750')).toBeInTheDocument()
    expect(screen.getByText('-2.750')).toBeInTheDocument()
  })

  it('shows the empty state and the no-activity state', async () => {
    mockApi({
      history: { items: [], page: 1, pageSize: 25, total: 0 },
      prepare: {
        status: 200,
        body: {
          result: 'NO_ACTIVITY',
          month: '2026-11',
          currency: 'KWD',
          outstandingCarry: '-3.000',
        },
      },
    })
    await renderList('en')

    expect(await screen.findByText(message('en', 'salonStatements.empty.title'))).toBeInTheDocument()
    expect(screen.queryByText('PAY-000123')).toBeNull()

    const employee = screen.getByLabelText(message('en', 'salonStatements.filters.employee'))
    fireEvent.change(employee, { target: { value: EMPLOYEE_ID } })
    const month = screen.getByLabelText(message('en', 'salonStatements.filters.month'))
    fireEvent.change(month, { target: { value: '2026-11' } })
    const currency = screen.getByLabelText(message('en', 'salonStatements.filters.currency'))
    fireEvent.change(currency, { target: { value: 'KWD' } })

    fireEvent.click(screen.getByRole('button', { name: message('en', 'salonStatements.actions.prepare') }))

    expect(await screen.findByText(message('en', 'salonStatements.noActivity.title'))).toBeInTheDocument()
    // The outstanding carry stays visible (US1 scenario 8).
    expect(screen.getByText('-3.000')).toBeInTheDocument()
    expect(screen.queryByText('PAY-000123')).toBeNull()
  })

  it('shows the loading state while the statements are being read', async () => {
    const api = mockApi({ pending: true })
    await renderList('en')

    expect(await screen.findByText(message('en', 'salonStatements.loading'))).toBeInTheDocument()
    expect(screen.queryByText('PAY-000123')).toBeNull()

    api.resolvePending()

    expect(await screen.findByText('PAY-000123')).toBeInTheDocument()
    expect(screen.queryByText(message('en', 'salonStatements.loading'))).toBeNull()
  })

  it('shows the denied state and renders no statement data', async () => {
    mockApi({ refuse: true })
    await renderList('en')

    expect(await screen.findByText(message('en', 'salonStatements.denied.title'))).toBeInTheDocument()
    expect(screen.queryByText('Stylist One')).toBeNull()
    expect(screen.queryByText('PAY-000123')).toBeNull()
    expect(screen.queryByText('18.000')).toBeNull()
  })

  it('renders the same preparation in Arabic with Latin digits', async () => {
    mockApi()
    await renderList('ar')

    expect(await screen.findByText(message('ar', 'salonStatements.title'))).toBeInTheDocument()
    expect(screen.getByText(message('ar', 'salonStatements.filters.month'))).toBeInTheDocument()
    expect(screen.getByText(message('ar', 'salonStatements.filters.employee'))).toBeInTheDocument()
    expect(screen.getByText('Stylist One')).toBeInTheDocument()
    expect(screen.getByText('PAY-000123')).toBeInTheDocument()
    // FR-045: the amounts keep Latin digits in both languages.
    expect(screen.getByText('18.000')).toBeInTheDocument()
  })
})
