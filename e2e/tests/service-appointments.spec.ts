import { test, expect, tenantUrl } from '../fixtures/auth'
import en from '../../messages/en/serviceAppointments.json'
import ar from '../../messages/ar/serviceAppointments.json'

for (const [locale, copy] of [['en', en], ['ar', ar]] as const) {
  for (const width of [390, 820, 1024, 1440]) {
    test(`service appointments ${locale} at ${width}px`, async ({ authenticatedPage: page }) => {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(tenantUrl('/service-appointments'))
      await page.context().addCookies([{ name: 'pp_locale', value: locale, url: new URL(page.url()).origin }])
      await page.reload()
      await expect(page.getByRole('heading', { name: copy.title })).toBeVisible()
      expect(await page.locator('html').evaluate(root => root.scrollWidth)).toBeLessThanOrEqual(width)
      const create = page.getByRole('button', { name: copy.newBooking })
      await expect(create).toBeVisible()
      const rect = await create.boundingBox()
      expect(rect?.width).toBeGreaterThanOrEqual(44)
      expect(rect?.height).toBeGreaterThanOrEqual(44)
      await create.focus()
      await page.keyboard.press('Enter')
      await expect(page.getByRole('dialog')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(create).toBeFocused()
    })
  }
}

test('arrived appointment offers a POS draft and does not submit a sale', async ({ authenticatedPage: page }) => {
  const id = process.env.E2E_ARRIVED_APPOINTMENT_ID
  test.skip(!id, 'Seed an arrived appointment and an open POS shift for the same branch.')
  const sales: string[] = []
  page.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/sales') sales.push(request.url())
  })
  await page.goto(tenantUrl(`/service-appointments?appointment=${encodeURIComponent(id!)}`))
  await page.getByRole('link', { name: new RegExp(`${en.convertToPos}|${ar.convertToPos}`) }).click()
  await expect(page).toHaveURL(/\/pos\?appointment=.*&version=/)
  await page.getByRole('button', { name: new RegExp(`${en.abandonPosDraft}|${ar.abandonPosDraft}`) }).click()
  await expect(page).toHaveURL(/\/pos$/)
  expect(sales).toEqual([])
})

test('opens the tenant subdomain route and preserves the legacy appointment entry point', async ({ authenticatedPage: page }) => {
  const tenantOrigin = process.env.E2E_SALON_SUBDOMAIN_URL
  test.skip(!tenantOrigin, 'Configure the authenticated salon subdomain for this deployment.')
  await page.goto(new URL('/service-appointments', tenantOrigin!).href)
  await expect(page.getByRole('heading', { name: new RegExp(`${en.title}|${ar.title}`) })).toBeVisible()
  await page.goto(new URL('/appointments', tenantOrigin!).href)
  await expect(page).not.toHaveURL(/\/service-appointments(?:\?|$)/)
})
