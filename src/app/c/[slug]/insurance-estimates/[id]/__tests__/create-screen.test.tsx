/**
 * The create screen of an insurance estimate.
 *
 * The screen asks for the incident date of an estimate of an insurer, because
 * the server refuses the estimate without it, and it never reads an estimate
 * that does not exist: the route of a new estimate would refuse its path and
 * the screen would show a refusal of nothing.
 *
 * The refusal of the server for a field is shown on the screen in the
 * language of the screen (review round 1, P2-3 and P3): a date of the future
 * that the server refuses shows the sentence of that refusal, and not the
 * sentence of a field that is missing.
 */

import * as React from 'react'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'

jest.setTimeout(30000)

const mockRouter = { push: jest.fn(), replace: jest.fn(), prefetch: jest.fn(), back: jest.fn() }

jest.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
  usePathname: () => '/c/acme/insurance-estimates/new',
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({
    data: {
      user: {
        id: 'user-1',
        name: 'Owner',
        role: 'owner',
        businessType: 'auto_service',
        accountId: 'acct-1',
        tenantName: 'Acme Auto',
      },
    },
    status: 'authenticated',
  }),
}))

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('@/components/modals', () => ({
  CancellationReasonModal: () => null,
  ServiceTypeModal: () => null,
  ItemModal: () => null,
  StockAdjustmentModal: () => null,
  CustomerFormModal: () => null,
  VehicleModal: () => null,
}))

jest.mock('@/components/print', () => ({
  PrintPreview: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  EstimateTemplate: () => null,
}))

jest.mock('@/components/estimates', () => ({
  RevisionComparisonModal: () => null,
  AttachmentBrowserModal: () => null,
}))

jest.mock('@/components/ui/document-comments', () => ({
  DocumentCommentsAndActivity: () => null,
}))

jest.mock('@/components/ui/document-viewer-context', () => ({
  useDocumentViewer: () => ({ openViewer: jest.fn() }),
}))

// The choice of a vehicle, of a customer and of a warehouse is a real
// choice in the test, so the form of the screen is the real form.
jest.mock('@/components/ui/creatable-select', () => ({
  CreatableSelect: ({
    options,
    value,
    onChange,
    placeholder,
  }: {
    options: Array<{ value: string; label: string }>
    value: string
    onChange: (value: string) => void
    placeholder: string
  }) => (
    <select
      aria-label={placeholder}
      value={value || ''}
      onChange={(event) => onChange(event.target.value)}
    >
      <option value="">{placeholder}</option>
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  ),
}))

jest.mock('@/components/ui/warehouse-selector', () => ({
  WarehouseSelector: ({
    value,
    onChange,
    placeholder,
  }: {
    value: string | null
    onChange: (value: string) => void
    placeholder: string
  }) => (
    <select
      aria-label={placeholder}
      value={value || ''}
      onChange={(event) => onChange(event.target.value)}
    >
      <option value="">{placeholder}</option>
      <option value="wh-1">Alpha Bay One</option>
    </select>
  ),
}))

// The subscription of the screen calls the readers once, the way the hook
// of the application does.
jest.mock('@/hooks/useRealtimeData', () => {
  const react = jest.requireActual<typeof import('react')>('react')
  return {
    useRealtimeDataMultiple: (fetchers: Array<() => Promise<unknown>>) => {
      react.useEffect(() => {
        for (const fetcher of fetchers) {
          void fetcher()
        }
      }, [])
      return { refreshAll: jest.fn(), isRealtime: false, isConnected: false }
    },
    useRealtimeData: () => ({ refresh: jest.fn(), isRealtime: false, isConnected: false }),
  }
})

import InsuranceEstimateDetailPage from '@/app/c/[slug]/insurance-estimates/[id]/page'

const KWD_COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'acme',
  tenantName: 'Acme Auto',
  businessType: 'auto_service',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

const VEHICLE = {
  id: 'veh-1',
  customerId: 'cus-1',
  make: 'Toyota',
  model: 'Camry',
  year: 2022,
  licensePlate: 'ALPHA-1',
}

const CUSTOMER = { id: 'cus-1', name: 'Alpha Driver', phone: null }

const INSURER = { id: 'ins-1', name: 'Alpha Insurance', shortName: null }

/** Every request the screen sent to the server. */
let requestedUrls: string[] = []

