/**
 * Station 4.6, T032: the payer interaction of the salon commission statement
 * (spec.md US3 and US5 scenario 7, FR-023 to FR-025 and FR-045,
 * contracts/api.md sections 8, 9 and 11).
 *
 * The suite renders the settlement component of tasks.md T038 with the real
 * message catalogs of the application and a mocked API that answers with the
 * shapes of the contract. It asserts what a payer has to read and what the
 * component may never do: show the minimum a settlement needs, pay the full
 * server amount, require the transfer reference, confirm inside the page before
 * a single request is sent, explain an unavailable statement, keep the evidence
 * of a deliberate OFF settlement, and recover from a failure without losing the
 * confirmed action.
 *
 * The component does not exist yet, so it is resolved at run time: the suite
 * fails with the name of the missing module until T038 lands, and the type check
 * of the repository stays green meanwhile.
 *
 * The contract this suite binds to:
 *
 *   `src/components/commissions/StatementSettlement.tsx` exports
 *   `StatementSettlement`, a client component with the props
 *
 *     statement: {
 *       id, number, month, edition, currency,
 *       status: 'DRAFT' | 'APPROVED' | 'PAID',
 *       disposition: 'payable' | 'closed_zero' | 'carry_forward' | null,
 *       due: string,            // the exact approved amount, scale three
 *       payable: string | null, // the rounded settlement, currency precision
 *       difference: string | null,
 *       approval: { actorId, at } | null,
 *       payment: {
 *         paymentMethod, paymentReference, paidBy, paidAt,
 *         autoPosted, postingNote,
 *       } | null,
 *       settlementEligible: boolean,
 *       unavailableReason: string | null,
 *       canPay: boolean, // the page resolved manageAccounting and the company scope
 *     }
 *     onPaid?: (body) => void
 *     onRefresh?: () => void
 *
 *   The payment is a two-step interaction inside the page: the first control
 *   (`settlement.pay`) opens a confirmation that sends nothing, the confirmation
 *   control (`settlement.confirm`) sends ONE
 *   `POST /api/salon-statements/{id}/pay` with the JSON body
 *   `{ paymentMethod: 'bank_transfer', paymentReference }` and an
 *   `Idempotency-Key` UUID header, and `settlement.cancel` closes the
 *   confirmation without sending anything.
 *
 *   The transfer reference is required: a blank one shows
 *   `settlement.referenceRequired` and sends nothing. The amount is never an
 *   input of the payer.
 *
 *   A failed payment keeps the reference the payer typed and the key of the
 *   confirmed action, so the retry is the same request (contracts/api.md
 *   section 2).
 *
 *   The messages live under `salonStatements.settlement` in
 *   `messages/{ar,en}/commissions.json`: title, amount, due, difference,
 *   approval, reference, referenceRequired, pay, confirm, cancel, paid,
 *   posting.on, posting.off, unavailable.title, unavailable.reason and
 *   error.title.
 */

import fs from 'node:fs'
import path from 'node:path'
import type { ComponentType } from 'react'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { createFormatting, FALLBACK_TIME_ZONE, resolveDateFormat } from '@/i18n/formatting'
import { renderWithIntl } from '@/test-utils/intl'

jest.mock('next/navigation', () => ({
  usePathname: () => '/c/test-shop/accounting/commission-settlements',
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ slug: 'test-shop', id: '3f73cf5f-e7d0-4413-b503-f209753cb14e' }),
}))

jest.mock('@/components/ui/toast', () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn(), info: jest.fn() },
}))

const SETTLEMENT_MODULE = '@/components/commissions/StatementSettlement'

const STATEMENT_ID = '3f73cf5f-e7d0-4413-b503-f209753cb14e'
const APPROVER = 'cb99c6cb-b829-4769-a9b2-5d683abb3b32'
const PAYER = '25ae5032-03ad-4588-81d8-3b5370aec6a6'
const REFERENCE = 'BANK-20261201-018'

type Locale = 'ar' | 'en'

function expectedInstant(locale: Locale, iso: string): string {
  return createFormatting({
    locale,
    channel: 'screen',
    dateFormat: resolveDateFormat(null, locale),
    timeFormat: null,
    timeZone: FALLBACK_TIME_ZONE,
    currency: null,
    referenceTime: new Date(),
  }).formatInstant(iso)
}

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
    throw new Error(
      'messages/' + locale + '/commissions.json must define ' + key +
        ' for the settlement component (tasks.md T038)',
    )
  }
  return value
}

