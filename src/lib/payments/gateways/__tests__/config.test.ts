/** @jest-environment node */
jest.mock('@/lib/db', () => ({ db: {} }))

import { getGatewayStatus } from '../config'

describe('getGatewayStatus', () => {
  const envKeys = [
    'MYFATOORAH_API_KEY',
    'MYFATOORAH_WEBHOOK_SECRET',
    'MYFATOORAH_MODE',
    'MYFATOORAH_BASE_CURRENCY',
    'NEXT_PUBLIC_APP_URL',
  ] as const

  const savedEnv: Record<string, string | undefined> = {}

  beforeEach(() => {
    for (const key of envKeys) {
      savedEnv[key] = process.env[key]
    }
  })

  afterEach(() => {
    for (const key of envKeys) {
      if (savedEnv[key] === undefined) delete process.env[key]
      else process.env[key] = savedEnv[key]
    }
  })

  it('reports the five env vars with configured/missing status and never exposes their values', () => {
    process.env.MYFATOORAH_API_KEY = 'secret-api-key-value'
    process.env.MYFATOORAH_WEBHOOK_SECRET = 'secret-webhook-value'
    process.env.MYFATOORAH_MODE = 'test'
    process.env.MYFATOORAH_BASE_CURRENCY = 'KWD'
    process.env.NEXT_PUBLIC_APP_URL = 'https://pospay.example.com'

    const status = getGatewayStatus('myfatoorah')
    expect(status.configured).toBe(true)
    expect(status.envVars).toEqual([
      { name: 'MYFATOORAH_API_KEY', configured: true },
      { name: 'MYFATOORAH_WEBHOOK_SECRET', configured: true },
      { name: 'MYFATOORAH_MODE', configured: true },
      { name: 'MYFATOORAH_BASE_CURRENCY', configured: true, note: 'Must be KWD' },
      {
        name: 'NEXT_PUBLIC_APP_URL',
        configured: true,
        note: 'Required for return/callback URLs',
      },
    ])

    const serialized = JSON.stringify(status)
    expect(serialized).not.toContain('secret-api-key-value')
    expect(serialized).not.toContain('secret-webhook-value')
    expect(serialized).not.toContain('"KWD"')
    expect(serialized).not.toContain('https://pospay.example.com')
  })

  it('shows MYFATOORAH_MODE as default: test when unset and marks NEXT_PUBLIC_APP_URL missing when unset', () => {
    process.env.MYFATOORAH_API_KEY = 'secret-api-key-value'
    process.env.MYFATOORAH_WEBHOOK_SECRET = 'secret-webhook-value'
    delete process.env.MYFATOORAH_MODE
    process.env.MYFATOORAH_BASE_CURRENCY = 'KWD'
    delete process.env.NEXT_PUBLIC_APP_URL

    const status = getGatewayStatus('myfatoorah')
    expect(status.configured).toBe(true)
    expect(status.mode).toBe('test')
    expect(status.envVars.find((v) => v.name === 'MYFATOORAH_MODE')).toEqual({
      name: 'MYFATOORAH_MODE',
      configured: false,
      statusLabel: 'default: test',
    })
    expect(status.envVars.find((v) => v.name === 'NEXT_PUBLIC_APP_URL')).toEqual({
      name: 'NEXT_PUBLIC_APP_URL',
      configured: false,
      note: 'Required for return/callback URLs',
    })
  })

  it('marks MYFATOORAH_BASE_CURRENCY missing when absent or not KWD', () => {
    process.env.MYFATOORAH_API_KEY = 'secret-api-key-value'
    process.env.MYFATOORAH_WEBHOOK_SECRET = 'secret-webhook-value'
    process.env.MYFATOORAH_MODE = 'live'
    process.env.MYFATOORAH_BASE_CURRENCY = 'BHD'

    const nonKwd = getGatewayStatus('myfatoorah')
    expect(nonKwd.configured).toBe(false)
    expect(nonKwd.envVars?.find((v) => v.name === 'MYFATOORAH_BASE_CURRENCY')).toEqual({
      name: 'MYFATOORAH_BASE_CURRENCY',
      configured: false,
      note: 'Must be KWD',
    })
    expect(JSON.stringify(nonKwd)).not.toContain('BHD')

    delete process.env.MYFATOORAH_BASE_CURRENCY
    const missing = getGatewayStatus('myfatoorah')
    expect(missing.configured).toBe(false)
    expect(missing.envVars?.find((v) => v.name === 'MYFATOORAH_BASE_CURRENCY')).toEqual({
      name: 'MYFATOORAH_BASE_CURRENCY',
      configured: false,
      note: 'Must be KWD',
    })
  })

  it('marks NEXT_PUBLIC_APP_URL configured only for absolute https URLs or http://localhost in test mode', () => {
    process.env.MYFATOORAH_API_KEY = 'secret-api-key-value'
    process.env.MYFATOORAH_WEBHOOK_SECRET = 'secret-webhook-value'
    process.env.MYFATOORAH_BASE_CURRENCY = 'KWD'

    // Domain without scheme is invalid
    process.env.MYFATOORAH_MODE = 'test'
    process.env.NEXT_PUBLIC_APP_URL = 'pospay.example.com'
    expect(
      getGatewayStatus('myfatoorah').envVars.find((v) => v.name === 'NEXT_PUBLIC_APP_URL')
        ?.configured,
    ).toBe(false)

    // Non-localhost http: is invalid even in test mode
    process.env.NEXT_PUBLIC_APP_URL = 'http://pospay.example.com'
    expect(
      getGatewayStatus('myfatoorah').envVars.find((v) => v.name === 'NEXT_PUBLIC_APP_URL')
        ?.configured,
    ).toBe(false)

    // http://localhost is allowed in test mode (explicit or default)
    process.env.NEXT_PUBLIC_APP_URL = 'http://localhost:3000'
    expect(
      getGatewayStatus('myfatoorah').envVars.find((v) => v.name === 'NEXT_PUBLIC_APP_URL')
        ?.configured,
    ).toBe(true)

    delete process.env.MYFATOORAH_MODE
    expect(
      getGatewayStatus('myfatoorah').envVars.find((v) => v.name === 'NEXT_PUBLIC_APP_URL')
        ?.configured,
    ).toBe(true)

    // http://localhost is rejected in live mode
    process.env.MYFATOORAH_MODE = 'live'
    expect(
      getGatewayStatus('myfatoorah').envVars.find((v) => v.name === 'NEXT_PUBLIC_APP_URL')
        ?.configured,
    ).toBe(false)

    // https: is accepted in live mode
    process.env.NEXT_PUBLIC_APP_URL = 'https://pospay.example.com'
    expect(
      getGatewayStatus('myfatoorah').envVars.find((v) => v.name === 'NEXT_PUBLIC_APP_URL')
        ?.configured,
    ).toBe(true)
  })
})
