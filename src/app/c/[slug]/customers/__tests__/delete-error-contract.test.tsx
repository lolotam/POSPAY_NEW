/**
 * The producer-to-display test of the pilot pair (station 2.6, foundation).
 *
 * The real customers page deletes through the real DELETE handler of the
 * route, the adapter and the dictionaries are real, and only the transport
 * and the toast are doubles. The page must ask for the new representation of
 * the error, and the toast must show the outcome in the language of the
 * screen.
 */
import '@/test-utils/fetch-globals'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NextRequest } from 'next/server'
import { renderWithIntl } from '@/test-utils/intl'

jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { role: 'owner' } }, status: 'authenticated' }),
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

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: jest.fn(() => ({ isRealtime: false })),
}))

jest.mock('@/components/modals', () => ({
  CustomerFormModal: () => null,
}))

jest.mock('@/components/import-export/ExportDialog', () => ({
  ExportDialog: () => null,
}))

jest.mock('@/components/import-export/ImportWizard', () => ({
  ImportWizard: () => null,
}))

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/branches/scope', () => {
  const actual = jest.requireActual('@/lib/branches/scope')
  return { ...actual, scopeOf: jest.fn(() => actual.COMPANY_SCOPE) }
})

/**
 * The counts of the dependent records, by the order the route reads them:
 * the work orders, the vehicles, the layaways, the appointments and the
 * sales.
 */
let mockDependencyCounts: number[] = []
let mockArchiveConflict: 'profile' | 'order' | undefined
let mockRetainedEvents = 0
let mockRetainedLinks = 0

jest.mock('@/lib/db', () => ({
  db: {},
  withTenant: jest.fn(async (_session: unknown, cb: (tx: unknown) => Promise<unknown>) => {
    let retainedRead = false
    const customerExists = () =>
      mockArchiveConflict !== undefined ||
      mockDependencyCounts.length > 0 ||
      mockRetainedEvents > 0 ||
      mockRetainedLinks > 0
    return cb({
      execute: async (query: unknown) => {
        const chunks = (query as { queryChunks?: unknown[] })?.queryChunks ?? []
        const text = chunks.map(chunk => {
          if (typeof chunk === 'string') return chunk
          const value = (chunk as { value?: unknown })?.value
          return Array.isArray(value) ? value.join('') : typeof value === 'string' ? value : ''
        }).join(' ')
        if (/WITH\s+params\s+AS/i.test(text)) {
          return {
            rows: [{
              personal_grant: false,
              valid_custom_role: false,
              valid_staff_identity: false,
              has_tenant: 1,
              actor_count: 1,
              candidate_count: 1,
              actor_role: 'manager',
              actor_custom_role_id: null,
              effective_role: 'manager',
              custom_denials: 0,
              custom_grants: 0,
              role_denials: 0,
              role_grants: 0,
              membership_active: true,
              module_enabled: null,
            }],
          }
        }
        return { rows: [] }
      },
      select: (fields: Record<string, unknown>) => ({
        from: (table: unknown) => ({
          where: () => {
            if ('count' in fields) return Promise.resolve([{ count: mockDependencyCounts.shift() ?? 0 }])
            const {
              customers, posOfflineDevices, posOfflineCreditAllocations, posProfiles,
              restaurantOrders, salesOrders, users, workOrders,
            } = jest.requireActual('@/lib/db/schema')
            if (table === users) {
              return { limit: async () => [{ id: '55555555-5555-4555-8555-55555555555a', active: true }] }
            }
            if (table === posOfflineDevices) return { orderBy: () => ({ for: async () => [] }) }
            if (table === customers) {
              if ('events' in fields || 'links' in fields) {
                retainedRead = true
                return {
                  limit: async () => [{
                    events: mockRetainedEvents,
                    links: mockRetainedLinks,
                  }],
                }
              }
              return {
                for: async () => customerExists()
                  ? [{ id: MISSING_CUSTOMER_ID, blockStatus: 'active' }]
                  : [],
              }
            }
            if (table === salesOrders || table === workOrders) return { limit: async () => [] }
            if (table === posOfflineCreditAllocations) {
              if (!retainedRead) return { limit: async () => [] }
              return {
                limit: async () => customerExists() && (
                  mockArchiveConflict !== undefined ||
                  mockRetainedEvents > 0 ||
                  mockRetainedLinks > 0
                ) ? [{ id: MISSING_CUSTOMER_ID }] : [],
              }
            }
            if (table === posProfiles) {
              return { limit: async () => mockArchiveConflict === 'profile' ? [{ id: MISSING_CUSTOMER_ID }] : [] }
            }
            if (table === restaurantOrders) {
              return { limit: async () => mockArchiveConflict === 'order' ? [{ id: MISSING_CUSTOMER_ID }] : [] }
            }
            throw new Error('Unexpected customer dependency')
          },
        }),
      }),
      delete: () => ({
        where: () => ({
          returning: async () => [],
        }),
      }),
      update: () => ({
        set: () => ({
          where: async () => ({ rowCount: 1 }),
        }),
      }),
    })
  }),
}))

