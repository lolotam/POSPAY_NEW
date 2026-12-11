import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { __resetMyScopeCacheForTests } from '@/hooks/useMyScope'
import PaymentConnectorsClient from '../PaymentConnectorsClient'
import PaymentConnectorsSettingsPage from '../page'

/**
 * The page of the payment connectors of a company.
 *
 * The page shows what the company may know about its connections and nothing
 * else: a mode says "set" and the last four characters of its key, and the
 * key itself is never on the screen.
 */

jest.mock('next-intl', () => {
  const path = jest.requireActual<typeof import('node:path')>('node:path')
  const messages = jest.requireActual(
    path.join(process.cwd(), 'messages', 'en', 'settings.json'),
  )

  // The file of the messages of the namespace "settings" is the namespace
  // itself: the key of a message is the path inside it.
  const translate = (_namespace: string) => (key: string) => {
    const parts = key.split('.')
    let value: unknown = messages
    for (const part of parts) {
      value = (value as Record<string, unknown> | undefined)?.[part]
    }
    if (typeof value !== 'string') {
      throw new Error('The message settings.' + key + ' is missing')
    }
    return value
  }

  return {
    useTranslations: translate,
    useLocale: () => 'en',
  }
})

jest.mock('@/components/ui/toast', () => ({
  toast: { success: jest.fn(), error: jest.fn() },
}))

// The module of the session and the module of the permissions bring the
// server of Next with it, and the server of Next asks for the Request of the
// network, which jsdom does not know.
jest.mock('next/navigation', () => ({
  usePathname: () => '/c/acme/settings/payment-connectors',
}))

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
}))

jest.mock('@/lib/auth/roles', () => ({
  hasPermission: jest.fn(() => true),
}))

import { toast } from '@/components/ui/toast'
import { authWithCompany } from '@/lib/auth'
import { hasPermission } from '@/lib/auth/roles'

const API_KEY = 'sk_test_fake_key_1234567890'

interface ProviderEntry {
  provider: string
  visible: boolean
  visibilityUnknown: boolean
  connection: {
    id: string
    provider: string
    mode: 'sandbox' | 'live'
    label: string | null
    baseCurrency: string
    createdAt: string
    sandbox: { configured: boolean; last4: string | null }
    live: { configured: boolean; last4: string | null }
    lastTestedAt: string | null
    lastTestOk: boolean | null
    lastTestMode: 'sandbox' | 'live' | null
  } | null
}

function connectionOf(overrides?: Partial<ProviderEntry['connection']>): NonNullable<
  ProviderEntry['connection']
> {
  return {
    id: '33333333-3333-4333-8333-333333333333',
    provider: 'myfatoorah',
    mode: 'sandbox',
    label: 'Our account',
    baseCurrency: 'KWD',
    createdAt: '2026-01-01T00:00:00.000Z',
    sandbox: { configured: true, last4: '7890' },
    live: { configured: false, last4: null },
    lastTestedAt: null,
    lastTestOk: null,
    lastTestMode: null,
    ...overrides,
  }
}

function stubFetch(providers: ProviderEntry[]) {
  global.fetch = jest.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString()
    if (url.startsWith('/api/my/scope')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ mode: 'company' }),
      }
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({ providers, visibilityUnknown: false }),
    }
  }) as unknown as typeof fetch
}

