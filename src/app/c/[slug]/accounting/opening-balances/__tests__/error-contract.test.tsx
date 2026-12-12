import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'

jest.mock('@/components/pospay/CompanyScopeGuard', () => ({
  CompanyScopeGuard: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))

jest.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'tenant-a' }),
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
}))

jest.mock('@/hooks', () => ({
  useRealtimeData: jest.fn(() => ({ isRealtime: false })),
  useCurrency: jest.fn(() => ({ currency: 'KWD' })),
}))

jest.mock('@/components/ui/toast', () => ({
  toast: {
    success: jest.fn(),
    error: jest.fn(),
    warning: jest.fn(),
    info: jest.fn(),
  },
  ToastContainer: () => null,
  useToastStore: jest.fn(),
}))

beforeAll(() => {
  Element.prototype.getAnimations = () => []
  Element.prototype.scrollIntoView = jest.fn()
  HTMLElement.prototype.checkVisibility = function checkVisibility() {
    if (this.closest('[hidden]')) return false
    const style = getComputedStyle(this)
    return style.display !== 'none' && style.visibility !== 'hidden'
  }
  global.CSS = {
    ...(global.CSS || {}),
    supports: () => false,
  } as typeof CSS
  if (typeof global.ResizeObserver === 'undefined') {
    global.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
})

import { toast } from '@/components/ui/toast'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import OpeningBalancesPage from '@/app/c/[slug]/accounting/opening-balances/page'

/** The company of the screen. */
const COMPANY: CompanyContext = {
  tenantId: '11111111-1111-4111-8111-11111111111a',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'retail',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

/** The sentence of the refusal, in the two languages of the product. */
const OUTCOME = {
  en: 'The opening balances have already been posted. Delete the existing opening entries before posting again.',
  ar: 'سبق ترحيل أرصدة الافتتاح. احذف قيود الافتتاح الحالية قبل الترحيل مرة أخرى.',
} as const

/** The label of the button of the import, in the two languages. */
const IMPORT_BUTTON = {
  en: 'Import Opening Balances',
  ar: 'استيراد الأرصدة الافتتاحية',
} as const

/** The sentence of the screen when the body names no known outcome. */
const SCREEN_FALLBACK = {
  en: 'Failed to import opening balances',
  ar: 'فشل استيراد الأرصدة الافتتاحية',
} as const

/** The requests the screen sent, so the test can read the header of the ask. */
let requests: Array<{ url: string; headers: Record<string, string> }> = []

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response
}

describe('the screen of the opening balances reads the contract of the errors', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    requests = []
  })

  afterEach(() => {
    cleanup()
    global.fetch = originalFetch
  })

  /** The transport: the accounts and the summary answer, the import is refused. */
  function fetchMock() {
    return jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      requests.push({ url, headers: (init?.headers ?? {}) as Record<string, string> })

      if (url.includes('/api/accounting/accounts')) {
        return jsonResponse([
          { id: '11111111-1111-4111-8111-111111111111', accountNumber: '1010', accountName: 'Cash' },
        ])
      }
      if (init?.method === 'POST') {
        return jsonResponse(
          {
            error:
              'Opening balances have already been posted. Please delete existing opening entries before re-importing.',
            issue: { code: 'OPENING_BALANCES_ALREADY_POSTED' },
          },
          400,
        )
      }
      return jsonResponse({
        hasOpeningBalances: false,
        openingEntries: [],
        suggestions: { customerBalance: 0, supplierBalance: 0, inventoryValue: 0 },
        defaultAccounts: {
          receivableAccountId: null,
          payableAccountId: null,
          stockAccountId: null,
        },
      })
    })
  }

  /** The screen of the company, with a posting date, and the import pressed. */
  async function importTheOpeningBalances(locale: 'en' | 'ar') {
    const button = IMPORT_BUTTON[locale]

    renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <OpeningBalancesPage />
      </CompanyContextProvider>,
      { locale },
    )

    // The screen shows its loading state until the accounts and the summary
    // have answered.
    await screen.findByRole('button', { name: button })

    const dateInput = document.querySelector('input[type="date"]') as HTMLInputElement
    fireEvent.change(dateInput, { target: { value: '2026-01-01' } })

    fireEvent.click(screen.getByRole('button', { name: button }))
  }

  it('asks for the new representation and shows the outcome in English', async () => {
    global.fetch = fetchMock() as unknown as typeof global.fetch

    await importTheOpeningBalances('en')

    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    const ask = requests.find(
      (request) => request.url.includes('/api/accounting/opening-balances') && request.headers['Content-Type'],
    )
    expect(ask?.headers['X-PosPay-Error-Contract']).toBe('1')
    expect(toast.error).toHaveBeenCalledWith(OUTCOME.en)
  })

  it('shows the outcome in Arabic', async () => {
    global.fetch = fetchMock() as unknown as typeof global.fetch

    await importTheOpeningBalances('ar')

    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(toast.error).toHaveBeenCalledWith(OUTCOME.ar)
  })

  it('falls back to the sentence of the screen when the body names no known outcome', async () => {
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      requests.push({ url, headers: (init?.headers ?? {}) as Record<string, string> })
      if (url.includes('/api/accounting/accounts')) return jsonResponse([])
      if (init?.method === 'POST') {
        return jsonResponse({ error: 'A sentence nobody knows' }, 400)
      }
      return jsonResponse({ hasOpeningBalances: false, openingEntries: [] })
    }) as unknown as typeof global.fetch

    await importTheOpeningBalances('en')

    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(toast.error).toHaveBeenCalledWith(SCREEN_FALLBACK.en)
  })
})
