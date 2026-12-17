import { safeReturnPath } from '../safe-return-path'

const fallback = '/c/acme/accounting/payment-entries/1'

describe('safeReturnPath', () => {
  it.each(['/c/acme/sales/1?x=1', '/sales?name=Acme%20Co#details'])(
    'keeps the original relative path %s',
    value => {
      expect(safeReturnPath(value, fallback)).toBe(value)
    },
  )

  it.each([
    'https://evil.com',
    '//evil.com',
    '/\\evil.com',
    '/foo\\bar',
    'javascript:alert(1)',
    '/%2F%2Fevil.com',
    '%2F%2Fevil',
    '/foo%5Cbar',
    '/\tfoo',
    '\n/x',
    '/foo%7F',
    ' /x',
    '/bad%escape',
    '',
    null,
    undefined,
  ])('uses the fallback for %p', value => {
    expect(safeReturnPath(value, fallback)).toBe(fallback)
  })
})
