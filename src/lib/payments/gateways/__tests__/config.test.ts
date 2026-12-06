/** @jest-environment node */
jest.mock('@/lib/db', () => ({ db: {} }))

import { getGatewayStatus } from '../config'

describe('getGatewayStatus', () => {
  const envKeys = [
    'MYFATOORAH_API_KEY',
    'MYFATOORAH_WEBHOOK_SECRET',
    'MYFATOORAH_MODE',
    'MYFATOORAH_BASE_CURRENCY',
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

  it('reports the four env vars with configured/missing status and never exposes their values', () => {
    process.env.MYFATOORAH_API_KEY = 'secret-api-key-value'
    process.env.MYFATOORAH_WEBHOOK_SECRET = 'secret-webhook-value'
    process.env.MYFATOORAH_MODE = 'test'
    process.env.MYFATOORAH_BASE_CURRENCY = 'KWD'

    const status = getGatewayStatus('myfatoorah')
    expect(status.configured).toBe(true)
    expect(status.envVars).toEqual([
      { name: 'MYFATOORAH_API_KEY', configured: true },
      { name: 'MYFATOORAH_WEBHOOK_SECRET', configured: true },
      { name: 'MYFATOORAH_MODE', configured: true },
      { name: 'MYFATOORAH_BASE_CURRENCY', configured: true, note: 'Must be KWD' },
    ])

    const serialized = JSON.stringify(status)
    expect(serialized).not.toContain('secret-api-key-value')
    expect(serialized).not.toContain('secret-webhook-value')
    expect(serialized).not.toContain('"KWD"')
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
})
