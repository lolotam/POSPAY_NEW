/** @jest-environment node */
/**
 * Reproducible delivery quotation performance harness (spec 020 AC-098, SC-014; T090).
 *
 * Uses the real POST /api/restaurant-orders/delivery-quote handler on an isolated
 * migrated PGlite instance with exactly 100 active areas and 365 dated calendar
 * exceptions on branch A1. Ordinary Jest CI runs a small correctness smoke check
 * with no timing threshold. Set POSPAY_RUN_DELIVERY_QUOTE_PERF=1 to run the full
 * sequential measurement (10 warm-ups + 100 measured requests across all 100 active
 * areas) and print safe aggregate metrics for PM review.
 */
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import {
  DELIVERY_FIXTURE_MONEY,
  seedRestaurantDeliveryFixture,
  type FixtureRole,
} from '@/lib/db/test-support/restaurant-delivery-fixture'
import { authWithCompany } from '@/lib/auth'
import { normalizeDeliveryAreaName } from '@/lib/pos/delivery/coverage'
import type { DeliveryDayHours, DeliveryQuotation } from '@/lib/pos/delivery/types'

let pg: PGlite

jest.mock('@/lib/db/pool', () => {
  function pool() {
    const clients = pgliteAsPool(pg)
    return {
      ...clients,
      query: async (q: string, v?: unknown[]) => (await clients.connect()).query(q, v),
    }
  }
  return { getSharedPool: pool, getTenantPool: pool, closeSharedPool: jest.fn() }
})
jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(async (session: { user: { id: string } }) => session.user.id),
}))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: jest.fn(async () => null) }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), broadcastChange: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn(), logWarning: jest.fn() }))

import { POST as quoteDelivery } from '@/app/api/restaurant-orders/delivery-quote/route'

const PERF_ENV_FLAG = 'POSPAY_RUN_DELIVERY_QUOTE_PERF'
const RUN_FULL_PERF = process.env[PERF_ENV_FLAG] === '1'

const OPEN_NOW = new Date('2026-12-20T12:00:00.000Z') // Sunday 15:00 Asia/Kuwait
const OPEN_LOCAL_DATE = '2026-12-20'
const EXCEPTION_START_DATE = '2026-12-21'
const EXCEPTION_END_DATE = '2027-12-20'
const TARGET_ACTIVE_AREAS = 100
const TARGET_CALENDAR_EXCEPTIONS = 365
const WARMUP_REQUESTS = 10
const MEASURED_REQUESTS = 100
const TARGET_P95_MS = 500
const ELIGIBLE_FILS = 6000 // 4 x 1.250 Hummus + 1 x 1.000 Fattoush

type RouteSession = Record<string, unknown>

interface BenchArea {
  id: string
  nameEn: string
  fee: string
  minimumOrder: string | null
  freeDeliveryFrom: string | null
  expectedAmountDue: string
}

interface TimingSummary {
  sampleCount: number
  minMs: number
  medianMs: number
  p95Ms: number
  maxMs: number
  withinTargetCount: number
}

const oldRole = process.env.DATABASE_APP_ROLE
let f: Awaited<ReturnType<typeof seedRestaurantDeliveryFixture>>
let activeAreas: BenchArea[] = []

function formatKwdFils(fils: number): string {
  const whole = Math.floor(fils / 1000)
  const fraction = String(fils % 1000).padStart(3, '0')
  return `${whole}.${fraction}`
}

function isoDateAtOffset(startIsoDate: string, dayOffset: number): string {
  const [year, month, day] = startIsoDate.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day + dayOffset)).toISOString().slice(0, 10)
}

function exceptionHoursForOffset(dayOffset: number): DeliveryDayHours {
  if (dayOffset % 10 === 0) return { mode: 'closed' }
  if (dayOffset % 10 === 5) return { mode: 'all_day' }
  return { mode: 'periods', periods: [{ open: '10:00', close: '22:00' }] }
}

function sessionFor(user: FixtureRole, tenantId: string, tenantSlug: string): RouteSession {
  return {
    user: {
      id: user.id,
      role: user.role,
      customRoleId: null,
      businessType: 'restaurant',
      mode: 'company',
      isOwner: user.role === 'owner',
      tenantId,
      tenantSlug,
      name: user.name,
      email: user.email,
    },
  }
}

function signIn(session: RouteSession | null) {
  ;(authWithCompany as jest.Mock).mockResolvedValue(session)
}

function cashierA() {
  return sessionFor(f.cashierA, f.a.tenantId, f.a.slug)
}

