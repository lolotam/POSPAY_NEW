// T042 (037-H US6, FR-022/FR-023): layout, direction, table, theme, locale,
// accessibility, 44 px touch target and horizontal-overflow assertions against
// the packaged mobile client.
//
// Runs the packaged mobile/dist (served on loopback by serve-dist.mjs) with the
// test-only synthetic Capacitor bridges already used by the isolated suites
// (onboarding, recovery, store/restaurant and management fixtures). It proves
// the client: at 390, 820, 1024 and 1440 px in Arabic RTL and English LTR every
// screen has no horizontal page scroll, no control leaves the viewport, touch
// targets are at least 44 px through 1024 px, the direction, Latin digits, KWD
// direction and translated headings follow the locale, the theme defaults to
// System and manual Light/Dark override it, the restaurant table map and the
// tabular report rows keep every field, and the shell exposes accessible
// landmarks, names, headings, focus and live notices. It is NOT a native
// Android run and touches no network, database or production path.
//
// Run: npx playwright test -c e2e/tests/mobile/layout.config.ts
import { expect, test, type Locator, type Page } from '@playwright/test'
import { TENANT_ALPHA, defaultSeed, syntheticBridgeInit, type OnboardingSeed } from './onboarding-fixture'
import {
  RETAIL, STORE_APP_PASSWORD, restaurantAppSeed, syntheticStoreRestaurantBridgeInit,
  type StoreRestaurantSeed,
} from './store-restaurant-fixture'
import { DAY, INVOICE_MAIN_NOURA, managementSeed, syntheticManagementBridgeInit } from './management-fixture'

type Locale = 'ar' | 'en'

const LOCALES: readonly Locale[] = ['en', 'ar']
const WIDTHS = [390, 820, 1024, 1440] as const
const HEIGHT = 900
const MIN_TARGET = 44
const DEVICE_LANGUAGE: Record<Locale, string> = { ar: 'ar-KW', en: 'en-US' }
const DIRECTION: Record<Locale, 'rtl' | 'ltr'> = { ar: 'rtl', en: 'ltr' }

const HEADING = {
  signIn: { en: 'Sign in to PosPay', ar: 'تسجيل الدخول إلى PosPay' },
  account: { en: 'Your demo account', ar: 'حسابك التجريبي' },
  pos: { en: 'Point of sale', ar: 'نقطة البيع' },
  restaurant: { en: 'Your workspace', ar: 'مساحة عملك' },
  management: { en: 'Management overview', ar: 'نظرة عامة للإدارة' },
} as const

const TEXT = {
  add: { en: 'Add', ar: 'إضافة' },
  restaurant: { en: 'Restaurant', ar: 'المطعم' },
  tables: { en: 'Tables', ar: 'الطاولات' },
  available: { en: 'available', ar: 'متاحة' },
  reportDate: { en: 'Report date', ar: 'تاريخ التقرير' },
  runSales: { en: 'Run sales report', ar: 'تشغيل تقرير المبيعات' },
  salesReport: { en: 'Sales report', ar: 'تقرير المبيعات' },
  openInvoice: { en: 'Open invoice', ar: 'فتح الفاتورة' },
  invoice: { en: 'Invoice', ar: 'فاتورة' },
  invoiceLines: { en: 'Invoice lines', ar: 'بنود الفاتورة' },
  skip: { en: 'Skip to content', ar: 'الانتقال إلى المحتوى' },
  scan: { en: 'Scan barcode', ar: 'مسح الباركود' },
  cameraUnavailable: {
    en: 'Camera unavailable on this device. Type the barcode instead.',
    ar: 'الكاميرا غير متاحة على هذا الجهاز. أدخل الباركود بدلاً من ذلك.',
  },
  theme: {
    en: { system: 'System', light: 'Light', dark: 'Dark' },
    ar: { system: 'تلقائي', light: 'فاتح', dark: 'غامق' },
  },
} as const

const SIGN_IN = {
  email: { en: 'Email', ar: 'البريد الإلكتروني' },
  password: { en: 'Password', ar: 'كلمة المرور' },
  submit: { en: 'Sign in', ar: 'تسجيل الدخول' },
  signOut: { en: 'Sign out', ar: 'تسجيل الخروج' },
  switchTo: { en: 'العربية', ar: 'English' },
} as const

function accountSeed(locale: Locale): OnboardingSeed {
  return {
    ...defaultSeed(),
    authenticated: true,
    language: locale,
    landing: 'account',
    tenantId: TENANT_ALPHA.id,
    branchId: TENANT_ALPHA.branchId,
    companies: [{
      id: TENANT_ALPHA.id, name: TENANT_ALPHA.name, role: 'owner',
      branches: [{ id: TENANT_ALPHA.branchId, name: TENANT_ALPHA.branchName }],
    }],
    accounts: [{ email: 'owner@example.test', password: 'Synthetic-Pass-037', language: locale }],
  }
}

function posSeed(locale: Locale): StoreRestaurantSeed {
  return {
    ...defaultSeed(),
    authenticated: true,
    language: locale,
    landing: 'pos',
    tenantId: RETAIL.id,
    branchId: RETAIL.branchId,
    companies: [{
      id: RETAIL.id, name: RETAIL.name, role: 'cashier',
      branches: [{ id: RETAIL.branchId, name: RETAIL.branchName }],
    }],
    accounts: [{ email: 'cashier@example.test', password: STORE_APP_PASSWORD, language: locale }],
    openShift: true,
  }
}