import { toast } from '@/components/ui/toast'
import { authWithCompany } from '@/lib/auth'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { DELETE as deleteCustomer } from '@/app/api/customers/[id]/route'
import CustomersPage from '@/app/c/[slug]/customers/page'

const COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'retail',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

const CUSTOMER = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'John Doe',
  firstName: null,
  lastName: null,
  companyName: null,
  email: 'john@example.com',
  phone: '+96550000001',
  mobilePhone: null,
  alternatePhone: null,
  addressLine1: null,
  addressLine2: null,
  city: null,
  state: null,
  postalCode: null,
  country: null,
  useSameBillingAddress: true,
  billingAddressLine1: null,
  billingAddressLine2: null,
  billingCity: null,
  billingState: null,
  billingPostalCode: null,
  billingCountry: null,
  taxId: null,
  taxExempt: false,
  businessType: 'individual',
  creditLimit: null,
  paymentTerms: null,
  defaultPaymentMethod: null,
  customerType: 'retail',
  referralSource: null,
  marketingOptIn: false,
  birthday: null,
  notes: null,
  specialInstructions: null,
  driverLicenseNumber: null,
  paymentTermsTemplateId: null,
  createdAt: '2026-01-01T00:00:00.000Z',
}

const MISSING_CUSTOMER_ID = '99999999-9999-4999-8999-999999999999'

/** The session of a person who may manage the customers of the company. */
const SESSION = {
  user: {
    id: '55555555-5555-4555-8555-55555555555a',
    email: 'manager@example.com',
    name: 'Manager User',
    role: 'manager',
    tenantId: '11111111-1111-4111-8111-11111111111a',
    tenantSlug: 'test-shop',
    tenantName: 'Test Shop',
    businessType: 'retail',
    aiEnabled: false,
    isSuperAdmin: false,
    isOwner: false,
    accountId: '33333333-3333-4333-8333-333333333333',
    mode: 'company' as const,
  },
}

// jsdom lacks the Web Animations API, the CSS query API, the observer of the
// size and the paint entries that the dialog of ui-sdk asks for.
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
  if (typeof performance.getEntriesByType !== 'function') {
    Object.defineProperty(performance, 'getEntriesByType', {
      configurable: true,
      value: jest.fn(() => []),
    })
  }
})

const CONFIRM_LABEL = { en: 'Delete', ar: 'حذف' } as const
const EXPECTED_TOAST = { en: 'Customer not found', ar: 'العميل غير موجود' } as const

/** The requests the page sent, so the test can read the header of the delete. */
let deleteRequests: Array<{ headers: Record<string, string> }> = []

/**
 * The transport: the list of the customers, and the delete that goes to the
 * real handler of the route.
 */
