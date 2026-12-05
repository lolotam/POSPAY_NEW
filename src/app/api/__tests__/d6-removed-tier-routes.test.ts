/** @jest-environment node */
/**
 * D6 PR 2b - the tier surface is gone (spec section 5.4).
 *
 * The upgrade/downgrade route and the pricing-tier routes were removed with the tiers.
 * A route that came back would put a tier picker or an upgrade flow in front of the
 * owner again, so the modules must stay absent.
 */
import fs from 'node:fs'
import path from 'node:path'

const SRC = path.join(process.cwd(), 'src')
const APP = path.join(SRC, 'app')
const API = path.join(APP, 'api')

/** Route modules that served the pricing tiers and the upgrade flow. */
const REMOVED_ROUTE_MODULES = [
  'app/api/account/subscriptions/[tenantId]/upgrade/route.ts',
  'app/api/account/pricing-tiers/route.ts',
  'app/api/public/pricing-tiers/route.ts',
  'app/api/sys-control/pricing-tiers/route.ts',
  'app/api/sys-control/pricing-tiers/[id]/route.ts',
]

/** Tier pages that were removed with the admin tier editor and the plan picker. */
const REMOVED_PAGES = [
  'app/sys-control/(protected)/pricing/page.tsx',
  'app/account/plans/page.tsx',
]

function exists(relativePath: string): boolean {
  return fs.existsSync(path.join(SRC, relativePath))
}

/** Every directory under src/app/api that still serves pricing tiers. */
function findTierRouteDirs(dir: string, found: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'pricing-tiers') {
        found.push(path.relative(SRC, full))
      }
      findTierRouteDirs(full, found)
    }
  }
  return found
}

describe('D6: the pricing-tier routes and the upgrade route are gone', () => {
  it.each(REMOVED_ROUTE_MODULES)('has no route module at %s', (relativePath) => {
    expect(exists(relativePath)).toBe(false)
  })

  it.each(REMOVED_ROUTE_MODULES)('cannot import the module %s any more', async (relativePath) => {
    const absolute = path.join(SRC, relativePath)
    await expect(import(absolute)).rejects.toThrow()
  })

  it('leaves no pricing-tier route directory under src/app/api', () => {
    expect(findTierRouteDirs(API)).toEqual([])
  })

  it.each(REMOVED_PAGES)('has no page at %s', (relativePath) => {
    expect(exists(relativePath)).toBe(false)
  })

  it('keeps the upgrade directory free of a route module', () => {
    const upgradeDir = path.join(APP, 'api', 'account', 'subscriptions', '[tenantId]', 'upgrade')
    if (fs.existsSync(upgradeDir)) {
      expect(fs.readdirSync(upgradeDir)).not.toContain('route.ts')
    }
  })
})
