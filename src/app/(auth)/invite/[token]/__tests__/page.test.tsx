import { Suspense } from 'react'
import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import enAuth from '../../../../../../messages/en/auth.json'
import arAuth from '../../../../../../messages/ar/auth.json'
import InviteAcceptPage from '../page'

/**
 * The refusal of the acceptance.
 *
 * The server answers every refusal of the acceptance with the same body, so
 * the answer never tells whether an account exists for the invited address.
 * The screen shows that one answer, in the language of the page.
 */
describe('the refusal of the invite acceptance', () => {
  const originalFetch = global.fetch

  // The promise of the route parameters is made once: a new promise on every
  // render would make the page suspend again and again.
  const inviteParams = Promise.resolve({ token: 'invite-token' })

  afterEach(() => {
    global.fetch = originalFetch
    jest.restoreAllMocks()
  })

  const invite = {
    email: 'invitee@example.com',
    invitedBy: 'Owner User',
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    tenantAssignments: [
      {
        tenantId: 'tenant-1',
        tenantName: 'Acme Store',
        tenantSlug: 'acme-store',
        businessType: 'retail',
        role: 'cashier',
      },
    ],
  }

  /**
   * The lookup of the invitation answers with the invitation, and the
   * acceptance answers with the refusal of the server. The refusal body is
   * the one of the server, whatever the state of the account is.
   */
  function mockServer(refusalBody: Record<string, unknown>) {
    global.fetch = jest.fn(async (url: string) => {
      if (String(url).includes('/accept')) {
        return {
          ok: false,
          status: 400,
          json: async () => refusalBody,
        } as unknown as Response
      }
      return {
        ok: true,
        status: 200,
        json: async () => invite,
      } as unknown as Response
    }) as unknown as typeof global.fetch
  }

  const serverRefusal = {
    error:
      "We couldn't accept this invite with those details. If you already have an account, choose 'I already have an account' and enter its password. Otherwise choose 'I'm new here'.",
    issue: { code: 'INVITE_ACCEPT_FAILED' },
  }

  async function refuseAcceptance(locale: 'en' | 'ar') {
    const labels = locale === 'en' ? enAuth.invite : arAuth.invite
    const user = userEvent.setup({ delay: null })

    const existingMode = await screen.findByRole('button', { name: labels.modeExisting })
    await user.click(existingMode)

    const passwordField = await screen.findByLabelText(labels.existingPasswordLabel)
    await user.type(passwordField, 'WrongPassword999')

    const accept = await screen.findByRole('button', { name: labels.accept })
    await user.click(accept)

    return screen.findByRole('alert')
  }

  async function renderPage(locale: 'en' | 'ar') {
    // The page reads the parameters of the route with `use`, so it suspends
    // once. The wait is inside `act`, so the page is on the screen before
    // the first question is asked.
    await act(async () => {
      renderWithIntl(
        <Suspense fallback={null}>
          <InviteAcceptPage params={inviteParams} />
        </Suspense>,
        { locale }
      )
    })
  }

  it('shows one refusal sentence in English, whatever the state of the account is', async () => {
    mockServer(serverRefusal)
    await renderPage('en')
    const alert = await refuseAcceptance('en')

    expect(alert).toHaveTextContent('The invitation could not be accepted.')
  })

  it('shows one refusal sentence in Arabic, whatever the state of the account is', async () => {
    mockServer(serverRefusal)
    await renderPage('ar')
    const alert = await refuseAcceptance('ar')

    expect(alert).toHaveTextContent('تعذّر قبول الدعوة.')
  })

  it('shows the same refusal when the server answers with the legacy body alone', async () => {
    mockServer({ error: serverRefusal.error })
    await renderPage('en')
    const alert = await refuseAcceptance('en')

    expect(alert).toHaveTextContent('The invitation could not be accepted.')
  })
})
