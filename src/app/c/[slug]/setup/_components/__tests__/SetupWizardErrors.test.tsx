import React, { useState } from 'react'
import { screen, waitFor } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import { NextIntlClientProvider } from 'next-intl'
import userEvent from '@testing-library/user-event'
import enOnboarding from '../../../../../../../messages/en/onboarding.json'
import enErrors from '../../../../../../../messages/en/errors.json'
import arOnboarding from '../../../../../../../messages/ar/onboarding.json'
import arErrors from '../../../../../../../messages/ar/errors.json'

// The dictionaries of the two languages, read the way the product reads them.
const enMessages = {
  onboarding: enOnboarding,
  errors: enErrors,
}
const arMessages = {
  onboarding: arOnboarding,
  errors: arErrors,
}

// jsdom has no performance.getEntriesByType, which ui-sdk reads when it
// places a popup.
if (typeof performance.getEntriesByType !== 'function') {
  Object.defineProperty(performance, 'getEntriesByType', {
    configurable: true,
    writable: true,
    value: () => [],
  })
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
 * A refusal of the setup producers.
 *
 * The body is the legacy body of the response: the same fields, the same
 * values. The descriptor of the contract is added beside it when the client
 * asks for the new representation.
 */
interface Refusal {
  status: number
  body: Record<string, unknown>
  /** The sentence of the English screen. */
  en: string
  /** The sentence of the Arabic screen. */
  ar: string
}

const REFUSALS: Refusal[] = [
  {
    status: 400,
    body: { error: 'Invalid step index', issue: { code: 'SETUP_STEP_INVALID' } },
    en: 'This setup step does not exist.',
    ar: 'خطوة الإعداد هذه غير موجودة.',
  },
  {
    status: 403,
    body: { error: 'No access to this company', issue: { code: 'SETUP_ACCESS_DENIED' } },
    en: 'You do not have access to this company.',
    ar: 'ليس لديك صلاحية الوصول إلى هذه الشركة.',
  },
  {
    status: 403,
    body: {
      error: 'Only the business owner can save setup progress',
      issue: { code: 'SETUP_OWNER_REQUIRED' },
    },
    en: 'Only the business owner can do this.',
    ar: 'مالك الشركة وحده هو من يمكنه تنفيذ هذا الإجراء.',
  },
  {
    status: 400,
    body: { error: 'Setup already completed', issue: { code: 'SETUP_ALREADY_COMPLETED' } },
    en: 'The setup of this company is already complete.',
    ar: 'إعداد هذه الشركة مكتمل بالفعل.',
  },
  {
    status: 500,
    body: { error: 'Failed to save setup step', issue: { code: 'SETUP_SAVE_FAILED' } },
    en: 'The setup step could not be saved. Please try again.',
    ar: 'تعذّر حفظ خطوة الإعداد. يرجى المحاولة مرة أخرى.',
  },
  {
    status: 402,
    body: {
      error: 'Storage quota exceeded. Please upgrade your plan.',
      code: 'STORAGE_LIMIT',
      quotaType: 'standard',
    },
    en: 'The storage limit of your plan has been reached. Please upgrade your plan to continue.',
    ar: 'تم بلوغ حد التخزين في باقتك. يرجى ترقية الباقة للمتابعة.',
  },
]

/**
 * The refusal of the completion of the setup. The route of the completion
 * belongs to another part of the station, and it keeps its legacy body.
 */
const COMPLETION_FAILURE: Refusal = {
  status: 500,
  body: {
    error: 'Setup failed. Please try again. Details have been logged.',
    issue: { code: 'SETUP_COMPLETE_FAILED' },
  },
  en: 'The setup could not be completed. Please try again.',
  ar: 'تعذّر إكمال الإعداد. يرجى المحاولة مرة أخرى.',
}

function createFetchMock(options: {
  stepRefusal?: { status: number; body: Record<string, unknown> }
  completeRefusal?: { status: number; body: Record<string, unknown> }
  currentStep?: number
}) {
  const stepRefusal = options.stepRefusal
  const completeRefusal = options.completeRefusal

  return jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString()
    if (url === '/api/c/acme/info') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          id: 'tenant-1',
          name: 'Acme Business',
          businessType: 'retail',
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
          currentStep: options.currentStep ?? 0,
          data: { fiscalYearStart: '2026-01-01' },
        }),
      } as Response
    }
    if (url.startsWith('/api/c/acme/setup/step/') && init?.method === 'POST') {
      if (stepRefusal) {
        return {
          ok: false,
          status: stepRefusal.status,
          json: async () => stepRefusal.body,
        } as Response
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) } as Response
    }
    if (url === '/api/c/acme/setup/complete' && init?.method === 'POST') {
      if (completeRefusal) {
        return {
          ok: false,
          status: completeRefusal.status,
          json: async () => completeRefusal.body,
        } as Response
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) } as Response
    }
    return {
      ok: false,
      status: 404,
      json: async () => ({ error: `Unexpected URL: ${url}` }),
    } as Response
  })
}