describe('the page of the payment connectors of a company', () => {
  const originalFetch = global.fetch

  beforeAll(() => {
    if (!Element.prototype.getAnimations) {
      Element.prototype.getAnimations = () => []
    }
  })

  beforeEach(() => {
    __resetMyScopeCacheForTests()
    ;(authWithCompany as jest.Mock).mockResolvedValue({
      user: {
        id: '11111111-1111-4111-8111-111111111111',
        role: 'owner',
        customRoleId: null,
        tenantId: '22222222-2222-4222-8222-222222222222',
      },
    })
    ;(hasPermission as jest.Mock).mockReturnValue(true)
  })

  afterEach(() => {
    global.fetch = originalFetch
    jest.restoreAllMocks()
  })

  it('shows that the credentials are set, and never the credentials', async () => {
    stubFetch([
      {
        provider: 'myfatoorah',
        visible: true,
        visibilityUnknown: false,
        connection: connectionOf(),
      },
    ])

    render(<PaymentConnectorsClient allowed />)

    await waitFor(() => {
      expect(screen.getByText('MyFatoorah')).toBeInTheDocument()
    })

    expect(screen.getByText('••••7890')).toBeInTheDocument()
    expect(screen.getByText('Connected')).toBeInTheDocument()
    expect(screen.queryByText(API_KEY)).toBeNull()
    expect(document.body.textContent).not.toContain(API_KEY)

    // The field of the key starts empty: a key that is on the screen is a key
    // that is in a screenshot.
    // One field per mode: the sandbox and the live environment.
    const keyFields = screen.getAllByLabelText('API key') as HTMLInputElement[]
    expect(keyFields.length).toBe(2)
    for (const keyField of keyFields) {
      expect(keyField.value).toBe('')
      expect(keyField.type).toBe('password')
    }
  })

  it('says that a hidden provider cannot be connected', async () => {
    stubFetch([
      {
        provider: 'tap',
        visible: false,
        visibilityUnknown: false,
        connection: null,
      },
    ])

    render(<PaymentConnectorsClient allowed />)

    await waitFor(() => {
      expect(screen.getByText('Tap')).toBeInTheDocument()
    })

    expect(screen.getByText('Not offered')).toBeInTheDocument()
    const connect = screen.getByRole('button', { name: /Connect/i }) as HTMLButtonElement
    expect(connect.disabled).toBe(true)
  })

  it('says that the availability cannot be verified', async () => {
    stubFetch([
      {
        provider: 'upayments',
        visible: false,
        visibilityUnknown: true,
        connection: null,
      },
    ])

    render(<PaymentConnectorsClient allowed />)

    await waitFor(() => {
      expect(screen.getByText('Cannot verify')).toBeInTheDocument()
    })

    expect(
      screen.getByText(
        'The availability of this provider cannot be verified right now. Please try again later.',
      ),
    ).toBeInTheDocument()
    const connect = screen.getByRole('button', { name: /Connect/i }) as HTMLButtonElement
    expect(connect.disabled).toBe(true)
  })

  it('shows the result of the last test and the mode it was made in', async () => {
    stubFetch([
      {
        provider: 'myfatoorah',
        visible: true,
        visibilityUnknown: false,
        connection: connectionOf({
          lastTestedAt: '2026-01-01T00:00:00.000Z',
          lastTestOk: true,
          lastTestMode: 'live',
        }),
      },
    ])

    render(<PaymentConnectorsClient allowed />)

    await waitFor(() => {
      expect(screen.getByText('MyFatoorah')).toBeInTheDocument()
    })

    expect(document.body.textContent).toContain('Accepted')
    expect(document.body.textContent).toContain('Accepted · Live')
  })

  it('says that the result of the last test was not verified', async () => {
    stubFetch([
      {
        provider: 'myfatoorah',
        visible: true,
        visibilityUnknown: false,
        connection: connectionOf({
          lastTestedAt: '2026-01-01T00:00:00.000Z',
          lastTestOk: null,
          lastTestMode: 'sandbox',
        }),
      },
    ])

    render(<PaymentConnectorsClient allowed />)

    await waitFor(() => {
      expect(screen.getByText('MyFatoorah')).toBeInTheDocument()
    })

    expect(document.body.textContent).toContain('Not verified')
    expect(document.body.textContent).toContain('Not verified · Sandbox')
  })

  it('shows the failure of the server in the words of the screen', async () => {
    global.fetch = jest.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        return {
          ok: false,
          status: 409,
          json: async () => ({ error: 'the raw message of the server', code: 'CONNECTION_EXISTS' }),
        }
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
              connection: connectionOf(),
            },
          ],
          visibilityUnknown: false,
        }),
      }
    }) as unknown as typeof fetch

    render(<PaymentConnectorsClient allowed />)

    await waitFor(() => {
      expect(screen.getByText('MyFatoorah')).toBeInTheDocument()
    })

    const save = screen.getAllByRole('button', { name: 'Save the credentials' })[0]
    fireEvent.click(save)

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('This provider is already connected.')
    })
  })
})

describe('the page of the payment connectors, and who may see it', () => {
  const originalFetch = global.fetch

  beforeAll(() => {
    if (!Element.prototype.getAnimations) {
      Element.prototype.getAnimations = () => []
    }
  })

  afterEach(() => {
    global.fetch = originalFetch
    jest.restoreAllMocks()
  })

  it('shows the screen to the owner of the company', async () => {
    stubFetch([])
    ;(authWithCompany as jest.Mock).mockResolvedValue({
      user: {
        id: '11111111-1111-4111-8111-111111111111',
        role: 'owner',
        customRoleId: null,
        tenantId: '22222222-2222-4222-8222-222222222222',
      },
    })
    ;(hasPermission as jest.Mock).mockReturnValue(true)

    const element = await PaymentConnectorsSettingsPage()
    render(element)

    await waitFor(() => {
      expect(screen.getByText('Payment Connectors')).toBeInTheDocument()
    })
    expect(screen.queryByText('Access Denied')).toBeNull()
  })

  it('does not show the screen to a person who is not the owner', async () => {
    stubFetch([])
    ;(authWithCompany as jest.Mock).mockResolvedValue({
      user: {
        id: '11111111-1111-4111-8111-111111111111',
        role: 'manager',
        customRoleId: null,
        tenantId: '22222222-2222-4222-8222-222222222222',
      },
    })
    ;(hasPermission as jest.Mock).mockReturnValue(true)

    const element = await PaymentConnectorsSettingsPage()
    render(element)

    await waitFor(() => {
      expect(screen.getByText('Access Denied')).toBeInTheDocument()
    })
    expect(
      screen.getByText('Only the owner of the company can manage the payment connectors.'),
    ).toBeInTheDocument()
  })

  it('does not show the screen to a custom role that carries the permission', async () => {
    stubFetch([])
    ;(authWithCompany as jest.Mock).mockResolvedValue({
      user: {
        id: '11111111-1111-4111-8111-111111111111',
        role: 'manager',
        customRoleId: '33333333-3333-4333-8333-333333333333',
        tenantId: '22222222-2222-4222-8222-222222222222',
      },
    })
    ;(hasPermission as jest.Mock).mockReturnValue(true)

    const element = await PaymentConnectorsSettingsPage()
    render(element)

    await waitFor(() => {
      expect(screen.getByText('Access Denied')).toBeInTheDocument()
    })
  })
})
