/**
 * Station 4.6, T024: the approval interaction of the salon commission statement
 * (spec.md US2, FR-013 to FR-017 and FR-045, contracts/api.md sections 6, 7 and
 * 11).
 *
 * The suite renders the approval component of tasks.md T027 with the real
 * message catalogs of the application and a mocked API that answers with the
 * shapes of the contract. It asserts what a commission manager has to read and
 * what the component may never do: explain an open month and its authoritative
 * cutoff instant, refuse to approve a stale review, confirm the approval inside
 * the page before a single request is sent, name the terminal disposition of an
 * approved statement, identify a supplemental edition and never report an
 * approval that did not happen.
 *
 * The component does not exist yet, so it is resolved at run time: the suite
 * fails with the name of the missing module until T027 lands, and the type
 * check of the repository stays green meanwhile.
 *
 * The contract this suite binds to:
 *
 *   `src/components/commissions/StatementApproval.tsx` exports
 *   `StatementApproval`, a client component with the props
 *
 *     statement: {
 *       id, number, month, edition, currency,
 *       status: 'DRAFT' | 'APPROVED' | 'PAID',
 *       disposition: 'payable' | 'closed_zero' | 'carry_forward' | null,
 *       totals: { net, carryIn, due },
 *       carrySources: Array<{ id, number, month, edition, amount }>,
 *       reviewDigest: string | null,
 *       approvalEligible: boolean,
 *       approval: { actorId, at } | null,
 *       earliestApprovalAt?: string | null,   // the cutoff instant of §6
 *     }
 *     onRefresh?: () => void
 *     onApproved?: (body) => void
 *
 *   The approval is a two-step interaction inside the page: the first control
 *   (`approval.approve`) opens a confirmation that sends nothing, the
 *   confirmation control (`approval.confirm`) sends ONE
 *   `POST /api/salon-statements/{id}/approve` with the JSON body
 *   `{ reviewDigest }` and an `Idempotency-Key` UUID header, and
 *   `approval.cancel` closes the confirmation without sending anything.
 *
 *   The cutoff instant is rendered as the ISO 8601 UTC text the API returned,
 *   the way the other screens of the station render their dates.
 *
 *   The messages live under `salonStatements.approval` in
 *   `messages/{ar,en}/commissions.json`: title, approve, confirm, cancel,
 *   approved, refresh, supplement, cutoff, error.title, monthOpen.title,
 *   monthOpen.description, stale.title, stale.description and
 *   dispositions.{payable,closed_zero,carry_forward}.
 */

import type { ComponentType } from 'react'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { createFormatting, FALLBACK_TIME_ZONE, resolveDateFormat } from '@/i18n/formatting'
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

const APPROVAL_MODULE = '@/components/commissions/StatementApproval'

const STATEMENT_ID = '3f73cf5f-e7d0-4413-b503-f209753cb14e'
const SOURCE_ID = '8b2c4a55-2c2f-4f0e-9a1a-6a1f2b3c4d5e'
const REVIEW_DIGEST = '3132333435363738393031323334353637383930313233343536373839303132'
const CUTOFF = '2026-11-30T21:00:00.000Z'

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
      `messages/${locale}/commissions.json must define "${path}" for the approval component (tasks.md T027)`,
    )
  }
  return value
}

interface ApprovalStatement {
  id: string
  number: string
  month: string
  edition: number
  currency: string
  status: 'DRAFT' | 'APPROVED' | 'PAID'
  disposition: 'payable' | 'closed_zero' | 'carry_forward' | null
  totals: { net: string; carryIn: string; due: string }
  carrySources: Array<{ id: string; number: string; month: string; edition: number; amount: string }>
  reviewDigest: string | null
  approvalEligible: boolean
  approval: { actorId: string; at: string } | null
  earliestApprovalAt?: string | null
}

interface ApprovalProps {
  statement: ApprovalStatement
  onRefresh?: () => void
  onApproved?: (body: unknown) => void
}

async function loadComponent(specifier: string): Promise<ComponentType<ApprovalProps>> {
  let loaded: Record<string, unknown>
  try {
    loaded = (await import(specifier)) as Record<string, unknown>
  } catch (error) {
    throw new Error(
      `The approval component ${specifier} does not exist yet (tasks.md T027): ${String(error)}`,
    )
  }
  const component = loaded.StatementApproval
  if (typeof component !== 'function') {
    throw new Error(`${specifier} exports no StatementApproval component (tasks.md T027)`)
  }
  return component as ComponentType<ApprovalProps>
}

