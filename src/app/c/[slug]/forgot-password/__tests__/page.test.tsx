import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'

let currentSearchParams = new URLSearchParams()

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn(), prefetch: jest.fn() }),
  useSearchParams: () => currentSearchParams,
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

async function renderForgotPasswordPage(slug = 'acme', locale: 'en' | 'ar' = 'en') {
  let result: ReturnType<typeof renderWithIntl> | undefined
  await act(async () => {
    result = renderWithIntl(
      <StaffForgotPasswordPage params={Promise.resolve({ slug })} />,
      { locale },
    )
  })
  return result!
}

describe('StaffForgotPasswordPage', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    currentSearchParams = new URLSearchParams()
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

  it('validates and submits reset-password form when token search param is present', async () => {
    const user = userEvent.setup({ delay: null })
    currentSearchParams = new URLSearchParams('token=reset-tok-1')

    await renderForgotPasswordPage()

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
        headers: { 'Content-Type': 'application/json', 'X-PosPay-Error-Contract': '1' },
        body: JSON.stringify({ token: 'reset-tok-1', newPassword: 'password123' }),
      })
    })

    expect(await screen.findByRole('heading', { level: 2, name: 'Password reset!' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Sign In' })).toHaveAttribute('href', '/c/acme/login')
  })
})
