import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { Locator, Page } from '@playwright/test'

export const SALON_CLOSURE_LOCALES = ['ar', 'en'] as const
export type ClosureLocale = (typeof SALON_CLOSURE_LOCALES)[number]

export const SALON_CLOSURE_VIEWPORT_WIDTHS = [390, 820, 1024, 1440] as const
export type ClosureViewportWidth = (typeof SALON_CLOSURE_VIEWPORT_WIDTHS)[number]

export const SALON_CLOSURE_VIEWPORT_HEIGHT = 900
export const MINIMUM_TOUCH_TARGET_PX = 44

export interface ClosureLayout {
  readonly locale: ClosureLocale
  readonly dir: 'rtl' | 'ltr'
  readonly width: ClosureViewportWidth
  readonly height: typeof SALON_CLOSURE_VIEWPORT_HEIGHT
  readonly key: `${ClosureLocale}-${ClosureViewportWidth}`
}

export const SALON_CLOSURE_LAYOUTS: readonly ClosureLayout[] = [
  ...SALON_CLOSURE_VIEWPORT_WIDTHS.map((width): ClosureLayout => ({
    locale: 'ar',
    dir: 'rtl',
    width,
    height: SALON_CLOSURE_VIEWPORT_HEIGHT,
    key: `ar-${width}`,
  })),
  ...SALON_CLOSURE_VIEWPORT_WIDTHS.map((width): ClosureLayout => ({
    locale: 'en',
    dir: 'ltr',
    width,
    height: SALON_CLOSURE_VIEWPORT_HEIGHT,
    key: `en-${width}`,
  })),
]

export type TouchTargetPolicy =
  | 'deposit-4.11'
  | 'constitution-v'
  | {
      readonly kind: 'custom'
      readonly appliesAtWidths: readonly ClosureViewportWidth[]
      readonly minPx: number
    }

export const GCC_CURRENCY_DECIMALS = {
  KWD: 3,
  BHD: 3,
  OMR: 3,
  SAR: 2,
  AED: 2,
  QAR: 2,
} as const

export type GccCurrency = keyof typeof GCC_CURRENCY_DECIMALS

export const GCC_CURRENCY_SYMBOLS: Readonly<Record<GccCurrency, readonly string[]>> = {
  KWD: ['\u062f.\u0643.', '\u062f.\u0643'],
  BHD: ['\u062f.\u0628.', '\u062f.\u0628'],
  OMR: ['\u0631.\u0639.', '\u0631.\u0639'],
  SAR: ['\u0631.\u0633.', '\u0631.\u0633'],
  AED: ['\u062f.\u0625.', '\u062f.\u0625'],
  QAR: ['\u0631.\u0642.', '\u0631.\u0642'],
}

export type ViewportOutcomeStatus = 'passed' | 'failed' | 'blocked' | 'skipped'

export interface RtlCheckResult {
  readonly passed: boolean
  readonly expectedLocale: ClosureLocale
  readonly expectedDir: 'rtl' | 'ltr'
  readonly htmlLang: string
  readonly htmlDir: string
  readonly rootDir: string
  readonly reason: string | null
}

export interface OverflowCheckResult {
  readonly passed: boolean
  readonly expectedWidth: number
  readonly scrollWidth: number
  readonly clientWidth: number
  readonly scrollX: number
  readonly reason: string | null
}

export interface TouchTargetViolation {
  readonly tag: string
  readonly role: string | null
  readonly labelHint: string
  readonly width: number
  readonly height: number
  readonly minPx: number
}

export interface TouchTargetCheckResult {
  readonly passed: boolean
  readonly enforced: boolean
  readonly minPx: number
  readonly checkedCount: number
  readonly violations: readonly TouchTargetViolation[]
  readonly reason: string | null
}

export interface KeyboardCheckResult {
  readonly passed: boolean
  readonly tabStopsObserved: number
  readonly trapDetected: boolean
  readonly missingFocusSelectors: readonly string[]
  readonly dialogChecked: boolean
  readonly dialogOpenedWithEnter: boolean
  readonly dialogClosedWithEscape: boolean
  readonly focusRestoredToTrigger: boolean
  readonly reason: string | null
}

export interface TableColumnCheckSpec {
  readonly name: string
  readonly selector: string
  readonly expectedHeaderCount: number
  readonly containerSelector?: string
  readonly requireScrollContainerAtNarrow?: boolean
}

export interface TableColumnCheckResult {
  readonly passed: boolean
  readonly name: string
  readonly observedHeaderCount: number
  readonly expectedHeaderCount: number
  readonly overflowX: string | null
  readonly tableScrollWidth: number
  readonly containerClientWidth: number
  readonly lastCellReachable: boolean
  readonly windowScrollXAfterScroll: number
  readonly reason: string | null
}

export interface FormattingCheckResult {
  readonly passed: boolean
  readonly currency: GccCurrency
  readonly expectedDecimals: number
  readonly currencyMatchesCount: number
  readonly hasArabicIndicDigits: boolean
  readonly hasEasternArabicIndicDigits: boolean
  readonly hasHijriDateMarker: boolean
  readonly currencyPrecisionViolations: readonly string[]
  readonly malformedAmounts: readonly string[]
  readonly missingExpectedDates: readonly string[]
  readonly missingSelectors: readonly string[]
  readonly invalidDates: readonly string[]
  readonly reason: string | null
}

export interface ViewportMeasurementRecord {
  readonly station: string
  readonly screen: string
  readonly role: string
  readonly locale: ClosureLocale
  readonly dir: 'rtl' | 'ltr'
  readonly width: ClosureViewportWidth
  readonly height: number
  readonly touchPolicy: TouchTargetPolicy
  readonly status: ViewportOutcomeStatus
  readonly overflow: OverflowCheckResult
  readonly rtl: RtlCheckResult
  readonly touchTargets: TouchTargetCheckResult
  readonly keyboard: KeyboardCheckResult
  readonly tables: readonly TableColumnCheckResult[]
  readonly formatting: FormattingCheckResult
  readonly screenshotPath: string | null
  readonly capturedAt: string
}

export interface ClosureEvidenceBundle {
  readonly baselineSha: string
  readonly auditBaseSha?: string
  readonly viewports: readonly ViewportMeasurementRecord[]
  readonly generatedAt: string
}

const SHA40_PATTERN = /^[0-9a-f]{40}$/
const ARABIC_INDIC_DIGIT_PATTERN = /[\u0660-\u0669]/
const EASTERN_ARABIC_INDIC_DIGIT_PATTERN = /[\u06F0-\u06F9]/

const HIJRI_MONTH_EN =
  "(?:Muharram|Safar|Rabi(?:'|\u2019)?\\s*(?:al-Awwal|al-Thani|I|II)|Jumada\\s*(?:al-Ula|al-Thani|I|II)|Rajab|Sha(?:'|\u2019)?ban|Ramadan|Shawwal|Dhu\\s*al-(?:Qi(?:'|\u2019)?dah|Hijjah))"
const HIJRI_MONTH_AR =
  '(?:\u0645\u062d\u0631\u0645|\u0635\u0641\u0631|\u0631\u0628\u064a\u0639\\s*\u0627\u0644\u0623\u0648\u0644|\u0631\u0628\u064a\u0639\\s*\u0627\u0644\u0622\u062e\u0631|\u062c\u0645\u0627\u062f\u0649\\s*\u0627\u0644\u0623\u0648\u0644\u0649|\u062c\u0645\u0627\u062f\u0649\\s*\u0627\u0644\u0622\u062e\u0631\u0629|\u0631\u062c\u0628|\u0634\u0639\u0628\u0627\u0646|\u0631\u0645\u0636\u0627\u0646|\u0634\u0648\u0627\u0644|\u0630\u0648\\s*\u0627\u0644\u0642\u0639\u062f\u0629|\u0630\u0648\\s*\u0627\u0644\u062d\u062c\u0629)'
const HIJRI_MONTH_ANY = `(?:${HIJRI_MONTH_EN}|${HIJRI_MONTH_AR})`

// Require explicit date context so person names such as "Ramadan" / "رمضان" / "شعبان" / "رجب"
// do not trigger false positives.
const HIJRI_DATE_PATTERN = new RegExp(
  `(?:14\\d{2}\\s*(?:\u0647\u0640|\u06be|AH)(?=$|[\\s.,\u060c\u061b:)\\]-])|\\b\\d{1,2}\\s+${HIJRI_MONTH_ANY}\\s+\\d{4}(?=$|[\\s.,\u060c\u061b:)\\]-])|\\b${HIJRI_MONTH_EN}\\s+\\d{1,2},?\\s+14\\d{2}(?=$|[\\s.,:;)\\]-]))`,
  'i',
)

const BIDI_MARKS_PATTERN = /[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g
const MALFORMED_AMOUNT_TOKEN_PATTERN = /(?:^|[\s(:])(?:-?Infinity|NaN)(?=$|[\s).,;:])/i
const GREGORIAN_ISO_DATE_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T\s]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/
const GREGORIAN_SLASH_DATE_PATTERN = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/

const GREGORIAN_MONTH_MAP: Readonly<Record<string, number>> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
  '\u064a\u0646\u0627\u064a\u0631': 1,
  '\u0643\u0627\u0646\u0648\u0646 \u0627\u0644\u062b\u0627\u0646\u064a': 1,
  '\u0641\u0628\u0631\u0627\u064a\u0631': 2,
  '\u0634\u0628\u0627\u0637': 2,
  '\u0645\u0627\u0631\u0633': 3,
  '\u0622\u0630\u0627\u0631': 3,
  '\u0623\u0628\u0631\u064a\u0644': 4,
  '\u0627\u0628\u0631\u064a\u0644': 4,
  '\u0646\u064a\u0633\u0627\u0646': 4,
  '\u0645\u0627\u064a\u0648': 5,
  '\u0623\u064a\u0627\u0631': 5,
  '\u064a\u0648\u0646\u064a\u0648': 6,
  '\u062d\u0632\u064a\u0631\u0627\u0646': 6,
  '\u064a\u0648\u0644\u064a\u0648': 7,
  '\u062a\u0645\u0648\u0632': 7,
  '\u0623\u063a\u0633\u0637\u0633': 8,
  '\u0627\u063a\u0633\u0637\u0633': 8,
  '\u0622\u0628': 8,
  '\u0633\u0628\u062a\u0645\u0628\u0631': 9,
  '\u0623\u064a\u0644\u0648\u0644': 9,
  '\u0623\u0643\u062a\u0648\u0628\u0631': 10,
  '\u0627\u0643\u062a\u0648\u0628\u0631': 10,
  '\u062a\u0634\u0631\u064a\u0646 \u0627\u0644\u0623\u0648\u0644': 10,
  '\u0646\u0648\u0641\u0645\u0628\u0631': 11,
  '\u062a\u0634\u0631\u064a\u0646 \u0627\u0644\u062b\u0627\u0646\u064a': 11,
  '\u062f\u064a\u0633\u0645\u0628\u0631': 12,
  '\u0643\u0627\u0646\u0648\u0646 \u0627\u0644\u0623\u0648\u0644': 12,
}

