/** @jest-environment node */
jest.mock('@/lib/db', () => ({ db: {} }))

jest.mock('../settings', () => ({
  readPrimaryConnector: jest.fn(),
  readConnectorMode: jest.fn(),
}))

jest.mock('../visibility', () => ({
  isConnectorVisible: jest.fn(),
}))

import {
  getGatewayStatus,
  isPlatformGatewayCheckoutReady,
  platformConnectorProblem,
  resolvePlatformGatewayWithDiagnostics,
} from '../config'
import { platformConnectionForMode } from '../connections'
import { readConnectorMode, readPrimaryConnector } from '../settings'
import { isConnectorVisible } from '../visibility'

const mockReadPrimaryConnector = readPrimaryConnector as jest.Mock
const mockReadConnectorMode = readConnectorMode as jest.Mock
const mockIsConnectorVisible = isConnectorVisible as jest.Mock

describe('the status of a payment gateway', () => {
  const envKeys = [
    'MYFATOORAH_SANDBOX_API_KEY',
    'MYFATOORAH_SANDBOX_WEBHOOK_SECRET',
    'MYFATOORAH_LIVE_API_KEY',
    'MYFATOORAH_LIVE_WEBHOOK_SECRET',
    'MYFATOORAH_API_KEY',
    'MYFATOORAH_WEBHOOK_SECRET',
    'MYFATOORAH_MODE',
    'MYFATOORAH_BASE_CURRENCY',
    'NEXT_PUBLIC_APP_URL',
  ] as const

  const savedEnv: Record<string, string | undefined> = {}

  beforeEach(() => {
    jest.clearAllMocks()
    for (const key of envKeys) {
      savedEnv[key] = process.env[key]
      delete process.env[key]
    }
    mockReadConnectorMode.mockResolvedValue('sandbox')
    mockReadPrimaryConnector.mockResolvedValue(null)
    mockIsConnectorVisible.mockResolvedValue(true)
  })

  afterEach(() => {
    for (const key of envKeys) {
      if (savedEnv[key] === undefined) delete process.env[key]
      else process.env[key] = savedEnv[key]
    }
  })

  it('reports the variables of every environment and never exposes their values', async () => {
    process.env.MYFATOORAH_SANDBOX_API_KEY = 'secret-api-key-value'
    process.env.MYFATOORAH_SANDBOX_WEBHOOK_SECRET = 'secret-webhook-value'
    process.env.MYFATOORAH_BASE_CURRENCY = 'KWD'
    process.env.NEXT_PUBLIC_APP_URL = 'https://pospay.example.com'

    const status = await getGatewayStatus('myfatoorah')
    expect(status.configured).toBe(true)
    expect(status.mode).toBe('sandbox')
    expect(status.envVars.map((entry) => entry.name)).toEqual([
      'MYFATOORAH_SANDBOX_API_KEY',
      'MYFATOORAH_SANDBOX_WEBHOOK_SECRET',
      'MYFATOORAH_LIVE_API_KEY',
      'MYFATOORAH_LIVE_WEBHOOK_SECRET',
      'MYFATOORAH_MODE',
      'MYFATOORAH_BASE_CURRENCY',
      'NEXT_PUBLIC_APP_URL',
    ])

    // The environment of the deployment is only the fallback of the setting.
    expect(status.envVars.find((entry) => entry.name === 'MYFATOORAH_MODE')).toEqual({
      name: 'MYFATOORAH_MODE',
      configured: false,
      statusLabel: 'default: sandbox',
    })

    // The state of every environment is said, so the card can show it.
    expect(status.modes).toEqual([
      { mode: 'sandbox', configured: true },
      { mode: 'live', configured: false },
    ])

    const serialized = JSON.stringify(status)
    expect(serialized).not.toContain('secret-api-key-value')
    expect(serialized).not.toContain('secret-webhook-value')
    expect(serialized).not.toContain('"KWD"')
    expect(serialized).not.toContain('https://pospay.example.com')
  })

  it('says that the legacy variables are the secrets of the environment they name', async () => {
    process.env.MYFATOORAH_API_KEY = 'legacy-api-key-value'
    process.env.MYFATOORAH_WEBHOOK_SECRET = 'legacy-webhook-value'

    const status = await getGatewayStatus('myfatoorah')
    expect(
      status.envVars.find((entry) => entry.name === 'MYFATOORAH_SANDBOX_API_KEY'),
    ).toEqual({
      name: 'MYFATOORAH_SANDBOX_API_KEY',
      configured: true,
      statusLabel: 'legacy: MYFATOORAH_API_KEY',
    })
    expect(status.modes[0]).toEqual({ mode: 'sandbox', configured: true })
    expect(status.modes[1]).toEqual({ mode: 'live', configured: false })
  })

  it('tells the environment the connector is in even when it is not ready', async () => {
    // The admin has to see which environment the platform is in, even when
    // the connector of that environment is not set up.
    mockReadConnectorMode.mockResolvedValue('live')

    const status = await getGatewayStatus('myfatoorah')
    expect(status.mode).toBe('live')
    expect(status.configured).toBe(false)
  })

  it('tells no environment when the settings cannot be read', async () => {
    mockReadConnectorMode.mockResolvedValue(null)

    const status = await getGatewayStatus('myfatoorah')
    expect(status.mode).toBeNull()
    expect(status.configured).toBe(false)
  })

  it('marks the base currency missing when it is absent or not KWD', async () => {
    process.env.MYFATOORAH_SANDBOX_API_KEY = 'secret-api-key-value'
    process.env.MYFATOORAH_SANDBOX_WEBHOOK_SECRET = 'secret-webhook-value'
    process.env.MYFATOORAH_BASE_CURRENCY = 'BHD'

    const status = await getGatewayStatus('myfatoorah')
    expect(status.configured).toBe(false)
    expect(status.envVars.find((entry) => entry.name === 'MYFATOORAH_BASE_CURRENCY')).toEqual({
      name: 'MYFATOORAH_BASE_CURRENCY',
      configured: false,
      note: 'Must be KWD',
    })
  })
})

