// Anonymous page-load timing of public pages (no sign-in, no writes).
// Used for the baseline in docs/pospay/PERFORMANCE_AUDIT.md section 2.1 and for
// before/after checks of network changes (CDN, hosting).
//
//   node scripts/perf/live.mjs "https://demo.pospay.systems/login,https://www.pospay.systems/" 12
//
// Prints, per URL, cold (new browser context per load) and warm (HTTP cache kept)
// TTFB, LCP, transferred bytes and request count, as median and P95.
import { chromium } from '@playwright/test'
const URLS = (process.argv[2] || 'https://demo.pospay.systems/login').split(',')
const N = Number(process.argv[3] || 10)
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return Math.round(s[Math.min(s.length - 1, Math.ceil(p / 100 * s.length) - 1)]) }
;(async () => {
  const browser = await chromium.launch({ headless: true })
  for (const url of URLS) {
    for (const warm of [false, true]) {
      const rows = []
      let context = await browser.newContext()
      for (let i = 0; i < N; i++) {
        if (!warm) { await context.close(); context = await browser.newContext() }
        const page = await context.newPage()
        await page.goto(url, { waitUntil: 'load', timeout: 60000 })
        const m = await page.evaluate(() => new Promise((res) => {
          let lcp = 0
          new PerformanceObserver((l) => { for (const e of l.getEntries()) lcp = e.startTime }).observe({ type: 'largest-contentful-paint', buffered: true })
          setTimeout(() => {
            const n = performance.getEntriesByType('navigation')[0]
            const res2 = performance.getEntriesByType('resource')
            res({ ttfb: n.responseStart, dcl: n.domContentLoadedEventEnd, load: n.loadEventEnd, lcp,
              bytes: n.transferSize + res2.reduce((s, r) => s + (r.transferSize || 0), 0), reqs: res2.length + 1 })
          }, 500)
        }))
        rows.push(m)
        await page.close()
      }
      await context.close()
      const k = (f) => ({ med: pct(rows.map(f), 50), p95: pct(rows.map(f), 95) })
      console.log(JSON.stringify({ url, cache: warm ? 'warm-http-cache' : 'cold', n: N,
        ttfb: k((r) => r.ttfb), dcl: k((r) => r.dcl), load: k((r) => r.load), lcp: k((r) => r.lcp),
        bytes_med: pct(rows.map((r) => r.bytes), 50), reqs_med: pct(rows.map((r) => r.reqs), 50) }))
    }
  }
  await browser.close()
})()
