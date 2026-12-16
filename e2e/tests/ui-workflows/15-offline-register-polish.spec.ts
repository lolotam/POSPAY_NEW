import { expect, test } from '@playwright/test'
import { build } from 'esbuild'
import ar from '../../../messages/ar/pos.json'
import en from '../../../messages/en/pos.json'
import salesAr from '../../../messages/ar/sales.json'
import salesEn from '../../../messages/en/sales.json'

const origin = 'https://register.test'
const font = '/fonts/ibm-plex-sans-arabic/ibm-plex-sans-arabic-arabic-400.woff2'
const capturedAt = '2026-12-16T09:30:00.000Z'
const orderTypes = ['dine_in', 'takeaway', 'delivery'] as const
let script: string

test.beforeAll(async () => {
  const bundle = await build({
    stdin: {
      loader: 'tsx', resolveDir: process.cwd(), contents: `
        import { createRoot } from 'react-dom/client'
        import { NextIntlClientProvider } from 'next-intl'
        import { localRegister } from './src/lib/db/test-support/offline-local'
        import { submitPortions } from './src/lib/pos/offline/queue'
        import { OfflineBills } from './src/components/pos/OfflineBills'
        import { OfflineTicket } from './src/components/pos/OfflineTicket'
        import { OfflineQueue } from './src/components/pos/OfflineQueue'
        import { OfflineReview } from './src/components/pos/OfflineReview'
        import ar from './messages/ar/pos.json'
        import en from './messages/en/pos.json'
        import salesAr from './messages/ar/sales.json'
        import salesEn from './messages/en/sales.json'

        async function render() {
          const locale = document.documentElement.lang
          const messages = locale === 'ar' ? {pos: ar, sales: salesAr} : {pos: en, sales: salesEn}
          const { db, bill, scope, id } = await localRegister()
          db.close()
          const itemName = locale === 'ar' ? 'شاي بالنعناع' : 'Mint tea'
          const product = {id: bill.items[0].itemId, name: itemName, price: bill.items[0].unitPrice}
          const table = {id: id(), name: 'A12', status: 'available'}
          const bills = ${JSON.stringify(orderTypes)}.map(orderType => {
            const {bill: saved} = submitPortions({
              ...bill, clientOrderId: id(), orderType,
              tableId: orderType === 'dine_in' ? table.id : undefined,
              tableName: orderType === 'dine_in' ? table.name : undefined,
              items: bill.items.map(item => ({...item, id: id(), itemName}))
            })
            return saved
          })
          const data = {bills, menu: [product], links: [], tables: [table], currency: 'KWD', kitchen: true}
          const actions = bills.map(({clientOrderId}, index) => ({
            actionId: id(), clientOrderId, capturedAt: '${capturedAt}',
            operation: ['order.create', 'kitchen.send', 'line.update'][index],
            state: index === 2 ? 'blocked' : 'queued',
            reason: index === 2 ? 'ORDER_CONFLICT' : undefined
          }))
          const noop = async () => {}
          createRoot(document.getElementById('register')).render(
            <NextIntlClientProvider locale={locale} timeZone="Asia/Kuwait" messages={messages}>
              <OfflineBills data={data} locale={locale} save={async next => next}/>
              {bills.slice(1).map(({batches: [batch]}) =>
                <OfflineTicket key={batch.batchId} batch={batch} locale={locale} report={noop}/>
              )}
              <OfflineQueue actions={actions} locale={locale} retry={noop}/>
              <OfflineReview branchId={scope.branchId} locale={locale}/>
            </NextIntlClientProvider>
          )
        }
        void render()
      `,
    },
    bundle: true, write: false, platform: 'browser', target: 'es2020',
    jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
  })
  script = bundle.outputFiles[0].text
})