/** True when the text is a UUID, whatever its case. */
function isUuid(value: unknown): boolean {
  if (typeof value !== 'string') return false
  const parts = value.split('-')
  const lengths = [8, 4, 4, 4, 12]
  if (parts.length !== lengths.length) return false
  return parts.every((part, index) => part.length === lengths[index] && isHex(part))
}

function isHex(text: string): boolean {
  if (text.length === 0) return false
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index)
    const digit = code >= 48 && code <= 57
    const lower = code >= 97 && code <= 102
    const upper = code >= 65 && code <= 70
    if (!digit && !lower && !upper) return false
  }
  return true
}

interface SettlementPayment {
  paymentMethod: string
  paymentReference: string
  paidBy: string
  paidAt: string
  autoPosted: boolean
  postingNote: string | null
}

interface SettlementStatement {
  id: string
  number: string
  month: string
  edition: number
  currency: string
  status: 'DRAFT' | 'APPROVED' | 'PAID'
  disposition: 'payable' | 'closed_zero' | 'carry_forward' | null
  due: string
  payable: string | null
  difference: string | null
  approval: { actorId: string; at: string } | null
  payment: SettlementPayment | null
  settlementEligible: boolean
  unavailableReason: string | null
  canPay: boolean
}

interface SettlementProps {
  statement: SettlementStatement
  onPaid?: (body: unknown) => void
  onRefresh?: () => void
}

async function loadComponent(specifier: string): Promise<ComponentType<SettlementProps>> {
  let loaded: Record<string, unknown>
  try {
    loaded = (await import(specifier)) as Record<string, unknown>
  } catch (error) {
    throw new Error(
      'The settlement component ' + specifier + ' does not exist yet (tasks.md T038): ' +
        String(error),
    )
  }
  const component = loaded.StatementSettlement
  if (typeof component !== 'function') {
    throw new Error(specifier + ' exports no StatementSettlement component (tasks.md T038)')
  }
  return component as ComponentType<SettlementProps>
}

/**
 * An approved payable statement of a two-decimal currency, so the exact amount,
 * the rounded settlement and the difference are three different texts.
 */
const APPROVED: SettlementStatement = {
  id: STATEMENT_ID,
  number: 'PAY-000123',
  month: '2026-11',
  edition: 1,
  currency: 'SAR',
  status: 'APPROVED',
  disposition: 'payable',
  due: '10.005',
  payable: '10.01',
  difference: null,
  approval: { actorId: APPROVER, at: '2026-12-01T07:00:00.000Z' },
  payment: null,
  settlementEligible: true,
  unavailableReason: null,
  canPay: true,
}

const PAID_ON = {
  id: STATEMENT_ID,
  status: 'PAID',
  currency: 'SAR',
  due: '10.005',
  settled: '10.01',
  difference: '0.005',
  paymentMethod: 'bank_transfer',
  paymentReference: REFERENCE,
  paidBy: PAYER,
  paidAt: '2026-12-01T08:00:00.000Z',
  autoPosted: true,
  postingNote: null,
  voucher: { type: 'commission_payout', id: STATEMENT_ID },
}

const PAID_OFF = {
  ...PAID_ON,
  autoPosted: false,
  postingNote: 'posting skipped: auto-post off',
  voucher: null,
}

interface RecordedCall {
  url: string
  method: string
  headers: Record<string, string>
  body: unknown
}

/** The headers of a request, whatever shape the client built them with. */
function headersOf(init?: RequestInit): Record<string, string> {
  const headers: Record<string, string> = {}
  const given = init?.headers
  if (!given) return headers

  if (Array.isArray(given)) {
    for (const [key, value] of given) headers[String(key).toLowerCase()] = String(value)
    return headers
  }

  const maybeHeaders = given as unknown as Headers
  if (typeof maybeHeaders.forEach === 'function') {
    maybeHeaders.forEach((value, key) => {
      headers[String(key).toLowerCase()] = String(value)
    })
    return headers
  }

  for (const [key, value] of Object.entries(given as Record<string, string>)) {
    headers[key.toLowerCase()] = String(value)
  }
  return headers
}

