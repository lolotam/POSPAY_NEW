import { expect, test, type Locator, type Request, type Route } from '@playwright/test'
import { setLocaleCookie } from './ui-workflows/ui-helpers'

const CASES = [
  ['ar', 'إلغاء رسوم الخدمة', 'تم إلغاء رسوم الخدمة', 'الإجمالي'],
  ['en', 'Remove service charge', 'Service charge removed', 'Total'],
] as const
const WIDTHS = [390, 820, 1024, 1440] as const
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const OPT_IN = process.env.ALLOW_SERVICE_POS_REMOVAL_E2E === '1'

interface Fixture {
  url: string
  orderId: string
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function fixtureEnvName(locale: 'ar' | 'en', width: number): string {
  return `SERVICE_POS_REMOVAL_${locale.toUpperCase()}_${width}`
}

function loadApprovedOrigin(): string {
  const raw = process.env.TEST_BASE_URL?.trim()
  if (!raw) throw new Error('TEST_BASE_URL is required when ALLOW_SERVICE_POS_REMOVAL_E2E=1')
  if (raw.includes('?') || raw.includes('#')) {
    throw new Error('TEST_BASE_URL must not contain query or fragment')
  }
  const parsed = new URL(raw)
  if (parsed.username || parsed.password) {
    throw new Error('TEST_BASE_URL must not contain userinfo')
  }
  if (parsed.pathname !== '/') {
    throw new Error('TEST_BASE_URL must use root pathname /')
  }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !LOCAL_HOSTS.has(parsed.hostname)) {
    throw new Error('TEST_BASE_URL must target a local-only origin')
  }
  return parsed.origin
}

function loadFixtures(approvedOrigin: string): Map<string, Fixture> {
  const map = new Map<string, Fixture>()
  const urls = new Set<string>()
  const orderIds = new Set<string>()
  for (const [locale] of CASES) {
    for (const width of WIDTHS) {
      const envName = fixtureEnvName(locale, width)
      const raw = process.env[envName]?.trim()
      if (!raw) throw new Error(`Missing required isolated fixture: ${envName}`)
      if (raw.includes('#')) {
        throw new Error(`Fixture ${envName} must not contain fragment`)
      }
      const parsed = new URL(raw)
      if (parsed.username || parsed.password) {
        throw new Error(`Fixture ${envName} must not contain userinfo`)
      }
      if (parsed.origin !== approvedOrigin) {
        throw new Error(`Fixture ${envName} must match TEST_BASE_URL origin`)
      }
      if (!parsed.pathname.endsWith('/pos')) {
        throw new Error(`Fixture ${envName} must target the ordinary /pos route`)
      }
      const keys = Array.from(parsed.searchParams.keys())
      if (keys.length !== 1 || keys[0] !== 'restaurantOrderId') {
        throw new Error(`Fixture ${envName} must include exactly one restaurantOrderId query key`)
      }
      const rawOrderId = parsed.searchParams.get('restaurantOrderId') ?? ''
      if (!UUID_RE.test(rawOrderId)) {
        throw new Error(`Fixture ${envName} must include a valid UUID restaurantOrderId`)
      }
      const orderId = rawOrderId.toLowerCase()
      const url = parsed.toString()
      if (urls.has(url)) throw new Error(`Duplicate fixture URL in ${envName}`)
      if (orderIds.has(orderId)) throw new Error(`Duplicate restaurantOrderId in ${envName}`)
      urls.add(url)
      orderIds.add(orderId)
      map.set(envName, { url, orderId })
    }
  }
  return map
}

async function expectTouchTarget(locator: Locator) {
  const box = await locator.boundingBox()
  expect(box).not.toBeNull()
  expect(box!.height).toBeGreaterThanOrEqual(44)
  expect(box!.width).toBeGreaterThanOrEqual(44)
}

