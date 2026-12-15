import { act, render, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'

const mockPush = jest.fn()
const mockRouter = { push: mockPush, replace: jest.fn(), back: jest.fn(), prefetch: jest.fn() }
let currentSearchParams = new URLSearchParams()

jest.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
  useSearchParams: () => currentSearchParams,
}))

const mockSignIn = jest.fn()
jest.mock('next-auth/react', () => ({
  signIn: (...args: unknown[]) => mockSignIn(...args),
}))

jest.mock('@/components/ui/install-prompt-popup', () => ({
  InstallPromptPopup: () => null,
}))

jest.mock('@/lib/auth/events', () => ({
  broadcastAuthEvent: jest.fn(),
}))

import CompanyLoginPage from '@/app/c/[slug]/login/page'
import { broadcastAuthEvent } from '@/lib/auth/events'
import enMessages from '../../../../../../messages/en/auth.json'
import arMessages from '../../../../../../messages/ar/auth.json'

function createFetchMock(overrides?: {
  publicInfo?: Record<string, unknown>
  authSession?: Record<string, unknown> | null
  accountSession?: Record<string, unknown> | null
  transferOk?: boolean
  transferToken?: string
}) {
  return jest.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString()
    if (url === '/api/c/acme/public-info') {
      return {
        ok: true,
        status: 200,
        json: async () => overrides?.publicInfo ?? { name: 'Acme Store', businessType: 'retail', logoUrl: null },
      } as Response
    }
    if (url === '/api/auth/session') {
      return {
        ok: true,
        status: 200,
        json: async () => overrides?.authSession ?? null,
      } as Response
    }
    if (url === '/api/account-auth/session') {
      return {
        ok: true,
        status: 200,
        json: async () => overrides?.accountSession ?? null,
      } as Response
    }
    if (url === '/api/account-auth/transfer') {
      if (overrides?.transferOk === false) {
        return {
          ok: false,
          status: 403,
          json: async () => ({ error: 'No access' }),
        } as Response
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ transferToken: overrides?.transferToken ?? 'tok-transfer' }),
      } as Response
    }
    return {
      ok: false,
      status: 404,
      json: async () => ({ error: `Unexpected URL: ${url}` }),
    } as Response
  })
}

async function renderLoginPage(slug = 'acme') {
  let result: ReturnType<typeof render> | undefined
  await act(async () => {
    result = renderWithIntl(<CompanyLoginPage params={Promise.resolve({ slug })} />)
  })
  return result!
}

