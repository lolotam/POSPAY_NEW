// Sidebar navigation timing of the company dashboard on a LOCAL build.
// Used for docs/pospay/PERFORMANCE_AUDIT.md sections 2.2-2.4.
//
// Never point it at production: it signs in. Run it against a local production
// build (`npm run build` then `node server.js`) and a throwaway database with a
// seeded company. Credentials come from the environment only.
//
//   PERF_EMAIL=... PERF_PASSWORD=... PERF_ROUTES=/c/<slug>/stock,/c/<slug>/items \
//     node scripts/perf/navigation.mjs http://<slug>.localhost:3000 254 prod-lat254 3 3
//
// Arguments: base URL, added latency in ms (CDP), label, browser contexts, cycles.
// The result is written to PERF_OUT (default: ./perf-results/result-<label>.json).
import { chromium } from '@playwright/test'
import path from 'node:path'
import fs from 'node:fs'

const [, , BASE = 'http://perf.localhost:3471', LAT = '0', LABEL = 'run', CTX = '3', CYCLES = '3'] = process.argv
const latency = Number(LAT)

// Local hosts only: the script signs in, so it refuses any other host before a
// browser starts, and the browser below aborts every request to another host.
const isLocalHost = (hostname) =>
  hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]' || hostname.endsWith('.localhost')
if (!isLocalHost(new URL(BASE).hostname)) {
  throw new Error(`navigation.mjs runs against a local build only; refusing ${BASE}`)
}
const EMAIL = process.env.PERF_EMAIL
const PASSWORD = process.env.PERF_PASSWORD
const SLUG = process.env.PERF_SLUG || 'perf'
const PREFIX = `/c/${SLUG}`

function pct(arr, p) {
  if (!arr.length) return null
  const s = [...arr].sort((a, b) => a - b)
  const i = Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)
  return Math.round(s[Math.max(0, i)])
}
function med(arr) { return pct(arr, 50) }

async function newSession(browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  await context.route((url) => !isLocalHost(url.hostname), (route) => route.abort())
  // Local prod build only: the cookie domain is fixed to the production domain, so
  // the Domain attribute of auth cookies is dropped for the local host.
  await context.route('**/api/auth/**', async (route) => {
    const rq = route.request(); const u = new URL(rq.url()); const host = u.host; u.hostname = '127.0.0.1'
    const resp = await route.fetch({ url: u.toString(), headers: { ...rq.headers(), host, 'x-forwarded-host': host }, maxRedirects: 0 })
    const headers = {}
    const cookies = []
    for (const h of resp.headersArray()) {
      if (h.name.toLowerCase() === 'set-cookie') cookies.push(h.value.replace(/;\s*Domain=[^;]*/i, ''))
      else headers[h.name] = h.value
    }
    if (cookies.length) headers['set-cookie'] = cookies.join('\n')
    await route.fulfill({ response: resp, headers })
  })
  const page = await context.newPage()
  const cdp = await context.newCDPSession(page)
  await cdp.send('Network.enable')
  if (latency > 0) {
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false, latency, downloadThroughput: -1, uploadThroughput: -1,
    })
  }
  // Request ledger
  const ledger = []
  page.on('request', (r) => {
    const hh = r.headers(); ledger.push({ r, url: r.url(), start: Date.now(), end: null, rsc: hh['rsc'] === '1', prefetch: !!(hh['next-router-prefetch'] || hh['next-router-segment-prefetch']), type: r.resourceType(), method: r.method() })
  })
  const finish = (r) => { const e = ledger.find((x) => x.r === r && x.end === null); if (e) e.end = Date.now() }
  page.on('requestfinished', finish)
  page.on('requestfailed', finish)
  return { context, page, ledger }
}

async function login(page) {
  const t0 = Date.now()
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' })
  await page.fill('input[name="email"]', EMAIL)
  await page.fill('input[name="password"]', PASSWORD)
  await page.click('button[type="submit"]')
  await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 60000 })
  await page.waitForLoadState('networkidle', { timeout: 60000 }).catch(() => {})
  return Date.now() - t0
}

async function waitIdle(ledger, since, quietMs = 500, maxMs = 20000) {
  const deadline = Date.now() + maxMs
  let lastBusy = Date.now()
  while (Date.now() < deadline) {
    const pending = ledger.filter((e) => e.start >= since && e.end === null && !e.prefetch && e.type !== 'websocket' && e.type !== 'eventsource')
    if (pending.length) lastBusy = Date.now()
    if (Date.now() - lastBusy >= quietMs) return
    await new Promise((r) => setTimeout(r, 25))
  }
}

