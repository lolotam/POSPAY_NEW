import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import ResetPasswordPage from '../page'

const mockGetCookie = jest.fn()

jest.mock('next/headers', () => ({
  headers: async () => new Headers({ host: 'localhost:3000' }),
  cookies: async () => ({ get: mockGetCookie }),
}))

describe('ResetPasswordPage', () => {
  const originalFetch = global.fetch

  beforeEach(() => mockGetCookie.mockReset())
  afterEach(() => { global.fetch = originalFetch })

  it('shows the invalid-link state for an empty cookie', async () => {
    mockGetCookie.mockReturnValue({ value: '' })
    renderWithIntl(await ResetPasswordPage(), { locale: 'en' })

    expect(screen.getByRole('heading', { name: 'Invalid Reset Link' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Request New Reset Link' })).toHaveAttribute('href', '/forgot-password')
  })

  it.each(['RESET_LINK_INVALID', 'ACCOUNT_NOT_FOUND'])('renders the form for the local cookie, posts only the password, and shows the invalid-link state on %s', async (code) => {
    mockGetCookie.mockImplementation((name: string) => name === 'pospay_reset_token' ? { value: 'cookie-token' } : undefined)
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({ issue: { code } }),
    })
    const user = userEvent.setup({ delay: null })
    renderWithIntl(await ResetPasswordPage(), { locale: 'en' })

    await user.type(screen.getByLabelText('New Password'), 'password123')
    await user.type(screen.getByLabelText('Confirm Password'), 'password123')
    await user.click(screen.getByRole('button', { name: 'Reset Password' }))

    expect(global.fetch).toHaveBeenCalledWith('/api/auth/reset-password', expect.objectContaining({
      method: 'POST',
      referrerPolicy: 'origin',
      body: JSON.stringify({ newPassword: 'password123' }),
    }))
    expect(await screen.findByRole('heading', { name: 'Invalid Reset Link' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Request New Reset Link' })).toHaveAttribute('href', '/forgot-password')
  })
})