const DRAFT: ApprovalStatement = {
  id: STATEMENT_ID,
  number: 'PAY-000123',
  month: '2026-11',
  edition: 1,
  currency: 'KWD',
  status: 'DRAFT',
  disposition: null,
  totals: { net: '18.000', carryIn: '0.000', due: '18.000' },
  carrySources: [],
  reviewDigest: REVIEW_DIGEST,
  approvalEligible: true,
  approval: null,
  earliestApprovalAt: null,
}

interface RecordedCall {
  url: string
  method: string
  headers: Record<string, string>
  body: unknown
}

describe('station 4.6 US2: the approval interaction of the salon commission statement', () => {
  const originalFetch = global.fetch
  let calls: RecordedCall[]

  /** The API of the station, answering with the shapes of contracts/api.md. */
  function mockApi(answer: { status: number; body: unknown } = { status: 200, body: {} }): void {
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      const method = (init?.method ?? 'GET').toUpperCase()
      const headers: Record<string, string> = {}
      const given = init?.headers
      if (given && typeof given === 'object' && !Array.isArray(given)) {
        for (const [key, value] of Object.entries(given as Record<string, string>)) {
          headers[key.toLowerCase()] = value
        }
      }
      let body: unknown = null
      if (typeof init?.body === 'string') {
        try {
          body = JSON.parse(init.body)
        } catch {
          body = init.body
        }
      }
      calls.push({ url, method, headers, body })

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

  async function renderApproval(
    statement: ApprovalStatement,
    handlers: { onRefresh?: () => void; onApproved?: (body: unknown) => void } = {},
    locale: Locale = 'en',
  ) {
    const StatementApproval = await loadComponent(APPROVAL_MODULE)
    return renderWithIntl(
      <StatementApproval
        statement={statement}
        onRefresh={handlers.onRefresh}
        onApproved={handlers.onApproved}
      />,
      { locale },
    )
  }

  function posts(): RecordedCall[] {
    return calls.filter((call) => call.method === 'POST')
  }

  it('explains an open month and its authoritative cutoff instant without sending anything', async () => {
    mockApi()
    await renderApproval({ ...DRAFT, earliestApprovalAt: CUTOFF })

    expect(await screen.findByText(message('en', 'salonStatements.approval.monthOpen.title'))).toBeInTheDocument()
    expect(
      screen.getByText(message('en', 'salonStatements.approval.monthOpen.description')),
    ).toBeInTheDocument()
    expect(screen.getByText(message('en', 'salonStatements.approval.cutoff'))).toBeInTheDocument()
    // The instant the server returned, as the screens of the station render dates.
    const cutoffLabel = screen.getByText(message('en', 'salonStatements.approval.cutoff'))
    const cutoffValue = cutoffLabel.nextElementSibling?.textContent?.trim() ?? ''
    expect(cutoffValue).toBe(expectedInstant('en', CUTOFF))
    expect(cutoffValue).not.toMatch(/2026-11-30T21:00:00/)

    // Reading the explanation is not an approval: nothing was sent.
    expect(calls).toHaveLength(0)
  })

  it('explains a 409 MONTH_OPEN refusal and never reports an approval', async () => {
    mockApi({
      status: 409,
      body: { code: 'MONTH_OPEN', error: 'The month is still open.', earliestApprovalAt: CUTOFF },
    })
    const onApproved = jest.fn()
    await renderApproval(DRAFT, { onApproved })

    fireEvent.click(
      await screen.findByRole('button', { name: message('en', 'salonStatements.approval.approve') }),
    )
    fireEvent.click(
      await screen.findByRole('button', { name: message('en', 'salonStatements.approval.confirm') }),
    )

    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(await screen.findByText(message('en', 'salonStatements.approval.monthOpen.title'))).toBeInTheDocument()
    const cutoffLabel = screen.getByText(message('en', 'salonStatements.approval.cutoff'))
    const cutoffValue = cutoffLabel.nextElementSibling?.textContent?.trim() ?? ''
    expect(cutoffValue).toBe(expectedInstant('en', CUTOFF))
    expect(cutoffValue).not.toMatch(/2026-11-30T21:00:00/)
    expect(screen.queryByText(message('en', 'salonStatements.approval.approved'))).toBeNull()
    expect(onApproved).not.toHaveBeenCalled()
  })

  it('asks for a fresh review when the evidence changed and sends no second approval', async () => {
    mockApi({
      status: 409,
      body: { code: 'STALE_REVIEW', error: 'The statement changed. Refresh and review it.' },
    })
    const onRefresh = jest.fn()
    const onApproved = jest.fn()
    await renderApproval(DRAFT, { onRefresh, onApproved })

    fireEvent.click(
      await screen.findByRole('button', { name: message('en', 'salonStatements.approval.approve') }),
    )
    fireEvent.click(
      await screen.findByRole('button', { name: message('en', 'salonStatements.approval.confirm') }),
    )

    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(await screen.findByText(message('en', 'salonStatements.approval.stale.title'))).toBeInTheDocument()
    expect(
      screen.getByText(message('en', 'salonStatements.approval.stale.description')),
    ).toBeInTheDocument()
    expect(onApproved).not.toHaveBeenCalled()

    // The only offered action is the refresh of the evidence.
    fireEvent.click(
      screen.getByRole('button', { name: message('en', 'salonStatements.approval.refresh') }),
    )
    expect(onRefresh).toHaveBeenCalledTimes(1)
    expect(posts()).toHaveLength(1)
  })

  it('confirms the approval inside the page and sends one keyed request', async () => {
    const approved = {
      id: STATEMENT_ID,
      status: 'APPROVED',
      disposition: 'payable',
      due: '18.000',
      currency: 'KWD',
      approvedBy: 'cb99c6cb-b829-4769-a9b2-5d683abb3b32',
      approvedAt: '2026-12-01T07:00:00Z',
    }
    mockApi({ status: 200, body: approved })
    const onApproved = jest.fn()
    await renderApproval(DRAFT, { onApproved })

    fireEvent.click(
      await screen.findByRole('button', { name: message('en', 'salonStatements.approval.approve') }),
    )

    // The confirmation is a step of the page: no request was sent yet.
    expect(posts()).toHaveLength(0)
    await screen.findByRole('button', {
      name: message('en', 'salonStatements.approval.confirm'),
    })

    // Cancelling closes the confirmation and still sends nothing.
    fireEvent.click(screen.getByRole('button', { name: message('en', 'salonStatements.approval.cancel') }))
    expect(posts()).toHaveLength(0)

    fireEvent.click(
      screen.getByRole('button', { name: message('en', 'salonStatements.approval.approve') }),
    )
    fireEvent.click(
      await screen.findByRole('button', { name: message('en', 'salonStatements.approval.confirm') }),
    )

    await waitFor(() => expect(posts()).toHaveLength(1))
    const [request] = posts()
    expect(request.url).toBe(`/api/salon-statements/${STATEMENT_ID}/approve`)
    expect(request.body).toEqual({ reviewDigest: REVIEW_DIGEST })
    // One key for the confirmed action (contracts/api.md section 2).
    expect(request.headers['idempotency-key']).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    )

    expect(await screen.findByText(message('en', 'salonStatements.approval.approved'))).toBeInTheDocument()
    expect(onApproved).toHaveBeenCalledTimes(1)
    expect(onApproved).toHaveBeenCalledWith(approved)

    // An approved statement offers no second approval.
    expect(
      screen.queryByRole('button', { name: message('en', 'salonStatements.approval.approve') }),
    ).toBeNull()
    expect(posts()).toHaveLength(1)
  })

  it('reports a failed approval as an error and never as an approval', async () => {
    mockApi({ status: 500, body: { code: 'POSTING_FAILED', error: 'The approval failed.' } })
    const onApproved = jest.fn()
    await renderApproval(DRAFT, { onApproved })

    fireEvent.click(
      await screen.findByRole('button', { name: message('en', 'salonStatements.approval.approve') }),
    )
    fireEvent.click(
      await screen.findByRole('button', { name: message('en', 'salonStatements.approval.confirm') }),
    )

    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(await screen.findByText(message('en', 'salonStatements.approval.error.title'))).toBeInTheDocument()
    expect(screen.queryByText(message('en', 'salonStatements.approval.approved'))).toBeNull()
    expect(onApproved).not.toHaveBeenCalled()
  })

  it('keeps the confirmation and Idempotency-Key across a transport failure so retry replays the approval', async () => {
    const approved = {
      id: STATEMENT_ID,
      status: 'APPROVED',
      disposition: 'payable',
      due: '18.000',
      currency: 'KWD',
      approvedBy: 'cb99c6cb-b829-4769-a9b2-5d683abb3b32',
      approvedAt: '2026-12-01T07:00:00Z',
    }
    let attemptIndex = 0
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      const method = (init?.method ?? 'GET').toUpperCase()
      const headers: Record<string, string> = {}
      const given = init?.headers
      if (given && typeof given === 'object' && !Array.isArray(given)) {
        for (const [key, value] of Object.entries(given as Record<string, string>)) {
          headers[key.toLowerCase()] = value
        }
      }
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null
      calls.push({ url, method, headers, body })

      attemptIndex += 1
      if (attemptIndex === 1) {
        throw new TypeError('Failed to fetch')
      }
      return {
        ok: true,
        status: 200,
        json: async () => approved,
      } as Response
    }) as unknown as typeof fetch

    const onApproved = jest.fn()
    await renderApproval(DRAFT, { onApproved })

    fireEvent.click(
      await screen.findByRole('button', { name: message('en', 'salonStatements.approval.approve') }),
    )
    fireEvent.click(
      await screen.findByRole('button', { name: message('en', 'salonStatements.approval.confirm') }),
    )

    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(await screen.findByText(message('en', 'salonStatements.approval.error.title'))).toBeInTheDocument()
    expect(screen.queryByText(message('en', 'salonStatements.approval.approved'))).toBeNull()
    expect(onApproved).not.toHaveBeenCalled()

    // Retry directly from the still-open confirmation step: exact same Idempotency-Key.
    fireEvent.click(
      screen.getByRole('button', { name: message('en', 'salonStatements.approval.confirm') }),
    )

    await waitFor(() => expect(posts()).toHaveLength(2))
    const [first, second] = posts()
    expect(second.headers['idempotency-key']).toBe(first.headers['idempotency-key'])
    expect(second.body).toEqual({ reviewDigest: REVIEW_DIGEST })
    expect(await screen.findByText(message('en', 'salonStatements.approval.approved'))).toBeInTheDocument()
    expect(onApproved).toHaveBeenCalledTimes(1)
    expect(onApproved).toHaveBeenCalledWith(approved)
  })

  it('uses a new Idempotency-Key if reviewDigest changes after a transport failure', async () => {
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      const method = (init?.method ?? 'GET').toUpperCase()
      const headers: Record<string, string> = {}
      const given = init?.headers
      if (given && typeof given === 'object' && !Array.isArray(given)) {
        for (const [key, value] of Object.entries(given as Record<string, string>)) {
          headers[key.toLowerCase()] = value
        }
      }
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null
      calls.push({ url, method, headers, body })
      throw new TypeError('Failed to fetch')
    }) as unknown as typeof fetch

    const view = await renderApproval(DRAFT)
    fireEvent.click(
      await screen.findByRole('button', { name: message('en', 'salonStatements.approval.approve') }),
    )
    fireEvent.click(
      await screen.findByRole('button', { name: message('en', 'salonStatements.approval.confirm') }),
    )
    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(await screen.findByText(message('en', 'salonStatements.approval.error.title'))).toBeInTheDocument()

    const nextDigest = 'a'.repeat(64)
    const StatementApproval = await loadComponent(APPROVAL_MODULE)
    view.rerender(<StatementApproval statement={{ ...DRAFT, reviewDigest: nextDigest }} />)

    fireEvent.click(
      await screen.findByRole('button', { name: message('en', 'salonStatements.approval.approve') }),
    )
    fireEvent.click(
      await screen.findByRole('button', { name: message('en', 'salonStatements.approval.confirm') }),
    )
    await waitFor(() => expect(posts()).toHaveLength(2))
    expect(posts()[1].headers['idempotency-key']).not.toBe(posts()[0].headers['idempotency-key'])
    expect(posts()[1].body).toEqual({ reviewDigest: nextDigest })
  })

  it('reuses the same Idempotency-Key if Cancel is clicked and confirmation is reopened after a lost response', async () => {
    const approved = {
      id: STATEMENT_ID,
      status: 'APPROVED',
      disposition: 'payable',
      due: '18.000',
      currency: 'KWD',
      approvedBy: 'cb99c6cb-b829-4769-a9b2-5d683abb3b32',
      approvedAt: '2026-12-01T07:00:00Z',
    }
    let attemptIndex = 0
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      const method = (init?.method ?? 'GET').toUpperCase()
      const headers: Record<string, string> = {}
      const given = init?.headers
      if (given && typeof given === 'object' && !Array.isArray(given)) {
        for (const [key, value] of Object.entries(given as Record<string, string>)) {
          headers[key.toLowerCase()] = value
        }
      }
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null
      calls.push({ url, method, headers, body })

      attemptIndex += 1
      if (attemptIndex === 1) {
        throw new TypeError('Failed to fetch')
      }
      return {
        ok: true,
        status: 200,
        json: async () => approved,
      } as Response
    }) as unknown as typeof fetch

    const onApproved = jest.fn()
    await renderApproval(DRAFT, { onApproved })

    fireEvent.click(
      await screen.findByRole('button', { name: message('en', 'salonStatements.approval.approve') }),
    )
    fireEvent.click(
      await screen.findByRole('button', { name: message('en', 'salonStatements.approval.confirm') }),
    )

    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(await screen.findByText(message('en', 'salonStatements.approval.error.title'))).toBeInTheDocument()

    // Close the confirmation and reopen it for the same (statement.id, reviewDigest).
    fireEvent.click(screen.getByRole('button', { name: message('en', 'salonStatements.approval.cancel') }))
    fireEvent.click(
      await screen.findByRole('button', { name: message('en', 'salonStatements.approval.approve') }),
    )
    fireEvent.click(
      await screen.findByRole('button', { name: message('en', 'salonStatements.approval.confirm') }),
    )

    await waitFor(() => expect(posts()).toHaveLength(2))
    expect(posts()[1].headers['idempotency-key']).toBe(posts()[0].headers['idempotency-key'])
    expect(await screen.findByText(message('en', 'salonStatements.approval.approved'))).toBeInTheDocument()
    expect(onApproved).toHaveBeenCalledTimes(1)
  })

  it('reuses the same Idempotency-Key across a 502 response so retry replays the approval', async () => {
    const approved = {
      id: STATEMENT_ID,
      status: 'APPROVED',
      disposition: 'payable',
      due: '18.000',
      currency: 'KWD',
      approvedBy: 'cb99c6cb-b829-4769-a9b2-5d683abb3b32',
      approvedAt: '2026-12-01T07:00:00Z',
    }
    let attemptIndex = 0
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      const method = (init?.method ?? 'GET').toUpperCase()
      const headers: Record<string, string> = {}
      const given = init?.headers
      if (given && typeof given === 'object' && !Array.isArray(given)) {
        for (const [key, value] of Object.entries(given as Record<string, string>)) {
          headers[key.toLowerCase()] = value
        }
      }
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null
      calls.push({ url, method, headers, body })

      attemptIndex += 1
      if (attemptIndex === 1) {
        return {
          ok: false,
          status: 502,
          json: async () => ({ error: 'Bad Gateway' }),
        } as Response
      }
      return {
        ok: true,
        status: 200,
        json: async () => approved,
      } as Response
    }) as unknown as typeof fetch

    const onApproved = jest.fn()
    await renderApproval(DRAFT, { onApproved })

    fireEvent.click(
      await screen.findByRole('button', { name: message('en', 'salonStatements.approval.approve') }),
    )
    fireEvent.click(
      await screen.findByRole('button', { name: message('en', 'salonStatements.approval.confirm') }),
    )

    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(await screen.findByText(message('en', 'salonStatements.approval.error.title'))).toBeInTheDocument()

    fireEvent.click(
      screen.getByRole('button', { name: message('en', 'salonStatements.approval.confirm') }),
    )

    await waitFor(() => expect(posts()).toHaveLength(2))
    expect(posts()[1].headers['idempotency-key']).toBe(posts()[0].headers['idempotency-key'])
    expect(await screen.findByText(message('en', 'salonStatements.approval.approved'))).toBeInTheDocument()
    expect(onApproved).toHaveBeenCalledTimes(1)
  })

  it('disables Cancel while in flight and ignores a late answer after reviewDigest changes', async () => {
    let resolveFirst: ((value: Response) => void) | undefined
    global.fetch = jest.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      const method = (init?.method ?? 'GET').toUpperCase()
      const headers: Record<string, string> = {}
      const given = init?.headers
      if (given && typeof given === 'object' && !Array.isArray(given)) {
        for (const [key, value] of Object.entries(given as Record<string, string>)) {
          headers[key.toLowerCase()] = value
        }
      }
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null
      calls.push({ url, method, headers, body })

      return new Promise<Response>((resolve) => {
        resolveFirst = resolve
      })
    }) as unknown as typeof fetch

    const onApproved = jest.fn()
    const view = await renderApproval(DRAFT, { onApproved })

    fireEvent.click(
      await screen.findByRole('button', { name: message('en', 'salonStatements.approval.approve') }),
    )
    fireEvent.click(
      await screen.findByRole('button', { name: message('en', 'salonStatements.approval.confirm') }),
    )

    await waitFor(() => expect(posts()).toHaveLength(1))
    const cancelButton = screen.getByRole('button', {
      name: message('en', 'salonStatements.approval.cancel'),
    })
    expect(cancelButton).toBeDisabled()
    fireEvent.click(cancelButton)
    expect(
      screen.getByRole('button', { name: message('en', 'salonStatements.approval.cancel') }),
    ).toBeInTheDocument()

    // A realtime refresh supplies a new reviewDigest while the first request is in flight.
    const nextDigest = 'b'.repeat(64)
    const StatementApproval = await loadComponent(APPROVAL_MODULE)
    view.rerender(
      <StatementApproval
        statement={{ ...DRAFT, reviewDigest: nextDigest }}
        onApproved={onApproved}
      />,
    )

    resolveFirst?.({
      ok: true,
      status: 200,
      json: async () => ({ disposition: 'payable' }),
    } as Response)

    // Allow microtasks to settle; the stale answer must not report approval or invoke onApproved.
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(screen.queryByText(message('en', 'salonStatements.approval.approved'))).toBeNull()
    expect(onApproved).not.toHaveBeenCalled()
    expect(
      screen.getByRole('button', { name: message('en', 'salonStatements.approval.approve') }),
    ).toBeInTheDocument()
  })

  it('resets state cleanly on A -> B -> A while in flight and ignores the late A response', async () => {
    let resolveFirst: ((value: Response) => void) | undefined
    let callIndex = 0
    global.fetch = jest.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      const method = (init?.method ?? 'GET').toUpperCase()
      const headers: Record<string, string> = {}
      const given = init?.headers
      if (given && typeof given === 'object' && !Array.isArray(given)) {
        for (const [key, value] of Object.entries(given as Record<string, string>)) {
          headers[key.toLowerCase()] = value
        }
      }
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null
      calls.push({ url, method, headers, body })

      callIndex += 1
      if (callIndex === 1) {
        return new Promise<Response>((resolve) => {
          resolveFirst = resolve
        })
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({ disposition: 'payable' }),
      } as Response)
    }) as unknown as typeof fetch

    const onApproved = jest.fn()
    const view = await renderApproval(DRAFT, { onApproved })
    const StatementApproval = await loadComponent(APPROVAL_MODULE)

    fireEvent.click(
      await screen.findByRole('button', { name: message('en', 'salonStatements.approval.approve') }),
    )
    fireEvent.click(
      await screen.findByRole('button', { name: message('en', 'salonStatements.approval.confirm') }),
    )
    await waitFor(() => expect(posts()).toHaveLength(1))

    // Scope changes A -> B -> A while the first A request is still in flight.
    view.rerender(
      <StatementApproval
        statement={{ ...DRAFT, reviewDigest: 'c'.repeat(64) }}
        onApproved={onApproved}
      />,
    )
    view.rerender(<StatementApproval statement={DRAFT} onApproved={onApproved} />)

    resolveFirst?.({
      ok: true,
      status: 200,
      json: async () => ({ disposition: 'payable' }),
    } as Response)
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(screen.queryByText(message('en', 'salonStatements.approval.approved'))).toBeNull()
    expect(onApproved).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: message('en', 'salonStatements.approval.cancel') })).toBeNull()

    // Re-approving on the clean remounted A instance sends a fresh Idempotency-Key.
    fireEvent.click(
      await screen.findByRole('button', { name: message('en', 'salonStatements.approval.approve') }),
    )
    fireEvent.click(
      await screen.findByRole('button', { name: message('en', 'salonStatements.approval.confirm') }),
    )
    await waitFor(() => expect(posts()).toHaveLength(2))
    expect(posts()[1].headers['idempotency-key']).not.toBe(posts()[0].headers['idempotency-key'])
    expect(await screen.findByText(message('en', 'salonStatements.approval.approved'))).toBeInTheDocument()
    expect(onApproved).toHaveBeenCalledTimes(1)
  })

  it('ignores a late approval response after the component unmounts', async () => {
    let resolveFirst: ((value: Response) => void) | undefined
    global.fetch = jest.fn(() => {
      return new Promise<Response>((resolve) => {
        resolveFirst = resolve
      })
    }) as unknown as typeof fetch

    const { toast } = jest.requireMock('@/components/ui/toast') as {
      toast: { success: jest.Mock; error: jest.Mock }
    }
    const onApproved = jest.fn()
    const view = await renderApproval(DRAFT, { onApproved })

    fireEvent.click(
      await screen.findByRole('button', { name: message('en', 'salonStatements.approval.approve') }),
    )
    fireEvent.click(
      await screen.findByRole('button', { name: message('en', 'salonStatements.approval.confirm') }),
    )
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1))

    view.unmount()
    resolveFirst?.({
      ok: true,
      status: 200,
      json: async () => ({ disposition: 'payable' }),
    } as Response)
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(onApproved).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('names the terminal disposition of an approved statement and offers no approval', async () => {
    mockApi()
    const dispositions: Array<ApprovalStatement['disposition']> = [
      'payable',
      'closed_zero',
      'carry_forward',
    ]

    for (const disposition of dispositions) {
      const view = await renderApproval({
        ...DRAFT,
        status: 'APPROVED',
        disposition,
        approvalEligible: false,
        reviewDigest: null,
        approval: { actorId: 'cb99c6cb-b829-4769-a9b2-5d683abb3b32', at: '2026-12-01T07:00:00Z' },
      })

      expect(
        await screen.findByText(message('en', `salonStatements.approval.dispositions.${disposition}`)),
      ).toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: message('en', 'salonStatements.approval.approve') }),
      ).toBeNull()
      expect(posts()).toHaveLength(0)

      view.unmount()
    }

    // A paid statement is terminal as well.
    await renderApproval({
      ...DRAFT,
      status: 'PAID',
      disposition: 'payable',
      approvalEligible: false,
      reviewDigest: null,
      approval: { actorId: 'cb99c6cb-b829-4769-a9b2-5d683abb3b32', at: '2026-12-01T07:00:00Z' },
    })
    expect(
      screen.queryByRole('button', { name: message('en', 'salonStatements.approval.approve') }),
    ).toBeNull()
  })

  it('identifies a supplemental edition and the carry it consumes', async () => {
    mockApi()
    await renderApproval({
      ...DRAFT,
      number: 'PAY-000131',
      edition: 2,
      totals: { net: '10.000', carryIn: '-3.000', due: '7.000' },
      carrySources: [
        { id: SOURCE_ID, number: 'PAY-000118', month: '2026-10', edition: 1, amount: '-3.000' },
      ],
    })

    // A supplement of the original month, named as such (FR-015).
    expect(await screen.findByText(message('en', 'salonStatements.approval.supplement'))).toBeInTheDocument()
    expect(screen.getByText('PAY-000131')).toBeInTheDocument()
    expect(screen.getByText('2')).toBeInTheDocument()

    // The carried source it consumes stays readable.
    expect(screen.getByText('PAY-000118')).toBeInTheDocument()
    expect(screen.getByText('-3.000')).toBeInTheDocument()
  })

  it('renders the same approval in Arabic', async () => {
    mockApi()
    await renderApproval(DRAFT, {}, 'ar')

    expect(await screen.findByText(message('ar', 'salonStatements.approval.title'))).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: message('ar', 'salonStatements.approval.approve') }),
    ).toBeInTheDocument()
    // FR-045: the amounts keep Latin digits in both languages.
    expect(screen.getByText('18.000')).toBeInTheDocument()
  })
})
