/** @jest-environment node */

jest.mock('@playwright/test', () => ({
  test: {
    extend: jest.fn(() => ({})),
  },
  expect: jest.fn(),
}))

describe('e2e/fixtures/auth', () => {
  const ORIGINAL_ENV = process.env

  beforeEach(() => {
    jest.resetModules()
    process.env = { ...ORIGINAL_ENV }
    delete process.env.E2E_USER_EMAIL
    delete process.env.E2E_USER_PASSWORD
    delete process.env.E2E_TENANT_SLUG
    delete process.env.E2E_TENANT_NAME
  })

  afterAll(() => {
    process.env = ORIGINAL_ENV
  })

  it('throws a clear error when E2E_USER_EMAIL is unset and TEST_USER.email is accessed', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { TEST_USER } = require('../../e2e/fixtures/auth')

    expect(() => TEST_USER.email).toThrow('E2E_USER_EMAIL must be set to run e2e tests')
  })

  it('returns E2E_USER_EMAIL when set', () => {
    process.env.E2E_USER_EMAIL = 'e2e@example.com'
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { TEST_USER } = require('../../e2e/fixtures/auth')

    expect(TEST_USER.email).toBe('e2e@example.com')
  })

  it('defaults TEST_TENANT.slug to e2e-demo when E2E_TENANT_SLUG is unset', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { TEST_TENANT } = require('../../e2e/fixtures/auth')

    expect(TEST_TENANT.slug).toBe('e2e-demo')
  })
})
