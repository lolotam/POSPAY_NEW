import { render, screen, waitFor } from '@testing-library/react'
import SettingsClient from '../SettingsClient'

describe('sys-control Payment Gateways card', () => {
  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
    jest.restoreAllMocks()
  })

  it('lists the env vars including MYFATOORAH_BASE_CURRENCY (must be KWD) and NEXT_PUBLIC_APP_URL and never shows values', async () => {
    const gatewayPayload = {
      providers: [
        {
          provider: 'myfatoorah',
          configured: false,
          mode: null,
          envVars: [
            { name: 'MYFATOORAH_API_KEY', configured: true },
            { name: 'MYFATOORAH_WEBHOOK_SECRET', configured: false },
            { name: 'MYFATOORAH_MODE', configured: true },
            { name: 'MYFATOORAH_BASE_CURRENCY', configured: false, note: 'Must be KWD' },
            {
              name: 'NEXT_PUBLIC_APP_URL',
              configured: true,
              note: 'Required for return/callback URLs',
            },
          ],
        },
      ],
    }

    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('payment_gateways_status')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ key: 'payment_gateways_status', value: gatewayPayload }),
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

    render(<SettingsClient />)

    await waitFor(() => {
      expect(screen.getByText('MYFATOORAH_API_KEY')).toBeInTheDocument()
      expect(screen.getByText('MYFATOORAH_WEBHOOK_SECRET')).toBeInTheDocument()
      expect(screen.getByText('MYFATOORAH_MODE')).toBeInTheDocument()
      expect(screen.getByText('MYFATOORAH_BASE_CURRENCY')).toBeInTheDocument()
      expect(screen.getByText('NEXT_PUBLIC_APP_URL')).toBeInTheDocument()
    })

    expect(screen.getByText(/Must be KWD/i)).toBeInTheDocument()
    expect(screen.getByText(/Required for return\/callback URLs/i)).toBeInTheDocument()
    expect(screen.getAllByText(/^Configured$/i)).toHaveLength(3)
    expect(screen.getAllByText(/^Missing$/i)).toHaveLength(2)
    expect(screen.queryByText(/MYFATOORAH_API_KEY=/)).not.toBeInTheDocument()
    expect(screen.queryByText(/https:\/\//)).not.toBeInTheDocument()
  })

  it('shows MYFATOORAH_MODE as default: test (not Missing) when unset and NEXT_PUBLIC_APP_URL as Missing when unset', async () => {
    const gatewayPayload = {
      providers: [
        {
          provider: 'myfatoorah',
          configured: true,
          mode: 'test',
          envVars: [
            { name: 'MYFATOORAH_API_KEY', configured: true },
            { name: 'MYFATOORAH_WEBHOOK_SECRET', configured: true },
            { name: 'MYFATOORAH_MODE', configured: false, statusLabel: 'default: test' },
            { name: 'MYFATOORAH_BASE_CURRENCY', configured: true, note: 'Must be KWD' },
            {
              name: 'NEXT_PUBLIC_APP_URL',
              configured: false,
              note: 'Required for return/callback URLs',
            },
          ],
        },
      ],
    }

    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('payment_gateways_status')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ key: 'payment_gateways_status', value: gatewayPayload }),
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

    render(<SettingsClient />)

    await waitFor(() => {
      expect(screen.getByText('MYFATOORAH_MODE')).toBeInTheDocument()
      expect(screen.getByText('NEXT_PUBLIC_APP_URL')).toBeInTheDocument()
    })

    expect(screen.getByText('default: test')).toBeInTheDocument()
    // Only NEXT_PUBLIC_APP_URL is Missing, not MYFATOORAH_MODE.
    expect(screen.getAllByText(/^Missing$/i)).toHaveLength(1)
  })

  it('shows "MyFatoorah is not configured" when configured is false even if keys and KWD are configured but NEXT_PUBLIC_APP_URL is invalid', async () => {
    const gatewayPayload = {
      providers: [
        {
          provider: 'myfatoorah',
          configured: false,
          mode: null,
          envVars: [
            { name: 'MYFATOORAH_API_KEY', configured: true },
            { name: 'MYFATOORAH_WEBHOOK_SECRET', configured: true },
            { name: 'MYFATOORAH_MODE', configured: true },
            { name: 'MYFATOORAH_BASE_CURRENCY', configured: true, note: 'Must be KWD' },
            {
              name: 'NEXT_PUBLIC_APP_URL',
              configured: false,
              note: 'Required for return/callback URLs',
            },
          ],
        },
      ],
    }

    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('payment_gateways_status')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ key: 'payment_gateways_status', value: gatewayPayload }),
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

    render(<SettingsClient />)

    await waitFor(() => {
      expect(screen.getByText(/MyFatoorah is not configured/i)).toBeInTheDocument()
    })
    expect(screen.queryByText(/is configured and active/i)).not.toBeInTheDocument()
  })
})