const GREGORIAN_MONTH_NAME_PATTERN = Object.keys(GREGORIAN_MONTH_MAP)
  .sort((a, b) => b.length - a.length)
  .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+'))
  .join('|')

const GREGORIAN_DAY_MONTH_YEAR_PATTERN = new RegExp(
  `^(\\d{1,2})\\s+(${GREGORIAN_MONTH_NAME_PATTERN})\\s+(\\d{4})$`,
  'i',
)
const GREGORIAN_MONTH_DAY_YEAR_PATTERN = new RegExp(
  `^(${GREGORIAN_MONTH_NAME_PATTERN})\\s+(\\d{1,2}),?\\s+(\\d{4})$`,
  'i',
)

const SECRET_PATTERNS: readonly RegExp[] = [
  /postgres(?:ql)?:\/\/[^\s"'`]+/gi,
  /Bearer\s+[A-Za-z0-9._\-+/=]{8,}/gi,
  /(?:api[_-]?key|secret|token|password|passwd|webhook[_-]?secret)["']?\s*[:=]\s*["']?[^\s"',}]{4,}/gi,
]

function escapeRegExp(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function buildCurrencyTokenGroup(currency: GccCurrency): string {
  const allTokens = [currency, ...GCC_CURRENCY_SYMBOLS[currency]]
  const tokenSet = new Set(allTokens)
  const tokens = [...allTokens]
    .sort((a, b) => b.length - a.length)
    .map((token) => {
      const escaped = escapeRegExp(token)
      if (/^[A-Za-z]+$/.test(token)) {
        return `(?<![A-Za-z])${escaped}(?![A-Za-z])`
      }
      const trailingLookahead =
        !token.endsWith('.') && tokenSet.has(`${token}.`)
          ? '(?![A-Za-z\\u0621-\\u064A.])'
          : '(?![A-Za-z\\u0621-\\u064A])'
      return `(?<![A-Za-z\\u0621-\\u064A])${escaped}${trailingLookahead}`
    })
  return `(?:${tokens.join('|')})`
}

function sanitizeText(raw: string, maxLength = 80): string {
  let cleaned = raw.replace(/\s+/g, ' ').trim()
  for (const pattern of SECRET_PATTERNS) {
    cleaned = cleaned.replace(pattern, '[REDACTED]')
  }
  cleaned = cleaned.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[EMAIL]')
  cleaned = cleaned.replace(/\+?\d[\d\s\-()]{6,}\d/g, '[PHONE]')
  if (cleaned.length > maxLength) {
    return `${cleaned.slice(0, maxLength - 3)}...`
  }
  return cleaned
}

function scrubUnknownForEvidence(value: unknown): unknown {
  if (typeof value === 'string') {
    let scrubbed = value
    for (const pattern of SECRET_PATTERNS) {
      scrubbed = scrubbed.replace(pattern, '[REDACTED]')
    }
    return scrubbed
  }
  if (Array.isArray(value)) {
    return value.map((entry) => scrubUnknownForEvidence(entry))
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value)) {
      if (/(?:password|secret|token|apikey|api_key|iban|cookie|authorization|dsn)/i.test(key)) {
        out[key] = '[REDACTED]'
      } else {
        out[key] = scrubUnknownForEvidence(entry)
      }
    }
    return out
  }
  return value
}

/**
 * Determines whether the touch target size rule applies at the given width and
 * returns the minimum CSS pixel dimension when enforced.
 */
export function shouldEnforceTouchTargets(
  policy: TouchTargetPolicy,
  width: ClosureViewportWidth,
): { readonly enforced: boolean; readonly minPx: number } {
  if (policy === 'deposit-4.11') {
    return { enforced: true, minPx: MINIMUM_TOUCH_TARGET_PX }
  }
  if (policy === 'constitution-v') {
    return { enforced: width < 1024, minPx: MINIMUM_TOUCH_TARGET_PX }
  }
  return {
    enforced: policy.appliesAtWidths.includes(width),
    minPx: policy.minPx,
  }
}

/**
 * Validates that `sha` is an exact lowercase 40-hex Git commit SHA.
 */
export function assertValidBaselineSha(sha: string): string {
  const normalized = sha.trim()
  if (!SHA40_PATTERN.test(normalized)) {
    throw new Error(
      `Closure baseline SHA must be a full 40-character lowercase hexadecimal commit SHA; received "${normalized}".`,
    )
  }
  return normalized
}

export interface ResolveBaselineShaOptions {
  readonly env?: Readonly<Record<string, string | undefined>>
  readonly expectedBuildSha?: string
}

/**
 * Resolves the tested baseline commit SHA from actual `git rev-parse HEAD` and
 * verifies that `SALON_CLOSURE_BASELINE_SHA` and `expectedBuildSha` (when
 * provided) match exactly.
 */
export function resolveBaselineSha(options: ResolveBaselineShaOptions = {}): string {
  const env = options.env ?? process.env
  const actualHead = assertValidBaselineSha(
    execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }),
  )

  const expectedBuildSha = options.expectedBuildSha?.trim()
  if (expectedBuildSha !== undefined && expectedBuildSha !== '') {
    const validatedBuildSha = assertValidBaselineSha(expectedBuildSha)
    if (validatedBuildSha !== actualHead) {
      throw new Error(
        `Closure build SHA (${validatedBuildSha}) does not match current HEAD (${actualHead}).`,
      )
    }
  }

  const fromEnv = (env.SALON_CLOSURE_BASELINE_SHA ?? '').trim()
  if (fromEnv !== '') {
    const validatedEnvSha = assertValidBaselineSha(fromEnv)
    const targetSha =
      expectedBuildSha !== undefined && expectedBuildSha !== '' ? expectedBuildSha : actualHead
    if (validatedEnvSha !== targetSha) {
      throw new Error(
        `SALON_CLOSURE_BASELINE_SHA (${validatedEnvSha}) does not match expected commit SHA (${targetSha}).`,
      )
    }
  }

  return actualHead
}

export function validateLangTagForLocale(
  htmlLang: string,
  locale: ClosureLocale,
  expectedLangTag?: string,
): { readonly matches: boolean; readonly reason: string | null } {
  const bcp47ForLocale = new RegExp(
    `^${locale}(?:-(?:[a-z]{4}(?:-(?:[a-z]{2}|[0-9]{3}))?|[a-z]{2}|[0-9]{3}))?$`,
    'i',
  )

  if (expectedLangTag !== undefined) {
    if (!bcp47ForLocale.test(expectedLangTag)) {
      return {
        matches: false,
        reason: `expectedLangTag "${expectedLangTag}" is not a valid BCP-47 tag for locale "${locale}".`,
      }
    }
    if (!bcp47ForLocale.test(htmlLang)) {
      return {
        matches: false,
        reason: `Expected html[lang] matching strict BCP-47 tag "${locale}[-(Script)?][-(Region)?]", got "${htmlLang}".`,
      }
    }
    if (htmlLang.toLowerCase() !== expectedLangTag.toLowerCase()) {
      return {
        matches: false,
        reason: `Expected exact html[lang] "${expectedLangTag}", got "${htmlLang}".`,
      }
    }
    return { matches: true, reason: null }
  }

  if (!bcp47ForLocale.test(htmlLang)) {
    return {
      matches: false,
      reason: `Expected html[lang] matching strict BCP-47 tag "${locale}[-(Script)?][-(Region)?]", got "${htmlLang}".`,
    }
  }
  return { matches: true, reason: null }
}

/**
 * Verifies the document locale (strict BCP-47 match or exact `expectedLangTag`)
 * and computed CSS direction and full ancestor visibility of both `<html>` and
 * `rootSelector`.
 */
export async function checkRtlAndLocale(
  page: Page,
  locale: ClosureLocale,
  rootSelector?: string,
  expectedLangTag?: string,
): Promise<RtlCheckResult> {
  const expectedDir: 'rtl' | 'ltr' = locale === 'ar' ? 'rtl' : 'ltr'
  const snapshot = await page.evaluate((selector: string | undefined) => {
    const html = document.documentElement
    const htmlStyle = window.getComputedStyle(html)
    const target = selector ? document.querySelector(selector) : html
    if (selector && !target) {
      return {
        rootMissing: true,
        rootHidden: false,
        htmlLang: html.getAttribute('lang') ?? '',
        htmlDir: htmlStyle.direction.toLowerCase(),
        rootDir: '',
      }
    }
    const targetEl = target ?? html
    const targetStyle = window.getComputedStyle(targetEl)
    let hidden = false
    let current: Element | null = targetEl
    while (current) {
      if (current.hasAttribute('hidden') || current.getAttribute('aria-hidden') === 'true') {
        hidden = true
        break
      }
      const style = window.getComputedStyle(current)
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        style.visibility === 'collapse' ||
        Number.parseFloat(style.opacity) === 0
      ) {
        hidden = true
        break
      }
      current = current.parentElement
    }
    const rect = targetEl.getBoundingClientRect()
    const rootHidden = hidden || rect.width <= 0 || rect.height <= 0
    return {
      rootMissing: false,
      rootHidden,
      htmlLang: html.getAttribute('lang') ?? '',
      htmlDir: htmlStyle.direction.toLowerCase(),
      rootDir: targetStyle.direction.toLowerCase(),
    }
  }, rootSelector)

  const langCheck = validateLangTagForLocale(snapshot.htmlLang, locale, expectedLangTag)
  const dirMatches = snapshot.htmlDir === expectedDir && snapshot.rootDir === expectedDir

  let reason: string | null = null
  if (snapshot.rootMissing) {
    reason = `RTL root selector "${rootSelector}" was not found.`
  } else if (snapshot.rootHidden) {
    reason = `RTL root selector "${rootSelector ?? 'html'}" is not visible.`
  } else if (!langCheck.matches) {
    reason = langCheck.reason
  } else if (!dirMatches) {
    reason = `Expected computed direction "${expectedDir}", got html="${snapshot.htmlDir}", root="${snapshot.rootDir}".`
  }

  return {
    passed: !snapshot.rootMissing && !snapshot.rootHidden && langCheck.matches && dirMatches,
    expectedLocale: locale,
    expectedDir,
    htmlLang: snapshot.htmlLang,
    htmlDir: snapshot.htmlDir,
    rootDir: snapshot.rootDir,
    reason,
  }
}