beforeEach(() => {
  requestedUrls = []
  global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : String(input)
    requestedUrls.push(url)

    if (url === '/api/insurance-estimates' && init?.method === 'POST') {
      // The server refuses the date of the incident: it lies in the future.
      return {
        ok: false,
        status: 400,
        json: async () => ({
          error: 'Validation failed',
          issue: { code: 'VALIDATION_FAILED' },
          fieldIssues: [{ field: 'incidentDate', code: 'DATE_IN_FUTURE' }],
        }),
      } as unknown as Response
    }
    if (url.startsWith('/api/vehicles')) {
      return { ok: true, status: 200, json: async () => [VEHICLE] } as unknown as Response
    }
    if (url.startsWith('/api/customers')) {
      return { ok: true, status: 200, json: async () => [CUSTOMER] } as unknown as Response
    }
    if (url.startsWith('/api/insurance-companies')) {
      return { ok: true, status: 200, json: async () => [INSURER] } as unknown as Response
    }
    return { ok: true, status: 200, json: async () => [] } as unknown as Response
  }) as unknown as typeof fetch
})

afterEach(() => {
  cleanup()
  jest.clearAllMocks()
})

/** Renders the screen of a new estimate and waits for the form. */
async function renderCreateScreen(locale: 'en' | 'ar' = 'en'): Promise<HTMLElement> {
  const params = Promise.resolve({ slug: 'acme', id: 'new' })
  let container!: HTMLElement
  await act(async () => {
    const result = renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}>
        <React.Suspense fallback={null}>
          <InsuranceEstimateDetailPage params={params} />
        </React.Suspense>
      </CompanyContextProvider>,
      { locale },
    )
    container = result.container
  })
  // The vehicles of the company arrive from the server: the form is ready.
  await screen.findByRole('option', { name: /Camry/ })
  return container
}

/** The label of the button that creates the estimate, in the language. */
const CREATE_LABEL: Record<'en' | 'ar', string> = {
  en: 'Create Estimate',
  ar: 'إنشاء التقدير',
}

/** Fills the form with an estimate whose incident date lies in the future. */
async function fillFormWithFutureDate(container: HTMLElement): Promise<void> {
  const vehicle = (await screen.findByRole('option', { name: /Camry/ })).closest('select')!
  fireEvent.change(vehicle, { target: { value: 'veh-1' } })

  const warehouse = (await screen.findByRole('option', { name: 'Alpha Bay One' })).closest('select')!
  fireEvent.change(warehouse, { target: { value: 'wh-1' } })

  const insurer = (await screen.findByRole('option', { name: 'Alpha Insurance' })).closest('select')!
  fireEvent.change(insurer, { target: { value: 'ins-1' } })

  const odometer = container.querySelector<HTMLInputElement>('input[type="number"]')!
  fireEvent.change(odometer, { target: { value: '45000' } })

  const incidentDate = container.querySelector<HTMLInputElement>('input[type="date"]')!
  fireEvent.change(incidentDate, { target: { value: '2999-01-01' } })
}

describe('the create screen of an insurance estimate', () => {
  it('never reads an estimate that does not exist', async () => {
    await renderCreateScreen()

    await waitFor(() => {
      expect(requestedUrls.length).toBeGreaterThan(0)
    })
    expect(
      requestedUrls.some((url) => url.includes('/api/insurance-estimates/new')),
    ).toBe(false)
  })

  it('asks for the incident date of an estimate of an insurer', async () => {
    await renderCreateScreen()

    const label = await screen.findByText(/Incident Date/)
    expect(label.closest('label')?.textContent).toContain('*')
  })
})

describe('the refusal of the server for a field of the form', () => {
  it('shows the sentence of the refusal of a date of the future', async () => {
    const container = await renderCreateScreen()
    await fillFormWithFutureDate(container)

    fireEvent.click(screen.getByRole('button', { name: CREATE_LABEL.en }))

    expect(await screen.findByText('Incident date cannot be in the future')).toBeInTheDocument()
    // The sentence of a field that is missing is not the sentence of that
    // refusal.
    expect(
      screen.queryByText('Incident date is required for insurance estimates'),
    ).toBeNull()
  })

  it('shows the sentence of the refusal in the language of the screen', async () => {
    const container = await renderCreateScreen('ar')
    await fillFormWithFutureDate(container)

    fireEvent.click(screen.getByRole('button', { name: CREATE_LABEL.ar }))

    expect(
      await screen.findByText('لا يمكن أن يكون تاريخ الحادث في المستقبل'),
    ).toBeInTheDocument()
  })
})