async function openScreen(page: Page, init: string, seed: unknown, locale: Locale, deviceLanguage = DEVICE_LANGUAGE[locale]) {
  await page.addInitScript((value) => { (window as unknown as { __pospaySeed: unknown }).__pospaySeed = value }, seed)
  await page.addInitScript(init)
  await page.addInitScript((language) => {
    Object.defineProperty(navigator, 'language', { configurable: true, get: () => language })
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => [language] })
  }, deviceLanguage)
  await page.goto('/index.html')
}

async function settle(page: Page) {
  await page.evaluate(() => new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  }))
}

type ScreenAudit = {
  lang: string
  dir: string
  wrapperLang: string | null
  wrapperDir: string | null
  bodyDirection: string
  scrollWidth: number
  clientWidth: number
  bodyScrollWidth: number
  scrollX: number
  controls: number
  smallTargets: string[]
  outOfBounds: string[]
  cardsOutOfBounds: string[]
  unnamed: string[]
  headings: Array<{ level: number; text: string }>
  landmarks: { banner: number; main: number; contentinfo: number; namedAside: boolean }
  images: { missingAlt: string[]; broken: string[] }
  arabicDigits: boolean
  tables: { count: number; problems: string[] }
}

async function screenAudit(page: Page, width: number, minTarget: number | null): Promise<ScreenAudit> {
  return page.evaluate(({ vw, min }) => {
    const text = (el: Element) => (el.getAttribute('aria-label') || el.textContent || '').replace(/\s+/g, ' ').trim()
    const describe = (el: Element) => {
      const cls = typeof el.className === 'string' && el.className.trim()
        ? `.${el.className.trim().split(/\s+/).slice(0, 2).join('.')}` : ''
      const role = el.getAttribute('role')
      const r = el.getBoundingClientRect()
      return `${el.tagName.toLowerCase()}${cls}${role ? `[role=${role}]` : ''} "${text(el).slice(0, 40)}" @${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)}`
    }
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect()
      const cs = getComputedStyle(el)
      return r.width > 1 && r.height > 1 && cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0' && cs.pointerEvents !== 'none'
    }
    const accessibleName = (el: Element) => {
      const aria = el.getAttribute('aria-label')
      if (aria && aria.trim()) return aria.trim()
      const labelledBy = el.getAttribute('aria-labelledby')
      if (labelledBy) {
        const t = labelledBy.split(/\s+/).map((id) => document.getElementById(id)?.textContent || '').join(' ').trim()
        if (t) return t
      }
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
        if (el.labels && el.labels.length > 0) {
          const t = Array.from(el.labels).map((label) => label.textContent || '').join(' ').trim()
          if (t) return t
        }
        return ''
      }
      return (el.textContent || '').trim() || el.getAttribute('title') || ''
    }
    const html = document.documentElement
    const wrapper = document.querySelector('#root > div')
    const controls = Array.from(document.querySelectorAll(
      'button, a[href], input, textarea, select, [role="radio"], [role="combobox"], [role="checkbox"], [role="switch"]',
    )).filter(visible)
    const smallTargets: string[] = []
    const outOfBounds: string[] = []
    const unnamed: string[] = []
    for (const el of controls) {
      const r = el.getBoundingClientRect()
      if (min !== null && (r.width < min - 0.5 || r.height < min - 0.5)) smallTargets.push(describe(el))
      if (r.left < -0.5 || r.right > vw + 0.5) outOfBounds.push(describe(el))
      if (!accessibleName(el)) unnamed.push(describe(el))
    }
    const cardsOutOfBounds: string[] = []
    for (const el of Array.from(document.querySelectorAll(
      '.card, .pos-row, .pos-rows, .restaurant-tables, .restaurant-table, .pos-total-row',
    ))) {
      if (!visible(el)) continue
      const r = el.getBoundingClientRect()
      if (r.left < -0.5 || r.right > vw + 0.5) cardsOutOfBounds.push(describe(el))
    }
    const headings = Array.from(document.querySelectorAll('h1, h2, h3, h4, h5, h6'))
      .map((h) => ({ level: Number(h.tagName.slice(1)), text: (h.textContent || '').trim() }))
    const images = Array.from(document.images)
    const tables = Array.from(document.querySelectorAll('table, [role="table"], [role="grid"]'))
    const tableProblems: string[] = []
    for (const table of tables) {
      const headers = table.querySelectorAll('thead th, th, [role="columnheader"]').length
      if (headers === 0) tableProblems.push(`${describe(table)}: no column headers`)
      let host: Element | null = null
      for (let p = table.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
        const overflowX = getComputedStyle(p).overflowX
        if (overflowX === 'auto' || overflowX === 'scroll') { host = p; break }
      }
      const r = table.getBoundingClientRect()
      if (!host && (r.left < -0.5 || r.right > vw + 0.5 || table.scrollWidth > vw + 0.5)) {
        tableProblems.push(`${describe(table)}: overflows ${vw}px without an in-table scroll container`)
      }
      if (host) {
        const hr = host.getBoundingClientRect()
        if (hr.left < -0.5 || hr.right > vw + 0.5) tableProblems.push(`${describe(host)}: scroll host leaves the viewport`)
      }
    }
    window.scrollTo({ left: 500, top: 0 })
    const scrollX = window.scrollX
    window.scrollTo({ left: 0, top: 0 })
    return {
      lang: html.lang,
      dir: html.dir,
      wrapperLang: wrapper?.getAttribute('lang') ?? null,
      wrapperDir: wrapper?.getAttribute('dir') ?? null,
      bodyDirection: getComputedStyle(document.body).direction,
      scrollWidth: html.scrollWidth,
      clientWidth: html.clientWidth,
      bodyScrollWidth: document.body.scrollWidth,
      scrollX,
      controls: controls.length,
      smallTargets,
      outOfBounds,
      cardsOutOfBounds,
      unnamed,
      headings,
      landmarks: {
        banner: document.querySelectorAll('header, [role="banner"]').length,
        main: document.querySelectorAll('main, [role="main"]').length,
        contentinfo: document.querySelectorAll('footer, [role="contentinfo"]').length,
        namedAside: Boolean(document.querySelector('aside')?.getAttribute('aria-label')?.trim()),
      },
      images: {
        missingAlt: images.filter((img) => !img.hasAttribute('alt')).map((img) => img.getAttribute('src') || ''),
        broken: images.filter((img) => !img.complete || img.naturalWidth === 0).map((img) => img.getAttribute('src') || ''),
      },
      arabicDigits: /[\u0660-\u0669\u06F0-\u06F9]/.test(document.querySelector('main')?.textContent || ''),
      tables: { count: tables.length, problems: tableProblems },
    }
  }, { vw: width, min: minTarget })
}

