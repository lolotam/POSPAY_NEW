import { test, expect } from '@playwright/test'
import type {
  Browser,
  BrowserContext,
  CDPSession,
  ConsoleMessage,
  Page,
  Request,
  Response,
} from '@playwright/test'
import { TEST_TENANT, TEST_USER } from '../../fixtures/auth'

const ARABIC_FONT_PREFIX = '/fonts/ibm-plex-sans-arabic/'
const ARABIC_FONT_400 = `${ARABIC_FONT_PREFIX}ibm-plex-sans-arabic-arabic-400.woff2`
const ARABIC_FONT_600 = `${ARABIC_FONT_PREFIX}ibm-plex-sans-arabic-arabic-600.woff2`
const ARABIC_FONT_URL_PATTERN = /^\/fonts\/ibm-plex-sans-arabic\/[^/]+\.woff2$/
const PRELOAD_WARNING_PATTERN = /preloaded using link preload|unused preload/i
const ARABIC_FONT_PRELOAD_WARNING_TARGET = /ibm-plex-sans-arabic|\/fonts\/ibm-plex-sans-arabic\//i

type LoginArea = 'account' | 'tenant'
type ProbePhase = 'DOMContentLoaded' | 'load' | 'fonts.ready'
type ProbeSnapshot = {
  phase: ProbePhase
  theme: string | null
  bodyFontFamily: string | null
}
type ProbeReport = {
  earliestTheme: string | null
  snapshots: ProbeSnapshot[]
}
type FontFaceReport = {
  family: string
  weight: string
  status: string
  unicodeRange: string
}
type FontState = {
  primaryInterFamily: string
  fontFaces: FontFaceReport[]
}
type FontResponseRecord = {
  pathname: string
  status: number
  headers: Record<string, string>
}
type ResourceTimingRecord = {
  pathname: string
  initiatorType: string
  transferSize: number
}
type TransferExpectation = 'network' | 'cache'

function resolveBaseURL(baseURL: string | undefined): string {
  return baseURL ?? process.env.TEST_BASE_URL ?? 'http://localhost:3000'
}

function originOf(baseURL: string | undefined): string {
  return new URL(resolveBaseURL(baseURL)).origin
}

function accountCredentials(): { email: string; password: string } {
  const email = process.env.E2E_ACCOUNT_EMAIL?.trim()
  const password = process.env.E2E_ACCOUNT_PASSWORD
  if (!email || !password) {
    throw new Error(
      'E2E_ACCOUNT_EMAIL and E2E_ACCOUNT_PASSWORD must both be set to run this test',
    )
  }
  return { email, password }
}

function isArabicPreloadWarning(text: string): boolean {
  return PRELOAD_WARNING_PATTERN.test(text) && ARABIC_FONT_PRELOAD_WARNING_TARGET.test(text)
}

function pathnameOf(url: string): string {
  try {
    return new URL(url).pathname
  } catch {
    return url
  }
}

async function fetchCsrfToken(
  context: BrowserContext,
  origin: string,
  path: string,
): Promise<string> {
  const response = await context.request.get(`${origin}${path}`)
  expect(response.status(), `GET ${path}`).toBe(200)
  const payload: unknown = await response.json()
  if (typeof payload !== 'object' || payload === null) {
    throw new Error(`CSRF response from ${path} was not an object`)
  }
  const token = (payload as { csrfToken?: unknown }).csrfToken
  if (typeof token !== 'string' || token.length === 0) {
    throw new Error(`CSRF token missing from ${path}`)
  }
  return token
}

