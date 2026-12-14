/** @jest-environment node */

/**
 * The widths of the printed receipt (station 2.7, part 2.7h, task T080).
 *
 * A receipt is printed on a thermal roll of 58 mm, on a thermal roll of 80 mm
 * or on a full page. The amounts of the receipt are grouped at every width,
 * the sign and the fraction of an amount are kept, and a code of a mixed
 * direction keeps its own direction inside an Arabic document.
 */

import { chromium, type Browser } from 'playwright'
import { renderToStaticMarkup } from 'react-dom/server'
import { IntlTestProvider } from '@/test-utils/intl'
import { PrintFormattingProvider } from '@/components/print/print-formatting'
import { capturePrintContext } from '@/lib/print/print-context'
import { ReceiptTemplate } from '@/components/print/templates/ReceiptTemplate'
import { buildPrintStyles, buildStandaloneDocument } from '@/lib/print/print-executor'
import { DEFAULT_PRINT_SETTINGS, PAPER_SIZES, type PaperSize } from '@/lib/print/types'

/** The context of a printed receipt: the pattern, the clock and the zone of the tenant. */
const CONTEXT = capturePrintContext({
  locale: 'en',
  dateFormat: 'DD.MM.YYYY',
  timeFormat: '24h',
  tenantTimeZone: 'Asia/Kuwait',
  currency: 'KWD',
  referenceTime: new Date('2026-12-12T00:00:00.000Z'),
})

const ARABIC_CONTEXT = capturePrintContext({
  locale: 'ar',
  dateFormat: 'DD.MM.YYYY',
  timeFormat: '24h',
  tenantTimeZone: 'Asia/Kuwait',
  currency: 'KWD',
  referenceTime: new Date('2026-12-12T00:00:00.000Z'),
})

/**
 * A sale with the amounts of the edges: the maximum of the sale column, the
 * larger synthetic maximum of the presentation, a negative refund and a
 * trailing zero.
 */
const WIDE_SALE = {
  saleNo: 'SAL-9002',
  status: 'completed',
  createdAt: '2026-12-01T09:30:00.000Z',
  subtotal: '100000000000.000',
  taxAmount: '0.500',
  discountAmount: '0.500',
  total: '99999999999.999',
  paidAmount: '100000000000.000',
  changeAmount: '0.000',
  notes: null,
  customer: { name: 'Al Maha Trading', phone: '+96560001234', email: null },
  items: [
    {
      id: 'i1',
      quantity: 2,
      unitPrice: '99999999999.999',
      totalPrice: '9999999999999.999',
      discount: '0.000',
      item: { name: 'Engine oil 5W30', sku: 'OIL-5W30-AB' },
    },
    {
      id: 'i2',
      quantity: 1,
      unitPrice: '9999999999999.999',
      totalPrice: '-1234.500',
      discount: '0.500',
      item: { name: 'Refund of a part', sku: 'PART-9' },
    },
  ],
  payments: [{ id: 'p1', method: 'cash', amount: '100000000000.000', reference: null }],
  cashier: { name: 'Nadia' },
}

/**
 * A receipt of a return: the total of the document is negative, so the sign of
 * the refund has to stay next to the number.
 */
const RETURN_SALE = {
  ...WIDE_SALE,
  subtotal: '-1234.500',
  taxAmount: '0.000',
  discountAmount: '0.000',
  total: '-1234.500',
  paidAmount: '-1234.500',
}

/** A receipt on one of the three widths, inside a captured context. */
function renderReceipt(paperSize: PaperSize, locale: 'en' | 'ar' = 'en', sale = WIDE_SALE) {
  return renderToStaticMarkup(
    <IntlTestProvider locale={locale}>
      <PrintFormattingProvider value={locale === 'ar' ? ARABIC_CONTEXT : CONTEXT}>
        <ReceiptTemplate sale={sale} settings={{ ...DEFAULT_PRINT_SETTINGS.receipt, paperSize }} businessName="Smart POS" />
      </PrintFormattingProvider>
    </IntlTestProvider>
  )
}

const WIDTHS: PaperSize[] = ['thermal_58mm', 'thermal_80mm', 'a4']

/**
 * The row of the total of a receipt, with its markup.
 *
 * The row is found by the class of the total line, so the assertion reads the
 * markup of the total and not the markup of another amount of the document.
 */