async function assertMatrix(page: Page, name: string, locale: Locale) {
  for (const width of WIDTHS) {
    await test.step(`${locale} ${width}px`, async () => {
      await page.setViewportSize({ width, height: HEIGHT })
      await settle(page)
      const audit = await screenAudit(page, width, width <= 1024 ? MIN_TARGET : null)
      const where = `${name} (${locale}, ${width}px)`
      expect(audit.dir, `${where}: html dir`).toBe(DIRECTION[locale])
      expect(audit.lang, `${where}: html lang`).toBe(locale)
      expect(audit.wrapperDir, `${where}: root wrapper dir`).toBe(DIRECTION[locale])
      expect(audit.wrapperLang, `${where}: root wrapper lang`).toBe(locale)
      expect(audit.bodyDirection, `${where}: body text direction`).toBe(DIRECTION[locale])
      expect(audit.clientWidth, `${where}: viewport width`).toBe(width)
      expect(audit.scrollWidth, `${where}: horizontal page scroll`).toBeLessThanOrEqual(width)
      expect(audit.bodyScrollWidth, `${where}: body scrollWidth`).toBeLessThanOrEqual(width)
      expect(audit.scrollX, `${where}: horizontal scroll position`).toBe(0)
      expect(audit.controls, `${where}: visible controls audited`).toBeGreaterThan(0)
      expect(audit.smallTargets, `${where}: touch targets below ${MIN_TARGET}px`).toEqual([])
      expect(audit.outOfBounds, `${where}: controls outside the viewport`).toEqual([])
      expect(audit.cardsOutOfBounds, `${where}: cards or rows outside the viewport`).toEqual([])
      expect(audit.unnamed, `${where}: controls without an accessible name`).toEqual([])
      expect(audit.images.missingAlt, `${where}: images without alt`).toEqual([])
      expect(audit.images.broken, `${where}: undecoded images`).toEqual([])
      expect(audit.tables.problems, `${where}: tables`).toEqual([])
      expect(audit.arabicDigits, `${where}: Arabic-Indic digits must not appear`).toBe(false)
      const h1 = audit.headings.filter((heading) => heading.level === 1)
      expect(h1, `${where}: single h1`).toHaveLength(1)
      expect(audit.headings[0].level, `${where}: first heading is h1`).toBe(1)
      for (let index = 1; index < audit.headings.length; index++) {
        expect(
          audit.headings[index].level,
          `${where}: skipped heading level before "${audit.headings[index].text}"`,
        ).toBeLessThanOrEqual(audit.headings[index - 1].level + 1)
      }
      expect(audit.landmarks, `${where}: landmarks`).toEqual({ banner: 1, main: 1, contentinfo: 1, namedAside: true })
    })
  }
}

async function signInGeometry(page: Page) {
  return page.evaluate(() => {
    const rect = (selector: string) => {
      const el = document.querySelector(selector)
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width }
    }
    const email = document.querySelector('input[type="email"]')
    return {
      brand: rect('.header-inner > div'),
      controls: rect('.display-controls'),
      emailDirection: email ? getComputedStyle(email).direction : null,
    }
  })
}

async function posTotals(page: Page) {
  return page.evaluate(() => {
    const row = document.querySelector('section[aria-labelledby="pos-cart-heading"] .pos-total-row')
    if (!row) return null
    const [label, money] = Array.from(row.children) as HTMLElement[]
    const lr = label.getBoundingClientRect()
    const mr = money.getBoundingClientRect()
    return {
      labelLeft: lr.left,
      labelRight: lr.right,
      moneyLeft: mr.left,
      moneyRight: mr.right,
      moneyDirAttr: money.getAttribute('dir'),
      moneyDirection: getComputedStyle(money).direction,
      moneyText: (money.textContent || '').trim(),
    }
  })
}