async function authenticateContext(
  context: BrowserContext,
  origin: string,
  area: LoginArea,
  homePath: string,
): Promise<void> {
  const isAccount = area === 'account'
  const { email, password } = isAccount
    ? accountCredentials()
    : { email: TEST_USER.email, password: TEST_USER.password }

  await context.addCookies([{ name: 'pp_locale', value: 'ar', url: origin }])

  const csrfPath = isAccount ? '/api/account-auth/csrf' : '/api/auth/csrf'
  const callbackPath = isAccount
    ? '/api/account-auth/callback/credentials'
    : '/api/auth/callback/credentials'
  const callbackUrl = `${origin}${homePath}`

  const csrfToken = await fetchCsrfToken(context, origin, csrfPath)
  const form: Record<string, string> = {
    email: email.toLowerCase(),
    password,
    csrfToken,
    callbackUrl,
  }
  if (!isAccount) {
    form.tenantSlug = TEST_TENANT.slug
  }

  const loginResponse = await context.request.post(`${origin}${callbackPath}`, {
    form,
    maxRedirects: 0,
  })
  expect(loginResponse.status(), `POST ${callbackPath}`).toBeLessThan(400)
  expect(loginResponse.headers().location ?? '').not.toContain('error=')

  if (isAccount) {
    const sessionResponse = await context.request.get(`${origin}/api/account-auth/session`)
    expect(sessionResponse.status(), 'GET /api/account-auth/session').toBe(200)
    const sessionPayload: unknown = await sessionResponse.json()
    if (typeof sessionPayload !== 'object' || sessionPayload === null) {
      throw new Error('GET /api/account-auth/session did not return a JSON object')
    }
    const sessionUser = (sessionPayload as { user?: unknown }).user
    const userId =
      typeof sessionUser === 'object' && sessionUser !== null
        ? (sessionUser as { id?: unknown }).id
        : undefined
    if (typeof userId !== 'string' || userId.length === 0) {
      throw new Error(
        'GET /api/account-auth/session returned no non-empty string user.id after credentials login',
      )
    }
  }
}

async function enableColdThrottledLoad(
  context: BrowserContext,
  page: Page,
): Promise<CDPSession> {
  const cdp = await context.newCDPSession(page)
  await cdp.send('Network.enable')
  await cdp.send('Network.clearBrowserCache')
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: false })
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 150,
    downloadThroughput: 196608,
    uploadThroughput: 96000,
  })
  return cdp
}

async function installFontProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    type Phase = 'DOMContentLoaded' | 'load' | 'fonts.ready'
    type Snapshot = {
      phase: Phase
      theme: string | null
      bodyFontFamily: string | null
    }
    type Probe = {
      earliestTheme: string | null
      snapshots: Snapshot[]
    }

    const probe: Probe = { earliestTheme: null, snapshots: [] }
    ;(window as unknown as { __pospayFontProbe?: Probe }).__pospayFontProbe = probe

    const readTheme = (): string | null =>
      document.documentElement?.getAttribute('data-theme') ?? null

    const observer = new MutationObserver(() => {
      recordEarliestTheme()
      if (probe.earliestTheme !== null) {
        observer.disconnect()
      }
    })

    const recordEarliestTheme = (): void => {
      const theme = readTheme()
      if (probe.earliestTheme === null && theme !== null) {
        probe.earliestTheme = theme
        observer.disconnect()
      }
    }

    const capture = (phase: Phase): void => {
      recordEarliestTheme()
      probe.snapshots.push({
        phase,
        theme: readTheme(),
        bodyFontFamily: document.body ? getComputedStyle(document.body).fontFamily : null,
      })
    }

    observer.observe(document, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-theme'],
    })
    recordEarliestTheme()
    document.addEventListener('readystatechange', recordEarliestTheme)
    document.addEventListener('DOMContentLoaded', () => capture('DOMContentLoaded'))
    window.addEventListener('load', () => {
      capture('load')
      observer.disconnect()
      if (document.fonts) {
        void document.fonts.ready.then(() => capture('fonts.ready'))
      }
    })
  })
}

