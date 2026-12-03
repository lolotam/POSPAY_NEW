import {
  isSidebarItemActive,
  pickActiveSidebarItem,
  tenantRelativePath,
  tenantSearch,
} from '@/components/pospay/tenant-nav'

describe('tenantRelativePath', () => {
  it('drops the tenant prefix', () => {
    expect(tenantRelativePath('/c/acme/pos', 'acme')).toBe('/pos')
  })

  it('keeps the path of a clean subdomain url', () => {
    expect(tenantRelativePath('/pos', 'acme')).toBe('/pos')
  })

  it('keeps a nested path', () => {
    expect(tenantRelativePath('/c/acme/pos/daily-summary', 'acme')).toBe('/pos/daily-summary')
  })

  it('falls back to the root of the tenant', () => {
    expect(tenantRelativePath('/c/acme', 'acme')).toBe('/')
  })

  it('normalizes a trailing slash on the tenant prefix to root', () => {
    expect(tenantRelativePath('/c/acme/', 'acme')).toBe('/')
  })

  it('does not strip a prefix that only shares a partial company slug', () => {
    const result = tenantRelativePath('/c/acmex/pos', 'acme')
    expect(result).not.toBe('/x/pos')
    expect(result).toBe('/c/acmex/pos')
  })
})

describe('tenantSearch', () => {
  it('drops the leading question mark', () => {
    expect(tenantSearch('?filter=low-stock')).toBe('filter=low-stock')
    expect(tenantSearch('filter=low-stock')).toBe('filter=low-stock')
  })
})

describe('isSidebarItemActive', () => {
  it('matches the path itself and everything below it', () => {
    expect(isSidebarItemActive({ href: '/items' }, '/items')).toBe(true)
    expect(isSidebarItemActive({ href: '/items' }, '/items/42')).toBe(true)
    expect(isSidebarItemActive({ href: '/items' }, '/items-archive')).toBe(false)
  })

  it('matches a query row on its path alone', () => {
    expect(isSidebarItemActive({ href: '/items?filter=low-stock' }, '/items')).toBe(true)
  })

  it('does not match /items-report for /items', () => {
    expect(isSidebarItemActive({ href: '/items' }, '/items-report')).toBe(false)
  })
})

describe('pickActiveSidebarItem', () => {
  const items = [
    { href: '/items', label: 'Items' },
    { href: '/items?filter=low-stock', label: 'Low Stock Items' },
    { href: '/categories', label: 'Categories' },
  ]

  it('names the row whose path and query both match', () => {
    expect(pickActiveSidebarItem(items, '/items', 'filter=low-stock')?.label).toBe('Low Stock Items')
  })

  it('falls back to the longest matching path', () => {
    expect(pickActiveSidebarItem(items, '/items/42', '')?.label).toBe('Items')
  })

  it('returns nothing when no row matches', () => {
    expect(pickActiveSidebarItem(items, '/unknown', '')).toBeNull()
  })

  it('picks the plain row over a query row when the URL has no query or an unmatched query', () => {
    expect(pickActiveSidebarItem(items, '/items', '')?.label).toBe('Items')
    expect(pickActiveSidebarItem(items, '/items', 'filter=other')?.label).toBe('Items')
  })

  it('prefers the query row when a URL with extra params carries its required params', () => {
    expect(pickActiveSidebarItem(items, '/items', 'filter=low-stock&page=2')?.label).toBe('Low Stock Items')
  })

  it('prefers the plain row over a query row even when the query row is listed first', () => {
    const queryFirst = [
      { href: '/items?filter=low-stock', label: 'Low Stock Items' },
      { href: '/items', label: 'Items' },
    ]
    expect(pickActiveSidebarItem(queryFirst, '/items', '')?.label).toBe('Items')
  })

  it('picks the longest matching path when multiple path prefixes match', () => {
    const posItems = [
      { href: '/pos', label: 'POS Terminal' },
      { href: '/pos/daily-summary', label: 'Daily Summary' },
    ]
    expect(pickActiveSidebarItem(posItems, '/pos/daily-summary', '')?.label).toBe('Daily Summary')
    expect(pickActiveSidebarItem([...posItems].reverse(), '/pos/daily-summary', '')?.label).toBe('Daily Summary')
  })
})