async function tableGeometry(page: Page) {
  return page.evaluate(() => {
    const rect = (el: Element | null) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }
    }
    const group = document.querySelector('.restaurant-tables')
    const card = document.querySelector('section.restaurant')
    return {
      groupLabel: group?.getAttribute('aria-label') ?? null,
      group: rect(group),
      card: rect(card),
      buttons: Array.from(document.querySelectorAll('.restaurant-table')).map((button) => ({
        text: (button.textContent || '').replace(/\s+/g, ' ').trim(),
        pressed: button.getAttribute('aria-pressed'),
        ...rect(button)!,
      })),
    }
  })
}

async function reportRowGeometry(row: Locator) {
  return row.evaluate((li) => {
    const rect = (el: Element | null) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }
    }
    const name = li.querySelector('.pos-item-name')
    const meta = li.querySelector('.pos-item-meta')
    const button = li.querySelector('button')
    const money = li.querySelector('.pos-money')
    return {
      row: rect(li),
      name: rect(name),
      meta: rect(meta),
      action: rect(button),
      nameFont: name ? parseFloat(getComputedStyle(name).fontSize) : null,
      metaFont: meta ? parseFloat(getComputedStyle(meta).fontSize) : null,
      moneyDir: money ? getComputedStyle(money).direction : null,
      moneyText: (money?.textContent || '').trim(),
      text: (li.textContent || '').replace(/\s+/g, ' ').trim(),
    }
  })
}

function insideBox(box: { left: number; right: number; top: number; bottom: number } | null,
  outer: { left: number; right: number; top: number; bottom: number } | null, where: string) {
  expect(box, `${where}: box missing`).not.toBeNull()
  expect(outer, `${where}: outer box missing`).not.toBeNull()
  expect(box!.left, `${where}: left edge`).toBeGreaterThanOrEqual(outer!.left - 0.5)
  expect(box!.right, `${where}: right edge`).toBeLessThanOrEqual(outer!.right + 0.5)
  expect(box!.top, `${where}: top edge`).toBeGreaterThanOrEqual(outer!.top - 0.5)
  expect(box!.bottom, `${where}: bottom edge`).toBeLessThanOrEqual(outer!.bottom + 0.5)
}

test.describe('T042 layout matrix (FR-022, FR-023)', () => {
  for (const locale of LOCALES) {
    test(`sign-in keeps direction, bounds, 44px targets and overflow at every width in ${locale}`, async ({ page }) => {
      await openScreen(page, syntheticBridgeInit, defaultSeed(), locale)
      await expect(page.getByRole('heading', { name: HEADING.signIn[locale] })).toBeVisible()
      await assertMatrix(page, 'sign-in', locale)
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: HEIGHT })
        await settle(page)
        const geometry = await signInGeometry(page)
        const where = `sign-in header (${locale}, ${width}px)`
        expect(geometry.brand, `${where}: brand missing`).not.toBeNull()
        expect(geometry.controls, `${where}: display controls missing`).not.toBeNull()
        expect(geometry.controls!.left, `${where}: controls left`).toBeGreaterThanOrEqual(-0.5)
        expect(geometry.controls!.right, `${where}: controls right`).toBeLessThanOrEqual(width + 0.5)
        // The brand sits at the inline start: left half in LTR, right half in RTL.
        if (DIRECTION[locale] === 'ltr') expect(geometry.brand!.left, `${where}: brand inline start`).toBeLessThan(width / 2)
        else expect(geometry.brand!.right, `${where}: brand inline start`).toBeGreaterThan(width / 2)
        if (width >= 820) {
          // Above the wrap point the controls sit at the inline end, opposite the brand.
          if (DIRECTION[locale] === 'ltr') expect(geometry.brand!.right, `${where}: brand before controls`).toBeLessThanOrEqual(geometry.controls!.left)
          else expect(geometry.controls!.right, `${where}: controls before brand`).toBeLessThanOrEqual(geometry.brand!.left)
        }
        // The email field stays LTR for Latin addresses in both directions.
        expect(geometry.emailDirection, `${where}: email direction`).toBe('ltr')
      }
    })

    test(`account home keeps the layout matrix in ${locale}`, async ({ page }) => {
      await openScreen(page, syntheticBridgeInit, accountSeed(locale), locale)
      await expect(page.getByRole('heading', { name: HEADING.account[locale] })).toBeVisible()
      await assertMatrix(page, 'account home', locale)
    })

    test(`POS register keeps the layout matrix in ${locale}`, async ({ page }) => {
      await openScreen(page, syntheticStoreRestaurantBridgeInit, posSeed(locale), locale)
      await expect(page.getByRole('heading', { name: HEADING.pos[locale] })).toBeVisible()
      await page.locator('.pos-row', { hasText: 'Demo Water' }).getByRole('button', { name: TEXT.add[locale] }).click()
      await expect(page.locator('section[aria-labelledby="pos-cart-heading"] .pos-total-row')).toContainText('KWD 1.500')
      await assertMatrix(page, 'POS register', locale)
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: HEIGHT })
        await settle(page)
        const totals = await posTotals(page)
        const where = `POS total (${locale}, ${width}px)`
        expect(totals, `${where}: total row missing`).not.toBeNull()
        expect(totals!.moneyText, `${where}: KWD total`).toBe('KWD 1.500')
        expect(totals!.moneyDirAttr, `${where}: money dir attribute`).toBe('ltr')
        expect(totals!.moneyDirection, `${where}: money computed direction`).toBe('ltr')
        // Label and money sit at opposite inline ends, mirrored by direction.
        if (DIRECTION[locale] === 'ltr') expect(totals!.labelRight, `${where}: label before money`).toBeLessThanOrEqual(totals!.moneyLeft)
        else expect(totals!.moneyRight, `${where}: money before label`).toBeLessThanOrEqual(totals!.labelLeft)
      }
    })

    test(`restaurant workspace keeps the layout matrix in ${locale}`, async ({ page }) => {
      await openScreen(page, syntheticStoreRestaurantBridgeInit, restaurantAppSeed('waiter', {}, { language: locale }), locale)
      await expect(page.getByRole('heading', { name: HEADING.restaurant[locale] })).toBeVisible()
      await expect(page.getByRole('region', { name: TEXT.restaurant[locale] })).toBeVisible()
      // Choosing the order type opens the menu grid, the widest row surface.
      await page.locator('.restaurant-type').first().click()
      await expect(page.locator('.restaurant-item').first()).toBeVisible()
      await assertMatrix(page, 'restaurant workspace', locale)
    })

    test(`daily management with a report and invoice keeps the layout matrix in ${locale}`, async ({ page }) => {
      await openScreen(page, syntheticManagementBridgeInit, managementSeed('owner', {}, { language: locale }), locale)
      await expect(page.getByRole('heading', { name: HEADING.management[locale] })).toBeVisible()
      await page.getByLabel(TEXT.reportDate[locale]).fill(DAY)
      await page.getByRole('button', { name: TEXT.runSales[locale] }).click()
      const sales = page.getByRole('list', { name: TEXT.salesReport[locale], exact: true })
      const row = sales.getByRole('listitem').filter({ hasText: INVOICE_MAIN_NOURA.invoiceNo })
      await expect(row).toHaveCount(1)
      await row.getByRole('button', { name: TEXT.openInvoice[locale] }).click()
      await expect(page.getByRole('region', { name: `${TEXT.invoice[locale]} ${INVOICE_MAIN_NOURA.invoiceNo}` })).toBeVisible()
      await assertMatrix(page, 'daily management', locale)
    })
  }
})