async function readFontProbe(page: Page): Promise<ProbeReport> {
  await page.waitForFunction(() => {
    const probe = (
      window as unknown as {
        __pospayFontProbe?: { snapshots?: Array<{ phase?: string }> }
      }
    ).__pospayFontProbe
    return probe?.snapshots?.some((snapshot) => snapshot.phase === 'fonts.ready') ?? false
  })

  return page.evaluate(() => {
    const probe = (
      window as unknown as {
        __pospayFontProbe?: {
          earliestTheme: string | null
          snapshots: Array<{
            phase: ProbePhase
            theme: string | null
            bodyFontFamily: string | null
          }>
        }
      }
    ).__pospayFontProbe
    if (!probe) {
      throw new Error('Font probe was not installed')
    }
    return {
      earliestTheme: probe.earliestTheme,
      snapshots: probe.snapshots.map((snapshot) => ({
        phase: snapshot.phase,
        theme: snapshot.theme,
        bodyFontFamily: snapshot.bodyFontFamily,
      })),
    }
  })
}

async function readFontFaces(page: Page): Promise<FontState> {
  await page.evaluate(async () => {
    await document.fonts.ready
  })

  return page.evaluate(() => {
    const faces: FontFaceReport[] = []
    document.fonts.forEach((face) => {
      faces.push({
        family: face.family.replace(/^["']|["']$/g, ''),
        weight: face.weight.trim(),
        status: face.status,
        unicodeRange: face.unicodeRange,
      })
    })
    const interVariable = getComputedStyle(document.documentElement).getPropertyValue(
      '--font-inter',
    )
    const primaryInterFamily = (interVariable.split(',')[0] ?? '')
      .trim()
      .replace(/^["']|["']$/g, '')
      .trim()
    return { primaryInterFamily, fontFaces: faces }
  })
}

async function readResourceTimings(page: Page): Promise<ResourceTimingRecord[]> {
  return page.evaluate(() =>
    performance.getEntriesByType('resource').map((entry) => {
      const timing = entry as PerformanceResourceTiming
      return {
        pathname: new URL(timing.name).pathname,
        initiatorType: timing.initiatorType,
        transferSize: timing.transferSize,
      }
    }),
  )
}

function unicodeRangeContains(unicodeRange: string, codePoint: number): boolean {
  for (const rawToken of unicodeRange.split(',')) {
    const token = rawToken.trim().toUpperCase()
    const match = /^U\+([0-9A-F?]+)(?:-([0-9A-F]+))?$/.exec(token)
    if (!match) continue

    const startToken = match[1] ?? ''
    if (startToken.includes('?')) {
      const start = Number.parseInt(startToken.replace(/\?/g, '0'), 16)
      const end = Number.parseInt(startToken.replace(/\?/g, 'F'), 16)
      if (codePoint >= start && codePoint <= end) return true
      continue
    }

    const start = Number.parseInt(startToken, 16)
    const end = match[2] ? Number.parseInt(match[2], 16) : start
    if (codePoint >= start && codePoint <= end) return true
  }
  return false
}

function fontFamilyLeadsWithPosPayArabic(fontFamily: string | null): boolean {
  if (!fontFamily) return false
  const firstFamily = (fontFamily.split(',')[0] ?? '').trim()
  return firstFamily.replace(/^["']|["']$/g, '') === 'PosPay Arabic'
}

function assertArabicFontFacesLoaded(fontFaces: FontFaceReport[]): void {
  const arabicFaces = fontFaces.filter((face) => face.family === 'PosPay Arabic')

  for (const weight of ['400', '600']) {
    const face = arabicFaces.find((candidate) => candidate.weight === weight)
    expect(face, `missing PosPay Arabic ${weight} FontFace`).toBeDefined()
    expect(face?.status).toBe('loaded')
    expect(face?.unicodeRange.length ?? 0).toBeGreaterThan(0)
    expect(unicodeRangeContains(face?.unicodeRange ?? '', 0x0041)).toBe(false)
    expect(unicodeRangeContains(face?.unicodeRange ?? '', 0x0627)).toBe(true)
  }
}

function assertInterFaceLoaded(state: FontState): void {
  const { primaryInterFamily, fontFaces } = state
  expect(primaryInterFamily.length, 'primary Inter family from --font-inter').toBeGreaterThan(0)
  expect(
    /fallback/i.test(primaryInterFamily),
    `primary Inter family must not be a fallback: ${primaryInterFamily}`,
  ).toBe(false)
  const hasLoadedInterFace = fontFaces.some(
    (face) =>
      face.status === 'loaded' &&
      !/fallback/i.test(face.family) &&
      face.family === primaryInterFamily,
  )
  expect(
    hasLoadedInterFace,
    `expected loaded Inter FontFace whose family matches ${primaryInterFamily}`,
  ).toBe(true)
}

function assertProbeSnapshots(probe: ProbeReport): void {
  expect(probe.earliestTheme).toBe('pospay')

  const phases: ProbePhase[] = ['DOMContentLoaded', 'load', 'fonts.ready']
  for (const phase of phases) {
    const snapshot = probe.snapshots.find((candidate) => candidate.phase === phase)
    expect(snapshot, `missing ${phase} probe snapshot`).toBeDefined()
    expect(snapshot?.theme, `${phase} theme`).toBe('pospay')
    expect(
      fontFamilyLeadsWithPosPayArabic(snapshot?.bodyFontFamily ?? null),
      `${phase} body font family: ${snapshot?.bodyFontFamily ?? 'null'}`,
    ).toBe(true)
  }
}

function htmlAttribute(tag: string, name: string): string | null {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag)
  if (!match) return null
  return match[1] ?? match[2] ?? null
}

function crossOriginAttribute(tag: string): string | null {
  const valued = /\scrossorigin\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i.exec(tag)
  if (valued) {
    return valued[1] ?? valued[2] ?? valued[3] ?? ''
  }
  if (/\scrossorigin(?=[\s/>]|$)/i.test(tag)) {
    return ''
  }
  return null
}

function expectDocumentPreload(markup: string, href: string): void {
  const links = (markup.match(/<link\b[^>]*>/gi) ?? []).filter(
    (tag) =>
      (htmlAttribute(tag, 'rel') ?? '').toLowerCase() === 'preload' &&
      htmlAttribute(tag, 'href') === href,
  )
  expect(links, `SSR preload link for ${href}`).toHaveLength(1)
  const link = links[0] ?? ''
  expect((htmlAttribute(link, 'as') ?? '').toLowerCase()).toBe('font')
  expect((htmlAttribute(link, 'type') ?? '').toLowerCase()).toBe('font/woff2')
  const co = crossOriginAttribute(link)
  expect(co, `crossorigin attribute on SSR preload for ${href}`).not.toBeNull()
  expect((co ?? '').toLowerCase()).toMatch(/^(?:anonymous)?$/)
}

async function expectLivePreload(page: Page, href: string): Promise<void> {
  const link = page.locator(`head link[rel="preload"][href="${href}"]`)
  await expect(link).toHaveCount(1)
  await expect(link).toHaveAttribute('as', /^font$/i)
  await expect(link).toHaveAttribute('type', /^font\/woff2$/i)
  await expect(link).toHaveAttribute('crossorigin', /^(?:anonymous)?$/i)

  const crossOrigin = await link.evaluate(
    (element) => (element as HTMLLinkElement).crossOrigin,
  )
  expect((crossOrigin ?? '').toLowerCase()).toBe('anonymous')
}

function assertFontResponses(responses: FontResponseRecord[]): void {
  const responsesByPath = new Map(
    responses.map((response): [string, FontResponseRecord] => [response.pathname, response]),
  )

  for (const fontPath of [ARABIC_FONT_400, ARABIC_FONT_600]) {
    expect(responsesByPath.has(fontPath), `missing HTTP response for ${fontPath}`).toBe(true)
  }

  for (const response of responses) {
    expect(response.status, `${response.pathname} status`).toBe(200)
    const contentType = (response.headers['content-type'] ?? '').toLowerCase()
    expect(contentType, `${response.pathname} content-type`).toContain('woff2')

    const cacheControl = (response.headers['cache-control'] ?? '').toLowerCase()
    expect(cacheControl, `${response.pathname} cache-control`).toContain('public')
    expect(cacheControl, `${response.pathname} cache-control`).toContain('max-age=31536000')
    expect(cacheControl, `${response.pathname} cache-control`).toContain('immutable')
  }
}

function assertPreloadInitiators(
  timings: ResourceTimingRecord[],
  expectation: TransferExpectation,
): void {
  for (const fontPath of [ARABIC_FONT_400, ARABIC_FONT_600]) {
    const entry = timings.find((timing) => timing.pathname === fontPath)
    expect(entry, `missing PerformanceResourceTiming entry for ${fontPath}`).toBeDefined()
    expect(entry?.initiatorType, `${fontPath} initiatorType`).toBe('link')
    if (expectation === 'network') {
      expect(entry?.transferSize ?? 0, `${fontPath} transferSize`).toBeGreaterThan(0)
    } else {
      expect(entry?.transferSize, `${fontPath} cached transferSize`).toBe(0)
    }
  }
}

function assertPageLocation(
  page: Page,
  expectedOrigin: string,
  expectedPathname: string,
): void {
  const current = new URL(page.url())
  expect(current.origin, 'final page origin').toBe(expectedOrigin)
  expect(current.pathname, 'final page pathname').toBe(expectedPathname)
}

async function waitForAuthenticatedShell(page: Page, area: LoginArea): Promise<void> {
  if (area === 'account') {
    await page.locator('#account-main').waitFor({ state: 'visible', timeout: 30_000 })
    await page.locator('header').first().waitFor({ state: 'visible', timeout: 30_000 })
  } else {
    await page.locator('header').first().waitFor({ state: 'visible', timeout: 30_000 })
    await page.locator('main').first().waitFor({ state: 'visible', timeout: 30_000 })
  }

  await page.waitForFunction(
    () => {
      let hasWeight400 = false
      let hasWeight600 = false
      const roots = document.querySelectorAll('header, nav, aside, main')

      for (const root of roots) {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
        for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
          const el = node.parentElement
          if (!el) continue
          if (!/[\u0600-\u06FF]/.test(node.textContent ?? '')) continue
          const style = getComputedStyle(el)
          const isVisible =
            style.display !== 'none' &&
            style.visibility !== 'hidden' &&
            Number.parseFloat(style.opacity) > 0
          if (!isVisible) continue
          const rect = el.getBoundingClientRect()
          const hasVisibleSize = rect.width > 1 && rect.height > 1
          if (!hasVisibleSize) continue
          const weight =
            style.fontWeight === 'normal'
              ? 400
              : style.fontWeight === 'bold'
                ? 700
                : Number.parseInt(style.fontWeight, 10)
          if (weight === 400) hasWeight400 = true
          if (weight === 600) hasWeight600 = true
          if (hasWeight400 && hasWeight600) return true
        }
      }

      return hasWeight400 && hasWeight600
    },
    undefined,
    { timeout: 30_000 },
  )

  await page.evaluate(async () => {
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => resolve())
      })
    })
    await document.fonts.ready
    let guard = 0
    while (guard < 3) {
      const hasLoadingArabic = Array.from(document.fonts).some(
        (face) =>
          face.family.replace(/^["']|["']$/g, '') === 'PosPay Arabic' &&
          (face.weight.trim() === '400' || face.weight.trim() === '600') &&
          face.status === 'loading',
      )
      if (!hasLoadingArabic && document.fonts.status === 'loaded') break
      await document.fonts.ready
      guard += 1
    }
  })
}

async function runArabicColdLoad(
  browser: Browser,
  baseURL: string | undefined,
  area: LoginArea,
): Promise<void> {
  const base = resolveBaseURL(baseURL)
  const tenantBaseEnv = process.env.E2E_TENANT_BASE_URL?.trim()
  const useTenantSubdomain =
    area === 'tenant' && typeof tenantBaseEnv === 'string' && tenantBaseEnv.length > 0
  const targetBase = useTenantSubdomain && tenantBaseEnv ? tenantBaseEnv : base
  const targetOrigin = new URL(targetBase).origin
  const tenantPath = useTenantSubdomain
    ? '/dashboard'
    : `/c/${TEST_TENANT.slug}/dashboard`
  const homePath = area === 'account' ? '/account' : tenantPath
  const navigationUrl = useTenantSubdomain ? `${targetOrigin}${homePath}` : homePath

  const context = await browser.newContext({ baseURL: base })
  let cdp: CDPSession | null = null

  try {
    await authenticateContext(context, targetOrigin, area, homePath)

    const page = await context.newPage()
    cdp = await enableColdThrottledLoad(context, page)

    const preloadWarnings: string[] = []
    const fontRequests: string[] = []
    const fontResponsePromises: Array<Promise<FontResponseRecord>> = []

    const onConsole = (message: ConsoleMessage): void => {
      const text = message.text()
      if (isArabicPreloadWarning(text)) {
        preloadWarnings.push(text)
      }
    }
    const onRequest = (request: Request): void => {
      const pathname = pathnameOf(request.url())
      if (ARABIC_FONT_URL_PATTERN.test(pathname)) {
        fontRequests.push(pathname)
      }
    }
    const onResponse = (response: Response): void => {
      const pathname = pathnameOf(response.url())
      if (!ARABIC_FONT_URL_PATTERN.test(pathname)) return
      fontResponsePromises.push(
        response
          .allHeaders()
          .catch((): Record<string, string> => ({}))
          .then((headers) => ({
            pathname,
            status: response.status(),
            headers,
          })),
      )
    }

    page.on('console', onConsole)
    page.on('request', onRequest)
    page.on('response', onResponse)

    await installFontProbe(page)

    const response = await page.goto(navigationUrl, {
      waitUntil: 'load',
      timeout: 60_000,
    })
    expect(response, `document response for ${navigationUrl}`).not.toBeNull()
    if (!response) {
      throw new Error(`Navigation to ${navigationUrl} returned no document response`)
    }
    expect(response.status(), `document status for ${navigationUrl}`).toBe(200)
    assertPageLocation(page, targetOrigin, homePath)

    const ssrHtml = await response.text()
    expect(ssrHtml).toContain('data-theme="pospay"')
    expect(ssrHtml).toContain('lang="ar"')
    expect(ssrHtml).toContain('dir="rtl"')
    expectDocumentPreload(ssrHtml, ARABIC_FONT_400)
    expectDocumentPreload(ssrHtml, ARABIC_FONT_600)

    await expectLivePreload(page, ARABIC_FONT_400)
    await expectLivePreload(page, ARABIC_FONT_600)
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('pospay')

    const probe = await readFontProbe(page)
    assertProbeSnapshots(probe)

    await waitForAuthenticatedShell(page, area)
    assertPageLocation(page, targetOrigin, homePath)

    const fontState = await readFontFaces(page)
    assertArabicFontFacesLoaded(fontState.fontFaces)
    assertInterFaceLoaded(fontState)

    const resourceTimings = await readResourceTimings(page)
    assertPreloadInitiators(resourceTimings, 'network')

    const fontResponses = await Promise.all(fontResponsePromises)
    page.off('request', onRequest)
    page.off('response', onResponse)
    assertFontResponses(fontResponses)
    expect(
      fontRequests.filter((pathname) => pathname === ARABIC_FONT_400),
      'fetch count for ibm-plex-sans-arabic-arabic-400.woff2',
    ).toHaveLength(1)
    expect(
      fontRequests.filter((pathname) => pathname === ARABIC_FONT_600),
      'fetch count for ibm-plex-sans-arabic-arabic-600.woff2',
    ).toHaveLength(1)

    await page.waitForTimeout(3_500)
    expect(preloadWarnings, 'console preload warnings').toEqual([])
    expect(
      await page.evaluate(() => document.documentElement.dataset.theme),
      'html[data-theme] after hydration',
    ).toBe('pospay')
    page.off('console', onConsole)

    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    })
    const reloadResponse = await page.reload({ waitUntil: 'load', timeout: 45_000 })
    expect(reloadResponse, `reload response for ${navigationUrl}`).not.toBeNull()
    if (!reloadResponse) {
      throw new Error(`Reloading ${navigationUrl} returned no document response`)
    }
    expect(reloadResponse.status(), `reload status for ${navigationUrl}`).toBe(200)
    assertPageLocation(page, targetOrigin, homePath)

    await waitForAuthenticatedShell(page, area)
    assertPageLocation(page, targetOrigin, homePath)

    const reloadedState = await readFontFaces(page)
    assertArabicFontFacesLoaded(reloadedState.fontFaces)
    assertInterFaceLoaded(reloadedState)
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('pospay')

    const reloadedTimings = await readResourceTimings(page)
    assertPreloadInitiators(reloadedTimings, 'cache')
  } finally {
    if (cdp) {
      await cdp.detach().catch(() => {})
    }
    await context.close()
  }
}

