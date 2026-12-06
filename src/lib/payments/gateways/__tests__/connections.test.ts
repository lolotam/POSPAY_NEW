/** @jest-environment node */
jest.mock('@/lib/db', () => ({ db: {} }))

import {
  connectionIdMode,
  isLiveAllowed,
  isModeConfigured,
  myfatoorahCredentialsForMode,
  normalizeGatewayMode,
  parsePlatformConnectionId,
  platformConnectionForMode,
  platformConnectionIds,
  platformConnectionIdsForMode,
  platformWebhookConfigured,
  platformWebhookConnectionForMode,
  readBaseCurrency,
  readGatewayMode,
  tapCredentialsForMode,
  tapKeyMatchesMode,
} from '../connections'

// The environment of a provider decides two things: which secrets the
// connector uses, and which id the rows of its payments carry. The mode of a
// connector is a decision of the platform (a setting), and the environment is
// only its fallback.

describe('the environment of a provider', () => {
  const envKeys = [
    'TAP_SECRET_KEY',
    'TAP_SANDBOX_SECRET_KEY',
    'TAP_LIVE_SECRET_KEY',
    'TAP_MODE',
    'TAP_BASE_CURRENCY',
    'MYFATOORAH_API_KEY',
    'MYFATOORAH_WEBHOOK_SECRET',
    'MYFATOORAH_SANDBOX_API_KEY',
    'MYFATOORAH_SANDBOX_WEBHOOK_SECRET',
    'MYFATOORAH_LIVE_API_KEY',
    'MYFATOORAH_LIVE_WEBHOOK_SECRET',
    'MYFATOORAH_MODE',
    'MYFATOORAH_BASE_CURRENCY',
    'UPAYMENTS_SANDBOX_API_KEY',
    'UPAYMENTS_SANDBOX_SECRET_KEY',
    'UPAYMENTS_LIVE_API_KEY',
    'UPAYMENTS_LIVE_SECRET_KEY',
    'UPAYMENTS_MODE',
    'UPAYMENTS_BASE_CURRENCY',
    'NEXT_PUBLIC_APP_URL',
  ] as const

  const savedEnv: Record<string, string | undefined> = {}

  beforeEach(() => {
    for (const key of envKeys) {
      savedEnv[key] = process.env[key]
      delete process.env[key]
    }
  })

  afterEach(() => {
    for (const key of envKeys) {
      if (savedEnv[key] === undefined) delete process.env[key]
      else process.env[key] = savedEnv[key]
    }
  })

  it('reads the base currency of every provider from its own variable', () => {
    process.env.TAP_BASE_CURRENCY = 'KWD'
    process.env.MYFATOORAH_BASE_CURRENCY = 'BHD'

    expect(readBaseCurrency('tap')).toBe('KWD')
    expect(readBaseCurrency('myfatoorah')).toBe('BHD')
    expect(readBaseCurrency('upayments')).toBeNull()
  })

  it('reads the environment of every provider from its own variable and defaults to the sandbox', () => {
    process.env.TAP_MODE = 'live'
    expect(readGatewayMode('tap')).toBe('live')

    process.env.TAP_MODE = 'sandbox'
    expect(readGatewayMode('tap')).toBe('sandbox')

    // The sandbox used to be called test: it is still read as the sandbox.
    process.env.TAP_MODE = 'test'
    expect(readGatewayMode('tap')).toBe('sandbox')

    delete process.env.TAP_MODE
    expect(readGatewayMode('tap')).toBe('sandbox')
  })

  it('reads the name of an environment, and refuses a name it does not know', () => {
    expect(normalizeGatewayMode('sandbox')).toBe('sandbox')
    expect(normalizeGatewayMode('TEST')).toBe('sandbox')
    expect(normalizeGatewayMode('live')).toBe('live')
    expect(normalizeGatewayMode('production')).toBeNull()
    expect(normalizeGatewayMode('')).toBeNull()
    expect(normalizeGatewayMode(undefined)).toBeNull()
  })

  describe('the id of a platform connection', () => {
    it('names the environment of the connection', () => {
      expect(parsePlatformConnectionId('platform:tap:sandbox')).toEqual({
        provider: 'tap',
        mode: 'sandbox',
      })
      expect(parsePlatformConnectionId('platform:tap:live')).toEqual({
        provider: 'tap',
        mode: 'live',
      })
    })

    it('still reads the old name of the sandbox, so the rows of PR #103 resolve', () => {
      expect(parsePlatformConnectionId('platform:myfatoorah:test')).toEqual({
        provider: 'myfatoorah',
        mode: 'sandbox',
      })
    })

    it('refuses the id of another owner and of another provider', () => {
      expect(parsePlatformConnectionId('tenant:acme:tap:sandbox')).toBeNull()
      expect(parsePlatformConnectionId('platform:stripe:sandbox')).toBeNull()
      expect(parsePlatformConnectionId('platform:tap:production')).toBeNull()
    })

    it('lists every connection of the platform, the old name of the sandbox included', () => {
      expect(platformConnectionIds('tap')).toEqual([
        'platform:tap:sandbox',
        'platform:tap:test',
        'platform:tap:live',
      ])
    })
  })

  describe('the secrets of MyFatoorah', () => {
    it('are read per environment', () => {
      process.env.MYFATOORAH_SANDBOX_API_KEY = 'sandbox_api'
      process.env.MYFATOORAH_SANDBOX_WEBHOOK_SECRET = 'sandbox_secret'
      process.env.MYFATOORAH_LIVE_API_KEY = 'live_api'
      process.env.MYFATOORAH_LIVE_WEBHOOK_SECRET = 'live_secret'

      expect(myfatoorahCredentialsForMode('sandbox')).toEqual({
        apiKey: 'sandbox_api',
        webhookSecret: 'sandbox_secret',
      })
      expect(myfatoorahCredentialsForMode('live')).toEqual({
        apiKey: 'live_api',
        webhookSecret: 'live_secret',
      })
    })

    it('still read the legacy variables as the secrets of the environment they name', () => {
      process.env.MYFATOORAH_API_KEY = 'legacy_api'
      process.env.MYFATOORAH_WEBHOOK_SECRET = 'legacy_secret'

      // No environment named: the legacy variables are the secrets of the
      // sandbox.
      expect(myfatoorahCredentialsForMode('sandbox')).toEqual({
        apiKey: 'legacy_api',
        webhookSecret: 'legacy_secret',
      })
      expect(myfatoorahCredentialsForMode('live')).toEqual({
        apiKey: '',
        webhookSecret: '',
      })

      process.env.MYFATOORAH_MODE = 'live'
      expect(myfatoorahCredentialsForMode('live')).toEqual({
        apiKey: 'legacy_api',
        webhookSecret: 'legacy_secret',
      })
      expect(myfatoorahCredentialsForMode('sandbox')).toEqual({
        apiKey: '',
        webhookSecret: '',
      })

      // The old name of the sandbox is the sandbox.
      process.env.MYFATOORAH_MODE = 'test'
      expect(myfatoorahCredentialsForMode('sandbox').apiKey).toBe('legacy_api')
    })

    it('prefer the explicit variables of an environment over the legacy ones', () => {
      process.env.MYFATOORAH_API_KEY = 'legacy_api'
      process.env.MYFATOORAH_WEBHOOK_SECRET = 'legacy_secret'
      process.env.MYFATOORAH_SANDBOX_API_KEY = 'sandbox_api'

      expect(myfatoorahCredentialsForMode('sandbox').apiKey).toBe('sandbox_api')
    })

    it('build a connection of the environment they belong to', () => {
      process.env.MYFATOORAH_SANDBOX_API_KEY = 'sandbox_api'
      process.env.MYFATOORAH_SANDBOX_WEBHOOK_SECRET = 'sandbox_secret'
      process.env.MYFATOORAH_LIVE_API_KEY = 'live_api'
      process.env.MYFATOORAH_LIVE_WEBHOOK_SECRET = 'live_secret'
      process.env.MYFATOORAH_BASE_CURRENCY = 'KWD'

      const sandbox = platformConnectionForMode('myfatoorah', 'sandbox')
      expect(sandbox?.id).toBe('platform:myfatoorah:sandbox')
      expect(sandbox?.mode).toBe('sandbox')
      expect(sandbox?.credentials.apiKey).toBe('sandbox_api')

      const live = platformConnectionForMode('myfatoorah', 'live')
      expect(live?.id).toBe('platform:myfatoorah:live')
      expect(live?.credentials.apiKey).toBe('live_api')
    })

    it('do not exist without a secret of the environment', () => {
      process.env.MYFATOORAH_SANDBOX_API_KEY = 'sandbox_api'
      expect(platformConnectionForMode('myfatoorah', 'sandbox')).toBeNull()
    })
  })

  describe('the secret key of Tap', () => {
    it('is read per environment', () => {
      process.env.TAP_SANDBOX_SECRET_KEY = 'sk_test_sandbox'
      process.env.TAP_LIVE_SECRET_KEY = 'sk_live_live'

      expect(tapCredentialsForMode('sandbox')).toEqual({
        apiKey: 'sk_test_sandbox',
        webhookSecret: 'sk_test_sandbox',
      })
      expect(tapCredentialsForMode('live')).toEqual({
        apiKey: 'sk_live_live',
        webhookSecret: 'sk_live_live',
      })
    })

    it('still reads the legacy key as the key of the environment it names', () => {
      process.env.TAP_SECRET_KEY = 'sk_test_legacy'

      expect(tapCredentialsForMode('sandbox').apiKey).toBe('sk_test_legacy')
      expect(tapCredentialsForMode('live').apiKey).toBe('')

      process.env.TAP_MODE = 'live'
      expect(tapCredentialsForMode('live').apiKey).toBe('sk_test_legacy')
    })

    it('refuses a key of another environment', () => {
      expect(tapKeyMatchesMode('sk_test_x', 'sandbox')).toBe(true)
      expect(tapKeyMatchesMode('sk_live_x', 'sandbox')).toBe(false)
      expect(tapKeyMatchesMode('sk_live_x', 'live')).toBe(true)

      process.env.TAP_SANDBOX_SECRET_KEY = 'sk_live_wrong'
      expect(platformConnectionForMode('tap', 'sandbox')).toBeNull()
    })

    it('builds a connection of the environment it belongs to', () => {
      process.env.TAP_SANDBOX_SECRET_KEY = 'sk_test_sandbox'
      process.env.TAP_LIVE_SECRET_KEY = 'sk_live_live'
      process.env.TAP_BASE_CURRENCY = 'KWD'

      const sandbox = platformConnectionForMode('tap', 'sandbox')
      expect(sandbox?.id).toBe('platform:tap:sandbox')
      expect(sandbox?.mode).toBe('sandbox')
      expect(sandbox?.credentials.webhookSecret).toBe('sk_test_sandbox')

      // The live environment of Tap is not refused any more: the gate is the
      // live key itself.
      const live = platformConnectionForMode('tap', 'live')
      expect(live?.id).toBe('platform:tap:live')
      expect(live?.mode).toBe('live')
    })

    it('has no connection for UPayments without the keys of its environment', () => {
      expect(platformConnectionForMode('upayments', 'sandbox')).toBeNull()
      expect(platformConnectionForMode('upayments', 'live')).toBeNull()

      // The API key alone is not enough: the secret key signs the outgoing
      // calls and the notifications of the provider.
      process.env.UPAYMENTS_SANDBOX_API_KEY = 'upayments_api_key'
      expect(platformConnectionForMode('upayments', 'sandbox')).toBeNull()

      process.env.UPAYMENTS_SANDBOX_SECRET_KEY = 'upayments_secret_key'
      process.env.UPAYMENTS_BASE_CURRENCY = 'KWD'

      const sandbox = platformConnectionForMode('upayments', 'sandbox')
      expect(sandbox?.id).toBe('platform:upayments:sandbox')
      expect(sandbox?.mode).toBe('sandbox')
      expect(sandbox?.baseCurrency).toBe('KWD')
      expect(sandbox?.credentials.apiKey).toBe('upayments_api_key')
      expect(sandbox?.credentials.webhookSecret).toBe('upayments_secret_key')
      // The url of the webhook is built once, from the address of the
      // application: the signature of a notification covers it.
      expect(sandbox?.webhookUrl).toBe('http://localhost:3000/api/billing/webhook/upayments')
    })

    it('has no webhook connection of UPayments when the url of the webhook cannot be built', () => {
      process.env.UPAYMENTS_SANDBOX_SECRET_KEY = 'upayments_secret_key'

      // The signature of a notification of UPayments covers the url of the
      // webhook: a url that cannot be built is a connection that can never
      // verify anything.
      process.env.NEXT_PUBLIC_APP_URL = 'not a url'
      expect(platformWebhookConnectionForMode('upayments', 'sandbox')).toBeNull()
      expect(platformWebhookConfigured('upayments')).toBe(false)

      process.env.NEXT_PUBLIC_APP_URL = 'https://app.example'
      expect(platformWebhookConnectionForMode('upayments', 'sandbox')?.webhookUrl).toBe(
        'https://app.example/api/billing/webhook/upayments',
      )
    })

    it('never takes the secret key of UPayments from its API key', () => {
      process.env.UPAYMENTS_SANDBOX_API_KEY = 'upayments_api_key'
      expect(isModeConfigured('upayments', 'sandbox')).toBe(false)
      expect(platformWebhookConfigured('upayments')).toBe(false)

      process.env.UPAYMENTS_SANDBOX_SECRET_KEY = 'upayments_secret_key'
      expect(isModeConfigured('upayments', 'sandbox')).toBe(true)
      expect(isModeConfigured('upayments', 'live')).toBe(false)
      expect(platformWebhookConfigured('upayments')).toBe(true)
    })
  })

  describe('the live environment', () => {
    it('is allowed when the provider is set up for it, and for no other reason', () => {
      expect(isLiveAllowed('myfatoorah')).toBe(false)
      expect(isLiveAllowed('tap')).toBe(false)

      process.env.MYFATOORAH_LIVE_API_KEY = 'live_api'
      expect(isLiveAllowed('myfatoorah')).toBe(false)

      process.env.MYFATOORAH_LIVE_WEBHOOK_SECRET = 'live_secret'
      expect(isLiveAllowed('myfatoorah')).toBe(true)

      process.env.TAP_LIVE_SECRET_KEY = 'sk_live_live'
      expect(isLiveAllowed('tap')).toBe(true)

      // A key of another environment is not a live key.
      process.env.TAP_LIVE_SECRET_KEY = 'sk_test_sandbox'
      expect(isLiveAllowed('tap')).toBe(false)
    })

    it('says which environment of a provider is set up', () => {
      expect(isModeConfigured('tap', 'sandbox')).toBe(false)
      process.env.TAP_SANDBOX_SECRET_KEY = 'sk_test_sandbox'
      expect(isModeConfigured('tap', 'sandbox')).toBe(true)
      expect(isModeConfigured('tap', 'live')).toBe(false)
    })
  })

  it('cannot verify a webhook of a key that belongs to another environment', () => {
    // A key of the live environment in the variable of the sandbox is a key
    // of another merchant: no webhook of Tap can be verified with it, so
    // the provider is not configured for webhooks.
    process.env.TAP_SANDBOX_SECRET_KEY = 'sk_live_wrong_environment'
    expect(platformWebhookConfigured('tap')).toBe(false)

    process.env.TAP_LIVE_SECRET_KEY = 'sk_live_live'
    expect(platformWebhookConfigured('tap')).toBe(true)
  })

  it('lists the connections of one environment, of every provider', () => {
    // The comparison of two payments of the same plan crosses the
    // connectors of one environment and never crosses the environments.
    expect(platformConnectionIdsForMode('live')).toEqual([
      'platform:myfatoorah:live',
      'platform:tap:live',
      'platform:upayments:live',
    ])
    expect(platformConnectionIdsForMode('sandbox')).toContain('platform:tap:sandbox')
    expect(platformConnectionIdsForMode('sandbox')).toContain('platform:tap:test')
    expect(platformConnectionIdsForMode('sandbox')).not.toContain('platform:tap:live')
  })

  it('reads the environment a connection id names', () => {
    expect(connectionIdMode('platform:tap:sandbox')).toBe('sandbox')
    expect(connectionIdMode('platform:tap:test')).toBe('sandbox')
    expect(connectionIdMode('platform:tap:live')).toBe('live')
    expect(connectionIdMode('tenant:acme:tap:sandbox')).toBe('sandbox')
    expect(connectionIdMode('acme')).toBeNull()
  })

  it('can verify a webhook of any environment that has a secret', () => {
    expect(platformWebhookConfigured('tap')).toBe(false)

    process.env.TAP_SANDBOX_SECRET_KEY = 'sk_test_sandbox'
    expect(platformWebhookConfigured('tap')).toBe(true)

    delete process.env.TAP_SANDBOX_SECRET_KEY
    process.env.TAP_LIVE_SECRET_KEY = 'sk_live_live'
    expect(platformWebhookConfigured('tap')).toBe(true)

    expect(platformWebhookConfigured('upayments')).toBe(false)

    process.env.UPAYMENTS_SANDBOX_SECRET_KEY = 'upayments_secret_key'
    expect(platformWebhookConfigured('upayments')).toBe(true)
  })
})
