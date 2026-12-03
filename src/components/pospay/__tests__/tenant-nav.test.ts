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
})
