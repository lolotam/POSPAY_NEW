/**
 * Station 4.6, T041: the export interaction of the salon commission statement
 * (spec.md US4 and FR-045, contracts/csv.md sections 1 and 5, tasks.md T041).
 *
 * The suite renders the statement detail screen of the station with the real
 * message catalogs of the application and a mocked API that answers with the
 * shapes of the contract. It asserts what a person has to read and what the
 * screen may never do: offer the complete file of the statement, name the file
 * the server generated, label the file of a draft, send one request at a time
 * and report a failed download without offering a file.
 *
 * The export control of tasks.md T044 does not exist yet, so the suite fails on
 * the missing control until T044 lands; the type check of the repository stays
 * green meanwhile, because nothing is imported that does not exist.
 *
 * The contract this suite binds to:
 *
 *   The detail screen offers one export control whose label is
 *   `salonStatements.export.action`. It requests
 *   `GET /api/salon-statements/{id}/export` and, when the answer is a file, it
 *   offers a link whose label is `salonStatements.export.save` and whose
 *   `download` attribute is the filename of the `Content-Disposition` header of
 *   the answer. The filename is shown to the person as well, and it never
 *   carries employee text.
 *
 *   While the request is in flight the screen shows
 *   `salonStatements.export.downloading`, the control is disabled and no second
 *   request is sent. A failed answer shows `salonStatements.export.error` and
 *   offers no file. A statement whose state is `DRAFT` shows
 *   `salonStatements.export.draft`; an approved or paid statement does not.
 *
 *   The messages live under `salonStatements.export` in
 *   `messages/{ar,en}/commissions.json`: title, action, downloading, save, draft
 *   and error.
 */

import fs from 'node:fs'
import path from 'node:path'
import { fireEvent, screen, waitFor } from '@testing-library/react'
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

jest.mock('@/hooks', () => {
  const { useEffect, useRef } = jest.requireActual<typeof import('react')>('react')
  return {
    useRealtimeData: (callback: () => void) => {
      const ref = useRef(callback)
      ref.current = callback
      useEffect(() => {
        ref.current()
      }, [])
    },
  }
})

import { SalonStatementDetailScreen } from '@/components/commissions/SalonStatementDetailScreen'

const STATEMENT_ID = '3f73cf5f-e7d0-4413-b503-f209753cb14e'
const EMPLOYEE_ID = '1fd69cca-20de-4fe0-b8d7-e0fc646cd24d'
const APPROVER = 'cb99c6cb-b829-4769-a9b2-5d683abb3b32'
const FILENAME = 'salon-commission-PAY-000123-2026-11-e1.csv'
const EMPLOYEE_NAME = 'Sara Al-Ali'
const EXPORT_URL = '/api/salon-statements/' + STATEMENT_ID + '/export'
const DETAIL_URL = '/api/salon-statements/' + STATEMENT_ID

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
    throw new Error(
      'messages/' + locale + '/commissions.json must define ' + key +
        ' for the export of the statement (tasks.md T044)',
    )
  }
  return value
}

function label(key: string, locale: Locale = 'en'): string {
  return message(locale, 'salonStatements.export.' + key)
}

interface DetailBody {
  id: string
  number: string
  employee: { id: string; name: string }
  month: string
  edition: number
  currency: string
  status: string
  disposition: string | null
  eventCount: number
  totals: {
    gross: string
    deductions: string
    net: string
    carryIn: string
    due: string
    payable: string | null
    settled: string | null
    difference: string | null
  }
  carrySources: Array<{ id: string; number: string; month: string; edition: number; amount: string }>
  events: { page: number; pageSize: number; total: number; items: unknown[] }
  approvalEligible: boolean
  earliestApprovalAt: string | null
  approval: { actorId: string; at: string } | null
  reviewDigest: string
}

function detailOf(overrides: Partial<DetailBody> = {}): DetailBody {
  return {
    id: STATEMENT_ID,
    number: 'PAY-000123',
    employee: { id: EMPLOYEE_ID, name: EMPLOYEE_NAME },
    month: '2026-11',
    edition: 1,
    currency: 'KWD',
    status: 'APPROVED',
    disposition: 'payable',
    eventCount: 1,
    totals: {
      gross: '12.500',
      deductions: '0.000',
      net: '12.500',
      carryIn: '0.000',
      due: '12.500',
      payable: '12.500',
      settled: null,
      difference: null,
    },
    carrySources: [],
    events: { page: 1, pageSize: 25, total: 1, items: [] },
    approvalEligible: false,
    earliestApprovalAt: null,
    approval: { actorId: APPROVER, at: '2026-12-01T07:00:00.000Z' },
    reviewDigest: '3132333435363738393031323334353637383930313233343536373839303132',
    ...overrides,
  }
}

function detailResponse(body: DetailBody): Response {
  return {
    ok: true,
    status: 200,
    json: async () => body,
  } as unknown as Response
}

function exportResponse(status = 200, filename = FILENAME): Response {
  const quote = String.fromCharCode(34)
  return {
    ok: status < 400,
    status,
    headers: new Headers({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename=' + quote + filename + quote,
    }),
    blob: async () => new Blob(['record_type'], { type: 'text/csv' }),
    json: async () => ({ code: 'STATEMENT_NOT_FOUND' }),
    text: async () => '',
  } as unknown as Response
}

