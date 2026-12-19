/** @jest-environment node */
import { preservingFailure, validateDepositPgTarget } from '../test-support/service-deposit-postgres'

describe('deposit PostgreSQL target guard', () => {
  it('skips an absent URL', () => {
    expect(validateDepositPgTarget(undefined, {})).toBeUndefined()
  })

  it.each([
    'postgres://localhost/test_deposits',
    'postgresql://test:password@127.0.0.1:5432/test_deposits_1',
    'postgres://[::1]/test_deposits',
  ])('accepts %s', target => {
    expect(validateDepositPgTarget(target, {})).toBe(target)
  })

  it.each([
    '', ' ', 'localhost/test_deposits', 'http://localhost/test_deposits',
    'postgres://db.example.test/test_deposits', 'postgres://localhost,127.0.0.1/test_deposits',
    'postgres:///test_deposits', 'postgres://%2Flocalhost/test_deposits',
    'postgres://%6cocalhost/test_deposits', 'postgres://127.1/test_deposits',
    'postgres://localhost:0/test_deposits', 'postgres://localhost:65536/test_deposits',
    'postgres://localhost:/test_deposits', 'postgres://localhost/test_deposits?host=remote',
    'postgres://localhost/test_deposits?', 'postgres://localhost/test_deposits#',
    'postgres://localhost/test_deposits#fragment', 'postgres://localhost/production',
    'postgres://localhost/test_deposits/extra', 'postgres://localhost/%74est_deposits',
    'postgres://localhost/production/../test_deposits', 'postgres://localhost/test_deposits\n',
  ])('rejects an invalid target (%j)', target => {
    expect(() => validateDepositPgTarget(target, {})).toThrow('Expected a local disposable PostgreSQL test URL')
  })

  it.each(['PGHOSTADDR', 'PGOPTIONS', 'PGSERVICE', 'PGSSLMODE', 'PGDATABASE'])(
    'rejects ambient %s',
    name => expect(() => validateDepositPgTarget('postgres://localhost/test_deposits', { [name]: 'override' }))
      .toThrow('Expected a local disposable PostgreSQL test URL'),
  )
})

describe('deposit PostgreSQL harness cleanup', () => {
  it('keeps the original assertion failure after successful cleanup', async () => {
    const original = new Error('P4012 assertion failure')
    const cleanup = jest.fn(async () => {})
    await expect(preservingFailure(async () => { throw original }, cleanup)).rejects.toBe(original)
    expect(cleanup).toHaveBeenCalledTimes(1)
  })

  it('retains the original failure when cleanup also fails', async () => {
    const original = new Error('duplicate credit assertion failure')
    const cleanup = new Error('DROP DATABASE failed')
    await expect(preservingFailure(async () => { throw original }, async () => { throw cleanup }))
      .rejects.toMatchObject({ errors: [original, cleanup],
        message: expect.stringContaining('duplicate credit assertion failure') })
  })
})