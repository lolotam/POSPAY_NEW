import { expect, test, type APIRequestContext, type Page } from '@playwright/test'
import { notificationFormatting } from '@/lib/notifications/templates/presentation'
import { previewTemplate } from '@/lib/notifications/templates/preview'
import { capturePrintContext } from '@/lib/print/print-context'
import { PAPER_SIZES } from '@/lib/print/types'
import { salePresentationTotal } from '@/lib/sales/presentation-total'
import enPos from '../../../messages/en/pos.json'
import arPos from '../../../messages/ar/pos.json'
import enCheckout from '../../../messages/en/posCheckout.json'
import arCheckout from '../../../messages/ar/posCheckout.json'
import enSales from '../../../messages/en/sales.json'
import arSales from '../../../messages/ar/sales.json'
import enPrint from '../../../messages/en/print.json'
import arPrint from '../../../messages/ar/print.json'
import { loadFormattingFixtures, openFixture, signIn, type ChannelFixture, type Locale } from './formatting-fixtures'
import { renderSharedReceipt, type CanonicalSale } from './formatting-receipt'
import { setLocaleCookie } from './ui-helpers'

const paperSizes = ['thermal_58mm', 'thermal_80mm', 'a4'] as const
const profileFormats = { thermal_58mm: '58mm', thermal_80mm: '80mm', a4: 'A4' } as const
const labels = {
  en: { pos: enPos, checkout: enCheckout, sales: enSales, print: enPrint },
  ar: { pos: arPos, checkout: arCheckout, sales: arSales, print: arPrint },
}
const signedText = '-1,234.567'
async function readSale(request: APIRequestContext, fixture: ChannelFixture): Promise<CanonicalSale> {
  const response = await request.get(`/api/sales/${encodeURIComponent(fixture.saleId)}`)
  expect(response.ok(), 'The canonical return must be accessible in the isolated company').toBe(true)
  const sale: CanonicalSale = await response.json()
  expect(sale).toMatchObject({
    invoiceNo: fixture.invoiceNo,
    total: fixture.total,
    createdAt: fixture.createdAt,
    isReturn: true,
  })
  expect(sale.items).toHaveLength(1)
  expect(sale.items[0]).toMatchObject({ itemName: fixture.itemName, quantity: '-1.000', total: '-1234.567' })
  return sale
}

async function assertPaper(page: Page, html: string, paperSize: typeof paperSizes[number], locale: Locale, text = signedText) {
  const { width, height } = PAPER_SIZES[paperSize]
  expect(html).toContain(`size: ${width}mm ${height}mm`)
  const margins = /margin: [\d.]+mm ([\d.]+)mm [\d.]+mm ([\d.]+)mm/.exec(html)
  expect(margins, 'Print stylesheet must declare the physical page margins').not.toBeNull()
  const printableWidth = width - Number(margins![1]) - Number(margins![2])
  await page.setViewportSize({ width: Math.ceil(width * 96 / 25.4), height: 1123 })
  await page.emulateMedia({ media: 'print' })
  await page.setContent(html)
  await page.addStyleTag({ content: `body { width: ${printableWidth}mm }` })
  await expect(page.locator('html')).toHaveAttribute('lang', locale)
  await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr')
  const amount = page.getByText(text, { exact: false }).last()
  await expect(amount).toBeVisible()
  const fits = await amount.evaluate((element, text) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const start = node.textContent?.indexOf(text) ?? -1
      if (start < 0) continue
      const range = document.createRange()
      range.setStart(node, start)
      range.setEnd(node, start + text.length)
      const box = range.getBoundingClientRect()
      const paper = element.closest('.print-content')!.getBoundingClientRect()
      if (range.getClientRects().length !== 1 || box.left < paper.left - 1 || box.right > paper.right + 1) return false
      if (!text.startsWith('-')) return true
      range.setEnd(node, start + 1)
      const sign = range.getBoundingClientRect()
      range.setEnd(node, start + 2)
      range.setStart(node, start + 1)
      const firstDigit = range.getBoundingClientRect()
      return sign.width > 0 && sign.right <= firstDigit.left + 0.5
    }
    return false
  }, text)
  expect(fits, `${text} must fit on ${paperSize}`).toBe(true)
}