describe('station 4.6 US4: the export interaction of the salon commission statement', () => {
  const originalFetch = global.fetch
  const originalCreateObjectURL = URL.createObjectURL
  const originalRevokeObjectURL = URL.revokeObjectURL
  let urls: string[]

  beforeEach(() => {
    jest.clearAllMocks()
    urls = []
    ;(URL as unknown as { createObjectURL: (blob: Blob) => string }).createObjectURL = jest.fn(
      () => 'blob:salon-export',
    )
    ;(URL as unknown as { revokeObjectURL: (url: string) => void }).revokeObjectURL = jest.fn()
  })

  afterEach(() => {
    global.fetch = originalFetch
    ;(URL as unknown as { createObjectURL: (blob: Blob) => string }).createObjectURL =
      originalCreateObjectURL
    ;(URL as unknown as { revokeObjectURL: (url: string) => void }).revokeObjectURL =
      originalRevokeObjectURL
  })

  /** The API of the station: the detail of the statement and its export. */
  function mockApi(
    detail: DetailBody,
    answer: (url: string) => Promise<Response> | Response = () => exportResponse(),
  ): void {
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      urls.push(url)
      if (url === EXPORT_URL) return answer(url)
      // The detail screen asks for the page of the evidence it shows, so the
      // answer of the mock reads the path of the request and ignores its
      // query.
      if (url.split('?')[0] === DETAIL_URL) return detailResponse(detail)
      return { ok: false, status: 404, json: async () => ({}) } as unknown as Response
    }) as unknown as typeof fetch
  }

  function exportCalls(): string[] {
    return urls.filter((url) => url === EXPORT_URL)
  }

  function renderScreen(detail: DetailBody, locale: Locale = 'en') {
    mockApi(detail)
    return renderWithIntl(<SalonStatementDetailScreen />, { locale })
  }

  it('defines every export message in both catalogs', () => {
    const keys = ['title', 'action', 'downloading', 'save', 'draft', 'error']

    for (const locale of ['ar', 'en'] as const) {
      for (const key of keys) {
        expect(label(key, locale).length).toBeGreaterThan(0)
      }
    }
  })

  it('offers the export of the statement and names the file the server generated', async () => {
    renderScreen(detailOf())

    const action = await screen.findByRole('button', { name: label('action') })
    fireEvent.click(action)

    await waitFor(() => expect(exportCalls()).toHaveLength(1))
    const link = await screen.findByRole('link', { name: label('save') })
    expect(link.getAttribute('download')).toBe(FILENAME)
    expect(screen.getByText(FILENAME)).toBeInTheDocument()
    // The file is named by the server, never by the person it belongs to.
    expect(FILENAME).not.toContain('Sara')
  })

  it('labels the file of a draft as a draft', async () => {
    renderScreen(
      detailOf({ status: 'DRAFT', disposition: null, approval: null, approvalEligible: true }),
    )

    expect(await screen.findByText(label('draft'))).toBeInTheDocument()
    expect(screen.getByRole('button', { name: label('action') })).toBeInTheDocument()
  })

  it('leaves the file of an approved statement unlabelled', async () => {
    renderScreen(detailOf())

    await screen.findByRole('button', { name: label('action') })
    expect(screen.queryByText(label('draft'))).toBeNull()
  })

  it('sends one request while a download is in flight and disables the action', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = () => resolve()
    })

    mockApi(detailOf(), async () => {
      await gate
      return exportResponse()
    })
    renderWithIntl(<SalonStatementDetailScreen />)

    fireEvent.click(await screen.findByRole('button', { name: label('action') }))
    await waitFor(() => expect(exportCalls()).toHaveLength(1))

    expect(screen.getByText(label('downloading'))).toBeInTheDocument()
    const inFlight =
      screen.queryByRole('button', { name: label('action') }) ??
      screen.getByRole('button', { name: label('downloading') })
    expect(inFlight).toBeDisabled()
    fireEvent.click(inFlight)
    expect(exportCalls()).toHaveLength(1)

    release()
    await screen.findByRole('link', { name: label('save') })
    expect(exportCalls()).toHaveLength(1)
  })

  it('reports a failed download and offers no file', async () => {
    mockApi(detailOf(), () => exportResponse(500))
    renderWithIntl(<SalonStatementDetailScreen />)

    fireEvent.click(await screen.findByRole('button', { name: label('action') }))

    expect(await screen.findByText(label('error'))).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: label('save') })).toBeNull()
    expect(screen.queryByText(FILENAME)).toBeNull()
    expect(exportCalls()).toHaveLength(1)
  })

  it('renders the same export in Arabic', async () => {
    renderScreen(detailOf(), 'ar')

    fireEvent.click(await screen.findByRole('button', { name: label('action', 'ar') }))

    const link = await screen.findByRole('link', { name: label('save', 'ar') })
    expect(link.getAttribute('download')).toBe(FILENAME)
    // FR-045: the amounts and the filename keep Latin digits in both languages.
    expect(screen.getByText(FILENAME)).toBeInTheDocument()
    expect(screen.getAllByText('12.500').length).toBeGreaterThan(0)
  })
})
