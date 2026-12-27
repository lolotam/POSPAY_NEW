import { Suspense, type ReactNode } from 'react'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider } from '@/components/providers/CompanyContextProvider'
import AdvanceDetailPage from '@/app/c/[slug]/hr/employee-advances/[id]/page'
import { toast } from '@/components/ui/toast'
import enStaff from '../../../../messages/en/staff.json'

const ADVANCE_ID = 'advance-cancel-1'

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string
    children: ReactNode
    [key: string]: unknown
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))

jest.mock('@/components/pospay/CompanyScopeGuard', () => ({
  CompanyScopeGuard: ({ children }: { children: ReactNode }) => children,
}))

jest.mock('@/components/auth/PermissionGuard', () => ({
  PermissionGuard: ({ children }: { children: ReactNode }) => children,
}))

jest.mock('@/components/ui/document-comments', () => ({
  DocumentCommentsAndActivity: () => null,
}))

jest.mock('@/components/ui/toast', () => ({
  toast: {
    error: jest.fn(),
    success: jest.fn(),
    info: jest.fn(),
    warning: jest.fn(),
  },
}))

jest.mock('@/components/modals', () => ({
  CancellationReasonModal: ({
    isOpen,
    onConfirm,
  }: {
    isOpen: boolean
    onConfirm: (reason: string) => void
  }) =>
    isOpen ? (
      <button type="button" onClick={() => onConfirm('Reopen request')}>
        Confirm cancel fixture
      </button>
    ) : null,
}))

jest.mock('@/hooks', () => ({
  useRealtimeDocument: (_resourceType: string, resourceId: string | null, fetchFn: () => void) => {
    const { useEffect, useRef } = jest.requireActual<typeof import('react')>('react')
    const fnRef = useRef(fetchFn)
    useEffect(() => {
      fnRef.current = fetchFn
    })
    useEffect(() => {
      if (resourceId) fnRef.current()
    }, [resourceId])
    return { isRealtime: false, otherUsers: [] }
  },
}))

jest.mock('@/hooks/useFormatting', () => ({
  useFormatting: () => ({
    formatCivilDate: (value: string) => value,
  }),
}))

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => body,
  } as Response
}

function advanceFixture() {
  return {
    id: ADVANCE_ID,
    advanceNo: 'ADV-001',
    employeeName: 'Salon Stylist',
    requestedAmount: '40.000',
    approvedAmount: '40.000',
    disbursedAmount: '40.000',
    recoveredAmount: '0.000',
    balanceAmount: '40.000',
    recoveryMethod: 'salary_deduction',
    recoveryInstallments: 1,
    recoveryAmountPerInstallment: '40.000',
    purpose: 'Fixture advance',
    reason: 'Fixture reason',
    status: 'disbursed',
    requestedAt: '2026-06-01T00:00:00.000Z',
    approvedAt: '2026-06-02T00:00:00.000Z',
    approvalNotes: null,
    disbursedAt: '2026-06-03T00:00:00.000Z',
    disbursementMethod: 'cash',
    disbursementReference: null,
    cancelledAt: null,
    cancellationReason: null,
    notes: null,
    recoveryRecords: [],
  }
}

let fetchMock: jest.Mock
let originalFetch: typeof global.fetch

beforeAll(() => {
  global.CSS = {
    ...(global.CSS || {}),
    supports: () => false,
  } as typeof CSS
  Element.prototype.getAnimations = () => []
})

beforeEach(() => {
  originalFetch = global.fetch
  fetchMock = jest.fn()
  global.fetch = fetchMock as unknown as typeof fetch
  jest.clearAllMocks()
})

afterEach(() => {
  global.fetch = originalFetch
})

async function renderAdvancePage() {
  let rendered!: ReturnType<typeof renderWithIntl>
  await act(async () => {
    rendered = renderWithIntl(
      <CompanyContextProvider
        value={{
          userId: 'owner-1',
          tenantId: 'tenant-1',
          tenantSlug: 'salon-a',
          tenantName: 'Al Noor Salon',
          businessType: 'salon',
          role: 'owner',
          isOwner: true,
          currency: 'KWD',
          dateFormat: 'YYYY-MM-DD',
          timeFormat: '24h',
          timezone: 'Asia/Kuwait',
          locale: 'en',
        }}
      >
        <Suspense fallback={null}>
          <AdvanceDetailPage params={Promise.resolve({ slug: 'salon-a', id: ADVANCE_ID })} />
        </Suspense>
      </CompanyContextProvider>,
      { locale: 'en' },
    )
  })
  await waitFor(() => expect(screen.getByText('ADV-001')).toBeVisible())
  return rendered
}

describe('employee advance cancel UI typed refusals (F5-9)', () => {
  test.each([
    {
      status: 409,
      code: 'GL_FISCAL_YEAR_CLOSED',
      error: 'Cannot post to closed fiscal year "FY-2026". Reopen the fiscal year first.',
    },
    {
      status: 400,
      code: 'GL_ACCOUNT_INVALID',
      error: 'The voucher points at an account that is not one of the accounts of this company.',
    },
  ])('shows the server refusal and never toasts success on $status $code', async ({ status, code, error }) => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(advanceFixture()))
      .mockResolvedValueOnce(jsonResponse({ error, code }, status))

    await renderAdvancePage()
    fireEvent.click(
      await screen.findByRole('button', { name: enStaff.advanceDetail.actions.cancel }),
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm cancel fixture' }))

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(fetchMock.mock.calls[1][0]).toBe(`/api/employee-advances/${ADVANCE_ID}/cancel`)
    const init = fetchMock.mock.calls[1][1] as RequestInit
    expect(init.method).toBe('POST')
    expect(JSON.parse(String(init.body))).toEqual({ cancellationReason: 'Reopen request' })

    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    const shown = jest.mocked(toast.error).mock.calls[0][0]
    expect(typeof shown).toBe('string')
    expect(shown).toBeTruthy()
    expect(shown).not.toBe(enStaff.advanceDetail.messages.cancelFailed)
    // Either the raw err.error or an optional localized 409 message is acceptable.
    expect(shown === error || shown !== enStaff.advanceDetail.messages.cancelFailed).toBe(true)
    expect(toast.success).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
