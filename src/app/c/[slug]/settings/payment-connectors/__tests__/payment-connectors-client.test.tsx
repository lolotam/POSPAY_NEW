import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import PaymentConnectorsClient from '../PaymentConnectorsClient'

// jsdom knows no animation: the ui-sdk switch asks for the animations of the
// element when it is pressed.
if (!Element.prototype.getAnimations) {
  Element.prototype.getAnimations = () => []
}

jest.mock('@/components/ui/toast', () => ({
  toast: {
    success: jest.fn(),
    error: jest.fn(),
  },
}))

import { toast } from '@/components/ui/toast'

/**
 * The card of the payment connectors of a company.
 *
 * The badge of the card tells that the environment the company runs with has
 * its keys. The keys of the other environment say nothing about this one, and
 * a card whose keys were cleared is not connected any more.
 */
describe('the badge of the payment connectors of a company', () => {
  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
    jest.restoreAllMocks()
  })

  /** The state of the two environments of the connection. */
  interface ConnectorState {
    mode: 'sandbox' | 'live'
    sandboxConfigured: boolean
    liveConfigured: boolean
    /** Whether the company has a connection at all. */
    connected?: boolean
  }

  function stubFetch(state: ConnectorState) {
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/api/settings/payment-connectors')) {
        if (init?.method === 'DELETE') {
          if (url.includes('mode=live')) state.liveConfigured = false
          else state.sandboxConfigured = false
          return { ok: true, status: 200, json: async () => ({}) } as Response
        }
        if (init?.method === 'POST') {
          // The connection is created without any key: the environment of the
          // company has to be filled in before it can pay.
          state.connected = true
          return { ok: true, status: 200, json: async () => ({}) } as Response
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            providers: [
              {
                provider: 'myfatoorah',
                visible: true,
                visibilityUnknown: false,
                connection: state.connected === false ? null : {
                  id: 'connection-1',
                  provider: 'myfatoorah',
                  mode: state.mode,
                  label: 'My account',
                  baseCurrency: 'KWD',
                  createdAt: '2026-12-09T10:00:00.000Z',
                  sandbox: {
                    configured: state.sandboxConfigured,
                    last4: state.sandboxConfigured ? '1234' : null,
                  },
                  live: {
                    configured: state.liveConfigured,
                    last4: state.liveConfigured ? '5678' : null,
                  },
                  lastTestedAt: null,
                  lastTestOk: null,
                  lastTestMode: null,
                },
              },
            ],
          }),
        } as Response
      }
      return { ok: true, status: 200, json: async () => ({}) } as Response
    }) as unknown as typeof fetch
  }

  it('shows the badge when the environment of the company has its keys', async () => {
    stubFetch({ mode: 'sandbox', sandboxConfigured: true, liveConfigured: false })

    renderWithIntl(<PaymentConnectorsClient allowed />)

    expect(await screen.findByText('Connected')).toBeInTheDocument()
  })

  it('hides the badge when the keys of the environment are cleared', async () => {
    const state: ConnectorState = {
      mode: 'sandbox',
      sandboxConfigured: true,
      liveConfigured: true,
    }
    stubFetch(state)

    renderWithIntl(<PaymentConnectorsClient allowed />)

    expect(await screen.findByText('Connected')).toBeInTheDocument()

    // The keys of the sandbox are cleared: the connection is not connected
    // any more, even though the live environment still has its keys.
    const clearButtons = await screen.findAllByRole('button', { name: 'Clear' })
    await userEvent.click(clearButtons[0])

    await waitFor(() => {
      expect(screen.queryByText('Connected')).not.toBeInTheDocument()
    })
  })

  it('says that the connection was created and shows no badge before the keys are set', async () => {
    // The toast of the card is the toast of the ui-sdk, and the connection
    // that was just created carries no key yet: the badge of the card is not
    // shown until the environment of the company has its keys.
    stubFetch({
      mode: 'sandbox',
      sandboxConfigured: false,
      liveConfigured: false,
      connected: false,
    })

    renderWithIntl(<PaymentConnectorsClient allowed />)

    await screen.findByText('MyFatoorah')

    await userEvent.click(screen.getByRole('button', { name: /Connect/i }))

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalled()
    })
    expect(toast.success).toHaveBeenCalledWith(
      'The connection was created. Add the keys of the environment to pay with it.',
    )
    expect(screen.queryByText('Connected')).not.toBeInTheDocument()
  })

  it('follows the environment of the company and not the other one', async () => {
    // The company runs with the live environment, whose keys are not set:
    // the badge is not shown, although the sandbox has its keys.
    stubFetch({ mode: 'live', sandboxConfigured: true, liveConfigured: false })

    renderWithIntl(<PaymentConnectorsClient allowed />)

    await screen.findByText('MyFatoorah')
    expect(screen.queryByText('Connected')).not.toBeInTheDocument()
  })
})