/**
 * Verifies there is no page-level horizontal overflow at `expectedWidth`.
 */
export async function checkNoPageHorizontalOverflow(
  page: Page,
  expectedWidth: number,
): Promise<OverflowCheckResult> {
  const metrics = await page.evaluate(() => {
    const html = document.documentElement
    return {
      scrollWidth: html.scrollWidth,
      clientWidth: html.clientWidth,
      scrollX: window.scrollX,
    }
  })

  const overflowed = metrics.scrollWidth > expectedWidth || metrics.scrollWidth > metrics.clientWidth
  return {
    passed: !overflowed && metrics.scrollX === 0,
    expectedWidth,
    scrollWidth: metrics.scrollWidth,
    clientWidth: metrics.clientWidth,
    scrollX: metrics.scrollX,
    reason: overflowed
      ? `Horizontal overflow detected: scrollWidth=${metrics.scrollWidth}, clientWidth=${metrics.clientWidth}, expected<=${expectedWidth}.`
      : metrics.scrollX !== 0
        ? `Unexpected horizontal scroll offset window.scrollX=${metrics.scrollX}.`
        : null,
  }
}

export interface CheckTouchTargetsOptions {
  readonly policy: TouchTargetPolicy
  readonly width: ClosureViewportWidth
  readonly rootSelector?: string
  readonly selector?: string
  readonly excludeSelectors?: readonly string[]
  readonly minExpectedControls?: number
}

/**
 * Measures visible, enabled interactive controls against the active touch target
 * policy (strict `>= minPx`, no rounding tolerance) and fails closed when the
 * root surface is missing/hidden or fewer than `minExpectedControls` are found.
 */
export async function checkTouchTargets(
  page: Page,
  options: CheckTouchTargetsOptions,
): Promise<TouchTargetCheckResult> {
  const rule = shouldEnforceTouchTargets(options.policy, options.width)
  if (!rule.enforced) {
    return {
      passed: true,
      enforced: false,
      minPx: rule.minPx,
      checkedCount: 0,
      violations: [],
      reason: null,
    }
  }

  const minExpectedControls = options.minExpectedControls ?? 1
  const interactiveSelector =
    options.selector ??
    [
      'button',
      'a[href]',
      'input:not([type="hidden"])',
      'select',
      'textarea',
      '[role="button"]',
      '[role="link"]',
      '[role="checkbox"]',
      '[role="radio"]',
      '[role="switch"]',
      '[role="tab"]',
      '[role="combobox"]',
      '[role="menuitem"]',
      '[role="option"]',
      '[role="slider"]',
      'summary',
    ].join(', ')

  const raw = await page.evaluate(
    ({ rootSel, controlSel, excludeList, minPx }) => {
      const ALLOWED_TAGS = ['a', 'button', 'input', 'select', 'textarea', 'summary', 'div', 'span', 'li', 'label', 'tr', 'td', 'th', 'section', 'nav', 'header', 'main', 'footer', 'form', 'fieldset', 'legend', 'details', 'dialog', 'table']
      const ALLOWED_ROLES = ['button', 'link', 'tab', 'switch', 'checkbox', 'radio', 'combobox', 'menuitem', 'option', 'slider', 'textbox', 'spinbutton', 'searchbox', 'listbox', 'menu', 'menubar', 'tablist', 'tabpanel', 'dialog', 'alertdialog', 'gridcell', 'row', 'treeitem']
      const ALLOWED_INPUT_TYPES = ['text', 'email', 'password', 'number', 'tel', 'url', 'search', 'date', 'month', 'week', 'time', 'datetime-local', 'checkbox', 'radio', 'range', 'file', 'submit', 'reset', 'button', 'color', 'hidden']
      const root = rootSel ? document.querySelector(rootSel) : document.body
      if (!root) {
        return {
          rootMissing: true,
          rootHidden: false,
          checkedCount: 0,
          violations: [] as Array<{
            tag: string
            role: string | null
            labelHint: string
            width: number
            height: number
          }>,
        }
      }

      const rootStyle = window.getComputedStyle(root)
      const rootRect = root.getBoundingClientRect()
      const rootHidden =
        rootStyle.display === 'none' ||
        rootStyle.visibility === 'hidden' ||
        rootRect.width <= 0 ||
        rootRect.height <= 0
      if (rootHidden) {
        return {
          rootMissing: false,
          rootHidden: true,
          checkedCount: 0,
          violations: [],
        }
      }

      const nodes = Array.from(root.querySelectorAll<HTMLElement>(controlSel))
      const violations: Array<{
        tag: string
        role: string | null
        labelHint: string
        width: number
        height: number
      }> = []
      let checkedCount = 0

      for (const el of nodes) {
        if (excludeList.some((sel) => el.matches(sel) || el.closest(sel) !== null)) continue
        if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') continue
        if (el.closest('[hidden]') !== null) continue
        const style = window.getComputedStyle(el)
        if (
          style.display === 'none' ||
          style.visibility === 'hidden' ||
          style.visibility === 'collapse' ||
          Number.parseFloat(style.opacity) === 0
        ) {
          continue
        }
        const rect = el.getBoundingClientRect()
        if (rect.width <= 0 || rect.height <= 0) continue
        const isVisuallyHiddenSrOnly =
          style.position === 'absolute' &&
          style.overflow === 'hidden' &&
          rect.width <= 1 &&
          rect.height <= 1 &&
          (/^rect\(\s*0(?:px)?[,\s]+0(?:px)?[,\s]+0(?:px)?[,\s]+0(?:px)?\s*\)$/i.test(style.clip) ||
            style.clipPath === 'inset(50%)')
        if (isVisuallyHiddenSrOnly) continue

        checkedCount += 1
        if (rect.width < minPx || rect.height < minPx) {
          const rawTag = el.tagName.toLowerCase()
          const tag = ALLOWED_TAGS.includes(rawTag) ? rawTag : 'element'
          const rawRole = (el.getAttribute('role') ?? '').trim().toLowerCase()
          const safeRole = ALLOWED_ROLES.includes(rawRole) ? rawRole : null
          const rawType =
            rawTag === 'input' ? (el.getAttribute('type') ?? 'text').trim().toLowerCase() : ''
          const safeInputType =
            rawTag === 'input' ? (ALLOWED_INPUT_TYPES.includes(rawType) ? rawType : 'other') : ''
          const structuralKind = safeInputType
            ? `${tag}[type=${safeInputType}]`
            : safeRole
              ? `${tag}[role=${safeRole}]`
              : tag
          violations.push({
            tag,
            role: safeRole,
            labelHint: structuralKind,
            width: Math.round(rect.width * 10) / 10,
            height: Math.round(rect.height * 10) / 10,
          })
        }
      }

      return { rootMissing: false, rootHidden: false, checkedCount, violations }
    },
    {
      rootSel: options.rootSelector ?? null,
      controlSel: interactiveSelector,
      excludeList: [...(options.excludeSelectors ?? [])],
      minPx: rule.minPx,
    },
  )

  const sanitizedViolations: TouchTargetViolation[] = raw.violations.map((item) => ({
    tag: item.tag,
    role: item.role,
    labelHint: item.labelHint,
    width: item.width,
    height: item.height,
    minPx: rule.minPx,
  }))

  let reason: string | null = null
  if (raw.rootMissing) {
    reason = 'TOUCH_TARGETS_ROOT_MISSING: touch target root selector was not found.'
  } else if (raw.rootHidden) {
    reason = 'TOUCH_TARGETS_ROOT_HIDDEN: touch target root is not visible.'
  } else if (raw.checkedCount < minExpectedControls) {
    reason = `TOUCH_TARGETS_MIN_CONTROLS: expected at least ${minExpectedControls}, observed ${raw.checkedCount}.`
  } else if (sanitizedViolations.length > 0) {
    reason = `TOUCH_TARGETS_TOO_SMALL: ${sanitizedViolations.length} control(s) smaller than ${rule.minPx}px.`
  }

  return {
    passed: reason === null,
    enforced: true,
    minPx: rule.minPx,
    checkedCount: raw.checkedCount,
    violations: sanitizedViolations,
    reason,
  }
}

export interface CheckKeyboardNavigationOptions {
  readonly maxTabs?: number
  readonly minExpectedTabStops?: number
  readonly requiredFocusSelectors?: readonly string[]
  readonly dialogTrigger?: string
  readonly dialogSelector?: string
}

/**
 * Checks sequential `Tab`/`Shift+Tab` keyboard focus flow for traps (including
 * 2-element ping-pong cycles), verifies minimum tab stops and required focus
 * selectors, and when a dialog trigger is provided verifies Enter opens the
 * dialog, Escape closes it, and focus returns to the trigger.
 */
