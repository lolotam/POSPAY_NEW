/** @jest-environment node */

// The root layout reads request headers, so the landing renders per request.
// The plan price is the only database read of the landing: it must stay cached
// (five minutes, a stable key) or /pricing becomes a database hit per visit.
const cachedRead = jest.fn()
const unstableCache = jest.fn((_fn: unknown, ..._rest: unknown[]) => cachedRead)
const planRead = jest.fn()

jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('next/cache', () => ({
  unstable_cache: (...args: [unknown, ...unknown[]]) => unstableCache(...args),
}))
jest.mock('@/lib/billing/plan', () => ({ getCurrentPlanPrice: () => planRead() }))

describe('landing plan price cache', () => {
  it('wraps the plan read in unstable_cache with a five-minute revalidate', async () => {
    const mod = await import('../annual-plan')
    const [fn, key, options] = unstableCache.mock.calls[0]
    expect(key).toEqual([mod.LANDING_PLAN_CACHE_KEY])
    expect(options).toMatchObject({ revalidate: 300, tags: [mod.LANDING_PLAN_CACHE_KEY] })
    planRead.mockResolvedValueOnce({ amount: '50', currency: 'KWD' })
    await expect((fn as () => Promise<unknown>)()).resolves.toEqual({ amount: '50', currency: 'KWD' })
  })

  it('reads the price only through the cached function, and recovers after a failed read', async () => {
    const { getLandingAnnualAmount } = await import('../annual-plan')
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined)
    cachedRead.mockRejectedValueOnce(new Error('db down'))
    cachedRead.mockResolvedValueOnce({ amount: '52.075', currency: 'KWD' })
    expect(await getLandingAnnualAmount()).toBeNull()
    expect(await getLandingAnnualAmount()).toBe('52.075')
    expect(cachedRead).toHaveBeenCalledTimes(2)
    expect(planRead).toHaveBeenCalledTimes(1) // only the wrapper's own call above
    log.mockRestore()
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