test.describe('T042 theme (FR-023)', () => {
  for (const locale of LOCALES) {
    test(`theme follows System by default and manual Light and Dark override it in ${locale}`, async ({ page }) => {
      const labels = TEXT.theme[locale]
      const bg = () => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)
      const scheme = () => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)
      const attr = () => page.evaluate(() => document.documentElement.getAttribute('data-theme'))
      const radio = (name: string) => page.getByRole('radio', { name })

      await page.emulateMedia({ colorScheme: 'light' })
      await openScreen(page, syntheticBridgeInit, defaultSeed(), locale)
      await expect(page.getByRole('heading', { name: HEADING.signIn[locale] })).toBeVisible()

      // System is the default: no manual attribute, the device scheme decides.
      await expect(radio(labels.system)).toHaveAttribute('aria-checked', 'true')
      await expect(radio(labels.light)).toHaveAttribute('aria-checked', 'false')
      await expect(radio(labels.dark)).toHaveAttribute('aria-checked', 'false')
      expect(await attr()).toBeNull()
      expect(await scheme()).toBe('light')
      const lightBg = await bg()

      await page.emulateMedia({ colorScheme: 'dark' })
      expect(await attr()).toBeNull()
      expect(await scheme()).toBe('dark')
      const darkBg = await bg()
      expect(darkBg, 'system dark must repaint the page').not.toBe(lightBg)

      // Manual Dark pins the dark palette and marks the choice.
      await radio(labels.dark).click()
      await expect(radio(labels.dark)).toHaveAttribute('aria-checked', 'true')
      await expect(radio(labels.system)).toHaveAttribute('aria-checked', 'false')
      expect(await attr()).toBe('dark')
      expect(await scheme()).toBe('dark')
      expect(await bg()).toBe(darkBg)

      // Manual Light overrides the dark system scheme.
      await radio(labels.light).click()
      await expect(radio(labels.light)).toHaveAttribute('aria-checked', 'true')
      await expect(radio(labels.dark)).toHaveAttribute('aria-checked', 'false')
      expect(await attr()).toBe('light')
      expect(await scheme()).toBe('light')
      expect(await bg()).toBe(lightBg)

      // Back to System: the attribute goes away and the device scheme returns.
      await radio(labels.system).click()
      await expect(radio(labels.system)).toHaveAttribute('aria-checked', 'true')
      await expect(radio(labels.light)).toHaveAttribute('aria-checked', 'false')
      expect(await attr()).toBeNull()
      expect(await scheme()).toBe('dark')
      expect(await bg()).toBe(darkBg)

      await page.emulateMedia({ colorScheme: 'light' })
      expect(await scheme()).toBe('light')
      expect(await bg()).toBe(lightBg)
    })
  }
})

