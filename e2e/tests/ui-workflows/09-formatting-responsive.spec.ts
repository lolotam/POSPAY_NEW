import { expect, test, type Locator } from '@playwright/test'
import { loadFormattingFixtures, openFixture, signIn, type ChannelFixture, type Locale, type ScreenFixture } from './formatting-fixtures'
import enReports from '../../../messages/en/reports.json'
import arReports from '../../../messages/ar/reports.json'
import enSales from '../../../messages/en/sales.json'
import arSales from '../../../messages/ar/sales.json'

const screens = [
  'accounting/bank-accounts/detail', 'accounting/budgets', 'accounting/dunning-types',
  'accounting/fiscal-years', 'accounting/journal-entries', 'accounting/opening-balances',
  'accounting/period-closing', 'accounting/recurring-entries', 'accounting/recurring-entries/detail',
  'accounting/reports/item-profitability', 'accounting/reports/payment-collection',
  'accounting/reports/purchase-by-supplier', 'accounting/reports/sales-by-customer',
  'accounting/reports/sales-pipeline', 'accounting/reports/saved',
  'accounting/reports/shrinkage-report', 'accounting/reports/vehicle-aging',
  'accounting/reports/warranty-tracker', 'accounting/reports/waste-analysis', 'accounting/settings',
  'hr/employee-advances', 'hr/employee-advances/detail', 'hr/salary-components',
  'items/serial-numbers/detail', 'restaurant/deliveries', 'restaurant/recipes',
  'restaurant/reservations', 'restaurant/waitstaff', 'restaurant/waste-log',
  'settings/gift-cards', 'stock-transfers/new',
  'account/messages', 'account/messages/detail', 'accounting/audit', 'accounting/commission-settlements',
  'accounting/general-ledger', 'accounting/payment-requests', 'accounting/reports/balance-sheet',
  'accounting/reports/general-ledger', 'accounting/reports/profit-and-loss', 'accounting/reports/purchase-summary',
  'accounting/reports/sales-summary', 'accounting/reports/stock-balance', 'accounting/reports/stock-movement',
  'accounting/reports/trial-balance',
  'activity-log', 'appointments', 'appointments/detail', 'auto-service', 'buying', 'customers', 'dashboard',
  'dealership/imports', 'dealership/imports/detail', 'dealership/inventory',
  'dealership/reports', 'files', 'hr/employees', 'hr/payroll-runs/detail', 'hr/salary-slips/detail',
  'insurance-estimates', 'insurance-estimates/detail', 'items', 'layaways', 'layaways/detail',
  'my/advances', 'my/commissions', 'my/salary-slips/detail',
  'pos', 'pos/daily-summary', 'purchases', 'purchases/detail', 'purchase-orders', 'purchase-orders/detail',
  'reports', 'restaurant/orders', 'restaurant/recipes/detail', 'sales', 'sales/detail',
  'sales-orders', 'sales-orders/detail', 'selling', 'serial-numbers', 'service-types',
  'settings', 'settings/activities', 'settings/salon-statements',
  'settings/salon-statements/detail', 'settings/notifications/templates',
  'settings/notifications/logs', 'settings/print-templates', 'stock', 'stock-movements',
  'stock-takes', 'stock-takes/detail', 'stock-transfers', 'stock-transfers/detail',
  'suppliers', 'vehicles', 'work-orders', 'work-orders/detail',
] as const

const widths = [390, 820, 1024, 1440] as const
const locales: Locale[] = ['ar', 'en']

function canonicalScreens(channel: ChannelFixture, locale: Locale): Partial<Record<typeof screens[number], ScreenFixture>> {
  const reports = locale === 'ar' ? arReports : enReports
  const sales = locale === 'ar' ? arSales : enSales
  const generate = `button:text-is(${JSON.stringify(reports.common.filters.generate)})`
  const preview = `button:text-is(${JSON.stringify(sales.salesInvoice.previewReceipt)})`
  const day = (delta: number) => new Date(Date.parse(channel.createdAt) + delta * 86_400_000).toISOString().slice(0, 10)
  return {
    'sales/detail': {
      business: 'retail',
      path: `/c/{slug}/sales/${encodeURIComponent(channel.saleId)}`,
      ready: `h1:text-is(${JSON.stringify(channel.invoiceNo)})`,
      touchTargets: preview,
      tables: [{ selector: `table:has-text(${JSON.stringify(channel.itemName)})`, columns: 5, rowText: channel.itemName, scrollOnPhone: true }],
    },
    'accounting/reports/stock-movement': {
      business: 'retail',
      path: '/c/{slug}/accounting/reports/stock-movement',
      ready: `h1:text-is(${JSON.stringify(reports.stockMovement.title)})`,
      touchTargets: `input[name="fromDate"], input[name="toDate"], [data-testid="stock-movement-type"], ${generate}`,
      setup: [
        { action: 'fill', selector: 'input[name="fromDate"]', value: day(-1) },
        { action: 'fill', selector: 'input[name="toDate"]', value: day(1) },
        { action: 'click', selector: generate },
      ],
      tables: [{ selector: '#report-content table', columns: 6, rowText: channel.itemName, scrollOnPhone: true }],
    },
  }
}

