import { screen, waitFor } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'
import SettingsClient from '../SettingsClient'

describe('sys-control Payment Gateways card', () => {
  const originalFetch = global.fetch

  beforeAll(() => {
    // jsdom knows no animation: the ui-sdk radio asks for the animations of
    // the element when it is pressed.
    if (!Element.prototype.getAnimations) {
      Element.prototype.getAnimations = () => []
    }
  })

  afterEach(() => {
    global.fetch = originalFetch
    jest.restoreAllMocks()
  })

  /**
   * The answer of the routes the card reads.
   *
   * The card asks for the status of the providers and for the state of the
   * connectors: the visibility, the environment, the primary one.
   */
  function stubFetch(overrides?: {
    gateways?: unknown
    connectors?: unknown
    onWrite?: (url: string, body: unknown) => void
    /** The answers of the reads of the connectors, in order; the last one repeats. */
    connectorReads?: Array<{ status: number; body: unknown }>
    /** The answer of a write of the connectors. */
    writeAnswer?: { status: number; body: unknown }
  }) {
    let connectorReadCount = 0
    const gatewayPayload = overrides?.gateways ?? {
      providers: [
        {
          provider: 'myfatoorah',
          configured: true,
          mode: 'sandbox',
          envVars: [
            { name: 'MYFATOORAH_SANDBOX_API_KEY', configured: true },
            { name: 'MYFATOORAH_SANDBOX_WEBHOOK_SECRET', configured: false },
            { name: 'MYFATOORAH_LIVE_API_KEY', configured: false },
            { name: 'MYFATOORAH_LIVE_WEBHOOK_SECRET', configured: false },
            { name: 'MYFATOORAH_MODE', configured: false, statusLabel: 'default: sandbox' },
            { name: 'MYFATOORAH_BASE_CURRENCY', configured: false, note: 'Must be KWD' },
            {
              name: 'NEXT_PUBLIC_APP_URL',
              configured: true,
              note: 'Required for return/callback URLs',
            },
          ],
        },
        {
          provider: 'tap',
          configured: true,
          mode: 'sandbox',
          envVars: [{ name: 'TAP_SANDBOX_SECRET_KEY', configured: true }],
        },
      ],
    }

    const connectorPayload = overrides?.connectors ?? {
      providers: [
        {
          provider: 'myfatoorah',
          visible: true,
          configured: true,
          mode: 'sandbox',
          modes: [
            { mode: 'sandbox', configured: true },
            { mode: 'live', configured: false },
          ],
          liveAllowed: false,
          connectedTenants: 0,
        },
      ],
      primary: 'myfatoorah',
    }

    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('payment_gateways_status')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ key: 'payment_gateways_status', value: gatewayPayload }),
        } as Response
      }
      if (url.includes('/api/sys-control/payment-connectors')) {
        if (init?.method === 'PUT') {
          overrides?.onWrite?.(url, JSON.parse(String(init.body)))
          const answer = overrides?.writeAnswer ?? {
            status: 200,
            body: { key: 'payment_connector_visibility', value: {} },
          }
          return {
            ok: answer.status < 400,
            status: answer.status,
            json: async () => answer.body,
          } as Response
        }
        const reads = overrides?.connectorReads
        if (reads && reads.length > 0) {
          const answer = reads[Math.min(connectorReadCount, reads.length - 1)]
          connectorReadCount += 1
          return {
            ok: answer.status < 400,
            status: answer.status,
            json: async () => answer.body,
          } as Response
        }
        return {
          ok: true,
          status: 200,
          json: async () => connectorPayload,
        } as Response
      }
      if (url.includes('volume_discounts')) {
        return { ok: true, status: 200, json: async () => ({ value: { tiers: [] } }) } as Response
      }
      if (url.includes('/api/sys-control/coupons')) {
        return { ok: true, status: 200, json: async () => [] } as Response
      }
      return { ok: true, status: 200, json: async () => ({ value: {} }) } as Response
    }) as unknown as typeof fetch
  }

  it('lists the variables of every environment and never shows their values', async () => {
    stubFetch()

    render(<SettingsClient />)

    await waitFor(() => {
      expect(screen.getByText('MYFATOORAH_SANDBOX_API_KEY')).toBeInTheDocument()
      expect(screen.getByText('MYFATOORAH_SANDBOX_WEBHOOK_SECRET')).toBeInTheDocument()
      expect(screen.getByText('MYFATOORAH_LIVE_API_KEY')).toBeInTheDocument()
      expect(screen.getByText('MYFATOORAH_LIVE_WEBHOOK_SECRET')).toBeInTheDocument()
      expect(screen.getByText('MYFATOORAH_MODE')).toBeInTheDocument()
      expect(screen.getByText('MYFATOORAH_BASE_CURRENCY')).toBeInTheDocument()
      expect(screen.getByText('NEXT_PUBLIC_APP_URL')).toBeInTheDocument()
    })

    expect(screen.getByText(/Must be KWD/i)).toBeInTheDocument()
    expect(screen.getByText(/Required for return\/callback URLs/i)).toBeInTheDocument()
    expect(screen.getByText('default: sandbox')).toBeInTheDocument()
    expect(screen.queryByText(/MYFATOORAH_API_KEY=/)).not.toBeInTheDocument()
    expect(screen.queryByText(/https:\/\//)).not.toBeInTheDocument()
  })

  it('says which environment of every connector is set up', async () => {
    stubFetch()

    render(<SettingsClient />)

    await waitFor(() => {
      expect(screen.getAllByText('Sandbox: Configured').length).toBeGreaterThan(0)
      expect(screen.getAllByText('Live: Missing').length).toBeGreaterThan(0)
    })
  })

  it('shows a switch for every connector and writes the change to the route', async () => {
    const written: Array<{ url: string; body: unknown }> = []

    stubFetch({
      connectors: {
        providers: [
          {
            provider: 'myfatoorah',
            visible: true,
            configured: true,
            mode: 'sandbox',
            modes: [
              { mode: 'sandbox', configured: true },
              { mode: 'live', configured: false },
            ],
            liveAllowed: false,
            connectedTenants: 0,
          },
          {
            provider: 'tap',
            visible: false,
            configured: true,
            mode: 'sandbox',
            modes: [
              { mode: 'sandbox', configured: true },
              { mode: 'live', configured: false },
            ],
            liveAllowed: false,
            connectedTenants: 0,
          },
        ],
        primary: 'myfatoorah',
      },
      onWrite: (url, body) => written.push({ url, body }),
    })

    render(<SettingsClient />)

    const myfatoorah = await screen.findByRole('switch', {
      name: 'Show MyFatoorah to customers',
    })
    const tap = await screen.findByRole('switch', { name: 'Show Tap to customers' })

    expect(myfatoorah).toHaveAttribute('aria-checked', 'true')
    expect(tap).toHaveAttribute('aria-checked', 'false')

    // The number of the companies that have a connector of their own is zero
    // until the companies pay with their own account.
    expect(screen.getAllByText(/Connected tenants: 0/i).length).toBeGreaterThan(0)

    await userEvent.click(tap)

    await waitFor(() => {
      expect(written).toEqual([
        { url: expect.stringContaining('/api/sys-control/payment-connectors'), body: { provider: 'tap', visible: true } },
      ])
    })

    await waitFor(() => {
      expect(screen.getByRole('switch', { name: 'Show Tap to customers' })).toHaveAttribute(
        'aria-checked',
        'true',
      )
    })
  })

  it('writes the environment of a connector to the mode route', async () => {
    const written: Array<{ url: string; body: unknown }> = []

    stubFetch({
      connectors: {
        providers: [
          {
            provider: 'myfatoorah',
            visible: true,
            configured: true,
            mode: 'sandbox',
            modes: [
              { mode: 'sandbox', configured: true },
              { mode: 'live', configured: true },
            ],
            liveAllowed: true,
            connectedTenants: 0,
          },
        ],
        primary: 'myfatoorah',
      },
      onWrite: (url, body) => written.push({ url, body }),
    })

    render(<SettingsClient />)

    const live = await screen.findByRole('switch', {
      name: 'Use the live environment of MyFatoorah',
    })
    expect(live).toHaveAttribute('aria-checked', 'false')

    await userEvent.click(live)

    await waitFor(() => {
      expect(written).toEqual([
        {
          url: expect.stringContaining('/api/sys-control/payment-connectors/mode'),
          body: { provider: 'myfatoorah', mode: 'live' },
        },
      ])
    })

    // The state of the connectors is read again: the readiness of a
    // connector depends on the environment it is in.
    await waitFor(() => {
      const asked = (global.fetch as jest.Mock).mock.calls.filter(
        (call) =>
          String(call[0]).includes('/api/sys-control/payment-connectors') &&
          (call[1]?.method ?? 'GET') === 'GET',
      )
      expect(asked.length).toBeGreaterThan(1)
    })
  })

  it('refuses to offer the live environment of a connector that is not set up for it', async () => {
    stubFetch()

    render(<SettingsClient />)

    const live = await screen.findByRole('switch', {
      name: 'Use the live environment of MyFatoorah',
    })

    expect(live).toBeDisabled()
  })

  it('writes the primary connector to the primary route', async () => {
    const written: Array<{ url: string; body: unknown }> = []

    stubFetch({
      connectors: {
        providers: [
          {
            provider: 'myfatoorah',
            visible: true,
            configured: true,
            mode: 'sandbox',
            modes: [
              { mode: 'sandbox', configured: true },
              { mode: 'live', configured: false },
            ],
            liveAllowed: false,
            connectedTenants: 0,
          },
          {
            provider: 'tap',
            visible: true,
            configured: true,
            mode: 'sandbox',
            modes: [
              { mode: 'sandbox', configured: true },
              { mode: 'live', configured: false },
            ],
            liveAllowed: false,
            connectedTenants: 0,
          },
        ],
        primary: 'myfatoorah',
      },
      onWrite: (url, body) => written.push({ url, body }),
    })

    render(<SettingsClient />)

    const tapRadio = await screen.findByRole('radio', {
      name: 'Use Tap for card payments',
    })

    await userEvent.click(tapRadio)

    await waitFor(() => {
      expect(written).toEqual([
        {
          url: expect.stringContaining('/api/sys-control/payment-connectors/primary'),
          body: { provider: 'tap' },
        },
      ])
    })
  })

  it('shows UPayments with its three controls', async () => {
    // UPayments is a connector of the platform like any other: the card shows
    // it, the admin may hide it, move it to the live environment and make it
    // the primary one.
    stubFetch({
      gateways: {
        providers: [
          {
            provider: 'upayments',
            configured: true,
            mode: 'sandbox',
            envVars: [
              { name: 'UPAYMENTS_SANDBOX_API_KEY', configured: true },
              { name: 'UPAYMENTS_SANDBOX_SECRET_KEY', configured: true },
              { name: 'UPAYMENTS_BASE_CURRENCY', configured: true, note: 'Must be KWD' },
            ],
          },
        ],
      },
      connectors: {
        providers: [
          {
            provider: 'upayments',
            visible: true,
            configured: true,
            mode: 'sandbox',
            modes: [
              { mode: 'sandbox', configured: true },
              { mode: 'live', configured: false },
            ],
            liveAllowed: false,
            connectedTenants: 0,
          },
        ],
        primary: 'upayments',
      },
    })

    render(<SettingsClient />)

    expect(
      await screen.findByRole('switch', { name: 'Show UPayments to customers' }),
    ).toBeInTheDocument()
    expect(
      await screen.findByRole('switch', { name: 'Use the live environment of UPayments' }),
    ).toBeInTheDocument()
    expect(
      await screen.findByRole('radio', { name: 'Use UPayments for card payments' }),
    ).toBeInTheDocument()
  })

  it('offers the connectors of the primary group in one group, and none of them', async () => {
    const written: Array<{ url: string; body: unknown }> = []

    stubFetch({
      connectors: {
        providers: [
          {
            provider: 'myfatoorah',
            visible: true,
            configured: true,
            mode: 'sandbox',
            modes: [
              { mode: 'sandbox', configured: true },
              { mode: 'live', configured: false },
            ],
            liveAllowed: false,
            connectedTenants: 0,
          },
        ],
        primary: 'myfatoorah',
      },
      onWrite: (url, body) => written.push({ url, body }),
    })

    render(<SettingsClient />)

    // The radios of every connector live in one group, and the group has
    // an option for no connector at all.
    const group = await screen.findByRole('radiogroup', { name: 'Primary connector' })
    expect(group).toBeInTheDocument()

    const none = await screen.findByRole('radio', {
      name: 'No connector (card payment is off)',
    })
    expect(none).not.toBeDisabled()

    await userEvent.click(none)

    await waitFor(() => {
      expect(written).toEqual([
        {
          url: expect.stringContaining('/api/sys-control/payment-connectors/primary'),
          body: { provider: null },
        },
      ])
    })
  })

  it('shows the translated reason for a refused live-mode change and rolls back', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {})
    stubFetch({
      connectors: {
        providers: [{
          provider: 'myfatoorah',
          visible: true,
          configured: true,
          mode: 'sandbox',
          modes: [{ mode: 'sandbox', configured: true }, { mode: 'live', configured: true }],
          liveAllowed: true,
          connectedTenants: 1250,
        }],
        primary: 'myfatoorah',
      },
      writeAnswer: {
        status: 409,
        body: { code: 'LIVE_NOT_CONFIGURED', error: 'Raw English refusal' },
      },
    })

    render(<SettingsClient />, { locale: 'ar' })
    const live = await screen.findByRole('switch', { name: 'استخدام البيئة الفعلية لبوابة ماي فاتورة' })
    expect(live).not.toHaveAttribute('aria-checked', 'true')
    await userEvent.click(live)
    expect(await screen.findByText('لم تُعدّ البيئة الفعلية لهذا المزوّد.')).toBeInTheDocument()
    expect(live).toHaveAttribute('aria-checked', 'false')
    expect(screen.queryByText('Raw English refusal')).not.toBeInTheDocument()
  })

  it('keeps the live switch usable when the connector is already in the live environment', async () => {
    // The live environment of a connector whose keys are gone may always be
    // left: the admin has to be able to move the connector back to the
    // sandbox.
    stubFetch({
      connectors: {
        providers: [
          {
            provider: 'myfatoorah',
            visible: true,
            configured: false,
            mode: 'live',
            modes: [
              { mode: 'sandbox', configured: true },
              { mode: 'live', configured: false },
            ],
            liveAllowed: false,
            connectedTenants: 0,
          },
        ],
        primary: 'myfatoorah',
      },
    })

    render(<SettingsClient />)

    const live = await screen.findByRole('switch', {
      name: 'Use the live environment of MyFatoorah',
    })

    expect(live).toHaveAttribute('aria-checked', 'true')
    expect(live).not.toBeDisabled()
  })

  it('warns that card payment is not available when the primary connector is hidden', async () => {
    stubFetch({
      connectors: {
        providers: [
          {
            provider: 'myfatoorah',
            visible: false,
            configured: true,
            mode: 'sandbox',
            modes: [
              { mode: 'sandbox', configured: true },
              { mode: 'live', configured: false },
            ],
            liveAllowed: false,
            connectedTenants: 0,
          },
        ],
        primary: 'myfatoorah',
      },
    })

    render(<SettingsClient />)

    await waitFor(() => {
      expect(screen.getByText(/hidden from the customers/i)).toBeInTheDocument()
    })
    expect(screen.getByText(/card payment is not available/i)).toBeInTheDocument()
  })

  describe('when the server and the page disagree', () => {
    const connectorsOf = (primary: string | null) => ({
      providers: [
        {
          provider: 'myfatoorah',
          visible: true,
          configured: true,
          mode: 'sandbox',
          modes: [
            { mode: 'sandbox', configured: true },
            { mode: 'live', configured: false },
          ],
          liveAllowed: false,
          connectedTenants: 0,
        },
        {
          provider: 'tap',
          visible: true,
          configured: true,
          mode: 'sandbox',
          modes: [
            { mode: 'sandbox', configured: true },
            { mode: 'live', configured: false },
          ],
          liveAllowed: false,
          connectedTenants: 0,
        },
      ],
      primary,
    })

    it('reads the primary connector again from the server after a refused save', async () => {
      jest.spyOn(console, 'error').mockImplementation(() => {})
      stubFetch({
        // The page holds no primary while the server holds MyFatoorah.
        connectorReads: [
          { status: 200, body: connectorsOf(null) },
          { status: 200, body: connectorsOf('myfatoorah') },
        ],
        writeAnswer: {
          status: 409,
          body: {
            error: 'NEXT_PUBLIC_APP_URL is not a usable return url for this environment',
            code: 'CONNECTOR_NOT_AVAILABLE',
            reason: 'app_url',
          },
        },
      })

      render(<SettingsClient />)

      await userEvent.click(
        await screen.findByRole('radio', { name: 'Use Tap for card payments' }),
      )

      await waitFor(() => {
        expect(
          screen.getByRole('radio', { name: 'Use MyFatoorah for card payments' }),
        ).toHaveAttribute('aria-checked', 'true')
      })
      expect(
        screen.getByRole('radio', { name: 'No connector (card payment is off)' }),
      ).toHaveAttribute('aria-checked', 'false')
      expect(
        await screen.findByText(
          'NEXT_PUBLIC_APP_URL is not a usable return url for this environment',
        ),
      ).toBeInTheDocument()
    })

    it('puts the previous primary back when the server cannot be read again either', async () => {
      jest.spyOn(console, 'error').mockImplementation(() => {})
      stubFetch({
        connectorReads: [
          { status: 200, body: connectorsOf('myfatoorah') },
          { status: 500, body: { error: 'boom' } },
        ],
        writeAnswer: {
          status: 409,
          body: { error: 'refused', code: 'CONNECTOR_NOT_AVAILABLE', reason: 'currency' },
        },
      })

      render(<SettingsClient />)

      const tap = await screen.findByRole('radio', { name: 'Use Tap for card payments' })
      await waitFor(() => {
        expect(
          screen.getByRole('radio', { name: 'Use MyFatoorah for card payments' }),
        ).toHaveAttribute('aria-checked', 'true')
      })
      await userEvent.click(tap)

      expect(
        await screen.findByText(/Could not load the state of the payment connectors/),
      ).toBeInTheDocument()
      await waitFor(() => {
        expect(
          screen.getByRole('radio', { name: 'Use MyFatoorah for card payments' }),
        ).toHaveAttribute('aria-checked', 'true')
      })
      expect(tap).toHaveAttribute('aria-checked', 'false')
    })

    it('says the state could not be loaded instead of calling the environments missing', async () => {
      jest.spyOn(console, 'error').mockImplementation(() => {})
      stubFetch({ connectorReads: [{ status: 500, body: { error: 'boom' } }] })

      render(<SettingsClient />)

      expect(
        await screen.findByText(/Could not load the state of the payment connectors/),
      ).toBeInTheDocument()
      expect(screen.getAllByText(/Sandbox: Status unavailable/).length).toBeGreaterThan(0)
      expect(screen.queryByText(/Sandbox: Missing/)).not.toBeInTheDocument()
      expect(screen.getAllByText(/Connected tenants:\s*unknown/).length).toBeGreaterThan(0)
      expect(screen.queryByText(/Connected tenants:\s*0/)).not.toBeInTheDocument()
    })

    it('puts the previous primary back when the network is down', async () => {
      jest.spyOn(console, 'error').mockImplementation(() => {})
      stubFetch({ connectors: connectorsOf('myfatoorah') })

      render(<SettingsClient />)

      const tap = await screen.findByRole('radio', { name: 'Use Tap for card payments' })
      await waitFor(() => {
        expect(
          screen.getByRole('radio', { name: 'Use MyFatoorah for card payments' }),
        ).toHaveAttribute('aria-checked', 'true')
      })
      global.fetch = jest.fn(async () => {
        throw new TypeError('Failed to fetch')
      }) as unknown as typeof fetch
      await userEvent.click(tap)

      expect(
        await screen.findByText(/Could not load the state of the payment connectors/),
      ).toBeInTheDocument()
      expect(
        screen.getByRole('radio', { name: 'Use MyFatoorah for card payments' }),
      ).toHaveAttribute('aria-checked', 'true')
      expect(tap).toHaveAttribute('aria-checked', 'false')
    })
  })
})