test.describe('T042 locale (FR-022)', () => {
  test('device locale chooses the language before sign-in and Arabic is the fallback', async ({ page }) => {
    await openScreen(page, syntheticBridgeInit, defaultSeed(), 'ar', 'ar-KW')
    await expect(page.getByRole('heading', { name: HEADING.signIn.ar })).toBeVisible()
    expect(await page.locator('html').getAttribute('lang')).toBe('ar')
    expect(await page.locator('html').getAttribute('dir')).toBe('rtl')
    await expect(page.getByRole('radio', { name: 'العربية' })).toHaveAttribute('aria-checked', 'true')

    await page.context().clearCookies()
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'language', { configurable: true, get: () => 'fr-FR' })
      Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['fr-FR'] })
    })
    await page.goto('/index.html')
    await expect(page.getByRole('heading', { name: HEADING.signIn.ar })).toBeVisible()
    expect(await page.locator('html').getAttribute('lang')).toBe('ar')
    expect(await page.locator('html').getAttribute('dir')).toBe('rtl')
  })

  test('the saved account language wins after sign-in and a manual change updates the preference', async ({ page }) => {
    // English device, Arabic saved account language.
    await openScreen(page, syntheticBridgeInit, { ...defaultSeed(), language: 'ar' }, 'en', 'en-US')
    await expect(page.getByRole('heading', { name: HEADING.signIn.en })).toBeVisible()
    await page.getByLabel(SIGN_IN.email.en).fill('owner@example.test')
    await page.getByLabel(SIGN_IN.password.en, { exact: true }).fill('Synthetic-Pass-037')
    await page.getByRole('button', { name: SIGN_IN.submit.en }).click()
    await expect(page.getByRole('heading', { name: HEADING.account.ar })).toBeVisible()
    expect(await page.locator('html').getAttribute('lang')).toBe('ar')
    expect(await page.locator('html').getAttribute('dir')).toBe('rtl')

    // Manual switch writes the saved preference and flips direction at once.
    await page.getByRole('radio', { name: 'English' }).click()
    await expect(page.getByRole('heading', { name: HEADING.account.en })).toBeVisible()
    expect(await page.locator('html').getAttribute('lang')).toBe('en')
    expect(await page.locator('html').getAttribute('dir')).toBe('ltr')
    const calls = await page.evaluate(() => (window as unknown as {
      __pospayState: { calls: Array<{ action: string; input: Record<string, unknown> }> }
    }).__pospayState.calls)
    expect(calls.filter((call) => call.action === 'preferences')).toEqual([
      { action: 'preferences', input: { language: 'en' } },
    ])

    // Signing out restores the device language for the next person.
    await page.getByRole('button', { name: SIGN_IN.signOut.en }).click()
    await expect(page.getByRole('heading', { name: HEADING.signIn.en })).toBeVisible()
    expect(await page.locator('html').getAttribute('lang')).toBe('en')
    expect(await page.locator('html').getAttribute('dir')).toBe('ltr')
  })

  test('an Arabic device with an English saved account switches to English and back', async ({ page }) => {
    await openScreen(page, syntheticBridgeInit, { ...defaultSeed(), language: 'en' }, 'ar', 'ar-KW')
    await expect(page.getByRole('heading', { name: HEADING.signIn.ar })).toBeVisible()
    await page.getByLabel(SIGN_IN.email.ar).fill('owner@example.test')
    await page.getByLabel(SIGN_IN.password.ar).fill('Synthetic-Pass-037')
    await page.getByRole('button', { name: SIGN_IN.submit.ar }).click()
    await expect(page.getByRole('heading', { name: HEADING.account.en })).toBeVisible()
    expect(await page.locator('html').getAttribute('dir')).toBe('ltr')

    await page.getByRole('radio', { name: 'العربية' }).click()
    await expect(page.getByRole('heading', { name: HEADING.account.ar })).toBeVisible()
    expect(await page.locator('html').getAttribute('lang')).toBe('ar')
    expect(await page.locator('html').getAttribute('dir')).toBe('rtl')
    const calls = await page.evaluate(() => (window as unknown as {
      __pospayState: { calls: Array<{ action: string; input: Record<string, unknown> }> }
    }).__pospayState.calls)
    expect(calls.filter((call) => call.action === 'preferences')).toEqual([
      { action: 'preferences', input: { language: 'ar' } },
    ])

    await page.getByRole('button', { name: SIGN_IN.signOut.ar }).click()
    await expect(page.getByRole('heading', { name: HEADING.signIn.ar })).toBeVisible()
    expect(await page.locator('html').getAttribute('dir')).toBe('rtl')
  })
})