for (const locale of ['ar', 'en'] as const) {
  for (const paperSize of paperSizes) {
    test(`canonical return across formatting channels in ${locale} on ${paperSize}`, async ({ page, context }, testInfo) => {
      const fixture = loadFormattingFixtures().channel
      const slug = await signIn(page, fixture.business, locale)
      const recordPath = `/c/{slug}/sales/${encodeURIComponent(fixture.saleId)}`
      const { pos, checkout, sales, print } = labels[locale]
      await page.addInitScript(() => {
        const suppressPrintDialog = new MutationObserver(mutations => {
          for (const mutation of mutations) {
            for (const node of mutation.addedNodes) {
              if (node instanceof HTMLIFrameElement && node.title === 'Print Frame' && node.contentWindow) {
                node.contentWindow.print = () => {}
              }
            }
          }
        })
        suppressPrintDialog.observe(document, { childList: true, subtree: true })
      })
      await page.route('**/api/send-notification', route => route.abort())
      const sale = await readSale(page.request, fixture)
      await openFixture(page, recordPath, slug, locale)
      await expect(page.getByRole('heading', { name: sale.invoiceNo, exact: true })).toBeVisible()
      await expect(page.getByRole('row').filter({ hasText: sale.items[0].itemName })).toContainText(signedText)

      // Keep the real shift and profile. Vary only its print format for this
      // browser so the six scenarios do not overwrite persisted settings.
      await page.route('**/api/pos-opening-entries?current=true', async (route) => {
        const response = await route.fetch()
        expect(response.ok(), 'The fixture cashier must have an open shift').toBe(true)
        const data = await response.json()
        expect(data.shift?.posProfile, 'Open the fixture register before running the channel spec').toBeTruthy()
        data.shift.posProfile.receiptPrintFormat = profileFormats[paperSize]
        await route.fulfill({ response, json: data })
      })
      let replayedReturn = false
      await page.route(/\/api\/sales(?:\?.*)?$/, async (route) => {
        const request = route.request()
        if (request.method() !== 'POST') return route.continue()
        expect(request.postDataJSON()).toMatchObject({ isReturn: true })
        replayedReturn = true
        await route.fulfill({
          status: 200,
          headers: { 'Idempotent-Replay': 'true' },
          json: { id: fixture.saleId, invoiceNo: sale.invoiceNo, total: sale.total },
        })
      })
      await openFixture(page, '/c/{slug}/pos', slug, locale)
      await page.getByRole('button', { name: pos.productGrid.return, exact: true }).click()
      await page.getByRole('dialog').getByRole('button', { name: pos.returnLookup.manualEntry }).click()
      await page.getByRole('button').filter({
        has: page.getByRole('heading', { name: sale.items[0].itemName, exact: true }),
      }).click()
      await page.getByRole('button', { name: pos.cart.processRefund, exact: true }).click()
      await page.getByRole('dialog').getByRole('button', { name: checkout.payment.refundTitle, exact: true }).click()
      await page.getByRole('dialog').getByRole('button', { name: checkout.success.printReceipt, exact: true }).click()
      const frame = page.locator('iframe[title="Print Frame"]')
      const frameBody = page.frameLocator('iframe[title="Print Frame"]').locator('body')
      await expect(frameBody).toContainText(sale.invoiceNo)
      await expect(frameBody).toContainText(signedText)
      expect(replayedReturn, 'The POS must open the receipt for the replayed return').toBe(true)
      const html = await frame.evaluate((element: HTMLIFrameElement) => element.contentDocument!.documentElement.outerHTML)
      const paper = await context.newPage()
      await assertPaper(paper, '<!DOCTYPE html>' + html, paperSize, locale)
      await testInfo.attach('inline-receipt', { body: await paper.screenshot(), contentType: 'image/png' })

      await openFixture(page, recordPath, slug, locale)
      const openPreview = page.getByRole('button', { name: sales.salesInvoice.previewReceipt, exact: true })
      await openPreview.click()
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('button', { name: print.preview.toggleSettings }).click()
      await dialog.getByRole('combobox', { name: print.preview.paperSize }).click()
      await page.getByRole('option', { name: print.paperSizes[paperSize], exact: true }).click()
      const preview = dialog.locator('.print-content')
      await expect(preview).toHaveAttribute('lang', locale)
      await expect(preview).toContainText(sale.invoiceNo)
      await expect(preview).toContainText(signedText)
      await testInfo.attach('shared-preview', { body: await dialog.screenshot(), contentType: 'image/png' })
      await dialog.getByRole('button', { name: print.preview.printDocument }).click()
      await expect(page.frameLocator('iframe[title="Print Frame"]').locator('body')).toContainText(signedText)
      const shared = await frame.evaluate((element: HTMLIFrameElement) => element.contentDocument!.documentElement.outerHTML)
      await assertPaper(paper, '<!DOCTYPE html>' + shared, paperSize, locale)
      await testInfo.attach('shared-receipt', { body: await paper.screenshot(), contentType: 'image/png' })

      const printSettings = { currency: 'KWD', tenantTimeZone: 'Asia/Kuwait', dateFormat: 'DD/MM/YYYY', timeFormat: '24h' }
      const snapshot = capturePrintContext({ ...printSettings, locale, referenceTime: new Date(sale.createdAt) })

      // Exercise both persisted and synthetic column limits independently of the canonical return.
      for (const [total, label, expected] of [
        ['99999999999.999', 'storage-14-3', '99,999,999,999.999'],
        ['9999999999999.999', 'storage-16-3', '9,999,999,999,999.999'],
      ] as const) {
        await assertPaper(paper, await renderSharedReceipt({ ...sale, total }, snapshot, paperSize), paperSize, locale, expected)
        await testInfo.attach(label, { body: await paper.screenshot(), contentType: 'image/png' })
      }

      const nextLocale = locale === 'ar' ? 'en' : 'ar'
      await setLocaleCookie(context, nextLocale)
      await expect(preview).toHaveAttribute('lang', locale)
      await openFixture(page, recordPath, slug, nextLocale)
      await page.getByRole('button', { name: labels[nextLocale].sales.salesInvoice.previewReceipt, exact: true }).click()
      await expect(preview).toHaveAttribute('lang', nextLocale)
      await expect(preview).toContainText(signedText)
      await testInfo.attach('reopened-preview', { body: await dialog.screenshot(), contentType: 'image/png' })

      const notifications = (['ar', 'en'] as const).map((recipientLocale) => {
        const formatting = notificationFormatting('KWD', new Date(sale.createdAt), { ...printSettings, locale: recipientLocale })
        const template = recipientLocale === 'ar' ? 'مرتجع {{invoice_no}} | {{sale_total}}' : 'Return {{invoice_no}} | {{sale_total}}'
        const variables = {
          invoice_no: sale.invoiceNo,
          sale_total: formatting.formatMoney(salePresentationTotal(sale.total, sale.isReturn, 'KWD'), { symbol: true }),
        }
        return {
          sms: previewTemplate(template, 'KWD', variables),
          email: previewTemplate(`<p>${template}</p>`, 'KWD', variables, { escapeHtml: true }),
        }
      })
      const expectedNotifications = [
        `مرتجع ${sale.invoiceNo} | د.ك ${signedText}`,
        `Return ${sale.invoiceNo} | د.ك ${signedText}`,
      ]
      expect(notifications.map(({ sms }) => sms)).toEqual(expectedNotifications)
      expect(notifications.map(({ email }) => email)).toEqual(expectedNotifications.map(body => `<p>${body}</p>`))
      expect(await readSale(page.request, fixture)).toEqual(sale)
    })
  }
}