describe('the gateway the checkout uses', () => {
  const envKeys = [
    'MYFATOORAH_SANDBOX_API_KEY',
    'MYFATOORAH_SANDBOX_WEBHOOK_SECRET',
    'MYFATOORAH_BASE_CURRENCY',
    'NEXT_PUBLIC_APP_URL',
    'TAP_SANDBOX_SECRET_KEY',
    'TAP_BASE_CURRENCY',
  ] as const

  const savedEnv: Record<string, string | undefined> = {}

  beforeEach(() => {
    jest.clearAllMocks()
    for (const key of envKeys) {
      savedEnv[key] = process.env[key]
      delete process.env[key]
    }
    process.env.MYFATOORAH_SANDBOX_API_KEY = 'sandbox_api'
    process.env.MYFATOORAH_SANDBOX_WEBHOOK_SECRET = 'sandbox_secret'
    process.env.MYFATOORAH_BASE_CURRENCY = 'KWD'
    process.env.NEXT_PUBLIC_APP_URL = 'https://pospay.example.com'
    mockReadConnectorMode.mockResolvedValue('sandbox')
    mockIsConnectorVisible.mockResolvedValue(true)
  })

  afterEach(() => {
    for (const key of envKeys) {
      if (savedEnv[key] === undefined) delete process.env[key]
      else process.env[key] = savedEnv[key]
    }
  })

  it('is the primary connector, and only that one', async () => {
    mockReadPrimaryConnector.mockResolvedValue('myfatoorah')

    const resolution = await resolvePlatformGatewayWithDiagnostics()
    expect(resolution.ready).toBe(true)
    if (!resolution.ready) throw new Error('the primary connector is not ready')
    expect(resolution.active.connection.id).toBe('platform:myfatoorah:sandbox')
    expect(resolution.active.connection.provider).toBe('myfatoorah')
  })

  it('is nothing when no primary connector was chosen', async () => {
    mockReadPrimaryConnector.mockResolvedValue(null)

    expect(await resolvePlatformGatewayWithDiagnostics()).toEqual({
      ready: false,
      reason: 'no_primary',
    })
  })

  it('is nothing when the primary connector is hidden from the customers', async () => {
    mockReadPrimaryConnector.mockResolvedValue('myfatoorah')
    mockIsConnectorVisible.mockResolvedValue(false)

    expect(await resolvePlatformGatewayWithDiagnostics()).toEqual({
      ready: false,
      reason: 'primary_hidden',
    })
  })

  it('is nothing when the primary connector is not configured for its environment', async () => {
    mockReadPrimaryConnector.mockResolvedValue('myfatoorah')
    delete process.env.MYFATOORAH_SANDBOX_API_KEY

    expect(await resolvePlatformGatewayWithDiagnostics()).toEqual({
      ready: false,
      reason: 'primary_not_configured',
    })
  })

  it('is nothing when the account of the primary connector is not in the currency of the plan', async () => {
    mockReadPrimaryConnector.mockResolvedValue('myfatoorah')
    process.env.MYFATOORAH_BASE_CURRENCY = 'BHD'

    expect(await resolvePlatformGatewayWithDiagnostics()).toEqual({
      ready: false,
      reason: 'primary_not_configured',
    })
  })

  it('is nothing when the return url of the primary connector is not valid', async () => {
    mockReadPrimaryConnector.mockResolvedValue('myfatoorah')
    process.env.NEXT_PUBLIC_APP_URL = 'pospay.example.com'

    expect(await resolvePlatformGatewayWithDiagnostics()).toEqual({
      ready: false,
      reason: 'invalid_app_url',
    })
    expect(
      isPlatformGatewayCheckoutReady(platformConnectionForMode('myfatoorah', 'sandbox')),
    ).toBe(false)
  })

  it('is nothing when the environment of the primary connector cannot be read', async () => {
    // The environment is the environment of the account that takes the
    // money. A settings table that cannot be read leaves it unknown, and an
    // unknown environment takes no money at all.
    mockReadPrimaryConnector.mockResolvedValue('myfatoorah')
    mockReadConnectorMode.mockResolvedValue(null)

    expect(await resolvePlatformGatewayWithDiagnostics()).toEqual({
      ready: false,
      reason: 'unavailable',
    })
  })

  it('never falls back to another connector, even one that is configured', async () => {
    // Tap is set up and visible, but it is not the primary connector.
    process.env.TAP_SANDBOX_SECRET_KEY = 'sk_test_fake_key_for_the_tests_only'
    process.env.TAP_BASE_CURRENCY = 'KWD'
    mockReadPrimaryConnector.mockResolvedValue('myfatoorah')
    delete process.env.MYFATOORAH_SANDBOX_API_KEY

    expect(await resolvePlatformGatewayWithDiagnostics()).toEqual({
      ready: false,
      reason: 'primary_not_configured',
    })
  })

  it('does not fall back when the primary connector is hidden, even another one is ready', async () => {
    process.env.TAP_SANDBOX_SECRET_KEY = 'sk_test_fake_key_for_the_tests_only'
    process.env.TAP_BASE_CURRENCY = 'KWD'
    mockReadPrimaryConnector.mockResolvedValue('myfatoorah')
    mockIsConnectorVisible.mockResolvedValue(false)

    expect(await resolvePlatformGatewayWithDiagnostics()).toEqual({
      ready: false,
      reason: 'primary_hidden',
    })
  })
})