test.describe('T042 tables (FR-023)', () => {
  for (const locale of LOCALES) {
    test(`the restaurant table map keeps every table in bounds with 44px targets in ${locale}`, async ({ page }) => {
      await openScreen(page, syntheticStoreRestaurantBridgeInit, restaurantAppSeed('waiter', {}, { language: locale }), locale)
      await expect(page.getByRole('region', { name: TEXT.restaurant[locale] })).toBeVisible()
      const group = page.getByRole('group', { name: TEXT.tables[locale] })
      await expect(group).toBeVisible()
      await expect(group.getByRole('button')).toHaveCount(2)
      const t1 = group.getByRole('button', { name: /^T1\b/ })
      const t2 = group.getByRole('button', { name: /^T2\b/ })
      await expect(t1).toContainText(TEXT.available[locale])
      await expect(t2).toContainText(TEXT.available[locale])

      for (const width of WIDTHS) {
        await test.step(`${locale} ${width}px`, async () => {
          await page.setViewportSize({ width, height: HEIGHT })
          await settle(page)
          const geometry = await tableGeometry(page)
          const where = `table map (${locale}, ${width}px)`
          expect(geometry.groupLabel, `${where}: group label`).toBe(TEXT.tables[locale])
          expect(geometry.buttons, `${where}: table count`).toHaveLength(2)
          expect(geometry.group, `${where}: group missing`).not.toBeNull()
          expect(geometry.card, `${where}: card missing`).not.toBeNull()
          // Every table button stays inside the card and the viewport, never clipped.
          insideBox(geometry.group, geometry.card, `${where}: group inside card`)
          insideBox(geometry.group, { left: 0, right: width, top: -100000, bottom: 100000 }, `${where}: group inside viewport`)
          for (const button of geometry.buttons) {
            expect(button.width, `${where}: ${button.text} width`).toBeGreaterThanOrEqual(MIN_TARGET - 0.5)
            expect(button.height, `${where}: ${button.text} height`).toBeGreaterThanOrEqual(MIN_TARGET - 0.5)
            insideBox(button, geometry.group, `${where}: ${button.text} inside group`)
            insideBox(button, { left: 0, right: width, top: -100000, bottom: 100000 }, `${where}: ${button.text} inside viewport`)
          }
          // DOM order flows with the reading direction.
          if (DIRECTION[locale] === 'ltr') expect(geometry.buttons[0].left, `${where}: T1 before T2`).toBeLessThan(geometry.buttons[1].left)
          else expect(geometry.buttons[0].left, `${where}: T1 after T2`).toBeGreaterThan(geometry.buttons[1].left)
          expect(await page.evaluate(() => document.documentElement.scrollWidth), `${where}: page scrollWidth`).toBeLessThanOrEqual(width)
        })
      }

      // Tapping a table claims it and tapping again releases it.
      await page.setViewportSize({ width: 390, height: HEIGHT })
      await expect(t1).toHaveAttribute('aria-pressed', 'false')
      await t1.click()
      await expect(t1).toHaveAttribute('aria-pressed', 'true')
      await t1.click()
      await expect(t1).toHaveAttribute('aria-pressed', 'false')
    })

    test(`report and invoice rows keep every field with smaller secondary text in ${locale}`, async ({ page }) => {
      await openScreen(page, syntheticManagementBridgeInit, managementSeed('owner', {}, { language: locale }), locale)
      await expect(page.getByRole('heading', { name: HEADING.management[locale] })).toBeVisible()
      await page.setViewportSize({ width: 390, height: HEIGHT })
      await page.getByLabel(TEXT.reportDate[locale]).fill(DAY)
      await page.getByRole('button', { name: TEXT.runSales[locale] }).click()
      const sales = page.getByRole('list', { name: TEXT.salesReport[locale], exact: true })
      const row = sales.getByRole('listitem').filter({ hasText: INVOICE_MAIN_NOURA.invoiceNo })
      await expect(row).toHaveCount(1)

      for (const width of WIDTHS) {
        await test.step(`${locale} ${width}px`, async () => {
          await page.setViewportSize({ width, height: HEIGHT })
          await settle(page)
          const geometry = await reportRowGeometry(row)
          const where = `sales report row (${locale}, ${width}px)`
          // Every column of the row stays present, none is hidden at a narrow width.
          expect(geometry.text, `${where}: invoice number`).toContain(INVOICE_MAIN_NOURA.invoiceNo)
          expect(geometry.text, `${where}: customer`).toContain('Noura Al-Sabah')
          expect(geometry.text, `${where}: branch`).toContain('Main Branch')
          expect(geometry.text, `${where}: date`).toContain(DAY)
          expect(geometry.moneyText, `${where}: total`).toBe('KWD 5.000')
          expect(geometry.moneyDir, `${where}: money direction`).toBe('ltr')
          insideBox(geometry.row, { left: 0, right: width, top: -100000, bottom: 100000 }, `${where}: row inside viewport`)
          insideBox(geometry.name, geometry.row, `${where}: name inside row`)
          insideBox(geometry.meta, geometry.row, `${where}: meta inside row`)
          insideBox(geometry.action, geometry.row, `${where}: action inside row`)
          insideBox(geometry.meta, { left: 0, right: width, top: -100000, bottom: 100000 }, `${where}: meta inside viewport`)
          insideBox(geometry.action, { left: 0, right: width, top: -100000, bottom: 100000 }, `${where}: action inside viewport`)
          // Secondary text is smaller than the primary name so the row fits a phone.
          expect(geometry.metaFont, `${where}: meta font`).toBeLessThan(geometry.nameFont!)
          expect(await page.evaluate(() => document.documentElement.scrollWidth), `${where}: page scrollWidth`).toBeLessThanOrEqual(width)
        })
      }

      // The invoice panel's lines list keeps name, quantity x price and subtotal at phone width.
      await page.setViewportSize({ width: 390, height: HEIGHT })
      await row.getByRole('button', { name: TEXT.openInvoice[locale] }).click()
      const invoice = page.getByRole('region', { name: `${TEXT.invoice[locale]} ${INVOICE_MAIN_NOURA.invoiceNo}` })
      await expect(invoice).toBeVisible()
      const lines = invoice.getByRole('list', { name: TEXT.invoiceLines[locale], exact: true })
      const coffee = lines.getByRole('listitem').filter({ hasText: 'Arabic Coffee' })
      await expect(coffee).toContainText('1 × KWD 2.500')
      await expect(coffee).toContainText('KWD 2.500')
      const lineGeometry = await coffee.evaluate((li) => {
        const r = li.getBoundingClientRect()
        const row = li.closest('.services-panel')?.getBoundingClientRect()
        return {
          line: { left: r.left, right: r.right, top: r.top, bottom: r.bottom },
          panel: row ? { left: row.left, right: row.right, top: row.top, bottom: row.bottom } : null,
        }
      })
      insideBox(lineGeometry.line, lineGeometry.panel, `invoice line (${locale}, 390px): inside panel`)
      insideBox(lineGeometry.line, { left: 0, right: 390, top: -100000, bottom: 100000 }, `invoice line (${locale}, 390px): inside viewport`)
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `invoice (${locale}, 390px): page scrollWidth`).toBeLessThanOrEqual(390)
    })
  }
})

