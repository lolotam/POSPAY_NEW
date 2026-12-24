import { test, expect, type Locator, type Page } from '@playwright/test'
import { existsSync, readFileSync } from 'node:fs'
import bwip from 'bwip-js/node'
import { loginAsTestUser, tenantUrl, TEST_TENANT } from '../../fixtures/auth'
import en from '../../../messages/en/staff.json'
import ar from '../../../messages/ar/staff.json'
import navEn from '../../../messages/en/nav.json'
import navAr from '../../../messages/ar/nav.json'

// Run against the local production webpack build after the ownership check.
// All attendance traffic below is synthetic. Real camera timing stays a device gate.
const origin = process.env.TEST_BASE_URL ?? 'http://localhost:3000'
const branch = { id: 'store', name: 'Dubai', nameAr: null, code: 'DXB' }
const branchText = 'Dubai \u00b7 DXB'
const token = 'AQ1.synthetic.browser'
const employee = { id: 'employee', fullName: 'Test Employee' }
const calendar = { localDate: '2026-12-13', localTime: '00:05:00.000', timeZone: 'Asia/Dubai' }
const serverNow = '2026-12-12T20:05:00.000Z'
const person = '/api/my/attendance'
const correction = '/api/attendance/manager-correction'
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

async function loginAndTrackDecoder(page: Page) {
  const statsFile = '.next/attendance-stats.json'
  const reason = 'requires the production webpack build with ATTENDANCE_BUNDLE_STATS=1'
  const hasStats = existsSync(statsFile)

  // Capture eager requests during login too, before we can inspect the running server.
  const scripts = new Set<string>()
  let hotReload = false
  page.on('websocket', socket => {
    if (new URL(socket.url()).pathname.endsWith('/_next/webpack-hmr')) hotReload = true
  })
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.endsWith('.js')) scripts.add(path)
  })
  await loginAsTestUser(page)
  const dev = hotReload || await page.locator('nextjs-portal, script[src*="/_next/static/development/"]').count() > 0
  if (!hasStats || dev) {
    test.info().annotations.push({ type: 'decoder network assertions skipped', description: reason })
    return null
  }

  const stats: { chunks: { id: number; files: string[] }[]; modules: {
    name: string; chunks: number[]
  }[] } = JSON.parse(readFileSync(statsFile, 'utf8'))
  const ids = new Set(stats.modules.filter(m => /[\\/]jsqr[\\/]/.test(m.name)).flatMap(m => m.chunks))
  const paths = stats.chunks.filter(c => ids.has(c.id)).flatMap(c => c.files).filter(f => f.endsWith('.js'))
  expect(paths.length).toBeGreaterThan(0)
  return () => [...scripts].filter(path => paths.some(file => path.endsWith('/' + file)))
}

async function checkLayout(page: Page, root: Locator, width: number, dir: string) {
  await expect(root).toBeVisible()
  expect(await root.evaluate(node => getComputedStyle(node).direction)).toBe(dir)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  if (width < 1024) {
    const small = await root.locator('button:visible, a:visible, input:visible, textarea:visible').evaluateAll(nodes =>
      nodes.filter(node => {
        const rect = node.getBoundingClientRect()
        return rect.width < 44 || rect.height < 44
      }).map(node => node.textContent))
    expect(small).toEqual([])
  }
}

async function camera(page: Page, mode: 'native' | 'fallback' | 'denied') {
  const png = await bwip.toBuffer({ bcid: 'qrcode', text: token, scale: 6, paddingwidth: 8, paddingheight: 8, backgroundcolor: 'FFFFFF' })
  await page.addInitScript(({ mode, png, token }) => {
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {
      getUserMedia: async () => {
        if (mode === 'denied') throw new DOMException('Denied', 'NotAllowedError')
        const img = new Image()
        img.src = 'data:image/png;base64,' + png
        await img.decode()
        const canvas = document.createElement('canvas')
        canvas.width = img.width
        canvas.height = img.height
        const stream = canvas.captureStream(15)
        const context = canvas.getContext('2d')!
        const timer = setInterval(() => {
          if (!stream.active) clearInterval(timer)
          else context.drawImage(img, 0, 0)
        }, 60)
        return stream
      },
    } })
    Object.defineProperty(window, 'BarcodeDetector', { configurable: true, value: mode === 'native' ? class {
      static async getSupportedFormats() { return ['qr_code'] }
      async detect() { return [{ rawValue: token }] }
    } : undefined })
  }, { mode, png: png.toString('base64'), token })
}