function fakeClock(now: Date) {
  jest.useFakeTimers({
    now: now.getTime(),
    advanceTimers: true,
    doNotFake: [
      'hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate',
      'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout',
    ],
  })
}

function quoteRequest(body: unknown) {
  return new NextRequest('http://localhost/api/restaurant-orders/delivery-quote', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function quotePayloadForArea(area: BenchArea) {
  return {
    posOpeningEntryId: f.a1.openingEntryId,
    destination: {
      areaId: area.id,
      areaName: null,
      address: 'Block 2, Street 4',
      phone: '00123456',
      notes: null,
    },
    items: [
      { itemId: f.a1.items.hummus.id, quantity: DELIVERY_FIXTURE_MONEY.basketHummusQuantity },
      { itemId: f.a1.items.fattoush.id, quantity: DELIVERY_FIXTURE_MONEY.basketFattoushQuantity },
    ],
  }
}

async function postQuoteTimed(body: unknown): Promise<{
  response: Response
  quotation: DeliveryQuotation
  elapsedMs: number
}> {
  const startedAtNs = process.hrtime.bigint()
  const response = await quoteDelivery(quoteRequest(body))
  const quotation = (await response.json()) as DeliveryQuotation
  const elapsedMs = Number(process.hrtime.bigint() - startedAtNs) / 1_000_000
  return { response, quotation, elapsedMs }
}

function assertValidPricedQuote(
  response: Response,
  quotation: DeliveryQuotation,
  area: BenchArea,
) {
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toBe('private, no-store')
  expect(quotation).toMatchObject({
    outcome: 'ELIGIBLE',
    code: null,
    policyMode: 'governed',
    policyRevision: 3,
    currency: DELIVERY_FIXTURE_MONEY.currency,
    timeZone: f.timezone,
    eligibleAmount: DELIVERY_FIXTURE_MONEY.eligibleAmount,
    minimum: area.minimumOrder,
    shortfall: null,
    baseFee: area.fee,
    freeDeliveryFrom: area.freeDeliveryFrom,
    ordinaryFee: area.fee,
    deliveryFee: area.fee,
    amountDue: area.expectedAmountDue,
    cutoffLocal: '22:30',
    closingLocal: '23:00',
    areaId: area.id,
    interval: {
      localDate: OPEN_LOCAL_DATE,
      openLocal: '10:00',
      closeLocal: '23:00',
      cutoffLocal: '22:30',
    },
    exceptions: [],
  })
  expect(quotation.quoteFingerprint).toMatch(/^[a-f0-9]{64}$/)
}

async function assertScaleCounts() {
  const areaCount = await pg.query<{ count: number }>(
    `select count(*)::int as count
       from restaurant_delivery_areas
      where tenant_id = $1 and branch_id = $2 and is_active = true`,
    [f.a1.tenantId, f.a1.branchId],
  )
  const exceptionStats = await pg.query<{
    count: number
    distinct_dates: number
    min_date: string
    max_date: string
  }>(
    `select count(*)::int as count,
            count(distinct local_date)::int as distinct_dates,
            min(local_date)::text as min_date,
            max(local_date)::text as max_date
       from restaurant_delivery_calendar_exceptions
      where tenant_id = $1 and branch_id = $2`,
    [f.a1.tenantId, f.a1.branchId],
  )
  const policyState = await pg.query<{ is_active: boolean; revision: number }>(
    `select is_active, revision
       from restaurant_delivery_policies
      where tenant_id = $1 and branch_id = $2`,
    [f.a1.tenantId, f.a1.branchId],
  )

  expect(areaCount.rows[0]?.count).toBe(TARGET_ACTIVE_AREAS)
  expect(exceptionStats.rows[0]).toEqual({
    count: TARGET_CALENDAR_EXCEPTIONS,
    distinct_dates: TARGET_CALENDAR_EXCEPTIONS,
    min_date: EXCEPTION_START_DATE,
    max_date: EXCEPTION_END_DATE,
  })
  expect(policyState.rows[0]).toEqual({ is_active: true, revision: 3 })
}

async function seedAdditionalActiveAreas(): Promise<BenchArea[]> {
  const baseArea = f.areas.a1Active
  if (!baseArea) throw new Error('Expected active fixture area on branch A1')

  const expectedDueByNameEn = new Map<string, string>()
  const placeholders: string[] = []
  const values: unknown[] = []

  // Fixture A1 already seeds 1 active area (Salmiya); add 99 more to reach exactly 100.
  for (let i = 2; i <= TARGET_ACTIVE_AREAS; i += 1) {
    const suffix = String(i).padStart(3, '0')
    const nameAr = `منطقة التوصيل ${suffix}`
    const nameEn = `Perf Area ${suffix}`
    const feeFils = 500 + ((i - 1) % 6) * 250
    const fee = formatKwdFils(feeFils)
    const minimumOrder = DELIVERY_FIXTURE_MONEY.activeMinimum
    const freeDeliveryFrom = DELIVERY_FIXTURE_MONEY.activeFreeFrom
    expectedDueByNameEn.set(nameEn, formatKwdFils(ELIGIBLE_FILS + feeFils))

    const base = values.length
    placeholders.push(
      `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9}, true, $${base + 10}::timestamptz)`,
    )
    values.push(
      f.a1.tenantId,
      f.a1.branchId,
      nameAr,
      nameEn,
      normalizeDeliveryAreaName(nameAr),
      normalizeDeliveryAreaName(nameEn),
      fee,
      minimumOrder,
      freeDeliveryFrom,
      f.fixedAt,
    )
  }

  const inserted = await pg.query<{
    id: string
    name_en: string
    fee: string
    minimum_order: string | null
    free_delivery_from: string | null
  }>(
    `insert into restaurant_delivery_areas
       (tenant_id, branch_id, name_ar, name_en, normalized_name_ar, normalized_name_en,
        fee, minimum_order, free_delivery_from, is_active, updated_at)
     values ${placeholders.join(', ')}
     returning id, name_en, fee, minimum_order, free_delivery_from`,
    values,
  )

  const seeded: BenchArea[] = [
    {
      id: baseArea.id,
      nameEn: baseArea.nameEn,
      fee: baseArea.fee,
      minimumOrder: baseArea.minimumOrder,
      freeDeliveryFrom: baseArea.freeDeliveryFrom,
      expectedAmountDue: DELIVERY_FIXTURE_MONEY.amountDue,
    },
    ...inserted.rows.map((row) => {
      const expectedAmountDue = expectedDueByNameEn.get(row.name_en)
      if (!expectedAmountDue) {
        throw new Error(`Missing expected amountDue for seeded area: ${row.name_en}`)
      }
      return {
        id: row.id,
        nameEn: row.name_en,
        fee: row.fee,
        minimumOrder: row.minimum_order,
        freeDeliveryFrom: row.free_delivery_from,
        expectedAmountDue,
      }
    }),
  ]

  seeded.sort((left, right) => left.nameEn.localeCompare(right.nameEn) || left.id.localeCompare(right.id))
  return seeded
}

async function seedAdditionalCalendarExceptions() {
  const placeholders: string[] = []
  const values: unknown[] = []

  // Fixture A1 already seeds 2026-12-31 (closed); add the remaining 364 dates inside [2026-12-21, 2027-12-20].
  for (let offset = 0; offset < TARGET_CALENDAR_EXCEPTIONS; offset += 1) {
    const localDate = isoDateAtOffset(EXCEPTION_START_DATE, offset)
    if (localDate === DELIVERY_FIXTURE_MONEY.closedLocalDate) continue

    const base = values.length
    placeholders.push(`($${base + 1}, $${base + 2}, $${base + 3}::date, $${base + 4}::jsonb, $${base + 5}::timestamptz)`)
    values.push(
      f.a1.tenantId,
      f.a1.branchId,
      localDate,
      JSON.stringify(exceptionHoursForOffset(offset)),
      f.fixedAt,
    )
  }

  const expectedInserted = TARGET_CALENDAR_EXCEPTIONS - 1
  if (placeholders.length !== expectedInserted) {
    throw new Error(`Expected ${expectedInserted} additional calendar exceptions, built ${placeholders.length}`)
  }

  await pg.query(
    `insert into restaurant_delivery_calendar_exceptions
       (tenant_id, branch_id, local_date, hours, updated_at)
     values ${placeholders.join(', ')}`,
    values,
  )
}

function nearestRankPercentile(sorted: readonly number[], percentile: number): number {
  const rank = Math.ceil((percentile * sorted.length) / 100)
  const index = Math.min(sorted.length - 1, Math.max(0, rank - 1))
  return sorted[index]
}

function summarizeTimings(samplesMs: readonly number[]): TimingSummary {
  const sorted = [...samplesMs].sort((left, right) => left - right)
  const n = sorted.length
  const mid = Math.floor(n / 2)
  const medianMs = n % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid]
  return {
    sampleCount: n,
    minMs: sorted[0],
    medianMs,
    p95Ms: nearestRankPercentile(sorted, 95),
    maxMs: sorted[n - 1],
    withinTargetCount: sorted.filter((ms) => ms <= TARGET_P95_MS).length,
  }
}

function roundMs(value: number): number {
  return Math.round(value * 1000) / 1000
}

beforeAll(async () => {
  pg = await createMigratedPglite()
  f = await seedRestaurantDeliveryFixture(pg)
  activeAreas = await seedAdditionalActiveAreas()
  await seedAdditionalCalendarExceptions()
  await assertScaleCounts()
  process.env.DATABASE_APP_ROLE = 'app_user'
}, 120000)

afterAll(async () => {
  if (oldRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = oldRole
  await pg?.close()
})

beforeEach(() => {
  jest.clearAllMocks()
  fakeClock(OPEN_NOW)
})

afterEach(() => {
  jest.useRealTimers()
  jest.restoreAllMocks()
})

const fullPerfTest = RUN_FULL_PERF ? it : it.skip

describe('delivery quotation performance harness (AC-098, T090)', () => {
  it('smoke-checks valid priced quotes with 100 active areas and 365 dated exceptions', async () => {
    await assertScaleCounts()
    expect(activeAreas).toHaveLength(TARGET_ACTIVE_AREAS)

    signIn(cashierA())
    for (const index of [0, 49, 99]) {
      const area = activeAreas[index]
      const { response, quotation } = await postQuoteTimed(quotePayloadForArea(area))
      assertValidPricedQuote(response, quotation, area)
    }
  }, 30000)

  fullPerfTest(
    `measures ${WARMUP_REQUESTS} warm-ups and ${MEASURED_REQUESTS} sequential quotes when ${PERF_ENV_FLAG}=1`,
    async () => {
      await assertScaleCounts()
      expect(activeAreas).toHaveLength(TARGET_ACTIVE_AREAS)

      signIn(cashierA())

      // Warm-up requests are excluded from reported latency metrics.
      for (let i = 0; i < WARMUP_REQUESTS; i += 1) {
        const area = activeAreas[(i * 11) % activeAreas.length]
        const { response, quotation } = await postQuoteTimed(quotePayloadForArea(area))
        assertValidPricedQuote(response, quotation, area)
      }

      const samplesMs: number[] = []
      const requestedAreaIndices = new Set<number>()

      // gcd(37, 100) = 1: deterministically covers all 100 active areas once.
      for (let i = 0; i < MEASURED_REQUESTS; i += 1) {
        const areaIndex = (i * 37) % activeAreas.length
        const area = activeAreas[areaIndex]
        const { response, quotation, elapsedMs } = await postQuoteTimed(quotePayloadForArea(area))
        samplesMs.push(elapsedMs)
        requestedAreaIndices.add(areaIndex)
        assertValidPricedQuote(response, quotation, area)
      }

      const summary = summarizeTimings(samplesMs)
      expect(requestedAreaIndices.size).toBe(TARGET_ACTIVE_AREAS)
      expect(summary.sampleCount).toBe(MEASURED_REQUESTS)
      for (const ms of samplesMs) {
        expect(Number.isFinite(ms)).toBe(true)
        expect(ms).toBeGreaterThanOrEqual(0)
      }
      expect(summary.minMs).toBeLessThanOrEqual(summary.medianMs)
      expect(summary.medianMs).toBeLessThanOrEqual(summary.p95Ms)
      expect(summary.p95Ms).toBeLessThanOrEqual(summary.maxMs)
      expect(summary.withinTargetCount).toBeGreaterThanOrEqual(0)
      expect(summary.withinTargetCount).toBeLessThanOrEqual(MEASURED_REQUESTS)

      // Safe aggregate metrics only; PM owns interpreting the 500 ms target.
      process.stdout.write(
        `[delivery-quote-perf] ${JSON.stringify({
          mode: 'pglite-in-process',
          concurrency: 1,
          activeAreas: TARGET_ACTIVE_AREAS,
          calendarExceptions: TARGET_CALENDAR_EXCEPTIONS,
          warmupRequests: WARMUP_REQUESTS,
          measuredRequests: MEASURED_REQUESTS,
          uniqueAreasRequested: requestedAreaIndices.size,
          targetMs: TARGET_P95_MS,
          minMs: roundMs(summary.minMs),
          medianMs: roundMs(summary.medianMs),
          p95Ms: roundMs(summary.p95Ms),
          maxMs: roundMs(summary.maxMs),
          within500msCount: summary.withinTargetCount,
          meetsP95Target: summary.p95Ms <= TARGET_P95_MS,
        })}\n`,
      )
    },
    300000,
  )
})
