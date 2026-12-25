import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import type {
  APIRequestContext,
  APIResponse,
  Browser,
  BrowserContext,
  Locator,
  Page,
} from '@playwright/test'
import type pg from 'pg'
import { assertClosureRuntimeReady } from '../../salon-closure.config'
import {
  assertControlCompanyUnchanged,
  assertDenialsVerifiedBeforeJourney,
  assertZeroExternalEgress,
  captureControlCompanySnapshot,
  createIsolatedContext,
  createValidatedClosurePool,
  expect,
  isolatedApiRequest,
  loginAsSalonPersona,
  probeBlockedExternalEgress,
  SALON_CLOSURE_LAYOUTS,
  seedSalonClosureDataset,
  teardownSalonClosureDataset,
  test,
  verifyDenialPathsBeforePositiveJourney,
  type EgressAuditLog,
  type SalonClosureDataset,
  type SalonPersonaAccount,
  type ValidatedClosurePool,
} from './fixtures'
import {
  auditSalonViewportSurface,
  evaluateViewportMatrixCompleteness,
  resolveBaselineSha,
  writeSanitizedClosureEvidence,
  type AuditSalonViewportSurfaceOptions,
  type ClosureEvidenceBundle,
  type TouchTargetPolicy,
  type ViewportMeasurementRecord,
} from './layout'

type JsonObject = Record<string, unknown>

type BinaryDownloadResult = {
  readonly response: APIResponse
  readonly status: number
  readonly headers: Readonly<Record<string, string>>
  readonly buffer: Buffer
  readonly json: unknown
}

type ApiJsonResult = {
  readonly response: APIResponse
  readonly status: number
  readonly headers: Readonly<Record<string, string>>
  readonly json: unknown
}

type ActorSession = {
  readonly context: BrowserContext
  readonly page: Page
}

type NeededLocale = 'ar' | 'en'

interface R2MockObject {
  readonly bucket: string
  readonly key: string
  readonly size: number
}

interface R2MockObjectsSnapshot {
  readonly count: number
  readonly objects: readonly R2MockObject[]
}

interface R2MockClient {
  health(): Promise<JsonObject>
  reset(): Promise<JsonObject>
  objects(): Promise<R2MockObjectsSnapshot>
}

interface ShiftHandle {
  readonly openingId: string
  readonly profileId: string
  readonly branchId: string
  readonly userId: string
  readonly openingCash: string
}

interface GlRow {
  readonly account_id: string
  readonly debit: string
  readonly credit: string
}

interface GlSnapshotRow extends GlRow {
  readonly voucher_type: string
  readonly voucher_id: string | null
}

interface WalletSnapshotRow {
  readonly type: string
  readonly amount: string
  readonly balance_after: string
  readonly reference_type: string | null
  readonly reference_id: string | null
}

interface Phase4CustomerIds {
  readonly booking: string
  readonly waitlist: string
  readonly noShow: string
  readonly credit15: string
  readonly credit5: string
  readonly loyalty: string
}

interface Phase4Seed {
  readonly fiscalYearId: string
  readonly cogsAccountId: string
  readonly giftCardLiabilityAccountId: string
  readonly cashOverShortAccountId: string
  readonly service8Id: string
  readonly service10Id: string
  readonly service2Id: string
  readonly giftCardItemId: string
  readonly commissionPlanId: string
  readonly versionId: string
  readonly legacySale1Id: string
  readonly legacyLine1Id: string
  readonly leaveTypeId: string
  readonly leaveAllowanceId: string
  readonly shiftDefinitionId: string
  readonly shiftOccurrenceId: string
  readonly customerIds: Phase4CustomerIds
}

interface Phase4Dates {
  readonly todayKuwait: string
  readonly futureDay: string
  readonly currentYear: number
  readonly currentMonth: number
  readonly prevYear: number
  readonly prevMonthNum: number
  readonly prevMonthStr: string
  readonly prevMonthStart: string
  readonly prevMonthMid: string
  readonly prevMonthEnd: string
  readonly minYear: number
  readonly fiscalStart: string
  readonly fiscalEnd: string
}

interface ReminderRow {
  readonly thresholdDays: number
  readonly messageKey: string
  readonly messageParams: JsonObject
  readonly recipientUserId: string
  readonly recipientAccountId: string
  readonly notificationId: string
}

interface AccountNotificationRow {
  readonly id: string
  readonly accountId: string
  readonly type: string
  readonly title: string
  readonly message: string
  readonly link: string | null
  readonly metadata: JsonObject
}

interface StaffUploadInput {
  readonly documentType: 'residence_permit' | 'health_certificate'
  readonly expiresOn: string
  readonly file: { readonly name: string; readonly mimeType: string; readonly buffer: Buffer }
  readonly expectedDocumentId?: string
  readonly confirmReplacement?: boolean
}

interface UiLabels {
  readonly pageTitle: string
  readonly detailsHeading: string
  readonly waitlistHeading: string
  readonly depositTitle: string
  readonly depositQuote8: string
  readonly dailyTitle: string
  readonly movementsHeading: string
}

const TIMEZONE_KUWAIT = 'Asia/Kuwait'
const PRIVATE_BUCKET = 'salon-closure-private'
const R2_MOCK_HARNESS = 'salon-closure-r2-mock'
const R2_MOCK_ENDPOINT_ENV = 'SALON_CLOSURE_R2_MOCK_ENDPOINT'
const CRON_SECRET_ENV = 'SALON_CLOSURE_EPHEMERAL_CRON_SECRET'
const CRON_HEX_PATTERN = /^[a-f0-9]{64}$/
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const KUWAIT_OFFSET_MINUTES = 180
const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/

const SALON_411_TOUCH_POLICY: TouchTargetPolicy = 'deposit-4.11'
const DAILY_SUMMARY_TOUCH_POLICY: TouchTargetPolicy = {
  kind: 'custom',
  appliesAtWidths: [390, 820, 1024],
  minPx: 44,
}

const REQUIRED_ITEM22_SCREENS = [
  'service-appointments',
  'pos-daily-summary',
  'hr-payroll-runs',
  'hr-payroll-run-detail',
  'hr-salary-slip-detail',
  'my-salary-slip-detail',
  'staff-file',
] as const

const EXPECTED_PAYROLL_EMPLOYEES = 4
const EXPECTED_PAYROLL_GROSS_MINOR = BigInt(4_802_500)
const EXPECTED_PAYROLL_NET_MINOR = BigInt(4_802_500)
const EXPECTED_PAYROLL_COMMISSIONS_MINOR = BigInt(2_500)
const EXPECTED_PAYROLL_DEDUCTIONS_MINOR = BigInt(0)
const EXPECTED_SELF_GROSS_MINOR = BigInt(1_202_500)
const EXPECTED_SELF_NET_MINOR = BigInt(1_202_500)
const EXPECTED_SELF_COMMISSION_MINOR = BigInt(2_500)
const EXPECTED_SELF_BASE_MINOR = BigInt(1_200_000)
const EXPECTED_PAYROLL_GROSS_DISPLAY = '4,802.500'
const EXPECTED_PAYROLL_NET_DISPLAY = '4,802.500'
const EXPECTED_PAYROLL_COMMISSIONS_DISPLAY = '2.500'
const EXPECTED_PAYROLL_DEDUCTIONS_DISPLAY = '0.000'
const EXPECTED_SELF_BASE_DISPLAY = '1,200.000'
const EXPECTED_SELF_GROSS_DISPLAY = '1,202.500'
const EXPECTED_SELF_NET_DISPLAY = '1,202.500'
const EXPECTED_SELF_COMMISSION_DISPLAY = '2.500'
const EXPECTED_CASHIER_NET_DISPLAY = '1,200.000'
const EXPECTED_CASHIER_COMMISSION_DISPLAY = '0.000'

const COMMISSION_PLAN_BODY = JSON.stringify({
  base: { enabled: true, calc: { kind: 'PCT', bps: 1000 } },
  tiers: { enabled: false },
  package_sale: { enabled: false },
  commissionableLines: 'both',
})

function asRecord(value: unknown, label = 'record'): JsonObject {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    return value as JsonObject
  }
  throw new Error(`Expected JSON object for "${label}", received ${typeof value}.`)
}

function asArray(value: unknown, label = 'array'): readonly unknown[] {
  if (!Array.isArray(value)) {
    throw new Error(`Expected JSON array for "${label}", received ${typeof value}.`)
  }
  return value
}

function asString(value: unknown, label: string): string {
  if (typeof value !== 'string') {
    throw new Error(`Expected string for "${label}", received ${typeof value}.`)
  }
  return value
}

function asNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Expected finite number for "${label}", received ${String(value)}.`)
  }
  return value
}

function randomPhoneSuffix(): string {
  const numeric = (randomBytes(4).readUInt32BE(0) % 90_000_000) + 10_000_000
  return String(numeric)
}

function civilDateInTz(timeZone: string, offsetDays = 0): string {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
  const shifted = new Date(`${today}T00:00:00Z`)
  shifted.setUTCDate(shifted.getUTCDate() + offsetDays)
  return shifted.toISOString().slice(0, 10)
}

function kuwaitInstantIso(civilDate: string, hhmm: string): string {
  const [y, m, d] = civilDate.split('-').map(Number)
  const [hh, mm] = hhmm.split(':').map(Number)
  return new Date(Date.UTC(y, m - 1, d, hh, mm, 0) - KUWAIT_OFFSET_MINUTES * 60_000).toISOString()
}

function phase4Dates(): Phase4Dates {
  const todayKuwait = civilDateInTz(TIMEZONE_KUWAIT, 0)
  const futureDay = civilDateInTz(TIMEZONE_KUWAIT, 2)
  const [currentYear, currentMonth] = todayKuwait.split('-').map(Number)
  const prevMonthNum = currentMonth === 1 ? 12 : currentMonth - 1
  const prevYear = currentMonth === 1 ? currentYear - 1 : currentYear
  const prevMonthStr = `${prevYear}-${String(prevMonthNum).padStart(2, '0')}`
  const prevMonthStart = `${prevMonthStr}-01`
  const prevMonthMid = `${prevMonthStr}-15`
  const prevMonthEnd = new Date(Date.UTC(prevYear, prevMonthNum, 0)).toISOString().slice(0, 10)
  const minYear = Math.min(prevYear, currentYear)
  return {
    todayKuwait,
    futureDay,
    currentYear,
    currentMonth,
    prevYear,
    prevMonthNum,
    prevMonthStr,
    prevMonthStart,
    prevMonthMid,
    prevMonthEnd,
    minYear,
    fiscalStart: `${minYear}-01-01`,
    fiscalEnd: `${currentYear + 1}-12-31`,
  }
}

function labelsForLocale(locale: NeededLocale): UiLabels {
  const isAr = locale === 'ar'
  return {
    pageTitle: isAr ? 'مواعيد الخدمات' : 'Service appointments',
    detailsHeading: isAr ? 'التفاصيل' : 'Details',
    waitlistHeading: isAr ? 'قائمة الانتظار' : 'Waitlist',
    depositTitle: isAr ? 'عربون الخدمة' : 'Service deposit',
    depositQuote8: isAr ? 'السعر المقدّر 8.000 KWD' : 'Quoted price 8.000 KWD',
    dailyTitle: isAr ? 'الملخص اليومي' : 'Daily Summary',
    movementsHeading: isAr ? 'حركات العربون' : 'Deposit movements',
  }
}

function toMinorKwd(amount: string): bigint {
  const cleaned = amount.trim()
  const negative = cleaned.startsWith('-')
  const unsigned = negative ? cleaned.slice(1) : cleaned
  const [wholeRaw, fracRaw = ''] = unsigned.split('.')
  const whole = BigInt(wholeRaw === '' ? '0' : wholeRaw)
  const fracPadded = `${fracRaw}000`.slice(0, 3)
  const minor = whole * BigInt(1000) + BigInt(fracPadded)
  return negative ? -minor : minor
}

function fromMinorKwd(minor: bigint): string {
  const negative = minor < BigInt(0)
  const abs = negative ? -minor : minor
  const whole = abs / BigInt(1000)
  const frac = String(abs % BigInt(1000)).padStart(3, '0')
  return `${negative ? '-' : ''}${whole}.${frac}`
}

function formatDisplayKwd(value: string | number): string {
  const raw = (typeof value === 'number' ? value.toFixed(3) : value.trim()) || '0'
  const negative = raw.startsWith('-')
  const unsigned = negative ? raw.slice(1) : raw
  const [whole = '0', fractionRaw = ''] = unsigned.split('.')
  const fraction = `${fractionRaw}000`.slice(0, 3)
  const grouped = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(
    BigInt(whole === '' ? '0' : whole),
  )
  return `${negative ? '-' : ''}${grouped}.${fraction}`
}

function kuwaitMonthAnchor(todayKuwait: string, monthsBack: number): string {
  const [yearRaw, monthRaw] = todayKuwait.split('-')
  const year = Number(yearRaw)
  const month = Number(monthRaw)
  const total = year * 12 + (month - 1) - monthsBack
  const targetYear = Math.floor(total / 12)
  const targetMonth = ((total % 12) + 12) % 12 + 1
  return `${targetYear}-${String(targetMonth).padStart(2, '0')}-10`
}

function sanitizeSlipFilenameSegment(slipNo: string): string {
  const cleaned = slipNo
    .replace(/[^A-Za-z0-9._-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
  return cleaned.length > 0 ? cleaned : 'payslip'
}

function decodePdfStringBytes(bytes: Buffer): string {
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff && (bytes.length - 2) % 2 === 0) {
    return Buffer.from(bytes.subarray(2)).swap16().toString('utf16le')
  }
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return bytes.subarray(3).toString('utf8')
  }
  return bytes.toString('latin1')
}

function isPdfWhitespace(ch: string | undefined): boolean {
  return (
    ch === ' ' ||
    ch === '\t' ||
    ch === '\r' ||
    ch === '\n' ||
    ch === '\f' ||
    ch === '\0'
  )
}

function isPdfDelimiter(ch: string | undefined): boolean {
  return (
    ch === '(' ||
    ch === ')' ||
    ch === '<' ||
    ch === '>' ||
    ch === '[' ||
    ch === ']' ||
    ch === '{' ||
    ch === '}' ||
    ch === '/' ||
    ch === '%'
  )
}

function skipPdfWhitespaceAndComments(raw: string, start: number): number {
  let pos = start
  while (pos < raw.length) {
    const ch = raw[pos]
    if (isPdfWhitespace(ch)) {
      pos += 1
      continue
    }
    if (ch === '%') {
      while (pos < raw.length && raw[pos] !== '\r' && raw[pos] !== '\n') {
        pos += 1
      }
      continue
    }
    break
  }
  return pos
}

function parsePdfLiteralString(
  raw: string,
  start: number,
): { readonly bytes: Buffer; readonly nextPos: number } | null {
  if (raw[start] !== '(') return null
  let i = start + 1
  let depth = 1
  const out: number[] = []
  while (i < raw.length) {
    const ch = raw[i]
    if (ch === '\\') {
      const next = raw[i + 1]
      if (next === undefined) {
        return null
      }
      if (next === 'n') {
        out.push(0x0a)
        i += 2
      } else if (next === 'r') {
        out.push(0x0d)
        i += 2
      } else if (next === 't') {
        out.push(0x09)
        i += 2
      } else if (next === 'b') {
        out.push(0x08)
        i += 2
      } else if (next === 'f') {
        out.push(0x0c)
        i += 2
      } else if (next === '(') {
        out.push(0x28)
        i += 2
      } else if (next === ')') {
        out.push(0x29)
        i += 2
      } else if (next === '\\') {
        out.push(0x5c)
        i += 2
      } else if (next === '\r') {
        i += raw[i + 2] === '\n' ? 3 : 2
      } else if (next === '\n') {
        i += 2
      } else if (/^[0-7]$/.test(next)) {
        const octMatch = /^[0-7]{1,3}/.exec(raw.slice(i + 1, i + 4))
        const oct = octMatch ? octMatch[0] : next
        out.push(parseInt(oct, 8) & 0xff)
        i += 1 + oct.length
      } else {
        out.push(next.charCodeAt(0) & 0xff)
        i += 2
      }
    } else if (ch === '(') {
      depth += 1
      out.push(0x28)
      i += 1
    } else if (ch === ')') {
      depth -= 1
      i += 1
      if (depth === 0) {
        return { bytes: Buffer.from(out), nextPos: i }
      }
      out.push(0x29)
    } else {
      out.push(raw.charCodeAt(i) & 0xff)
      i += 1
    }
  }
  return null
}

function parsePdfHexString(
  raw: string,
  start: number,
): { readonly bytes: Buffer; readonly nextPos: number } | null {
  if (raw[start] !== '<' || raw[start + 1] === '<') return null
  const closeIdx = raw.indexOf('>', start + 1)
  if (closeIdx === -1) return null
  let hex = raw.slice(start + 1, closeIdx).replace(/[ \t\r\n\f\0]+/g, '')
  if (!/^[0-9A-Fa-f]*$/.test(hex)) return null
  if (hex.length % 2 === 1) {
    hex += '0'
  }
  return { bytes: Buffer.from(hex, 'hex'), nextPos: closeIdx + 1 }
}

function readPdfSimpleToken(
  raw: string,
  start: number,
): { readonly token: string; readonly nextPos: number } {
  let pos = start
  while (pos < raw.length) {
    const ch = raw[pos]
    if (isPdfWhitespace(ch) || isPdfDelimiter(ch)) break
    pos += 1
  }
  return { token: raw.slice(start, pos), nextPos: pos }
}

function parsePdfIndirectRef(
  raw: string,
  start: number,
  end?: number,
): { readonly objNum: number; readonly gen: number; readonly nextPos: number } | null {
  const nStart = skipPdfWhitespaceAndComments(raw, start)
  const nTok = readPdfSimpleToken(raw, nStart)
  if (!/^\d+$/.test(nTok.token)) return null
  const gStart = skipPdfWhitespaceAndComments(raw, nTok.nextPos)
  const gTok = readPdfSimpleToken(raw, gStart)
  if (!/^\d+$/.test(gTok.token)) return null
  const rStart = skipPdfWhitespaceAndComments(raw, gTok.nextPos)
  const rTok = readPdfSimpleToken(raw, rStart)
  if (rTok.token !== 'R') return null
  if (end !== undefined && rTok.nextPos !== end) {
    return null
  }
  return {
    objNum: Number(nTok.token),
    gen: Number(gTok.token),
    nextPos: rTok.nextPos,
  }
}

function skipPdfValue(raw: string, start: number, maxDepth = 16): number {
  const pos = skipPdfWhitespaceAndComments(raw, start)
  if (maxDepth <= 0 || pos >= raw.length) return -1
  if (raw[pos] === '<' && raw[pos + 1] === '<') {
    let cur = pos + 2
    while (cur < raw.length) {
      cur = skipPdfWhitespaceAndComments(raw, cur)
      if (cur >= raw.length) return -1
      if (raw[cur] === '>' && raw[cur + 1] === '>') return cur + 2
      if (raw[cur] !== '/') return -1
      const keyTok = readPdfSimpleToken(raw, cur + 1)
      const valEnd = skipPdfValue(raw, keyTok.nextPos, maxDepth - 1)
      if (valEnd <= keyTok.nextPos) return -1
      cur = valEnd
    }
    return -1
  }
  if (raw[pos] === '<') {
    const parsed = parsePdfHexString(raw, pos)
    return parsed ? parsed.nextPos : -1
  }
  if (raw[pos] === '(') {
    const parsed = parsePdfLiteralString(raw, pos)
    return parsed ? parsed.nextPos : -1
  }
  if (raw[pos] === '[') {
    let cur = pos + 1
    while (cur < raw.length) {
      cur = skipPdfWhitespaceAndComments(raw, cur)
      if (cur >= raw.length) return -1
      if (raw[cur] === ']') return cur + 1
      const elemEnd = skipPdfValue(raw, cur, maxDepth - 1)
      if (elemEnd <= cur) return -1
      cur = elemEnd
    }
    return -1
  }
  if (raw[pos] === '/') {
    return readPdfSimpleToken(raw, pos + 1).nextPos
  }
  const first = readPdfSimpleToken(raw, pos)
  if (first.token === '') return -1
  if (/^\d+$/.test(first.token)) {
    const ref = parsePdfIndirectRef(raw, pos)
    if (ref) return ref.nextPos
  }
  return first.nextPos
}

function readPdfDictEntry(
  raw: string,
  dictStart: number,
  targetKey: string,
): { readonly start: number; readonly end: number; readonly text: string } | null {
  if (raw[dictStart] !== '<' || raw[dictStart + 1] !== '<') return null
  let pos = dictStart + 2
  while (pos < raw.length) {
    pos = skipPdfWhitespaceAndComments(raw, pos)
    if (pos >= raw.length) return null
    if (raw[pos] === '>' && raw[pos + 1] === '>') return null
    if (raw[pos] !== '/') return null
    const keyTok = readPdfSimpleToken(raw, pos + 1)
    const key = `/${keyTok.token}`
    const valStart = skipPdfWhitespaceAndComments(raw, keyTok.nextPos)
    const valEnd = skipPdfValue(raw, valStart)
    if (valEnd <= valStart) return null
    if (key === targetKey) {
      return {
        start: valStart,
        end: valEnd,
        text: raw.slice(valStart, valEnd).trim(),
      }
    }
    pos = valEnd
  }
  return null
}

function findLastStartXrefOffset(raw: string): number {
  let pos = 0
  let lastOffset = -1
  while (pos < raw.length) {
    const idx = raw.indexOf('startxref', pos)
    if (idx === -1) break
    pos = idx + 9
    const prev = idx === 0 ? ' ' : raw[idx - 1]
    const next = raw[idx + 9]
    if (!isPdfWhitespace(prev) && !isPdfDelimiter(prev)) continue
    if (!isPdfWhitespace(next) && next !== '%') continue
    const numStart = skipPdfWhitespaceAndComments(raw, idx + 9)
    const numTok = readPdfSimpleToken(raw, numStart)
    if (/^\d+$/.test(numTok.token)) {
      lastOffset = Number(numTok.token)
    }
  }
  return lastOffset
}

function parseXrefAndTrailer(
  raw: string,
): {
  readonly offsets: Map<number, { readonly offset: number; readonly gen: number } | null>
  readonly trailerDictStart: number
} | null {
  const startOffset = findLastStartXrefOffset(raw)
  if (startOffset < 0) return null
  const offsets = new Map<number, { readonly offset: number; readonly gen: number } | null>()
  const visited = new Set<number>()
  let trailerDictStart = -1
  let curOffset: number | null = startOffset

  for (let hop = 0; hop < 16 && curOffset !== null; hop += 1) {
    if (curOffset < 0 || curOffset >= raw.length || visited.has(curOffset)) break
    visited.add(curOffset)
    let pos = skipPdfWhitespaceAndComments(raw, curOffset)
    if (raw.slice(pos, pos + 4) !== 'xref') return null
    const afterXref = raw[pos + 4]
    if (afterXref !== undefined && !isPdfWhitespace(afterXref) && afterXref !== '%') {
      return null
    }
    pos = skipPdfWhitespaceAndComments(raw, pos + 4)
    curOffset = null

    while (pos < raw.length) {
      pos = skipPdfWhitespaceAndComments(raw, pos)
      if (raw.slice(pos, pos + 7) === 'trailer') {
        const afterTrailer = raw[pos + 7]
        if (
          afterTrailer === undefined ||
          isPdfWhitespace(afterTrailer) ||
          isPdfDelimiter(afterTrailer)
        ) {
          pos = skipPdfWhitespaceAndComments(raw, pos + 7)
          if (raw[pos] !== '<' || raw[pos + 1] !== '<') return null
          if (trailerDictStart === -1) {
            trailerDictStart = pos
          }
          const prevEntry = readPdfDictEntry(raw, pos, '/Prev')
          if (prevEntry && /^\d+$/.test(prevEntry.text)) {
            curOffset = Number(prevEntry.text)
          }
          break
        }
      }
      const firstObjTok = readPdfSimpleToken(raw, pos)
      if (!/^\d+$/.test(firstObjTok.token)) return null
      pos = skipPdfWhitespaceAndComments(raw, firstObjTok.nextPos)
      const countTok = readPdfSimpleToken(raw, pos)
      if (!/^\d+$/.test(countTok.token)) return null
      pos = countTok.nextPos
      const firstObj = Number(firstObjTok.token)
      const count = Number(countTok.token)
      for (let k = 0; k < count; k += 1) {
        pos = skipPdfWhitespaceAndComments(raw, pos)
        const offTok = readPdfSimpleToken(raw, pos)
        if (!/^\d+$/.test(offTok.token)) return null
        pos = skipPdfWhitespaceAndComments(raw, offTok.nextPos)
        const genTok = readPdfSimpleToken(raw, pos)
        if (!/^\d+$/.test(genTok.token)) return null
        pos = skipPdfWhitespaceAndComments(raw, genTok.nextPos)
        const flagTok = readPdfSimpleToken(raw, pos)
        if (flagTok.token !== 'n' && flagTok.token !== 'f') return null
        pos = flagTok.nextPos
        const objNum = firstObj + k
        if (!offsets.has(objNum)) {
          offsets.set(
            objNum,
            flagTok.token === 'n'
              ? { offset: Number(offTok.token), gen: Number(genTok.token) }
              : null,
          )
        }
      }
    }
  }

  return trailerDictStart >= 0 ? { offsets, trailerDictStart } : null
}

function resolveIndirectObjectValueStart(
  raw: string,
  offsets: ReadonlyMap<number, { readonly offset: number; readonly gen: number } | null>,
  objNum: number,
  gen: number,
): number {
  const entry = offsets.get(objNum)
  if (
    entry === undefined ||
    entry === null ||
    entry.gen !== gen ||
    entry.offset < 0 ||
    entry.offset >= raw.length
  ) {
    return -1
  }
  let pos = skipPdfWhitespaceAndComments(raw, entry.offset)
  const nTok = readPdfSimpleToken(raw, pos)
  if (!/^\d+$/.test(nTok.token) || Number(nTok.token) !== objNum) return -1
  pos = skipPdfWhitespaceAndComments(raw, nTok.nextPos)
  const gTok = readPdfSimpleToken(raw, pos)
  if (!/^\d+$/.test(gTok.token) || Number(gTok.token) !== gen) return -1
  pos = skipPdfWhitespaceAndComments(raw, gTok.nextPos)
  const objTok = readPdfSimpleToken(raw, pos)
  if (objTok.token !== 'obj') return -1
  return skipPdfWhitespaceAndComments(raw, objTok.nextPos)
}

function extractPdfInfoTitle(buffer: Buffer): string | null {
  const raw = buffer.toString('latin1')
  const parsed = parseXrefAndTrailer(raw)
  if (!parsed) return null
  const infoEntry = readPdfDictEntry(raw, parsed.trailerDictStart, '/Info')
  if (!infoEntry) return null

  let infoDictStart = -1
  if (raw[infoEntry.start] === '<' && raw[infoEntry.start + 1] === '<') {
    infoDictStart = infoEntry.start
  } else {
    const infoRef = parsePdfIndirectRef(raw, infoEntry.start, infoEntry.end)
    if (!infoRef) return null
    infoDictStart = resolveIndirectObjectValueStart(
      raw,
      parsed.offsets,
      infoRef.objNum,
      infoRef.gen,
    )
  }
  if (infoDictStart < 0 || raw[infoDictStart] !== '<' || raw[infoDictStart + 1] !== '<') {
    return null
  }

  const titleEntry = readPdfDictEntry(raw, infoDictStart, '/Title')
  if (!titleEntry) return null

  let valPos = titleEntry.start
  for (let hop = 0; hop < 4; hop += 1) {
    valPos = skipPdfWhitespaceAndComments(raw, valPos)
    const ref = parsePdfIndirectRef(raw, valPos, hop === 0 ? titleEntry.end : undefined)
    if (!ref) break
    valPos = resolveIndirectObjectValueStart(raw, parsed.offsets, ref.objNum, ref.gen)
    if (valPos < 0) return null
  }

  valPos = skipPdfWhitespaceAndComments(raw, valPos)
  if (raw[valPos] === '(') {
    const literal = parsePdfLiteralString(raw, valPos)
    return literal ? decodePdfStringBytes(literal.bytes) : null
  }
  if (raw[valPos] === '<' && raw[valPos + 1] !== '<') {
    const hex = parsePdfHexString(raw, valPos)
    return hex ? decodePdfStringBytes(hex.bytes) : null
  }
  return null
}

function expectPdfTitleMetadata(buffer: Buffer, expectedTitle: string, label: string): void {
  const actualTitle = extractPdfInfoTitle(buffer)
  expect(
    actualTitle,
    `${label} PDF /Info /Title metadata must serialize "${expectedTitle}"`,
  ).toBe(expectedTitle)
}

function glNonZeroLines(
  rows: readonly GlRow[],
  accountId: string,
  side: 'debit' | 'credit',
): string[] {
  return rows
    .filter((row) => row.account_id === accountId)
    .map((row) => (side === 'debit' ? row.debit : row.credit))
    .filter((value) => toMinorKwd(value) !== BigInt(0))
    .sort()
}

function glNetMinor(rows: readonly GlRow[], accountId: string): bigint {
  return rows
    .filter((row) => row.account_id === accountId)
    .reduce(
      (total, row) => total + toMinorKwd(row.debit) - toMinorKwd(row.credit),
      BigInt(0),
    )
}

function glSumSide(rows: readonly GlRow[], side: 'debit' | 'credit'): bigint {
  return rows.reduce(
    (total, row) => total + toMinorKwd(side === 'debit' ? row.debit : row.credit),
    BigInt(0),
  )
}

function syntheticPdf(label: string): Buffer {
  return Buffer.from(
    `%PDF-1.7\n% T108-${label}\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`,
    'utf8',
  )
}

function inspectPdfFontStreams(buffer: Buffer): string {
  const raw = buffer.toString('latin1')
  const chunks: string[] = [raw]
  let cursor = 0
  while (cursor < raw.length) {
    const start = raw.indexOf('stream', cursor)
    if (start === -1) break
    let dataStart = start + 6
    if (raw[dataStart] === '\r' && raw[dataStart + 1] === '\n') dataStart += 2
    else if (raw[dataStart] === '\n') dataStart += 1
    else {
      cursor = dataStart
      continue
    }
    const end = raw.indexOf('endstream', dataStart)
    if (end === -1) break
    try {
      chunks.push(inflateSync(buffer.subarray(dataStart, end)).toString('latin1'))
    } catch {
      // Non-Flate streams or false markers are skipped.
    }
    cursor = end + 9
  }
  return chunks.join('\n')
}

function requireLoopbackR2MockEndpoint(): string {
  const raw = (process.env[R2_MOCK_ENDPOINT_ENV] ?? '').trim()
  if (raw === '') {
    throw new Error(
      `${R2_MOCK_ENDPOINT_ENV} is required by the T108 closure spec and must be a literal http://127.0.0.1:<port> origin.`,
    )
  }
  const literalMatch = /^http:\/\/127\.0\.0\.1:(\d{1,5})\/?$/i.exec(raw)
  if (literalMatch === null) {
    throw new Error(
      `${R2_MOCK_ENDPOINT_ENV} must be a literal http://127.0.0.1:<port> origin with an explicit port and no path, query, fragment or credentials.`,
    )
  }
  const port = Number(literalMatch[1])
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(
      `${R2_MOCK_ENDPOINT_ENV} must be a literal http://127.0.0.1:<port> origin with a valid port between 1 and 65535.`,
    )
  }
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    throw new Error(`${R2_MOCK_ENDPOINT_ENV} must be a valid literal http://127.0.0.1:<port> origin.`)
  }
  if (
    parsed.protocol !== 'http:' ||
    parsed.hostname !== '127.0.0.1' ||
    (parsed.port === '' && port !== 80) ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    parsed.search !== '' ||
    parsed.hash !== '' ||
    (parsed.pathname !== '/' && parsed.pathname !== '')
  ) {
    throw new Error(
      `${R2_MOCK_ENDPOINT_ENV} must be a literal http://127.0.0.1:<port> origin with an explicit port and no path, query, fragment or credentials.`,
    )
  }
  return parsed.origin
}

