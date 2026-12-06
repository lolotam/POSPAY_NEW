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


describe('the phone shown to the reader', () => {
  beforeEach(() => {
    jest.resetModules()
  })

  it('takes the environment phone even when a saved phone exists', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { resolveContactPhone } = require('../contact')

    expect(resolveContactPhone('+965 5000 0000', '+965 1111 2222')).toBe('+965 5000 0000')
  })

  it('falls back to the saved phone when the environment holds none', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { resolveContactPhone } = require('../contact')

    expect(resolveContactPhone('', '+965 1111 2222')).toBe('+965 1111 2222')
  })

  it('holds no phone when the environment and the saved phone are both empty', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { resolveContactPhone } = require('../contact')

    expect(resolveContactPhone('', '')).toBe('')
    expect(resolveContactPhone(undefined, undefined)).toBe('')
  })
})

describe('the tel href of a phone number', () => {
  beforeEach(() => {
    jest.resetModules()
  })

  it('strips the spaces of a spaced number and keeps the leading plus', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { toTelHref } = require('../contact')

    expect(toTelHref('+965 5000 0000')).toBe('+96550000000')
  })

  it('strips the other separators a dialler cannot read', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { toTelHref } = require('../contact')

    expect(toTelHref('+965 (5000) 0000-0')).toBe('+965500000000')
    expect(toTelHref('+965-5000-0000')).toBe('+96550000000')
    expect(toTelHref('+965.5000.0000')).toBe('+96550000000')
  })

  it('keeps a number that has no plus sign as it is', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { toTelHref } = require('../contact')

    expect(toTelHref('96550000000')).toBe('96550000000')
  })

  it('trims the number before it strips the separators', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { toTelHref } = require('../contact')

    expect(toTelHref('  +965 5000 0000  ')).toBe('+96550000000')
  })

  it('gives an empty href for a number that holds no digits', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { toTelHref } = require('../contact')

    expect(toTelHref('')).toBe('')
    expect(toTelHref('  ')).toBe('')
  })
})
