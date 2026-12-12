/**
 * @jest-environment jsdom
 *
 * The refusal of the account login is one sentence.
 *
 * A missing account, a wrong password, a deactivated account and an account
 * that may only sign in with Google are the same answer, in every language,
 * and the reason never reaches the screen.
 */

import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import enMessages from '../../../../../messages/en/auth.json'
import arMessages from '../../../../../messages/ar/auth.json'
import LoginClient from '../LoginClient'

const mockSignIn = jest.fn()

jest.mock('next-auth/react', () => ({
  signIn: (...args: unknown[]) => mockSignIn(...args),
}))

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('next/image', () => ({
  __esModule: true,
  default: () => null,
}))

/** The refusals the provider can answer with. */
const REFUSALS = [
  'CredentialsSignin',
  'AccountNotFound',
  'PasswordInvalid',
  'AccountDisabled',
  'OAuthAccountOnly',
]

describe('the account login', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    mockSignIn.mockReset()
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({ user: null }),
    })) as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  /** Signs in once per refusal and reads the sentence the screen shows. */
  async function readRefusals(locale: 'en' | 'ar'): Promise<string[]> {
    const messages = locale === 'ar' ? arMessages : enMessages
    const { unmount } = renderWithIntl(<LoginClient />, { locale })

    const user = userEvent.setup({ delay: null })
    await user.type(
      await screen.findByLabelText(messages.common.emailAddress),
      'waleed@example.com',
    )
    await user.type(screen.getByLabelText(messages.common.password), 'secret123')

    const submit = screen.getByRole('button', { name: messages.accountLogin.signIn })
    const texts: string[] = []

    for (const refusal of REFUSALS) {
      mockSignIn.mockResolvedValue({ error: refusal })
      await user.click(submit)

      const alert = await screen.findByRole('alert')
      await waitFor(() =>
        expect(alert.textContent).toBe(messages.accountLogin.invalidCredentials),
      )
      texts.push(alert.textContent ?? '')
    }

    unmount()
    return texts
  }

  it('reads the same sentence for every refusal, in English', async () => {
    const texts = await readRefusals('en')

    expect(new Set(texts).size).toBe(1)
    expect(texts[0]).toBe(enMessages.accountLogin.invalidCredentials)
  }, 30000)

  it('reads the same sentence for every refusal, in Arabic', async () => {
    const texts = await readRefusals('ar')

    expect(new Set(texts).size).toBe(1)
    expect(texts[0]).toBe(arMessages.accountLogin.invalidCredentials)
  }, 30000)

  it('keeps the two languages apart', async () => {
    const english = await readRefusals('en')
    const arabic = await readRefusals('ar')

    expect(english[0]).not.toBe(arabic[0])
    expect(arabic[0]).toMatch(/[\u0600-\u06FF]/)
  }, 60000)

  it('shows the password when the eye is pressed, and hides it again', async () => {
    const messages = enMessages
    renderWithIntl(<LoginClient />, { locale: 'en' })

    const user = userEvent.setup({ delay: null })
    const password = await screen.findByLabelText(messages.common.password)

    // The password is masked until the eye is pressed.
    expect(password).toHaveAttribute('type', 'password')

    await user.click(screen.getByRole('button', { name: messages.common.showPassword }))
    expect(password).toHaveAttribute('type', 'text')

    await user.click(screen.getByRole('button', { name: messages.common.hidePassword }))
    expect(password).toHaveAttribute('type', 'password')
  }, 30000)

  it('shows the failure of the request apart from the refusal of the credentials', async () => {
    mockSignIn.mockRejectedValue(new Error('network down'))

    const messages = enMessages
    renderWithIntl(<LoginClient />, { locale: 'en' })

    const user = userEvent.setup({ delay: null })
    await user.type(
      await screen.findByLabelText(messages.common.emailAddress),
      'waleed@example.com',
    )
    await user.type(screen.getByLabelText(messages.common.password), 'secret123')
    await user.click(screen.getByRole('button', { name: messages.accountLogin.signIn }))

    const alert = await screen.findByRole('alert')
    await waitFor(() => expect(alert.textContent).toBe(messages.common.genericError))
    expect(alert.textContent).not.toBe(messages.accountLogin.invalidCredentials)
  }, 30000)
})