export async function checkKeyboardNavigation(
  page: Page,
  options: CheckKeyboardNavigationOptions = {},
): Promise<KeyboardCheckResult> {
  if (options.minExpectedTabStops !== undefined && options.minExpectedTabStops < 2) {
    throw new Error('minExpectedTabStops must be at least 2.')
  }
  const maxTabs = options.maxTabs ?? 12
  const minExpectedTabStops = options.minExpectedTabStops ?? 2
  const requiredSelectors = [...(options.requiredFocusSelectors ?? [])]
  const reachedFocusSelectors = new Set<string>()
  const seenSignatures: string[] = []
  let trapDetected = false
  let reason: string | null = null

  const activeFocusState = async (): Promise<{
    readonly sig: string
    readonly kind: string
    readonly maxInternalStops: number
  }> =>
    page.evaluate(() => {
      const ALLOWED_TAGS = ['a', 'button', 'input', 'select', 'textarea', 'summary', 'div', 'span', 'li', 'label', 'tr', 'td', 'th', 'section', 'nav', 'header', 'main', 'footer', 'form', 'fieldset', 'legend', 'details', 'dialog', 'table']
      const ALLOWED_ROLES = ['button', 'link', 'tab', 'switch', 'checkbox', 'radio', 'combobox', 'menuitem', 'option', 'slider', 'textbox', 'spinbutton', 'searchbox', 'listbox', 'menu', 'menubar', 'tablist', 'tabpanel', 'dialog', 'alertdialog', 'gridcell', 'row', 'treeitem']
      const ALLOWED_INPUT_TYPES = ['text', 'email', 'password', 'number', 'tel', 'url', 'search', 'date', 'month', 'week', 'time', 'datetime-local', 'checkbox', 'radio', 'range', 'file', 'submit', 'reset', 'button', 'color', 'hidden']
      const el = document.activeElement
      if (!el || el === document.body || el === document.documentElement) {
        return { sig: 'BODY', kind: 'BODY', maxInternalStops: 1 }
      }
      const rawTag = el.tagName.toLowerCase()
      const tag = ALLOWED_TAGS.includes(rawTag) ? rawTag : 'element'
      const rawRole = (el.getAttribute('role') ?? '').trim().toLowerCase()
      const safeRole = ALLOWED_ROLES.includes(rawRole) ? rawRole : null
      const rawType =
        rawTag === 'input' ? (el.getAttribute('type') ?? 'text').trim().toLowerCase() : ''
      const safeInputType =
        rawTag === 'input' ? (ALLOWED_INPUT_TYPES.includes(rawType) ? rawType : 'other') : ''
      const structuralKind = safeInputType
        ? `${tag}[type=${safeInputType}]`
        : safeRole
          ? `${tag}[role=${safeRole}]`
          : tag
      const kind = structuralKind
      const id = el.id ? `#${el.id}` : ''
      const testId = el.getAttribute('data-testid') ? `[data-testid=${el.getAttribute('data-testid')}]` : ''
      const role = el.getAttribute('role') ? `[role=${el.getAttribute('role')}]` : ''
      const rect = el.getBoundingClientRect()
      const sig = `${rawTag}${id}${testId}${role}@${Math.round(rect.x)},${Math.round(rect.y)}`
      let maxInternalStops = 1
      if (rawTag === 'input') {
        if (safeInputType === 'date' || safeInputType === 'month' || safeInputType === 'week') {
          maxInternalStops = 4
        } else if (safeInputType === 'time') {
          maxInternalStops = 5
        } else if (safeInputType === 'datetime-local') {
          maxInternalStops = 7
        }
      }
      return { sig, kind, maxInternalStops }
    })

  const recordMatchedFocusSelectors = async (): Promise<void> => {
    const matched = await page.evaluate((selectors: string[]) => {
      const el = document.activeElement
      if (!el || el === document.body || el === document.documentElement) return []
      return selectors.filter((selector) => {
        try {
          return el.matches(selector)
        } catch {
          return false
        }
      })
    }, requiredSelectors)
    for (const selector of matched) {
      reachedFocusSelectors.add(selector)
    }
  }

  const collapsedSignatures: string[] = []
  const collapsedKinds: string[] = []
  let consecutiveSameSig = 0
  let lastFocusState: {
    readonly sig: string
    readonly kind: string
    readonly maxInternalStops: number
  } | null = null

  for (let i = 0; i < maxTabs; i += 1) {
    await page.keyboard.press('Tab')
    if (requiredSelectors.length > 0) await recordMatchedFocusSelectors()
    const state = await activeFocusState()
    const sig = state.sig
    consecutiveSameSig = sig !== 'BODY' && seenSignatures.length > 0 && sig === seenSignatures[seenSignatures.length - 1] ? consecutiveSameSig + 1 : 1
    if (sig !== 'BODY' && consecutiveSameSig > state.maxInternalStops) {
      trapDetected = true
      reason = `KEYBOARD_TAB_TRAP: focus remained stuck on ${state.kind} after Tab.`
      break
    }
    if (sig === 'BODY') {
      collapsedSignatures.length = 0
      collapsedKinds.length = 0
    } else if (collapsedSignatures[collapsedSignatures.length - 1] !== sig) {
      collapsedSignatures.push(sig)
      collapsedKinds.push(state.kind)
    }
    const cLen = collapsedSignatures.length
    if (
      cLen >= 4 &&
      collapsedSignatures[cLen - 1] === collapsedSignatures[cLen - 3] &&
      collapsedSignatures[cLen - 2] === collapsedSignatures[cLen - 4] &&
      collapsedSignatures[cLen - 1] !== collapsedSignatures[cLen - 2]
    ) {
      trapDetected = true
      reason = `KEYBOARD_PING_PONG_TRAP: focus cycled between ${collapsedKinds[cLen - 2]} and ${collapsedKinds[cLen - 1]}.`
      break
    }
    seenSignatures.push(sig)
    lastFocusState = state
  }

  if (
    !trapDetected &&
    lastFocusState !== null &&
    lastFocusState.sig !== 'BODY' &&
    lastFocusState.maxInternalStops > 1
  ) {
    const tailState = lastFocusState
    const remainingExitTabs = Math.max(1, tailState.maxInternalStops - consecutiveSameSig + 1)
    let exitedTail = false
    for (let extra = 0; extra < remainingExitTabs; extra += 1) {
      await page.keyboard.press('Tab')
      if (requiredSelectors.length > 0) await recordMatchedFocusSelectors()
      const nextState = await activeFocusState()
      seenSignatures.push(nextState.sig)
      lastFocusState = nextState
      if (nextState.sig !== tailState.sig) {
        exitedTail = true
        if (nextState.sig === 'BODY') {
          collapsedSignatures.length = 0
          collapsedKinds.length = 0
        } else if (collapsedSignatures[collapsedSignatures.length - 1] !== nextState.sig) {
          collapsedSignatures.push(nextState.sig)
          collapsedKinds.push(nextState.kind)
          const cLen = collapsedSignatures.length
          if (
            cLen >= 4 &&
            collapsedSignatures[cLen - 1] === collapsedSignatures[cLen - 3] &&
            collapsedSignatures[cLen - 2] === collapsedSignatures[cLen - 4] &&
            collapsedSignatures[cLen - 1] !== collapsedSignatures[cLen - 2]
          ) {
            trapDetected = true
            reason = `KEYBOARD_PING_PONG_TRAP: focus cycled between ${collapsedKinds[cLen - 2]} and ${collapsedKinds[cLen - 1]}.`
          }
        }
        break
      }
    }
    if (!exitedTail && !trapDetected) {
      trapDetected = true
      reason = `KEYBOARD_TAB_TAIL_TRAP: focus did not exit ${tailState.kind} after Tab.`
    }
  }

  if (!trapDetected && seenSignatures.length >= 2 && lastFocusState !== null && lastFocusState.sig !== 'BODY') {
    const shiftState = lastFocusState
    const beforeShift = shiftState.sig
    let afterShift = beforeShift
    for (let step = 0; step < shiftState.maxInternalStops; step += 1) {
      await page.keyboard.press('Shift+Tab')
      afterShift = (await activeFocusState()).sig
      if (afterShift !== beforeShift) break
    }
    if (afterShift === beforeShift) {
      trapDetected = true
      reason = `KEYBOARD_SHIFT_TAB_TRAP: focus remained stuck on ${shiftState.kind} after Shift+Tab.`
    }
  }

  const tabStopsObserved = new Set(seenSignatures.filter((sig) => sig !== 'BODY')).size
  if (!trapDetected && tabStopsObserved < minExpectedTabStops) {
    reason =
      reason ??
      `KEYBOARD_MIN_TAB_STOPS: expected at least ${minExpectedTabStops}, observed ${tabStopsObserved}.`
  }

  const missingFocusSelectors = requiredSelectors.filter(
    (selector) => !reachedFocusSelectors.has(selector),
  )
  if (missingFocusSelectors.length > 0) {
    reason =
      reason ??
      `KEYBOARD_MISSING_FOCUS_SELECTORS: ${missingFocusSelectors.length} required selector(s) not reached.`
  }

  let dialogChecked = false
  let dialogOpenedWithEnter = false
  let dialogClosedWithEscape = false
  let focusRestoredToTrigger = false

  if (options.dialogTrigger) {
    dialogChecked = true
    const trigger: Locator = page.locator(options.dialogTrigger).first()
    const dialog: Locator = page.locator(options.dialogSelector ?? '[role="dialog"]').first()
    await page.evaluate(() => {
      const active = document.activeElement
      if (active instanceof HTMLElement) {
        active.blur()
      }
    })

    let reachedTrigger = false
    for (let i = 0; i < maxTabs; i += 1) {
      await page.keyboard.press('Tab')
      reachedTrigger = await trigger.evaluate((el) => document.activeElement === el)
      if (reachedTrigger) break
    }

    if (!reachedTrigger) {
      reason =
        reason ??
        `KEYBOARD_DIALOG_TRIGGER_NOT_REACHED: trigger was not reached via Tab within ${maxTabs} press(es).`
    } else if (await dialog.isVisible()) {
      reason = reason ?? 'KEYBOARD_DIALOG_ALREADY_VISIBLE: dialog was already visible before pressing Enter.'
    } else {
      await page.keyboard.press('Enter')

      try {
        await dialog.waitFor({ state: 'visible', timeout: 5_000 })
        dialogOpenedWithEnter = true
      } catch {
        reason = reason ?? 'KEYBOARD_DIALOG_NOT_OPENED: dialog did not open after pressing Enter.'
      }

      if (dialogOpenedWithEnter) {
        await page.keyboard.press('Escape')
        try {
          await dialog.waitFor({ state: 'hidden', timeout: 5_000 })
          dialogClosedWithEscape = true
        } catch {
          reason = reason ?? 'KEYBOARD_DIALOG_NOT_CLOSED: dialog did not close after pressing Escape.'
        }

        if (dialogClosedWithEscape) {
          focusRestoredToTrigger = await trigger.evaluate((el) => document.activeElement === el)
          if (!focusRestoredToTrigger) {
            reason =
              reason ??
              'KEYBOARD_DIALOG_FOCUS_NOT_RESTORED: focus was not restored to trigger after closing dialog.'
          }
        }
      }
    }
  }

  const dialogOk = !dialogChecked || (dialogOpenedWithEnter && dialogClosedWithEscape && focusRestoredToTrigger)
  return {
    passed:
      !trapDetected &&
      tabStopsObserved >= minExpectedTabStops &&
      missingFocusSelectors.length === 0 &&
      dialogOk,
    tabStopsObserved,
    trapDetected,
    missingFocusSelectors,
    dialogChecked,
    dialogOpenedWithEnter,
    dialogClosedWithEscape,
    focusRestoredToTrigger,
    reason,
  }
}

