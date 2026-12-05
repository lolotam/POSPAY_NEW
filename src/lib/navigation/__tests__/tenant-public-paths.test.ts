import { isPublicTenantPath } from '../tenant-public-paths'

describe('isPublicTenantPath', () => {
  it('treats the company login and forgot-password pages as public', () => {
    expect(isPublicTenantPath('/c/acme/login', 'acme')).toBe(true)
    expect(isPublicTenantPath('/c/acme/forgot-password', 'acme')).toBe(true)
    expect(isPublicTenantPath('/c/acme/forgot-password/', 'acme')).toBe(true)
  })

  it('keeps every other company page behind sign-in', () => {
    expect(isPublicTenantPath('/c/acme', 'acme')).toBe(false)
    expect(isPublicTenantPath('/c/acme/dashboard', 'acme')).toBe(false)
    expect(isPublicTenantPath('/c/acme/locked', 'acme')).toBe(false)
    expect(isPublicTenantPath('/c/acme/setup', 'acme')).toBe(false)
    expect(isPublicTenantPath('/c/acme/login/extra', 'acme')).toBe(false)
    expect(isPublicTenantPath('/c/acme/forgot-password-x', 'acme')).toBe(false)
  })

  it('only matches the current company and an exact path', () => {
    expect(isPublicTenantPath('/c/other/login', 'acme')).toBe(false)
    expect(isPublicTenantPath('/login', 'acme')).toBe(false)
    expect(isPublicTenantPath('', 'acme')).toBe(false)
  })
})