function totalRow(html: string): string {
  const start = html.indexOf('font-bold text-sm mt-1 pt-1 border-t')
  expect(start).toBeGreaterThan(-1)
  const end = html.indexOf('</div>', start)
  return html.slice(start, end)
}

describe('the widths of the printed receipt (station 2.7h)', () => {
  it.each(WIDTHS)('groups the amounts of the %s receipt', (paperSize) => {
    const html = renderReceipt(paperSize)

    // The maximum of the sale column (numeric(14,3)) and the larger synthetic
    // maximum of the presentation (numeric(16,3)).
    expect(html).toContain('99,999,999,999.999')
    expect(html).toContain('9,999,999,999,999.999')
  })

  it.each(WIDTHS)('keeps the sign of a refund on the %s receipt', (paperSize) => {
    expect(renderReceipt(paperSize)).toContain('-1,234.500')
  })

  it.each(WIDTHS)('keeps the trailing zeros of an amount on the %s receipt', (paperSize) => {
    // The discount of the second line keeps its third decimal.
    expect(renderReceipt(paperSize)).toContain('0.500')
  })

  it('keeps the direction of a mixed code in an Arabic receipt', () => {
    expect(renderReceipt('a4', 'ar')).toMatch(/<bdi[^>]*>OIL-5W30-AB<\/bdi>/)
  })

  it.each(['thermal_58mm', 'thermal_80mm'] as const)('uses the shared currency text in an Arabic %s receipt', (paperSize) => {
    expect(renderReceipt(paperSize, 'ar').replaceAll('\u200e', '')).toContain('د.ك 99,999,999,999.999')
  })

  it.each([
    ['en', 'ltr', 'KWD'],
    ['ar', 'rtl', 'د.ك'],
  ] as const)('keeps the symbol of the total of a sale in an %s receipt', (locale, dir, symbol) => {
    // The symbol stands on the side of the language of the document and the
    // number keeps its own direction, without a mark of the direction.
    const row = totalRow(renderReceipt('thermal_80mm', locale))
    expect(row).toContain(
      `<bdi dir="${dir}" class="whitespace-nowrap ms-auto" data-total-amount="">${symbol} <bdi dir="ltr">99,999,999,999.999</bdi></bdi>`,
    )
    expect(row).not.toContain('\u200e')
  })

  it.each([
    ['en', 'ltr', 'KWD'],
    ['ar', 'rtl', 'د.ك'],
  ] as const)('keeps the sign of the total of a return in an %s receipt', (locale, dir, symbol) => {
    // The sign of the refund stays next to the digits, inside the run of the
    // number, so the number keeps its own direction.
    const row = totalRow(renderReceipt('thermal_80mm', locale, RETURN_SALE))
    expect(row).toContain(
      `<bdi dir="${dir}" class="whitespace-nowrap ms-auto" data-total-amount="">${symbol} <bdi dir="ltr">-1,234.500</bdi></bdi>`,
    )
    expect(row).not.toContain('\u200e')
  })
})

// Opt in with PRINT_LAYOUT_BROWSER=1 and run this file with Jest. No web server or database is used.
const describeBrowser = process.env.PRINT_LAYOUT_BROWSER === '1' ? describe : describe.skip