/**
 * Verifies every declared table keeps all visible headers intact, scrolls
 * inside its horizontal overflow container when wider than the container (and
 * at `width <= 820` when required), and allows every visible header and the
 * last-column cell to fit within the container clip bounds in both RTL and LTR
 * with zero window horizontal drift.
 */
export async function checkScrollableTableColumns(
  page: Page,
  tables: readonly TableColumnCheckSpec[],
  width: ClosureViewportWidth,
): Promise<readonly TableColumnCheckResult[]> {
  const results: TableColumnCheckResult[] = []

  for (const spec of tables) {
    const tableLocator = page.locator(spec.selector).first()
    const count = await tableLocator.count()
    if (count === 0) {
      results.push({
        passed: false,
        name: spec.name,
        observedHeaderCount: 0,
        expectedHeaderCount: spec.expectedHeaderCount,
        overflowX: null,
        tableScrollWidth: 0,
        containerClientWidth: 0,
        lastCellReachable: false,
        windowScrollXAfterScroll: 0,
        reason: `Table "${spec.name}" (${spec.selector}) was not found.`,
      })
      continue
    }

    const metrics = await tableLocator.evaluate(
      (tableEl, containerSel) => {
        const scrollingEl = document.scrollingElement
        const isExcluded = (node: Element): boolean =>
          node === document.body || node === document.documentElement || node === scrollingEl

        const findNearestScrollContainer = (el: Element): Element | null => {
          let current = el.parentElement
          while (current && !isExcluded(current)) {
            const overflowX = window.getComputedStyle(current).overflowX
            if (overflowX === 'auto' || overflowX === 'scroll') return current
            current = current.parentElement
          }
          return el.parentElement && !isExcluded(el.parentElement) ? el.parentElement : null
        }

        const resolveAncestorContainer = (el: Element, sel: string): Element | null => {
          let current = el.parentElement
          while (current && !isExcluded(current)) {
            if (current.matches(sel)) return current
            current = current.parentElement
          }
          return null
        }

        const headers = Array.from(
          tableEl.querySelectorAll<HTMLElement>('thead th, [role="columnheader"]'),
        )
        const visibleHeaders = headers.filter((th) => {
          const style = window.getComputedStyle(th)
          const rect = th.getBoundingClientRect()
          return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0
        })

        const container = containerSel
          ? resolveAncestorContainer(tableEl, containerSel)
          : findNearestScrollContainer(tableEl)
        const containerStyle = container ? window.getComputedStyle(container) : null
        return {
          headerCount: visibleHeaders.length,
          tableScrollWidth: tableEl.scrollWidth,
          containerClientWidth: container ? container.clientWidth : document.documentElement.clientWidth,
          overflowX: containerStyle ? containerStyle.overflowX : null,
          containerFound: container !== null,
        }
      },
      spec.containerSelector ?? null,
    )

    const headersMatch = metrics.headerCount === spec.expectedHeaderCount
    const exceedsContainer = metrics.tableScrollWidth > metrics.containerClientWidth + 1
    const hasScrollContainer = metrics.overflowX === 'auto' || metrics.overflowX === 'scroll'
    const requiresScroll = exceedsContainer || (spec.requireScrollContainerAtNarrow !== false && width <= 820)
    const containerOk = !requiresScroll || hasScrollContainer

    const clipCheck = await tableLocator.evaluate(
      (tableEl, containerSel) => {
        const scrollingEl = document.scrollingElement
        const isExcluded = (node: Element): boolean =>
          node === document.body || node === document.documentElement || node === scrollingEl

        const findNearestScrollContainer = (el: Element): Element | null => {
          let current = el.parentElement
          while (current && !isExcluded(current)) {
            const overflowX = window.getComputedStyle(current).overflowX
            if (overflowX === 'auto' || overflowX === 'scroll') return current
            current = current.parentElement
          }
          return el.parentElement && !isExcluded(el.parentElement) ? el.parentElement : null
        }

        const resolveAncestorContainer = (el: Element, sel: string): Element | null => {
          let current = el.parentElement
          while (current && !isExcluded(current)) {
            if (current.matches(sel)) return current
            current = current.parentElement
          }
          return null
        }

        const container = containerSel
          ? resolveAncestorContainer(tableEl, containerSel)
          : findNearestScrollContainer(tableEl)
        const containerOverflowX = container ? window.getComputedStyle(container).overflowX : null
        const canScrollContainer =
          container !== null &&
          (containerOverflowX === 'auto' || containerOverflowX === 'scroll')

        const scrollTargetIntoContainer = (target: Element) => {
          if (!canScrollContainer || !container) return
          const cRect = container.getBoundingClientRect()
          const portLeft = cRect.left + container.clientLeft
          const portRight = portLeft + container.clientWidth
          const rect = target.getBoundingClientRect()
          let delta = 0
          if (rect.left < portLeft) {
            delta = rect.left - portLeft
          } else if (rect.right > portRight) {
            delta = rect.right - portRight
          }
          if (delta !== 0) {
            if (typeof container.scrollTo === 'function') {
              container.scrollTo({ left: container.scrollLeft + delta, behavior: 'instant' })
            } else {
              container.scrollLeft += delta
            }
          }
        }

        const getClipBounds = () => {
          let left = 0
          let right = document.documentElement.clientWidth
          const clipElements: Element[] = []
          let current: Element | null = tableEl.parentElement
          while (current && current !== document.documentElement) {
            const overflowX = window.getComputedStyle(current).overflowX
            if (overflowX !== 'visible') {
              clipElements.push(current)
            }
            current = current.parentElement
          }
          if (container && !clipElements.includes(container)) {
            clipElements.push(container)
          }
          for (const el of clipElements) {
            const cRect = el.getBoundingClientRect()
            const portLeft = cRect.left + el.clientLeft
            const portRight = portLeft + el.clientWidth
            left = Math.max(left, portLeft)
            right = Math.min(right, portRight)
          }
          return { left, right }
        }

        const visibleHeaders = Array.from(
          tableEl.querySelectorAll<HTMLElement>('thead th, [role="columnheader"]'),
        ).filter((el) => {
          const style = window.getComputedStyle(el)
          const rect = el.getBoundingClientRect()
          return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0
        })

        const unclippedHeaders: number[] = []
        for (let i = 0; i < visibleHeaders.length; i += 1) {
          const th = visibleHeaders[i]
          scrollTargetIntoContainer(th)
          const clip = getClipBounds()
          const rect = th.getBoundingClientRect()
          if (rect.left < clip.left - 1 || rect.right > clip.right + 1) {
            unclippedHeaders.push(i)
          }
        }

        const bodyCells = Array.from(
          tableEl.querySelectorAll<HTMLElement>('tbody tr:first-child td, [role="rowgroup"] [role="row"]:first-child [role="cell"]'),
        ).filter((el) => {
          const style = window.getComputedStyle(el)
          const rect = el.getBoundingClientRect()
          return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0
        })
        const lastTarget = bodyCells[bodyCells.length - 1] ?? visibleHeaders[visibleHeaders.length - 1] ?? null

        let lastCellReachable = true
        if (lastTarget) {
          scrollTargetIntoContainer(lastTarget)
          const clip = getClipBounds()
          const rect = lastTarget.getBoundingClientRect()
          lastCellReachable =
            rect.width > 0 &&
            rect.height > 0 &&
            rect.left >= clip.left - 1 &&
            rect.right <= clip.right + 1
        }

        return {
          unclippedHeaders,
          lastCellReachable,
          windowScrollXAfterScroll: window.scrollX,
        }
      },
      spec.containerSelector ?? null,
    )

    let reason: string | null = null
    if (!headersMatch) {
      reason = `Table "${spec.name}" expected ${spec.expectedHeaderCount} visible headers, observed ${metrics.headerCount}.`
    } else if (!containerOk) {
      reason = `Table "${spec.name}" requires an overflow-x auto/scroll container at width=${width} (${metrics.tableScrollWidth}px vs ${metrics.containerClientWidth}px, got "${metrics.overflowX}").`
    } else if (clipCheck.unclippedHeaders.length > 0) {
      reason = `Table "${spec.name}" header index(es) [${clipCheck.unclippedHeaders.join(', ')}] remain clipped outside the scroll container after scrolling into view.`
    } else if (!clipCheck.lastCellReachable) {
      reason = `Table "${spec.name}" last cell could not be scrolled fully within the scroll container clip bounds.`
    } else if (clipCheck.windowScrollXAfterScroll !== 0) {
      reason = `Scrolling table "${spec.name}" caused window.scrollX=${clipCheck.windowScrollXAfterScroll}.`
    }

    results.push({
      passed:
        headersMatch &&
        containerOk &&
        clipCheck.unclippedHeaders.length === 0 &&
        clipCheck.lastCellReachable &&
        clipCheck.windowScrollXAfterScroll === 0,
      name: spec.name,
      observedHeaderCount: metrics.headerCount,
      expectedHeaderCount: spec.expectedHeaderCount,
      overflowX: metrics.overflowX,
      tableScrollWidth: metrics.tableScrollWidth,
      containerClientWidth: metrics.containerClientWidth,
      lastCellReachable: clipCheck.lastCellReachable,
      windowScrollXAfterScroll: clipCheck.windowScrollXAfterScroll,
      reason,
    })
  }

  return results
}

export interface ValidateFormattingOptions {
  readonly currency: GccCurrency
  readonly expectedDates?: readonly string[]
  readonly minExpectedCurrencyMatches?: number
  readonly locale?: ClosureLocale
  readonly timeZone?: string
}

