/** @jest-environment node */
import { isValidInternalSecret, isValidCronAuthorization } from '../internal-secret'

describe('isValidInternalSecret', () => {
  const original = process.env.INTERNAL_API_SECRET

  afterEach(() => {
    if (original === undefined) delete process.env.INTERNAL_API_SECRET
    else process.env.INTERNAL_API_SECRET = original
  })

  test.each([
    ['matching secret', 'expected-secret-value', 'expected-secret-value', true],
    ['wrong secret of equal length', 'expected-secret-value', 'expected-secret-valuf', false],
    ['missing header', 'expected-secret-value', undefined, false],
    ['array header', 'expected-secret-value', ['expected-secret-value'], false],
    ['shorter header', 'expected-secret-value', 'expected', false],
    ['longer header', 'expected-secret-value', 'expected-secret-value-extra', false],
    ['expected secret unset', undefined, 'anything', false],
    ['expected secret empty and header empty', '', '', false],
  ])('%s', (_label, expected, received, result) => {
    if (expected === undefined) delete process.env.INTERNAL_API_SECRET
    else process.env.INTERNAL_API_SECRET = expected

    expect(isValidInternalSecret(received)).toBe(result)
  })
})

describe('isValidCronAuthorization', () => {
  const original = process.env.CRON_SECRET

  afterEach(() => {
    if (original === undefined) delete process.env.CRON_SECRET
    else process.env.CRON_SECRET = original
  })

  test.each<[string, string | undefined, string | null | undefined, boolean]>([
    ['matching bearer header', 'cron-test-secret', 'Bearer cron-test-secret', true],
    ['correct secret without the "Bearer " prefix', 'cron-test-secret', 'cron-test-secret', false],
    ['lowercase "bearer " prefix', 'cron-test-secret', 'bearer cron-test-secret', false],
    ['wrong secret of equal length', 'cron-test-secret', 'Bearer cron-test-secreu', false],
    ['null header', 'cron-test-secret', null, false],
    ['undefined header', 'cron-test-secret', undefined, false],
    ['secret unset, header "Bearer undefined"', undefined, 'Bearer undefined', false],
    ['secret empty string, header "Bearer "', '', 'Bearer ', false],
    ['header with trailing extra characters', 'cron-test-secret', 'Bearer cron-test-secret-extra', false],
  ])('%s', (_label, secret, header, expected) => {
    if (secret === undefined) delete process.env.CRON_SECRET
    else process.env.CRON_SECRET = secret

    expect(isValidCronAuthorization(header)).toBe(expected)
  })
})
