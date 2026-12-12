/**
 * The step of the verification of the registration.
 *
 * The screen asks for the new representation of the error, so a refusal of
 * the route names its outcome. The countdown starts only when the route
 * says that it sent the code, and the failure is kept as a descriptor, so
 * a language switch renders it again in the new language.
 */
import { screen, waitFor } from '@testing-library/react'
import { renderWithIntl, IntlTestProvider } from '@/test-utils/intl'
import { StepEmailVerification } from '../StepEmailVerification'

interface FetchCall {
  headers: Record<string, string>
}

let calls: FetchCall[] = []
let answer: { ok: boolean; status?: number; body: unknown } = { ok: true, body: { success: true } }

beforeEach(() => {
  calls = []
  answer = { ok: true, body: { success: true } }

  global.fetch = jest.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ headers: (init?.headers ?? {}) as Record<string, string> })
    return {
      ok: answer.ok,
      status: answer.status ?? (answer.ok ? 200 : 500),
      json: async () => answer.body,
    } as Response
  }) as unknown as typeof global.fetch
})

function step(locale: 'en' | 'ar' = 'en') {
  return (
    <IntlTestProvider locale={locale}>
      <StepEmailVerification email="a@example.com" onVerified={jest.fn()} onBack={jest.fn()} />
    </IntlTestProvider>
  )
}

describe('the step of the verification of the registration', () => {
  it('asks for the new representation of the error', async () => {
    renderWithIntl(step())

    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0].headers['X-PosPay-Error-Contract']).toBe('1')
  })

  it('starts the countdown only when the route says that it sent the code', async () => {
    answer = { ok: true, body: { success: true } }
    renderWithIntl(step())

    await waitFor(() => expect(screen.getByText(/Resend in/)).toBeInTheDocument())
  })

  it('starts no countdown when the answer of the route carries no success', async () => {
    answer = { ok: true, body: { something: 'else' } }
    renderWithIntl(step())

    await waitFor(() => expect(calls).toHaveLength(1))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Resend Code' })).toBeInTheDocument(),
    )
    expect(screen.queryByText(/Resend in/)).toBeNull()
  })

  it('shows the guidance of the quota when the route refuses the request', async () => {
    answer = {
      ok: false,
      status: 429,
      body: {
        error: 'Too many requests. Please try again later.',
        issue: { code: 'RATE_LIMITED' },
      },
    }
    renderWithIntl(step())

    await waitFor(() =>
      expect(screen.getByText('Too many requests. Please wait a moment and try again.')).toBeInTheDocument(),
    )
    expect(screen.queryByText(/Resend in/)).toBeNull()
  })

  it('keeps the failure as a descriptor, so a language switch renders it again', async () => {
    answer = {
      ok: false,
      status: 429,
      body: {
        error: 'Too many requests. Please try again later.',
        issue: { code: 'RATE_LIMITED' },
      },
    }

    const view = renderWithIntl(step('en'))
    await waitFor(() =>
      expect(screen.getByText('Too many requests. Please wait a moment and try again.')).toBeInTheDocument(),
    )

    view.rerender(step('ar'))

    expect(
      screen.getByText('عدد كبير من الطلبات. يرجى الانتظار قليلًا والمحاولة مرة أخرى.'),
    ).toBeInTheDocument()
  })

  it('gives the link that resends the code a target of at least 44 pixels', async () => {
    answer = { ok: true, body: { something: 'else' } }
    renderWithIntl(step())

    await waitFor(() => expect(calls).toHaveLength(1))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Resend Code' })).toBeInTheDocument(),
    )

    const button = screen.getByRole('button', { name: 'Resend Code' })
    expect(button.className).toContain('min-h-[44px]')
    expect(button.className).toContain('min-w-[44px]')
    expect(button.className).toContain('xl:min-h-0')
    expect(button.className).toContain('xl:min-w-0')
  })
})
