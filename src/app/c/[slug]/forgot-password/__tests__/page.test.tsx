import { act, screen, waitFor } from '@testing-library/react'
import { createAgent } from '@ui-sdk/react/agent'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'

const mockGetCookie = jest.fn()

jest.mock('next/headers', () => ({
  headers: async () => new Headers({ host: 'acme.pospay.systems' }),
  cookies: async () => ({ get: mockGetCookie }),
}))

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn(), prefetch: jest.fn() }),
}))

import StaffForgotPasswordPage from '@/app/c/[slug]/forgot-password/page'

function createFetchMock(overrides?: {
  forgotHandler?: (init?: RequestInit) => Promise<Response>
  resetHandler?: (init?: RequestInit) => Promise<Response>
}) {
  return jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString()
    if (url === '/api/c/acme/public-info') {
      return {
        ok: true,
        status: 200,
        json: async () => ({ name: 'Acme Store' }),
      } as Response
    }
    if (url === '/api/auth/staff-forgot-password' && init?.method === 'POST') {
      if (overrides?.forgotHandler) return overrides.forgotHandler(init)
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true }),
      } as Response
    }
    if (url === '/api/auth/staff-reset-password' && init?.method === 'POST') {
      if (overrides?.resetHandler) return overrides.resetHandler(init)
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true }),
      } as Response
    }
    return {
      ok: false,
      status: 404,
      json: async () => ({ error: `Unexpected URL: ${url}` }),
    } as Response
  })
}

async function renderForgotPasswordPage(hasResetToken = false) {
  mockGetCookie.mockImplementation((name: string) => (
    name === '__Host-pospay_reset_token' ? { value: hasResetToken ? 'cookie-token' : '' } : undefined
  ))
  const page = await StaffForgotPasswordPage({ params: Promise.resolve({ slug: 'acme' }) })

  await act(async () => {
    renderWithIntl(page, { locale: 'en' })
  })
}

describe('StaffForgotPasswordPage', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    global.fetch = createFetchMock()
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('renders forgot-password form with back link to company login', async () => {
    await renderForgotPasswordPage()

    expect(await screen.findByRole('heading', { level: 2, name: 'Forgot password?' })).toBeInTheDocument()
    expect(screen.getByText(/Acme Store/)).toBeInTheDocument()
    expect(screen.getByLabelText('Email Address')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Send Reset Link' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to Sign In' })).toHaveAttribute('href', '/c/acme/login')
  })

  it('submits email and tenantSlug to /api/auth/staff-forgot-password and shows success state', async () => {
    const user = userEvent.setup({ delay: null })
    await renderForgotPasswordPage()

    await user.type(await screen.findByLabelText('Email Address'), 'cashier@acme.test')
    await user.click(screen.getByRole('button', { name: 'Send Reset Link' }))

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith('/api/auth/staff-forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'cashier@acme.test', tenantSlug: 'acme' }),
      })
    })

    expect(await screen.findByRole('heading', { level: 2, name: 'Check your email' })).toBeInTheDocument()
    expect(screen.getByText('cashier@acme.test')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to Sign In' })).toHaveAttribute('href', '/c/acme/login')

    await user.click(screen.getByRole('button', { name: 'Try another email' }))
    expect(screen.getByRole('heading', { level: 2, name: 'Forgot password?' })).toBeInTheDocument()
    expect(screen.getByLabelText('Email Address')).toHaveValue('')
  })

  it('displays API error message and network fallback error when request fails', async () => {
    const user = userEvent.setup({ delay: null })
    global.fetch = createFetchMock({
      forgotHandler: async () => ({
        ok: false,
        status: 400,
        json: async () => ({ error: 'Too many requests' }),
      } as Response),
    })

    await renderForgotPasswordPage()

    await user.type(await screen.findByLabelText('Email Address'), 'cashier@acme.test')
    await user.click(screen.getByRole('button', { name: 'Send Reset Link' }))

    // The refusal of the request is one sentence; it never names the address.
    expect(await screen.findByText('An error occurred. Please try again.')).toBeInTheDocument()

    global.fetch = createFetchMock({
      forgotHandler: async () => {
        throw new Error('Network failure')
      },
    })

    await user.click(screen.getByRole('button', { name: 'Send Reset Link' }))
    expect(await screen.findByText('An error occurred. Please try again.')).toBeInTheDocument()
  })

  it('validates and submits reset-password form when hasResetToken is true', async () => {
    const user = userEvent.setup({ delay: null })
    await renderForgotPasswordPage(true)

    expect(await screen.findByRole('heading', { level: 2, name: 'Set new password' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to Sign In' })).toHaveAttribute('href', '/c/acme/login')

    await user.type(screen.getByLabelText('New Password'), 'password123')
    await user.type(screen.getByLabelText('Confirm Password'), 'different123')
    await user.click(screen.getByRole('button', { name: 'Reset Password' }))

    expect(screen.getByText('Passwords do not match')).toBeInTheDocument()

    await user.clear(screen.getByLabelText('Confirm Password'))
    await user.type(screen.getByLabelText('Confirm Password'), 'password123')
    await user.click(screen.getByRole('button', { name: 'Reset Password' }))

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith('/api/auth/staff-reset-password', {
        method: 'POST',
        referrerPolicy: 'origin',
        headers: { 'Content-Type': 'application/json', 'X-PosPay-Error-Contract': '1' },
        body: JSON.stringify({ newPassword: 'password123', tenantSlug: 'acme' }),
      })
    })

    expect(await screen.findByRole('heading', { level: 2, name: 'Password reset!' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Sign In' })).toHaveAttribute('href', '/c/acme/login')
  })

  it('switches to requesting a link with the named text button', async () => {
    const user = userEvent.setup({ delay: null })
    await renderForgotPasswordPage(true)

    expect(createAgent().snapshot().map(control => control.label)).toContain('Request a new link')
    await user.click(screen.getByRole('button', { name: 'Request a new link' }))

    expect(await screen.findByRole('button', { name: 'Send Reset Link' })).toBeInTheDocument()
    expect(screen.queryByLabelText('New Password')).not.toBeInTheDocument()
  })

  it.each(['RESET_LINK_INVALID', 'USER_NOT_FOUND', 'LINKED_ACCOUNT_RESET'])(
    'shows %s on the request form after reset fails', async code => {
    const user = userEvent.setup({ delay: null })
    global.fetch = createFetchMock({
      resetHandler: async () => ({
        ok: false,
        status: 400,
        json: async () => ({ issue: { code } }),
      } as Response),
    })
    await renderForgotPasswordPage(true)

    await user.type(screen.getByLabelText('New Password'), 'password123')
    await user.type(screen.getByLabelText('Confirm Password'), 'password123')
    await user.click(screen.getByRole('button', { name: 'Reset Password' }))

    expect(await screen.findByRole('alert')).not.toBeEmptyDOMElement()
    expect(screen.getByRole('button', { name: 'Send Reset Link' })).toBeInTheDocument()
  })
})