describe('station 4.6 US3: the payer interaction of the salon commission statement', () => {
  const originalFetch = global.fetch
  let calls: RecordedCall[]

  /** The API of the station, answering with the shapes of contracts/api.md. */
  function mockApi(answer: { status: number; body: unknown } = { status: 200, body: {} }): void {
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      const method = (init?.method ?? 'GET').toUpperCase()
      let body: unknown = null
      if (typeof init?.body === 'string') {
        try {
          body = JSON.parse(init.body)
        } catch {
          body = init.body
        }
      }
      calls.push({ url, method, headers: headersOf(init), body })

      return {
        ok: answer.status < 400,
        status: answer.status,
        json: async () => answer.body,
      } as Response
    }) as unknown as typeof fetch
  }

  beforeEach(() => {
    jest.clearAllMocks()
    calls = []
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  async function renderSettlement(
    statement: SettlementStatement,
    handlers: { onPaid?: (body: unknown) => void; onRefresh?: () => void } = {},
    locale: Locale = 'en',
  ) {
    const StatementSettlement = await loadComponent(SETTLEMENT_MODULE)
    return renderWithIntl(
      <StatementSettlement
        statement={statement}
        onPaid={handlers.onPaid}
        onRefresh={handlers.onRefresh}
      />,
      { locale },
    )
  }

  function posts(): RecordedCall[] {
    return calls.filter((call) => call.method === 'POST')
  }

  function label(key: string, locale: Locale = 'en'): string {
    return message(locale, 'salonStatements.settlement.' + key)
  }

  it('defines every settlement message in both catalogs', () => {
    const keys = [
      'title',
      'amount',
      'due',
      'difference',
      'approval',
      'reference',
      'referenceRequired',
      'pay',
      'confirm',
      'cancel',
      'paid',
      'posting.on',
      'posting.off',
      'unavailable.title',
      'unavailable.reason',
      'error.title',
    ]

    for (const locale of ['ar', 'en'] as const) {
      for (const key of keys) {
        expect(label(key, locale).length).toBeGreaterThan(0)
      }
    }
  })

  it('shows the minimum a settlement needs and nothing the payer may not see', async () => {
    mockApi()
    await renderSettlement(APPROVED)

    expect(await screen.findByText(label('title'))).toBeInTheDocument()
    expect(screen.getByText(label('payableAmount'))).toBeInTheDocument()
    expect(screen.queryByText(label('amount'))).toBeNull()
    expect(screen.getByText(label('due'))).toBeInTheDocument()
    expect(screen.getByText(label('approval'))).toBeInTheDocument()

    // The exact approved amount, the rounded settlement and the approval evidence.
    expect(screen.getByText('10.005')).toBeInTheDocument()
    expect(screen.getByText('10.01')).toBeInTheDocument()
    expect(screen.getByText(label('approverFallback'))).toBeInTheDocument()
    expect(screen.queryByText(new RegExp(APPROVER))).toBeNull()
    expect(screen.queryByText(/2026-12-01T07:00:00/)).toBeNull()
    const approvalValues = screen.getByText(label('approval')).parentElement?.querySelectorAll('dd')
    expect(approvalValues?.[1]?.textContent?.trim()).toBe(expectedInstant('en', APPROVED.approval!.at))

    // The amount is the server's: the payer cannot type one (FR-024).
    expect(screen.queryByDisplayValue('10.01')).toBeNull()
    expect(screen.queryByDisplayValue('10.005')).toBeNull()
    // The minimum evidence of contracts/api.md section 8, and no event list.
    expect(screen.queryByRole('table')).toBeNull()
    expect(calls).toHaveLength(0)
  })

  it('requires a transfer reference and sends nothing while it is blank', async () => {
    mockApi()
    await renderSettlement(APPROVED)

    fireEvent.click(await screen.findByRole('button', { name: label('pay') }))
    // The confirmation is a step of the page: no request was sent yet.
    expect(posts()).toHaveLength(0)

    const reference = screen.getByRole('textbox')
    fireEvent.change(reference, { target: { value: '   ' } })
    fireEvent.click(screen.getByRole('button', { name: label('confirm') }))

    expect(await screen.findByText(label('referenceRequired'))).toBeInTheDocument()
    expect(posts()).toHaveLength(0)
    expect(screen.queryByText(label('paid'))).toBeNull()
  })

  it('confirms the payment inside the page and sends one keyed request for the full amount', async () => {
    mockApi({ status: 200, body: PAID_ON })
    const onPaid = jest.fn()
    await renderSettlement(APPROVED, { onPaid })

    fireEvent.click(await screen.findByRole('button', { name: label('pay') }))
    expect(posts()).toHaveLength(0)

    fireEvent.change(screen.getByRole('textbox'), { target: { value: REFERENCE } })
    // Cancelling closes the confirmation and still sends nothing.
    fireEvent.click(screen.getByRole('button', { name: label('cancel') }))
    expect(posts()).toHaveLength(0)

    fireEvent.click(screen.getByRole('button', { name: label('pay') }))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: REFERENCE } })
    fireEvent.click(await screen.findByRole('button', { name: label('confirm') }))

    await waitFor(() => expect(posts()).toHaveLength(1))
    const [request] = posts()
    expect(request.url).toBe('/api/salon-statements/' + STATEMENT_ID + '/pay')
    // The client sends the method and the reference, never an amount.
    expect(request.body).toEqual({ paymentMethod: 'bank_transfer', paymentReference: REFERENCE })
    expect(isUuid(request.headers['idempotency-key'])).toBe(true)

    expect(await screen.findByText(label('paid'))).toBeInTheDocument()
    expect(screen.getByText(label('posting.on'))).toBeInTheDocument()
    expect(onPaid).toHaveBeenCalledTimes(1)
    expect(onPaid).toHaveBeenCalledWith(PAID_ON)

    // A paid statement offers no second payment.
    expect(screen.queryByRole('button', { name: label('pay') })).toBeNull()
    expect(posts()).toHaveLength(1)
  })

  it('reports the OFF outcome of a confirmed payment as durable evidence', async () => {
    mockApi({ status: 200, body: PAID_OFF })
    await renderSettlement(APPROVED)

    fireEvent.click(await screen.findByRole('button', { name: label('pay') }))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: REFERENCE } })
    fireEvent.click(await screen.findByRole('button', { name: label('confirm') }))

    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(await screen.findByText(label('paid'))).toBeInTheDocument()
    // A deliberate skip is not a posting: the payer reads it as such.
    expect(screen.getByText(label('posting.off'))).toBeInTheDocument()
    expect(screen.queryByText(label('posting.on'))).toBeNull()
  })

  it('shows the recorded evidence of a statement that was already paid', async () => {
    mockApi()
    await renderSettlement({
      ...APPROVED,
      status: 'PAID',
      difference: '0.005',
      payment: {
        paymentMethod: 'bank_transfer',
        paymentReference: REFERENCE,
        paidBy: PAYER,
        paidAt: '2026-12-01T08:00:00.000Z',
        autoPosted: false,
        postingNote: 'posting skipped: auto-post off',
      },
    })

    expect(await screen.findByText(label('paid'))).toBeInTheDocument()
    expect(screen.getByText(REFERENCE)).toBeInTheDocument()
    expect(screen.getByText('0.005')).toBeInTheDocument()
    expect(screen.getByText(label('posting.off'))).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: label('pay') })).toBeNull()
    expect(calls).toHaveLength(0)
  })

  it('offers no payment for a statement that cannot be settled, and says why', async () => {
    mockApi()
    const reason = 'The company currency cannot settle SAR.'
    await renderSettlement({
      ...APPROVED,
      settlementEligible: false,
      unavailableReason: reason,
    })

    expect(await screen.findByText(label('unavailable.title'))).toBeInTheDocument()
    expect(screen.getByText(reason)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: label('pay') })).toBeNull()
    expect(posts()).toHaveLength(0)
  })

  it('offers no payment to a person who may not pay', async () => {
    mockApi()
    await renderSettlement({ ...APPROVED, canPay: false })

    expect(screen.queryByRole('button', { name: label('pay') })).toBeNull()
    expect(posts()).toHaveLength(0)
  })

  it('recovers from a failed payment without losing the reference or the key', async () => {
    mockApi({
      status: 409,
      body: { code: 'CURRENCY_MISMATCH', error: 'The company currency cannot settle SAR.' },
    })
    const onPaid = jest.fn()
    await renderSettlement(APPROVED, { onPaid })

    fireEvent.click(await screen.findByRole('button', { name: label('pay') }))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: REFERENCE } })
    fireEvent.click(await screen.findByRole('button', { name: label('confirm') }))

    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(await screen.findByText(label('error.title'))).toBeInTheDocument()
    // A failed payment is never reported as a payment.
    expect(screen.queryByText(label('paid'))).toBeNull()
    expect(onPaid).not.toHaveBeenCalled()
    // The reference the payer typed is still there.
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe(REFERENCE)

    // The retry is the same confirmed action, so it carries the same key.
    mockApi({ status: 200, body: PAID_ON })
    const payAgain = screen.queryByRole('button', { name: label('pay') })
    if (payAgain) fireEvent.click(payAgain)
    fireEvent.click(await screen.findByRole('button', { name: label('confirm') }))

    await waitFor(() => expect(posts()).toHaveLength(2))
    expect(posts()[1].body).toEqual(posts()[0].body)
    expect(posts()[1].headers['idempotency-key']).toBe(posts()[0].headers['idempotency-key'])
    expect(await screen.findByText(label('paid'))).toBeInTheDocument()
    expect(onPaid).toHaveBeenCalledTimes(1)
  })


  it('gives a change of the reference after a failed payment a key of its own', async () => {
    mockApi({
      status: 409,
      body: { code: 'CURRENCY_MISMATCH', error: 'The company currency cannot settle SAR.' },
    })
    await renderSettlement(APPROVED)

    fireEvent.click(await screen.findByRole('button', { name: label('pay') }))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: REFERENCE } })
    fireEvent.click(await screen.findByRole('button', { name: label('confirm') }))
    await waitFor(() => expect(posts()).toHaveLength(1))

    // The payer corrects the reference: the request is another request, and
    // it carries a key of its own (the same key with another body would
    // answer a conflict of the key instead of settling).
    mockApi({ status: 200, body: PAID_ON })
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'BANK-20261201-019' } })
    fireEvent.click(await screen.findByRole('button', { name: label('confirm') }))

    await waitFor(() => expect(posts()).toHaveLength(2))
    expect(posts()[1].headers['idempotency-key']).not.toBe(posts()[0].headers['idempotency-key'])
    expect(posts()[1].body).toMatchObject({ paymentReference: 'BANK-20261201-019' })
  })
  it('renders the same settlement in Arabic', async () => {
    mockApi()
    await renderSettlement(APPROVED, {}, 'ar')

    expect(await screen.findByText(label('title', 'ar'))).toBeInTheDocument()
    expect(screen.getByRole('button', { name: label('pay', 'ar') })).toBeInTheDocument()
    // FR-045: the amounts keep Latin digits in both languages.
    expect(screen.getByText('10.01')).toBeInTheDocument()
    expect(screen.getByText('10.005')).toBeInTheDocument()
  })
})