function requireClosureCronSecret(): string {
  const raw = (process.env[CRON_SECRET_ENV] ?? '').trim()
  if (raw === '') {
    throw new Error(
      `${CRON_SECRET_ENV} is required by the T108 closure spec and must be 64 hexadecimal characters.`,
    )
  }
  if (!CRON_HEX_PATTERN.test(raw)) {
    throw new Error(`${CRON_SECRET_ENV} must be exactly 64 hexadecimal characters.`)
  }
  return raw
}

async function fetchAuditedLoopbackMock(
  url: string,
  init: RequestInit | undefined,
  expectedOrigin: string,
  allowedOrigins: readonly string[],
  egressAudit: EgressAuditLog,
): Promise<Response> {
  const method = (init?.method ?? 'GET').toUpperCase()
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    egressAudit.blocked.push({
      method,
      origin: 'invalid-url',
      pathname: '/',
      resourceType: 'fetch',
      blockedAt: new Date().toISOString(),
    })
    throw new Error('R2 mock request URL is invalid.')
  }
  if (parsed.origin !== expectedOrigin || !allowedOrigins.includes(parsed.origin)) {
    egressAudit.blocked.push({
      method,
      origin: parsed.origin,
      pathname: parsed.pathname,
      resourceType: 'fetch',
      blockedAt: new Date().toISOString(),
    })
    throw new Error(
      `Refused R2 mock request to origin "${parsed.origin}" (expected allowed origin "${expectedOrigin}").`,
    )
  }
  const response = await fetch(parsed.toString(), { ...init, redirect: 'manual' })
  if (response.status >= 300 && response.status < 400) {
    const location = response.headers.get('location') ?? ''
    let redirectOrigin = 'invalid-location'
    let redirectPathname = '/'
    try {
      const redirectUrl = new URL(location, parsed.toString())
      redirectOrigin = redirectUrl.origin
      redirectPathname = redirectUrl.pathname
    } catch {
      redirectOrigin = 'invalid-url'
      redirectPathname = '/'
    }
    egressAudit.blocked.push({
      method,
      origin: redirectOrigin,
      pathname: redirectPathname,
      resourceType: 'fetch',
      blockedAt: new Date().toISOString(),
    })
    throw new Error('R2 mock unexpectedly attempted a redirect.')
  }
  return response
}

async function createR2MockClient(
  allowedOrigins: readonly string[],
  egressAudit: EgressAuditLog,
): Promise<R2MockClient> {
  const origin = requireLoopbackR2MockEndpoint()
  const call = async (path: string, init?: RequestInit): Promise<JsonObject> => {
    const response = await fetchAuditedLoopbackMock(
      `${origin}${path}`,
      init,
      origin,
      allowedOrigins,
      egressAudit,
    )
    let parsed: JsonObject = {}
    try {
      parsed = asRecord(await response.json(), `r2Mock:${path}`)
    } catch {
      parsed = {}
    }
    if (!response.ok) {
      const code = typeof parsed.error === 'string' ? parsed.error : 'request_failed'
      throw new Error(`R2 mock ${path} failed with HTTP ${response.status} (${code}).`)
    }
    return parsed
  }
  const client: R2MockClient = {
    health: () => call('/__mock/health'),
    reset: () => call('/__mock/reset', { method: 'POST' }),
    objects: async () => {
      const body = await call('/__mock/objects')
      const count = asNumber(body.count, 'r2Mock.objects.count')
      const objects = asArray(body.objects, 'r2Mock.objects.objects').map((entry) => {
        const record = asRecord(entry, 'r2Mock.object')
        return {
          bucket: asString(record.bucket, 'r2Mock.object.bucket'),
          key: asString(record.key, 'r2Mock.object.key'),
          size: asNumber(record.size, 'r2Mock.object.size'),
        }
      })
      return { count, objects }
    },
  }
  const health = await client.health()
  if (health.ok !== true) {
    throw new Error(`R2 mock health did not report ok: true (${R2_MOCK_ENDPOINT_ENV}).`)
  }
  if (health.harness !== R2_MOCK_HARNESS) {
    throw new Error(
      `R2 mock health harness mismatch: expected "${R2_MOCK_HARNESS}", received "${String(health.harness)}".`,
    )
  }
  await client.reset()
  return client
}

async function withTenantClient<T>(
  pool: pg.Pool,
  tenantId: string,
  run: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query(
      `SELECT set_config('app.tenant_id', $1, true), set_config('app.branch_ids', '*', true)`,
      [tenantId],
    )
    const result = await run(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

async function readOwnerPasswordHash(
  pool: pg.Pool,
  tenantId: string,
  ownerId: string,
): Promise<string> {
  return withTenantClient(pool, tenantId, async (client) => {
    const result = await client.query<{ password_hash: string }>(
      `SELECT password_hash FROM public.users WHERE tenant_id = $1 AND id = $2`,
      [tenantId, ownerId],
    )
    const hash = result.rows[0]?.password_hash
    if (!hash) throw new Error('Owner password hash was not found for seeding.')
    return hash
  })
}

async function insertSyntheticAccount(
  pool: pg.Pool,
  input: {
    readonly id: string
    readonly email: string
    readonly passwordHash: string
    readonly fullName: string
  },
): Promise<void> {
  await pool.query(
    `INSERT INTO public.accounts (
       id, email, password_hash, full_name, country, currency, language, timezone, is_active
     ) VALUES ($1, $2, $3, $4, 'KW', 'KWD', 'ar', 'Asia/Kuwait', true)`,
    [input.id, input.email.toLowerCase(), input.passwordHash, input.fullName],
  )
}

async function insertAccountTenantMembership(
  pool: pg.Pool,
  tenantId: string,
  accountId: string,
): Promise<void> {
  await withTenantClient(pool, tenantId, async (client) => {
    await client.query(
      `INSERT INTO public.account_tenants (
         id, account_id, tenant_id, role, is_owner, is_active, accepted_at
       ) VALUES ($1, $2, $3, 'owner', true, true, now())`,
      [randomUUID(), accountId, tenantId],
    )
  })
}

async function linkUserToAccount(
  pool: pg.Pool,
  tenantId: string,
  userId: string,
  accountId: string,
): Promise<void> {
  await withTenantClient(pool, tenantId, async (client) => {
    const result = await client.query(
      `UPDATE public.users SET account_id = $1 WHERE tenant_id = $2 AND id = $3`,
      [accountId, tenantId, userId],
    )
    if ((result.rowCount ?? 0) !== 1) {
      throw new Error('Failed to link the synthetic account to the owner user row.')
    }
  })
}

async function cleanupSyntheticAccount(
  pool: pg.Pool,
  tenantId: string,
  userId: string,
  accountId: string,
): Promise<void> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query(
      `UPDATE public.users SET account_id = NULL WHERE tenant_id = $1 AND id = $2 AND account_id = $3`,
      [tenantId, userId, accountId],
    )
    await client.query(`DELETE FROM public.account_notifications WHERE account_id = $1`, [accountId])
    await client.query(`DELETE FROM public.account_sessions WHERE account_id = $1`, [accountId])
    await client.query(`DELETE FROM public.staff_document_reminders WHERE recipient_account_id = $1`, [
      accountId,
    ])
    await client.query(`DELETE FROM public.account_tenants WHERE account_id = $1`, [accountId])
    await client.query(`DELETE FROM public.accounts WHERE id = $1`, [accountId])
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

async function openActorSession(args: {
  readonly browser: Browser
  readonly baseURL: string
  readonly allowedOrigins: readonly string[]
  readonly audit: EgressAuditLog
  readonly tenantSlug: string
  readonly tenantId: string
  readonly actor: SalonPersonaAccount
  readonly locale: NeededLocale
  readonly viewport?: { readonly width: number; readonly height: number }
}): Promise<ActorSession> {
  const context = await createIsolatedContext(
    args.browser,
    args.baseURL,
    args.allowedOrigins,
    args.audit,
  )
  try {
    const page = await context.newPage()
    if (args.viewport) {
      await page.setViewportSize({
        width: args.viewport.width,
        height: args.viewport.height,
      })
    }
    await loginAsSalonPersona(
      page,
      args.baseURL,
      args.tenantSlug,
      args.tenantId,
      args.actor,
      args.locale,
      args.allowedOrigins,
      args.audit,
    )
    return { context, page }
  } catch (error) {
    await context.close().catch(() => undefined)
    throw error
  }
}

async function closeActorSession(session: ActorSession | null): Promise<void> {
  if (session === null) return
  await session.context.close().catch(() => undefined)
}

async function withActorPage<T>(args: {
  readonly browser: Browser
  readonly baseURL: string
  readonly allowedOrigins: readonly string[]
  readonly audit: EgressAuditLog
  readonly tenantSlug: string
  readonly tenantId: string
  readonly actor: SalonPersonaAccount
  readonly locale: NeededLocale
  readonly viewport?: { readonly width: number; readonly height: number }
  readonly run: (page: Page) => Promise<T>
}): Promise<T> {
  const session = await openActorSession(args)
  try {
    return await args.run(session.page)
  } finally {
    await session.context.close().catch(() => undefined)
  }
}

async function apiJson(
  page: Page,
  method: string,
  url: string,
  allowedOrigins: readonly string[],
  audit: EgressAuditLog,
  options?: {
    readonly data?: unknown
    readonly headers?: Readonly<Record<string, string>>
    readonly idempotencyKey?: string
  },
): Promise<ApiJsonResult> {
  const headers: Record<string, string> = { ...(options?.headers ?? {}) }
  if (options?.idempotencyKey !== undefined) {
    headers['Idempotency-Key'] = options.idempotencyKey
  }
  if (
    options?.data !== undefined &&
    !Object.keys(headers).some((key) => key.toLowerCase() === 'content-type')
  ) {
    headers['Content-Type'] = 'application/json'
  }
  const response = await isolatedApiRequest(page.request, method, url, allowedOrigins, audit, {
    ...(options?.data !== undefined ? { data: options.data } : {}),
    ...(Object.keys(headers).length > 0 ? { headers } : {}),
  })
  const status = response.status()
  const responseHeaders = response.headers()
  let json: unknown = {}
  try {
    json = await response.json()
  } catch {
    json = {}
  }
  return { response, status, headers: responseHeaders, json }
}

async function downloadBinaryViaRequest(
  requestContext: APIRequestContext,
  url: string,
  allowedOrigins: readonly string[],
  audit: EgressAuditLog,
): Promise<BinaryDownloadResult> {
  const response = await isolatedApiRequest(requestContext, 'GET', url, allowedOrigins, audit, {
    headers: { 'Accept-Encoding': 'identity' },
  })
  const status = response.status()
  const headers = response.headers()
  const buffer = Buffer.from(await response.body())
  let json: unknown = {}
  try {
    const parsed: unknown = JSON.parse(buffer.toString('utf8'))
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      json = parsed
    }
  } catch {
    json = {}
  }
  return { response, status, headers, buffer, json }
}

async function uploadStaffDocumentApi(
  requestContext: APIRequestContext,
  baseURL: string,
  userId: string,
  input: StaffUploadInput,
  allowedOrigins: readonly string[],
  audit: EgressAuditLog,
): Promise<{ readonly status: number; readonly json: unknown }> {
  const multipart: Record<
    string,
    string | { readonly name: string; readonly mimeType: string; readonly buffer: Buffer }
  > = {
    documentType: input.documentType,
    expiresOn: input.expiresOn,
    file: input.file,
  }
  if (input.expectedDocumentId !== undefined) {
    multipart.expectedDocumentId = input.expectedDocumentId
    if (input.confirmReplacement === true) {
      multipart.confirmReplacement = 'true'
    }
  }
  const response = await isolatedApiRequest(
    requestContext,
    'POST',
    `${baseURL}/api/hr/staff-documents/${userId}/upload`,
    allowedOrigins,
    audit,
    { multipart },
  )
  let json: unknown = {}
  try {
    json = await response.json()
  } catch {
    json = {}
  }
  return { status: response.status(), json }
}

function staffFileRoot(page: Page): Locator {
  return page.locator('[data-testid="staff-file"]')
}

function staffChoiceButton(page: Page, fullName: string): Locator {
  return staffFileRoot(page)
    .locator('ul > li button')
    .filter({ hasText: fullName })
    .first()
}

function staffFileSection(page: Page, fullName: string): Locator {
  return page
    .locator('section[aria-label]')
    .filter({ has: page.getByRole('heading', { level: 2, name: fullName, exact: true }) })
    .first()
}

async function waitForStaffFileSelection(
  page: Page,
  userId: string,
  fullName: string,
): Promise<Locator> {
  const button = staffChoiceButton(page, fullName)
  await expect(button).toBeVisible({ timeout: 30_000 })
  const responsePromise = page.waitForResponse((response) => {
    try {
      const url = new URL(response.url())
      return (
        url.pathname === `/api/hr/staff-documents/${userId}` &&
        response.request().method() === 'GET'
      )
    } catch {
      return false
    }
  })
  await button.click()
  const response = await responsePromise
  expect(response.status()).toBe(200)
  const section = staffFileSection(page, fullName)
  await expect(section).toBeVisible({ timeout: 30_000 })
  return section
}

async function waitForSectionParagraphExact(
  locator: Locator,
  expectedLine: string,
  failureCode: string,
  timeout = 15_000,
): Promise<void> {
  await expect
    .poll(
      async () => {
        try {
          if ((await locator.count()) !== 1) return false
          return await locator.first().locator('p:visible').evaluateAll(
            (paragraphs, expected) => {
              const normalize = (value: string) =>
                value
                  .replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '')
                  .replace(/\s+/g, ' ')
                  .trim()
              const target = normalize(expected)
              return paragraphs.some((p) => {
                const text = p instanceof HTMLElement ? p.innerText : (p.textContent ?? '')
                return normalize(text) === target
              })
            },
            expectedLine,
          )
        } catch {
          return false
        }
      },
      { timeout, message: failureCode },
    )
    .toBe(true)
}

function readDepositRecord(json: unknown): JsonObject {
  return asRecord(asRecord(json, 'deposit.envelope').deposit, 'deposit.record')
}

async function openDedicatedShiftViaApi(
  page: Page,
  baseURL: string,
  allowedOrigins: readonly string[],
  egressAudit: EgressAuditLog,
  input: {
    readonly profileId: string
    readonly branchId: string
    readonly userId: string
    readonly openingCash: string
    readonly label: string
  },
): Promise<ShiftHandle> {
  const opened = await apiJson(
    page,
    'POST',
    `${baseURL}/api/pos-opening-entries`,
    allowedOrigins,
    egressAudit,
    {
      data: {
        posProfileId: input.profileId,
        openingBalances: [{ paymentMethod: 'cash', amount: input.openingCash }],
        notes: `T108 ${input.label} real shift open`,
      },
    },
  )
  expect(opened.status, JSON.stringify(opened.json)).toBe(200)
  const body = asRecord(opened.json, 'pos.shift.open')
  const openingId = asString(body.id, 'pos.shift.open.id')
  expect(openingId).toMatch(UUID_PATTERN)
  expect(body.status).toBe('open')
  expect(body.posProfileId).toBe(input.profileId)
  expect(body.userId).toBe(input.userId)
  expect(body.branchId).toBe(input.branchId)
  return {
    openingId,
    profileId: input.profileId,
    branchId: input.branchId,
    userId: input.userId,
    openingCash: input.openingCash,
  }
}

async function closeDedicatedShiftViaApi(
  page: Page,
  baseURL: string,
  allowedOrigins: readonly string[],
  egressAudit: EgressAuditLog,
  pool: pg.Pool,
  tenantId: string,
  cashOverShortAccountId: string,
  openingId: string,
  actualCash: string,
): Promise<void> {
  const closed = await apiJson(
    page,
    'POST',
    `${baseURL}/api/pos-opening-entries/${openingId}/close`,
    allowedOrigins,
    egressAudit,
    {
      data: {
        actualAmounts: [{ paymentMethod: 'cash', amount: actualCash }],
        notes: 'T108 closure shift close',
      },
    },
  )
  expect(closed.status, JSON.stringify(closed.json)).toBe(200)
  const body = asRecord(closed.json, 'pos.shift.close')
  expect(body.success).toBe(true)
  const closingEntry = asRecord(body.closingEntry, 'pos.shift.close.entry')
  const closingEntryId = asString(closingEntry.id, 'pos.shift.close.entry.id')
  expect(closingEntryId).toMatch(UUID_PATTERN)
  expect(closingEntry.status).toBe('submitted')
  const summary = asRecord(body.summary, 'pos.shift.close.summary')
  expect(summary.totalVariance).toBe(0)
  const reconciliation = asArray(body.reconciliation, 'pos.shift.close.reconciliation').map((entry) =>
    asRecord(entry, 'pos.shift.close.reconciliation.row'),
  )
  const cashRow = reconciliation.find((row) => row.paymentMethod === 'cash')
  if (!cashRow) throw new Error('The closed shift has no cash reconciliation row.')
  const cashExpected = asString(cashRow.expectedAmount, 'pos.shift.close.cash.expectedAmount')
  const cashActual = asString(cashRow.actualAmount, 'pos.shift.close.cash.actualAmount')
  expect(cashActual).toBe(actualCash)
  expect(cashExpected).toBe(actualCash)
  expect(toMinorKwd(cashActual)).toBe(toMinorKwd(actualCash))
  expect(toMinorKwd(cashExpected)).toBe(toMinorKwd(actualCash))
  expect(asNumber(cashRow.variance, 'pos.shift.close.cash.variance')).toBe(0)
  expect(asNumber(cashRow.difference, 'pos.shift.close.cash.difference')).toBe(0)
  const varianceGl = await withTenantClient(pool, tenantId, async (client) => {
    const res = await client.query<{ count: number }>(
      `SELECT count(*)::int AS count
         FROM public.gl_entries
        WHERE tenant_id = $1
          AND (account_id = $2 OR (voucher_type = 'pos_shift_closing' AND voucher_id = $3))`,
      [tenantId, cashOverShortAccountId, closingEntryId],
    )
    return res.rows[0]?.count ?? 0
  })
  expect(varianceGl).toBe(0)
}

// Emergency cleanup only: the positive journey opens and closes every shift
// through the real POS API above.
async function closeShift(pool: pg.Pool, tenantId: string, openingId: string): Promise<void> {
  await withTenantClient(pool, tenantId, async (client) => {
    await client.query(
      `UPDATE public.pos_opening_entries SET status = 'closed' WHERE tenant_id = $1 AND id = $2`,
      [tenantId, openingId],
    )
  })
}

async function readGlSnapshot(
  client: pg.PoolClient,
  tenantId: string,
  voucherType: string,
  voucherId: string,
): Promise<GlSnapshotRow[]> {
  const result = await client.query<GlSnapshotRow>(
    `SELECT account_id, voucher_type, voucher_id,
            debit::text AS debit, credit::text AS credit
       FROM public.gl_entries
      WHERE tenant_id = $1 AND voucher_type = $2 AND voucher_id = $3
      ORDER BY account_id, voucher_type, voucher_id, debit, credit`,
    [tenantId, voucherType, voucherId],
  )
  return result.rows
}

async function readCustomerWalletRows(
  client: pg.PoolClient,
  tenantId: string,
  customerId: string,
): Promise<WalletSnapshotRow[]> {
  const result = await client.query<WalletSnapshotRow>(
    `SELECT type, amount::text AS amount, balance_after::text AS balance_after,
            reference_type, reference_id
       FROM public.customer_credit_transactions
      WHERE tenant_id = $1 AND customer_id = $2
      ORDER BY created_at, id`,
    [tenantId, customerId],
  )
  return result.rows
}

async function computeDrawerCashMinor(
  pool: pg.Pool,
  tenantId: string,
  openingId: string,
): Promise<bigint> {
  return withTenantClient(pool, tenantId, async (client) => {
    const openRes = await client.query<{ opening_amount: string }>(
      `SELECT COALESCE(SUM(opening_amount), 0)::text AS opening_amount
         FROM public.pos_opening_balances
        WHERE tenant_id = $1 AND opening_entry_id = $2 AND payment_method = 'cash'`,
      [tenantId, openingId],
    )
    const depRes = await client.query<{ net_cash: string }>(
      `SELECT COALESCE(SUM(
         CASE WHEN kind IN ('collect', 'adjust_in') THEN amount
              WHEN kind = 'refund' THEN -amount
              ELSE 0 END
       ), 0)::text AS net_cash
         FROM public.service_deposit_events
        WHERE tenant_id = $1 AND pos_opening_entry_id = $2 AND method = 'cash'`,
      [tenantId, openingId],
    )
    const payRes = await client.query<{ net_pay: string }>(
      `SELECT COALESCE(SUM(p.amount), 0)::text AS net_pay
         FROM public.payments p
         JOIN public.sales s ON s.tenant_id = p.tenant_id AND s.id = p.sale_id
        WHERE p.tenant_id = $1 AND s.pos_opening_entry_id = $2 AND p.method = 'cash'
          AND s.status <> 'void' AND p.voided_at IS NULL`,
      [tenantId, openingId],
    )
    return (
      toMinorKwd(openRes.rows[0]?.opening_amount ?? '0.000') +
      toMinorKwd(depRes.rows[0]?.net_cash ?? '0.000') +
      toMinorKwd(payRes.rows[0]?.net_pay ?? '0.000')
    )
  })
}

async function shiftAppointmentPastStartForTesting(
  pool: pg.Pool,
  tenantId: string,
  appointmentId: string,
  minutesFromNow: number,
): Promise<void> {
  await withTenantClient(pool, tenantId, async (client) => {
    await client.query(
      `WITH target AS (
         SELECT
           id,
           tenant_id,
           (date_trunc('minute', clock_timestamp() AT TIME ZONE 'UTC') + make_interval(mins => $3::int)) AS utc_ts,
           offset_minutes,
           duration_minutes,
           buffer_minutes
         FROM public.service_appointments
         WHERE tenant_id = $1 AND id = $2
       ),
       computed AS (
         SELECT
           id,
           tenant_id,
           utc_ts,
           utc_ts + make_interval(mins => offset_minutes) AS local_ts,
           (duration_minutes::bigint + buffer_minutes) * interval '1 minute' AS block_interval
         FROM target
       )
       UPDATE public.service_appointments sa
       SET scheduled_date = computed.local_ts::date,
           scheduled_time = computed.local_ts::time,
           starts_at = computed.utc_ts AT TIME ZONE 'UTC',
           blocked_until = (computed.utc_ts AT TIME ZONE 'UTC') + computed.block_interval
       FROM computed
       WHERE sa.tenant_id = computed.tenant_id AND sa.id = computed.id`,
      [tenantId, appointmentId, minutesFromNow],
    )
  })
}

async function previewAndCreateBooking(
  page: Page,
  baseURL: string,
  allowedOrigins: readonly string[],
  audit: EgressAuditLog,
  input: {
    readonly branchId: string
    readonly staffUserId: string
    readonly customerId: string
    readonly serviceItemIds: readonly string[]
    readonly scheduledDate: string
    readonly scheduledTime: string
    readonly depositAmount?: string
  },
): Promise<{ readonly status: number; readonly json: unknown; readonly previewRevision: string }> {
  const preview = await apiJson(
    page,
    'POST',
    `${baseURL}/api/service-appointments/preview`,
    allowedOrigins,
    audit,
    {
      data: {
        branchId: input.branchId,
        staffUserId: input.staffUserId,
        customerId: input.customerId,
        serviceItemIds: [...input.serviceItemIds],
        scheduledDate: input.scheduledDate,
        scheduledTime: input.scheduledTime,
      },
    },
  )
  expect(preview.status, 'booking preview must succeed').toBe(200)
  const previewRevision = asString(
    asRecord(preview.json, 'preview').previewRevision,
    'previewRevision',
  )
  const create = await apiJson(
    page,
    'POST',
    `${baseURL}/api/service-appointments`,
    allowedOrigins,
    audit,
    {
      idempotencyKey: randomUUID(),
      data: {
        branchId: input.branchId,
        staffUserId: input.staffUserId,
        customerId: input.customerId,
        serviceItemIds: [...input.serviceItemIds],
        scheduledDate: input.scheduledDate,
        scheduledTime: input.scheduledTime,
        previewRevision,
        ...(input.depositAmount !== undefined ? { depositAmount: input.depositAmount } : {}),
      },
    },
  )
  return { status: create.status, json: create.json, previewRevision }
}