export function validateSingleAmountText(
  rawValue: string,
  currency: GccCurrency,
  expectedDecimals: number,
): { readonly valid: boolean; readonly precisionViolation: boolean } {
  const cleaned = rawValue.replace(BIDI_MARKS_PATTERN, '').trim()
  if (cleaned === '') {
    return { valid: false, precisionViolation: false }
  }
  if (
    ARABIC_INDIC_DIGIT_PATTERN.test(cleaned) ||
    EASTERN_ARABIC_INDIC_DIGIT_PATTERN.test(cleaned)
  ) {
    return { valid: false, precisionViolation: false }
  }
  const tokenGroup = buildCurrencyTokenGroup(currency)
  const strictNum = `[+-]?(?:0|[1-9]\\d{0,2}(?:,\\d{3})*|[1-9]\\d*)\\.\\d{${expectedDecimals}}`
  const genericNum = '[+-]?(?:0|[1-9]\\d{0,2}(?:,\\d{3})*|[1-9]\\d*)(?:\\.\\d+)?'
  const strictFull = new RegExp(`^(?:${tokenGroup}\\s*${strictNum}|${strictNum}\\s*${tokenGroup})$`)
  if (strictFull.test(cleaned)) {
    return { valid: true, precisionViolation: false }
  }
  const genericFull = new RegExp(`^(?:${tokenGroup}\\s*${genericNum}|${genericNum}\\s*${tokenGroup})$`)
  if (genericFull.test(cleaned)) {
    return { valid: false, precisionViolation: true }
  }
  return { valid: false, precisionViolation: false }
}

const GCC_AMOUNT_TOKEN_SHAPE_PATTERN =
  '(?:KWD|BHD|OMR|SAR|AED|QAR|د\\.ك\\.?|د\\.ب\\.?|ر\\.ع\\.?|ر\\.س\\.?|د\\.إ\\.?|ر\\.ق\\.?)'
const MASKED_AMOUNT_SHAPE_PATTERN = new RegExp(
  `^(?:${GCC_AMOUNT_TOKEN_SHAPE_PATTERN} ?[+-]?[#.,]+|[+-]?[#.,]+ ?${GCC_AMOUNT_TOKEN_SHAPE_PATTERN})$`,
)
const MASKED_NAN_OR_INFINITY_SHAPE_PATTERN = new RegExp(
  '^(?:(?:KWD|BHD|OMR|SAR|AED|QAR) ?(?:NaN|-?Infinity)|(?:NaN|-?Infinity) ?(?:KWD|BHD|OMR|SAR|AED|QAR))$',
  'i',
)

/**
 * Produces a PII-safe masked shape for a formatting diagnostic amount, e.g.
 * `KWD 0.000` -> `KWD #.###` or `د.ك 12.000` -> `د.ك #.###`. Real digits,
 * names, and arbitrary DOM text can never pass through: anything that does not
 * reduce to a GCC currency token plus a numeric shape (or NaN/Infinity) maps to
 * `UNKNOWN_SHAPE`.
 */
export function maskAmountShapeForDiagnostic(raw: string): string {
  const masked = raw
    .replace(BIDI_MARKS_PATTERN, '')
    .replace(/[0-9]/g, '#')
    .replace(/[ \t\u00A0\u202F]+/g, ' ')
    .trim()
  if (MASKED_NAN_OR_INFINITY_SHAPE_PATTERN.test(masked)) {
    return 'NAN_OR_INFINITY_AMOUNT'
  }
  if (!MASKED_AMOUNT_SHAPE_PATTERN.test(masked)) {
    return 'UNKNOWN_SHAPE'
  }
  return masked.length > 32 ? masked.slice(0, 32) : masked
}

function collectCurrencyMatches(
  text: string,
  currency: GccCurrency,
  expectedDecimals: number,
): {
  readonly count: number
  readonly precisionViolations: string[]
  readonly malformedAmounts: string[]
} {
  const tokenGroup = buildCurrencyTokenGroup(currency)
  const strictAmountPattern = new RegExp(
    `^-?(?:0|[1-9]\\d{0,2}(?:,\\d{3})*|[1-9]\\d*)\\.\\d{${expectedDecimals}}$`,
  )
  const genericGroupedOrPlainPattern = /^-?(?:0|[1-9]\d{0,2}(?:,\d{3})*|[1-9]\d*)(?:\.\d+)?$/
  const digitAtom = '[\\d\\u0660-\\u0669\\u06F0-\\u06F9]'
  const attachedSuffix = '(?:[eE][+-]?[\\w.-]*|[A-Za-z_][\\w.-]*)?'
  const spacedGrouped = `${digitAtom}+(?:[ \\u00A0\\u202F]${digitAtom}+)+(?:[.,]${digitAtom}*)*`
  const plainNumber = `[\\d\\u0660-\\u0669\\u06F0-\\u06F9.,]+`
  const numberToken = `([+-]?(?:${spacedGrouped}|${plainNumber})${attachedSuffix})`
  const currencyPattern = new RegExp(
    `(?:${tokenGroup}\\s*${numberToken}(?![\\d.,])|(?<![\\d\\u0660-\\u0669\\u06F0-\\u06F9.,:/-])${numberToken}\\s*${tokenGroup})`,
    'g',
  )

  const precisionViolations: string[] = []
  const malformedAmounts: string[] = []
  let count = 0

  let match: RegExpExecArray | null = currencyPattern.exec(text)
  while (match !== null) {
    count += 1
    let rawNumber = match[1] ?? match[2] ?? ''
    const isTokenFirst = match[1] !== undefined
    if (isTokenFirst && (rawNumber.endsWith('.') || rawNumber.endsWith(','))) {
      const nextChar = text[match.index + match[0].length] ?? ''
      if (nextChar === '' || /\s/.test(nextChar)) {
        rawNumber = rawNumber.slice(0, -1)
      }
    }
    const normalized = rawNumber.replace(/^\+/, '')
    if (
      ARABIC_INDIC_DIGIT_PATTERN.test(rawNumber) ||
      EASTERN_ARABIC_INDIC_DIGIT_PATTERN.test(rawNumber)
    ) {
      malformedAmounts.push(sanitizeText(match[0], 32))
    } else if (strictAmountPattern.test(normalized)) {
      // Exact grouping and decimal precision.
    } else if (genericGroupedOrPlainPattern.test(normalized)) {
      precisionViolations.push(sanitizeText(match[0], 32))
    } else {
      malformedAmounts.push(sanitizeText(match[0], 32))
    }
    match = currencyPattern.exec(text)
  }

  const badKeywordAmountPattern = new RegExp(
    `(?:${tokenGroup}\\s*(?:NaN|-?Infinity)|(?:NaN|-?Infinity)\\s*${tokenGroup})`,
    'gi',
  )
  let badMatch: RegExpExecArray | null = badKeywordAmountPattern.exec(text)
  while (badMatch !== null) {
    malformedAmounts.push(sanitizeText(badMatch[0], 32))
    badMatch = badKeywordAmountPattern.exec(text)
  }

  return { count, precisionViolations, malformedAmounts }
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return false
  const date = new Date(Date.UTC(year, month - 1, day))
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  )
}

function validateGregorianDateToken(raw: string): boolean {
  const trimmed = raw.trim()
  if (trimmed === '' || /invalid\s+date|nan/i.test(trimmed)) return false
  if (HIJRI_DATE_PATTERN.test(trimmed)) return false
  if (ARABIC_INDIC_DIGIT_PATTERN.test(trimmed) || EASTERN_ARABIC_INDIC_DIGIT_PATTERN.test(trimmed)) {
    return false
  }

  const isoMatch = GREGORIAN_ISO_DATE_PATTERN.exec(trimmed)
  if (isoMatch) {
    return isValidCalendarDate(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]))
  }

  const slashMatch = GREGORIAN_SLASH_DATE_PATTERN.exec(trimmed)
  if (slashMatch) {
    const a = Number(slashMatch[1])
    const b = Number(slashMatch[2])
    const year = Number(slashMatch[3])
    if (a > 12 && b <= 12) {
      return isValidCalendarDate(year, b, a)
    }
    if (b > 12 && a <= 12) {
      return isValidCalendarDate(year, a, b)
    }
    if (a <= 12 && b <= 12) {
      return isValidCalendarDate(year, b, a)
    }
    return false
  }

  const dmyMatch = GREGORIAN_DAY_MONTH_YEAR_PATTERN.exec(trimmed)
  if (dmyMatch) {
    const day = Number(dmyMatch[1])
    const monthKey = dmyMatch[2].toLowerCase().replace(/\s+/g, ' ')
    const month = GREGORIAN_MONTH_MAP[monthKey]
    const year = Number(dmyMatch[3])
    return month !== undefined && isValidCalendarDate(year, month, day)
  }

  const mdyMatch = GREGORIAN_MONTH_DAY_YEAR_PATTERN.exec(trimmed)
  if (mdyMatch) {
    const monthKey = mdyMatch[1].toLowerCase().replace(/\s+/g, ' ')
    const month = GREGORIAN_MONTH_MAP[monthKey]
    const day = Number(mdyMatch[2])
    const year = Number(mdyMatch[3])
    return month !== undefined && isValidCalendarDate(year, month, day)
  }

  return false
}

/**
 * Validates rendered text for PosPay GCC formatting rules:
 * - Western Latin digits only (zero Arabic-Indic or Eastern Arabic-Indic digits)
 * - Gregorian dates only (Hijri markers with date context rejected; person names safe)
 * - Both ISO codes and Arabic GCC currency symbols checked with exact decimals
 * - Rejects malformed amounts (`NaN`, `Infinity`, wrong decimal count, non-Latin digits)
 * - Requires at least `minExpectedCurrencyMatches` (default `1`) currency matches
 */