async function navigate(page, ledger, href) {
  await page.evaluate(() => { window.__perfMarker = window.__perfMarker || Math.random() })
  const marker = await page.evaluate(() => window.__perfMarker)
  const target = new URL(href, BASE).pathname.replace(/^\/c\/[^/]+/, '') || '/'
  const link = page.locator(`a[href="${href}"]:visible`).first()
  const since = Date.now()
  await link.click()
  // URL commit = first visible response of the router
  await page.waitForFunction((p) => location.pathname === p, target, { timeout: 30000, polling: 10 })
  const tUrl = Date.now() - since
  await waitIdle(ledger, since)
  const mine = ledger.filter((e) => e.start >= since && e.type !== 'websocket')
  const work = mine.filter((e) => !e.prefetch)
  const lastEnd = Math.max(...work.map((e) => e.end || since), since)
  const tReady = lastEnd - since
  const survived = (await page.evaluate(() => window.__perfMarker)) === marker
  const api = mine.filter((e) => new URL(e.url).pathname.startsWith('/api/'))
  return {
    href, tUrl, tReady, survived,
    docs: mine.filter((e) => e.type === 'document').length,
    rsc: mine.filter((e) => e.rsc && !e.prefetch).length, prefetch: mine.filter((e) => e.prefetch).length,
    js: mine.filter((e) => e.type === 'script').length,
    api: api.length,
    apiPaths: api.map((e) => new URL(e.url).pathname + ' ' + ((e.end || 0) - e.start) + 'ms'),
  }
}

;(async () => {
  if (!EMAIL || !PASSWORD) throw new Error('PERF_EMAIL and PERF_PASSWORD must be set')
  const browser = await chromium.launch({ headless: true })
  const first = [], repeat = [], logins = []
  let routes = null
  for (let c = 0; c < Number(CTX); c++) {
    const { context, page, ledger } = await newSession(browser)
    logins.push(await login(page))
    if (!routes) {
      routes = (process.env.PERF_ROUTES || ['stock', 'items', 'selling', 'customers', 'sales', 'buying', 'accounting', 'reports', 'dashboard'].map((r) => `${PREFIX}/${r}`).join(',')).split(',')
      console.log('routes', routes)
    }
    for (let cy = 0; cy <= Number(CYCLES); cy++) {
      for (const href of routes) {
        const cur = new URL(page.url()).pathname
        if (PREFIX + cur === href) continue
        try {
          if (!(await page.locator(`a[href="${href}"]:visible`).count())) {
            await page.locator(`a[href="${PREFIX}/dashboard"]:visible`).first().click()
            await page.waitForFunction(() => location.pathname === '/dashboard', null, { timeout: 30000 })
            await waitIdle(ledger, Date.now())
          }
          const m = await navigate(page, ledger, href)
          ;(cy === 0 ? first : repeat).push(m)
        } catch (e) { console.log('nav fail', href, e.message.split('\n')[0]) }
      }
    }
    await context.close()
  }
  await browser.close()
  const summarize = (arr) => ({
    n: arr.length,
    url_med: med(arr.map((m) => m.tUrl)), url_p95: pct(arr.map((m) => m.tUrl), 95),
    ready_med: med(arr.map((m) => m.tReady)), ready_p95: pct(arr.map((m) => m.tReady), 95),
    api_med: med(arr.map((m) => m.api)), rsc_med: med(arr.map((m) => m.rsc)), prefetch_med: med(arr.map((m) => m.prefetch)), js_med: med(arr.map((m) => m.js)),
    docs_total: arr.reduce((s, m) => s + m.docs, 0), shell_survived: arr.every((m) => m.survived),
  })
  const perRoute = {}
  for (const m of [...first, ...repeat]) {
    perRoute[m.href] = perRoute[m.href] || { first: [], repeat: [] }
    perRoute[m.href][first.includes(m) ? 'first' : 'repeat'].push(m)
  }
  const out = {
    label: LABEL, base: BASE, latency, when: new Date().toISOString(),
    login_med: med(logins), first: summarize(first), repeat: summarize(repeat),
    perRoute: Object.fromEntries(Object.entries(perRoute).map(([k, v]) => [k, { first: summarize(v.first), repeat: summarize(v.repeat), sampleApi: (v.repeat[0] || v.first[0] || {}).apiPaths }])),
  }
  const outDir = process.env.PERF_OUT || path.join(process.cwd(), 'perf-results')
  fs.mkdirSync(outDir, { recursive: true })
  fs.writeFileSync(path.join(outDir, `result-${LABEL}.json`), JSON.stringify(out, null, 2))
  console.log(JSON.stringify({ label: LABEL, login_med: out.login_med, first: out.first, repeat: out.repeat }, null, 1))
})().catch((e) => { console.error(e); process.exit(1) })
