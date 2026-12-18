/** @jest-environment node */
/**
 * The unit test of the local database guard of the kitchen seed.
 *
 * Jest ignores the /e2e/ paths (jest.config.js), so the test of the guard of
 * the fixture lives here while the guard itself stays with the fixture.
 */
import {
  assertLocalDatabaseHost,
  assertLocalDatabaseUrl,
  isLocalHost,
} from '../../e2e/fixtures/kitchen-seed-guard'

describe('assertLocalDatabaseUrl', () => {
  const allowed = [
    'postgresql://postgres:secret@localhost:5432/pospay',
    'postgres://postgres:secret@127.0.0.1:5433/pospay',
    'postgresql://postgres:secret@[::1]:5432/pospay',
    'postgresql://localhost/pospay',
  ]

  it.each(allowed)('accepts the local database %s', (url) => {
    expect(() => assertLocalDatabaseUrl(url)).not.toThrow()
  })

  const refused = [
    ['a remote host', 'postgresql://postgres:secret@db.example.com:5432/pospay'],
    ['a host in the query string', 'postgresql://localhost:5432/pospay?host=evil.example.com'],
    ['a socket path in the query string', 'postgresql://localhost:5432/pospay?host=/cloudsql/project:region:instance'],
    ['a host address in the query string', 'postgresql://localhost:5432/pospay?hostaddr=1.2.3.4'],
    ['a service in the query string', 'postgresql://localhost:5432/pospay?service=remote'],
    ['the socket protocol', 'socket://localhost/tmp/.s.PGSQL.5432?db=pospay'],
    ['the wildcard host', 'postgresql://postgres:secret@0.0.0.0:5432/pospay'],
    ['a host that looks like localhost', 'postgresql://postgres:secret@localhost.evil.com:5432/pospay'],
    ['a URL without a host', 'postgresql:///pospay'],
    ['a string that is not a URL', 'not a url'],
  ] as const

  it.each(refused)('refuses %s', (_name, url) => {
    expect(() => assertLocalDatabaseUrl(url)).toThrow()
  })
})

describe('assertLocalDatabaseHost', () => {
  it('accepts the local hosts', () => {
    expect(() => assertLocalDatabaseHost('localhost')).not.toThrow()
    expect(() => assertLocalDatabaseHost('127.0.0.1')).not.toThrow()
    expect(() => assertLocalDatabaseHost('::1')).not.toThrow()
  })

  it('refuses every other host', () => {
    expect(() => assertLocalDatabaseHost('db.example.com')).toThrow()
    expect(() => assertLocalDatabaseHost('/var/run/postgresql')).toThrow()
  })
})

describe('isLocalHost', () => {
  it('reads the IPv6 literal without its brackets', () => {
    expect(isLocalHost('[::1]')).toBe(true)
    expect(isLocalHost('::1')).toBe(true)
    expect(isLocalHost('[::ffff:192.0.2.1]')).toBe(false)
  })
})