describe('the check a platform connector fails', () => {
  const envKeys = [
    'MYFATOORAH_SANDBOX_API_KEY',
    'MYFATOORAH_SANDBOX_WEBHOOK_SECRET',
    'MYFATOORAH_API_KEY',
    'MYFATOORAH_WEBHOOK_SECRET',
    'MYFATOORAH_MODE',
    'MYFATOORAH_BASE_CURRENCY',
    'TAP_SANDBOX_SECRET_KEY',
    'TAP_LIVE_SECRET_KEY',
    'TAP_SECRET_KEY',
    'TAP_MODE',
    'TAP_BASE_CURRENCY',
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

  // The shape of the environment of production when Tap was refused.
  function productionTapShape() {
    process.env.TAP_SANDBOX_SECRET_KEY = 'sk_test_' + 'a'.repeat(24)
    process.env.TAP_BASE_CURRENCY = 'KWD'
    process.env.NEXT_PUBLIC_APP_URL = 'https://app.pospay.systems'
  }

  it('is none for the environment of production', () => {
    productionTapShape()
    expect(platformConnectorProblem('tap', 'sandbox')).toBeNull()
  })

  it.each([
    ['no_key', () => delete process.env.TAP_SANDBOX_SECRET_KEY],
    ['key_prefix', () => (process.env.TAP_SANDBOX_SECRET_KEY = 'sk_live_' + 'a'.repeat(24))],
    ['currency', () => (process.env.TAP_BASE_CURRENCY = 'USD')],
    ['app_url', () => (process.env.NEXT_PUBLIC_APP_URL = 'http://app.pospay.systems')],
  ])('names %s and agrees with the readiness check', (reason, breakIt) => {
    productionTapShape()
    breakIt()
    expect(platformConnectorProblem('tap', 'sandbox')).toBe(reason)
    expect(isPlatformGatewayCheckoutReady(platformConnectionForMode('tap', 'sandbox'))).toBe(false)
  })

  it('names a missing webhook secret of MyFatoorah as a missing key', () => {
    process.env.MYFATOORAH_SANDBOX_API_KEY = 'sandbox_api'
    process.env.MYFATOORAH_BASE_CURRENCY = 'KWD'
    expect(platformConnectorProblem('myfatoorah', 'sandbox')).toBe('no_key')
    process.env.MYFATOORAH_SANDBOX_WEBHOOK_SECRET = 'sandbox_secret'
    expect(platformConnectorProblem('myfatoorah', 'sandbox')).toBeNull()
    expect(isPlatformGatewayCheckoutReady(platformConnectionForMode('myfatoorah', 'sandbox'))).toBe(true)
  })
})