test.describe('Issue #483: admin Arabic font cold load', () => {
  test.setTimeout(120_000)

  test('Arabic /account preloads 400 and 600 once with immutable caching and no unused-preload warnings', async ({
    browser,
    baseURL,
  }) => {
    await runArabicColdLoad(browser, baseURL, 'account')
  })

  test('Arabic tenant dashboard preloads 400 and 600 once with immutable caching and no unused-preload warnings', async ({
    browser,
    baseURL,
  }) => {
    await runArabicColdLoad(browser, baseURL, 'tenant')
  })

  test('English /en does not preload Arabic fonts and reports no unused-preload warnings', async ({
    browser,
    baseURL,
  }) => {
    const base = resolveBaseURL(baseURL)
    const origin = originOf(baseURL)
    const context = await browser.newContext({ baseURL: base })
    let cdp: CDPSession | null = null

    try {
      await context.addCookies([{ name: 'pp_locale', value: 'en', url: origin }])

      const page = await context.newPage()
      cdp = await enableColdThrottledLoad(context, page)

      const preloadWarnings: string[] = []
      const onConsole = (message: ConsoleMessage): void => {
        const text = message.text()
        if (isArabicPreloadWarning(text)) {
          preloadWarnings.push(text)
        }
      }
      page.on('console', onConsole)

      const response = await page.goto('/en', { waitUntil: 'load', timeout: 60_000 })
      expect(response, 'document response for /en').not.toBeNull()
      if (!response) {
        throw new Error('Navigation to /en returned no document response')
      }
      expect(response.status(), 'document status for /en').toBe(200)
      assertPageLocation(page, origin, '/en')

      const arabicPreloadCount = await page.evaluate((patternSource) => {
        const arabicFontPattern = new RegExp(patternSource)
        const links = Array.from(document.head.querySelectorAll('link[rel="preload"]'))
        return links.filter((link) => {
          const href = link.getAttribute('href') ?? ''
          let pathname = href
          try {
            pathname = new URL(href, window.location.origin).pathname
          } catch {
            pathname = href
          }
          return arabicFontPattern.test(pathname)
        }).length
      }, ARABIC_FONT_URL_PATTERN.source)
      expect(arabicPreloadCount, 'Arabic font preload links in <head>').toBe(0)

      await page.waitForTimeout(3_500)
      expect(preloadWarnings, 'console preload warnings').toEqual([])
      page.off('console', onConsole)

      const fontState = await readFontFaces(page)
      assertInterFaceLoaded(fontState)
    } finally {
      if (cdp) {
        await cdp.detach().catch(() => {})
      }
      await context.close()
    }
  })
})