async function readReminderRowsForDocument(
  pool: pg.Pool,
  tenantId: string,
  documentId: string,
): Promise<ReminderRow[]> {
  return withTenantClient(pool, tenantId, async (client) => {
    const result = await client.query<{
      threshold_days: number
      message_key: string
      message_params: unknown
      recipient_user_id: string
      recipient_account_id: string
      notification_id: string
    }>(
      `SELECT threshold_days, message_key, message_params,
              recipient_user_id, recipient_account_id, notification_id
         FROM public.staff_document_reminders
        WHERE tenant_id = $1 AND document_id = $2
        ORDER BY threshold_days ASC`,
      [tenantId, documentId],
    )
    return result.rows.map((row) => ({
      thresholdDays: Number(row.threshold_days),
      messageKey: row.message_key,
      messageParams:
        row.message_params !== null && typeof row.message_params === 'object'
          ? (row.message_params as JsonObject)
          : asRecord(JSON.parse(String(row.message_params)), 'message_params'),
      recipientUserId: row.recipient_user_id,
      recipientAccountId: row.recipient_account_id,
      notificationId: row.notification_id,
    }))
  })
}

async function readAccountNotificationRows(
  pool: pg.Pool,
  accountId: string,
): Promise<AccountNotificationRow[]> {
  const result = await pool.query<{
    id: string
    account_id: string
    type: string
    title: string
    message: string
    link: string | null
    metadata: unknown
  }>(
    `SELECT id, account_id, type, title, message, link, metadata
       FROM public.account_notifications
      WHERE account_id = $1
      ORDER BY created_at ASC`,
    [accountId],
  )
  return result.rows.map((row) => ({
    id: row.id,
    accountId: row.account_id,
    type: row.type,
    title: row.title,
    message: row.message,
    link: row.link,
    metadata:
      row.metadata !== null && typeof row.metadata === 'object'
        ? (row.metadata as JsonObject)
        : asRecord(JSON.parse(String(row.metadata ?? '{}')), 'notification.metadata'),
  }))
}

async function readFileStorageBytes(pool: pg.Pool, tenantId: string): Promise<number> {
  return withTenantClient(pool, tenantId, async (client) => {
    const result = await client.query<{ bytes: string | null }>(
      `SELECT file_storage_bytes::text AS bytes
         FROM public.tenant_usage
        WHERE tenant_id = $1`,
      [tenantId],
    )
    return Number(result.rows[0]?.bytes ?? '0')
  })
}

async function insertClosedMonthEarning(
  client: pg.PoolClient,
  input: {
    readonly tenantId: string
    readonly branchId: string
    readonly itemId: string
    readonly itemName: string
    readonly userId: string
    readonly versionId: string
    readonly saleId: string
    readonly lineId: string
    readonly invoiceNo: string
    readonly postedAt: string
    readonly businessDate: string
    readonly statementMonth: string
    readonly tierMonth: string
    readonly seq: number
    readonly amount: string
    readonly commission: string
  },
): Promise<void> {
  await client.query(
    `INSERT INTO public.sales (
       id, tenant_id, invoice_no, branch_id, subtotal, discount_amount,
       tax_amount, total, paid_amount, status, is_return, salon_posting_epoch,
       salon_posting_writer, salon_commission_owner
     ) VALUES ($1, $2, $3, $4, $5, '0.000', '0.000', $5, $5, 'completed', false, 1, 'pos', 'salon_v1')`,
    [input.saleId, input.tenantId, input.invoiceNo, input.branchId, input.amount],
  )
  await client.query(
    `INSERT INTO public.sale_items (
       id, tenant_id, sale_id, item_id, item_name, quantity, unit_price, total
     ) VALUES ($1, $2, $3, $4, $5, '1.000', $6, $6)`,
    [input.lineId, input.tenantId, input.saleId, input.itemId, input.itemName, input.amount],
  )
  await client.query(
    `INSERT INTO public.sale_item_performers (tenant_id, sale_item_id, user_id, share_bps)
     VALUES ($1, $2, $3, 10000)`,
    [input.tenantId, input.lineId, input.userId],
  )
  await client.query(
    `INSERT INTO public.salon_commission_entries (
       tenant_id, kind, user_id, currency, source_tier_month, progress_month,
       statement_month, seq, event_sale_id, event_line_id, branch_id,
       source_sale_id, source_line_id, earning_branch_id, item_id, parent_id,
       posted_at, posting_zone, pool_zone, business_date, line_ordinal, share_bps,
       quantity_delta, base_delta, session_delta, commission_amount,
       rule_kind, version_id, override_id, pre_tax_line_net, allocated_discount,
       pricing_snapshot
     ) VALUES (
       $1, 'earn', $2, 'KWD', $3::date, $3::date, $4::date, $5,
       $6, $7, $8, $6, $7, $8, $9, NULL,
       $10::timestamptz, 'Asia/Kuwait', 'Asia/Kuwait', $11::date, 0, 10000,
       '1.000', $12, 1, $13,
       'FOLLOW_PLAN', $14, NULL, $12, '0.000', '{"algorithm":"salon_v1"}'::jsonb
     )`,
    [
      input.tenantId,
      input.userId,
      input.tierMonth,
      input.statementMonth,
      input.seq,
      input.saleId,
      input.lineId,
      input.branchId,
      input.itemId,
      input.postedAt,
      input.businessDate,
      input.amount,
      input.commission,
      input.versionId,
    ],
  )
  await client.query(
    `UPDATE public.sale_items
        SET salon_commission_expected_count = 1,
            salon_commission_expected_staff = $2::jsonb
      WHERE tenant_id = $1 AND id = $3`,
    [
      input.tenantId,
      JSON.stringify([{ userId: input.userId, shareBps: 10000 }]),
      input.lineId,
    ],
  )
}

async function seedPhase4Context(
  pool: pg.Pool,
  dataset: SalonClosureDataset,
  dates: Phase4Dates,
): Promise<Phase4Seed> {
  const company = dataset.companyA
  const tenantId = company.id
  const slug = company.slug
  const ownerId = company.personas.owner.id
  const eastId = company.branches.east.id

  const fiscalYearId = randomUUID()
  const cogsAccountId = randomUUID()
  const giftCardLiabilityAccountId = randomUUID()
  const cashOverShortAccountId = randomUUID()
  const service8Id = randomUUID()
  const service10Id = randomUUID()
  const service2Id = randomUUID()
  const giftCardItemId = randomUUID()
  const commissionPlanId = randomUUID()
  const versionId = randomUUID()
  const legacySale1Id = randomUUID()
  const legacyLine1Id = randomUUID()
  const leaveTypeId = randomUUID()
  const leaveAllowanceId = randomUUID()
  const shiftDefinitionId = randomUUID()
  const shiftOccurrenceId = randomUUID()
  const cardModeId = randomUUID()

  const customerSpecs = [
    { key: 'booking', balance: '0.000' },
    { key: 'waitlist', balance: '0.000' },
    { key: 'noShow', balance: '0.000' },
    { key: 'credit15', balance: '15.000' },
    { key: 'credit5', balance: '5.000' },
    { key: 'loyalty', balance: '0.000' },
  ] as const
  const customerIds: Record<(typeof customerSpecs)[number]['key'], string> = {
    booking: '',
    waitlist: '',
    noShow: '',
    credit15: '',
    credit5: '',
    loyalty: '',
  }

  await withTenantClient(pool, tenantId, async (client) => {
    for (const spec of customerSpecs) {
      const id = randomUUID()
      customerIds[spec.key] = id
    }

    for (const [index, spec] of customerSpecs.entries()) {
      const id = customerIds[spec.key]
      const phone = `+965${randomPhoneSuffix()}`
      const email = `t108-${spec.key.toLowerCase()}-${tenantId.slice(0, 8)}-${index}@${slug}.e2e.test`
      await client.query(
        `INSERT INTO public.customers (
           id, tenant_id, name, first_name, last_name, email, phone, mobile_phone, balance
         ) VALUES ($1, $2, $3, 'T108', $4, $5, $6, $6, $7)`,
        [id, tenantId, `T108 ${spec.key}`, spec.key, email, phone, spec.balance],
      )
    }

    await client.query(
      `INSERT INTO public.fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)
       VALUES ($1, $2, $3, $4::date, $5::date, false)`,
      [fiscalYearId, tenantId, `FY-${dates.minYear}-${dates.currentYear + 1}`, dates.fiscalStart, dates.fiscalEnd],
    )

    await client.query(
      `INSERT INTO public.chart_of_accounts (
         id, tenant_id, name, account_number, root_type, account_type, is_group,
         currency, balance, is_system_account, is_active
       ) VALUES
         ($1, $3, 'Commission Cost', '5310', 'expense', 'expense_account', false, 'KWD', '0.000', false, true),
         ($2, $3, 'Gift Card Liability', '2130', 'liability', 'current_liability', false, 'KWD', '0.000', false, true),
         ($4, $3, 'Cash Over/Short', '5200', 'expense', 'expense_account', false, 'KWD', '0.000', false, true)`,
      [cogsAccountId, giftCardLiabilityAccountId, tenantId, cashOverShortAccountId],
    )

    const settingsUpdate = await client.query(
      `UPDATE public.accounting_settings
          SET current_fiscal_year_id = $2,
              auto_post_sales = true,
              default_gift_card_liability_account_id = $3,
              default_cogs_account_id = NULL,
              default_cash_over_short_account_id = $4
        WHERE tenant_id = $1`,
      [tenantId, fiscalYearId, giftCardLiabilityAccountId, cashOverShortAccountId],
    )
    expect(settingsUpdate.rowCount).toBe(1)

    await client.query(
      `INSERT INTO public.modes_of_payment (
         id, tenant_id, name, type, method_key, default_account_id, is_enabled, sort_order
       ) VALUES ($1, $2, 'Card', 'bank', 'card', $3, true, 4)
       ON CONFLICT (tenant_id, method_key) WHERE method_key IS NOT NULL DO NOTHING`,
      [cardModeId, tenantId, company.accounts.bankId],
    )

    await client.query(
      `INSERT INTO public.items (
         id, tenant_id, name, selling_price, cost_price, kind, duration_minutes,
         track_stock, track_batches, track_serial_numbers, is_active, is_gift_card
       ) VALUES
         ($1, $5, 'SVC-8', '8.000', '0.000', 'service', 30, false, false, false, true, false),
         ($2, $5, 'SVC-10', '10.000', '0.000', 'service', 30, false, false, false, true, false),
         ($3, $5, 'SVC-2', '2.000', '0.000', 'service', 30, false, false, false, true, false),
         ($4, $5, 'GC-10999', '10.999', '0.000', 'product', NULL, false, false, false, true, true)`,
      [service8Id, service10Id, service2Id, giftCardItemId, tenantId],
    )

    for (const itemId of [service8Id, service10Id, service2Id]) {
      await client.query(
        `INSERT INTO public.service_booking_buffers (
           tenant_id, item_id, updated_by, buffer_minutes, version
         ) VALUES ($1, $2, $3, 10, 1)`,
        [tenantId, itemId, ownerId],
      )
    }

    await client.query(
      `INSERT INTO public.commission_plans (id, tenant_id, name, plan, is_active, created_by)
       VALUES ($1, $2, 'T108 Salon 10pct', $3::jsonb, true, $4)`,
      [commissionPlanId, tenantId, COMMISSION_PLAN_BODY, ownerId],
    )
    await client.query(
      `INSERT INTO public.commission_plan_versions (
         id, tenant_id, plan_id, user_id, version, effective_from, whole_period, plan, created_by
       ) VALUES ($1, $2, $3, $4, 1, $5::date, false, $6::jsonb, $7)`,
      [versionId, tenantId, commissionPlanId, company.personas.self.id, `${dates.minYear}-01-01`, COMMISSION_PLAN_BODY, ownerId],
    )

    await client.query(
      `INSERT INTO public.leave_types (id, tenant_id, name, paid, retired, created_by)
       VALUES ($1, $2, 'T108 Annual', true, false, $3)`,
      [leaveTypeId, tenantId, ownerId],
    )
    await client.query(
      `INSERT INTO public.leave_allowances (
         id, tenant_id, user_id, type_id, calendar_year, opening_days, created_by
       ) VALUES ($1, $2, $3, $4, $5, 20, $6)`,
      [leaveAllowanceId, tenantId, company.personas.self.id, leaveTypeId, dates.currentYear, ownerId],
    )

    await client.query(
      `INSERT INTO public.attendance_shift_definitions (
         id, tenant_id, branch_id, name, start_time, end_time, retired, version, updated_by
       ) VALUES ($1, $2, $3, 'T108 East Shift', '08:00', '22:00', false, 1, $4)`,
      [shiftDefinitionId, tenantId, eastId, ownerId],
    )
    await client.query(
      `INSERT INTO public.attendance_occurrences (
         id, tenant_id, definition_id, definition_version, branch_id, user_id, name,
         working_date, end_date, time_zone, start_time, end_time,
         start_offset_minutes, end_offset_minutes, starts_at, ends_at,
         grace_minutes, policy_version, published_by, published_at
       ) VALUES (
         $1, $2, $3, 1, $4, $5, $6,
         $7::date, $7::date, $8, '08:00', '22:00',
         $9, $9, $10::timestamptz, $11::timestamptz,
         0, 1, $12, clock_timestamp()
       )`,
      [
        shiftOccurrenceId,
        tenantId,
        shiftDefinitionId,
        eastId,
        company.personas.self.id,
        'T108 East Shift',
        dates.futureDay,
        TIMEZONE_KUWAIT,
        KUWAIT_OFFSET_MINUTES,
        kuwaitInstantIso(dates.futureDay, '08:00'),
        kuwaitInstantIso(dates.futureDay, '22:00'),
        ownerId,
      ],
    )
    await client.query(
      `INSERT INTO public.attendance_occurrences (
         id, tenant_id, definition_id, definition_version, branch_id, user_id, name,
         working_date, end_date, time_zone, start_time, end_time,
         start_offset_minutes, end_offset_minutes, starts_at, ends_at,
         grace_minutes, policy_version, published_by, published_at
       ) VALUES (
         $1, $2, $3, 1, $4, $5, $6,
         $7::date, $7::date, $8, '00:00', '23:59',
         $9, $9, clock_timestamp() - interval '2 hours', clock_timestamp() + interval '4 hours',
         0, 1, $10, clock_timestamp()
       )`,
      [
        randomUUID(),
        tenantId,
        shiftDefinitionId,
        eastId,
        company.personas.self.id,
        'T108 Today Span',
        dates.todayKuwait,
        TIMEZONE_KUWAIT,
        KUWAIT_OFFSET_MINUTES,
        ownerId,
      ],
    )

    await client.query(
      `INSERT INTO public.salon_commission_periods (
         tenant_id, user_id, currency, tier_month, qualifying_amount, sessions, last_seq
       ) VALUES ($1, $2, 'KWD', $3::date, '7.500', 2, 2)`,
      [tenantId, company.personas.self.id, dates.prevMonthStart],
    )

    await insertClosedMonthEarning(client, {
      tenantId,
      branchId: eastId,
      itemId: service8Id,
      itemName: 'SVC-8',
      userId: company.personas.self.id,
      versionId,
      saleId: legacySale1Id,
      lineId: legacyLine1Id,
      invoiceNo: 'T108-PREV-1',
      postedAt: `${dates.prevMonthMid}T12:00:00.000Z`,
      businessDate: dates.prevMonthMid,
      statementMonth: dates.prevMonthStart,
      tierMonth: dates.prevMonthStart,
      seq: 1,
      amount: '5.000',
      commission: '5.000',
    })
  })

  return {
    fiscalYearId,
    cogsAccountId,
    giftCardLiabilityAccountId,
    cashOverShortAccountId,
    service8Id,
    service10Id,
    service2Id,
    giftCardItemId,
    commissionPlanId,
    versionId,
    legacySale1Id,
    legacyLine1Id,
    leaveTypeId,
    leaveAllowanceId,
    shiftDefinitionId,
    shiftOccurrenceId,
    customerIds,
  }
}

async function auditViewport(
  page: Page,
  options: AuditSalonViewportSurfaceOptions,
  measured: ViewportMeasurementRecord[],
  layoutMeasurements: ViewportMeasurementRecord[],
): Promise<ViewportMeasurementRecord> {
  const record = await auditSalonViewportSurface(page, options)
  measured.push(record)
  layoutMeasurements.push(record)
  const diagnostics = JSON.stringify({
    layout: options.layout.key,
    screen: options.screen,
    status: record.status,
    rtl: record.rtl.reason,
    overflow: record.overflow.reason,
    touchTargets: record.touchTargets.reason,
    touchCheckedCount: record.touchTargets.checkedCount,
    touchViolations: record.touchTargets.violations,
    keyboard: record.keyboard.reason,
    tables: record.tables.map((table) => ({ name: table.name, passed: table.passed, reason: table.reason })),
    formatting: record.formatting.reason,
    formattingMalformed: record.formatting.malformedAmounts,
    formattingPrecision: record.formatting.currencyPrecisionViolations,
    formattingMissingSelectors: record.formatting.missingSelectors,
    formattingMissingDates: record.formatting.missingExpectedDates,
    formattingInvalidDates: record.formatting.invalidDates,
  })
  expect(record.status, diagnostics).toBe('passed')
  expect(record.rtl.passed, diagnostics).toBe(true)
  expect(record.overflow.passed, diagnostics).toBe(true)
  expect(record.touchTargets.passed, diagnostics).toBe(true)
  expect(record.keyboard.passed, diagnostics).toBe(true)
  expect(record.formatting.passed, diagnostics).toBe(true)
  expect(record.tables.every((table) => table.passed), diagnostics).toBe(true)
  return record
}

function expectPayslipPdf(
  result: BinaryDownloadResult,
  locale: NeededLocale,
  slipNo: string,
  label: string,
): void {
  expect(result.status, `${label} status`).toBe(200)
  expect(result.headers['content-type'] ?? '', `${label} content-type`).toContain('application/pdf')
  expect(result.headers['cache-control'], `${label} cache-control`).toBe('private, no-store')
  expect(result.headers['x-content-type-options'], `${label} nosniff`).toBe('nosniff')
  const disposition = (result.headers['content-disposition'] ?? '').toLowerCase()
  expect(disposition, `${label} disposition`).toContain('attachment')
  const safeSlip = sanitizeSlipFilenameSegment(slipNo).toLowerCase()
  expect(disposition, `${label} pdf filename`).toContain(`-${locale}.pdf`)
  expect(disposition, `${label} sanitized slip filename`).toContain(`payslip-${safeSlip}-${locale}.pdf`)
  expect(result.buffer.length, `${label} size`).toBeGreaterThan(5000)
  expect(result.buffer.subarray(0, 7).toString('latin1'), `${label} magic`).toBe('%PDF-1.')
  const raw = result.buffer.toString('latin1')
  const text = inspectPdfFontStreams(result.buffer)
  expect(/\/BaseFont\s*\/(?:[A-Z]{6}\+)?NotoSansArabic/.test(text), `${label} NotoSansArabic`).toBe(true)
  expect(
    /\/BaseFont\s*\/(?:[A-Z]{6}\+)?NotoSans(?![A-Za-z]*Arabic)/.test(text),
    `${label} NotoSans Latin`,
  ).toBe(true)
  expect(
    raw.includes('/FontFile2') || text.includes('/FontFile2'),
    `${label} embedded TrueType FontFile2`,
  ).toBe(true)
  expect(/\/BaseFont\s*\/(?:[A-Z]{6}\+)?Inter(?![A-Za-z])/.test(text), `${label} no Inter`).toBe(
    false,
  )
  expectPdfTitleMetadata(
    result.buffer,
    locale === 'ar' ? `قسيمة الراتب ${slipNo}` : `Salary Slip ${slipNo}`,
    label,
  )
}

const layoutMeasurements: ViewportMeasurementRecord[] = []
const layoutSummaries: Array<Record<string, unknown>> = []

