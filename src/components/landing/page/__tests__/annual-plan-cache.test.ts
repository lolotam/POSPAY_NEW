/** @jest-environment node */

// The root layout reads request headers, so the landing renders per request.
// The plan price is the only database read of the landing: it must stay cached
// (five minutes, a stable key) or /pricing becomes a database hit per visit.
const unstableCache = jest.fn((fn: unknown, ..._rest: unknown[]) => fn)

jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('next/cache', () => ({
  unstable_cache: (...args: [unknown, ...unknown[]]) => unstableCache(...args),
}))

describe('landing plan price cache', () => {
  it('wraps the plan read in unstable_cache with a five-minute revalidate', async () => {
    const mod = await import('../annual-plan')
    expect(unstableCache).toHaveBeenCalledTimes(1)
    const [, key, options] = unstableCache.mock.calls[0]
    expect(key).toEqual([mod.LANDING_PLAN_CACHE_KEY])
    expect(options).toMatchObject({ revalidate: 300, tags: [mod.LANDING_PLAN_CACHE_KEY] })
  })

  it('keeps the pricing pages on a five-minute revalidate', async () => {
    const fs = await import('node:fs')
    const path = await import('node:path')
    const root = path.join(__dirname, '../../../../app/(landing)')
    for (const page of ['pricing/page.tsx', 'en/pricing/page.tsx']) {
      expect(fs.readFileSync(path.join(root, page), 'utf8')).toMatch(/export const revalidate = 300/)
    }
  })
})
