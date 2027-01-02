import { accountCompanyHref } from '../account-company-href'
import { ACCOUNT_NAV_GROUPS, getAccountNav, isAccountHrefActive } from '../account-nav'

describe('account navigation', () => {
  it.each([
    ['/account', 'account', 'overview'],
    ['/account/sites/new', 'account', 'sites'],
    ['/account/messages/42', 'support', 'messages'],
    ['/account/support', 'support', 'support'],
  ])('%s opens the %s group on the %s row', (pathname, group, row) => {
    const found = getAccountNav(pathname)
    expect(found.group.id).toBe(group)
    expect(found.item?.labelKey).toBe(row)
  })

  it('falls back to the first group for a path no row owns', () => {
    const found = getAccountNav('/account/profile')
    expect(found.group.id).toBe('account')
    expect(found.item).toBeUndefined()
  })

  it('keeps the overview row off the pages under it', () => {
    const overview = ACCOUNT_NAV_GROUPS[0].items[0]
    expect(isAccountHrefActive(overview, '/account')).toBe(true)
    expect(isAccountHrefActive(overview, '/account/sites')).toBe(false)
  })

  it('does not match a sibling that only shares a prefix', () => {
    const sites = ACCOUNT_NAV_GROUPS[0].items.find((item) => item.labelKey === 'sites')!
    expect(isAccountHrefActive(sites, '/account/sites-archive')).toBe(false)
  })
})

describe('account company destination', () => {
  const baseDomain = process.env.NEXT_PUBLIC_BASE_DOMAIN

  afterEach(() => {
    if (baseDomain === undefined) delete process.env.NEXT_PUBLIC_BASE_DOMAIN
    else process.env.NEXT_PUBLIC_BASE_DOMAIN = baseDomain
  })

  it.each(['localhost', '127.0.0.1'])('keeps the current port for the %s account', hostname => {
    process.env.NEXT_PUBLIC_BASE_DOMAIN = 'localhost'
    const location = { hostname, port: '43107' }
    const origin = `http://${hostname}:43107`
    expect(new URL(accountCompanyHref('new-salon', '/login', location), origin).href)
      .toBe(`${origin}/c/new-salon/login`)
    expect(accountCompanyHref('new-salon', '/setup', location)).toBe('/c/new-salon/setup')
    expect(accountCompanyHref('new-salon', '/dashboard', location)).toBe('/c/new-salon/dashboard')
  })

  it('keeps tenant subdomains on the local listener port', () => {
    process.env.NEXT_PUBLIC_BASE_DOMAIN = 'localhost'
    expect(accountCompanyHref('new-salon', '/login', { hostname: 'account.localhost', port: '43107' }))
      .toBe('http://new-salon.localhost:43107/login')
  })

  it('uses the configured HTTPS tenant domain in production', () => {
    process.env.NEXT_PUBLIC_BASE_DOMAIN = 'pospay.systems'
    expect(accountCompanyHref('new-salon', '/dashboard', { hostname: 'pospay.systems', port: '43107' }))
      .toBe('https://new-salon.pospay.systems/dashboard')
  })
})
