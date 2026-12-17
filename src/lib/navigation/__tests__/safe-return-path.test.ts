import { safeReturnPath } from '../safe-return-path'

const fallback = '/c/acme/accounting/payment-entries/1'

describe('safeReturnPath', () => {
  it.each([
    '/c/acme/sales/1?x=1',
    '/sales?name=Acme%20Co#details',
    '/c/acme/sales?u=http://x',
    '/c/acme/customers/Al%20Noor',
    '/c/acme/sales?u=%2Fx%23details',
  ])('keeps the original relative path %s', value => {
    expect(safeReturnPath(value, fallback)).toBe(value)
  })

  it.each([
    'https://evil.com',
    '//evil.com',
    '/\\evil.com',
    '/foo\\bar',
    'javascript:alert(1)',
    '/%2F%2Fevil.com',
    '%2F%2Fevil',
    '/..//evil.com',
    '/%2e%2e//evil.com',
    '/./..//evil.com',
    '/c/acme//evil.com',
    '/c/acme/%2f%2fevil.com',
    '/c/acme/%2e%2e/sales',
    '/c/acme/./sales',
    '/%23/%2e%2e/%2fevil.com',
    '/%3f/%2e%2e/%2fevil.com',
    '/c/acme/%23/%2e%2e/sales',
    '/c/acme/%3f/%2e%2e/%2e%2e/sys-control',
    '/%252f%252fevil.com',
    '/c/acme/.. ',
    '/c/acme/.. /sales',
    '/c/acme/. ',
    '/c/acme/..%20',
    '/c/acme/%252e%252e/sales',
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