export function validateFormattingSegments(
  segments: readonly string[],
  fullText: string,
  options: ValidateFormattingOptions,
): FormattingCheckResult {
  const expectedDecimals = GCC_CURRENCY_DECIMALS[options.currency]
  const minExpectedCurrencyMatches = options.minExpectedCurrencyMatches ?? 1
  const hasArabicIndicDigits = ARABIC_INDIC_DIGIT_PATTERN.test(fullText)
  const hasEasternArabicIndicDigits = EASTERN_ARABIC_INDIC_DIGIT_PATTERN.test(fullText)
  const hasHijriDateMarker = HIJRI_DATE_PATTERN.test(fullText)

  let currencyMatchesCount = 0
  const precisionViolations: string[] = []
  const segmentedMalformedAmounts: string[] = []
  for (const segment of segments) {
    const segmentScan = collectCurrencyMatches(segment, options.currency, expectedDecimals)
    currencyMatchesCount += segmentScan.count
    precisionViolations.push(...segmentScan.precisionViolations)
    segmentedMalformedAmounts.push(...segmentScan.malformedAmounts)
  }
  const malformedAmounts = [...segmentedMalformedAmounts]
  if (MALFORMED_AMOUNT_TOKEN_PATTERN.test(fullText) && malformedAmounts.length === 0) {
    malformedAmounts.push('NaN/Infinity')
  }

  const missingExpectedDates: string[] = []
  for (const expectedDate of options.expectedDates ?? []) {
    if (!fullText.includes(expectedDate)) {
      missingExpectedDates.push(expectedDate)
    }
  }

  let reason: string | null = null
  if (hasArabicIndicDigits) {
    reason = 'Detected Arabic-Indic digits (expected Western Latin digits).'
  } else if (hasEasternArabicIndicDigits) {
    reason = 'Detected Eastern Arabic-Indic digits (expected Western Latin digits).'
  } else if (hasHijriDateMarker) {
    reason = 'Detected Hijri calendar marker (expected Gregorian dates only).'
  } else if (malformedAmounts.length > 0) {
    reason = `Detected malformed monetary amount(s): ${malformedAmounts.join(', ')}.`
  } else if (precisionViolations.length > 0) {
    reason = `Currency precision mismatch for ${options.currency} (expected ${expectedDecimals} decimals).`
  } else if (currencyMatchesCount < minExpectedCurrencyMatches) {
    reason = `Expected at least ${minExpectedCurrencyMatches} ${options.currency} formatted amount(s), observed ${currencyMatchesCount}.`
  } else if (missingExpectedDates.length > 0) {
    reason = `Missing expected Gregorian dates: ${missingExpectedDates.join(', ')}.`
  }

  return {
    passed: reason === null,
    currency: options.currency,
    expectedDecimals,
    currencyMatchesCount,
    hasArabicIndicDigits,
    hasEasternArabicIndicDigits,
    hasHijriDateMarker,
    currencyPrecisionViolations: precisionViolations,
    malformedAmounts,
    missingExpectedDates,
    missingSelectors: [],
    invalidDates: [],
    reason,
  }
}

export function validateFormattingText(
  text: string,
  options: ValidateFormattingOptions,
): FormattingCheckResult {
  return validateFormattingSegments([text], text, options)
}

export interface CheckPageFormattingOptions extends ValidateFormattingOptions {
  readonly rootSelector?: string
  readonly amountSelectors?: readonly string[]
  readonly dateSelectors?: readonly string[]
  readonly noMonetaryValuesOnScreen?: boolean
  readonly noDatesOnScreen?: boolean
}

/**
 * Extracts visible text from `rootSelector` (or `document.body`) plus explicit
 * targeted `amountSelectors` / `dateSelectors`, and validates all GCC
 * formatting invariants. Fails closed when `amountSelectors` or `dateSelectors`
 * are omitted unless `noMonetaryValuesOnScreen: true` / `noDatesOnScreen: true`
 * is explicitly declared.
 */
export async function checkPageFormatting(
  page: Page,
  options: CheckPageFormattingOptions,
): Promise<FormattingCheckResult> {
  const amountSelectorsDeclared =
    options.amountSelectors !== undefined && options.amountSelectors.length > 0
  const dateSelectorsDeclared =
    options.dateSelectors !== undefined && options.dateSelectors.length > 0
  const missingDeclarationReasons: string[] = []
  if (!amountSelectorsDeclared && options.noMonetaryValuesOnScreen !== true) {
    missingDeclarationReasons.push(
      'amountSelectors must be non-empty unless noMonetaryValuesOnScreen: true is set',
    )
  }
  if (!dateSelectorsDeclared && options.noDatesOnScreen !== true) {
    missingDeclarationReasons.push(
      'dateSelectors must be non-empty unless noDatesOnScreen: true is set',
    )
  }

  const effectiveMinExpectedCurrencyMatches =
    options.minExpectedCurrencyMatches ?? (options.noMonetaryValuesOnScreen === true ? 0 : 1)

  const snapshot = await page.evaluate(
    ({ rootSel, amountSels, dateSels }) => {
      const target = rootSel ? document.querySelector(rootSel) : document.body
      const bodyText = target instanceof HTMLElement ? target.innerText : (target?.textContent ?? '')

      const segments: string[] = []
      if (target !== null) {
        let buffer = ''
        const flush = () => {
          const trimmed = buffer.trim()
          if (trimmed.length > 0) {
            segments.push(trimmed)
          }
          buffer = ''
        }
        const walk = (node: Node) => {
          if (node.nodeType === Node.TEXT_NODE) {
            buffer += node.nodeValue ?? ''
            return
          }
          if (node.nodeType !== Node.ELEMENT_NODE) {
            return
          }
          const el = node as Element
          const tag = el.tagName.toUpperCase()
          if (
            tag === 'SCRIPT'
            || tag === 'STYLE'
            || tag === 'NOSCRIPT'
            || tag === 'TEMPLATE'
            || tag === 'SVG'
          ) {
            return
          }
          if (el.hasAttribute('hidden')) {
            return
          }
          const style = window.getComputedStyle(el)
          if (
            style.display === 'none'
            || style.visibility === 'hidden'
            || style.visibility === 'collapse'
          ) {
            return
          }
          if (tag === 'BR') {
            buffer += '\n'
            return
          }
          const isBoundary = style.display !== 'inline' && style.display !== 'contents'
          if (isBoundary) {
            flush()
          }
          for (const child of Array.from(el.childNodes)) {
            walk(child)
          }
          if (isBoundary) {
            flush()
          }
        }
        walk(target)
        flush()
      }

      const readSelectors = (selectors: readonly string[]) =>
        selectors.map((selector) => {
          const nodes = Array.from(document.querySelectorAll(selector))
          const values = nodes
            .map((node) => (node instanceof HTMLElement ? node.innerText : (node.textContent ?? '')).trim())
            .filter((value) => value.length > 0)
          return { selector, found: nodes.length > 0, values }
        })

      return {
        rootMissing: Boolean(rootSel && !target),
        bodyText,
        amounts: readSelectors(amountSels),
        dates: readSelectors(dateSels),
        segments,
      }
    },
    {
      rootSel: options.rootSelector ?? null,
      amountSels: [...(options.amountSelectors ?? [])],
      dateSels: [...(options.dateSelectors ?? [])],
    },
  )

  const baseResult = validateFormattingSegments(
    snapshot.segments.length > 0 ? snapshot.segments : [snapshot.bodyText],
    snapshot.bodyText,
    {
      currency: options.currency,
      expectedDates: options.expectedDates,
      minExpectedCurrencyMatches: effectiveMinExpectedCurrencyMatches,
      locale: options.locale,
      timeZone: options.timeZone,
    },
  )

  const missingSelectors: string[] = []
  const malformedAmounts = [...baseResult.malformedAmounts]
  const currencyPrecisionViolations = [...baseResult.currencyPrecisionViolations]
  const invalidDates: string[] = []
  let currencyMatchesCount = baseResult.currencyMatchesCount

  if (snapshot.rootMissing && options.rootSelector) {
    missingSelectors.push(options.rootSelector)
  }

  for (const entry of snapshot.amounts) {
    if (!entry.found || entry.values.length === 0) {
      missingSelectors.push(entry.selector)
      continue
    }
    for (const value of entry.values) {
      const single = validateSingleAmountText(value, options.currency, baseResult.expectedDecimals)
      if (single.valid) {
        currencyMatchesCount = Math.max(currencyMatchesCount, 1)
      } else if (single.precisionViolation) {
        const item = `${entry.selector}:${sanitizeText(value, 32)}`
        if (!currencyPrecisionViolations.includes(item)) {
          currencyPrecisionViolations.push(item)
        }
      } else {
        const item = `${entry.selector}:${sanitizeText(value, 32)}`
        if (!malformedAmounts.includes(item)) {
          malformedAmounts.push(item)
        }
      }
    }
  }

  for (const entry of snapshot.dates) {
    if (!entry.found || entry.values.length === 0) {
      missingSelectors.push(entry.selector)
      continue
    }
    for (const value of entry.values) {
      if (!validateGregorianDateToken(value)) {
        invalidDates.push(`${entry.selector}:${sanitizeText(value, 32)}`)
      }
    }
  }

  let reason = baseResult.reason
  if (missingDeclarationReasons.length > 0) {
    reason = `Missing explicit formatting declarations: ${missingDeclarationReasons.join('; ')}.`
  } else if (missingSelectors.length > 0) {
    reason = `Missing or empty formatting selector(s): ${missingSelectors.join(', ')}.`
  } else if (invalidDates.length > 0) {
    reason = `Invalid or non-Gregorian date value(s): ${invalidDates.join(', ')}.`
  } else if (malformedAmounts.length > 0) {
    reason = `Detected malformed monetary amount(s): ${malformedAmounts.join(', ')}.`
  } else if (currencyPrecisionViolations.length > 0) {
    reason = `Currency precision mismatch for ${options.currency} (expected ${baseResult.expectedDecimals} decimals).`
  } else if (currencyMatchesCount < effectiveMinExpectedCurrencyMatches) {
    reason = `Expected at least ${effectiveMinExpectedCurrencyMatches} ${options.currency} formatted amount(s), observed ${currencyMatchesCount}.`
  }

  return {
    ...baseResult,
    passed: reason === null,
    currencyMatchesCount,
    currencyPrecisionViolations,
    malformedAmounts,
    missingSelectors,
    invalidDates,
    reason,
  }
}

export interface CaptureSanitizedScreenshotOptions {
  readonly outputPath: string
  readonly redactSelectors: readonly string[]
  readonly noExtraScreenPii?: boolean
  readonly fullPage?: boolean
}

/**
 * Captures a PNG screenshot after masking default sensitive selectors and
 * explicit caller-declared per-screen redaction selectors. Refuses an empty
 * `redactSelectors` list unless `noExtraScreenPii: true` is explicitly set.
 */
export async function captureSanitizedViewportScreenshot(
  page: Page,
  options: CaptureSanitizedScreenshotOptions,
): Promise<string> {
  if (options.redactSelectors.length === 0 && options.noExtraScreenPii !== true) {
    throw new Error(
      'captureSanitizedViewportScreenshot requires explicit redactSelectors, or noExtraScreenPii: true when no extra PII appears on screen.',
    )
  }

  const defaultRedactSelectors = [
    'input[type="password"]',
    '[data-sensitive="true"]',
    '[data-redact="true"]',
  ]
  const mask: Locator[] = []
  for (const selector of defaultRedactSelectors) {
    const locator = page.locator(selector)
    if ((await locator.count()) > 0) {
      mask.push(locator)
    }
  }
  for (const selector of options.redactSelectors) {
    const locator = page.locator(selector)
    if ((await locator.count()) === 0) {
      throw new Error(
        `Required redaction selector "${selector}" matched 0 elements before screenshot capture.`,
      )
    }
    mask.push(locator)
  }

  const resolvedPath = path.resolve(options.outputPath)
  mkdirSync(path.dirname(resolvedPath), { recursive: true })
  await page.screenshot({
    path: resolvedPath,
    fullPage: options.fullPage ?? false,
    mask,
    animations: 'disabled',
  })
  return resolvedPath
}