test.use({ trace: 'off', screenshot: 'off', video: 'off', serviceWorkers: 'block' })

test.beforeEach(async ({ page }) => {
  if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test(origin) || !TEST_TENANT.slug.includes('e2e')) {
    throw new Error('Use an isolated local E2E tenant')
  }
  await page.route('**/api/my/attendance/navigation', route => route.fulfill({
    json: { personal: true, display: true, correction: true },
  }))
  await page.route('**' + person, route => route.fulfill({
    json: { status: 'clocked_out', allowedActions: ['clock_in'], eligibleBranches: [branch] },
  }))
})

for (const locale of ['en', 'ar'] as const) {
  const t = (locale === 'en' ? en : ar).attendance
  const labels = (locale === 'en' ? navEn : navAr).labels
  const dir = locale === 'en' ? 'ltr' : 'rtl'
  for (const width of [390, 820, 1024, 1440]) {
    test(`responsive ${locale} ${width}: status, assistance, correction, setup and private display`, async ({ page }) => {
      test.setTimeout(150000)
      await page.setViewportSize({ width, height: 900 })
      const hits = await loginAndTrackDecoder(page)
      await page.context().addCookies([{ name: 'pp_locale', value: locale, url: origin }])
      await page.goto(tenantUrl('/dashboard'))
      await button(page, labels.attendance).click()
      const panel = page.locator('[data-slot="collapsible-panel"]').filter({ hasText: t.title })
      await checkLayout(page, panel, width, dir)
      await camera(page, 'denied')
      let punches = 0
      await page.route('**/api/attendance/clock', route => { punches++; return route.abort() })
      await page.goto(tenantUrl('/attendance'))
      const section = page.locator('section').filter({ has: page.locator('h1') }).last()
      await button(page, branchText).click()
      await checkLayout(page, section, width, dir)
      await button(page, t.clock_in).click()
      await expect(section.getByText(t.denied)).toBeVisible()
      await expect(section.locator('input,textarea')).toHaveCount(0)
      await checkLayout(page, section, width, dir)
      expect(punches).toBe(0)

      let saved = false
      await page.route('**' + correction + '**', route => {
        const request = route.request()
        const query = new URL(request.url()).searchParams
        if (request.method() === 'POST') {
          expect(request.postDataJSON()).toEqual({
            action: 'clock_in', employeeUserId: employee.id, branchId: branch.id, reason: 'Missed scan',
          })
          saved = true
          return route.fulfill({ json: { action: 'clock_in', occurredAt: serverNow, recordedAt: serverNow, ...calendar } })
        }
        return route.fulfill({ json: query.has('employeeUserId') ? {
          businessDate: calendar.localDate, timeZone: calendar.timeZone, serverNow,
          allowedActions: [saved ? 'clock_out' : 'clock_in'], expectedAttendanceId: saved ? 'open' : null,
        } : query.has('branchId') ? { employees: [employee] } : { branches: [branch] } })
      })
      await page.goto(tenantUrl('/attendance/manager-correction'))
      await button(page, branchText).click()
      await button(page, employee.fullName).click()
      await expect(section.getByText(/Asia\/Dubai/)).toBeVisible()
      await button(page, t.clock_in).click()
      await expect(button(page, t.confirmCorrection)).toBeDisabled()
      await section.getByRole('textbox').fill('Missed scan')
      await checkLayout(page, section, width, dir)
      await button(page, t.confirmCorrection).click()
      await expect(section.getByText(t.success, { exact: false })).toBeVisible()
      await checkLayout(page, section, width, dir)
      expect(saved).toBe(true)
      await page.route('**' + person, route => route.fulfill({ json: {
        status: 'clocked_in', openAttendance: { id: 'open', branch }, allowedActions: ['clock_out'],
        latestAction: { action: 'clock_in', branchName: branch.name, branchCode: branch.code, ...calendar },
      } }))
      await page.goto(tenantUrl('/attendance'))
      await expect(button(page, t.clock_out)).toBeVisible()
      await expect(section.getByText(/Asia\/Dubai/)).toBeVisible()
      await expect(section).not.toContainText('Missed scan')

      await page.route('**' + correction + '**', route => route.fulfill({ status: 403, json: { code: 'CORRECTION_FORBIDDEN' } }))
      await page.goto(tenantUrl('/attendance/manager-correction'))
      await expect(section.getByText(t.forbidden)).toBeVisible()
      await expect(section.getByRole('textbox')).toHaveCount(0)

      await page.route('**/api/attendance/settings', route => route.fulfill({ json: {
        tenantDefaultSeconds: 30, canEditTenantDefault: true, allowedSeconds: [30, 45, 60],
        branches: [{ ...branch, overrideSeconds: null, effectiveSeconds: 30 }],
      } }))
      await page.route('**/api/attendance/display-token', route => route.fulfill({ json: {
        token, branch, serverNow, window: { seconds: 30, end: '2026-12-12T20:05:30Z' },
      } }))
      await page.goto(tenantUrl('/attendance/display'))
      await button(page, branchText).click()
      await checkLayout(page, page.locator('main'), width, dir)
      await button(page, t.present).click()
      await expect(page.locator('[data-agent-hidden] canvas')).toBeVisible()
      const presentation = page.locator('main:has([data-agent-hidden] canvas)')
      await expect(page.locator('body :is(nav,aside,textarea):not(nextjs-portal *)')).toHaveCount(0)
      await expect(page.locator('body')).not.toContainText(token)
      await expect(page.locator('body')).not.toContainText(employee.fullName)
      await checkLayout(page, presentation, width, dir)
      if (hits) expect(hits()).toEqual([])
    })
  }
}

