import fs from 'node:fs'
import path from 'node:path'
import {
  ADMIN_NAV_GROUPS,
  getAdminNavGroup,
  getAdminNavItem,
  isAdminHrefActive,
} from '@/lib/navigation/admin-sidebar'

const ALL_HREFS = ADMIN_NAV_GROUPS.flatMap((group) => group.items.map((item) => item.href))

function resolvePagePath(href: string): string {
  if (href === '/sys-control') {
    return path.join(process.cwd(), 'src', 'app', 'sys-control', '(protected)', 'page.tsx')
  }
  const segment = href.replace(/^\/sys-control\//, '')
  return path.join(process.cwd(), 'src', 'app', 'sys-control', '(protected)', segment, 'page.tsx')
}

describe('admin-sidebar navigation', () => {
  it.each(ALL_HREFS)('resolves %s to a real page file', (href) => {
    expect(fs.existsSync(resolvePagePath(href))).toBe(true)
  })

  it('defines ADMIN_NAV_GROUPS with the expected group ids in order', () => {
    expect(ADMIN_NAV_GROUPS.map((group) => group.id)).toEqual([
      'overview',
      'companies',
      'accounts',
      'subscriptions',
      'support',
      'system',
      'billing',
    ])
  })

  it('does not duplicate any href across ADMIN_NAV_GROUPS', () => {
    expect(ALL_HREFS.length).toBeGreaterThan(0)
    expect(new Set(ALL_HREFS).size).toBe(ALL_HREFS.length)
  })

  describe('isAdminHrefActive', () => {
    it('treats /sys-control as active only for /sys-control and /sys-control/', () => {
      expect(isAdminHrefActive('/sys-control', '/sys-control')).toBe(true)
      expect(isAdminHrefActive('/sys-control', '/sys-control/')).toBe(true)
      expect(isAdminHrefActive('/sys-control', '/sys-control/users')).toBe(false)
    })

    it('treats /sys-control/messages as active for exact and nested paths', () => {
      expect(isAdminHrefActive('/sys-control/messages', '/sys-control/messages')).toBe(true)
      expect(isAdminHrefActive('/sys-control/messages', '/sys-control/messages/abc')).toBe(true)
    })

    it('does not treat /sys-control/pricing as active for /sys-control/pricing-x', () => {
      expect(isAdminHrefActive('/sys-control/pricing', '/sys-control/pricing-x')).toBe(false)
    })
  })

  describe('getAdminNavGroup and getAdminNavItem', () => {
    it('returns the support group for /sys-control/messages/abc', () => {
      expect(getAdminNavGroup('/sys-control/messages/abc')?.id).toBe('support')
    })

    it('returns the Audit Logs item for /sys-control/audit-logs', () => {
      expect(getAdminNavItem('/sys-control/audit-logs')?.label).toBe('Audit Logs')
    })

    it('returns undefined from both helpers for an unknown path', () => {
      expect(getAdminNavGroup('/sys-control/nope')).toBeUndefined()
      expect(getAdminNavItem('/sys-control/nope')).toBeUndefined()
    })
  })
})
