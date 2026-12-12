import { expect, test } from '@playwright/test'

test.use({
  viewport: { width: 1024, height: 720 },
  contextOptions: { reducedMotion: 'no-preference' },
})

test('a late font cannot relayout the counter after motion is disabled', async ({ page }) => {
  await page.addInitScript(() => {
    const ready = new Promise<FontFaceSet>((resolve) => {
      window.addEventListener('test:fonts-ready', () => resolve(document.fonts), { once: true })
    })
    Object.defineProperty(document.fonts, 'ready', { configurable: true, value: ready })
  })
  await page.goto('/', { waitUntil: 'domcontentloaded' })
  const stage = page.locator('.lp-story')
  const act = stage.locator('.lp-hero--home')
  await expect(stage).toHaveAttribute('data-sc-active', 'true')
  await expect.poll(() => act.evaluate((el: HTMLElement) => el.style.getPropertyValue('--sc-p'))).toBeTruthy()

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(stage).not.toHaveAttribute('data-sc-active', 'true')
  // Remove the last progress sample. A stale layout would write it back.
  const sample = await act.evaluate(async (el: HTMLElement) => {
    el.style.removeProperty('--sc-p')
    window.dispatchEvent(new Event('test:fonts-ready'))
    await document.fonts.ready
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    return el.style.getPropertyValue('--sc-p')
  })
  expect(sample).toBe('')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await expect(stage).toHaveAttribute('data-sc-active', 'true')
  await expect.poll(() => act.evaluate((el: HTMLElement) => el.style.getPropertyValue('--sc-p'))).toBeTruthy()
})

for (const path of ['/', '/en']) {
  test(`the sticky counter grows for enlarged text on ${path}`, async ({ page }) => {
    await page.goto(path, { waitUntil: 'domcontentloaded' })
    await expect(page.locator('.lp-story')).toHaveAttribute('data-sc-active', 'true')
    await page.evaluate(async () => {
      await document.fonts.ready
      const copy = document.querySelector('.lp-hero__copy')
      const parts = Array.from(copy?.querySelectorAll<HTMLElement>('h1, p, a') ?? [])
      const sizes = parts.map(part => parseFloat(getComputedStyle(part).fontSize))
      parts.forEach((part, i) => {
        part.style.setProperty('font-size', `${sizes[i] * 2}px`, 'important')
      })
    })
    const stage = page.locator('.lp-counter-stage')
    await expect(stage.locator('.lp-hero__actions a')).toHaveCount(2)
    const bounds = await stage.evaluate((el) => {
      const frame = el.getBoundingClientRect()
      const track = el.parentElement!.getBoundingClientRect()
      const copy = el.querySelector('.lp-hero__copy')!.getBoundingClientRect()
      return {
        above: frame.top - copy.top,
        below: copy.bottom - frame.bottom,
        past: frame.bottom - track.bottom,
      }
    })
    expect(bounds.above).toBeLessThanOrEqual(1)
    expect(bounds.below).toBeLessThanOrEqual(1)
    expect(bounds.past).toBeLessThanOrEqual(1)
  })
}
