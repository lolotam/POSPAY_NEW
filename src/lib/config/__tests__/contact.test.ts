/** @jest-environment node */

describe('contact config', () => {
  const ORIGINAL_ENV = process.env

  beforeEach(() => {
    jest.resetModules()
    process.env = { ...ORIGINAL_ENV }
    delete process.env.NEXT_PUBLIC_BASE_DOMAIN
    delete process.env.NEXT_PUBLIC_SUPPORT_EMAIL
    delete process.env.NEXT_PUBLIC_CONTACT_EMAIL
    delete process.env.SYSTEM_EMAIL_FROM
    delete process.env.NEXT_PUBLIC_SYSTEM_EMAIL_FROM
  })

  afterAll(() => {
    process.env = ORIGINAL_ENV
  })

  it('uses example.com and default local-parts when env vars are unset', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { PLATFORM_DOMAIN, CONTACT_EMAILS } = require('../contact')

    expect(PLATFORM_DOMAIN).toBe('example.com')
    expect(CONTACT_EMAILS).toEqual({
      support: 'support@example.com',
      hello: 'hello@example.com',
      noreply: 'noreply@example.com',
    })
  })

  it('uses NEXT_PUBLIC_BASE_DOMAIN for all derived addresses', () => {
    process.env.NEXT_PUBLIC_BASE_DOMAIN = 'pospay.test'

    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { PLATFORM_DOMAIN, CONTACT_EMAILS } = require('../contact')

    expect(PLATFORM_DOMAIN).toBe('pospay.test')
    expect(CONTACT_EMAILS).toEqual({
      support: 'support@pospay.test',
      hello: 'hello@pospay.test',
      noreply: 'noreply@pospay.test',
    })
  })

  it('allows explicit email overrides to take precedence over NEXT_PUBLIC_BASE_DOMAIN', () => {
    process.env.NEXT_PUBLIC_BASE_DOMAIN = 'pospay.test'
    process.env.NEXT_PUBLIC_SUPPORT_EMAIL = 'help@custom.test'
    process.env.NEXT_PUBLIC_CONTACT_EMAIL = 'sales@custom.test'
    process.env.SYSTEM_EMAIL_FROM = 'system@custom.test'

    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { CONTACT_EMAILS } = require('../contact')

    expect(CONTACT_EMAILS).toEqual({
      support: 'help@custom.test',
      hello: 'sales@custom.test',
      noreply: 'system@custom.test',
    })
  })
})