test.describe('ordinary POS service charge removal (T072)', () => {
  test.describe.configure({ retries: 0 })
  test.use({ serviceWorkers: 'block' })

  let approvedOrigin = ''
  let fixtures = new Map<string, Fixture>()

  test.beforeAll(() => {
    if (!OPT_IN) return
    approvedOrigin = loadApprovedOrigin()
    fixtures = loadFixtures(approvedOrigin)
  })

  for (const [locale, openLabel, removedLabel, totalLabel] of CASES) {
    for (const width of WIDTHS) {
      test(`removes service charge on ordinary POS (${locale} ${width})`, async ({ page, context }) => {
        test.skip(!OPT_IN, 'Set ALLOW_SERVICE_POS_REMOVAL_E2E=1 with TEST_BASE_URL and 8 distinct local bill URLs')
        const fixture = fixtures.get(fixtureEnvName(locale, width))!
        const expectedDir = locale === 'ar' ? 'rtl' : 'ltr'
        const removalPath = `/api/restaurant-orders/${fixture.orderId}/service-charge/remove`
        const posts: Request[] = []
        const unexpectedRemovalPosts: string[] = []
        const onRequest = (req: Request) => {
          const reqUrl = new URL(req.url())
          if (req.method() === 'POST' && reqUrl.origin === approvedOrigin && reqUrl.pathname.toLowerCase() === removalPath) {
            posts.push(req)
          }
        }
        const routeGuard = async (route: Route) => {
          const req = route.request()
          const reqUrl = new URL(req.url())
          if (reqUrl.protocol === 'data:' || reqUrl.protocol === 'blob:' || reqUrl.protocol === 'about:') {
            await route.continue()
            return
          }
          if (reqUrl.origin !== approvedOrigin) {
            await route.abort()
            return
          }
          if (
            req.method() === 'POST' &&
            /^\/api\/restaurant-orders\/[^/]+\/service-charge\/remove\/?$/i.test(reqUrl.pathname) &&
            reqUrl.pathname.toLowerCase() !== removalPath
          ) {
            unexpectedRemovalPosts.push(reqUrl.pathname)
            await route.abort()
            return
          }
          await route.continue()
        }
        const checkNoOverflow = async () => {
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
        }
        const assertSelectedBill = () => {
          const current = new URL(page.url())
          expect(current.origin).toBe(approvedOrigin)
          expect(current.pathname.endsWith('/pos')).toBe(true)
          expect(current.searchParams.getAll('restaurantOrderId').map((id) => id.toLowerCase())).toEqual([fixture.orderId])
        }

        await context.route('**/*', routeGuard)
        page.on('request', onRequest)
        try {
          await setLocaleCookie(context, locale)
          await page.setViewportSize({ width, height: 800 })
          await page.goto(fixture.url)

          const serviceRow = page.getByTestId('service-charge-row')
          await expect(serviceRow).toHaveCount(1)
          await expect(serviceRow).toBeVisible()
          await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).direction)).toBe(expectedDir)
          await checkNoOverflow()
          await expect(serviceRow).not.toContainText(removedLabel)
          await expect(serviceRow.getByTestId('service-charge-amount')).toContainText(/(^|\D)1\.000(\D|$)/)

          const footer = page.locator('[data-cart-region="footer-actions"]')
          const exactTotalLabel = footer.getByText(new RegExp(`^${escapeRegex(totalLabel)}$`))
          await expect(exactTotalLabel).toHaveCount(1)
          const totalRow = exactTotalLabel.locator('..')
          await expect(totalRow).toContainText(/(^|\D)11\.000(\D|$)/)

          assertSelectedBill()
          const openButton = page.getByRole('button', { name: openLabel, exact: true })
          await expect(openButton).toBeVisible()
          if (width <= 1024) await expectTouchTarget(openButton)
          await openButton.click()

          const dialog = page.getByTestId('remove-service-charge-dialog')
          await expect(dialog).toBeVisible()
          await expect.poll(() => dialog.evaluate((el) => getComputedStyle(el).direction)).toBe(expectedDir)
          await expect(dialog.getByTestId('service-charge-removal-current')).toContainText(/(^|\D)1\.000(\D|$)/)
          await expect(dialog.getByTestId('service-charge-removal-rate')).toContainText(/10(\.00)?%/)
          await expect(dialog.getByTestId('service-charge-removal-payable')).toContainText(/(^|\D)10\.000(\D|$)/)
          await checkNoOverflow()

          const reasonInput = dialog.getByTestId('service-charge-removal-reason')
          const cancelButton = dialog.getByTestId('service-charge-removal-cancel')
          const submitButton = dialog.getByTestId('service-charge-removal-submit')
          if (width <= 1024) {
            await expectTouchTarget(reasonInput)
            await expectTouchTarget(cancelButton)
            await expectTouchTarget(submitButton)
          }

          await reasonInput.fill('   ')
          await submitButton.click()
          const status = dialog.getByTestId('service-charge-removal-status')
          await expect(status).toBeVisible()
          await expect(status).toHaveAttribute('role', 'alert')
          expect(posts).toHaveLength(0)
          expect(unexpectedRemovalPosts).toEqual([])

          assertSelectedBill()
          const rawReason = `  Guest requested removal ${locale} ${width}  `
          await reasonInput.fill(rawReason)
          const [response] = await Promise.all([
            page.waitForResponse((res) => {
              const resUrl = new URL(res.url())
              return res.request().method() === 'POST' && resUrl.origin === approvedOrigin && resUrl.pathname.toLowerCase() === removalPath
            }),
            submitButton.click(),
          ])
          expect(response.status()).toBe(200)
          expect(posts).toHaveLength(1)
          expect(posts[0].headers()['idempotency-key']).toBeTruthy()
          const sentBody = posts[0].postDataJSON() as { expectedUpdatedAt?: unknown; reason?: unknown }
          expect(typeof sentBody.expectedUpdatedAt).toBe('string')
          expect(sentBody.expectedUpdatedAt).toBeTruthy()
          expect(sentBody.reason).toBe(rawReason.trim())
          const result = await response.json() as {
            id: string
            total: string
            serviceCharge: { amount: string; removed: boolean; removalId: string }
          }
          expect(result.id.toLowerCase()).toBe(fixture.orderId)
          expect(result).toMatchObject({
            total: '10.000',
            serviceCharge: { amount: '0.000', removed: true },
          })
          expect(result.serviceCharge.removalId).toBeTruthy()

          await expect(dialog).toBeHidden()
          await expect(page.getByRole('button', { name: openLabel, exact: true })).toHaveCount(0)
          await expect(serviceRow).toHaveCount(1)
          await expect(serviceRow).toBeVisible()
          await expect(serviceRow).toContainText(removedLabel)
          await expect(serviceRow).not.toContainText(/\(10(\.00)?%\)/)
          const removedAmount = serviceRow.getByTestId('service-charge-amount')
          await expect(removedAmount).toContainText(/(^|\D)1\.000(\D|$)/)
          await expect(removedAmount).not.toContainText(/(^|\D)0\.000(\D|$)/)
          await expect(totalRow).toContainText(/(^|\D)10\.000(\D|$)/)
          await expect(totalRow).not.toContainText(/(^|\D)11\.000(\D|$)/)
          await checkNoOverflow()
          expect(posts).toHaveLength(1)
          expect(unexpectedRemovalPosts).toEqual([])
        } finally {
          page.off('request', onRequest)
          await context.unroute('**/*', routeGuard)
        }
      })
    }
  }
})
