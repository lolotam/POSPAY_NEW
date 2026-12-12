import React from 'react'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'

// jsdom has no performance.getEntriesByType, which ui-sdk reads when it
// places a popup.
if (typeof performance.getEntriesByType !== 'function') {
  Object.defineProperty(performance, 'getEntriesByType', {
    configurable: true,
    writable: true,
    value: () => [],
  })
  global.performance.getEntriesByType = () => []
}

jest.mock('framer-motion', () => {
  const cache = new Map<string, React.ComponentType<Record<string, unknown>>>()
  const motion = new Proxy(
    {},
    {
      get: (_target, prop: string) => {
        let Component = cache.get(prop)
        if (!Component) {
          function MotionComponent({
            children,
            initial: _i,
            animate: _a,
            exit: _e,
            transition: _t,
            variants: _v,
            custom: _c,
            layout: _l,
            ...rest
          }: Record<string, unknown> & { children?: React.ReactNode }) {
            return React.createElement(prop, rest, children)
          }
          MotionComponent.displayName = `Motion(${prop})`
          Component = MotionComponent
          cache.set(prop, Component)
        }
        return Component
      },
    },
  )
  return {
    motion,
    AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  }
})

jest.mock('next-auth/react', () => ({
  useSession: () => ({
    data: { user: { name: 'Owner User', email: 'owner@acme.test' } },
    status: 'authenticated',
  }),
}))

jest.mock('../Confetti', () => ({
  Confetti: () => <div data-testid="confetti-mock" />,
}))

jest.mock('../hooks/useSetupSound', () => ({
  useSetupSound: () => ({
    playClick: jest.fn(),
    playStepComplete: jest.fn(),
    playSetupComplete: jest.fn(),
    isMuted: false,
    toggleMute: jest.fn(),
  }),
}))

jest.mock('../useStepSuggestions', () => ({
  useStepSuggestions: () => ({
    suggestions: null,
    loading: false,
    dismissed: new Set<string>(),
    dismiss: jest.fn(),
  }),
}))

import { SetupWizard } from '../SetupWizard'

/**
 * The header the wizard sends to ask for the new representation of a failure.
 * The legacy body of the response is the same in both representations.
 */
const ERROR_CONTRACT_HEADER = 'X-PosPay-Error-Contract'

function createFetchMock(overrides?: {
  businessType?: string
  currentStep?: number
  progressData?: Record<string, unknown>
}) {
  return jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString()
    if (url === '/api/c/acme/info') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          id: 'tenant-1',
          name: 'Acme Business',
          businessType: overrides?.businessType ?? 'retail',
          currency: 'KWD',
          country: 'KW',
          countryName: 'Kuwait',
          setupCompletedAt: null,
          aiEnabled: false,
        }),
      } as Response
    }
    if (url === '/api/c/acme/setup/progress') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          currentStep: overrides?.currentStep ?? -1,
          data: overrides?.progressData ?? null,
        }),
      } as Response
    }
    if (url.startsWith('/api/c/acme/setup/step/') && init?.method === 'POST') {
      return { ok: true, status: 200, json: async () => ({ ok: true }) } as Response
    }
    if (url === '/api/c/acme/setup/complete' && init?.method === 'POST') {
      return { ok: true, status: 200, json: async () => ({ ok: true }) } as Response
    }
    return {
      ok: false,
      status: 404,
      json: async () => ({ error: `Unexpected URL: ${url}` }),
    } as Response
  })
}