test.describe.serial('Salon Phase 4 Connected Closure (Item 22 / US5 T108)', () => {
  for (const layout of SALON_CLOSURE_LAYOUTS) {
    test(`Item 22 connected journey (${layout.key})`, async ({
      browser,
      closureBoundary,
      egressAudit,
    }, testInfo) => {
      test.setTimeout(300_000)
      const baselineSha = resolveBaselineSha()
      expect(baselineSha).toMatch(/^[0-9a-f]{40}$/)
      const runtime = assertClosureRuntimeReady(process.env)
      const poolHandle: ValidatedClosurePool = createValidatedClosurePool(runtime)
      const baseURL = closureBoundary.baseURL
      const allowedOrigins = closureBoundary.allowedOrigins
      const measured: ViewportMeasurementRecord[] = []

      let dataset: SalonClosureDataset | null = null
      let accountId: string | null = null
      let activeShift: ShiftHandle | null = null
      let ownerSession: ActorSession | null = null
      let managerSession: ActorSession | null = null
      let selfSession: ActorSession | null = null

      try {
        const mock = await createR2MockClient(allowedOrigins, egressAudit)
        const cronSecret = requireClosureCronSecret()
        expect(mock).toBeTruthy()

        dataset = await seedSalonClosureDataset(poolHandle, layout)
        const company = dataset.companyA
        const tenantId = company.id
        const slug = company.slug
        const eastId = company.branches.east.id
        const westId = company.branches.west.id
        const eastWarehouseId = company.warehouses.eastId
        const owner = company.personas.owner
        const manager = company.personas.branchManager
        const self = company.personas.self
        const dates = phase4Dates()
        const labels = labelsForLocale(layout.locale)

        const controlBefore = await captureControlCompanySnapshot(poolHandle.pool, dataset.companyB.id)

        await withActorPage({
          browser,
          baseURL,
          allowedOrigins,
          audit: egressAudit,
          tenantSlug: slug,
          tenantId,
          actor: owner,
          locale: layout.locale,
          run: async (probePage) => {
            expect(await probeBlockedExternalEgress(probePage, egressAudit)).toBe(true)
          },
        })

        const denialReceipt = await verifyDenialPathsBeforePositiveJourney({
          browser,
          pool: poolHandle.pool,
          baseURL,
          allowedOrigins,
          dataset,
          layout,
        })
        assertDenialsVerifiedBeforeJourney(denialReceipt, {
          datasetId: dataset.datasetId,
          layoutKey: layout.key,
        })

        const seeded = await seedPhase4Context(poolHandle.pool, dataset, dates)

        ownerSession = await openActorSession({
          browser,
          baseURL,
          allowedOrigins,
          audit: egressAudit,
          tenantSlug: slug,
          tenantId,
          actor: owner,
          locale: layout.locale,
          viewport: { width: 1440, height: 900 },
        })
        managerSession = await openActorSession({
          browser,
          baseURL,
          allowedOrigins,
          audit: egressAudit,
          tenantSlug: slug,
          tenantId,
          actor: manager,
          locale: layout.locale,
          viewport: { width: 1440, height: 900 },
        })
        selfSession = await openActorSession({
          browser,
          baseURL,
          allowedOrigins,
          audit: egressAudit,
          tenantSlug: slug,
          tenantId,
          actor: self,
          locale: layout.locale,
          viewport: { width: 1440, height: 900 },
        })
        const ownerPage = ownerSession.page
        const managerPage = managerSession.page
        const selfPage = selfSession.page

        // ------------------------------------------------------------------
        // 4.1-4.4: Salon configuration, pricing, performers, POS customer,
        // legacy denial and accessible service appointments.
        // ------------------------------------------------------------------
        const basics = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
          const tenantRes = await client.query<{ business_type: string; currency: string }>(
            `SELECT business_type, currency FROM public.tenants WHERE id = $1`,
            [tenantId],
          )
          const itemRes = await client.query<{ selling_price: string; duration_minutes: number | null }>(
            `SELECT selling_price::text AS selling_price, duration_minutes
               FROM public.items
              WHERE tenant_id = $1 AND id = $2`,
            [tenantId, seeded.service8Id],
          )
          const bufferRes = await client.query<{ buffer_minutes: number }>(
            `SELECT buffer_minutes
               FROM public.service_booking_buffers
              WHERE tenant_id = $1 AND item_id = $2`,
            [tenantId, seeded.service8Id],
          )
          return {
            tenant: tenantRes.rows[0] ?? null,
            item: itemRes.rows[0] ?? null,
            buffer: bufferRes.rows[0] ?? null,
          }
        })
        expect(basics.tenant).toEqual({ business_type: 'salon', currency: 'KWD' })
        expect(basics.item).toEqual({ selling_price: '8.000', duration_minutes: 30 })
        expect(basics.buffer).toEqual({ buffer_minutes: 10 })

        const performers = await apiJson(
          ownerPage,
          'GET',
          `${baseURL}/api/pos/performers?branchId=${eastId}`,
          allowedOrigins,
          egressAudit,
        )
        expect(performers.status).toBe(200)
        const performerList = asArray(performers.json, 'pos.performers').map((entry) =>
          asRecord(entry, 'pos.performer'),
        )
        expect(
          performerList.some(
            (entry) => asString(entry.id, 'performer.id') === self.id,
          ),
        ).toBe(true)

        const posCustomerName = `T108 POS Customer ${layout.key}`
        const posCustomerPhone = `+965${randomPhoneSuffix()}`
        await ownerPage.setViewportSize({ width: layout.width, height: layout.height })
        const ownerShift = await openDedicatedShiftViaApi(ownerPage, baseURL, allowedOrigins, egressAudit, {
          profileId: company.pos.eastProfileId,
          branchId: eastId,
          userId: owner.id,
          openingCash: '20.000',
          label: 'OWNER',
        })
        activeShift = ownerShift
        await ownerPage.goto(`${baseURL}/c/${slug}/pos`, { waitUntil: 'domcontentloaded' })
        const cartRoot = ownerPage.locator('[data-cart-region="root"]')
        await cartRoot.waitFor({ state: 'attached', timeout: 30_000 })
        if (layout.width < 768) {
          const cartTab = ownerPage.locator('[role="tab"][data-view="cart"]')
          await cartTab.waitFor({ state: 'visible', timeout: 30_000 })
          await cartTab.click()
        }
        await cartRoot.waitFor({ state: 'visible', timeout: 30_000 })
        const customerSelector = cartRoot.getByRole('combobox').first()
        await customerSelector.waitFor({ state: 'visible', timeout: 30_000 })
        await customerSelector.click()
        await customerSelector.fill(posCustomerName)
        const createCustomerOption = ownerPage
          .getByRole('option')
          .filter({ hasText: posCustomerName })
          .first()
        await createCustomerOption.waitFor({ state: 'visible', timeout: 15_000 })
        await createCustomerOption.click()
        const customerDialog = ownerPage.locator('[role="dialog"]')
        await customerDialog.waitFor({ state: 'visible', timeout: 15_000 })
        await customerDialog.locator('form button[type="button"]').nth(1).click()
        const customerPhoneInput = customerDialog.locator('input[type="tel"]').first()
        await customerPhoneInput.waitFor({ state: 'visible', timeout: 10_000 })
        await customerPhoneInput.fill(posCustomerPhone)
        const customerCreateResponsePromise = ownerPage.waitForResponse(
          (response) =>
            response.request().method() === 'POST' &&
            new URL(response.url()).pathname === '/api/customers',
          { timeout: 30_000 },
        )
        await customerDialog.locator('form button[type="submit"]').click()
        const customerCreateResponse = await customerCreateResponsePromise
        const customerCreateJson: unknown = await customerCreateResponse.json()
        expect(customerCreateResponse.status(), JSON.stringify(customerCreateJson)).toBe(200)
        const posCustomerBody = asRecord(customerCreateJson, 'pos.customer')
        const posCustomerId = asString(posCustomerBody.id, 'pos.customer.id')
        expect(posCustomerId).toMatch(UUID_PATTERN)
        expect(posCustomerBody.name).toBe(posCustomerName)
        await expect(customerDialog).toHaveCount(0, { timeout: 15_000 })
        await expect(customerSelector).toHaveValue(posCustomerName, { timeout: 15_000 })
        const posCustomerRow = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
          const res = await client.query<{ id: string; name: string; phone: string | null }>(
            `SELECT id, name, phone
               FROM public.customers
              WHERE tenant_id = $1 AND id = $2`,
            [tenantId, posCustomerId],
          )
          return res.rows[0] ?? null
        })
        expect(posCustomerRow).toEqual({
          id: posCustomerId,
          name: posCustomerName,
          phone: posCustomerPhone,
        })
        await closeDedicatedShiftViaApi(
          ownerPage,
          baseURL,
          allowedOrigins,
          egressAudit,
          poolHandle.pool,
          tenantId,
          seeded.cashOverShortAccountId,
          ownerShift.openingId,
          '20.000',
        )
        activeShift = null
        await ownerPage.setViewportSize({ width: 1440, height: 900 })

        const appointmentsPage = await apiJson(
          ownerPage,
          'GET',
          `${baseURL}/c/${slug}/appointments`,
          allowedOrigins,
          egressAudit,
        )
        expect(appointmentsPage.status).toBe(404)
        for (const forbiddenPath of [
          `/c/${slug}/settings/commissions`,
          `/c/${slug}/my/commissions`,
        ]) {
          const denied = await apiJson(
            ownerPage,
            'GET',
            `${baseURL}${forbiddenPath}`,
            allowedOrigins,
            egressAudit,
          )
          expect(denied.status, forbiddenPath).toBe(404)
        }
        const serviceAppointmentsPageResponse = await apiJson(
          ownerPage,
          'GET',
          `${baseURL}/c/${slug}/service-appointments`,
          allowedOrigins,
          egressAudit,
        )
        expect(serviceAppointmentsPageResponse.status).toBe(200)

        // ------------------------------------------------------------------
        // 4.7-4.10: Attendance settings, QR rotation, branch timezones,
        // published roster occurrence, leave type/allowance and booking.
        // ------------------------------------------------------------------
        const attendanceSettings = await apiJson(
          ownerPage,
          'GET',
          `${baseURL}/api/attendance/settings`,
          allowedOrigins,
          egressAudit,
        )
        expect(attendanceSettings.status).toBe(200)
        const settingsBody = asRecord(attendanceSettings.json, 'attendance.settings')
        expect(settingsBody.allowedSeconds).toEqual([30, 45, 60])
        const settingsUpdate = await apiJson(
          ownerPage,
          'PUT',
          `${baseURL}/api/attendance/settings`,
          allowedOrigins,
          egressAudit,
          { data: { scope: 'tenant', rotationSeconds: 45 } },
        )
        expect(settingsUpdate.status, JSON.stringify(settingsUpdate.json)).toBe(200)
        expect(asRecord(settingsUpdate.json, 'attendance.settings.update').tenantDefaultSeconds).toBe(45)
        const attendancePolicy = await apiJson(
          ownerPage,
          'GET',
          `${baseURL}/api/attendance/policy`,
          allowedOrigins,
          egressAudit,
        )
        expect(attendancePolicy.status).toBe(200)
        const policyBody = asRecord(attendancePolicy.json, 'attendance.policy')
        expect(policyBody.owner).toBe(true)
        const policyUpdate = await apiJson(
          ownerPage,
          'PUT',
          `${baseURL}/api/attendance/policy`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: {
              expectedVersion: asNumber(policyBody.version, 'attendance.policy.version'),
              graceMinutes: 5,
            },
          },
        )
        expect(policyUpdate.status, JSON.stringify(policyUpdate.json)).toBe(200)
        expect(asRecord(policyUpdate.json, 'attendance.policy.update').graceMinutes).toBe(5)

        const dutyChecks = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
          const branchRes = await client.query<{ id: string; timezone: string }>(
            `SELECT id, timezone FROM public.branches
              WHERE tenant_id = $1 AND id = ANY($2::uuid[])`,
            [tenantId, [eastId, westId]],
          )
          const occRes = await client.query<{ count: number }>(
            `SELECT count(*)::int AS count
               FROM public.attendance_occurrences
              WHERE tenant_id = $1 AND branch_id = $2 AND user_id = $3
                AND working_date = $4::date AND published_at IS NOT NULL`,
            [tenantId, eastId, self.id, dates.futureDay],
          )
          const leaveRes = await client.query<{ count: number }>(
            `SELECT count(*)::int AS count
               FROM public.leave_allowances
              WHERE tenant_id = $1 AND user_id = $2 AND type_id = $3 AND calendar_year = $4`,
            [tenantId, self.id, seeded.leaveTypeId, dates.currentYear],
          )
          const qrSettings = await client.query<{
            count: number
            tenant_rotation_seconds: number | null
          }>(
            `SELECT count(*)::int AS count,
                    (SELECT rotation_seconds
                       FROM public.attendance_qr_settings
                      WHERE tenant_id = $1 AND branch_id IS NULL) AS tenant_rotation_seconds
               FROM public.attendance_qr_settings
              WHERE tenant_id = $1`,
            [tenantId],
          )
          return {
            branches: branchRes.rows,
            occurrenceCount: occRes.rows[0]?.count ?? 0,
            leaveAllowanceCount: leaveRes.rows[0]?.count ?? 0,
            qrSettingsCount: qrSettings.rows[0]?.count ?? 0,
            qrTenantRotationSeconds: qrSettings.rows[0]?.tenant_rotation_seconds ?? null,
          }
        })
        const timezoneById = new Map(dutyChecks.branches.map((branch) => [branch.id, branch.timezone]))
        expect(timezoneById.get(eastId)).toBe('Asia/Kuwait')
        expect(timezoneById.get(westId)).toBe('Asia/Dubai')
        expect(dutyChecks.occurrenceCount).toBe(1)
        expect(dutyChecks.leaveAllowanceCount).toBe(1)
        expect(dutyChecks.qrSettingsCount).toBe(1)
        expect(dutyChecks.qrTenantRotationSeconds).toBe(45)

        // 4.7 QR rotation, branch location area and a real QR clock-in.
        const areaUpdate = await apiJson(
          ownerPage,
          'PUT',
          `${baseURL}/api/attendance/area`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: {
              branchId: eastId,
              latitude: 29.3759,
              longitude: 47.9774,
              radiusM: 100,
              expectedVersion: 0,
            },
          },
        )
        expect(areaUpdate.status, JSON.stringify(areaUpdate.json)).toBe(200)
        expect(asRecord(areaUpdate.json, 'attendance.area').version).toBe(1)

        const fetchLiveDisplayToken = async (): Promise<string> => {
          for (let attempt = 0; attempt < 2; attempt += 1) {
            const display = await apiJson(
              ownerPage,
              'POST',
              `${baseURL}/api/attendance/display-token`,
              allowedOrigins,
              egressAudit,
              { data: { branchId: eastId } },
            )
            expect(display.status, JSON.stringify(display.json)).toBe(200)
            const displayBody = asRecord(display.json, 'attendance.displayToken')
            const token = asString(displayBody.token, 'attendance.displayToken.token')
            expect(token).toMatch(/^AQ1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/)
            const window = asRecord(displayBody.window, 'attendance.displayToken.window')
            expect(window.seconds).toBe(45)
            const startMs = Date.parse(asString(window.start, 'attendance.displayToken.window.start'))
            const endMs = Date.parse(asString(window.end, 'attendance.displayToken.window.end'))
            expect(Number.isFinite(startMs)).toBe(true)
            expect(Number.isFinite(endMs)).toBe(true)
            expect(endMs - startMs).toBe(45_000)
            const tokenSegments = token.split('.')
            expect(tokenSegments).toHaveLength(3)
            const claims = asRecord(
              JSON.parse(
                Buffer.from(tokenSegments[1] ?? '', 'base64url').toString('utf8'),
              ) as unknown,
              'attendance.displayToken.claims',
            )
            expect(claims.windowSeconds).toBe(45)
            const claimWindowStart = asNumber(
              claims.windowStart,
              'attendance.displayToken.claims.windowStart',
            )
            const claimWindowEnd = asNumber(
              claims.windowEnd,
              'attendance.displayToken.claims.windowEnd',
            )
            expect(claimWindowEnd - claimWindowStart).toBe(45)
            expect(claimWindowStart * 1000).toBe(startMs)
            expect(claimWindowEnd * 1000).toBe(endMs)
            const remaining = endMs - Date.now()
            if (remaining >= 10_000 || attempt === 1) return token
            await ownerPage.waitForTimeout(Math.max(0, remaining) + 250)
          }
          throw new Error('Unable to issue a live attendance QR token for the clock-in check.')
        }

        const todayDuty = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
          const res = await client.query<{ count: number }>(
            `SELECT count(*)::int AS count
               FROM public.attendance_occurrences
              WHERE tenant_id = $1 AND user_id = $2 AND branch_id = $3
                AND working_date = $4::date AND cancelled_at IS NULL
                AND starts_at <= clock_timestamp() AND ends_at >= clock_timestamp()`,
            [tenantId, self.id, eastId, dates.todayKuwait],
          )
          return res.rows[0]?.count ?? 0
        })
        expect(todayDuty).toBe(1)

        const outOfRangeToken = await fetchLiveDisplayToken()
        const outOfRangeClock = await apiJson(
          selfPage,
          'POST',
          `${baseURL}/api/attendance/clock`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: {
              action: 'clock_in',
              branchId: eastId,
              token: outOfRangeToken,
              reading: {
                latitude: 25.2048,
                longitude: 55.2708,
                accuracyM: 10,
                observedAt: new Date().toISOString(),
              },
            },
          },
        )
        expect(outOfRangeClock.status, JSON.stringify(outOfRangeClock.json)).toBe(403)
        expect(asRecord(outOfRangeClock.json, 'attendance.clock.outOfRange').code).toBe('OUTSIDE_AREA')
        const noAttendanceWritten = await withTenantClient(
          poolHandle.pool,
          tenantId,
          async (client) => {
            const res = await client.query<{ count: number }>(
              `SELECT count(*)::int AS count
                 FROM public.attendance_records
                WHERE tenant_id = $1 AND user_id = $2 AND branch_id = $3`,
              [tenantId, self.id, eastId],
            )
            return res.rows[0]?.count ?? 0
          },
        )
        expect(noAttendanceWritten).toBe(0)

        const inRangeToken = await fetchLiveDisplayToken()
        const inRangeClock = await apiJson(
          selfPage,
          'POST',
          `${baseURL}/api/attendance/clock`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: {
              action: 'clock_in',
              branchId: eastId,
              token: inRangeToken,
              reading: {
                latitude: 29.3759,
                longitude: 47.9774,
                accuracyM: 10,
                observedAt: new Date().toISOString(),
              },
            },
          },
        )
        expect(inRangeClock.status, JSON.stringify(inRangeClock.json)).toBe(200)
        const inRangeBody = asRecord(inRangeClock.json, 'attendance.clock.in')
        expect(inRangeBody.action).toBe('clock_in')
        expect(inRangeBody.status).toBe('clocked_in')
        const attendanceId = asString(inRangeBody.id, 'attendance.clock.in.id')
        expect(attendanceId).toMatch(UUID_PATTERN)
        const recordedAttendance = await withTenantClient(
          poolHandle.pool,
          tenantId,
          async (client) => {
            const record = await client.query<{
              id: string
              user_id: string
              branch_id: string
              clock_out_at: string | null
            }>(
              `SELECT id, user_id, branch_id, clock_out_at
                 FROM public.attendance_records
                WHERE tenant_id = $1 AND id = $2`,
              [tenantId, attendanceId],
            )
            const consumed = await client.query<{
              action: string
              source: string
              token_version: number | null
              signed: boolean
            }>(
              `SELECT action, source, token_version, (signing_key_id IS NOT NULL) AS signed
                 FROM public.attendance_window_consumptions
                WHERE tenant_id = $1 AND attendance_id = $2 AND action = 'clock_in'`,
              [tenantId, attendanceId],
            )
            return { record: record.rows[0] ?? null, consumed: consumed.rows[0] ?? null }
          },
        )
        expect(recordedAttendance.record).toMatchObject({
          id: attendanceId,
          user_id: self.id,
          branch_id: eastId,
          clock_out_at: null,
        })
        expect(recordedAttendance.consumed).toEqual({
          action: 'clock_in',
          source: 'qr',
          token_version: 1,
          signed: true,
        })

        // 4.8 Real roster publish via the shift and roster APIs.
        const rosterDay = civilDateInTz(TIMEZONE_KUWAIT, 4)
        const shiftDefinition = await apiJson(
          ownerPage,
          'PUT',
          `${baseURL}/api/attendance/shifts`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: {
              branchId: eastId,
              expectedVersion: 0,
              retired: false,
              name: 'T108 Closure Publish Shift',
              startTime: '09:00',
              endTime: '17:00',
            },
          },
        )
        expect(shiftDefinition.status, JSON.stringify(shiftDefinition.json)).toBe(200)
        const shiftDefinitionBody = asRecord(shiftDefinition.json, 'attendance.shift.definition')
        const definitionId = asString(shiftDefinitionBody.definitionId, 'attendance.shift.definitionId')
        const definitionVersion = asNumber(shiftDefinitionBody.version, 'attendance.shift.version')
        const rosterIntent = {
          action: 'publish',
          branchId: eastId,
          definitionId,
          definitionVersion,
          date: rosterDay,
          offsets: [],
          userIds: [self.id],
        }
        const rosterPreview = await apiJson(
          ownerPage,
          'POST',
          `${baseURL}/api/attendance/roster/preview`,
          allowedOrigins,
          egressAudit,
          { data: rosterIntent },
        )
        expect(rosterPreview.status, JSON.stringify(rosterPreview.json)).toBe(200)
        const rosterPreviewBody = asRecord(rosterPreview.json, 'attendance.roster.preview')
        const rosterPreviewRevision = asString(
          rosterPreviewBody.previewRevision,
          'attendance.roster.preview.previewRevision',
        )
        expect(rosterPreviewRevision).toMatch(SHA256_HEX_PATTERN)
        const previewOccurrences = asArray(
          rosterPreviewBody.occurrences,
          'attendance.roster.preview.occurrences',
        ).map((entry) => asRecord(entry, 'attendance.roster.preview.occurrence'))
        expect(previewOccurrences).toHaveLength(1)
        expect(previewOccurrences[0]).toMatchObject({
          userId: self.id,
          workingDate: rosterDay,
          timeZone: TIMEZONE_KUWAIT,
          startOffsetMinutes: KUWAIT_OFFSET_MINUTES,
          endOffsetMinutes: KUWAIT_OFFSET_MINUTES,
        })
        const rosterCommit = await apiJson(
          ownerPage,
          'POST',
          `${baseURL}/api/attendance/roster`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: { ...rosterIntent, previewRevision: rosterPreviewRevision },
          },
        )
        expect(rosterCommit.status, JSON.stringify(rosterCommit.json)).toBe(200)
        const rosterCommitBody = asRecord(rosterCommit.json, 'attendance.roster.commit')
        const publishedOccurrenceIds = asArray(
          rosterCommitBody.occurrenceIds,
          'attendance.roster.commit.occurrenceIds',
        ).map((entry) => asString(entry, 'attendance.roster.commit.occurrenceId'))
        expect(publishedOccurrenceIds).toHaveLength(1)
        const publishedOccurrenceId = publishedOccurrenceIds[0]
        expect(publishedOccurrenceId).toMatch(UUID_PATTERN)
        expect(asString(rosterCommitBody.id, 'attendance.roster.commit.id')).toBe(publishedOccurrenceId)
        const rosterRead = await apiJson(
          ownerPage,
          'GET',
          `${baseURL}/api/attendance/roster?branchId=${eastId}&from=${rosterDay}&to=${rosterDay}`,
          allowedOrigins,
          egressAudit,
        )
        expect(rosterRead.status, JSON.stringify(rosterRead.json)).toBe(200)
        const rosterRows = asArray(
          asRecord(rosterRead.json, 'attendance.roster').occurrences,
          'attendance.roster.occurrences',
        ).map((entry) => asRecord(entry, 'attendance.roster.occurrence'))
        const publishedRosterRow = rosterRows.find(
          (row) => asString(row.id, 'attendance.roster.occurrence.id') === publishedOccurrenceId,
        )
        if (!publishedRosterRow) {
          throw new Error('Published roster occurrence was not visible through GET /api/attendance/roster.')
        }
        expect(publishedRosterRow).toMatchObject({
          userId: self.id,
          workingDate: rosterDay,
          timeZone: TIMEZONE_KUWAIT,
        })
        expect(asRecord(publishedRosterRow.branch, 'attendance.roster.occurrence.branch').id).toBe(eastId)
        const publishedRosterDbCount = await withTenantClient(
          poolHandle.pool,
          tenantId,
          async (client) => {
            const res = await client.query<{ count: number }>(
              `SELECT count(*)::int AS count
                 FROM public.attendance_occurrences
                WHERE tenant_id = $1 AND branch_id = $2 AND user_id = $3
                  AND working_date = $4::date AND cancelled_at IS NULL
                  AND published_at IS NOT NULL`,
              [tenantId, eastId, self.id, rosterDay],
            )
            return res.rows[0]?.count ?? 0
          },
        )
        expect(publishedRosterDbCount).toBe(1)

        // 4.9 Leave request/approval and overtime decision via real APIs.
        const leaveDay = civilDateInTz(TIMEZONE_KUWAIT, 6)
        await withTenantClient(poolHandle.pool, tenantId, async (client) => {
          await client.query(
            `INSERT INTO public.leave_allowances (
               id, tenant_id, user_id, type_id, calendar_year, opening_days, created_by
             )
             SELECT $1, $2, $3, $4, $5, 20, $6
              WHERE NOT EXISTS (
                SELECT 1 FROM public.leave_allowances
                 WHERE tenant_id = $2 AND user_id = $3 AND type_id = $4 AND calendar_year = $5
              )`,
            [
              randomUUID(),
              tenantId,
              self.id,
              seeded.leaveTypeId,
              Number(leaveDay.slice(0, 4)),
              owner.id,
            ],
          )
        })
        const leavePreview = await apiJson(
          selfPage,
          'POST',
          `${baseURL}/api/my/leave/preview`,
          allowedOrigins,
          egressAudit,
          {
            data: {
              branchId: eastId,
              typeId: seeded.leaveTypeId,
              startDate: leaveDay,
              endDate: leaveDay,
            },
          },
        )
        expect(leavePreview.status, JSON.stringify(leavePreview.json)).toBe(200)
        const leavePreviewRevision = asString(
          asRecord(leavePreview.json, 'leave.preview').previewRevision,
          'leave.preview.previewRevision',
        )
        expect(leavePreviewRevision).toMatch(SHA256_HEX_PATTERN)
        const leaveSubmit = await apiJson(
          selfPage,
          'POST',
          `${baseURL}/api/my/leave`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: {
              branchId: eastId,
              typeId: seeded.leaveTypeId,
              startDate: leaveDay,
              endDate: leaveDay,
              previewRevision: leavePreviewRevision,
            },
          },
        )
        expect(leaveSubmit.status, JSON.stringify(leaveSubmit.json)).toBe(200)
        const leaveSubmitBody = asRecord(leaveSubmit.json, 'leave.submit')
        const leaveRequestId = asString(leaveSubmitBody.id, 'leave.submit.id')
        expect(leaveRequestId).toMatch(UUID_PATTERN)
        expect(leaveSubmitBody.state).toBe('pending')
        const leaveApprove = await apiJson(
          ownerPage,
          'POST',
          `${baseURL}/api/leave/requests/${leaveRequestId}/decision`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: { action: 'approve', expectedVersion: 1 },
          },
        )
        expect(leaveApprove.status, JSON.stringify(leaveApprove.json)).toBe(200)
        const leaveApproveBody = asRecord(leaveApprove.json, 'leave.approve')
        expect(leaveApproveBody.state).toBe('approved')
        expect(leaveApproveBody.version).toBe(2)
        const leavePersisted = await withTenantClient(
          poolHandle.pool,
          tenantId,
          async (client) => {
            const request = await client.query<{ state: string; version: number }>(
              `SELECT state, version FROM public.leave_requests WHERE tenant_id = $1 AND id = $2`,
              [tenantId, leaveRequestId],
            )
            const movements = await client.query<{
              kind: string
              delta_days: number
              calendar_year: number
            }>(
              `SELECT kind, delta_days, calendar_year
                 FROM public.leave_movements
                WHERE tenant_id = $1 AND request_id = $2
                ORDER BY calendar_year, kind, id`,
              [tenantId, leaveRequestId],
            )
            return {
              request: request.rows[0] ?? null,
              movements: movements.rows,
            }
          },
        )
        expect(leavePersisted.request).toEqual({ state: 'approved', version: 2 })
        expect(leavePersisted.movements).toEqual([
          { kind: 'debit', delta_days: -1, calendar_year: Number(leaveDay.slice(0, 4)) },
        ])

        const pastOvertimeDay = kuwaitMonthAnchor(dates.todayKuwait, 2)
        const overtimeDefinitionId = randomUUID()
        const overtimeOccurrenceId = randomUUID()
        const overtimeAttendanceId = randomUUID()
        await withTenantClient(poolHandle.pool, tenantId, async (client) => {
          await client.query(
            `INSERT INTO public.attendance_shift_definitions (
               id, tenant_id, branch_id, name, start_time, end_time, retired, version, updated_by
             ) VALUES ($1, $2, $3, 'T108 Overtime Shift', '09:00', '17:00', false, 1, $4)`,
            [overtimeDefinitionId, tenantId, eastId, owner.id],
          )
          await client.query(
            `INSERT INTO public.attendance_occurrences (
               id, tenant_id, definition_id, definition_version, branch_id, user_id, name,
               working_date, end_date, time_zone, start_time, end_time,
               start_offset_minutes, end_offset_minutes, starts_at, ends_at,
               grace_minutes, policy_version, published_by, published_at
             ) VALUES (
               $1, $2, $3, 1, $4, $5, $6,
               $7::date, $7::date, $8, '09:00', '17:00',
               $9, $9, $10::timestamptz, $11::timestamptz,
               0, 1, $12, clock_timestamp()
             )`,
            [
              overtimeOccurrenceId,
              tenantId,
              overtimeDefinitionId,
              eastId,
              self.id,
              'T108 Overtime Shift',
              pastOvertimeDay,
              TIMEZONE_KUWAIT,
              KUWAIT_OFFSET_MINUTES,
              kuwaitInstantIso(pastOvertimeDay, '09:00'),
              kuwaitInstantIso(pastOvertimeDay, '17:00'),
              owner.id,
            ],
          )
          const clockInAt = kuwaitInstantIso(pastOvertimeDay, '09:00')
          const clockOutAt = kuwaitInstantIso(pastOvertimeDay, '17:20')
          await client.query(
            `INSERT INTO public.attendance_records (
               id, tenant_id, user_id, branch_id,
               clock_in_at, clock_in_timezone, clock_in_local_date, clock_in_local_time, clock_in_offset_minutes,
               clock_out_at, clock_out_timezone, clock_out_local_date, clock_out_local_time, clock_out_offset_minutes
             ) VALUES (
               $1, $2, $3, $4,
               $5::timestamptz, 'Asia/Kuwait', $6::date, '09:00', 180,
               $7::timestamptz, 'Asia/Kuwait', $6::date, '17:20', 180
             )`,
            [overtimeAttendanceId, tenantId, self.id, eastId, clockInAt, pastOvertimeDay, clockOutAt],
          )
          for (const [action, occurredAt] of [
            ['clock_in', clockInAt],
            ['clock_out', clockOutAt],
          ] as const) {
            const atMs = Date.parse(occurredAt)
            await client.query(
              `INSERT INTO public.attendance_window_consumptions (
                 id, tenant_id, user_id, branch_id, attendance_id, action,
                 occurred_at, recorded_at, source, recorded_by, reason,
                 window_start, window_end, window_seconds, signing_key_id, token_version, area_version
               ) VALUES (
                 $1, $2, $3, $4, $5, $6,
                 $7::timestamptz, $8::timestamptz, 'manual', $9, 'T108 overtime seed',
                 $7::timestamptz, $10::timestamptz, 30, NULL, NULL, NULL
               )`,
              [
                randomUUID(),
                tenantId,
                self.id,
                eastId,
                overtimeAttendanceId,
                action,
                occurredAt,
                new Date(atMs + 1000).toISOString(),
                owner.id,
                new Date(atMs + 30_000).toISOString(),
              ],
            )
          }
        })
        const overtimeQueue = await apiJson(
          ownerPage,
          'GET',
          `${baseURL}/api/leave/overtime?from=${pastOvertimeDay}&to=${pastOvertimeDay}&userId=${self.id}`,
          allowedOrigins,
          egressAudit,
        )
        expect(overtimeQueue.status, JSON.stringify(overtimeQueue.json)).toBe(200)
        const overtimeRows = asArray(
          asRecord(overtimeQueue.json, 'overtime.queue').rows,
          'overtime.queue.rows',
        ).map((entry) => asRecord(entry, 'overtime.queue.row'))
        const overtimeRow = overtimeRows.find(
          (row) => asString(row.occurrenceId, 'overtime.queue.occurrenceId') === overtimeOccurrenceId,
        )
        if (!overtimeRow) {
          throw new Error('Worked overtime occurrence was not present in the overtime queue.')
        }
        expect(overtimeRow).toMatchObject({
          workingDate: pastOvertimeDay,
          state: 'pending',
          proposedMinutes: 20,
          canDecide: true,
        })
        const overtimeSourceRevision = asString(overtimeRow.sourceRevision, 'overtime.sourceRevision')
        expect(overtimeSourceRevision).toMatch(/^ot:v1:[0-9a-f]{64}$/)
        const overtimeDecision = await apiJson(
          ownerPage,
          'POST',
          `${baseURL}/api/leave/overtime/${overtimeOccurrenceId}/decision`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: { action: 'approve', sourceRevision: overtimeSourceRevision },
          },
        )
        expect(overtimeDecision.status, JSON.stringify(overtimeDecision.json)).toBe(200)
        expect(asRecord(overtimeDecision.json, 'overtime.decision')).toMatchObject({
          state: 'approved',
          proposedMinutes: 20,
          approvedMinutes: 20,
          sourceRevision: overtimeSourceRevision,
        })
        const overtimeDecisionRows = await withTenantClient(
          poolHandle.pool,
          tenantId,
          async (client) => {
            const res = await client.query<{ count: number }>(
              `SELECT count(*)::int AS count
                 FROM public.overtime_decisions
                WHERE tenant_id = $1 AND occurrence_id = $2
                  AND decision = 'approved' AND approved_minutes = 20
                  AND decided_by = $3 AND source_revision = $4`,
              [tenantId, overtimeOccurrenceId, owner.id, overtimeSourceRevision],
            )
            return res.rows[0]?.count ?? 0
          },
        )
        expect(overtimeDecisionRows).toBe(1)

        // ------------------------------------------------------------------
        // 4.11: Dedicated East shift, waitlist promote, deposit checkout,
        // partial linked return, separate no-show disposition and closure audits.
        // ------------------------------------------------------------------
        let shift = await openDedicatedShiftViaApi(managerPage, baseURL, allowedOrigins, egressAudit, {
          profileId: company.pos.eastProfileId,
          branchId: eastId,
          userId: manager.id,
          openingCash: '20.000',
          label: 'T108',
        })
        activeShift = shift
        expect(fromMinorKwd(await computeDrawerCashMinor(poolHandle.pool, tenantId, shift.openingId))).toBe(
          '20.000',
        )

        const waitlistJoin = await apiJson(
          managerPage,
          'POST',
          `${baseURL}/api/service-appointments/waitlist`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: {
              branchId: eastId,
              preferredDate: dates.futureDay,
              itemId: seeded.service8Id,
              customerId: seeded.customerIds.waitlist,
            },
          },
        )
        expect(waitlistJoin.status).toBe(201)
        const waitlistBody = asRecord(waitlistJoin.json, 'waitlist.join')
        const waitlistId = asString(waitlistBody.id, 'waitlist.id')
        const waitlistVersion = asNumber(waitlistBody.version, 'waitlist.version')

        const blockingBooking = await previewAndCreateBooking(
          managerPage,
          baseURL,
          allowedOrigins,
          egressAudit,
          {
            branchId: eastId,
            staffUserId: self.id,
            customerId: seeded.customerIds.booking,
            serviceItemIds: [seeded.service8Id],
            scheduledDate: dates.futureDay,
            scheduledTime: '11:00',
          },
        )
        expect(blockingBooking.status).toBe(201)
        const blockingBody = asRecord(blockingBooking.json, 'waitlist.blocker.booking')
        const blockingId = asString(blockingBody.id, 'waitlist.blocker.id')
        const blockingVersion = asNumber(blockingBody.version, 'waitlist.blocker.version')

        const blockedMatches = await apiJson(
          managerPage,
          'GET',
          `${baseURL}/api/service-appointments/waitlist/matches?branchId=${eastId}&preferredDate=${dates.futureDay}&staffUserId=${self.id}&scheduledDate=${dates.futureDay}&scheduledTime=11:00&availableMinutes=40`,
          allowedOrigins,
          egressAudit,
        )
        expect(blockedMatches.status).toBe(200)
        const blockedMatchRows = asArray(
          asRecord(blockedMatches.json, 'waitlist.blockedMatches').rows,
          'waitlist.blockedMatches.rows',
        ).map((entry) => asRecord(entry, 'waitlist.blockedMatch'))
        expect(blockedMatchRows.some((entry) => entry.id === waitlistId)).toBe(false)

        const cancelBlocker = await apiJson(
          managerPage,
          'POST',
          `${baseURL}/api/service-appointments/${blockingId}/status`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: {
              action: 'cancel',
              expectedVersion: blockingVersion,
              reason: 'T108 free waitlist slot',
            },
          },
        )
        expect(cancelBlocker.status, JSON.stringify(cancelBlocker.json)).toBe(200)
        const cancelledBlocker = asRecord(cancelBlocker.json, 'waitlist.blocker.cancel')
        expect(cancelledBlocker.status).toBe('cancelled')
        expect(asNumber(cancelledBlocker.version, 'waitlist.blocker.cancel.version')).toBe(
          blockingVersion + 1,
        )

        const waitlistMatches = await apiJson(
          managerPage,
          'GET',
          `${baseURL}/api/service-appointments/waitlist/matches?branchId=${eastId}&preferredDate=${dates.futureDay}&staffUserId=${self.id}&scheduledDate=${dates.futureDay}&scheduledTime=11:00&availableMinutes=40`,
          allowedOrigins,
          egressAudit,
        )
        expect(waitlistMatches.status).toBe(200)
        const matchRows = asArray(
          asRecord(waitlistMatches.json, 'waitlist.matches').rows,
          'waitlist.matches.rows',
        ).map((entry) => asRecord(entry, 'waitlist.match'))
        const waitlistMatch = matchRows.find(
          (entry) => asString(entry.id, 'waitlist.match.id') === waitlistId,
        )
        if (!waitlistMatch) throw new Error('Waitlist entry was not matched to the freed suggested slot.')
        const promote = await apiJson(
          managerPage,
          'POST',
          `${baseURL}/api/service-appointments/waitlist/${waitlistId}/promote`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: {
              version: waitlistVersion,
              confirmed: true,
              booking: asRecord(waitlistMatch.booking, 'waitlist.match.booking'),
            },
          },
        )
        expect(promote.status).toBe(201)
        expect(asRecord(promote.json, 'waitlist.promote').state).toBe('booked')

        const booking = await previewAndCreateBooking(
          managerPage,
          baseURL,
          allowedOrigins,
          egressAudit,
          {
            branchId: eastId,
            staffUserId: self.id,
            customerId: posCustomerId,
            serviceItemIds: [seeded.service8Id],
            scheduledDate: dates.futureDay,
            scheduledTime: '10:00',
            depositAmount: '2.000',
          },
        )
        expect(booking.status).toBe(201)
        const bookingBody = asRecord(booking.json, 'booking.created')
        const appointmentId = asString(bookingBody.id, 'booking.id')
        const appointmentVersion = asNumber(bookingBody.version, 'booking.version')

        const depositRead = await apiJson(
          managerPage,
          'GET',
          `${baseURL}/api/service-appointments/${appointmentId}/deposit`,
          allowedOrigins,
          egressAudit,
        )
        expect(depositRead.status).toBe(200)
        const depositEnvelope = asRecord(depositRead.json, 'deposit.read')
        expect(depositEnvelope.quotedTotal).toBe('8.000')
        const depositRecord = readDepositRecord(depositRead.json)
        expect(depositRecord.quotedTotal).toBe('8.000')
        expect(depositRecord.agreedAmount).toBe('2.000')
        const depositVersion = asNumber(depositRecord.version, 'deposit.version')

        const collect = await apiJson(
          managerPage,
          'POST',
          `${baseURL}/api/service-appointments/${appointmentId}/deposit/collect`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: {
              method: 'cash',
              amount: '2.000',
              branchId: eastId,
              openingId: shift.openingId,
              profileId: shift.profileId,
              expectedAppointmentVersion: appointmentVersion,
              expectedDepositVersion: depositVersion,
            },
          },
        )
        expect(collect.status).toBe(200)
        const collectBody = asRecord(collect.json, 'deposit.collect')
        const depositId = asString(collectBody.id, 'deposit.collect.id')
        expect(asString(collectBody.eventId, 'deposit.collect.eventId')).toMatch(UUID_PATTERN)
        const heldDepositVersion = asNumber(collectBody.version, 'deposit.collect.version')
        expect(
          fromMinorKwd(await computeDrawerCashMinor(poolHandle.pool, tenantId, shift.openingId)),
        ).toBe('22.000')

        const confirm = await apiJson(
          managerPage,
          'POST',
          `${baseURL}/api/service-appointments/${appointmentId}/status`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: { action: 'confirm', expectedVersion: appointmentVersion },
          },
        )
        expect(confirm.status).toBe(200)
        const confirmedBody = asRecord(confirm.json, 'booking.confirm')
        expect(confirmedBody.status).toBe('confirmed')
        const confirmedVersion = asNumber(confirmedBody.version, 'booking.confirm.version')

        const arrive = await apiJson(
          managerPage,
          'POST',
          `${baseURL}/api/service-appointments/${appointmentId}/status`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: { action: 'arrive', expectedVersion: confirmedVersion },
          },
        )
        expect(arrive.status).toBe(200)
        const arrivedBody = asRecord(arrive.json, 'booking.arrive')
        expect(arrivedBody.status).toBe('arrived')
        const arrivedVersion = asNumber(arrivedBody.version, 'booking.arrive.version')

        const checkoutKey = randomUUID()
        const checkoutPayload = {
          appointment: {
            id: appointmentId,
            version: arrivedVersion,
            depositVersion: heldDepositVersion,
          },
          customerId: posCustomerId,
          warehouseId: eastWarehouseId,
          posOpeningEntryId: shift.openingId,
          cartItems: [
            {
              itemId: seeded.service8Id,
              name: 'SVC-8',
              quantity: 1,
              unitPrice: 8,
              total: 8,
              performers: [{ userId: self.id, shareBps: 10000 }],
            },
          ],
          payments: [{ method: 'cash', amount: '6.000' }],
          subtotal: 8,
          tax: 0,
          total: 8,
        }
        const checkout = await apiJson(
          managerPage,
          'POST',
          `${baseURL}/api/sales`,
          allowedOrigins,
          egressAudit,
          { idempotencyKey: checkoutKey, data: checkoutPayload },
        )
        expect(checkout.status).toBe(200)
        const checkoutBody = asRecord(checkout.json, 'checkout.sale')
        const checkoutSaleId = asString(checkoutBody.id, 'checkout.sale.id')
        expect(checkoutBody.appointmentAdvance).toBe('2.000')
        expect(
          fromMinorKwd(await computeDrawerCashMinor(poolHandle.pool, tenantId, shift.openingId)),
        ).toBe('28.000')

        const checkoutEarn = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
          const res = await client.query<{
            id: string
            base_delta: string
            commission_amount: string
          }>(
            `SELECT id, base_delta::text AS base_delta, commission_amount::text AS commission_amount
               FROM public.salon_commission_entries
              WHERE tenant_id = $1 AND event_sale_id = $2 AND user_id = $3 AND kind = 'earn'`,
            [tenantId, checkoutSaleId, self.id],
          )
          return res.rows
        })
        expect(checkoutEarn).toHaveLength(1)
        expect(checkoutEarn[0]).toMatchObject({
          base_delta: '8.000',
          commission_amount: '0.800',
        })
        const checkoutEarnId = asString(checkoutEarn[0]?.id, 'checkout.earn.id')

        const checkoutReplay = await apiJson(
          managerPage,
          'POST',
          `${baseURL}/api/sales`,
          allowedOrigins,
          egressAudit,
          { idempotencyKey: checkoutKey, data: checkoutPayload },
        )
        expect(checkoutReplay.status).toBe(200)
        expect(checkoutReplay.headers['idempotent-replay']).toBe('true')
        expect(asRecord(checkoutReplay.json, 'checkout.replay').id).toBe(checkoutSaleId)

        const checkoutReturn = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
          const lineRes = await client.query<{ id: string }>(
            `SELECT id FROM public.sale_items WHERE tenant_id = $1 AND sale_id = $2 LIMIT 1`,
            [tenantId, checkoutSaleId],
          )
          return lineRes.rows[0]?.id ?? ''
        })
        expect(checkoutReturn).toMatch(UUID_PATTERN)

        const partialReturn = await apiJson(
          managerPage,
          'POST',
          `${baseURL}/api/sales`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: {
              isReturn: true,
              returnAgainst: checkoutSaleId,
              customerId: posCustomerId,
              warehouseId: eastWarehouseId,
              posOpeningEntryId: shift.openingId,
              refundMethod: 'cash',
              refundAmount: 3,
              subtotal: -4,
              tax: 0,
              total: -4,
              cartItems: [
                {
                  itemId: seeded.service8Id,
                  name: 'SVC-8',
                  quantity: -0.5,
                  unitPrice: 8,
                  total: -4,
                  originalSaleItemId: checkoutReturn,
                },
              ],
            },
          },
        )
        expect(partialReturn.status).toBe(200)
        const returnBody = asRecord(partialReturn.json, 'checkout.return')
        expect(returnBody.depositReturned).toBe(1)
        expect(returnBody.refundAmount).toBe(3)
        expect(
          fromMinorKwd(await computeDrawerCashMinor(poolHandle.pool, tenantId, shift.openingId)),
        ).toBe('25.000')

        const bookingLedger = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
          const entries = await client.query<{
            kind: string
            parent_id: string | null
            commission_amount: string
          }>(
            `SELECT kind::text AS kind, parent_id, commission_amount::text AS commission_amount
               FROM public.salon_commission_entries
              WHERE tenant_id = $1 AND user_id = $2 AND source_sale_id = $3
              ORDER BY seq`,
            [tenantId, self.id, checkoutSaleId],
          )
          const depositRes = await client.query<{
            state: string
            collected: string
            refunded: string
            due_refunds: number
          }>(
            `SELECT d.state::text AS state, d.collected::text AS collected, d.refunded::text AS refunded,
                    (SELECT count(*)::int FROM public.service_deposit_refunds r
                      WHERE r.tenant_id = $1 AND r.deposit_id = d.id
                        AND r.purpose = 'return' AND r.state = 'due' AND r.amount = '1.000') AS due_refunds
               FROM public.service_deposits d
              WHERE d.tenant_id = $1 AND d.id = $2`,
            [tenantId, depositId],
          )
          return { entries: entries.rows, deposit: depositRes.rows[0] ?? null }
        })
        const checkoutReturnEntry = bookingLedger.entries.find((entry) => entry.kind === 'return')
        expect(checkoutReturnEntry).toMatchObject({
          kind: 'return',
          parent_id: checkoutEarnId,
          commission_amount: '-0.400',
        })
        expect(bookingLedger.entries.find((entry) => entry.kind === 'earn')).toMatchObject({
          kind: 'earn',
          parent_id: null,
          commission_amount: '0.800',
        })
        expect(bookingLedger.deposit).toMatchObject({
          state: 'refund_due',
          collected: '2.000',
          refunded: '0.000',
          due_refunds: 1,
        })

        const noShowBooking = await previewAndCreateBooking(
          managerPage,
          baseURL,
          allowedOrigins,
          egressAudit,
          {
            branchId: eastId,
            staffUserId: self.id,
            customerId: seeded.customerIds.noShow,
            serviceItemIds: [seeded.service8Id],
            scheduledDate: dates.futureDay,
            scheduledTime: '13:00',
            depositAmount: '2.000',
          },
        )
        expect(noShowBooking.status).toBe(201)
        const noShowBookingBody = asRecord(noShowBooking.json, 'noshow.booking')
        const noShowAppointmentId = asString(noShowBookingBody.id, 'noshow.appointmentId')
        const noShowVersion = asNumber(noShowBookingBody.version, 'noshow.version')
        const noShowDepositRead = await apiJson(
          managerPage,
          'GET',
          `${baseURL}/api/service-appointments/${noShowAppointmentId}/deposit`,
          allowedOrigins,
          egressAudit,
        )
        const noShowDepositRecord = readDepositRecord(noShowDepositRead.json)
        const noShowCollect = await apiJson(
          managerPage,
          'POST',
          `${baseURL}/api/service-appointments/${noShowAppointmentId}/deposit/collect`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: {
              method: 'cash',
              amount: '2.000',
              branchId: eastId,
              openingId: shift.openingId,
              profileId: shift.profileId,
              expectedAppointmentVersion: noShowVersion,
              expectedDepositVersion: asNumber(noShowDepositRecord.version, 'noshow.depVersion'),
            },
          },
        )
        expect(noShowCollect.status).toBe(200)
        expect(
          fromMinorKwd(await computeDrawerCashMinor(poolHandle.pool, tenantId, shift.openingId)),
        ).toBe('27.000')

        await shiftAppointmentPastStartForTesting(
          poolHandle.pool,
          tenantId,
          noShowAppointmentId,
          -2,
        )
        const markNoShow = await apiJson(
          managerPage,
          'POST',
          `${baseURL}/api/service-appointments/${noShowAppointmentId}/status`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: { action: 'no_show', expectedVersion: noShowVersion },
          },
        )
        expect(markNoShow.status).toBe(200)
        expect(asRecord(markNoShow.json, 'noshow.marked').status).toBe('no_show')

        const dueDepositRead = await apiJson(
          managerPage,
          'GET',
          `${baseURL}/api/service-appointments/${noShowAppointmentId}/deposit`,
          allowedOrigins,
          egressAudit,
        )
        const dueDepositEnvelope = asRecord(dueDepositRead.json, 'noshow.due')
        const dueDeposit = readDepositRecord(dueDepositRead.json)
        expect(dueDeposit.state).toBe('decision_due')
        expect(dueDeposit.refunded).toBe('0.000')
        expect(dueDeposit.credited).toBe('0.000')
        const disposition = await apiJson(
          managerPage,
          'POST',
          `${baseURL}/api/service-appointments/${noShowAppointmentId}/deposit/disposition`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: {
              method: 'credit',
              amount: '2.000',
              expectedAppointmentVersion: asNumber(
                dueDepositEnvelope.appointmentVersion,
                'noshow.appointmentVersion',
              ),
              expectedDepositVersion: asNumber(dueDeposit.version, 'noshow.dueVersion'),
            },
          },
        )
        expect(disposition.status).toBe(200)
        expect(asRecord(disposition.json, 'noshow.disposition').state).toBe('settled')
        expect(
          fromMinorKwd(await computeDrawerCashMinor(poolHandle.pool, tenantId, shift.openingId)),
        ).toBe('27.000')
        const noShowCredited = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
          const res = await client.query<{ balance: string }>(
            `SELECT balance::text AS balance FROM public.customers
              WHERE tenant_id = $1 AND id = $2`,
            [tenantId, seeded.customerIds.noShow],
          )
          return res.rows[0]?.balance ?? ''
        })
        expect(noShowCredited).toBe('2.000')

        const firstShiftActualCash = fromMinorKwd(
          await computeDrawerCashMinor(poolHandle.pool, tenantId, shift.openingId),
        )
        await closeDedicatedShiftViaApi(
          managerPage,
          baseURL,
          allowedOrigins,
          egressAudit,
          poolHandle.pool,
          tenantId,
          seeded.cashOverShortAccountId,
          shift.openingId,
          firstShiftActualCash,
        )
        activeShift = null

        const auditDraftBooking = await previewAndCreateBooking(
          managerPage,
          baseURL,
          allowedOrigins,
          egressAudit,
          {
            branchId: eastId,
            staffUserId: self.id,
            customerId: seeded.customerIds.booking,
            serviceItemIds: [seeded.service8Id],
            scheduledDate: dates.futureDay,
            scheduledTime: '14:00',
          },
        )
        expect(auditDraftBooking.status).toBe(201)
        const auditDraftBody = asRecord(auditDraftBooking.json, 'auditDraft.booking')
        const auditDraftId = asString(auditDraftBody.id, 'auditDraft.id')

        await managerPage.setViewportSize({ width: layout.width, height: layout.height })
        await managerPage.goto(
          `${baseURL}/c/${slug}/service-appointments?appointment=${auditDraftId}`,
          { waitUntil: 'domcontentloaded' },
        )
        const apptRoot = managerPage.locator('div.p-5 > main')
        await expect(apptRoot).toHaveCount(1)
        await managerPage
          .getByRole('heading', { level: 1, name: labels.pageTitle })
          .waitFor({ state: 'visible', timeout: 15_000 })
        await managerPage
          .getByRole('heading', { level: 2, name: labels.detailsHeading })
          .waitFor({ state: 'visible', timeout: 15_000 })
        await managerPage
          .getByRole('heading', { level: 2, name: labels.waitlistHeading })
          .waitFor({ state: 'visible', timeout: 15_000 })
        const depositSection = apptRoot.locator(`section[aria-label="${labels.depositTitle}"]`)
        await depositSection.waitFor({ state: 'visible', timeout: 15_000 })
        await waitForSectionParagraphExact(
          depositSection,
          labels.depositQuote8,
          'ITEM22_DEPOSIT_QUOTE8_NOT_VISIBLE',
        )
        await auditViewport(
          managerPage,
          {
            station: 'salon-4.11',
            screen: 'service-appointments',
            role: 'manager',
            layout,
            touchPolicy: SALON_411_TOUCH_POLICY,
            currency: 'KWD',
            rootSelector: 'div.p-5 > main',
            noMonetaryValuesOnScreen: true,
            noDatesOnScreen: true,
            minExpectedCurrencyMatches: 1,
            minExpectedControls: 1,
            keyboard: { maxTabs: 10, minExpectedTabStops: 2 },
            screenshotPath: testInfo.outputPath(
              `salon-item22-${layout.key}-service-appointments.png`,
            ),
            redactSelectors: [],
            noExtraScreenPii: true,
            timeZone: TIMEZONE_KUWAIT,
          },
          measured,
          layoutMeasurements,
        )

        const depositMovement = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
          const res = await client.query<{ id: string; day: string }>(
            `SELECT id, to_char(occurred_at AT TIME ZONE 'Asia/Kuwait', 'YYYY-MM-DD') AS day
               FROM public.service_deposit_events
              WHERE tenant_id = $1 AND deposit_id = $2
                AND kind IN ('collect', 'adjust_in', 'apply', 'unapply', 'refund', 'credit')
              ORDER BY occurred_at DESC, id DESC
              LIMIT 1`,
            [tenantId, depositId],
          )
          return res.rows[0] ?? null
        })
        expect(depositMovement).not.toBeNull()
        const depositMovementId = depositMovement?.id ?? ''
        const depositMovementDay = depositMovement?.day ?? ''
        expect(depositMovementId).toMatch(UUID_PATTERN)
        expect(depositMovementDay).toMatch(/^\d{4}-\d{2}-\d{2}$/)

        await managerPage.goto(`${baseURL}/c/${slug}/pos/daily-summary`, {
          waitUntil: 'domcontentloaded',
        })
        const summaryRoot = managerPage.locator('div.flex-1 > main')
        await expect(summaryRoot).toHaveCount(1)
        const dateInput = managerPage.locator('#daily-summary-date')
        await dateInput.waitFor({ state: 'visible', timeout: 30_000 })
        await managerPage
          .getByRole('heading', { level: 1, name: labels.dailyTitle })
          .waitFor({ state: 'visible', timeout: 15_000 })
        if ((await dateInput.inputValue()) !== depositMovementDay) {
          const summaryResponsePromise = managerPage.waitForResponse(
            (response) =>
              response.request().method() === 'GET' &&
              response.url().includes('/api/pos-daily-summary?') &&
              response.url().includes(`date=${depositMovementDay}`),
            { timeout: 30_000 },
          )
          await dateInput.fill(depositMovementDay)
          const summaryResponse = await summaryResponsePromise
          expect(summaryResponse.status()).toBe(200)
        }
        expect(await dateInput.inputValue()).toBe(depositMovementDay)
        const summaryDayCheck = await apiJson(
          managerPage,
          'GET',
          `${baseURL}/api/pos-daily-summary?date=${depositMovementDay}&branchId=${eastId}`,
          allowedOrigins,
          egressAudit,
        )
        expect(summaryDayCheck.status).toBe(200)
        const summaryDayMovements = asArray(
          asRecord(summaryDayCheck.json, 'dailySummary.dayCheck').depositMovements,
          'dailySummary.depositMovements',
        ).map((entry) => asRecord(entry, 'dailySummary.depositMovement'))
        expect(
          summaryDayMovements.some(
            (entry) => asString(entry.id, 'dailySummary.depositMovement.id') === depositMovementId,
          ),
        ).toBe(true)
        await managerPage
          .getByRole('heading', { level: 2, name: labels.movementsHeading })
          .waitFor({ state: 'visible', timeout: 15_000 })
        const depositMovementsSection = summaryRoot.locator('section', {
          has: managerPage.getByRole('heading', { level: 2, name: labels.movementsHeading }),
        })
        await expect(depositMovementsSection).toHaveCount(1)
        const movementTimes = depositMovementsSection.locator('time[datetime]')
        const movementTimeCount = await movementTimes.count()
        expect(movementTimeCount).toBeGreaterThanOrEqual(1)
        const kuwaitDateFormatter = new Intl.DateTimeFormat('en-CA', {
          timeZone: TIMEZONE_KUWAIT,
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        })
        for (let index = 0; index < movementTimeCount; index += 1) {
          const timeNode = movementTimes.nth(index)
          const dateTimeAttr = (await timeNode.getAttribute('datetime')) ?? ''
          expect(dateTimeAttr.trim().length).toBeGreaterThan(0)
          const parsed = new Date(dateTimeAttr)
          expect(Number.isNaN(parsed.getTime())).toBe(false)
          expect(kuwaitDateFormatter.format(parsed)).toBe(depositMovementDay)
          const renderedText = (await timeNode.innerText()).trim()
          expect(renderedText.length).toBeGreaterThan(0)
          expect(/\d/.test(renderedText)).toBe(true)
          expect(/[\u0660-\u0669\u06F0-\u06F9]/.test(renderedText)).toBe(false)
        }
        await auditViewport(
          managerPage,
          {
            station: 'salon-4.11',
            screen: 'pos-daily-summary',
            role: 'manager',
            layout,
            touchPolicy: DAILY_SUMMARY_TOUCH_POLICY,
            currency: 'KWD',
            rootSelector: 'div.flex-1 > main',
            amountSelectors: ['div.flex-1 > main section div:has(> time) > span:nth-of-type(2)'],
            noDatesOnScreen: true,
            minExpectedCurrencyMatches: 1,
            minExpectedControls: 1,
            keyboard: { maxTabs: 10, minExpectedTabStops: 2 },
            screenshotPath: testInfo.outputPath(
              `salon-item22-${layout.key}-pos-daily-summary.png`,
            ),
            redactSelectors: [],
            noExtraScreenPii: true,
            timeZone: TIMEZONE_KUWAIT,
          },
          measured,
          layoutMeasurements,
        )

        // ------------------------------------------------------------------
        // 4.5-4.6: Live performer commission and void, statements and bank
        // settlement refusal then configured settlement, payable supplement.
        // ------------------------------------------------------------------
        shift = await openDedicatedShiftViaApi(managerPage, baseURL, allowedOrigins, egressAudit, {
          profileId: company.pos.eastProfileId,
          branchId: eastId,
          userId: manager.id,
          openingCash: '20.000',
          label: 'T108SALES',
        })
        activeShift = shift
        const sale45 = await apiJson(
          managerPage,
          'POST',
          `${baseURL}/api/sales`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: {
              customerId: posCustomerId,
              warehouseId: eastWarehouseId,
              posOpeningEntryId: shift.openingId,
              cartItems: [
                {
                  itemId: seeded.service10Id,
                  name: 'SVC-10',
                  quantity: 1,
                  unitPrice: 10,
                  total: 10,
                  performers: [{ userId: self.id, shareBps: 10000 }],
                },
              ],
              paymentMethod: 'cash',
              amountPaid: 10,
              creditAmount: 0,
              subtotal: 10,
              tax: 0,
              total: 10,
            },
          },
        )
        expect(sale45.status).toBe(200)
        const sale45Body = asRecord(sale45.json, 'sale45')
        const sale45Id = asString(sale45Body.id, 'sale45.id')
        const earn45 = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
          const res = await client.query<{
            id: string
            base_delta: string
            commission_amount: string
          }>(
            `SELECT id, base_delta::text AS base_delta, commission_amount::text AS commission_amount
               FROM public.salon_commission_entries
              WHERE tenant_id = $1 AND event_sale_id = $2 AND user_id = $3 AND kind = 'earn'`,
            [tenantId, sale45Id, self.id],
          )
          return res.rows
        })
        expect(earn45).toHaveLength(1)
        expect(earn45[0]).toMatchObject({ base_delta: '10.000', commission_amount: '1.000' })
        const earn45Id = asString(earn45[0]?.id, 'sale45.earnId')

        const voidRes = await apiJson(
          managerPage,
          'PUT',
          `${baseURL}/api/sales/${sale45Id}`,
          allowedOrigins,
          egressAudit,
          { data: { voidReason: 'T108 void check' } },
        )
        expect(voidRes.status).toBe(200)
        const voidState = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
          const saleRes = await client.query<{ status: string }>(
            `SELECT status::text AS status FROM public.sales WHERE tenant_id = $1 AND id = $2`,
            [tenantId, sale45Id],
          )
          const commRes = await client.query<{
            net_commission: string
            void_rows: number
          }>(
            `SELECT COALESCE(SUM(commission_amount), 0)::text AS net_commission,
                    (SELECT count(*)::int FROM public.salon_commission_entries v
                      WHERE v.tenant_id = $1 AND v.source_sale_id = $2
                        AND v.user_id = $3 AND v.kind = 'void' AND v.parent_id = $4) AS void_rows
               FROM public.salon_commission_entries e
              WHERE e.tenant_id = $1 AND e.source_sale_id = $2 AND e.user_id = $3`,
            [tenantId, sale45Id, self.id, earn45Id],
          )
          return {
            saleStatus: saleRes.rows[0]?.status ?? '',
            netCommission: commRes.rows[0]?.net_commission ?? '',
            voidRows: commRes.rows[0]?.void_rows ?? 0,
          }
        })
        expect(voidState.saleStatus).toBe('void')
        expect(voidState.netCommission).toBe('0.000')
        expect(voidState.voidRows).toBe(1)

        const stmt1Prepare = await apiJson(
          ownerPage,
          'POST',
          `${baseURL}/api/salon-statements`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: { userId: self.id, month: dates.prevMonthStr, currency: 'KWD' },
          },
        )
        expect([200, 201]).toContain(stmt1Prepare.status)
        const stmt1Body = asRecord(stmt1Prepare.json, 'stmt1.prepare')
        const stmt1Id = asString(stmt1Body.id, 'stmt1.id')
        expect(stmt1Body.status).toBe('DRAFT')
        expect(stmt1Body.edition).toBe(1)
        expect(stmt1Body.eventCount).toBe(1)
        expect(stmt1Body.gross).toBe('5.000')
        expect(stmt1Body.due).toBe('5.000')
        const stmt1Digest = asString(stmt1Body.reviewDigest, 'stmt1.reviewDigest')
        expect(stmt1Digest).toMatch(SHA256_HEX_PATTERN)

        const stmt1Approve = await apiJson(
          ownerPage,
          'POST',
          `${baseURL}/api/salon-statements/${stmt1Id}/approve`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: { reviewDigest: stmt1Digest },
          },
        )
        expect(stmt1Approve.status).toBe(200)
        const stmt1Approved = asRecord(stmt1Approve.json, 'stmt1.approve')
        expect(stmt1Approved.status).toBe('APPROVED')
        expect(stmt1Approved.disposition).toBe('payable')
        expect(stmt1Approved.due).toBe('5.000')

        const stmt1PayRefused = await apiJson(
          ownerPage,
          'POST',
          `${baseURL}/api/salon-statements/${stmt1Id}/pay`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: { paymentMethod: 'bank_transfer', paymentReference: 'T108-REFUSED-1' },
          },
        )
        expect(stmt1PayRefused.status).toBe(409)
        expect(asRecord(stmt1PayRefused.json, 'stmt1.payRefused').code).toBe(
          'ACCOUNTING_CONFIGURATION_REQUIRED',
        )
        const stmt1AfterRefusal = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
          const header = await client.query<{ status: string; disposition: string | null }>(
            `SELECT status::text AS status, disposition::text AS disposition
               FROM public.commission_payouts
              WHERE tenant_id = $1 AND id = $2`,
            [tenantId, stmt1Id],
          )
          const glRows = await client.query<{ count: number }>(
            `SELECT count(*)::int AS count
               FROM public.gl_entries
              WHERE tenant_id = $1 AND voucher_type = 'commission_payout' AND voucher_id = $2`,
            [tenantId, stmt1Id],
          )
          return {
            status: header.rows[0]?.status ?? '',
            disposition: header.rows[0]?.disposition ?? '',
            glRows: glRows.rows[0]?.count ?? 0,
          }
        })
        expect(stmt1AfterRefusal).toEqual({ status: 'approved', disposition: 'payable', glRows: 0 })

        await withTenantClient(poolHandle.pool, tenantId, async (client) => {
          const updated = await client.query(
            `UPDATE public.accounting_settings
                SET default_cogs_account_id = $2
              WHERE tenant_id = $1`,
            [tenantId, seeded.cogsAccountId],
          )
          expect(updated.rowCount).toBe(1)
        })

        const stmt1Pay = await apiJson(
          ownerPage,
          'POST',
          `${baseURL}/api/salon-statements/${stmt1Id}/pay`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: { paymentMethod: 'bank_transfer', paymentReference: 'T108-BANK-REF-1' },
          },
        )
        expect(stmt1Pay.status).toBe(200)
        const stmt1Paid = asRecord(stmt1Pay.json, 'stmt1.pay')
        expect(stmt1Paid.status).toBe('PAID')
        expect(stmt1Paid.autoPosted).toBe(true)
        expect(stmt1Paid.due).toBe('5.000')
        expect(stmt1Paid.settled).toBe('5.000')

        const stmt1Gl = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
          const rows = await client.query<GlRow>(
            `SELECT account_id, debit::text AS debit, credit::text AS credit
               FROM public.gl_entries
              WHERE tenant_id = $1 AND voucher_type = 'commission_payout' AND voucher_id = $2`,
            [tenantId, stmt1Id],
          )
          return rows.rows
        })
        expect(stmt1Gl).toHaveLength(2)
        const stmt1GlByAccount = new Map(stmt1Gl.map((row) => [row.account_id, row]))
        expect(stmt1GlByAccount.get(seeded.cogsAccountId)).toEqual({
          account_id: seeded.cogsAccountId,
          debit: '5.000',
          credit: '0.000',
        })
        expect(stmt1GlByAccount.get(company.accounts.bankId)).toEqual({
          account_id: company.accounts.bankId,
          debit: '0.000',
          credit: '5.000',
        })
        expect(glSumSide(stmt1Gl, 'debit')).toBe(glSumSide(stmt1Gl, 'credit'))

        const supplementSaleId = randomUUID()
        const supplementLineId = randomUUID()
        await withTenantClient(poolHandle.pool, tenantId, async (client) => {
          await insertClosedMonthEarning(client, {
            tenantId,
            branchId: eastId,
            itemId: seeded.service10Id,
            itemName: 'SVC-10',
            userId: self.id,
            versionId: seeded.versionId,
            saleId: supplementSaleId,
            lineId: supplementLineId,
            invoiceNo: 'T108-PREV-2',
            postedAt: `${dates.prevMonthMid}T13:00:00.000Z`,
            businessDate: dates.prevMonthMid,
            statementMonth: dates.prevMonthStart,
            tierMonth: dates.prevMonthStart,
            seq: 2,
            amount: '2.500',
            commission: '2.500',
          })
        })

        const stmt2Prepare = await apiJson(
          ownerPage,
          'POST',
          `${baseURL}/api/salon-statements`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: { userId: self.id, month: dates.prevMonthStr, currency: 'KWD' },
          },
        )
        expect(stmt2Prepare.status).toBe(201)
        const stmt2Body = asRecord(stmt2Prepare.json, 'stmt2.prepare')
        const stmt2Id = asString(stmt2Body.id, 'stmt2.id')
        expect(stmt2Body.status).toBe('DRAFT')
        expect(stmt2Body.edition).toBe(2)
        expect(stmt2Body.eventCount).toBe(1)
        expect(stmt2Body.gross).toBe('2.500')
        expect(stmt2Body.due).toBe('2.500')
        const stmt2Digest = asString(stmt2Body.reviewDigest, 'stmt2.reviewDigest')
        expect(stmt2Digest).toMatch(SHA256_HEX_PATTERN)
        const stmt2Approve = await apiJson(
          ownerPage,
          'POST',
          `${baseURL}/api/salon-statements/${stmt2Id}/approve`,
          allowedOrigins,
          egressAudit,
          { idempotencyKey: randomUUID(), data: { reviewDigest: stmt2Digest } },
        )
        expect(stmt2Approve.status).toBe(200)
        const stmt2Approved = asRecord(stmt2Approve.json, 'stmt2.approve')
        expect(stmt2Approved.status).toBe('APPROVED')
        expect(stmt2Approved.disposition).toBe('payable')
        expect(stmt2Approved.due).toBe('2.500')

        // Carry-forward proof on a separate performer: a closed earn and a
        // linked return in the next month leave an exact negative due that
        // must be carried, excluded from payroll, and never allocated.
        const carryCashier = company.personas.cashier
        const carryVersionId = randomUUID()
        const prevPrevMonthAnchor = kuwaitMonthAnchor(dates.todayKuwait, 2)
        const prevPrevMonthStart = `${prevPrevMonthAnchor.slice(0, 7)}-01`
        const prevPrevMonthMid = `${prevPrevMonthAnchor.slice(0, 7)}-15`
        const carryEarnSaleId = randomUUID()
        const carryEarnLineId = randomUUID()
        const carryReturnSaleId = randomUUID()
        const carryReturnLineId = randomUUID()
        await withTenantClient(poolHandle.pool, tenantId, async (client) => {
          await client.query(
            `INSERT INTO public.commission_plan_versions (
               id, tenant_id, plan_id, user_id, version, effective_from, whole_period, plan, created_by
             ) VALUES ($1, $2, $3, $4, 1, $5::date, false, $6::jsonb, $7)`,
            [
              carryVersionId,
              tenantId,
              seeded.commissionPlanId,
              carryCashier.id,
              `${dates.minYear}-01-01`,
              COMMISSION_PLAN_BODY,
              owner.id,
            ],
          )
          await client.query(
            `INSERT INTO public.salon_commission_periods (
               tenant_id, user_id, currency, tier_month, qualifying_amount, sessions, last_seq
             ) VALUES ($1, $2, 'KWD', $3::date, '10.000', 1, 2)`,
            [tenantId, carryCashier.id, prevPrevMonthStart],
          )
          await insertClosedMonthEarning(client, {
            tenantId,
            branchId: eastId,
            itemId: seeded.service10Id,
            itemName: 'SVC-10',
            userId: carryCashier.id,
            versionId: carryVersionId,
            saleId: carryEarnSaleId,
            lineId: carryEarnLineId,
            invoiceNo: 'T108-CF-CASHIER-EARN',
            postedAt: `${prevPrevMonthMid}T12:00:00.000Z`,
            businessDate: prevPrevMonthMid,
            statementMonth: prevPrevMonthStart,
            tierMonth: prevPrevMonthStart,
            seq: 1,
            amount: '10.000',
            commission: '1.000',
          })
          await client.query(
            `INSERT INTO public.sales (
               id, tenant_id, invoice_no, branch_id, original_branch_id, return_against,
               subtotal, discount_amount, tax_amount, total, paid_amount, status, is_return,
               salon_posting_epoch, salon_posting_writer, salon_commission_owner
             ) VALUES (
               $1, $2, $3, $4, $4, $5,
               '-10.000', '0.000', '0.000', '-10.000', '-10.000', 'completed', true,
               1, 'pos', 'salon_v1'
             )`,
            [carryReturnSaleId, tenantId, 'T108-CF-CASHIER-RET', eastId, carryEarnSaleId],
          )
          await client.query(
            `INSERT INTO public.sale_items (
               id, tenant_id, sale_id, item_id, item_name, quantity, unit_price, total,
               original_sale_item_id
             ) VALUES ($1, $2, $3, $4, 'SVC-10', '-1.000', '10.000', '-10.000', $5)`,
            [carryReturnLineId, tenantId, carryReturnSaleId, seeded.service10Id, carryEarnLineId],
          )
          const carryEarnRes = await client.query<{ id: string }>(
            `SELECT id FROM public.salon_commission_entries
              WHERE tenant_id = $1 AND event_sale_id = $2 AND user_id = $3 AND kind = 'earn'`,
            [tenantId, carryEarnSaleId, carryCashier.id],
          )
          const carryEarnEntryId = carryEarnRes.rows[0]?.id
          if (!carryEarnEntryId) throw new Error('The carry-forward earn entry was not seeded.')
          await client.query(
            `INSERT INTO public.salon_commission_entries (
               tenant_id, kind, user_id, currency, source_tier_month, progress_month,
               statement_month, seq, event_sale_id, event_line_id, branch_id,
               source_sale_id, source_line_id, earning_branch_id, item_id, parent_id,
               posted_at, posting_zone, pool_zone, business_date, line_ordinal, share_bps,
               quantity_delta, base_delta, session_delta, commission_amount,
               rule_kind, version_id, override_id, pre_tax_line_net, allocated_discount,
               pricing_snapshot
             ) VALUES (
               $1, 'return', $2, 'KWD', $3::date, $3::date,
               $4::date, 2, $5, $6, $7,
               $8, $9, $7, $10, $11,
               $12::timestamptz, 'Asia/Kuwait', 'Asia/Kuwait', $13::date, 0, 10000,
               '-1.000', '-10.000', -1, '-1.000',
               NULL, NULL, NULL, NULL, NULL,
               NULL
             )`,
            [
              tenantId,
              carryCashier.id,
              prevPrevMonthStart,
              dates.prevMonthStart,
              carryReturnSaleId,
              carryReturnLineId,
              eastId,
              carryEarnSaleId,
              carryEarnLineId,
              seeded.service10Id,
              carryEarnEntryId,
              `${dates.prevMonthMid}T12:00:00.000Z`,
              dates.prevMonthMid,
            ],
          )
        })
        const carryPrepare = await apiJson(
          ownerPage,
          'POST',
          `${baseURL}/api/salon-statements`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: { userId: carryCashier.id, month: dates.prevMonthStr, currency: 'KWD' },
          },
        )
        expect(carryPrepare.status, JSON.stringify(carryPrepare.json)).toBe(201)
        const carryBody = asRecord(carryPrepare.json, 'carryForward.prepare')
        const carryStmtId = asString(carryBody.id, 'carryForward.id')
        expect(carryBody.status).toBe('DRAFT')
        expect(carryBody.edition).toBe(1)
        expect(carryBody.eventCount).toBe(1)
        expect(carryBody.gross).toBe('0.000')
        expect(carryBody.deductions).toBe('1.000')
        expect(carryBody.net).toBe('-1.000')
        expect(carryBody.due).toBe('-1.000')
        const carryDigest = asString(carryBody.reviewDigest, 'carryForward.reviewDigest')
        expect(carryDigest).toMatch(SHA256_HEX_PATTERN)
        const carryApprove = await apiJson(
          ownerPage,
          'POST',
          `${baseURL}/api/salon-statements/${carryStmtId}/approve`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: { reviewDigest: carryDigest },
          },
        )
        expect(carryApprove.status, JSON.stringify(carryApprove.json)).toBe(200)
        const carryApproved = asRecord(carryApprove.json, 'carryForward.approve')
        expect(carryApproved.status).toBe('APPROVED')
        expect(carryApproved.disposition).toBe('carry_forward')
        expect(carryApproved.due).toBe('-1.000')

        // ------------------------------------------------------------------
        // Loyalty earn and redemption, gift-card issue/activation/redemption.
        // ------------------------------------------------------------------
        const loyaltyProgram = await apiJson(
          ownerPage,
          'POST',
          `${baseURL}/api/loyalty-programs`,
          allowedOrigins,
          egressAudit,
          {
            data: {
              name: 'T108 Rewards',
              collectionFactor: 10,
              conversionFactor: 0.01,
              minRedemptionPoints: 10,
              pointsExpire: false,
              expiryDays: 365,
              tiers: [
                {
                  name: 'Bronze',
                  tier: 'bronze',
                  minPoints: 0,
                  earnRate: 1,
                  redeemRate: 1,
                  isActive: true,
                },
              ],
            },
          },
        )
        expect(loyaltyProgram.status).toBe(200)
        const loyaltyProgramBody = asRecord(loyaltyProgram.json, 'loyalty.program')
        expect(asArray(loyaltyProgramBody.tiers, 'loyalty.tiers')).toHaveLength(1)

        const loyaltyEarnSale = await apiJson(
          managerPage,
          'POST',
          `${baseURL}/api/sales`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: {
              customerId: seeded.customerIds.loyalty,
              warehouseId: eastWarehouseId,
              posOpeningEntryId: shift.openingId,
              cartItems: [
                { itemId: seeded.service10Id, name: 'SVC-10', quantity: 1, unitPrice: 10, total: 10 },
              ],
              paymentMethod: 'cash',
              amountPaid: 10,
              creditAmount: 0,
              subtotal: 10,
              tax: 0,
              total: 10,
            },
          },
        )
        expect(loyaltyEarnSale.status).toBe(200)
        const loyaltyEarnSaleId = asString(
          asRecord(loyaltyEarnSale.json, 'loyalty.earnSale').id,
          'loyalty.earnSaleId',
        )
        const loyaltyAfterEarn = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
          const customer = await client.query<{ loyalty_points: number; loyalty_tier: string }>(
            `SELECT loyalty_points, loyalty_tier::text AS loyalty_tier
               FROM public.customers
              WHERE tenant_id = $1 AND id = $2`,
            [tenantId, seeded.customerIds.loyalty],
          )
          const txns = await client.query<{
            type: string
            points: number
            balance_after: number
            sale_id: string
          }>(
            `SELECT type, points, balance_after, sale_id
               FROM public.loyalty_transactions
              WHERE tenant_id = $1 AND customer_id = $2
              ORDER BY created_at, id`,
            [tenantId, seeded.customerIds.loyalty],
          )
          return { customer: customer.rows[0] ?? null, txns: txns.rows }
        })
        expect(loyaltyAfterEarn.customer).toMatchObject({
          loyalty_points: 100,
          loyalty_tier: 'bronze',
        })
        expect(loyaltyAfterEarn.txns).toEqual([
          { type: 'earn', points: 100, balance_after: 100, sale_id: loyaltyEarnSaleId },
        ])

        const loyaltyRedeemSale = await apiJson(
          managerPage,
          'POST',
          `${baseURL}/api/sales`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: {
              customerId: seeded.customerIds.loyalty,
              warehouseId: eastWarehouseId,
              posOpeningEntryId: shift.openingId,
              cartItems: [
                { itemId: seeded.service10Id, name: 'SVC-10', quantity: 1, unitPrice: 10, total: 10 },
              ],
              paymentMethod: 'cash',
              amountPaid: 9.9,
              creditAmount: 0,
              loyaltyPointsRedeemed: 10,
              subtotal: 10,
              tax: 0,
              total: 9.9,
            },
          },
        )
        expect(loyaltyRedeemSale.status).toBe(200)
        const loyaltyRedeemSaleId = asString(
          asRecord(loyaltyRedeemSale.json, 'loyalty.redeemSale').id,
          'loyalty.redeemSaleId',
        )
        const loyaltyAfterRedeem = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
          const customer = await client.query<{ loyalty_points: number; loyalty_tier: string }>(
            `SELECT loyalty_points, loyalty_tier::text AS loyalty_tier
               FROM public.customers
              WHERE tenant_id = $1 AND id = $2`,
            [tenantId, seeded.customerIds.loyalty],
          )
          const txns = await client.query<{
            type: string
            points: number
            balance_after: number
            sale_id: string
          }>(
            `SELECT type, points, balance_after, sale_id
               FROM public.loyalty_transactions
              WHERE tenant_id = $1 AND customer_id = $2
              ORDER BY created_at, id`,
            [tenantId, seeded.customerIds.loyalty],
          )
          return { customer: customer.rows[0] ?? null, txns: txns.rows }
        })
        expect(loyaltyAfterRedeem.customer).toMatchObject({
          loyalty_points: 189,
          loyalty_tier: 'bronze',
        })
        expect(loyaltyAfterRedeem.txns).toHaveLength(3)
        expect(loyaltyAfterRedeem.txns).toEqual(
          expect.arrayContaining([
            { type: 'earn', points: 100, balance_after: 100, sale_id: loyaltyEarnSaleId },
            { type: 'redeem', points: -10, balance_after: 90, sale_id: loyaltyRedeemSaleId },
            { type: 'earn', points: 99, balance_after: 189, sale_id: loyaltyRedeemSaleId },
          ]),
        )

        const cardNumber = `T108-${randomUUID().slice(0, 8).toUpperCase()}`
        const createCard = await apiJson(
          ownerPage,
          'POST',
          `${baseURL}/api/gift-cards`,
          allowedOrigins,
          egressAudit,
          {
            data: {
              cardNumber,
              initialBalance: '10.000',
              pin: '1234',
              expiryDate: civilDateInTz(TIMEZONE_KUWAIT, 60),
            },
          },
        )
        expect(createCard.status).toBe(200)
        const cardBody = asRecord(createCard.json, 'giftcard.create')
        const giftCardId = asString(cardBody.id, 'giftcard.id')
        expect(cardBody.status).toBe('inactive')
        const activateCard = await apiJson(
          ownerPage,
          'POST',
          `${baseURL}/api/gift-cards/${giftCardId}/activate`,
          allowedOrigins,
          egressAudit,
        )
        expect(activateCard.status).toBe(200)
        expect(asRecord(activateCard.json, 'giftcard.activate').status).toBe('active')

        const giftCardSale = await apiJson(
          managerPage,
          'POST',
          `${baseURL}/api/sales`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: {
              customerId: posCustomerId,
              warehouseId: eastWarehouseId,
              posOpeningEntryId: shift.openingId,
              cartItems: [
                { itemId: seeded.service10Id, name: 'SVC-10', quantity: 1, unitPrice: 10, total: 10 },
              ],
              payments: [
                { method: 'cash', amount: '8.000' },
                { method: 'gift_card', amount: '2.000', giftCardId },
              ],
              subtotal: 10,
              tax: 0,
              total: 10,
            },
          },
        )
        expect(giftCardSale.status).toBe(200)
        const giftCardSaleId = asString(
          asRecord(giftCardSale.json, 'giftcard.sale').id,
          'giftcard.saleId',
        )
        const giftCardState = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
          const card = await client.query<{
            status: string
            initial_balance: string
            current_balance: string
          }>(
            `SELECT status::text AS status, initial_balance::text AS initial_balance,
                    current_balance::text AS current_balance
               FROM public.gift_cards
              WHERE tenant_id = $1 AND id = $2`,
            [tenantId, giftCardId],
          )
          const txns = await client.query<{
            type: string
            amount: string
            balance_after: string
            sale_id: string | null
          }>(
            `SELECT type, amount::text AS amount, balance_after::text AS balance_after, sale_id
               FROM public.gift_card_transactions
              WHERE tenant_id = $1 AND gift_card_id = $2
              ORDER BY created_at, id`,
            [tenantId, giftCardId],
          )
          return { card: card.rows[0] ?? null, txns: txns.rows }
        })
        expect(giftCardState.card).toEqual({
          status: 'active',
          initial_balance: '10.000',
          current_balance: '8.000',
        })
        expect(giftCardState.txns).toEqual([
          {
            type: 'redemption',
            amount: '2.000',
            balance_after: '8.000',
            sale_id: giftCardSaleId,
          },
        ])

        // ------------------------------------------------------------------
        // US3 FR-012: legacy single-tender credit cap, split funding, replay.
        // ------------------------------------------------------------------
        const fr12Key = randomUUID()
        const fr12Payload = {
          customerId: seeded.customerIds.credit15,
          warehouseId: eastWarehouseId,
          posOpeningEntryId: shift.openingId,
          cartItems: [
            { itemId: seeded.service10Id, name: 'SVC-10', quantity: 1, unitPrice: 10, total: 10 },
          ],
          paymentMethod: 'cash',
          amountPaid: 1,
          creditAmount: 15,
          addOverpaymentToCredit: false,
          subtotal: 10,
          tax: 0,
          total: 10,
        }
        const drawerBefore12 = await computeDrawerCashMinor(poolHandle.pool, tenantId, shift.openingId)
        const fr12 = await apiJson(
          managerPage,
          'POST',
          `${baseURL}/api/sales`,
          allowedOrigins,
          egressAudit,
          { idempotencyKey: fr12Key, data: fr12Payload },
        )
        expect(fr12.status).toBe(200)
        const fr12Id = asString(asRecord(fr12.json, 'fr12.sale').id, 'fr12.saleId')
        const drawerAfter12 = await computeDrawerCashMinor(poolHandle.pool, tenantId, shift.openingId)
        expect(drawerAfter12 - drawerBefore12).toBe(BigInt(1000))
        const fr12Db = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
          const customer = await client.query<{ balance: string }>(
            `SELECT balance::text AS balance FROM public.customers WHERE tenant_id = $1 AND id = $2`,
            [tenantId, seeded.customerIds.credit15],
          )
          const payments = await client.query<{
            method: string
            amount: string
            applied_amount: string | null
          }>(
            `SELECT method::text AS method, amount::text AS amount, applied_amount::text AS applied_amount
               FROM public.payments
              WHERE tenant_id = $1 AND sale_id = $2
              ORDER BY sort_order, id`,
            [tenantId, fr12Id],
          )
          const wallet = await readCustomerWalletRows(client, tenantId, seeded.customerIds.credit15)
          const gl = await readGlSnapshot(client, tenantId, 'sale', fr12Id)
          return {
            balance: customer.rows[0]?.balance ?? '',
            payments: payments.rows,
            wallet,
            gl,
          }
        })
        expect(fr12Db.balance).toBe('6.000')
        expect(fr12Db.payments.find((row) => row.method === 'credit')).toEqual({
          method: 'credit',
          amount: '9.000',
          applied_amount: '9.000',
        })
        expect(fr12Db.wallet).toEqual([
          {
            type: 'use',
            amount: '9.000',
            balance_after: '6.000',
            reference_type: 'sale',
            reference_id: fr12Id,
          },
        ])
        expect(glNonZeroLines(fr12Db.gl, company.accounts.receivableId, 'debit')).toEqual(['10.000'])
        expect(glNonZeroLines(fr12Db.gl, company.accounts.receivableId, 'credit')).toEqual([
          '1.000',
          '9.000',
        ])
        expect(glNetMinor(fr12Db.gl, company.accounts.receivableId)).toBe(BigInt(0))
        expect(glNonZeroLines(fr12Db.gl, company.accounts.advanceReceivedId, 'debit')).toEqual([
          '9.000',
        ])
        expect(glNonZeroLines(fr12Db.gl, company.accounts.advanceReceivedId, 'credit')).toEqual([])
        expect(glNetMinor(fr12Db.gl, company.accounts.cashId)).toBe(BigInt(1000))
        expect(glSumSide(fr12Db.gl, 'debit')).toBe(glSumSide(fr12Db.gl, 'credit'))

        const fr12Replay = await apiJson(
          managerPage,
          'POST',
          `${baseURL}/api/sales`,
          allowedOrigins,
          egressAudit,
          { idempotencyKey: fr12Key, data: fr12Payload },
        )
        expect(fr12Replay.status).toBe(200)
        expect(fr12Replay.headers['idempotent-replay']).toBe('true')
        expect(asRecord(fr12Replay.json, 'fr12.replay').id).toBe(fr12Id)
        const fr12ReplayState = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
          const sales = await client.query<{ count: number }>(
            `SELECT count(*)::int AS count FROM public.sales WHERE tenant_id = $1 AND customer_id = $2`,
            [tenantId, seeded.customerIds.credit15],
          )
          const gl = await readGlSnapshot(client, tenantId, 'sale', fr12Id)
          const wallet = await readCustomerWalletRows(client, tenantId, seeded.customerIds.credit15)
          const balance = await client.query<{ balance: string }>(
            `SELECT balance::text AS balance FROM public.customers WHERE tenant_id = $1 AND id = $2`,
            [tenantId, seeded.customerIds.credit15],
          )
          return {
            sales: sales.rows[0]?.count ?? 0,
            gl,
            wallet,
            balance: balance.rows[0]?.balance ?? '',
          }
        })
        expect(fr12ReplayState.sales).toBe(1)
        expect(fr12ReplayState.balance).toBe('6.000')
        expect(fr12ReplayState.gl).toEqual(fr12Db.gl)
        expect(fr12ReplayState.wallet).toEqual(fr12Db.wallet)

        // ------------------------------------------------------------------
        // US3 FR-013: mixed gift-card retained excess (0.236) once, full
        // 2.000 credit tender (never capped at 1.764), replay without duplicates.
        // ------------------------------------------------------------------
        const fr13Key = randomUUID()
        const fr13Payload = {
          customerId: seeded.customerIds.credit5,
          warehouseId: eastWarehouseId,
          posOpeningEntryId: shift.openingId,
          cartItems: [
            {
              itemId: seeded.giftCardItemId,
              name: 'GC-10999',
              quantity: 1,
              unitPrice: 10.999,
              total: 10.999,
            },
            { itemId: seeded.service2Id, name: 'SVC-2', quantity: 1, unitPrice: 2, total: 2 },
          ],
          paymentMethod: 'cash',
          amountPaid: 11.235,
          creditAmount: 2,
          addOverpaymentToCredit: true,
          subtotal: 12.999,
          tax: 0,
          total: 12.999,
        }
        const drawerBefore13 = await computeDrawerCashMinor(poolHandle.pool, tenantId, shift.openingId)
        const fr13 = await apiJson(
          managerPage,
          'POST',
          `${baseURL}/api/sales`,
          allowedOrigins,
          egressAudit,
          { idempotencyKey: fr13Key, data: fr13Payload },
        )
        expect(fr13.status).toBe(200)
        const fr13Id = asString(asRecord(fr13.json, 'fr13.sale').id, 'fr13.saleId')
        const drawerAfter13 = await computeDrawerCashMinor(poolHandle.pool, tenantId, shift.openingId)
        expect(drawerAfter13 - drawerBefore13).toBe(toMinorKwd('11.235'))
        const fr13Db = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
          const customer = await client.query<{ balance: string }>(
            `SELECT balance::text AS balance FROM public.customers WHERE tenant_id = $1 AND id = $2`,
            [tenantId, seeded.customerIds.credit5],
          )
          const payments = await client.query<{
            method: string
            amount: string
            applied_amount: string | null
          }>(
            `SELECT method::text AS method, amount::text AS amount, applied_amount::text AS applied_amount
               FROM public.payments
              WHERE tenant_id = $1 AND sale_id = $2
              ORDER BY sort_order, id`,
            [tenantId, fr13Id],
          )
          const wallet = await readCustomerWalletRows(client, tenantId, seeded.customerIds.credit5)
          const saleGl = await readGlSnapshot(client, tenantId, 'sale', fr13Id)
          const giftCardSaleGl = await readGlSnapshot(client, tenantId, 'gift_card_sale', fr13Id)
          const issuedCards = await client.query<{
            initial_balance: string
            current_balance: string
            status: string
          }>(
            `SELECT initial_balance::text AS initial_balance, current_balance::text AS current_balance,
                    status::text AS status
               FROM public.gift_cards
              WHERE tenant_id = $1 AND purchase_sale_id = $2`,
            [tenantId, fr13Id],
          )
          return {
            balance: customer.rows[0]?.balance ?? '',
            payments: payments.rows,
            wallet,
            saleGl,
            giftCardSaleGl,
            issuedCards: issuedCards.rows,
          }
        })
        expect(fr13Db.balance).toBe('3.236')
        const fr13CreditPayment = fr13Db.payments.find((row) => row.method === 'credit')
        expect(fr13CreditPayment).toEqual({
          method: 'credit',
          amount: '2.000',
          applied_amount: '2.000',
        })
        expect(fr13CreditPayment?.amount).not.toBe('1.764')
        expect(fr13Db.wallet).toHaveLength(2)
        expect(fr13Db.wallet.find((row) => row.type === 'use')).toEqual({
          type: 'use',
          amount: '2.000',
          balance_after: '3.000',
          reference_type: 'sale',
          reference_id: fr13Id,
        })
        expect(fr13Db.wallet.find((row) => row.type === 'overpayment')).toEqual({
          type: 'overpayment',
          amount: '0.236',
          balance_after: '3.236',
          reference_type: 'sale',
          reference_id: fr13Id,
        })
        expect(fr13Db.issuedCards).toEqual([
          { initial_balance: '10.999', current_balance: '10.999', status: 'active' },
        ])
        expect(glNonZeroLines(fr13Db.saleGl, company.accounts.receivableId, 'debit')).toEqual([
          '2.000',
        ])
        expect(glNonZeroLines(fr13Db.saleGl, company.accounts.receivableId, 'credit')).toEqual([
          '2.000',
        ])
        expect(glNetMinor(fr13Db.saleGl, company.accounts.receivableId)).toBe(BigInt(0))
        expect(glNonZeroLines(fr13Db.saleGl, company.accounts.advanceReceivedId, 'debit')).toEqual([
          '2.000',
        ])
        expect(glNonZeroLines(fr13Db.saleGl, company.accounts.advanceReceivedId, 'credit')).toEqual([
          '0.236',
        ])
        expect(glNonZeroLines(fr13Db.saleGl, company.accounts.cashId, 'debit')).toEqual(['0.236'])
        expect(glSumSide(fr13Db.saleGl, 'debit')).toBe(glSumSide(fr13Db.saleGl, 'credit'))
        expect(fr13Db.giftCardSaleGl).toHaveLength(2)
        expect(glNonZeroLines(fr13Db.giftCardSaleGl, company.accounts.cashId, 'debit')).toEqual([
          '10.999',
        ])
        expect(
          glNonZeroLines(fr13Db.giftCardSaleGl, seeded.giftCardLiabilityAccountId, 'credit'),
        ).toEqual(['10.999'])
        expect(glSumSide(fr13Db.giftCardSaleGl, 'debit')).toBe(
          glSumSide(fr13Db.giftCardSaleGl, 'credit'),
        )

        const fr13Replay = await apiJson(
          managerPage,
          'POST',
          `${baseURL}/api/sales`,
          allowedOrigins,
          egressAudit,
          { idempotencyKey: fr13Key, data: fr13Payload },
        )
        expect(fr13Replay.status).toBe(200)
        expect(fr13Replay.headers['idempotent-replay']).toBe('true')
        expect(asRecord(fr13Replay.json, 'fr13.replay').id).toBe(fr13Id)
        const fr13ReplayState = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
          const sales = await client.query<{ count: number }>(
            `SELECT count(*)::int AS count FROM public.sales WHERE tenant_id = $1 AND customer_id = $2`,
            [tenantId, seeded.customerIds.credit5],
          )
          const saleGl = await readGlSnapshot(client, tenantId, 'sale', fr13Id)
          const cardGl = await readGlSnapshot(client, tenantId, 'gift_card_sale', fr13Id)
          const wallet = await readCustomerWalletRows(client, tenantId, seeded.customerIds.credit5)
          const cards = await client.query<{ count: number }>(
            `SELECT count(*)::int AS count FROM public.gift_cards
              WHERE tenant_id = $1 AND purchase_sale_id = $2`,
            [tenantId, fr13Id],
          )
          const balance = await client.query<{ balance: string }>(
            `SELECT balance::text AS balance FROM public.customers WHERE tenant_id = $1 AND id = $2`,
            [tenantId, seeded.customerIds.credit5],
          )
          return {
            sales: sales.rows[0]?.count ?? 0,
            saleGl,
            cardGl,
            wallet,
            cards: cards.rows[0]?.count ?? 0,
            balance: balance.rows[0]?.balance ?? '',
          }
        })
        expect(fr13ReplayState.sales).toBe(1)
        expect(fr13ReplayState.cards).toBe(1)
        expect(fr13ReplayState.balance).toBe('3.236')
        expect(fr13ReplayState.saleGl).toEqual(fr13Db.saleGl)
        expect(fr13ReplayState.cardGl).toEqual(fr13Db.giftCardSaleGl)
        expect(fr13ReplayState.wallet).toEqual(fr13Db.wallet)

        const secondShiftActualCash = fromMinorKwd(
          await computeDrawerCashMinor(poolHandle.pool, tenantId, shift.openingId),
        )
        await closeDedicatedShiftViaApi(
          managerPage,
          baseURL,
          allowedOrigins,
          egressAudit,
          poolHandle.pool,
          tenantId,
          seeded.cashOverShortAccountId,
          shift.openingId,
          secondShiftActualCash,
        )
        activeShift = null

        // ------------------------------------------------------------------
        // 4.12: Payroll create/replay, draft slip PDF refusal, draft review
        // screens, review/submit, allocations, payroll PDFs and refusals.
        // ------------------------------------------------------------------
        const runKey = randomUUID()
        const runPayload = { payrollYear: dates.prevYear, payrollMonth: dates.prevMonthNum }
        const runCreate = await apiJson(
          ownerPage,
          'POST',
          `${baseURL}/api/payroll-runs`,
          allowedOrigins,
          egressAudit,
          { idempotencyKey: runKey, data: runPayload },
        )
        expect(runCreate.status).toBe(201)
        expect(runCreate.headers['cache-control']).toBe('private, no-store')
        const runBody = asRecord(runCreate.json, 'payroll.run.create')
        const runId = asString(runBody.id, 'payroll.runId')
        expect(runBody.status).toBe('draft')
        expect(runBody.reviewVersion).toBe(1)
        expect(asNumber(runBody.totalEmployees, 'run.totalEmployees')).toBe(
          EXPECTED_PAYROLL_EMPLOYEES,
        )
        const runReplay = await apiJson(
          ownerPage,
          'POST',
          `${baseURL}/api/payroll-runs`,
          allowedOrigins,
          egressAudit,
          { idempotencyKey: runKey, data: runPayload },
        )
        expect(runReplay.response.ok()).toBe(true)
        expect(asRecord(runReplay.json, 'payroll.run.replay').id).toBe(runId)
        const runCount = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
          const res = await client.query<{ count: number }>(
            `SELECT count(*)::int AS count FROM public.payroll_runs
              WHERE tenant_id = $1 AND payroll_year = $2 AND payroll_month = $3`,
            [tenantId, dates.prevYear, dates.prevMonthNum],
          )
          return res.rows[0]?.count ?? 0
        })
        expect(runCount).toBe(1)

        const runDetail = await apiJson(
          ownerPage,
          'GET',
          `${baseURL}/api/payroll-runs/${runId}`,
          allowedOrigins,
          egressAudit,
        )
        expect(runDetail.status).toBe(200)
        expect(runDetail.headers['cache-control']).toBe('private, no-store')
        const runDetailBody = asRecord(runDetail.json, 'payroll.run.detail')
        const runNo = asString(runDetailBody.runNo, 'payroll.runNo')
        const runSlips = asArray(runDetailBody.salarySlips, 'run.salarySlips').map((entry) =>
          asRecord(entry, 'run.slip'),
        )
        const selfSlip = runSlips.find(
          (slip) => asString(slip.userId, 'run.slip.userId') === self.id,
        )
        if (!selfSlip) throw new Error('The salon stylist salary slip was not created in the run.')
        const selfSlipId = asString(selfSlip.id, 'run.selfSlipId')
        const selfSlipNo = asString(selfSlip.slipNo, 'run.selfSlipNo')
        expect(selfSlip.status).toBe('draft')
        const cashierSlip = runSlips.find(
          (slip) => asString(slip.userId, 'run.slip.userId') === carryCashier.id,
        )
        if (!cashierSlip) throw new Error('The cashier salary slip was not created in the run.')
        const cashierSlipId = asString(cashierSlip.id, 'run.cashierSlipId')
        const cashierSlipNo = asString(cashierSlip.slipNo, 'run.cashierSlipNo')
        expect(cashierSlip.status).toBe('draft')
        expect(formatDisplayKwd(asString(cashierSlip.netPay, 'run.cashierSlip.netPay'))).toBe(
          EXPECTED_CASHIER_NET_DISPLAY,
        )
        expect(
          formatDisplayKwd(asString(cashierSlip.commissionAmount, 'run.cashierSlip.commission')),
        ).toBe(EXPECTED_CASHIER_COMMISSION_DISPLAY)
        expect(asNumber(runDetailBody.totalEmployees, 'run.totalEmployees')).toBe(
          EXPECTED_PAYROLL_EMPLOYEES,
        )
        expect(runSlips).toHaveLength(EXPECTED_PAYROLL_EMPLOYEES)
        const runGrossRaw = asString(runDetailBody.totalGrossPay, 'run.totalGrossPay')
        const runNetRaw = asString(runDetailBody.totalNetPay, 'run.totalNetPay')
        const runCommissionsRaw = asString(runDetailBody.totalCommissions, 'run.totalCommissions')
        const runDeductionsRaw = asString(runDetailBody.totalDeductions, 'run.totalDeductions')
        expect(toMinorKwd(runGrossRaw)).toBe(EXPECTED_PAYROLL_GROSS_MINOR)
        expect(toMinorKwd(runNetRaw)).toBe(EXPECTED_PAYROLL_NET_MINOR)
        expect(toMinorKwd(runCommissionsRaw)).toBe(EXPECTED_PAYROLL_COMMISSIONS_MINOR)
        expect(toMinorKwd(runDeductionsRaw)).toBe(EXPECTED_PAYROLL_DEDUCTIONS_MINOR)
        expect(formatDisplayKwd(runGrossRaw)).toBe(EXPECTED_PAYROLL_GROSS_DISPLAY)
        expect(formatDisplayKwd(runNetRaw)).toBe(EXPECTED_PAYROLL_NET_DISPLAY)
        expect(formatDisplayKwd(runCommissionsRaw)).toBe(EXPECTED_PAYROLL_COMMISSIONS_DISPLAY)
        expect(formatDisplayKwd(runDeductionsRaw)).toBe(EXPECTED_PAYROLL_DEDUCTIONS_DISPLAY)
        const selfSlipGrossRaw = asString(selfSlip.grossPay, 'run.selfSlip.grossPay')
        const selfSlipNetRaw = asString(selfSlip.netPay, 'run.selfSlip.netPay')
        const selfSlipCommissionRaw = asString(
          selfSlip.commissionAmount,
          'run.selfSlip.commissionAmount',
        )
        expect(toMinorKwd(selfSlipGrossRaw)).toBe(EXPECTED_SELF_GROSS_MINOR)
        expect(toMinorKwd(selfSlipNetRaw)).toBe(EXPECTED_SELF_NET_MINOR)
        expect(toMinorKwd(selfSlipCommissionRaw)).toBe(EXPECTED_SELF_COMMISSION_MINOR)
        expect(formatDisplayKwd(selfSlipGrossRaw)).toBe(EXPECTED_SELF_GROSS_DISPLAY)
        expect(formatDisplayKwd(selfSlipNetRaw)).toBe(EXPECTED_SELF_NET_DISPLAY)
        expect(formatDisplayKwd(selfSlipCommissionRaw)).toBe(EXPECTED_SELF_COMMISSION_DISPLAY)

        const draftPdf = await downloadBinaryViaRequest(
          ownerPage.request,
          `${baseURL}/api/salary-slips/${selfSlipId}/pdf?locale=ar`,
          allowedOrigins,
          egressAudit,
        )
        expect(draftPdf.status).toBe(409)
        expect(asRecord(draftPdf.json, 'draftPdf.json').code).toBe('SALARY_SLIP_NOT_SUBMITTED')
        expect(draftPdf.headers['cache-control']).toBe('private, no-store')
        expect(draftPdf.buffer.includes(Buffer.from('%PDF-'))).toBe(false)

        await ownerPage.setViewportSize({ width: layout.width, height: layout.height })
        await ownerPage.goto(`${baseURL}/c/${slug}/hr/payroll-runs`, {
          waitUntil: 'domcontentloaded',
        })
        const payrollListRoot = ownerPage.locator('div.p-5 > div')
        await expect(payrollListRoot).toHaveCount(1)
        await expect(payrollListRoot.locator('table tbody tr').first()).toBeVisible({
          timeout: 30_000,
        })
        const payrollRunRow = payrollListRoot.locator('table tbody tr').filter({
          has: ownerPage.locator('td bdi', { hasText: runNo }),
        })
        await expect(payrollRunRow).toHaveCount(1)
        await expect(payrollRunRow.locator('td').nth(0).locator('bdi')).toHaveText(runNo)
        await expect(payrollRunRow.locator('td').nth(2)).toHaveText(
          String(EXPECTED_PAYROLL_EMPLOYEES),
        )
        await expect(payrollRunRow.locator('td').nth(3).locator('bdi')).toHaveText(
          EXPECTED_PAYROLL_GROSS_DISPLAY,
        )
        await expect(payrollRunRow.locator('td').nth(4).locator('bdi')).toHaveText(
          EXPECTED_PAYROLL_NET_DISPLAY,
        )
        await auditViewport(
          ownerPage,
          {
            station: 'salon-4.12',
            screen: 'hr-payroll-runs',
            role: 'owner',
            layout,
            touchPolicy: 'constitution-v',
            currency: 'KWD',
            rootSelector: 'div.p-5 > div',
            noMonetaryValuesOnScreen: true,
            noDatesOnScreen: true,
            minExpectedCurrencyMatches: 0,
            minExpectedControls: 1,
            keyboard: { maxTabs: 12, minExpectedTabStops: 2 },
            screenshotPath: testInfo.outputPath(
              `salon-item22-${layout.key}-hr-payroll-runs.png`,
            ),
            redactSelectors: [],
            noExtraScreenPii: true,
            timeZone: TIMEZONE_KUWAIT,
            tables: [
              {
                name: 'payroll-runs',
                selector: 'div.p-5 > div table',
                expectedHeaderCount: 7,
                containerSelector: 'div.overflow-x-auto',
              },
            ],
          },
          measured,
          layoutMeasurements,
        )

        await ownerPage.goto(`${baseURL}/c/${slug}/hr/payroll-runs/${runId}`, {
          waitUntil: 'domcontentloaded',
        })
        const runDetailRoot = ownerPage.locator('div.p-5 > div')
        await expect(runDetailRoot).toHaveCount(1)
        await expect(ownerPage.getByRole('heading', { level: 1 })).toHaveText(runNo, {
          timeout: 30_000,
        })
        await expect(runDetailRoot.locator('table tbody tr').first()).toBeVisible({
          timeout: 30_000,
        })
        const runDetailSummary = runDetailRoot.locator(':scope > div.grid')
        await expect(runDetailSummary).toHaveCount(1)
        const runDetailSummaryCards = runDetailSummary.locator(':scope > div')
        await expect(runDetailSummaryCards).toHaveCount(5)
        await expect(runDetailSummaryCards.nth(0).locator('bdi')).toHaveText(
          EXPECTED_PAYROLL_GROSS_DISPLAY,
        )
        await expect(runDetailSummaryCards.nth(1).locator('bdi')).toHaveText(
          EXPECTED_PAYROLL_DEDUCTIONS_DISPLAY,
        )
        await expect(runDetailSummaryCards.nth(3).locator('bdi')).toHaveText(
          EXPECTED_PAYROLL_NET_DISPLAY,
        )
        await expect(runDetailSummaryCards.nth(4).locator('bdi')).toHaveText(
          EXPECTED_PAYROLL_COMMISSIONS_DISPLAY,
        )
        const runDetailSlipRow = runDetailRoot.locator('table tbody tr').filter({
          has: ownerPage.locator('td bdi', { hasText: selfSlipNo }),
        })
        await expect(runDetailSlipRow).toHaveCount(1)
        await expect(runDetailSlipRow.locator('td').nth(0).locator('bdi')).toHaveText(
          selfSlipNo,
        )
        await expect(runDetailSlipRow.locator('td').nth(2).locator('bdi')).toHaveText(
          EXPECTED_SELF_GROSS_DISPLAY,
        )
        await expect(runDetailSlipRow.locator('td').nth(4).locator('bdi')).toHaveText(
          EXPECTED_SELF_NET_DISPLAY,
        )
        const runDetailCashierRow = runDetailRoot.locator('table tbody tr').filter({
          has: ownerPage.locator('td bdi', { hasText: cashierSlipNo }),
        })
        await expect(runDetailCashierRow).toHaveCount(1)
        await expect(runDetailCashierRow.locator('td').nth(4).locator('bdi')).toHaveText(
          EXPECTED_CASHIER_NET_DISPLAY,
        )
        await auditViewport(
          ownerPage,
          {
            station: 'salon-4.12',
            screen: 'hr-payroll-run-detail',
            role: 'owner',
            layout,
            touchPolicy: 'constitution-v',
            currency: 'KWD',
            rootSelector: 'div.p-5 > div',
            noMonetaryValuesOnScreen: true,
            noDatesOnScreen: true,
            minExpectedCurrencyMatches: 0,
            minExpectedControls: 1,
            keyboard: { maxTabs: 12, minExpectedTabStops: 2 },
            screenshotPath: testInfo.outputPath(
              `salon-item22-${layout.key}-hr-payroll-run-detail.png`,
            ),
            redactSelectors: [],
            noExtraScreenPii: true,
            timeZone: TIMEZONE_KUWAIT,
            tables: [
              {
                name: 'payroll-run-slips',
                selector: 'div.p-5 > div table',
                expectedHeaderCount: 7,
                containerSelector: 'div.overflow-x-auto',
              },
            ],
          },
          measured,
          layoutMeasurements,
        )

        const review = await apiJson(
          ownerPage,
          'POST',
          `${baseURL}/api/payroll-runs/${runId}/review`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: { reviewVersion: 1, confirmations: [] },
          },
        )
        expect(review.status).toBe(200)
        expect(asRecord(review.json, 'payroll.review').reviewVersion).toBe(2)
        const processRun = await apiJson(
          ownerPage,
          'POST',
          `${baseURL}/api/payroll-runs/${runId}/process`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: { reviewVersion: 2 },
          },
        )
        expect(processRun.status).toBe(200)
        const processBody = asRecord(processRun.json, 'payroll.process')
        expect(processBody.status).toBe('completed')
        expect(asRecord(processBody.posting, 'payroll.process.posting').outcome).toBe('posted')
        expect(asArray(processBody.slipIds, 'payroll.process.slipIds')).toContain(selfSlipId)
        expect(asArray(processBody.slipIds, 'payroll.process.slipIds')).toContain(cashierSlipId)

        const payrollDb = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
          const runRes = await client.query<{ status: string; posting: unknown }>(
            `SELECT status::text AS status, posting FROM public.payroll_runs
              WHERE tenant_id = $1 AND id = $2`,
            [tenantId, runId],
          )
          const slipRes = await client.query<{ status: string; user_id: string }>(
            `SELECT status::text AS status, user_id FROM public.salary_slips
              WHERE tenant_id = $1 AND id = $2`,
            [tenantId, selfSlipId],
          )
          const cashierSlipRes = await client.query<{
            status: string
            user_id: string
            net_pay: string
            commission_amount: string
          }>(
            `SELECT status::text AS status, user_id,
                    net_pay::text AS net_pay, commission_amount::text AS commission_amount
               FROM public.salary_slips
              WHERE tenant_id = $1 AND id = $2`,
            [tenantId, cashierSlipId],
          )
          const allocationRes = await client.query<{
            payout_id: string
            slip_id: string
            user_id: string
            approved_due: string
            payable: string
            difference: string
            released_at: string | null
          }>(
            `SELECT payout_id, slip_id, user_id, approved_due::text AS approved_due,
                    payable::text AS payable, difference::text AS difference, released_at::text AS released_at
               FROM public.salon_payroll_allocations
              WHERE tenant_id = $1 AND slip_id = $2`,
            [tenantId, selfSlipId],
          )
          const cashierAlloc = await client.query<{ count: number }>(
            `SELECT count(*)::int AS count FROM public.salon_payroll_allocations
              WHERE tenant_id = $1 AND slip_id = $2`,
            [tenantId, cashierSlipId],
          )
          const carryAlloc = await client.query<{ count: number }>(
            `SELECT count(*)::int AS count FROM public.salon_payroll_allocations
              WHERE tenant_id = $1 AND payout_id = $2`,
            [tenantId, carryStmtId],
          )
          const glRes = await client.query<GlRow>(
            `SELECT account_id, debit::text AS debit, credit::text AS credit
               FROM public.gl_entries
              WHERE tenant_id = $1 AND voucher_type = 'payroll_run' AND voucher_id = $2`,
            [tenantId, runId],
          )
          const stmt1Alloc = await client.query<{ count: number }>(
            `SELECT count(*)::int AS count FROM public.salon_payroll_allocations
              WHERE tenant_id = $1 AND payout_id = $2`,
            [tenantId, stmt1Id],
          )
          return {
            run: runRes.rows[0] ?? null,
            slip: slipRes.rows[0] ?? null,
            cashierSlip: cashierSlipRes.rows[0] ?? null,
            allocations: allocationRes.rows,
            cashierAllocCount: cashierAlloc.rows[0]?.count ?? 0,
            carryAllocCount: carryAlloc.rows[0]?.count ?? 0,
            gl: glRes.rows,
            stmt1AllocCount: stmt1Alloc.rows[0]?.count ?? 0,
          }
        })
        expect(payrollDb.run?.status).toBe('completed')
        expect(asRecord(payrollDb.run?.posting, 'payroll.db.posting').outcome).toBe('posted')
        expect(payrollDb.slip).toEqual({ status: 'submitted', user_id: self.id })
        expect(payrollDb.cashierSlip).toEqual({
          status: 'submitted',
          user_id: carryCashier.id,
          net_pay: '1200.000',
          commission_amount: '0.000',
        })
        expect(payrollDb.cashierAllocCount).toBe(0)
        expect(payrollDb.carryAllocCount).toBe(0)
        expect(payrollDb.allocations).toEqual([
          {
            payout_id: stmt2Id,
            slip_id: selfSlipId,
            user_id: self.id,
            approved_due: '2.500',
            payable: '2.500',
            difference: '0.000',
            released_at: null,
          },
        ])
        expect(payrollDb.stmt1AllocCount).toBe(0)
        expect(payrollDb.gl.length).toBeGreaterThan(0)
        expect(glSumSide(payrollDb.gl, 'debit')).toBe(glSumSide(payrollDb.gl, 'credit'))

        const stmt2Pay = await apiJson(
          ownerPage,
          'POST',
          `${baseURL}/api/salon-statements/${stmt2Id}/pay`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: { paymentMethod: 'bank_transfer', paymentReference: 'T108-BANK-REF-2' },
          },
        )
        expect(stmt2Pay.status).toBe(409)
        expect(asRecord(stmt2Pay.json, 'stmt2.pay').code).toBe('STATEMENT_IN_PAYROLL')
        const stmt2AfterRefusal = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
          const header = await client.query<{ status: string }>(
            `SELECT status::text AS status FROM public.commission_payouts
              WHERE tenant_id = $1 AND id = $2`,
            [tenantId, stmt2Id],
          )
          const glRows = await client.query<{ count: number }>(
            `SELECT count(*)::int AS count FROM public.gl_entries
              WHERE tenant_id = $1 AND voucher_type = 'commission_payout' AND voucher_id = $2`,
            [tenantId, stmt2Id],
          )
          return {
            status: header.rows[0]?.status ?? '',
            glRows: glRows.rows[0]?.count ?? 0,
          }
        })
        expect(stmt2AfterRefusal).toEqual({ status: 'approved', glRows: 0 })

        const slipDetailRead = await apiJson(
          ownerPage,
          'GET',
          `${baseURL}/api/salary-slips/${selfSlipId}`,
          allowedOrigins,
          egressAudit,
        )
        expect(slipDetailRead.status, JSON.stringify(slipDetailRead.json)).toBe(200)
        expect(slipDetailRead.headers['cache-control']).toBe('private, no-store')
        const slipDetail = asRecord(slipDetailRead.json, 'salarySlip.detail')
        const slipEvidence = asRecord(slipDetail.evidence, 'salarySlip.evidence')
        expect(slipEvidence.currency).toBe('KWD')
        const slipStartDate = asString(slipDetail.startDate, 'salarySlip.startDate')
        const slipEndDate = asString(slipDetail.endDate, 'salarySlip.endDate')
        expect(slipStartDate).toBe(dates.prevMonthStart)
        expect(slipEndDate).toBe(dates.prevMonthEnd)
        const slipBaseRaw = asString(slipDetail.baseSalary, 'salarySlip.baseSalary')
        const slipGrossRaw = asString(slipDetail.grossPay, 'salarySlip.grossPay')
        const slipNetRaw = asString(slipDetail.netPay, 'salarySlip.netPay')
        const slipCommissionRaw = asString(
          slipDetail.commissionAmount,
          'salarySlip.commissionAmount',
        )
        expect(toMinorKwd(slipBaseRaw)).toBe(EXPECTED_SELF_BASE_MINOR)
        expect(toMinorKwd(slipGrossRaw)).toBe(EXPECTED_SELF_GROSS_MINOR)
        expect(toMinorKwd(slipNetRaw)).toBe(EXPECTED_SELF_NET_MINOR)
        expect(toMinorKwd(slipCommissionRaw)).toBe(EXPECTED_SELF_COMMISSION_MINOR)
        expect(formatDisplayKwd(slipBaseRaw)).toBe(EXPECTED_SELF_BASE_DISPLAY)
        expect(formatDisplayKwd(slipGrossRaw)).toBe(EXPECTED_SELF_GROSS_DISPLAY)
        expect(formatDisplayKwd(slipNetRaw)).toBe(EXPECTED_SELF_NET_DISPLAY)
        expect(formatDisplayKwd(slipCommissionRaw)).toBe(EXPECTED_SELF_COMMISSION_DISPLAY)

        const cashierSlipRead = await apiJson(
          ownerPage,
          'GET',
          `${baseURL}/api/salary-slips/${cashierSlipId}`,
          allowedOrigins,
          egressAudit,
        )
        expect(cashierSlipRead.status, JSON.stringify(cashierSlipRead.json)).toBe(200)
        const cashierSlipDetail = asRecord(cashierSlipRead.json, 'cashierSlip.detail')
        expect(formatDisplayKwd(asString(cashierSlipDetail.netPay, 'cashierSlip.netPay'))).toBe(
          EXPECTED_CASHIER_NET_DISPLAY,
        )
        expect(
          formatDisplayKwd(
            asString(cashierSlipDetail.commissionAmount, 'cashierSlip.commissionAmount'),
          ),
        ).toBe(EXPECTED_CASHIER_COMMISSION_DISPLAY)
        const cashierEvidence = asRecord(cashierSlipDetail.evidence, 'cashierSlip.evidence')
        const cashierCommissions = asRecord(
          cashierEvidence.commissions,
          'cashierSlip.evidence.commissions',
        )
        expect(
          asArray(cashierCommissions.editions, 'cashierSlip.commissions.editions'),
        ).toHaveLength(0)
        const cashierExcluded = asArray(
          cashierCommissions.excluded,
          'cashierSlip.commissions.excluded',
        ).map((entry) => asRecord(entry, 'cashierSlip.commissions.excludedRow'))
        const carryExclusion = cashierExcluded.find(
          (entry) => asString(entry.payoutId, 'cashierSlip.excluded.payoutId') === carryStmtId,
        )
        expect(carryExclusion).toMatchObject({
          payoutId: carryStmtId,
          reason: 'CARRY_FORWARD',
          status: 'approved',
          disposition: 'carry_forward',
          totalAmount: '-1.000',
        })

        await ownerPage.goto(`${baseURL}/c/${slug}/hr/salary-slips/${selfSlipId}`, {
          waitUntil: 'domcontentloaded',
        })
        const hrSlipRoot = ownerPage.locator('div.p-5 > div')
        await expect(hrSlipRoot).toHaveCount(1)
        await expect(ownerPage.getByRole('heading', { level: 1 })).toHaveText(selfSlipNo, {
          timeout: 30_000,
        })
        const hrSlipSummary = hrSlipRoot.locator(':scope > div.grid')
        await expect(hrSlipSummary).toHaveCount(1)
        const hrSlipCards = hrSlipSummary.locator(':scope > div')
        await expect(hrSlipCards).toHaveCount(4)
        await expect(hrSlipCards.nth(0).locator('bdi')).toHaveText(EXPECTED_SELF_BASE_DISPLAY)
        await expect(hrSlipCards.nth(1).locator('bdi')).toHaveText(EXPECTED_SELF_GROSS_DISPLAY)
        await expect(hrSlipCards.nth(2).locator('bdi')).toHaveText(
          EXPECTED_PAYROLL_DEDUCTIONS_DISPLAY,
        )
        await expect(hrSlipCards.nth(3).locator('bdi')).toHaveText(EXPECTED_SELF_NET_DISPLAY)
        const hrSlipPeriodText =
          layout.locale === 'ar'
            ? `من ${dates.prevMonthStart} إلى ${dates.prevMonthEnd}`
            : `${dates.prevMonthStart} to ${dates.prevMonthEnd}`
        // Match the full localized period range so 032 salonPosting voucher numbers
        // (e.g. PR-YYYY-MM-01) or processingDay <bdi> values never collide with prevMonthStart.
        const hrSlipPeriodBdi = hrSlipRoot.locator('bdi').filter({
          hasText: hrSlipPeriodText,
        })
        await expect(hrSlipPeriodBdi).toHaveCount(1)
        await expect(hrSlipPeriodBdi).toHaveText(hrSlipPeriodText)
        const hrCommissionRow = hrSlipRoot.locator('table tbody tr').filter({
          has: ownerPage.locator('td bdi', { hasText: /^COMM$/ }),
        })
        await expect(hrCommissionRow).toHaveCount(1)
        await expect(hrCommissionRow.locator('td').nth(1).locator('bdi')).toHaveText('COMM')
        await expect(hrCommissionRow.locator('td').nth(3).locator('bdi')).toHaveText(
          EXPECTED_SELF_COMMISSION_DISPLAY,
        )
        await expect(hrSlipRoot.locator('table').first().locator('tfoot bdi')).toHaveText(
          EXPECTED_SELF_GROSS_DISPLAY,
        )
        await auditViewport(
          ownerPage,
          {
            station: 'salon-4.12',
            screen: 'hr-salary-slip-detail',
            role: 'owner',
            layout,
            touchPolicy: 'constitution-v',
            currency: 'KWD',
            rootSelector: 'div.p-5 > div',
            noMonetaryValuesOnScreen: true,
            noDatesOnScreen: true,
            expectedDates: [dates.prevMonthStart, dates.prevMonthEnd],
            minExpectedCurrencyMatches: 0,
            minExpectedControls: 1,
            keyboard: { maxTabs: 12, minExpectedTabStops: 2 },
            screenshotPath: testInfo.outputPath(
              `salon-item22-${layout.key}-hr-salary-slip-detail.png`,
            ),
            redactSelectors: [],
            noExtraScreenPii: true,
            timeZone: TIMEZONE_KUWAIT,
            tables: [
              {
                name: 'salary-slip-earnings',
                selector: 'div.p-5 > div table',
                expectedHeaderCount: 4,
                containerSelector: 'div.overflow-x-auto',
              },
            ],
          },
          measured,
          layoutMeasurements,
        )

        await selfPage.setViewportSize({ width: layout.width, height: layout.height })
        await selfPage.goto(`${baseURL}/c/${slug}/my/salary-slips/${selfSlipId}`, {
          waitUntil: 'domcontentloaded',
        })
        const mySlipRoot = selfPage.locator('div.p-5 > div')
        await expect(mySlipRoot).toHaveCount(1)
        await expect(selfPage.getByRole('heading', { level: 1 })).toHaveText(selfSlipNo, {
          timeout: 30_000,
        })
        const mySlipMeta = mySlipRoot.locator('dl').first()
        const mySlipMetaRows = mySlipMeta.locator(':scope > div')
        await expect(mySlipMetaRows).toHaveCount(3)
        await expect(mySlipMetaRows.nth(0).locator('dd bdi').nth(0)).toHaveText(
          `${dates.prevMonthStart} – ${dates.prevMonthEnd}`,
        )
        await expect(mySlipMetaRows.nth(1).locator('dd bdi').nth(1)).toHaveText('KWD')
        await expect(mySlipMetaRows.nth(2).locator('dd bdi')).toHaveText(
          EXPECTED_SELF_BASE_DISPLAY,
        )
        const myCommissionRow = mySlipRoot.locator('table tbody tr').filter({
          has: selfPage.locator('td bdi', { hasText: /^COMM$/ }),
        })
        await expect(myCommissionRow).toHaveCount(1)
        await expect(myCommissionRow.locator('td').nth(1).locator('bdi')).toHaveText('COMM')
        await expect(myCommissionRow.locator('td').nth(2).locator('bdi')).toHaveText(
          EXPECTED_SELF_COMMISSION_DISPLAY,
        )
        await expect(mySlipRoot.locator('table').first().locator('tfoot bdi')).toHaveText(
          EXPECTED_SELF_GROSS_DISPLAY,
        )
        await expect(mySlipRoot.locator('table').nth(1).locator('tfoot bdi')).toHaveText(
          EXPECTED_PAYROLL_DEDUCTIONS_DISPLAY,
        )
        await expect(mySlipRoot.locator('span.text-2xl bdi')).toHaveText(
          EXPECTED_SELF_NET_DISPLAY,
        )
        await auditViewport(
          selfPage,
          {
            station: 'salon-4.12',
            screen: 'my-salary-slip-detail',
            role: 'self',
            layout,
            touchPolicy: 'constitution-v',
            currency: 'KWD',
            rootSelector: 'div.p-5 > div',
            noMonetaryValuesOnScreen: true,
            noDatesOnScreen: true,
            expectedDates: [dates.prevMonthStart, dates.prevMonthEnd],
            minExpectedCurrencyMatches: 0,
            minExpectedControls: 1,
            keyboard: { maxTabs: 12, minExpectedTabStops: 2 },
            screenshotPath: testInfo.outputPath(
              `salon-item22-${layout.key}-my-salary-slip-detail.png`,
            ),
            redactSelectors: [],
            noExtraScreenPii: true,
            timeZone: TIMEZONE_KUWAIT,
            tables: [
              {
                name: 'my-salary-slip-earnings',
                selector: 'div.p-5 > div table',
                expectedHeaderCount: 3,
                containerSelector: 'div.overflow-x-auto',
              },
            ],
          },
          measured,
          layoutMeasurements,
        )

        let ownerArPdf: BinaryDownloadResult | null = null
        let ownerEnPdf: BinaryDownloadResult | null = null
        let selfArPdf: BinaryDownloadResult | null = null
        let selfEnPdf: BinaryDownloadResult | null = null
        for (const locale of ['ar', 'en'] as const) {
          const ownerPdf = await downloadBinaryViaRequest(
            ownerPage.request,
            `${baseURL}/api/salary-slips/${selfSlipId}/pdf?locale=${locale}`,
            allowedOrigins,
            egressAudit,
          )
          expectPayslipPdf(ownerPdf, locale, selfSlipNo, `owner ${locale}`)
          const selfPdf = await downloadBinaryViaRequest(
            selfPage.request,
            `${baseURL}/api/my/salary-slips/${selfSlipId}/pdf?locale=${locale}`,
            allowedOrigins,
            egressAudit,
          )
          expectPayslipPdf(selfPdf, locale, selfSlipNo, `self ${locale}`)
          if (locale === 'ar') {
            ownerArPdf = ownerPdf
            selfArPdf = selfPdf
          } else {
            ownerEnPdf = ownerPdf
            selfEnPdf = selfPdf
          }
        }
        if (!ownerArPdf || !ownerEnPdf || !selfArPdf || !selfEnPdf) {
          throw new Error('Both Arabic and English payslip PDFs must be downloaded for each actor.')
        }
        expect(Buffer.compare(ownerArPdf.buffer, ownerEnPdf.buffer)).not.toBe(0)
        expect(Buffer.compare(selfArPdf.buffer, selfEnPdf.buffer)).not.toBe(0)

        for (const deniedActor of [company.personas.viewer, company.personas.reception]) {
          await withActorPage({
            browser,
            baseURL,
            allowedOrigins,
            audit: egressAudit,
            tenantSlug: slug,
            tenantId,
            actor: deniedActor,
            locale: layout.locale,
            run: async (deniedPage) => {
              const result = await downloadBinaryViaRequest(
                deniedPage.request,
                `${baseURL}/api/salary-slips/${selfSlipId}/pdf?locale=en`,
                allowedOrigins,
                egressAudit,
              )
              expect(result.status, deniedActor.key).toBe(403)
              expect(result.buffer.includes(Buffer.from('%PDF-'))).toBe(false)
              expect(result.headers['content-type'] ?? '').not.toContain('application/pdf')
            },
          })
        }
        await withActorPage({
          browser,
          baseURL,
          allowedOrigins,
          audit: egressAudit,
          tenantSlug: slug,
          tenantId,
          actor: company.personas.cashier,
          locale: layout.locale,
          run: async (deniedPage) => {
            const result = await downloadBinaryViaRequest(
              deniedPage.request,
              `${baseURL}/api/my/salary-slips/${selfSlipId}/pdf?locale=en`,
              allowedOrigins,
              egressAudit,
            )
            expect([403, 404]).toContain(result.status)
            expect(result.buffer.includes(Buffer.from('%PDF-'))).toBe(false)
            expect(result.headers['content-type'] ?? '').not.toContain('application/pdf')
          },
        })

        // ------------------------------------------------------------------
        // 4.13: Staff document upload, physical R2 proof, reminders, renewal,
        // download, audit and removal.
        // ------------------------------------------------------------------
        const syntheticAccountId = randomUUID()
        accountId = syntheticAccountId
        const syntheticAccountEmail = `t108-owner-${syntheticAccountId.slice(0, 8)}@${slug}.e2e.test`
        const ownerPasswordHash = await readOwnerPasswordHash(poolHandle.pool, tenantId, owner.id)
        await insertSyntheticAccount(poolHandle.pool, {
          id: syntheticAccountId,
          email: syntheticAccountEmail,
          passwordHash: ownerPasswordHash,
          fullName: 'T108 Owner Account',
        })
        await insertAccountTenantMembership(poolHandle.pool, tenantId, syntheticAccountId)

        const documentPdf = syntheticPdf('t108-document')
        const expiryTwentyDays = civilDateInTz(TIMEZONE_KUWAIT, 20)
        const upload = await uploadStaffDocumentApi(
          ownerPage.request,
          baseURL,
          self.id,
          {
            documentType: 'residence_permit',
            expiresOn: expiryTwentyDays,
            file: { name: 'permit.pdf', mimeType: 'application/pdf', buffer: documentPdf },
          },
          allowedOrigins,
          egressAudit,
        )
        expect(upload.status).toBe(201)
        const uploadBody = asRecord(upload.json, 'staff.upload')
        expect(uploadBody.operation).toBe('created')
        const uploadedDocument = asRecord(uploadBody.document, 'staff.upload.document')
        const firstDocId = asString(uploadedDocument.id, 'staff.firstDocId')
        expect(uploadedDocument.expiresOn).toBe(expiryTwentyDays)

        const firstObjectKey = `private/staff-documents/${tenantId}/${firstDocId}.pdf`
        const objectsAfterUpload = await mock.objects()
        expect(
          objectsAfterUpload.objects.find((entry) => entry.key === firstObjectKey),
        ).toEqual({
          bucket: PRIVATE_BUCKET,
          key: firstObjectKey,
          size: documentPdf.length,
        })

        await linkUserToAccount(poolHandle.pool, tenantId, owner.id, syntheticAccountId)
        const cronResponse = await isolatedApiRequest(
          ownerPage.request,
          'POST',
          `${baseURL}/api/cron/staff-document-expiry`,
          allowedOrigins,
          egressAudit,
          { headers: { Authorization: `Bearer ${cronSecret}` } },
        )
        expect(cronResponse.status()).toBe(200)
        const cronBody = asRecord(await cronResponse.json(), 'staff.cron')
        expect(cronBody.success).toBe(true)
        expect(
          asNumber(cronBody.notificationsCreated, 'staff.cron.notificationsCreated'),
        ).toBeGreaterThanOrEqual(1)

        const reminderRows = await readReminderRowsForDocument(
          poolHandle.pool,
          tenantId,
          firstDocId,
        )
        expect(reminderRows.map((row) => row.thresholdDays)).toEqual([30])
        expect(reminderRows[0]).toMatchObject({
          messageKey: 'staff.documents.expiryReminder',
          messageParams: { thresholdDays: '30' },
          recipientUserId: owner.id,
          recipientAccountId: syntheticAccountId,
        })
        const reminderNotificationIds = reminderRows.map((row) => row.notificationId)
        const notificationsAfterCron = await readAccountNotificationRows(
          poolHandle.pool,
          syntheticAccountId,
        )
        expect(
          notificationsAfterCron.filter((row) => reminderNotificationIds.includes(row.id)),
        ).toHaveLength(1)
        expect(
          notificationsAfterCron.find((row) => row.id === reminderNotificationIds[0]),
        ).toMatchObject({
          type: 'staff_document_expiry',
          title: 'staff.documents.expiryReminder.title',
          message: 'staff.documents.expiryReminder.message',
        })

        const renewedDocumentPdf = syntheticPdf('t108-document-renewed')
        const renewedExpiry = civilDateInTz(TIMEZONE_KUWAIT, 200)
        const renewal = await uploadStaffDocumentApi(
          ownerPage.request,
          baseURL,
          self.id,
          {
            documentType: 'residence_permit',
            expiresOn: renewedExpiry,
            file: { name: 'permit.pdf', mimeType: 'application/pdf', buffer: renewedDocumentPdf },
            expectedDocumentId: firstDocId,
            confirmReplacement: true,
          },
          allowedOrigins,
          egressAudit,
        )
        expect(renewal.status).toBe(200)
        const renewalBody = asRecord(renewal.json, 'staff.renewal')
        expect(renewalBody.operation).toBe('replaced')
        const renewedDocument = asRecord(renewalBody.document, 'staff.renewal.document')
        const renewedDocId = asString(renewedDocument.id, 'staff.renewedDocId')
        expect(renewedDocId).not.toBe(firstDocId)
        expect(renewedDocument.expiresOn).toBe(renewedExpiry)

        const renewedObjectKey = `private/staff-documents/${tenantId}/${renewedDocId}.pdf`
        const staffAfterRenewal = await withTenantClient(
          poolHandle.pool,
          tenantId,
          async (client) => {
            const oldRes = await client.query<{ id: string }>(
              `SELECT id FROM public.staff_documents WHERE tenant_id = $1 AND id = $2`,
              [tenantId, firstDocId],
            )
            const newRes = await client.query<{
              object_key: string
              file_size: number
              expires_on: string
            }>(
              `SELECT object_key, file_size, expires_on::text AS expires_on
                 FROM public.staff_documents
                WHERE tenant_id = $1 AND id = $2 AND user_id = $3`,
              [tenantId, renewedDocId, self.id],
            )
            const oldRemRes = await client.query<{ count: number }>(
              `SELECT count(*)::int AS count FROM public.staff_document_reminders
                WHERE tenant_id = $1 AND document_id = $2`,
              [tenantId, firstDocId],
            )
            const newRemRes = await client.query<{ count: number }>(
              `SELECT count(*)::int AS count FROM public.staff_document_reminders
                WHERE tenant_id = $1 AND document_id = $2`,
              [tenantId, renewedDocId],
            )
            return {
              oldCount: oldRes.rows.length,
              newRow: newRes.rows[0] ?? null,
              oldReminderCount: oldRemRes.rows[0]?.count ?? 0,
              newReminderCount: newRemRes.rows[0]?.count ?? 0,
            }
          },
        )
        expect(staffAfterRenewal.oldCount).toBe(0)
        expect(staffAfterRenewal.newRow).toEqual({
          object_key: renewedObjectKey,
          file_size: renewedDocumentPdf.length,
          expires_on: renewedExpiry,
        })
        expect(staffAfterRenewal.oldReminderCount).toBe(0)
        expect(staffAfterRenewal.newReminderCount).toBe(0)

        const objectsAfterRenewal = await mock.objects()
        expect(objectsAfterRenewal.objects.some((entry) => entry.key === firstObjectKey)).toBe(false)
        expect(
          objectsAfterRenewal.objects.find((entry) => entry.key === renewedObjectKey),
        ).toEqual({
          bucket: PRIVATE_BUCKET,
          key: renewedObjectKey,
          size: renewedDocumentPdf.length,
        })
        const notificationsAfterRenewal = await readAccountNotificationRows(
          poolHandle.pool,
          syntheticAccountId,
        )
        expect(
          notificationsAfterRenewal.some((row) => reminderNotificationIds.includes(row.id)),
        ).toBe(false)

        const renewedDownload = await downloadBinaryViaRequest(
          ownerPage.request,
          `${baseURL}/api/hr/staff-documents/${self.id}/${renewedDocId}/download`,
          allowedOrigins,
          egressAudit,
        )
        expect(renewedDownload.status).toBe(200)
        expect(renewedDownload.headers['cache-control']).toBe('private, no-store')
        expect(renewedDownload.headers['x-content-type-options']).toBe('nosniff')
        expect((renewedDownload.headers['content-disposition'] ?? '').toLowerCase()).toContain(
          'attachment',
        )
        expect((renewedDownload.headers['content-disposition'] ?? '').toLowerCase()).toContain('.pdf')
        expect(Buffer.compare(renewedDownload.buffer, renewedDocumentPdf)).toBe(0)

        await ownerPage.goto(`${baseURL}/c/${slug}/hr/staff-documents`, {
          waitUntil: 'domcontentloaded',
        })
        await expect(staffFileRoot(ownerPage)).toBeVisible({ timeout: 30_000 })
        const staffSection = await waitForStaffFileSelection(ownerPage, self.id, self.fullName)
        await expect(staffSection.locator('article dl dd').first()).toBeVisible({
          timeout: 30_000,
        })
        await auditViewport(
          ownerPage,
          {
            station: 'salon-4.13',
            screen: 'staff-file',
            role: 'owner',
            layout,
            touchPolicy: 'constitution-v',
            currency: 'KWD',
            rootSelector: '[data-testid="staff-file"]',
            noMonetaryValuesOnScreen: true,
            dateSelectors: ['[data-testid="staff-file"] article dl dd:not(:last-child)'],
            expectedDates: [renewedExpiry],
            minExpectedControls: 4,
            keyboard: { maxTabs: 14, minExpectedTabStops: 2 },
            screenshotPath: testInfo.outputPath(
              `salon-item22-${layout.key}-staff-file.png`,
            ),
            redactSelectors: [],
            noExtraScreenPii: true,
            timeZone: TIMEZONE_KUWAIT,
          },
          measured,
          layoutMeasurements,
        )

        const storageBeforeRemoval = await readFileStorageBytes(poolHandle.pool, tenantId)
        const removeResponse = await apiJson(
          ownerPage,
          'DELETE',
          `${baseURL}/api/hr/staff-documents/${self.id}/${renewedDocId}`,
          allowedOrigins,
          egressAudit,
          { data: { confirm: true } },
        )
        expect(removeResponse.status).toBe(204)
        const storageAfterRemoval = await readFileStorageBytes(poolHandle.pool, tenantId)
        expect(storageAfterRemoval).toBe(storageBeforeRemoval - renewedDocumentPdf.length)
        const objectsAfterRemoval = await mock.objects()
        expect(objectsAfterRemoval.objects.some((entry) => entry.key === renewedObjectKey)).toBe(false)
        const staffAfterRemoval = await withTenantClient(
          poolHandle.pool,
          tenantId,
          async (client) => {
            const docs = await client.query<{ count: number }>(
              `SELECT count(*)::int AS count FROM public.staff_documents
                WHERE tenant_id = $1 AND user_id = $2`,
              [tenantId, self.id],
            )
            const reminders = await client.query<{ count: number }>(
              `SELECT count(*)::int AS count FROM public.staff_document_reminders
                WHERE tenant_id = $1`,
              [tenantId],
            )
            return {
              docs: docs.rows[0]?.count ?? 0,
              reminders: reminders.rows[0]?.count ?? 0,
            }
          },
        )
        expect(staffAfterRemoval).toEqual({ docs: 0, reminders: 0 })

        // ------------------------------------------------------------------
        // Reconciliation: every GL voucher balanced, activity logged, control
        // company unchanged and zero external egress.
        // ------------------------------------------------------------------
        const reconciliation = await withTenantClient(
          poolHandle.pool,
          tenantId,
          async (client) => {
            const glGroups = await client.query<{
              voucher_type: string
              voucher_id: string | null
              debit: string
              credit: string
            }>(
              `SELECT voucher_type, voucher_id,
                      COALESCE(SUM(debit), 0)::text AS debit,
                      COALESCE(SUM(credit), 0)::text AS credit
                 FROM public.gl_entries
                WHERE tenant_id = $1
                GROUP BY voucher_type, voucher_id
                ORDER BY voucher_type, voucher_id`,
              [tenantId],
            )
            const activity = await client.query<{ count: number }>(
              `SELECT count(*)::int AS count FROM public.activity_logs WHERE tenant_id = $1`,
              [tenantId],
            )
            return {
              glGroups: glGroups.rows,
              activityCount: activity.rows[0]?.count ?? 0,
            }
          },
        )
        expect(reconciliation.glGroups.length).toBeGreaterThan(0)
        for (const group of reconciliation.glGroups) {
          expect(
            toMinorKwd(group.debit),
            `GL voucher ${group.voucher_type}:${group.voucher_id ?? 'null'}`,
          ).toBe(toMinorKwd(group.credit))
        }
        expect(reconciliation.activityCount).toBeGreaterThan(0)

        await assertControlCompanyUnchanged(poolHandle.pool, controlBefore)
        assertZeroExternalEgress(egressAudit)
        expect(measured.map((record) => record.screen).sort()).toEqual(
          [...REQUIRED_ITEM22_SCREENS].sort(),
        )

        layoutSummaries.push({
          layoutKey: layout.key,
          locale: layout.locale,
          width: layout.width,
          screens: measured.map((record) => ({
            screen: record.screen,
            status: record.status,
            hasScreenshot: typeof record.screenshotPath === 'string' && record.screenshotPath !== '',
          })),
          glVoucherCount: reconciliation.glGroups.length,
          activityLogCount: reconciliation.activityCount,
          controlCompanyUnchanged: true,
          zeroExternalEgress: true,
          keyFigures: {
            serviceSale: '8.000',
            serviceDeposit: '2.000',
            serviceCommission: '0.800',
            serviceReturnCommission: '-0.400',
            statementEdition1: '5.000',
            statementEdition2: '2.500',
            loyaltyEarnedPoints: 100,
            loyaltyRedeemPoints: 10,
            loyaltyFinalPoints: 189,
            giftCardInitial: '10.000',
            giftCardRedeemed: '2.000',
            giftCardBalance: '8.000',
            fr012CreditUsed: '9.000',
            fr012Balance: '6.000',
            fr013CreditUsed: '2.000',
            fr013Overpayment: '0.236',
            fr013Balance: '3.236',
            payrollCommissionPayment: '2.500',
          },
        })
      } finally {
        await closeActorSession(ownerSession)
        await closeActorSession(managerSession)
        await closeActorSession(selfSession)
        if (activeShift !== null && dataset !== null) {
          await closeShift(poolHandle.pool, dataset.companyA.id, activeShift.openingId).catch(
            () => undefined,
          )
          activeShift = null
        }
        try {
          if (dataset !== null) {
            await teardownSalonClosureDataset(poolHandle, dataset)
          }
        } finally {
          try {
            if (accountId !== null && dataset !== null) {
              await cleanupSyntheticAccount(
                poolHandle.pool,
                dataset.companyA.id,
                dataset.companyA.personas.owner.id,
                accountId,
              )
            }
          } finally {
            await poolHandle.end()
          }
        }
      }
    })
  }

  test('Item 22 viewport matrix completeness & sanitized closure evidence', async ({
    browserName: _browserName,
  }, testInfo) => {
    test.setTimeout(60_000)
    const baselineSha = resolveBaselineSha()
    expect(baselineSha).toMatch(/^[0-9a-f]{40}$/)
    expect(layoutSummaries).toHaveLength(SALON_CLOSURE_LAYOUTS.length)
    const completeness = evaluateViewportMatrixCompleteness(
      layoutMeasurements,
      REQUIRED_ITEM22_SCREENS,
      { requireScreenshots: true },
    )
    expect(completeness, JSON.stringify(completeness)).toEqual({
      complete: true,
      missingByScreen: {},
      nonPassingByScreen: {},
      conflictingByScreen: {},
      missingScreenshotsByScreen: {},
    })
    expect(layoutMeasurements).toHaveLength(
      SALON_CLOSURE_LAYOUTS.length * REQUIRED_ITEM22_SCREENS.length,
    )
    for (const record of layoutMeasurements) {
      expect(record.status).toBe('passed')
      expect(typeof record.screenshotPath).toBe('string')
      expect((record.screenshotPath ?? '').length).toBeGreaterThan(0)
      expect(record.screenshotPath ?? '').toContain('salon-item22-')
      expect(record.locale).toMatch(/^(?:ar|en)$/)
      expect(record.width).toBeGreaterThanOrEqual(390)
    }

    const evidencePath = testInfo.outputPath('salon-phase4-item22-evidence.json')
    const bundle: ClosureEvidenceBundle & {
      readonly summaries: readonly Record<string, unknown>[]
    } = {
      baselineSha,
      viewports: layoutMeasurements,
      generatedAt: new Date().toISOString(),
      summaries: layoutSummaries,
    }
    const writtenPath = writeSanitizedClosureEvidence(bundle, evidencePath)
    const written = JSON.parse(readFileSync(writtenPath, 'utf8')) as JsonObject
    expect(written.baselineSha).toBe(baselineSha)
    expect(asArray(written.viewports, 'evidence.viewports')).toHaveLength(
      SALON_CLOSURE_LAYOUTS.length * REQUIRED_ITEM22_SCREENS.length,
    )
    expect(asArray(written.summaries, 'evidence.summaries')).toHaveLength(
      SALON_CLOSURE_LAYOUTS.length,
    )
    const serialized = JSON.stringify(written)
    expect(serialized).not.toMatch(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)
    expect(serialized).not.toMatch(/Bearer\s+[A-Za-z0-9._\-+/=]{8,}/i)
    expect(serialized).not.toContain('%PDF-')
  })
})