for (const locale of ['ar', 'en'] as const) {
  const dir = locale === 'ar' ? 'rtl' : 'ltr'
  const labels = (locale === 'ar' ? ar : en).offlineBills
  const reviewTitle = (locale === 'ar' ? salesAr : salesEn).offlineReview.title
  const modifier = locale === 'ar' ? 'ليمون إضافي' : 'Extra lemon'

  for (const width of [390, 820, 1024, 1440]) {
    test(`OFFLINE-REGISTER-POLISH ${locale} ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 850 })
      // The standalone register loads only pos-shell.css and its local font.
      await page.route(origin + '/', route => route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><html lang="${locale}" dir="${dir}"><head>
          <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
          <link rel="stylesheet" href="/pos-shell.css"></head><body><main id="register"></main></body></html>`,
      }))
      await page.route(origin + '/pos-shell.css', route => route.fulfill({ path: 'public/pos-shell.css' }))
      await page.route(origin + font, route => route.fulfill({ path: 'public' + font }))
      await page.route(origin + '/api/health', route => route.abort())
      await page.route(origin + '/api/pos/offline/reviews?*', route => route.fulfill({
        json: { results: [{
          id: 'review-1', actionId: 'action-1', revision: 1, receivedAt: capturedAt,
          operation: 'sale.create', reasonCode: 'ORDER_CONFLICT', outcome: 'conflict',
          decisions: ['accept_valid_action', 'reject'],
          original: { method: 'POST', endpoint: '/api/sales', status: 'prepared_uncertain',
            request: { payments: [{ method: 'cash', amount: '4.750' }], orderType: 'dine_in', cartItems: [
            { name: 'Tea', quantity: 2, modifiers: [{ name: modifier }] },
          ] } },
          confirmed: { updatedAt: capturedAt, items: [{ name: 'Tea', quantity: 1 }] },
        }] },
      }))
      await page.goto(origin + '/')
      await page.addScriptTag({ content: script })
      await expect(page.locator('html')).toHaveAttribute('dir', dir)
      const bills = page.getByTestId('offline-bills')
      await bills.getByRole('button', { name: labels.bill + ' 1', exact: true }).click()
      await expect(bills.getByTestId('offline-ticket')).toBeVisible()
      const tickets = page.getByTestId('offline-ticket')
      await expect(tickets).toHaveCount(3)
      for (const [index, type] of orderTypes.entries()) {
        await expect(tickets.nth(index)).toContainText(labels[type])
      }
      await expect(page.getByTestId('offline-queue').locator('tbody tr')).toHaveCount(3)
      const review = page.getByTestId('offline-review')
      await review.getByRole('button', { name: reviewTitle, exact: true }).click()
      await expect(review.getByText((locale === 'ar' ? ar : en).offlineLabels.cash, { exact: true })).toBeVisible()
      await expect(review.getByText('4.750', { exact: true })).toBeVisible()
      await expect(review).not.toContainText((locale === 'ar' ? ar : en).offlineLabels.unknown)
      await expect(review.getByText(modifier, { exact: true })).toBeVisible()
      await page.evaluate(async () => { await document.fonts.ready })
      await page.screenshot({
        fullPage: true, path: `test-results/offline-register-polish/${locale}-${width}.png`,
      })

      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      const text = await page.locator('body').innerText()
      expect(text).not.toMatch(/[{}]|\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/)
      expect(text).not.toMatch(/\b(?:\w+_\w+|order\.create|kitchen\.send|line\.update)\b/)
      // "Verify delivery to the kitchen" is valid copy. Only flag standalone raw values.
      const rawValue = /^(takeaway|delivery|queued|blocked|conflict|unspecified|reject)$/
      await expect(page.getByText(rawValue).filter({ visible: true })).toHaveCount(0)
      if (width < 1024) {
        const controls = page.locator('button, a[href], input, select, textarea, [role="button"], [tabindex="0"]')
        const undersized = await controls.filter({ visible: true }).evaluateAll(elements =>
          elements.map(element => {
            const { width, height } = element.getBoundingClientRect()
            return { control: element.getAttribute('aria-label') || element.textContent, width, height }
          }).filter(({ width, height }) => width < 44 || height < 44)
        )
        expect(undersized).toEqual([])
      }
    })
  }
}