describe('SetupWizard', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.useFakeTimers({
      now: new Date('2026-12-05T12:00:00'),
      doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    })
    // The fake timers bring their own performance object, which has no
    // getEntriesByType, and ui-sdk reads it when it places a popup.
    if (typeof global.performance.getEntriesByType !== 'function') {
      global.performance.getEntriesByType = () => []
    }
    jest.clearAllMocks()
    global.fetch = createFetchMock()
  })

  afterEach(() => {
    jest.useRealTimers()
    global.fetch = originalFetch
  })

  it('loads progress, navigates forward with step persistence, and navigates back', async () => {
    const user = userEvent.setup({ delay: null })
    render(<SetupWizard companySlug="acme" />)

    expect(screen.getByText('Loading setup wizard...')).toBeInTheDocument()
    expect(await screen.findByRole('heading', { level: 2, name: 'Business Profile' })).toBeInTheDocument()
    expect(await screen.findByDisplayValue('2026-01-01')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Continue' }))

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        '/api/c/acme/setup/step/0',
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({ 'Content-Type': 'application/json' }),
        }),
      )
    })

    expect(await screen.findByRole('heading', { level: 2, name: 'Retail Store Setup' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Back' })).toBeEnabled()

    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(await screen.findByRole('heading', { level: 2, name: 'Business Profile' })).toBeInTheDocument()
  })

  it('asks for the new representation of a failure', async () => {
    const user = userEvent.setup({ delay: null })
    render(<SetupWizard companySlug="acme" />)

    await screen.findByRole('heading', { level: 2, name: 'Business Profile' })
    await user.click(screen.getByRole('button', { name: 'Continue' }))

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        '/api/c/acme/setup/step/0',
        expect.objectContaining({
          headers: expect.objectContaining({ [ERROR_CONTRACT_HEADER]: '1' }),
        }),
      )
    })
  })

  it('gates Continue on Business Profile, Warehouses, and Accounting when required fields are empty', async () => {
    const user = userEvent.setup({ delay: null })

    // Step 0: empty fiscalYearStart blocks Continue
    const first = render(<SetupWizard companySlug="acme" />)
    await screen.findByRole('heading', { level: 2, name: 'Business Profile' })

    const startDateInput = await screen.findByDisplayValue('2026-01-01')
    fireEvent.input(startDateInput, { target: { value: '' } })
    await user.click(screen.getByRole('button', { name: 'Continue' }))

    expect(await screen.findByText('Fiscal year start date is required.')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Business Profile' })).toBeInTheDocument()
    first.unmount()

    // Step 2: empty warehouse name blocks Continue
    global.fetch = createFetchMock({
      currentStep: 1,
      progressData: {
        fiscalYearStart: '2026-01-01',
        warehouses: [{ name: '', code: '', isDefault: true }],
      },
    })
    const second = render(<SetupWizard companySlug="acme" />)
    expect(await screen.findByRole('heading', { level: 2, name: 'Warehouses' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Continue' }))

    expect(await screen.findByText('At least one warehouse with a name is required.')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Warehouses' })).toBeInTheDocument()
    second.unmount()

    // Step 3: empty cost center name blocks Continue
    global.fetch = createFetchMock({
      currentStep: 2,
      progressData: {
        fiscalYearStart: '2026-01-01',
        warehouses: [{ name: 'Main Warehouse', code: 'MAIN', isDefault: true }],
        costCenters: [''],
      },
    })
    render(<SetupWizard companySlug="acme" />)
    expect(await screen.findByRole('heading', { level: 2, name: 'Accounting Setup' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Continue' }))

    expect(await screen.findByText('At least one cost center with a name is required.')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Accounting Setup' })).toBeInTheDocument()
  })

  it('writes the default warehouse and the default cost center into the wizard data', async () => {
    const user = userEvent.setup({ delay: null })

    // A fresh wizard: the step of the warehouses has no storage location yet.
    global.fetch = createFetchMock({
      currentStep: 1,
      progressData: { fiscalYearStart: '2026-01-01' },
    })

    render(<SetupWizard companySlug="acme" />)
    expect(await screen.findByRole('heading', { level: 2, name: 'Warehouses' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Continue' }))

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        '/api/c/acme/setup/step/2',
        expect.objectContaining({ method: 'POST' }),
      )
    })

    const stepCall = (global.fetch as jest.Mock).mock.calls.find(
      ([url, init]) => url === '/api/c/acme/setup/step/2' && init?.method === 'POST',
    )
    const saved = JSON.parse(stepCall[1].body).data
    expect(saved.warehouses).toEqual([
      { name: 'Main Warehouse', code: 'MAIN_WAREH', isDefault: true },
    ])

    // The same for the cost centers: the step saves a default center.
    expect(await screen.findByRole('heading', { level: 2, name: 'Accounting Setup' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Continue' }))

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        '/api/c/acme/setup/step/3',
        expect.objectContaining({ method: 'POST' }),
      )
    })

    const accountingCall = (global.fetch as jest.Mock).mock.calls.find(
      ([url, init]) => url === '/api/c/acme/setup/step/3' && init?.method === 'POST',
    )
    const savedAccounting = JSON.parse(accountingCall[1].body).data
    expect(savedAccounting.costCenters).toEqual(['Main'])
    expect(savedAccounting.defaultCostCenter).toBe('Main')
  })

  it('submits final step and wizardData payload to /api/c/[slug]/setup/complete on Review step', async () => {
    const user = userEvent.setup({ delay: null })
    const progressData = {
      fiscalYearStart: '2026-01-01',
      selectedCategories: ['Electronics'],
      warehouses: [{ name: 'Main Warehouse', code: 'MAIN', isDefault: true }],
      costCenters: ['Main'],
      paymentMethods: ['cash'],
      posProfileName: 'Default POS',
      receiptFormat: '80mm',
    }

    global.fetch = createFetchMock({
      currentStep: 5,
      progressData,
    })

    render(<SetupWizard companySlug="acme" />)

    const completeBtn = await screen.findByRole('button', { name: 'Complete Setup' })
    await user.click(completeBtn)

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        '/api/c/acme/setup/step/6',
        expect.objectContaining({ method: 'POST' }),
      )
      expect(global.fetch).toHaveBeenCalledWith(
        '/api/c/acme/setup/complete',
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({ 'Content-Type': 'application/json' }),
        }),
      )
    })

    const completeCall = (global.fetch as jest.Mock).mock.calls.find(
      ([url, init]) => url === '/api/c/acme/setup/complete' && init?.method === 'POST',
    )
    expect(JSON.parse(completeCall[1].body)).toEqual(
      expect.objectContaining({
        fiscalYearStart: '2026-01-01',
        selectedCategories: ['Electronics'],
        posProfileName: 'Default POS',
        receiptFormat: '80mm',
      }),
    )

    expect(await screen.findByRole('heading', { level: 1, name: 'Your company is ready!' })).toBeInTheDocument()
  })

  it.each([
    { businessType: 'retail', expectedHeading: 'Retail Store Setup', expectedLabel: 'Product Categories' },
    { businessType: 'restaurant', expectedHeading: 'Restaurant Setup', expectedLabel: 'Number of Tables' },
    { businessType: 'supermarket', expectedHeading: 'Supermarket Setup', expectedLabel: 'Department Categories' },
    { businessType: 'auto_service', expectedHeading: 'Auto Service Setup', expectedLabel: 'Service Groups' },
    { businessType: 'dealership', expectedHeading: 'Vehicle Dealership Setup', expectedLabel: 'Vehicle & Parts Categories' },
    { businessType: 'salon', expectedHeading: 'Salon Setup', expectedLabel: 'Service Categories' },
  ])(
    'renders $businessType config step heading and section on step 1',
    async ({ businessType, expectedHeading, expectedLabel }) => {
      global.fetch = createFetchMock({
        businessType,
        currentStep: 0,
        progressData: { fiscalYearStart: '2026-01-01' },
      })

      render(<SetupWizard companySlug="acme" />)

      expect(await screen.findByRole('heading', { level: 2, name: expectedHeading })).toBeInTheDocument()
      expect(await screen.findByText(expectedLabel)).toBeInTheDocument()
    },
  )
})

describe('SetupWizard captions (T010)', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    global.fetch = createFetchMock()
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('names the timezone of the company in the language of the screen', async () => {
    const user = userEvent.setup({ delay: null })
    global.fetch = createFetchMock({
      currentStep: -1,
      progressData: { fiscalYearStart: '2026-01-01', timezone: 'Asia/Kuwait' },
    })

    render(<SetupWizard companySlug="acme" />, { locale: 'ar' })

    await screen.findByRole('heading', { level: 2, name: 'الملف التجاري' })

    const triggers = screen.getAllByRole('combobox')
    await user.click(triggers[0])

    const option = await screen.findByRole('option', { name: /الكويت/ })
    // The caption is translated, and it keeps the offset of the zone.
    expect(option).toHaveTextContent('الكويت')
    expect(option).toHaveTextContent('(UTC+03:00)')
    // The value of the zone stays the IANA one.
    expect(option.id).toContain('Asia/Kuwait')
  })

  it('names the timezone of the company in English too', async () => {
    const user = userEvent.setup({ delay: null })
    global.fetch = createFetchMock({
      currentStep: -1,
      progressData: { fiscalYearStart: '2026-01-01', timezone: 'Asia/Kuwait' },
    })

    render(<SetupWizard companySlug="acme" />, { locale: 'en' })

    await screen.findByRole('heading', { level: 2, name: 'Business Profile' })

    const triggers = screen.getAllByRole('combobox')
    await user.click(triggers[0])

    const option = await screen.findByRole('option', { name: /Kuwait/ })
    expect(option).toHaveTextContent('(UTC+03:00)')
    expect(option.id).toContain('Asia/Kuwait')
  })

  it('shows an empty warehouse name instead of a sample name', async () => {
    global.fetch = createFetchMock({
      currentStep: 1,
      progressData: {
        fiscalYearStart: '2026-01-01',
        warehouses: [{ name: '', code: '', isDefault: true }],
      },
    })

    render(<SetupWizard companySlug="acme" />, { locale: 'en' })

    await screen.findByRole('heading', { level: 2, name: 'Warehouses' })

    const name = screen.getByPlaceholderText('Enter warehouse name')
    expect(name).toHaveValue('')
    expect(screen.queryByPlaceholderText('e.g. Main Warehouse')).toBeNull()
  })

  it('shows an empty warehouse name in Arabic too', async () => {
    global.fetch = createFetchMock({
      currentStep: 1,
      progressData: {
        fiscalYearStart: '2026-01-01',
        warehouses: [{ name: '', code: '', isDefault: true }],
      },
    })

    render(<SetupWizard companySlug="acme" />, { locale: 'ar' })

    await screen.findByRole('heading', { level: 2, name: 'المستودعات' })

    const name = screen.getByPlaceholderText('أدخل اسم المستودع')
    expect(name).toHaveValue('')
    expect(screen.queryByPlaceholderText('مثال: المستودع الرئيسي')).toBeNull()
  })
})