describeBrowser('thermal printable bounds in Chromium (T037/T080)', () => {
  let browser: Browser

  beforeAll(async () => { browser = await chromium.launch() }, 30_000)
  afterAll(async () => { await browser?.close() })

  it.each([
    ['thermal_58mm', 'ar'], ['thermal_58mm', 'en'],
    ['thermal_80mm', 'ar'], ['thermal_80mm', 'en'],
  ] as const)('fits every signed and fractional amount on %s in %s', async (paperSize, locale) => {
    const page = await browser.newPage()
    try {
      const settings = { ...DEFAULT_PRINT_SETTINGS.receipt, paperSize }
      const { width, height } = PAPER_SIZES[paperSize]
      const printableWidth = width - settings.margins.left - settings.margins.right
      await page.emulateMedia({ media: 'print' })
      await page.setContent(buildStandaloneDocument('Receipt', buildPrintStyles(settings, width, height), renderReceipt(paperSize, locale), locale))
      // Chromium's DOM viewport is independent of the @page box.
      await page.addStyleTag({ content: `body { width: ${printableWidth}mm }` })

      const measured = await page.locator('body > .print-content > .print-content').evaluate((receipt) => {
        const bounds = receipt.getBoundingClientRect()
        const direction = getComputedStyle(receipt).direction
        const walker = document.createTreeWalker(receipt, NodeFilter.SHOW_TEXT)
        const amounts = []
        let symbolAtStart = false
        while (walker.nextNode()) {
          const node = walker.currentNode
          // The shared formatter uses the ISO code in English and the local symbol in Arabic.
          const sample = direction === 'rtl' ? 'د.ك \u200e99,999,999,999.999' : 'KWD \u200e99,999,999,999.999'
          const offset = node.textContent?.indexOf(sample) ?? -1
          if (offset !== -1) {
            const range = document.createRange()
            range.setStart(node, offset)
            range.setEnd(node, offset + 3)
            const symbol = range.getBoundingClientRect()
            range.setEnd(node, offset + sample.length)
            range.setStart(node, offset + 5)
            const number = range.getBoundingClientRect()
            symbolAtStart = direction === 'rtl' ? symbol.left >= number.right : symbol.right <= number.left
          }
          for (const match of (node.textContent ?? '').matchAll(/(?<![\d.,])-?\d[\d,]*\.\d{3}(?![\d.])/g)) {
            const range = document.createRange()
            range.setStart(node, match.index)
            range.setEnd(node, match.index + match[0].length)
            const rects = Array.from(range.getClientRects())
            const fits = rects.length === 1 && rects.every(rect =>
              rect.width > 0 && rect.left >= bounds.left - 0.5 && rect.right <= bounds.right + 0.5
            )
            let signAtStart = true
            if (match[0].startsWith('-')) {
              range.setEnd(node, match.index + 1)
              const sign = range.getBoundingClientRect()
              range.setEnd(node, match.index + 2)
              range.setStart(node, match.index + 1)
              const firstDigit = range.getBoundingClientRect()
              signAtStart = sign.width > 0 && sign.right <= firstDigit.left + 0.5
            }
            amounts.push({ value: match[0], fits, signAtStart })
          }
        }
        // The symbol of every total line stands on the start side of the
        // document, before its number (2.7-gap P3: measured on the totals,
        // not on a unit price).
        const totals = Array.from(receipt.querySelectorAll('[data-total-amount]')).map((line) => {
          const symbolNode = Array.from(line.childNodes).find((child) => child.nodeType === Node.TEXT_NODE && child.textContent?.trim())
          const number = line.querySelector('bdi')
          if (!symbolNode || !number) return { label: '', ok: false }
          const range = document.createRange()
          range.selectNodeContents(symbolNode)
          const symbol = range.getBoundingClientRect()
          const digits = number.getBoundingClientRect()
          const ok = direction === 'rtl' ? symbol.left >= digits.right - 0.5 : symbol.right <= digits.left + 0.5
          return { label: line.parentElement?.textContent ?? '', ok }
        })
        return {
          totals,
          width: bounds.width,
          direction,
          overflow: receipt.scrollWidth - receipt.clientWidth,
          amounts,
          symbolAtStart,
        }
      })
      expect(measured.width).toBeCloseTo(printableWidth * 96 / 25.4, 1)
      expect(measured.direction).toBe(locale === 'ar' ? 'rtl' : 'ltr')
      expect(measured.overflow).toBeLessThanOrEqual(1)
      expect(measured.symbolAtStart).toBe(true)
      // The grand total line itself carries the marker, not only a subtotal.
      expect(measured.totals.some(total => total.label.startsWith(locale === 'ar' ? 'الإجمالي:' : 'Total:'))).toBe(true)
      expect(measured.totals.every(total => total.ok)).toBe(true)
      expect(measured.amounts.map(amount => amount.value)).toEqual(expect.arrayContaining([
        '99,999,999,999.999', '9,999,999,999,999.999', '-1,234.500', '0.500',
      ]))
      expect(measured.amounts.filter(amount => !amount.fits || !amount.signAtStart)).toEqual([])
    } finally {
      await page.close()
    }
  }, 15_000)
})