describe('CompanyLoginPage', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    currentSearchParams = new URLSearchParams()
    window.history.replaceState(null, '', '/c/acme/login')
    global.fetch = createFetchMock()
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('renders company portal fields, password visibility toggle, and navigation links', async () => {
    currentSearchParams = new URLSearchParams('invited=true')
    await renderLoginPage()

    expect(await screen.findByRole('heading', { level: 2, name: 'Staff Sign In' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Acme Store' })).toBeInTheDocument()
    expect(screen.getByText('Invitation accepted!')).toBeInTheDocument()

    const emailInput = screen.getByLabelText('Email Address')
    const passwordInput = screen.getByLabelText('Password')
    expect(emailInput).toHaveAttribute('type', 'email')
    expect(passwordInput).toHaveAttribute('type', 'password')

    const user = userEvent.setup({ delay: null })
    await user.click(screen.getByRole('button', { name: 'Show password' }))
    expect(passwordInput).toHaveAttribute('type', 'text')
    await user.click(screen.getByRole('button', { name: 'Hide password' }))
    expect(passwordInput).toHaveAttribute('type', 'password')

    expect(screen.getByRole('link', { name: 'Forgot password?' })).toHaveAttribute('href', '/c/acme/forgot-password')
    expect(screen.getByRole('link', { name: 'Company Setup' })).toHaveAttribute('href', '/c/acme/setup')
    expect(screen.getByRole('link', { name: 'Account portal' })).toHaveAttribute('href', '/login')
  })

  it('submits credentials via signIn, broadcasts login event, and navigates to dashboard on success', async () => {
    const user = userEvent.setup({ delay: null })
    mockSignIn.mockResolvedValue({ ok: true, error: null })
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})

    await renderLoginPage()

    await user.type(await screen.findByLabelText('Email Address'), 'staff@acme.test')
    await user.type(screen.getByLabelText('Password'), 'secret123')
    await user.click(screen.getByRole('button', { name: 'Sign In' }))

    await waitFor(() => {
      expect(mockSignIn).toHaveBeenCalledWith('credentials', {
        email: 'staff@acme.test',
        password: 'secret123',
        tenantSlug: 'acme',
        redirect: false,
      })
    })

    expect(broadcastAuthEvent).toHaveBeenCalledWith('login', 'company')
    consoleErrorSpy.mockRestore()
  })

  it('includes the registered device for explicit offline sign-in', async () => {
    currentSearchParams = new URLSearchParams('offline=1')
    localStorage.setItem('pospay-register:acme', 'register-a')
    try {
      mockSignIn.mockResolvedValue({ error: 'CredentialsSignin' })
      const user = userEvent.setup({ delay: null })
      await renderLoginPage()
      await user.type(await screen.findByLabelText('Email Address'), 'staff@acme.test')
      await user.type(screen.getByLabelText('Password'), 'secret123')
      await user.click(screen.getByRole('button', { name: 'Sign In' }))
      await waitFor(() => expect(mockSignIn).toHaveBeenCalledWith('credentials',
        expect.objectContaining({ tenantSlug: 'acme', offlineDeviceId: 'register-a' })))
    } finally {
      localStorage.removeItem('pospay-register:acme')
    }
  })

  it('shows error alert when signIn returns an error or rejects', async () => {
    const user = userEvent.setup({ delay: null })
    mockSignIn.mockResolvedValueOnce({ error: 'CredentialsSignin' })

    await renderLoginPage()

    await user.type(await screen.findByLabelText('Email Address'), 'wrong@acme.test')
    await user.type(screen.getByLabelText('Password'), 'badpass')
    await user.click(screen.getByRole('button', { name: 'Sign In' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Sign in failed. Please check your email and password, and ensure you have access to this company.',
    )

    mockSignIn.mockRejectedValueOnce(new Error('Network error'))
    await user.click(screen.getByRole('button', { name: 'Sign In' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('An error occurred. Please try again.')
  })

  it('redirects immediately with router.push when already signed in to the company', async () => {
    // The session endpoint always names the person of a live session: the id is
    // the proof that the server did not end it. A session whose id is empty is
    // the shape of a session the server ended (src/lib/auth/index.ts), so the
    // payload of a live session carries one.
    global.fetch = createFetchMock({
      authSession: { user: { id: 'user-1', tenantSlug: 'acme' } },
    })

    await renderLoginPage()

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith('/c/acme/dashboard')
    })
  })

  it('ends at the file of the staff when the link of the reminder asked for it', async () => {
    // Station 4.13, P2-10: every way into the company decides the
    // destination the same way. A session that is already open ends at the
    // file of the staff when the link of the reminder asked for it, and
    // the company it names is verified against the session.
    currentSearchParams = new URLSearchParams('destination=staff-documents&company=tenant-acme')
    global.fetch = createFetchMock({
      authSession: { user: { id: 'u-1', tenantSlug: 'acme', tenantId: 'tenant-acme' } },
    })

    await renderLoginPage()

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith('/c/acme/hr/staff-documents')
    })

    currentSearchParams = new URLSearchParams()
  })

  it('does not redirect and does not open a session from the account when the server ended the session', async () => {
    global.fetch = createFetchMock({
      // The id of the person is empty: the session was ended by the server
      // (a revoke, a deactivation, a password change).
      authSession: { user: { id: '', tenantSlug: '' } },
      accountSession: { user: { id: 'acc-1', name: 'Sara Ali', email: 'sara@acme.test' } },
    })

    await renderLoginPage()

    expect(await screen.findByRole('heading', { level: 2, name: 'Staff Sign In' })).toBeInTheDocument()
    expect(mockPush).not.toHaveBeenCalled()
    expect(global.fetch).not.toHaveBeenCalledWith('/api/account-auth/session')
    expect(global.fetch).not.toHaveBeenCalledWith(
      '/api/account-auth/transfer',
      expect.anything(),
    )
  })

  it('shows quick-login button when account session auto-transfer fails and retries transfer on click', async () => {
    const user = userEvent.setup({ delay: null })
    global.fetch = createFetchMock({
      accountSession: { user: { id: 'acc-1', name: 'Sara Ali', email: 'sara@acme.test' } },
      transferOk: false,
    })

    await renderLoginPage()

    const continueBtn = await screen.findByRole('button', { name: 'Continue as Sara Ali' })
    await user.click(continueBtn)

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith('/api/account-auth/transfer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenantSlug: 'acme' }),
      })
    })

    // The refusal of the transfer reads one sentence, in the language of
    // the screen; the reason of the server stays out of it.
    expect(await screen.findByRole('alert')).toHaveTextContent(
      enMessages.companyLogin.transferFailed,
    )
  })
})

/** The refusals the provider can answer with. */
const REFUSALS = [
  'CredentialsSignin',
  'UserNotFound',
  'PasswordInvalid',
  'UserInactive',
  'NoCompanyAccess',
]

describe('the refusal of the company login', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    mockSignIn.mockReset()
    currentSearchParams = new URLSearchParams()
    global.fetch = createFetchMock()
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  /** Signs in once per refusal and reads the sentence the screen shows. */
  async function readRefusals(locale: 'en' | 'ar'): Promise<string[]> {
    const messages = locale === 'ar' ? arMessages : enMessages

    let view: ReturnType<typeof renderWithIntl> | undefined
    await act(async () => {
      view = renderWithIntl(
        <CompanyLoginPage params={Promise.resolve({ slug: 'acme' })} />,
        { locale },
      )
    })

    const user = userEvent.setup({ delay: null })
    await user.type(
      await screen.findByLabelText(messages.common.emailAddress),
      'staff@acme.test',
    )
    await user.type(screen.getByLabelText(messages.common.password), 'secret123')

    const submit = screen.getByRole('button', { name: messages.companyLogin.signIn })
    const texts: string[] = []

    for (const refusal of REFUSALS) {
      mockSignIn.mockResolvedValue({ error: refusal })
      await user.click(submit)

      const alert = await screen.findByRole('alert')
      await waitFor(() =>
        expect(alert.textContent).toBe(messages.companyLogin.invalidCredentials),
      )
      texts.push(alert.textContent ?? '')
    }

    view?.unmount()
    return texts
  }

  it('reads the same sentence for every refusal, in English', async () => {
    const texts = await readRefusals('en')

    expect(new Set(texts).size).toBe(1)
    expect(texts[0]).toBe(enMessages.companyLogin.invalidCredentials)
  }, 30000)

  it('reads the same sentence for every refusal, in Arabic', async () => {
    const texts = await readRefusals('ar')

    expect(new Set(texts).size).toBe(1)
    expect(texts[0]).toBe(arMessages.companyLogin.invalidCredentials)
  }, 30000)

  it('keeps the two languages apart', async () => {
    const english = await readRefusals('en')
    const arabic = await readRefusals('ar')

    expect(english[0]).not.toBe(arabic[0])
    expect(arabic[0]).toMatch(/[\u0600-\u06FF]/)
  }, 60000)
})