test.describe('T042 accessibility', () => {
  test('the skip link is first, visible on focus and moves focus into the main content', async ({ page }) => {
    await openScreen(page, syntheticBridgeInit, defaultSeed(), 'en')
    await expect(page.getByRole('heading', { name: HEADING.signIn.en })).toBeVisible()
    const first = await page.evaluate(() => {
      const focusable = Array.from(document.querySelectorAll('a[href], button, input, select, textarea, [tabindex]'))
        .filter((el) => (el as HTMLElement).tabIndex >= 0)
      const el = focusable[0]
      return { tag: el?.tagName ?? null, className: el?.className ?? null, href: el?.getAttribute('href') ?? null }
    })
    expect(first.tag).toBe('A')
    expect(first.className).toContain('skip-link')
    expect(first.href).toBe('#main')

    const skip = page.locator('a.skip-link')
    await expect(skip).toHaveAccessibleName(TEXT.skip.en)
    await skip.focus()
    const box = await skip.boundingBox()
    expect(box, 'focused skip link must be visible').not.toBeNull()
    expect(box!.height).toBeGreaterThanOrEqual(MIN_TARGET - 0.5)
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(390)
    expect(await skip.evaluate((el) => getComputedStyle(el).clipPath)).toBe('none')

    await page.keyboard.press('Enter')
    await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe('main')
    expect(await page.evaluate(() => location.hash)).toBe('#main')
  })

  test('keyboard focus shows a visible outline on fields, choices and buttons', async ({ page }) => {
    await openScreen(page, syntheticBridgeInit, defaultSeed(), 'en')
    await expect(page.getByRole('heading', { name: HEADING.signIn.en })).toBeVisible()
    const outlineOf = (selector: string) => page.evaluate((sel) => {
      const el = document.querySelector(sel)
      if (!el) return null
      const cs = getComputedStyle(el)
      return { style: cs.outlineStyle, width: parseFloat(cs.outlineWidth) || 0 }
    }, selector)

    // The app focuses main on first paint; Tab reaches the first field inside main.
    await page.evaluate(() => document.getElementById('main')?.focus())
    await page.keyboard.press('Tab')
    expect(await page.evaluate(() => (document.activeElement as HTMLInputElement | null)?.type)).toBe('email')
    const emailOutline = await outlineOf('input[type="email"]:focus-visible')
    expect(emailOutline, 'email focus outline').not.toBeNull()
    expect(emailOutline!.style).toBe('solid')
    expect(emailOutline!.width).toBeGreaterThanOrEqual(2)

    // The password field's ring is drawn on its group wrapper.
    await page.keyboard.press('Tab')
    expect(await page.evaluate(() => (document.activeElement as HTMLInputElement | null)?.type)).toBe('password')
    const groupOutline = await page.evaluate(() => {
      const group = document.activeElement?.closest('.text-group')
      if (!group) return null
      const cs = getComputedStyle(group)
      return { style: cs.outlineStyle, width: parseFloat(cs.outlineWidth) || 0 }
    })
    expect(groupOutline, 'password group focus outline').not.toBeNull()
    expect(groupOutline!.style).toBe('solid')
    expect(groupOutline!.width).toBeGreaterThanOrEqual(2)

    const radio = page.getByRole('radio', { name: 'English' })
    await radio.focus()
    const radioOutline = await page.evaluate(() => {
      const cs = getComputedStyle(document.activeElement!)
      return { style: cs.outlineStyle, width: parseFloat(cs.outlineWidth) || 0 }
    })
    expect(radioOutline.style).toBe('solid')
    expect(radioOutline.width).toBeGreaterThanOrEqual(2)

    await page.getByRole('button', { name: SIGN_IN.submit.en }).focus()
    const buttonOutline = await page.evaluate(() => {
      const cs = getComputedStyle(document.activeElement!)
      return { style: cs.outlineStyle, width: parseFloat(cs.outlineWidth) || 0 }
    })
    expect(buttonOutline.style).toBe('solid')
    expect(buttonOutline.width).toBeGreaterThanOrEqual(2)
  })

  for (const locale of LOCALES) {
    test(`a camera failure is announced as an alert with the translated message in ${locale}`, async ({ page }) => {
      await openScreen(page, syntheticStoreRestaurantBridgeInit, posSeed(locale), locale)
      await expect(page.getByRole('heading', { name: HEADING.pos[locale] })).toBeVisible()
      await page.getByRole('button', { name: TEXT.scan[locale] }).click()
      await expect(page.getByRole('alert')).toContainText(TEXT.cameraUnavailable[locale])
    })
  }
})
