import { isResetTokenPath } from '@/lib/navigation/reset-token-paths'

describe('isResetTokenPath', () => {
  it.each([
    '/forgot-password',
    '/forgot-password/',
    '/reset-password',
    '/c/acme/forgot-password',
    '/c/acme/reset-password/',
  ])('recognizes %s as a reset path', pathname => {
    expect(isResetTokenPath(pathname)).toBe(true)
  })

  it.each(['/login', '/forgot-passwordx', '/c/acme/dashboard'])('excludes %s', pathname => {
    expect(isResetTokenPath(pathname)).toBe(false)
  })
})
