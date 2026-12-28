/**
 * Independent F5 UI tests — Phase B (specs/033-salon-phase4-e2e-closure/payroll-corrections.md §6.3 F5-9).
 *
 * The HR advance detail page must surface the typed cancel refusals of the
 * cancel route (err.error) through the error toast and must never show the
 * success toast for a non-OK response (the pre-Phase-B swallow answers 200,
 * so this also guards the UI against a lying success).
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import AdvanceDetailPage from '@/app/c/[slug]/hr/employee-advances/[id]/page'
import { toast } from '@/components/ui/toast'
import enStaff from '../../../../../../../../messages/en/staff.json'
import enUi from '../../../../../../../../messages/en/ui.json'

const ADVANCE_ID = 'adv-f5-ui-0001'

jest.mock('next-auth/react', () => ({
  useSession: () => ({
    data: { user: { id: 'user-1', tenantId: 'tenant-1', role: 'owner', isOwner: true } },
    status: 'authenticated',
  }),
}))

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string
    children: React.ReactNode
    [key: string]: unknown
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))

jest.mock('@/hooks', () => ({
  useRealtimeDocument: (_resourceType: string, resourceId: string | null, fetchFn: () => void) => {
    const { useEffect, useRef } = jest.requireActual<typeof import('react')>('react')
    const fnRef = useRef(fetchFn)
    useEffect(() => {
      fnRef.current = fetchFn
    })
    useEffect(() => {
      if (resourceId) {
        fnRef.current()
      }
    }, [resourceId])
    return { isRealtime: false, otherUsers: [] }
  },
}))

jest.mock('@/hooks/useCurrency', () => ({
  useCurrency: () => ({ currency: 'KWD' }),
}))

jest.mock('@/hooks/useFormatting', () => ({
  useFormatting: () => ({ formatCivilDate: (value: string) => value }),
}))

jest.mock('@/components/ui/toast', () => ({
  toast: {
    error: jest.fn(),
    success: jest.fn(),
    info: jest.fn(),
    warning: jest.fn(),
  },
}))

jest.mock('@/components/pospay/CompanyScopeGuard', () => ({
  CompanyScopeGuard: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))

jest.mock('@/components/auth/PermissionGuard', () => ({
  PermissionGuard: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))

jest.mock('@/components/ui/page-header', () => ({
  Breadcrumb: () => null,
}))

jest.mock('@/components/ui/document-comments', () => ({
  DocumentCommentsAndActivity: () => null,
}))

jest.mock('@/app/c/[slug]/hr/_shared/staff-i18n', () => ({
  useStaffStatusLabel: () => (status: string) => status,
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
      <button type="button" data-testid="cancel-confirm" onClick={() => onConfirm('lost receipt')}>
        Confirm cancel
      </button>
    ) : null,
}))

jest.mock('@/components/ui/detail-page-actions', () => ({
  DetailPageActions: ({ actions }: { actions: Array<{ key: string; label: string; onClick: () => void }> }) => (
    <div>
      {actions.map((action) => (
        <button key={action.key} type="button" onClick={action.onClick}>
          {action.label}
        </button>
      ))}
    </div>
  ),
}))

jest.mock('@/components/ui/modal', () => ({
  Modal: ({ isOpen, children }: { isOpen: boolean; children: React.ReactNode }) =>
    isOpen ? <div>{children}</div> : null,
  ModalFooter: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))

type FetchResponse = { ok: boolean; status: number; json: () => Promise<unknown> }

function makeAdvanceDetail() {
  return {
    id: ADVANCE_ID,
    advanceNo: 'ADV-F5-0001',
    employeeName: 'Salon Stylist',
    requestedAmount: '100.000',
    approvedAmount: '100.000',
    disbursedAmount: '100.000',
    recoveredAmount: '0.000',
    balanceAmount: '100.000',
    recoveryMethod: 'salary_deduction',
    recoveryInstallments: null,
    recoveryAmountPerInstallment: null,
    purpose: null,
    reason: 'rent advance',
    status: 'disbursed',
    requestedAt: '2026-06-01T08:00:00.000Z',
    approvedAt: '2026-06-02T08:00:00.000Z',
    approvalNotes: null,
    disbursedAt: '2026-06-03T08:00:00.000Z',
    disbursementMethod: 'cash',
    disbursementReference: null,
    cancelledAt: null,
    cancellationReason: null,
    notes: null,
    recoveryRecords: [],
  }
}

function jsonRes(status: number, body: unknown): FetchResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }
}

const cancelRequests: Array<{ url: string; body: unknown }> = []
let cancelResponse: FetchResponse = jsonRes(200, { ...makeAdvanceDetail(), status: 'cancelled' })

async function renderPage() {
  await act(async () => {
    render(
      <NextIntlClientProvider
        locale="en"
        messages={{ staff: enStaff, ui: enUi }}
        timeZone="UTC"
      >
        <AdvanceDetailPage params={Promise.resolve({ slug: 'salon-a', id: ADVANCE_ID })} />
      </NextIntlClientProvider>,
    )
  })
}

beforeEach(() => {
  jest.clearAllMocks()
  cancelRequests.length = 0
  global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.endsWith(`/api/employee-advances/${ADVANCE_ID}`) && (!init?.method || init.method === 'GET')) {
      return jsonRes(200, makeAdvanceDetail()) as unknown as Response
    }
    if (url.endsWith('/cancel')) {
      cancelRequests.push({ url, body: JSON.parse(String(init?.body ?? '{}')) })
      return cancelResponse as unknown as Response
    }
    throw new Error(`Unexpected fetch in F5 UI test: ${url}`)
  }) as unknown as typeof fetch
})

afterEach(() => {
  jest.restoreAllMocks()
})

describe('HR advance detail page cancel error handling (F5-9)', () => {
  it.each([
    [
      '409 GL_FISCAL_YEAR_CLOSED',
      409,
      {
        error: 'Cannot post to closed fiscal year "FY 2026". Reopen the fiscal year first.',
        code: 'GL_FISCAL_YEAR_CLOSED',
      },
    ],
    [
      '400 GL_FISCAL_YEAR_NOT_FOUND',
      400,
      {
        error: 'The fiscal year of this voucher is not a fiscal year of this company. Go to Settings → Accounting to choose the fiscal year of the company.',
        code: 'GL_FISCAL_YEAR_NOT_FOUND',
      },
    ],
    [
      '400 GL_ACCOUNT_INVALID',
      400,
      {
        error: 'The voucher points at an account that is not one of the accounts of this company.',
        code: 'GL_ACCOUNT_INVALID',
      },
    ],
  ])('renders the typed refusal body (%s) through the error toast and never the success toast', async (_name, status, body) => {
    cancelResponse = jsonRes(status as number, body)

    await renderPage()

    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    fireEvent.click(screen.getByTestId('cancel-confirm'))

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith((body as { error: string }).error)
    })
    expect(toast.success).not.toHaveBeenCalled()
    expect(cancelRequests).toEqual([
      {
        url: `/api/employee-advances/${ADVANCE_ID}/cancel`,
        body: { cancellationReason: 'lost receipt' },
      },
    ])
  })

  it('confirms a successful cancellation with the success toast', async () => {
    cancelResponse = jsonRes(200, { ...makeAdvanceDetail(), status: 'cancelled' })

    await renderPage()

    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    fireEvent.click(screen.getByTestId('cancel-confirm'))

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith(enStaff.advanceDetail.messages.cancelled)
    })
    expect(toast.error).not.toHaveBeenCalled()
    expect(cancelRequests).toHaveLength(1)
  })
})
