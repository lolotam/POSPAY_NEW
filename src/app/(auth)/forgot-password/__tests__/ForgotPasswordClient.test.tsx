/**
 * @jest-environment jsdom
 *
 * The acknowledgement of the password recovery is one sentence.
 *
 * An existing account, a missing account and a restricted account all read
 * the same, in every language: the screen never says whether the address
 * holds an account.
 */

import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import enMessages from '../../../../../messages/en/auth.json'
import arMessages from '../../../../../messages/ar/auth.json'
import ForgotPasswordClient from '../ForgotPasswordClient'

/**
 * The answers the recovery route gives.
 *
 * The route answers an existing account, a missing account and a restricted
 * account with the same body and the same status, so the screen has one
 * acknowledgement to show.
 */
const ANSWERS = [
  { name: 'existing account', status: 200, body: { success: true, message: 'Password reset instructions sent' } },
  { name: 'missing account', status: 200, body: { success: true, message: 'Password reset instructions sent' } },
  { name: 'restricted account', status: 200, body: { success: true, message: 'Password reset instructions sent' } },
]

describe('the password recovery', () => {
  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
  })

  /** Answers the request with the given answer and reads the screen. */
  async function requestRecovery(
    locale: 'en' | 'ar',
    answer: { status: number; body: unknown },
  ): Promise<string> {
    const messages = locale === 'ar' ? arMessages : enMessages

    global.fetch = jest.fn(async () => ({
      ok: answer.status >= 200 && answer.status < 300,
      status: answer.status,
      json: async () => answer.body,
    })) as unknown as typeof fetch

    const { unmount } = renderWithIntl(<ForgotPasswordClient />, { locale })
    const user = userEvent.setup({ delay: null })

    await user.type(
      await screen.findByLabelText(messages.forgotPassword.emailLabel),
      'waleed@example.com',
    )
    await user.click(screen.getByRole('button', { name: messages.forgotPassword.send }))

    const heading = await screen.findByRole('heading', { name: messages.forgotPassword.checkTitle })
    const paragraph = heading.parentElement?.querySelector('p')
    const text = paragraph?.textContent ?? ''
    unmount()
    return text
  }

  it('reads the same acknowledgement for every state of the account, in English', async () => {
    const texts: string[] = []

    for (const answer of ANSWERS) {
      texts.push(await requestRecovery('en', answer))
    }

    expect(new Set(texts).size).toBe(1)
    expect(texts[0]).toContain(
      enMessages.forgotPassword.checkBody
        .replace(/<[^>]+>/g, '')
        .replace('{email}', 'waleed@example.com'),
    )
  }, 30000)

  it('reads the same acknowledgement for every state of the account, in Arabic', async () => {
    const texts: string[] = []

    for (const answer of ANSWERS) {
      texts.push(await requestRecovery('ar', answer))
    }

    expect(new Set(texts).size).toBe(1)
    expect(texts[0]).toContain(
      arMessages.forgotPassword.checkBody
        .replace(/<[^>]+>/g, '')
        .replace('{email}', 'waleed@example.com'),
    )
  }, 30000)

  it('keeps the two languages apart', async () => {
    const english = await requestRecovery('en', ANSWERS[0])
    const arabic = await requestRecovery('ar', ANSWERS[0])

    expect(english).not.toBe(arabic)
    expect(arabic).toMatch(/[\u0600-\u06FF]/)
  }, 30000)

  it('gives a limit its own sentence, apart from the acknowledgement', async () => {
    const messages = enMessages

    global.fetch = jest.fn(async () => ({
      ok: false,
      status: 429,
      json: async () => ({ error: 'Too many requests. Please try again later.' }),
    })) as unknown as typeof fetch

    renderWithIntl(<ForgotPasswordClient />, { locale: 'en' })
    const user = userEvent.setup({ delay: null })

    await user.type(
      await screen.findByLabelText(messages.forgotPassword.emailLabel),
      'waleed@example.com',
    )
    await user.click(screen.getByRole('button', { name: messages.forgotPassword.send }))

    const alert = await screen.findByRole('alert')
    await waitFor(() => expect(alert.textContent).toBe(messages.forgotPassword.rateLimited))
    expect(alert.textContent).not.toContain(messages.forgotPassword.checkTitle)
  }, 30000)
})