describe('the failures of the setup wizard', () => {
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
  })

  afterEach(() => {
    jest.useRealTimers()
    global.fetch = originalFetch
  })

  it.each(REFUSALS)(
    'shows the refusal of the step in English and in Arabic: $en',
    async ({ status, body, en, ar }) => {
      const user = userEvent.setup({ delay: null })

      // English
      global.fetch = createFetchMock({ stepRefusal: { status, body } })
      const english = render(<SetupWizard companySlug="acme" />, { locale: 'en' })
      await screen.findByRole('heading', { level: 2, name: 'Retail Store Setup' })
      await user.click(screen.getByRole('button', { name: 'Continue' }))
      expect(await screen.findByText(en)).toBeInTheDocument()
      english.unmount()

      // Arabic
      global.fetch = createFetchMock({ stepRefusal: { status, body } })
      const arabic = render(<SetupWizard companySlug="acme" />, { locale: 'ar' })
      await screen.findByRole('heading', { level: 2, name: 'إعداد متجر التجزئة' })
      await user.click(screen.getByRole('button', { name: 'متابعة' }))
      expect(await screen.findByText(ar)).toBeInTheDocument()
      arabic.unmount()
    },
  )

  it('shows the refusal of the completion of the setup', async () => {
    const user = userEvent.setup({ delay: null })

    global.fetch = createFetchMock({ completeRefusal: COMPLETION_FAILURE, currentStep: 5 })
    render(<SetupWizard companySlug="acme" />, { locale: 'en' })

    const completeButton = await screen.findByRole('button', { name: 'Complete Setup' })
    await user.click(completeButton)

    expect(await screen.findByText(COMPLETION_FAILURE.en)).toBeInTheDocument()
  })

  it('reads the legacy sentence of a refusal that carries no descriptor', async () => {
    const user = userEvent.setup({ delay: null })

    global.fetch = createFetchMock({
      stepRefusal: {
        status: 500,
        body: { error: 'Failed to save setup step' },
      },
    })
    render(<SetupWizard companySlug="acme" />, { locale: 'en' })

    await screen.findByRole('heading', { level: 2, name: 'Retail Store Setup' })
    await user.click(screen.getByRole('button', { name: 'Continue' }))

    expect(await screen.findByText('The setup step could not be saved. Please try again.')).toBeInTheDocument()
  })

  it('renders the refusal again in the new language when the language of the screen changes', async () => {
    const user = userEvent.setup({ delay: null })

    global.fetch = createFetchMock({ stepRefusal: REFUSALS[0] })

    function WizardWithLanguageSwitch() {
      const [locale, setLocale] = useState<'ar' | 'en'>('ar')
      return (
        <NextIntlClientProvider
          locale={locale}
          messages={(locale === 'ar' ? arMessages : enMessages) as never}
          timeZone="Asia/Kuwait"
        >
          <button type="button" onClick={() => setLocale('en')}>
            switch to English
          </button>
          <SetupWizard companySlug="acme" />
        </NextIntlClientProvider>
      )
    }

    render(<WizardWithLanguageSwitch />)

    await screen.findByRole('heading', { level: 2, name: 'إعداد متجر التجزئة' })
    await user.click(screen.getByRole('button', { name: 'متابعة' }))
    expect(await screen.findByText(REFUSALS[0].ar)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'switch to English' }))

    await waitFor(() => {
      expect(screen.getByText(REFUSALS[0].en)).toBeInTheDocument()
    })
  })

  it('keeps the step when the save of the step was refused', async () => {
    const user = userEvent.setup({ delay: null })

    global.fetch = createFetchMock({
      stepRefusal: REFUSALS[4],
    })
    render(<SetupWizard companySlug="acme" />, { locale: 'en' })

    await screen.findByRole('heading', { level: 2, name: 'Retail Store Setup' })
    await user.click(screen.getByRole('button', { name: 'Continue' }))

    await screen.findByText(REFUSALS[4].en)
    // The wizard did not move on: the step that was not saved is still open.
    expect(screen.getByRole('heading', { level: 2, name: 'Retail Store Setup' })).toBeInTheDocument()
  })
})