/**
 * Station 4.6, P1-2 and P2-7: the settlement queue of the accounting payer
 * (contracts/api.md section 8).
 *
 * The queue of the payable statements reuses ONE settlement component for the
 * statement the accountant opens, and it answers ONE page of the queue. The
 * suite pins the two consequences of that reuse:
 *
 *   P1-2: the reference the payer typed and the key of the confirmed action
 *   belong to ONE statement. Opening the next statement starts again with an
 *   empty reference and a key of its own, and the confirmation names the
 *   statement it is about.
 *
 *   P2-7: the queue is paginated. The screen reads the page, the size and the
 *   total of the answer, so the statements of the next pages are reachable and
 *   can be opened like the ones of the first page.
 */

describe('station 4.6 P1-2 and P2-7: the settlement queue of the accounting payer', () => {
  const originalFetch = global.fetch
  let queueCalls: RecordedCall[]

  const SCREEN_MODULE = '@/components/commissions/CommissionSettlementsScreen'

  interface QueueItem {
    id: string
    number: string
    employeeId: string
    employeeName: string
    month: string
    edition: number
    currency: string
    amountDue: string
    payableAmount: string | null
    approval: { actorId: string; at: string } | null
    settlementEligible: boolean
    unavailableReason: string | null
  }

  /** The screen of the queue, resolved at run time like the component above. */
  async function loadScreen(): Promise<ComponentType> {
    const loaded = (await import(SCREEN_MODULE)) as Record<string, unknown>
    const component = loaded.CommissionSettlementsScreen
    if (typeof component !== 'function') {
      throw new Error(SCREEN_MODULE + ' exports no CommissionSettlementsScreen component')
    }
    return component as ComponentType
  }

  /** One payable statement of the queue. */
  function queueItem(index: number): QueueItem {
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
      // The payer reads who approved the statement, so every statement of the
      // queue is told apart by its approver.
      approval: { actorId: 'approver-' + number, at: '2026-12-01T07:00:00.000Z' },
      settlementEligible: true,
      unavailableReason: null,
    }
  }

  /**
   * The API of the station: the queue answers the page it is asked for, and
   * every statement answers its payment with the outcome the test needs.
   */
  function mockQueue(
    items: QueueItem[],
    payments: Record<string, { status: number; body: unknown }> = {},
  ): void {
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      const method = (init?.method ?? 'GET').toUpperCase()
      let body: unknown = null
      if (typeof init?.body === 'string') {
        try {
          body = JSON.parse(init.body)
        } catch {
          body = init.body
        }
      }
      queueCalls.push({ url, method, headers: headersOf(init), body })

      if (method === 'POST') {
        const match = /\/api\/salon-statements\/([^/?]+)\/pay/.exec(url)
        const answer = payments[match ? match[1] : ''] ?? { status: 200, body: {} }
        return {
          ok: answer.status < 400,
          status: answer.status,
          json: async () => answer.body,
        } as Response
      }

      const parsed = new URL(url, 'http://localhost')
      const page = Number(parsed.searchParams.get('page') ?? '1')
      const pageSize = Number(parsed.searchParams.get('pageSize') ?? '25')
      const first = (page - 1) * pageSize
      return {
        ok: true,
        status: 200,
        json: async () => ({
          items: items.slice(first, first + pageSize),
          page,
          pageSize,
          total: items.length,
        }),
      } as Response
    }) as unknown as typeof fetch
  }

  function labelOf(key: string): string {
    return message('en', 'salonStatements.' + key)
  }

  function payCalls(): RecordedCall[] {
    return queueCalls.filter((call) => call.method === 'POST')
  }

  /** The page of the queue a request asked for. */
  function pageOf(url: string): number {
    return Number(new URL(url, 'http://localhost').searchParams.get('page') ?? '1')
  }

  /** The numbers of the statements the queue shows. */
  function listedNumbers(): string[] {
    const rows = screen.getAllByRole('row') as HTMLTableRowElement[]
    return rows.slice(1).map((row) => row.cells[0]?.textContent?.trim() ?? '')
  }

  /**
   * The control that moves the queue to the next page. The pager of the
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
      'the settlement queue offers no control that moves it to the next page',
    )
  }

  function isNextName(element: HTMLElement): boolean {
    const name = element.getAttribute('aria-label') ?? element.textContent ?? ''
    return /next|التالي|الصفحة التالية/i.test(name)
  }

  /**
   * The box of the confirmation: the field of the reference and the control
   * that confirms it.
   */
  function confirmationBox(): HTMLElement {
    const input = screen.getByRole('textbox')
    const confirm = screen.getByRole('button', { name: labelOf('settlement.confirm') })
    let box: HTMLElement | null = input.parentElement
    while (box && !box.contains(confirm)) box = box.parentElement
    if (!box) {
      throw new Error(
        'the reference field and the confirmation control are not in the same box',
      )
    }
    return box
  }

  beforeEach(() => {
    jest.clearAllMocks()
    queueCalls = []
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('never carries the reference or the key of a statement into the next one', async () => {
    const first = queueItem(1)
    const second = queueItem(26)
    mockQueue([first, second], {
      // The payment of the first statement is refused, so its key is kept
      // for the retry and can be compared with the key of the next one.
      [first.id]: {
        status: 409,
        body: { code: 'CURRENCY_MISMATCH', error: 'The company currency cannot settle KWD.' },
      },
    })
    const Screen = await loadScreen()
    renderWithIntl(<Screen />)

    // The accountant opens the first statement and types its reference.
    const open = await screen.findAllByRole('button', { name: labelOf('actions.open') })
    fireEvent.click(open[0])
    fireEvent.click(await screen.findByRole('button', { name: labelOf('settlement.pay') }))
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'BANK-20261201-001' },
    })

    // The payment of the first statement is refused: the key is kept.
    fireEvent.click(screen.getByRole('button', { name: labelOf('settlement.confirm') }))
    await waitFor(() => expect(payCalls()).toHaveLength(1))
    const firstKey = payCalls()[0].headers['idempotency-key']
    expect(payCalls()[0].url).toBe('/api/salon-statements/' + first.id + '/pay')
    expect(payCalls()[0].body).toEqual({
      paymentMethod: 'bank_transfer',
      paymentReference: 'BANK-20261201-001',
    })

    // The accountant opens the next statement before confirming.
    fireEvent.click(screen.getAllByRole('button', { name: labelOf('actions.open') })[1])

    // The confirmation of the first statement is not the confirmation of the
    // next one: the next statement starts with an empty reference.
    const pay = screen.queryByRole('button', { name: labelOf('settlement.pay') })
    if (pay) fireEvent.click(pay)
    const reference = (await screen.findByRole('textbox')) as HTMLInputElement
    expect(reference.value).toBe('')

    // And with a key of its own.
    fireEvent.change(reference, { target: { value: 'BANK-20261201-026' } })
    fireEvent.click(screen.getByRole('button', { name: labelOf('settlement.confirm') }))
    await waitFor(() => expect(payCalls()).toHaveLength(2))
    expect(payCalls()[1].url).toBe('/api/salon-statements/' + second.id + '/pay')
    expect(payCalls()[1].body).toEqual({
      paymentMethod: 'bank_transfer',
      paymentReference: 'BANK-20261201-026',
    })
    expect(payCalls()[1].headers['idempotency-key']).not.toBe(firstKey)
  })

  it('names the statement inside the confirmation', async () => {
    const first = queueItem(1)
    const second = queueItem(26)
    mockQueue([first, second])
    const Screen = await loadScreen()
    renderWithIntl(<Screen />)

    const open = await screen.findAllByRole('button', { name: labelOf('actions.open') })
    fireEvent.click(open[0])
    fireEvent.click(await screen.findByRole('button', { name: labelOf('settlement.pay') }))

    // The payer reads which statement the confirmation is about.
    expect(confirmationBox().textContent).toContain(first.number)

    // And the confirmation of the next statement names the next statement.
    fireEvent.click(screen.getAllByRole('button', { name: labelOf('actions.open') })[1])
    const pay = screen.queryByRole('button', { name: labelOf('settlement.pay') })
    if (pay) fireEvent.click(pay)
    await screen.findByRole('textbox')
    expect(confirmationBox().textContent).toContain(second.number)
    expect(confirmationBox().textContent).not.toContain(first.number)
  })

  it('offers the pages of the queue and opens a statement of the next page', async () => {
    const items = Array.from({ length: 120 }, (_, index) => queueItem(index + 1))
    mockQueue(items)
    const Screen = await loadScreen()
    renderWithIntl(<Screen />)

    // The first page is the page the API answered.
    expect(await screen.findByText(items[0].number)).toBeInTheDocument()
    const firstPage = listedNumbers()
    expect(firstPage.length).toBeGreaterThan(0)
    expect(firstPage).not.toContain(items[items.length - 1].number)

    // The screen reads the pagination of the answer and moves to the next page.
    fireEvent.click(nextPageControl())
    await waitFor(() =>
      expect(queueCalls.some((call) => pageOf(call.url) === 2)).toBe(true),
    )
    await waitFor(() => {
      const numbers = listedNumbers()
      expect(numbers.some((number) => !firstPage.includes(number))).toBe(true)
    })

    // A statement of the next page opens like a statement of the first one.
    const opened = listedNumbers()[0]
    fireEvent.click(screen.getAllByRole('button', { name: labelOf('actions.open') })[0])
    expect(await screen.findByText('approver-' + opened)).toBeInTheDocument()
  })
})