async function tableFont(table: Locator) {
  return table.getByRole('cell').first().evaluate((cell) => parseFloat(getComputedStyle(cell).fontSize))
}

for (const name of screens) {
  for (const locale of locales) {
    test(`${name} retains its layout and controls in ${locale}`, async ({ page }, testInfo) => {
      const { screens: configured, channel } = loadFormattingFixtures()
      const fixture = configured[name] ?? canonicalScreens(channel, locale)[name]
      expect(fixture, `Missing responsive fixture for ${name}`).toBeDefined()
      const slug = await signIn(page, fixture.business, locale)
      await page.setViewportSize({ width: 1440, height: 1000 })
      await openFixture(page, fixture.path, slug, locale)
      await expect(page.locator(fixture.ready)).toBeVisible()
      for (const step of fixture.setup ?? []) {
        const control = page.locator(step.selector)
        if (step.action === 'fill') await control.fill(step.value)
        else if (step.action === 'select') await control.selectOption(step.value)
        else await control.click()
      }
      const exerciseDialog = async (definition: NonNullable<typeof fixture.dialog>) => {
        const trigger = page.locator(definition.trigger)
        await expect(trigger).toHaveAccessibleName(/\S/)
        await trigger.focus()
        await trigger.press('Enter')
        const dialog = page.locator(definition.ready)
        await expect(dialog).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(dialog).toBeHidden()
        await expect(trigger).toBeFocused()
        await trigger.press('Enter')
        await expect(dialog).toBeVisible()
      }

      if (fixture.dialog) await exerciseDialog(fixture.dialog)
      const desktopFonts = await Promise.all(fixture.tables.map(({ selector }) => tableFont(page.locator(selector))))
      if (fixture.dialog) await page.keyboard.press('Escape')
      for (const width of widths) {
        await test.step(`${width} CSS px`, async () => {
          await page.setViewportSize({ width, height: 1000 })
          await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
          if (fixture.dialog) await exerciseDialog(fixture.dialog)
          const targets = page.locator(fixture.touchTargets).filter({ visible: true })
          await expect(targets.first(), `${name} requires a visible control fixture`).toBeVisible()
          if (width < 1280) {
            for (const target of await targets.all()) {
              await expect(target).toHaveAccessibleName(/\S/)
              const size = await target.boundingBox()
              expect(size?.width).toBeGreaterThanOrEqual(44)
              expect(size?.height).toBeGreaterThanOrEqual(44)
            }
          }

          for (const [index, definition] of fixture.tables.entries()) {
            const table = page.locator(definition.selector)
            await expect(table.getByRole('columnheader')).toHaveCount(definition.columns)
            const row = table.getByRole('row').filter({ hasText: definition.rowText }).first()
            await expect(row).toBeVisible()
            await expect(row).toContainText(/\p{Script=Arabic}/u)
            await expect(row).toContainText(/[A-Za-z]/)
            const cells = row.getByRole('cell')
            await expect(cells).toHaveCount(definition.columns)
            const finalCell = cells.last()
            if (width === 390) {
              expect(await tableFont(table)).toBeLessThan(desktopFonts[index])
              if (definition.scrollOnPhone) {
                const hasInternalScroll = await table.evaluate((el) => {
                  for (let parent = el.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
                    if (['auto', 'scroll'].includes(getComputedStyle(parent).overflowX) && parent.scrollWidth > parent.clientWidth) return true
                  }
                  return false
                })
                expect(hasInternalScroll, 'The dense table must scroll inside its container').toBe(true)
              }
            }
            await finalCell.scrollIntoViewIfNeeded()
            await expect(finalCell).toBeInViewport()
            expect(await page.evaluate(() => window.scrollX)).toBe(0)
          }
          await testInfo.attach(`${locale}-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
          if (fixture.dialog) await page.keyboard.press('Escape')
        })
      }
    })
  }
}
