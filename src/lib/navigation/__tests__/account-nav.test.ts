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