export interface AuditSalonViewportSurfaceOptions {
  readonly station: string
  readonly screen: string
  readonly role: string
  readonly layout: ClosureLayout
  readonly touchPolicy: TouchTargetPolicy
  readonly currency: GccCurrency
  readonly rootSelector?: string
  readonly expectedDates?: readonly string[]
  readonly amountSelectors?: readonly string[]
  readonly dateSelectors?: readonly string[]
  readonly noMonetaryValuesOnScreen?: boolean
  readonly noDatesOnScreen?: boolean
  readonly expectedLangTag?: string
  readonly minExpectedCurrencyMatches?: number
  readonly minExpectedControls?: number
  readonly tables?: readonly TableColumnCheckSpec[]
  readonly keyboard?: CheckKeyboardNavigationOptions
  readonly screenshotPath?: string
  readonly redactSelectors?: readonly string[]
  readonly noExtraScreenPii?: boolean
  readonly excludeTouchSelectors?: readonly string[]
  readonly timeZone?: string
  readonly outcomeOverride?: 'blocked' | 'skipped'
}

/**
 * Sets the viewport to `layout`, runs the non-mutating checks in order (RTL and
 * locale, horizontal overflow, touch targets, scrollable table columns, and
 * page formatting), optionally captures a sanitized screenshot (requiring
 * explicit `redactSelectors` or `noExtraScreenPii: true`), and only then runs
 * keyboard navigation traversal so focus wrapping cannot perturb formatting or
 * screenshot capture. Records a `ViewportMeasurementRecord`. Never counts
 * `skipped` or `blocked` outcomes as `passed`.
 */
export async function auditSalonViewportSurface(
  page: Page,
  options: AuditSalonViewportSurfaceOptions,
): Promise<ViewportMeasurementRecord> {
  if (options.screenshotPath !== undefined) {
    if (options.redactSelectors === undefined) {
      throw new Error(
        `Screen "${options.screen}" supplied screenshotPath without explicit redactSelectors.`,
      )
    }
    if (options.redactSelectors.length === 0 && options.noExtraScreenPii !== true) {
      throw new Error(
        `Screen "${options.screen}" supplied empty redactSelectors without noExtraScreenPii: true.`,
      )
    }
  }

  await page.setViewportSize({
    width: options.layout.width,
    height: options.layout.height,
  })

  const rtl = await checkRtlAndLocale(
    page,
    options.layout.locale,
    options.rootSelector,
    options.expectedLangTag,
  )
  const overflow = await checkNoPageHorizontalOverflow(page, options.layout.width)
  const touchTargets = await checkTouchTargets(page, {
    policy: options.touchPolicy,
    width: options.layout.width,
    rootSelector: options.rootSelector,
    excludeSelectors: options.excludeTouchSelectors,
    minExpectedControls: options.minExpectedControls,
  })
  const tables = await checkScrollableTableColumns(page, options.tables ?? [], options.layout.width)
  const formatting = await checkPageFormatting(page, {
    currency: options.currency,
    expectedDates: options.expectedDates,
    rootSelector: options.rootSelector,
    amountSelectors: options.amountSelectors,
    dateSelectors: options.dateSelectors,
    noMonetaryValuesOnScreen: options.noMonetaryValuesOnScreen,
    noDatesOnScreen: options.noDatesOnScreen,
    minExpectedCurrencyMatches: options.minExpectedCurrencyMatches,
    locale: options.layout.locale,
    timeZone: options.timeZone,
  })

  const screenshotPath = options.screenshotPath
    ? await captureSanitizedViewportScreenshot(page, {
        outputPath: options.screenshotPath,
        redactSelectors: options.redactSelectors ?? [],
        noExtraScreenPii: options.noExtraScreenPii,
      })
    : null

  const keyboard = await checkKeyboardNavigation(page, options.keyboard)

  const allPassed =
    rtl.passed &&
    overflow.passed &&
    touchTargets.passed &&
    keyboard.passed &&
    tables.every((t) => t.passed) &&
    formatting.passed

  const status: ViewportOutcomeStatus =
    options.outcomeOverride ?? (allPassed ? 'passed' : 'failed')

  return {
    station: options.station,
    screen: options.screen,
    role: options.role,
    locale: options.layout.locale,
    dir: options.layout.dir,
    width: options.layout.width,
    height: options.layout.height,
    touchPolicy: options.touchPolicy,
    status,
    overflow,
    rtl,
    touchTargets,
    keyboard,
    tables,
    formatting,
    screenshotPath,
    capturedAt: new Date().toISOString(),
  }
}

export interface ViewportMatrixCompletenessOptions {
  readonly requireScreenshots?: boolean
}

export interface ViewportMatrixCompletenessResult {
  readonly complete: boolean
  readonly missingByScreen: Readonly<Record<string, readonly string[]>>
  readonly nonPassingByScreen: Readonly<Record<string, readonly string[]>>
  readonly conflictingByScreen: Readonly<Record<string, readonly string[]>>
  readonly missingScreenshotsByScreen: Readonly<Record<string, readonly string[]>>
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  )
  return `{${entries.map(([key, val]) => `${JSON.stringify(key)}:${stableStringify(val)}`).join(',')}}`
}

function viewportRecordSignature(entry: ViewportMeasurementRecord): string {
  const { capturedAt: _capturedAt, ...rest } = entry
  return stableStringify(rest)
}

/**
 * Verifies that every required screen has all 8 distinct `(locale, width)`
 * layout records with status `'passed'`, zero conflicting or non-passing
 * records for any pair, and non-empty `screenshotPath` on every passing record
 * (unless `requireScreenshots: false` is explicitly passed).
 */
export function evaluateViewportMatrixCompleteness(
  viewports: readonly ViewportMeasurementRecord[],
  requiredScreens: readonly string[],
  options: ViewportMatrixCompletenessOptions = {},
): ViewportMatrixCompletenessResult {
  const requireScreenshots = options.requireScreenshots ?? true
  const missingByScreen: Record<string, readonly string[]> = {}
  const nonPassingByScreen: Record<string, readonly string[]> = {}
  const conflictingByScreen: Record<string, readonly string[]> = {}
  const missingScreenshotsByScreen: Record<string, readonly string[]> = {}

  for (const screen of requiredScreens) {
    const records = viewports.filter((entry) => entry.screen === screen)
    const missing: string[] = []
    const nonPassing: string[] = []
    const conflicting: string[] = []
    const missingScreenshots: string[] = []

    for (const layout of SALON_CLOSURE_LAYOUTS) {
      const matching = records.filter(
        (entry) => entry.locale === layout.locale && entry.width === layout.width,
      )
      if (matching.length === 0) {
        missing.push(layout.key)
        continue
      }

      if (matching.length > 1) {
        const distinctSignatures = new Set(matching.map(viewportRecordSignature))
        if (distinctSignatures.size > 1) {
          const distinctStatuses = Array.from(new Set(matching.map((entry) => entry.status))).sort()
          conflicting.push(
            distinctStatuses.length > 1
              ? `${layout.key}:${distinctStatuses.join('|')}`
              : `${layout.key}:conflicting-records(${distinctSignatures.size})`,
          )
        }
      }

      let layoutMismatched = false
      for (const entry of matching) {
        if (
          entry.dir !== layout.dir ||
          entry.height !== layout.height ||
          entry.rtl.expectedDir !== layout.dir ||
          entry.overflow.expectedWidth !== layout.width
        ) {
          nonPassing.push(`${layout.key}:layout-mismatch(dir=${entry.dir},height=${entry.height})`)
          layoutMismatched = true
        }
      }
      if (layoutMismatched) {
        continue
      }

      const nonPassingEntry = matching.find((entry) => entry.status !== 'passed')
      if (nonPassingEntry) {
        nonPassing.push(`${layout.key}:${nonPassingEntry.status}`)
        continue
      }

      if (
        requireScreenshots &&
        matching.some((entry) => typeof entry.screenshotPath !== 'string' || entry.screenshotPath.trim() === '')
      ) {
        missingScreenshots.push(layout.key)
      }
    }

    if (missing.length > 0) missingByScreen[screen] = missing
    if (nonPassing.length > 0) nonPassingByScreen[screen] = nonPassing
    if (conflicting.length > 0) conflictingByScreen[screen] = conflicting
    if (missingScreenshots.length > 0) missingScreenshotsByScreen[screen] = missingScreenshots
  }

  return {
    complete:
      Object.keys(missingByScreen).length === 0 &&
      Object.keys(nonPassingByScreen).length === 0 &&
      Object.keys(conflictingByScreen).length === 0 &&
      Object.keys(missingScreenshotsByScreen).length === 0,
    missingByScreen,
    nonPassingByScreen,
    conflictingByScreen,
    missingScreenshotsByScreen,
  }
}

/**
 * Validates commit SHAs, scrubs credential-like strings, creates the parent
 * directory, and writes the closure evidence bundle as JSON.
 */
export function writeSanitizedClosureEvidence(
  evidence: ClosureEvidenceBundle,
  outputPath: string,
): string {
  const validatedBaseline = assertValidBaselineSha(evidence.baselineSha)
  const validatedAuditBase =
    evidence.auditBaseSha !== undefined
      ? assertValidBaselineSha(evidence.auditBaseSha)
      : undefined

  const sanitizedBundle = scrubUnknownForEvidence({
    ...evidence,
    baselineSha: validatedBaseline,
    ...(validatedAuditBase !== undefined ? { auditBaseSha: validatedAuditBase } : {}),
  })

  const resolvedPath = path.resolve(outputPath)
  mkdirSync(path.dirname(resolvedPath), { recursive: true })
  writeFileSync(resolvedPath, `${JSON.stringify(sanitizedBundle, null, 2)}\n`, 'utf8')
  return resolvedPath
}
