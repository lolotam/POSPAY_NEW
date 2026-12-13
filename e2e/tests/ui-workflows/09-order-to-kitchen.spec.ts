import { expect, test, type Page } from '@playwright/test'
import { loginViaAPI, navigateTo, posClickItem, setLocaleCookie } from './ui-helpers'

function configured(key: string) {
  const value = process.env[key]
  if (!value) throw new Error('Missing disposable kitchen fixture setting ' + key)
  return value
}

async function checkLayout(page: Page, width: number) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  if (width < 1024) {
    for (const button of await page.locator('button:visible:enabled').all()) {
      const box = await button.boundingBox()
      expect(Math.min(box?.height ?? 0, box?.width ?? 0)).toBeGreaterThanOrEqual(44)
    }
  }
  if (width !== 390) return
  for (const table of await page.locator('table:visible').all()) {
    for (const [selector, size] of [['th', '11px'], ['td', '12px']] as const) {
      for (const cell of await table.locator(selector).all()) {
        await expect(cell).toBeVisible()
        await expect(cell).toHaveCSS('font-size', size)
        await expect(cell).toHaveCSS('white-space', 'nowrap')
      }
    }
    expect(await table.evaluate(el => {
      for (let parent = el.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
        if (['auto', 'scroll'].includes(getComputedStyle(parent).overflowX)) return true
      }
      return false
    })).toBe(true)
  }
}

for (const locale of ['ar', 'en'] as const) {
  for (const width of [390, 820, 1024, 1440]) {
    test('confirmed send and kitchen access ' + locale + ' ' + width, async ({ browser, baseURL }) => {
      const target = new URL(configured('KITCHEN_DISPOSABLE_ORIGIN'))
      expect(target.origin).toBe(baseURL)
      expect(['localhost', '127.0.0.1', '[::1]']).toContain(target.hostname)
      const slug = configured('KITCHEN_TEST_SLUG')
      const contexts = []
      try {
        for (const role of ['CASHIER', 'COOK', 'SALES']) {
          const context = await browser.newContext({ baseURL, viewport: { width, height: 900 } })
          contexts.push(context)
          await loginViaAPI(context.request, configured('KITCHEN_' + role + '_EMAIL'),
            configured('KITCHEN_' + role + '_PASSWORD'), slug)
          await setLocaleCookie(context, locale)
        }
        const [cashier, cook, sales] = contexts
        expect((await sales.request.get('/api/kitchen-orders?activeOnly=true')).status()).toBe(403)
        const pos = await cashier.newPage()
        const kitchen = await cook.newPage()
        await navigateTo(kitchen, slug, 'restaurant/kitchen')
        await navigateTo(pos, slug, 'pos')
        for (const page of [pos, kitchen]) {
          await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr')
          await checkLayout(page, width)
        }
        await posClickItem(pos, 'Hummus')
        const [response] = await Promise.all([
          pos.waitForResponse(r => r.request().method() === 'POST' && /\/restaurant-orders\/[^/]+\/send$/.test(r.url())),
          pos.getByRole('button', { name: /send to kitchen|إرسال.*مطبخ/i }).click(),
        ])
        const confirmed = Date.now()
        expect(response.status()).toBe(200)
        const { batch } = await response.json()
        expect(batch.id).toBeTruthy()
        const card = kitchen.locator('[data-batch-id="' + batch.id + '"]')
        await expect(card).toContainText('Hummus', { timeout: 2000 })
        expect(Date.now() - confirmed).toBeLessThanOrEqual(2000)
        await expect(card).toHaveCount(1)
      } finally {
        await Promise.all(contexts.map(context => context.close()))
      }
    })
  }
}
