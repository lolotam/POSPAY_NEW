/** @jest-environment node */

import { chatTools, getAllowedTools, getToolCatalog } from '../chat-tools'
import { hasPermission, ROLE_PERMISSIONS, type Permission } from '@/lib/auth/roles'

describe('chat-tools', () => {
  test('every tool requiredPermission is null or present in ROLE_PERMISSIONS for at least one role', () => {
    const validPermissions = new Set(
      Object.entries(ROLE_PERMISSIONS)
        .filter(([, roles]) => roles.length > 0)
        .map(([permission]) => permission)
    )

    for (const tool of chatTools) {
      if (tool.requiredPermission !== null) {
        expect(validPermissions.has(tool.requiredPermission)).toBe(true)
      }
    }
  })

  test('getAllowedTools with always-false predicate returns only non-empty null-permission tools', () => {
    const expected = chatTools.filter(tool => tool.requiredPermission === null)
    const allowed = getAllowedTools(() => false)

    expect(expected.length).toBeGreaterThan(0)
    expect(allowed.map(t => t.name)).toEqual(expected.map(t => t.name))
  })

  test('getAllowedTools for owner returns every tool', () => {
    const allowed = getAllowedTools(permission => hasPermission('owner', permission))
    expect(allowed.map(t => t.name)).toEqual(chatTools.map(t => t.name))
  })

  test('getAllowedTools for cashier includes only permitted tools and excludes restricted ones', () => {
    const role = 'cashier'
    const allowed = getAllowedTools(permission => hasPermission(role, permission))
    const allowedNames = new Set(allowed.map(t => t.name))

    const expectedAllowed = chatTools.filter(
      tool => tool.requiredPermission === null || hasPermission(role, tool.requiredPermission as Permission)
    )
    const expectedExcluded = chatTools.filter(
      tool => tool.requiredPermission !== null && !hasPermission(role, tool.requiredPermission as Permission)
    )

    expect(allowed.map(t => t.name)).toEqual(expectedAllowed.map(t => t.name))
    for (const excluded of expectedExcluded) {
      expect(allowedNames.has(excluded.name)).toBe(false)
    }

    // Concrete example: get_today_sales requires viewReports, which cashier lacks
    const todaySalesTool = chatTools.find(t => t.name === 'get_today_sales')
    expect(todaySalesTool?.requiredPermission).toBe('viewReports')
    expect(hasPermission(role, 'viewReports')).toBe(false)
    expect(allowedNames.has('get_today_sales')).toBe(false)
  })

  test('getToolCatalog lists only tools in the provided subset', () => {
    const subset = chatTools.slice(0, 2)
    const excluded = chatTools[2]

    const catalog = getToolCatalog(subset)

    for (const tool of subset) {
      expect(catalog).toContain(tool.name)
    }
    expect(catalog).not.toContain(excluded.name)
  })
})