function createFetchMock(options: { legacyBody?: boolean; deleteAnswer?: Record<string, unknown> } = {}) {
  return jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString()

    if (url.startsWith('/api/customers?')) {
      return jsonResponse({
        data: [CUSTOMER],
        pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
      })
    }

    if (url.startsWith('/api/customers/') && init?.method === 'DELETE') {
      deleteRequests.push({ headers: (init.headers ?? {}) as Record<string, string> })

      if (options.deleteAnswer) return jsonResponse(options.deleteAnswer)

      if (options.legacyBody) {
        // An old server: the body of the old contract, with no descriptor.
        return jsonResponse({ error: 'Customer not found' }, 404)
      }

      const request = new NextRequest(`http://localhost${url}`, {
        method: 'DELETE',
        headers: new Headers((init.headers ?? {}) as HeadersInit),
      })
      return deleteCustomer(request, { params: Promise.resolve({ id: MISSING_CUSTOMER_ID }) })
    }

    return jsonResponse({ error: `Unexpected URL: ${url}` }, 404)
  })
}

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response
}

function renderPage(locale: 'en' | 'ar', businessType = COMPANY.businessType) {
  return renderWithIntl(
    <CompanyContextProvider value={{ ...COMPANY, businessType }}>
      <CustomersPage />
    </CompanyContextProvider>,
    { locale },
  )
}

/** Opens the confirmation of the delete of the first customer and confirms it. */
async function deleteTheFirstCustomer(locale: 'en' | 'ar') {
  const table = await screen.findByRole('table')
  const row = within(table).getAllByRole('row')[1]
  const buttons = within(row).getAllByRole('button')
  await userEvent.click(buttons[buttons.length - 1])
  await userEvent.click(await screen.findByRole('button', { name: CONFIRM_LABEL[locale] }))
}

