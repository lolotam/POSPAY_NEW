/** @jest-environment node */
import { Client } from 'pg'
import { utcPostgresConfig, withUtcPostgresUrl } from '../utc-postgres.cjs'

it.each([
  ['postgres://db/pospay?options=-c%20statement_timeout%3D5000', '-c statement_timeout=5000 -c TimeZone=UTC'],
  ['host=localhost dbname=pospay', '-c TimeZone=UTC'],
  ['postgres://db/pospay?options=-c%20TimeZone%3DUTC', '-c TimeZone=UTC'],
])('passes effective UTC options through pg for %s', (connectionString, options) => {
  // Client construction invokes pg's real connection-string parser, without connecting.
  expect(new Client(utcPostgresConfig(connectionString))).toMatchObject({ connectionParameters: { options } })
  const url = withUtcPostgresUrl(connectionString)
  expect(new Client({ connectionString: url, options: '-c TimeZone=UTC' })).toMatchObject({ connectionParameters: { options } })
})