for (const mode of ['native', 'fallback'] as const) {
  test(`${mode} camera, interrupted submission and exact recovery`, async ({ page }) => {
    test.setTimeout(90000)
    const hits = await loginAndTrackDecoder(page)
    await page.context().addCookies([{ name: 'pp_locale', value: 'en', url: origin }])
    const pageOrigin = new URL(page.url()).origin
    await page.context().grantPermissions(['geolocation'], { origin: pageOrigin })
    await page.context().setGeolocation({ latitude: 25.2048, longitude: 55.2708, accuracy: 10 })
    await camera(page, mode)
    const action = mode === 'fallback' ? 'clock_out' : 'clock_in'
    if (action === 'clock_out') {
      await page.route('**' + person, route => route.fulfill({ json: {
        status: 'clocked_in', openAttendance: { id: 'open', branch }, allowedActions: ['clock_out'],
      } }))
    }
    const writes: { key: string; body: string | null }[] = []
    await page.route('**/api/attendance/clock', route => {
      const req = route.request()
      writes.push({ key: req.headers()['idempotency-key'], body: req.postData() })
      if (writes.length === 1) return route.abort()
      return route.fulfill({ headers: { 'Idempotent-Replay': 'true' }, json: { branch, action, ...calendar } })
    })
    await page.goto(tenantUrl('/attendance'))
    await button(page, branchText).click()
    if (hits) expect(hits()).toEqual([])
    await button(page, en.attendance[action]).click()
    await button(page, en.attendance.retrySame).click()
    await expect(page.getByText(en.attendance.recovered, { exact: false })).toBeVisible()
    expect(writes).toHaveLength(2)
    expect(writes[0].key).toBeTruthy()
    expect(writes[1].key).toBe(writes[0].key)
    const { reading, ...intent } = JSON.parse(writes[0].body!)
    const replay = JSON.parse(writes[1].body!)
    expect(reading).toEqual(expect.any(Object))
    expect(reading).toMatchObject({ latitude: 25.2048, longitude: 55.2708, accuracyM: 10, observedAt: expect.any(String) })
    expect(intent).toEqual({
      token, branchId: branch.id, action, ...(action === 'clock_out' && { expectedAttendanceId: 'open' }),
    })
    expect(replay).not.toHaveProperty('reading')
    expect(replay).toEqual(intent)
    if (hits) expect(hits().length > 0).toBe(mode === 'fallback')
  })
}