describe('the customers list and the contract of its errors', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    deleteRequests = []
    mockDependencyCounts = []
    mockArchiveConflict = undefined
    mockRetainedEvents = 0
    mockRetainedLinks = 0
    ;(authWithCompany as jest.Mock).mockResolvedValue(SESSION)
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it.each([['en', 'Delete guest'], ['ar', 'حذف الضيف']] as const)(
    'uses the guest term in the restaurant delete confirmation in %s',
    async (locale, title) => {
      global.fetch = createFetchMock() as unknown as typeof global.fetch
      renderPage(locale, 'restaurant')
      const row = within(await screen.findByRole('table')).getAllByRole('row')[1]
      const buttons = within(row).getAllByRole('button')
      await userEvent.click(buttons[buttons.length - 1])
      expect(await screen.findByRole('heading', { name: title })).toBeVisible()
      expect(deleteRequests).toHaveLength(0)
    },
  )

  it('asks for the new representation and shows the outcome in English', async () => {
    global.fetch = createFetchMock() as unknown as typeof global.fetch

    renderPage('en')
    await deleteTheFirstCustomer('en')

    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(deleteRequests).toHaveLength(1)
    expect(deleteRequests[0].headers['X-PosPay-Error-Contract']).toBe('1')
    expect(toast.error).toHaveBeenCalledWith(EXPECTED_TOAST.en)
  })

  it.each([
    ['profile', 'en', 'Change the default customer on the POS profile before archiving this customer.'],
    ['order', 'en', 'Complete or cancel the restaurant order before archiving this customer.'],
    ['profile', 'ar', 'غيّر العميل الافتراضي في ملف نقطة البيع قبل أرشفة هذا العميل.'],
    ['order', 'ar', 'أكمل طلب المطعم أو ألغِه قبل أرشفة هذا العميل.'],
  ] as const)('shows the %s archive conflict in %s', async (dependency, locale, message) => {
    mockArchiveConflict = dependency
    global.fetch = createFetchMock() as unknown as typeof global.fetch
    renderPage(locale)
    await deleteTheFirstCustomer(locale)
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message))
  })

  // CUSTOMER-ARCHIVE-COPY: a customer with history is archived, and the toast says so.
  it.each([
    ['en', { success: true, archived: true }, 'Customer archived. Their history is kept.'],
    ['en', { success: true }, 'Customer deleted'],
    ['ar', { success: true, archived: true }, 'تمت أرشفة العميل. سجله محفوظ.'],
    ['ar', { success: true }, 'تم حذف العميل'],
  ] as const)('says %s what happened to the customer: %j', async (locale, answer, message) => {
    global.fetch = createFetchMock({ deleteAnswer: answer }) as unknown as typeof global.fetch
    renderPage(locale)
    await deleteTheFirstCustomer(locale)
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(message))
  })

  // QA of #298: the Type column showed the raw value, and the confirmation said the customer is gone for good.
  it.each([
    ['en', 'Retail', 'archived'],
    ['ar', 'تجزئة', 'أرشفتهم'],
  ] as const)('shows the translated customer type and the archive wording in %s', async (locale, typeLabel, wording) => {
    global.fetch = createFetchMock({ deleteAnswer: { success: true } }) as unknown as typeof global.fetch
    renderPage(locale)
    const table = await screen.findByRole('table')
    expect(within(table).getByText(typeLabel)).toBeInTheDocument()
    expect(within(table).queryByText('retail')).toBeNull()
    const row = within(table).getAllByRole('row')[1]
    const buttons = within(row).getAllByRole('button')
    await userEvent.click(buttons[buttons.length - 1])
    expect((await screen.findByRole('dialog')).textContent).toContain(wording)
  })

  it('titles the confirmation customer, whatever the business type calls the customer', async () => {
    global.fetch = createFetchMock({ deleteAnswer: { success: true } }) as unknown as typeof global.fetch
    renderPage('en')
    const table = await screen.findByRole('table')
    const row = within(table).getAllByRole('row')[1]
    const buttons = within(row).getAllByRole('button')
    await userEvent.click(buttons[buttons.length - 1])
    expect(await screen.findByText('Delete customer')).toBeInTheDocument()
  })

  it('shows the outcome in Arabic', async () => {
    global.fetch = createFetchMock() as unknown as typeof global.fetch

    renderPage('ar')
    await deleteTheFirstCustomer('ar')

    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(deleteRequests[0].headers['X-PosPay-Error-Contract']).toBe('1')
    expect(toast.error).toHaveBeenCalledWith(EXPECTED_TOAST.ar)
  })

  it('shows the outcome of an old server, that answers without a descriptor', async () => {
    global.fetch = createFetchMock({ legacyBody: true }) as unknown as typeof global.fetch

    renderPage('ar')
    await deleteTheFirstCustomer('ar')

    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(toast.error).toHaveBeenCalledWith(EXPECTED_TOAST.ar)
  })

  it('shows the kinds and the counts of the records that depend on the customer', async () => {
    // Two vehicles and nothing else depend on the customer.
    mockDependencyCounts = [0, 2, 0, 0, 0]
    global.fetch = createFetchMock() as unknown as typeof global.fetch

    renderPage('en')
    await deleteTheFirstCustomer('en')

    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(toast.error).toHaveBeenCalledWith(
      'This customer still has records that depend on it (2 vehicles). Remove or reassign them first.',
    )
  })

  it('shows the kinds and the counts of the records that depend on the customer in Arabic', async () => {
    mockDependencyCounts = [0, 2, 0, 0, 0]
    global.fetch = createFetchMock() as unknown as typeof global.fetch

    renderPage('ar')
    await deleteTheFirstCustomer('ar')

    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(toast.error).toHaveBeenCalledWith(
      'لا يزال لهذا العميل سجلات تعتمد عليه (مركبتان). يرجى حذفها أو إعادة إسنادها أولًا.',
    )
  })

  it('falls back to the generic message of the status when the body names no known outcome', async () => {
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url.startsWith('/api/customers?')) {
        return jsonResponse({
          data: [CUSTOMER],
          pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
        })
      }
      if (url.startsWith('/api/customers/') && init?.method === 'DELETE') {
        return jsonResponse({ error: 'A sentence nobody knows' }, 500)
      }
      return jsonResponse({ error: `Unexpected URL: ${url}` }, 404)
    }) as unknown as typeof global.fetch

    renderPage('en')
    await deleteTheFirstCustomer('en')

    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    expect(toast.error).toHaveBeenCalledWith('Something went wrong on the server. Please try again.')
  })
})
