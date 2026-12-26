import { randomBytes, randomUUID } from 'node:crypto'
import bcrypt from 'bcryptjs'
import type { APIResponse, Browser, Locator, Page } from '@playwright/test'
import type pg from 'pg'
import {
  assertClosureRuntimeReady,
  getClosurePaymentSecretsKey,
} from '../../salon-closure.config'
import {
  assertProviderMocksReady,
  buildMyfatoorahDisputeWebhook,
  buildMyfatoorahSignedWebhook,
  buildPaymentConnectionAad,
  buildTapSignedChargeWebhook,
  buildTapSignedRefundWebhook,
  buildUpaymentsSignedWebhook,
  CLOSURE_PROVIDER_NAMES,
  configureProviderMock,
  encryptClosurePaymentSecret,
  postSignedProviderWebhook,
  readProviderMockTraffic,
  readProviderSmsMockTraffic,
  resetProviderMocks,
  runClosureDepositWorkOnce,
  type ClosureProviderName,
  type SignedWebhookEnvelope,
} from './provider-mocks'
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
  test,
  type EgressAuditLog,
  type SalonClosureDataset,
  type SalonPersonaAccount,
  type ValidatedClosurePool,
} from './fixtures'
import {
  auditSalonViewportSurface,
  evaluateViewportMatrixCompleteness,
  maskAmountShapeForDiagnostic,
  resolveBaselineSha,
  validateLangTagForLocale,
  writeSanitizedClosureEvidence,
  type ClosureLayout,
  type TouchTargetPolicy,
  type ViewportMeasurementRecord,
} from './layout'

/**
 * Salon Phase 4 PR 7b — T030: `CASE-01`..`CASE-18` service deposit & waitlist
 * closure suite built on the isolated PR #422 closure harness.
 *
 * All 9 order conflicts from `run-order.json` are explicitly resolved and
 * exported in `SALON_411_CONFLICT_RESOLUTIONS`. Every date is computed
 * dynamically relative to `Asia/Kuwait` so the spec never expires.
 */

export const SALON_411_TOUCH_POLICY: TouchTargetPolicy = 'deposit-4.11'

// Shared POS Daily Summary is wrapped in ListPageLayout, which enforces >= 44px
// below xl (390/820/1024px) and compact desktop controls at 1440px
// (src/components/layout/ListPageLayout.tsx:65,75,110,127,155,180 and
// src/app/c/[slug]/pos/daily-summary/page.tsx:342,351,618). Per
// specs/033-salon-phase4-e2e-closure/contracts/closure-contracts.md:17, the
// 4.11 Deposit Movements <section> itself is read-only (0 interactive controls,
// asserted in CASE-18), while both interactive 4.11 deposit screens keep
// SALON_411_TOUCH_POLICY (>= 44x44px at all 4 widths including 1440px).
export const DAILY_SUMMARY_TOUCH_POLICY: TouchTargetPolicy = {
  kind: 'custom',
  appliesAtWidths: [390, 820, 1024],
  minPx: 44,
}

export const SALON_411_CONFLICT_RESOLUTIONS = {
  'CONFLICT-SHIFT-TIMING-NO-SHIFT':
    'CASE-06 runs first with shiftId=null (zero open shifts for reception in East branch); all subsequent reception shifts open and close sequentially one at a time.',
  'CONFLICT-APPT-REUSE-06':
    'CASE-06-CASH and CASE-06-CARD both target dedicated APPT-J6-1 and fail with zero financial effect, zero deposit events, and zero drawer movement.',
  'CONFLICT-SHIFT-CASH-04-05':
    'CASE-05-CASH uses its own dedicated shift (20.000 -> 22.000 KWD). STEP-07 (CASE-04 collections) uses a SEPARATE dedicated shift (20.000 -> 34.000 KWD) collecting 2.000 + 12.000 = 14.000 KWD.',
  'CONFLICT-ORDER-08-09':
    'Strict causal sequence: CASE-08 checkout (SALE-J8-001: 2.000 deposit + 6.000 cash = 8.000) -> CASE-09 commission check (0.800 at 10% on full 8.000 + idempotent replay) -> CASE-08 partial return (4.000 restoring 1.000 deposit + 3.000 cash).',
  'CONFLICT-SLOT-1000-PERFORMER':
    'CASE-12, CASE-13, CASE-10, CASE-11-REFUND, and CASE-11-CREDIT each receive distinct performer instances and non-overlapping time slots on futureDay.',
  'CONFLICT-SLOT-1600-PERFORMER':
    'CASE-14-1559 and CASE-14-1600 each receive distinct performer instances and non-overlapping slots on futureDay.',
  'CONFLICT-DEP-REUSE-15':
    'CASE-15-REM-LOW-DRAWER runs strictly before CASE-15-REM-RETRY on the same adjusted deposit: 1.000 drawer fails with DEPOSIT_DRAWER_SHORT, then 20.000 drawer pays 1.500 once -> 18.500.',
  'CONFLICT-APPT-REUSE-16':
    'viewer, other-branch, and reception edit denials precede the manager exception edit on APPT-J16-001; payServiceDepositRefunds revocation for CASE-16-REVOKED-RETRY runs strictly LAST after all earlier reception steps.',
  'CONFLICT-CASE-18-REUSE':
    'CASE-18 provisions a fresh independent dataset via harness.seed() for each of the 8 (locale, width) pairs in SALON_CLOSURE_LAYOUTS — zero cross-layout mutation reuse.',
} as const

export type Salon411ConflictId = keyof typeof SALON_411_CONFLICT_RESOLUTIONS

const STATION_ID = 'salon-4.11'
const DRAFT_SCREEN_ID = 'service-appointments-draft'
const SCREEN_ID = 'service-appointments'
const DAILY_SUMMARY_SCREEN_ID = 'pos-daily-summary'
const CURRENCY_KWD = 'KWD'
const TIMEZONE_KUWAIT = 'Asia/Kuwait'
const WAITLIST_SERVICE_60M_PRICE = '12.000'
const SERVICE_40M_12_PRICE = '12.000'
const SERVICE_40M_8_PRICE = '8.000'
const BUFFER_MINUTES = 10
const COMMISSION_BPS_10_PCT = 1000
const KUWAIT_OFFSET_MINUTES = 180

interface ShiftHandle {
  readonly openingId: string
  readonly profileId: string
  readonly branchId: string
  readonly userId: string
  readonly openingCash: string
}

interface DepositRoleAccounts {
  readonly receptionRoleId: string
  readonly reception: SalonPersonaAccount
  readonly manager: SalonPersonaAccount
  readonly otherBranchReception: SalonPersonaAccount
  readonly cashier: SalonPersonaAccount
  readonly performers: readonly SalonPersonaAccount[]
}

interface DepositSeedContext {
  readonly fiscalYearId: string
  readonly cardModeId: string
  readonly service60Id: string
  readonly service40Price12Id: string
  readonly service40Price8Id: string
  readonly customers: {
    readonly wl1: string
    readonly wl2: string
    readonly wl3: string
    readonly wlBusy: string
    readonly j6: string
    readonly j5Card: string
    readonly j5Cash: string
    readonly j4Zero: string
    readonly j4Two: string
    readonly j4Full: string
    readonly j4Over: string
    readonly j7: string
    readonly j8: string
    readonly j12: string
    readonly j13: string
    readonly j10: string
    readonly j11Refund: string
    readonly j11Credit: string
    readonly j14Early: string
    readonly j14AtStart: string
    readonly j15Over: string
    readonly j15Rem: string
    readonly j16: string
  }
  readonly actors: DepositRoleAccounts
  readonly futureDay: string
  readonly todayKuwait: string
  readonly currentYear: number
}

interface JsonRecord {
  readonly [key: string]: unknown
}

function asRecord(value: unknown): JsonRecord {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    return value as JsonRecord
  }
  throw new Error('Expected JSON object response payload.')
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

function asArray(value: unknown, label: string): readonly unknown[] {
  if (!Array.isArray(value)) {
    throw new Error(`Expected array for "${label}".`)
  }
  return value
}

function kuwaitDateParts(date: Date): { readonly year: number; readonly month: number; readonly day: number } {
  const formatted = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIMEZONE_KUWAIT,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date)
  const [yearStr, monthStr, dayStr] = formatted.split('-')
  return {
    year: Number(yearStr),
    month: Number(monthStr),
    day: Number(dayStr),
  }
}

function kuwaitDateOffset(daysAhead: number): string {
  const { year, month, day } = kuwaitDateParts(new Date())
  const utc = new Date(Date.UTC(year, month - 1, day + daysAhead))
  return utc.toISOString().slice(0, 10)
}

function kuwaitInstantIso(civilDate: string, hhmm: string): string {
  const [y, m, d] = civilDate.split('-').map(Number)
  const [hh, mm] = hhmm.split(':').map(Number)
  return new Date(Date.UTC(y, m - 1, d, hh, mm, 0) - KUWAIT_OFFSET_MINUTES * 60_000).toISOString()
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

async function seedDepositContext(
  pool: pg.Pool,
  dataset: SalonClosureDataset,
): Promise<DepositSeedContext> {
  const company = dataset.companyA
  const todayKuwait = kuwaitDateOffset(0)
  const futureDay = kuwaitDateOffset(2)
  const currentYear = Number(todayKuwait.slice(0, 4))
  const password = randomBytes(18).toString('base64url')
  const passwordHash = await bcrypt.hash(password, 10)
  const emailDomain = `${company.slug}.t030.e2e.test`

  const fiscalYearId = randomUUID()
  const cardModeId = randomUUID()
  const service60Id = randomUUID()
  const service40Price12Id = randomUUID()
  const service40Price8Id = randomUUID()
  const receptionRoleId = randomUUID()
  const managerRoleId = randomUUID()
  const cashierRoleId = randomUUID()
  const commissionPlanId = randomUUID()

  const customerIds = {
    wl1: randomUUID(),
    wl2: randomUUID(),
    wl3: randomUUID(),
    wlBusy: randomUUID(),
    j6: randomUUID(),
    j5Card: randomUUID(),
    j5Cash: randomUUID(),
    j4Zero: randomUUID(),
    j4Two: randomUUID(),
    j4Full: randomUUID(),
    j4Over: randomUUID(),
    j7: randomUUID(),
    j8: randomUUID(),
    j12: randomUUID(),
    j13: randomUUID(),
    j10: randomUUID(),
    j11Refund: randomUUID(),
    j11Credit: randomUUID(),
    j14Early: randomUUID(),
    j14AtStart: randomUUID(),
    j15Over: randomUUID(),
    j15Rem: randomUUID(),
    j16: randomUUID(),
  }

  const makeActor = (
    key: SalonPersonaAccount['key'],
    tag: string,
    fullName: string,
    role: SalonPersonaAccount['role'],
    branchId: string,
  ): SalonPersonaAccount => ({
    key,
    id: randomUUID(),
    email: `${tag}@${emailDomain}`,
    fullName,
    role,
    accessMode: 'scoped',
    branchId,
    password,
  })

  const reception = makeActor('reception', 'op-a-reception', 'OP-A-RECEPTION', 'pos_user', company.branches.east.id)
  const manager = makeActor('branchManager', 'op-a-manager', 'OP-A-MANAGER', 'manager', company.branches.east.id)
  const otherBranchReception = makeActor(
    'westCashier',
    'op-a-reception-hawally',
    'OP-A-RECEPTION-HAWALLY',
    'pos_user',
    company.branches.west.id,
  )
  const cashier = makeActor('cashier', 'op-a-cashier', 'OP-A-CASHIER', 'cashier', company.branches.east.id)

  const performers: SalonPersonaAccount[] = Array.from({ length: 8 }, (_, index) =>
    makeActor(
      'self',
      `op-a-performer-${index + 1}`,
      `OP-A-PERFORMER-${index + 1}`,
      'technician',
      company.branches.east.id,
    ),
  )

  const commissionRule = {
    base: { enabled: true, calc: { kind: 'PCT' as const, bps: COMMISSION_BPS_10_PCT } },
    tiers: { enabled: false },
    package_sale: { enabled: false },
    commissionableLines: 'both' as const,
  }

  await withTenantClient(pool, company.id, async (client) => {
    // 1. Dynamic current-year open fiscal year linked to accounting_settings.
    await client.query(
      `INSERT INTO public.fiscal_years (id, tenant_id, name, start_date, end_date, is_closed)
       VALUES ($1, $2, $3, $4::date, $5::date, false)`,
      [
        fiscalYearId,
        company.id,
        `FY-${currentYear}-${currentYear + 1}`,
        `${currentYear}-01-01`,
        `${currentYear + 1}-12-31`,
      ],
    )
    await client.query(
      `UPDATE public.accounting_settings
       SET current_fiscal_year_id = $2,
           default_cash_account_id = $3,
           default_bank_account_id = $4,
           default_receivable_account_id = $5,
           default_advance_received_account_id = $6,
           default_income_account_id = $7,
           auto_post_sales = true
       WHERE tenant_id = $1`,
      [
        company.id,
        fiscalYearId,
        company.accounts.cashId,
        company.accounts.bankId,
        company.accounts.receivableId,
        company.accounts.advanceReceivedId,
        company.accounts.incomeId,
      ],
    )

    // 2. Ensure `card` mode_of_payment exists alongside cash/bank_transfer/wamd.
    await client.query(
      `INSERT INTO public.modes_of_payment (id, tenant_id, name, type, method_key, default_account_id, is_enabled, sort_order)
       VALUES ($1, $2, 'Card', 'bank', 'card', $3, true, 4)
       ON CONFLICT (tenant_id, method_key) WHERE method_key IS NOT NULL DO NOTHING`,
      [cardModeId, company.id, company.accounts.bankId],
    )

    // 3. Services (60m + 40m at 12.000 KWD and 40m at 8.000 KWD) + explicit 10m buffers.
    await client.query(
      `INSERT INTO public.items (
        id, tenant_id, name, selling_price, cost_price, kind, duration_minutes,
        track_stock, track_batches, track_serial_numbers, is_active
      ) VALUES
        ($1, $4, 'SVC-60-12', $5, '0.000', 'service', 50, false, false, false, true),
        ($2, $4, 'SVC-40-12', $6, '0.000', 'service', 30, false, false, false, true),
        ($3, $4, 'SVC-40-08', $7, '0.000', 'service', 30, false, false, false, true)`,
      [
        service60Id,
        service40Price12Id,
        service40Price8Id,
        company.id,
        WAITLIST_SERVICE_60M_PRICE,
        SERVICE_40M_12_PRICE,
        SERVICE_40M_8_PRICE,
      ],
    )
    for (const itemId of [service60Id, service40Price12Id, service40Price8Id]) {
      await client.query(
        `INSERT INTO public.service_booking_buffers (tenant_id, item_id, updated_by, buffer_minutes, version)
         VALUES ($1, $2, $3, $4, 1)`,
        [company.id, itemId, company.personas.owner.id, BUFFER_MINUTES],
      )
    }

    // 4. Dedicated custom roles (leaving base fixture personas untouched for verifyDenials).
    await client.query(
      `INSERT INTO public.custom_roles (id, tenant_id, name, slug, base_role, is_active, created_by)
       VALUES
         ($1, $4, 'Salon T030 Reception', $5, 'pos_user', true, $8),
         ($2, $4, 'Salon T030 Manager', $6, 'manager', true, $8),
         ($3, $4, 'Salon T030 Cashier', $7, 'cashier', true, $8)`,
      [
        receptionRoleId,
        managerRoleId,
        cashierRoleId,
        company.id,
        `t030-rec-${receptionRoleId.slice(0, 8)}`,
        `t030-mgr-${managerRoleId.slice(0, 8)}`,
        `t030-csh-${cashierRoleId.slice(0, 8)}`,
        company.personas.owner.id,
      ],
    )

    const roleGrants: ReadonlyArray<{ readonly roleId: string; readonly permissions: readonly string[] }> = [
      {
        roleId: receptionRoleId,
        permissions: [
          'manageServiceAppointments',
          'collectServiceDeposits',
          'payServiceDepositRefunds',
          'managePOS',
          'createSales',
        ],
      },
      {
        roleId: managerRoleId,
        permissions: [
          'manageServiceAppointments',
          'collectServiceDeposits',
          'payServiceDepositRefunds',
          'approveServiceDepositExceptions',
          'createSales',
          'processReturns',
          'managePOS',
          'viewActivityLogs',
        ],
      },
      {
        roleId: cashierRoleId,
        permissions: [
          'manageServiceAppointments',
          'collectServiceDeposits',
          'payServiceDepositRefunds',
          'createSales',
          'processReturns',
          'managePOS',
        ],
      },
    ]

    for (const grant of roleGrants) {
      for (const permissionKey of grant.permissions) {
        await client.query(
          `INSERT INTO public.role_permission_overrides (tenant_id, role, custom_role_id, permission_key, is_granted, updated_by)
           VALUES ($1, NULL, $2, $3, true, $4)`,
          [company.id, grant.roleId, permissionKey, company.personas.owner.id],
        )
      }
    }

    // Explicitly ensure reception does NOT hold approveServiceDepositExceptions.
    await client.query(
      `INSERT INTO public.role_permission_overrides (tenant_id, role, custom_role_id, permission_key, is_granted, updated_by)
       VALUES ($1, NULL, $2, 'approveServiceDepositExceptions', false, $3)`,
      [company.id, receptionRoleId, company.personas.owner.id],
    )

    const insertUser = async (
      actor: SalonPersonaAccount,
      customRoleId: string | null,
      createProfile: boolean,
      employeeCode: string,
    ): Promise<void> => {
      await client.query(
        `INSERT INTO public.users (id, tenant_id, email, password_hash, full_name, role, custom_role_id, access_mode, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'scoped', true)`,
        [actor.id, company.id, actor.email, passwordHash, actor.fullName, actor.role, customRoleId],
      )
      await client.query(
        `INSERT INTO public.user_scopes (id, tenant_id, user_id, activity_id, branch_id, created_by)
         VALUES ($1, $2, $3, NULL, $4, $5)`,
        [randomUUID(), company.id, actor.id, actor.branchId, company.personas.owner.id],
      )
      if (createProfile) {
        await client.query(
          `INSERT INTO public.employee_profiles (
            id, tenant_id, user_id, employee_code, employment_type, employment_status, base_salary, salary_frequency
          ) VALUES ($1, $2, $3, $4, 'full_time', 'active', '1000.000', 'monthly')`,
          [randomUUID(), company.id, actor.id, employeeCode],
        )
      }
    }

    await insertUser(reception, receptionRoleId, true, 'T030-REC')
    await insertUser(manager, managerRoleId, true, 'T030-MGR')
    await insertUser(otherBranchReception, receptionRoleId, true, 'T030-REC-W')
    await insertUser(cashier, cashierRoleId, true, 'T030-CSH')

    // Assign East register profile to T030 actors (never pre-opening shifts before CASE-06).
    for (const actor of [reception, manager, cashier]) {
      await client.query(
        `INSERT INTO public.pos_profile_users (id, tenant_id, pos_profile_id, user_id, is_default)
         VALUES ($1, $2, $3, $4, true)
         ON CONFLICT (pos_profile_id, user_id) DO NOTHING`,
        [randomUUID(), company.id, company.pos.eastProfileId, actor.id],
      )
    }

    // 5. Commission plan (10% = 1000 bps) and active shifts for all 8 dedicated performers.
    await client.query(
      `INSERT INTO public.commission_plans (id, tenant_id, name, plan, is_active, created_by)
       VALUES ($1, $2, $3, $4::jsonb, true, $5)`,
      [
        commissionPlanId,
        company.id,
        `T030 10pct ${commissionPlanId.slice(0, 6)}`,
        JSON.stringify(commissionRule),
        company.personas.owner.id,
      ],
    )

    for (let i = 0; i < performers.length; i += 1) {
      const perf = performers[i]
      await insertUser(perf, null, true, `T030-PERF-${i + 1}`)
      await client.query(
        `INSERT INTO public.commission_plan_versions (
          id, tenant_id, plan_id, user_id, version, effective_from, whole_period, plan, created_by
        ) VALUES ($1, $2, $3, $4, 1, $5::date, false, $6::jsonb, $7)`,
        [
          randomUUID(),
          company.id,
          commissionPlanId,
          perf.id,
          `${currentYear}-01-01`,
          JSON.stringify(commissionRule),
          company.personas.owner.id,
        ],
      )

      const definitionId = randomUUID()
      await client.query(
        `INSERT INTO public.attendance_shift_definitions (
          id, tenant_id, branch_id, name, start_time, end_time, retired, version, updated_by
        ) VALUES ($1, $2, $3, $4, '08:00', '22:00', false, 1, $5)`,
        [definitionId, company.id, company.branches.east.id, `T030 Shift ${i + 1}`, company.personas.owner.id],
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
          randomUUID(),
          company.id,
          definitionId,
          company.branches.east.id,
          perf.id,
          `T030 Shift ${i + 1}`,
          futureDay,
          TIMEZONE_KUWAIT,
          KUWAIT_OFFSET_MINUTES,
          kuwaitInstantIso(futureDay, '08:00'),
          kuwaitInstantIso(futureDay, '22:00'),
          company.personas.owner.id,
        ],
      )
    }

    // 6. Dedicated synthetic customers (unique phones & emails to prevent waitlist/credit collisions).
    const customerEntries = Object.entries(customerIds) as Array<[keyof typeof customerIds, string]>
    for (let i = 0; i < customerEntries.length; i += 1) {
      const [key, id] = customerEntries[i]
      const phone = `+96551${String(100000 + i).slice(-6)}`
      await client.query(
        `INSERT INTO public.customers (id, tenant_id, name, first_name, last_name, email, phone, mobile_phone, balance)
         VALUES ($1, $2, $3, 'Cust', $4, $5, $6, $6, '0.000')`,
        [id, company.id, `T030-${key}`, key, `${key}@${emailDomain}`, phone],
      )
    }
  })

  return {
    fiscalYearId,
    cardModeId,
    service60Id,
    service40Price12Id,
    service40Price8Id,
    customers: customerIds,
    actors: {
      receptionRoleId,
      reception,
      manager,
      otherBranchReception,
      cashier,
      performers,
    },
    futureDay,
    todayKuwait,
    currentYear,
  }
}

async function openDedicatedShift(
  pool: pg.Pool,
  dataset: SalonClosureDataset,
  userId: string,
  openingCash: string,
  label: string,
): Promise<ShiftHandle> {
  const company = dataset.companyA
  const openingId = randomUUID()
  await withTenantClient(pool, company.id, async (client) => {
    await client.query(
      `INSERT INTO public.pos_opening_entries (
        id, tenant_id, entry_number, pos_profile_id, user_id, warehouse_id, branch_id, status
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'open')`,
      [
        openingId,
        company.id,
        `T030-${label}-${openingId.slice(0, 4)}`,
        company.pos.eastProfileId,
        userId,
        company.warehouses.eastId,
        company.branches.east.id,
      ],
    )
    await client.query(
      `INSERT INTO public.pos_opening_balances (id, tenant_id, opening_entry_id, payment_method, opening_amount)
       VALUES ($1, $2, $3, 'cash', $4)`,
      [randomUUID(), company.id, openingId, openingCash],
    )
  })
  return {
    openingId,
    profileId: company.pos.eastProfileId,
    branchId: company.branches.east.id,
    userId,
    openingCash,
  }
}

async function closeShift(
  pool: pg.Pool,
  tenantId: string,
  openingId: string,
): Promise<void> {
  await withTenantClient(pool, tenantId, async (client) => {
    await client.query(
      `UPDATE public.pos_opening_entries SET status = 'closed' WHERE tenant_id = $1 AND id = $2`,
      [tenantId, openingId],
    )
  })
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
    // Return payments in public.payments are already stored negative (e.g. -3.000),
    // so sum p.amount with its original sign to avoid double-negating returns.
    const payRes = await client.query<{ net_pay: string }>(
      `SELECT COALESCE(SUM(p.amount), 0)::text AS net_pay
       FROM public.payments p
       JOIN public.sales s ON s.tenant_id = p.tenant_id AND s.id = p.sale_id
       WHERE p.tenant_id = $1 AND s.pos_opening_entry_id = $2 AND p.method = 'cash'`,
      [tenantId, openingId],
    )
    return (
      toMinorKwd(openRes.rows[0]?.opening_amount ?? '0.000') +
      toMinorKwd(depRes.rows[0]?.net_cash ?? '0.000') +
      toMinorKwd(payRes.rows[0]?.net_pay ?? '0.000')
    )
  })
}

async function withActorPage<T>(
  browser: Browser,
  baseURL: string,
  allowedOrigins: readonly string[],
  audit: EgressAuditLog,
  tenantSlug: string,
  tenantId: string,
  actor: SalonPersonaAccount,
  locale: ClosureLayout['locale'],
  run: (page: Page) => Promise<T>,
): Promise<T> {
  const context = await createIsolatedContext(browser, baseURL, allowedOrigins, audit)
  try {
    const page = await context.newPage()
    await loginAsSalonPersona(page, baseURL, tenantSlug, tenantId, actor, locale, allowedOrigins, audit)
    return await run(page)
  } finally {
    await context.close()
  }
}

async function apiJson(
  page: Page,
  method: string,
  url: string,
  allowedOrigins: readonly string[],
  audit: EgressAuditLog,
  options?: { readonly data?: unknown; readonly idempotencyKey?: string },
): Promise<{ readonly response: APIResponse; readonly status: number; readonly json: JsonRecord }> {
  const headers: Record<string, string> = {}
  if (options?.idempotencyKey !== undefined) {
    headers['Idempotency-Key'] = options.idempotencyKey
  }
  const response = await isolatedApiRequest(page.request, method, url, allowedOrigins, audit, {
    ...(options?.data !== undefined ? { data: options.data } : {}),
    ...(Object.keys(headers).length > 0 ? { headers } : {}),
  })
  const status = response.status()
  let parsed: JsonRecord = {}
  try {
    parsed = asRecord(await response.json())
  } catch {
    parsed = {}
  }
  return { response, status, json: parsed }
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
): Promise<{ readonly status: number; readonly json: JsonRecord; readonly previewRevision: string }> {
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
  expect(preview.status, 'preview must succeed').toBe(200)
  const previewRevision = asString(preview.json.previewRevision, 'previewRevision')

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

async function assertZeroFinancialEffect(
  pool: pg.Pool,
  tenantId: string,
  appointmentId: string,
): Promise<void> {
  await withTenantClient(pool, tenantId, async (client) => {
    const depRes = await client.query<{ collected: string; events: number }>(
      `SELECT COALESCE(d.collected, 0)::text AS collected,
              (SELECT count(*)::int FROM public.service_deposit_events e WHERE e.tenant_id = $1 AND e.deposit_id = d.id) AS events
       FROM public.service_deposits d
       WHERE d.tenant_id = $1 AND d.appointment_id = $2`,
      [tenantId, appointmentId],
    )
    const row = depRes.rows[0]
    expect(row?.collected ?? '0.000').toBe('0.000')
    expect(row?.events ?? 0).toBe(0)
  })
}

// Shifts an appointment to a minute-aligned UTC offset relative to clock_timestamp(),
// updating scheduled_date, scheduled_time, starts_at, and blocked_until atomically
// to satisfy service_appointments_clock, _wall, and _interval CHECK constraints.
// Because date_trunc('minute', ...) truncates seconds to 0, offset 0 is always
// <= clock_timestamp() (never strictly future); exact sub-second starts_at === now
// equality is proven by injected-clock PG/unit suites.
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

function readDepositRecord(json: JsonRecord): JsonRecord {
  return asRecord(json.deposit)
}

async function revokeReceptionRefundPermission(
  pool: pg.Pool,
  tenantId: string,
  receptionRoleId: string,
  ownerId: string,
): Promise<void> {
  await withTenantClient(pool, tenantId, async (client) => {
    await client.query(
      `INSERT INTO public.role_permission_overrides (tenant_id, role, custom_role_id, permission_key, is_granted, updated_by)
       VALUES ($1, NULL, $2, 'payServiceDepositRefunds', false, $3)
       ON CONFLICT (tenant_id, custom_role_id, permission_key) WHERE custom_role_id IS NOT NULL
       DO UPDATE SET is_granted = false, updated_at = now()`,
      [tenantId, receptionRoleId, ownerId],
    )
  })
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

test.describe('Salon Phase 4 (4.11 / T030): Service Deposits & Waitlist Closure (CASE-01..CASE-18)', () => {
  test.describe.configure({ mode: 'serial', retries: 0 })

  test('Full reconciled sequence CASE-01..CASE-17 honoring all 9 order conflicts with zero egress and immutable control company', async ({
    browser,
    closureBoundary,
    egressAudit,
    createLayoutHarness,
  }) => {
    test.setTimeout(300_000)
    const baselineSha = resolveBaselineSha()
    expect(baselineSha).toMatch(/^[0-9a-f]{40}$/)
    expect(Object.keys(SALON_411_CONFLICT_RESOLUTIONS)).toHaveLength(9)

    const runtime = assertClosureRuntimeReady(process.env)
    const poolHandle: ValidatedClosurePool = createValidatedClosurePool(runtime)
    const layout = SALON_CLOSURE_LAYOUTS.find((item) => item.key === 'en-1440') ?? SALON_CLOSURE_LAYOUTS[0]
    const harness = createLayoutHarness(layout)
    const dataset = await harness.seed()
    const seed = await seedDepositContext(poolHandle.pool, dataset)
    const controlBefore = await captureControlCompanySnapshot(poolHandle.pool, dataset.companyB.id)
    const baseURL = closureBoundary.baseURL
    const allowedOrigins = closureBoundary.allowedOrigins
    const eastId = dataset.companyA.branches.east.id
    const westId = dataset.companyA.branches.west.id
    const tenantId = dataset.companyA.id
    const slug = dataset.companyA.slug
    const { actors, customers, futureDay } = seed
    const trackedDepositAudit: Array<{ readonly depositId: string; readonly eventId: string; readonly actorId: string; readonly kind: string }> = []
    const recordDepositAudit = (depositId: string, eventId: string, actorId: string, kind: string): void => {
      trackedDepositAudit.push({ depositId, eventId, actorId, kind })
    }

    try {
      // Pre-journey denial gate must pass before any positive mutation runs.
      const denialReceipt = await harness.verifyDenials(dataset)
      assertDenialsVerifiedBeforeJourney(denialReceipt, {
        datasetId: dataset.datasetId,
        layoutKey: layout.key,
      })

      // Probe outbound egress guard fails closed on disallowed URL.
      await withActorPage(browser, baseURL, allowedOrigins, egressAudit, slug, tenantId, actors.reception, 'en', async (page) => {
        const probeBlocked = await probeBlockedExternalEgress(page, egressAudit)
        expect(probeBlocked).toBe(true)
      })

      // =========================================================================
      // STEP-01 — CASE-06 (CASE-06-CASH & CASE-06-CARD): No open shift refusal
      // Conflicts resolved: CONFLICT-SHIFT-TIMING-NO-SHIFT, CONFLICT-APPT-REUSE-06
      // =========================================================================
      await withActorPage(browser, baseURL, allowedOrigins, egressAudit, slug, tenantId, actors.reception, 'en', async (page) => {
        const j6Create = await previewAndCreateBooking(page, baseURL, allowedOrigins, egressAudit, {
          branchId: eastId,
          staffUserId: actors.performers[0].id,
          customerId: customers.j6,
          serviceItemIds: [seed.service40Price12Id],
          scheduledDate: futureDay,
          scheduledTime: '09:00',
          depositAmount: '2.000',
        })
        expect(j6Create.status).toBe(201)
        const apptJ6Id = asString(j6Create.json.id, 'APPT-J6-1.id')
        const apptJ6Version = asNumber(j6Create.json.version, 'APPT-J6-1.version')
        const depJ6Read = await apiJson(page, 'GET', `${baseURL}/api/service-appointments/${apptJ6Id}/deposit`, allowedOrigins, egressAudit)
        expect(depJ6Read.status).toBe(200)
        const depJ6 = readDepositRecord(depJ6Read.json)
        const depJ6Version = asNumber(depJ6.version, 'depJ6.version')

        const fakeOpeningId = randomUUID()
        const cashNoShift = await apiJson(
          page,
          'POST',
          `${baseURL}/api/service-appointments/${apptJ6Id}/deposit/collect`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: {
              method: 'cash',
              amount: '2.000',
              branchId: eastId,
              openingId: fakeOpeningId,
              profileId: dataset.companyA.pos.eastProfileId,
              expectedAppointmentVersion: apptJ6Version,
              expectedDepositVersion: depJ6Version,
            },
          },
        )
        expect(cashNoShift.status).toBe(409)
        expect(cashNoShift.json.code).toBe('DEPOSIT_SHIFT_REQUIRED')

        const cardNoShift = await apiJson(
          page,
          'POST',
          `${baseURL}/api/service-appointments/${apptJ6Id}/deposit/collect`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: {
              method: 'card',
              amount: '2.000',
              branchId: eastId,
              openingId: fakeOpeningId,
              profileId: dataset.companyA.pos.eastProfileId,
              expectedAppointmentVersion: apptJ6Version,
              expectedDepositVersion: depJ6Version,
            },
          },
        )
        expect(cardNoShift.status).toBe(409)
        expect(cardNoShift.json.code).toBe('DEPOSIT_SHIFT_REQUIRED')
        await assertZeroFinancialEffect(poolHandle.pool, tenantId, apptJ6Id)
      })

      // =========================================================================
      // STEP-02/03/04 — CASE-01, CASE-03, CASE-02 (Reconciled Waitlist Sequence)
      // =========================================================================
      await withActorPage(browser, baseURL, allowedOrigins, egressAudit, slug, tenantId, actors.reception, 'en', async (page) => {
        // Occupied 40m slot that will be cancelled to release room for FIFO matching.
        const busy = await previewAndCreateBooking(page, baseURL, allowedOrigins, egressAudit, {
          branchId: eastId,
          staffUserId: actors.performers[1].id,
          customerId: customers.wlBusy,
          serviceItemIds: [seed.service40Price12Id],
          scheduledDate: futureDay,
          scheduledTime: '11:00',
        })
        expect(busy.status).toBe(201)
        const busyId = asString(busy.json.id, 'APPT-J2-BUSY.id')
        const busyVer = asNumber(busy.json.version, 'APPT-J2-BUSY.version')

        // CASE-01: 3 waitlist entries (60m, 40m, 40m) joined in FIFO order.
        const wl1 = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/waitlist`, allowedOrigins, egressAudit, {
          idempotencyKey: randomUUID(),
          data: { branchId: eastId, preferredDate: futureDay, itemId: seed.service60Id, customerId: customers.wl1 },
        })
        expect(wl1.status).toBe(201)
        const wl2 = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/waitlist`, allowedOrigins, egressAudit, {
          idempotencyKey: randomUUID(),
          data: { branchId: eastId, preferredDate: futureDay, itemId: seed.service40Price12Id, customerId: customers.wl2 },
        })
        expect(wl2.status).toBe(201)
        const wl3 = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/waitlist`, allowedOrigins, egressAudit, {
          idempotencyKey: randomUUID(),
          data: { branchId: eastId, preferredDate: futureDay, itemId: seed.service40Price12Id, customerId: customers.wl3 },
        })
        expect(wl3.status).toBe(201)
        const wl2Id = asString(wl2.json.id, 'WL-J1-02.id')
        const wl2Ver = asNumber(wl2.json.version, 'WL-J1-02.version')

        // CASE-03: duplicate same branch -> 200 idempotent existing row.
        const dupSame = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/waitlist`, allowedOrigins, egressAudit, {
          idempotencyKey: randomUUID(),
          data: { branchId: eastId, preferredDate: futureDay, itemId: seed.service40Price12Id, customerId: customers.wl3 },
        })
        expect(dupSame.status).toBe(200)
        expect(dupSame.json.id).toBe(wl3.json.id)

        // CASE-03: cross-branch duplicate -> 409 WAITLIST_CONFLICT with zero branch disclosure.
        await withActorPage(browser, baseURL, allowedOrigins, egressAudit, slug, tenantId, actors.otherBranchReception, 'en', async (westPage) => {
          const dupCross = await apiJson(westPage, 'POST', `${baseURL}/api/service-appointments/waitlist`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: { branchId: westId, preferredDate: futureDay, itemId: seed.service40Price12Id, customerId: customers.wl3 },
          })
          expect(dupCross.status).toBe(409)
          expect(dupCross.json.code).toBe('WAITLIST_CONFLICT')
          expect(JSON.stringify(dupCross.json)).not.toContain(eastId)
          expect(JSON.stringify(dupCross.json)).not.toContain(dataset.companyA.branches.east.name)
        })

        // CASE-02: cancel busy 40m booking -> skip 60m (wl1) -> FIFO match (wl2 before wl3).
        const cancelBusy = await apiJson(
          page,
          'POST',
          `${baseURL}/api/service-appointments/${busyId}/status`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: { action: 'cancel', expectedVersion: busyVer, reason: 'Released slot for waitlist CASE-02' },
          },
        )
        expect(cancelBusy.status).toBe(200)

        const matches = await apiJson(
          page,
          'GET',
          `${baseURL}/api/service-appointments/waitlist/matches?branchId=${eastId}&preferredDate=${futureDay}&staffUserId=${actors.performers[1].id}&scheduledDate=${futureDay}&scheduledTime=11:00&availableMinutes=40`,
          allowedOrigins,
          egressAudit,
        )
        expect(matches.status).toBe(200)
        const matchRows = asArray(matches.json.rows, 'waitlist.matches.rows').map(asRecord)
        expect(matchRows.map((row) => row.id)).toEqual([wl2Id, wl3.json.id])

        // Consent refusal (confirmed != true rejected 400 INVALID_INPUT).
        const promoBooking = asRecord(matchRows[0].booking)
        const noConsent = await apiJson(
          page,
          'POST',
          `${baseURL}/api/service-appointments/waitlist/${wl2Id}/promote`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: { version: wl2Ver, confirmed: false, booking: promoBooking },
          },
        )
        expect(noConsent.status).toBe(400)

        // Stale version refusal -> 409 WAITLIST_CHANGED.
        const stalePromo = await apiJson(
          page,
          'POST',
          `${baseURL}/api/service-appointments/waitlist/${wl2Id}/promote`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: { version: wl2Ver + 5, confirmed: true, booking: promoBooking },
          },
        )
        expect(stalePromo.status).toBe(409)
        expect(stalePromo.json.code).toBe('WAITLIST_CHANGED')

        // Confirmed promotion -> 201 and zero automatic outbound contact jobs created.
        const promoted = await apiJson(
          page,
          'POST',
          `${baseURL}/api/service-appointments/waitlist/${wl2Id}/promote`,
          allowedOrigins,
          egressAudit,
          {
            idempotencyKey: randomUUID(),
            data: { version: wl2Ver, confirmed: true, booking: promoBooking },
          },
        )
        expect(promoted.status).toBe(201)
        expect(promoted.json.state).toBe('booked')
        await withTenantClient(poolHandle.pool, tenantId, async (client) => {
          const workRes = await client.query<{ count: number }>(
            `SELECT count(*)::int AS count FROM public.service_deposit_work WHERE tenant_id = $1 AND waitlist_id IS NOT NULL`,
            [tenantId],
          )
          expect(workRes.rows[0]?.count ?? 0).toBe(0)
        })
      })

      // =========================================================================
      // STEP-05 — CASE-05-CARD: Dedicated card shift (20.000 -> 20.000 KWD)
      // =========================================================================
      const shiftCard = await openDedicatedShift(poolHandle.pool, dataset, actors.reception.id, '20.000', 'J5CARD')
      try {
        await withActorPage(browser, baseURL, allowedOrigins, egressAudit, slug, tenantId, actors.reception, 'en', async (page) => {
          const created = await previewAndCreateBooking(page, baseURL, allowedOrigins, egressAudit, {
            branchId: eastId,
            staffUserId: actors.performers[0].id,
            customerId: customers.j5Card,
            serviceItemIds: [seed.service40Price12Id],
            scheduledDate: futureDay,
            scheduledTime: '10:00',
            depositAmount: '2.000',
          })
          expect(created.status).toBe(201)
          const apptId = asString(created.json.id, 'j5Card.id')
          const read = await apiJson(page, 'GET', `${baseURL}/api/service-appointments/${apptId}/deposit`, allowedOrigins, egressAudit)
          const dep = readDepositRecord(read.json)
          const collected = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${apptId}/deposit/collect`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: {
              method: 'card',
              amount: '2.000',
              branchId: eastId,
              openingId: shiftCard.openingId,
              profileId: shiftCard.profileId,
              expectedAppointmentVersion: asNumber(created.json.version, 'j5Card.ver'),
              expectedDepositVersion: asNumber(dep.version, 'j5Card.depVer'),
            },
          })
          expect(collected.status).toBe(200)
          expect(collected.json.state).toBe('held')
          expect(fromMinorKwd(await computeDrawerCashMinor(poolHandle.pool, tenantId, shiftCard.openingId))).toBe('20.000')
        })
      } finally {
        await closeShift(poolHandle.pool, tenantId, shiftCard.openingId)
      }

      // =========================================================================
      // STEP-06 — CASE-05-CASH: Dedicated cash shift (20.000 -> 22.000 KWD)
      // Conflict resolved: CONFLICT-SHIFT-CASH-04-05
      // =========================================================================
      const shiftCash = await openDedicatedShift(poolHandle.pool, dataset, actors.reception.id, '20.000', 'J5CASH')
      try {
        await withActorPage(browser, baseURL, allowedOrigins, egressAudit, slug, tenantId, actors.reception, 'en', async (page) => {
          const created = await previewAndCreateBooking(page, baseURL, allowedOrigins, egressAudit, {
            branchId: eastId,
            staffUserId: actors.performers[0].id,
            customerId: customers.j5Cash,
            serviceItemIds: [seed.service40Price12Id],
            scheduledDate: futureDay,
            scheduledTime: '11:00',
            depositAmount: '2.000',
          })
          expect(created.status).toBe(201)
          const apptId = asString(created.json.id, 'j5Cash.id')
          const read = await apiJson(page, 'GET', `${baseURL}/api/service-appointments/${apptId}/deposit`, allowedOrigins, egressAudit)
          const dep = readDepositRecord(read.json)
          const collected = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${apptId}/deposit/collect`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: {
              method: 'cash',
              amount: '2.000',
              branchId: eastId,
              openingId: shiftCash.openingId,
              profileId: shiftCash.profileId,
              expectedAppointmentVersion: asNumber(created.json.version, 'j5Cash.ver'),
              expectedDepositVersion: asNumber(dep.version, 'j5Cash.depVer'),
            },
          })
          expect(collected.status).toBe(200)
          expect(fromMinorKwd(await computeDrawerCashMinor(poolHandle.pool, tenantId, shiftCash.openingId))).toBe('22.000')
        })
      } finally {
        await closeShift(poolHandle.pool, tenantId, shiftCash.openingId)
      }

      // =========================================================================
      // STEP-07 — CASE-04 bounds + SEPARATE collection shift (20.000 -> 34.000 KWD)
      // Conflict resolved: CONFLICT-SHIFT-CASH-04-05
      // =========================================================================
      const shiftStep07 = await openDedicatedShift(poolHandle.pool, dataset, actors.reception.id, '20.000', 'STEP07')
      try {
        await withActorPage(browser, baseURL, allowedOrigins, egressAudit, slug, tenantId, actors.reception, 'en', async (page) => {
          const j4Zero = await previewAndCreateBooking(page, baseURL, allowedOrigins, egressAudit, {
            branchId: eastId,
            staffUserId: actors.performers[0].id,
            customerId: customers.j4Zero,
            serviceItemIds: [seed.service40Price12Id],
            scheduledDate: futureDay,
            scheduledTime: '12:00',
            depositAmount: '0.000',
          })
          expect(j4Zero.status).toBe(201)
          const j4ZeroRead = await apiJson(page, 'GET', `${baseURL}/api/service-appointments/${asString(j4Zero.json.id, 'j4Zero.id')}/deposit`, allowedOrigins, egressAudit)
          expect(readDepositRecord(j4ZeroRead.json).state).toBe('zero')

          const j4Two = await previewAndCreateBooking(page, baseURL, allowedOrigins, egressAudit, {
            branchId: eastId,
            staffUserId: actors.performers[0].id,
            customerId: customers.j4Two,
            serviceItemIds: [seed.service40Price12Id],
            scheduledDate: futureDay,
            scheduledTime: '12:45',
            depositAmount: '2.000',
          })
          expect(j4Two.status).toBe(201)
          const j4TwoId = asString(j4Two.json.id, 'j4Two.id')
          const j4TwoRead = await apiJson(page, 'GET', `${baseURL}/api/service-appointments/${j4TwoId}/deposit`, allowedOrigins, egressAudit)
          const j4TwoDep = readDepositRecord(j4TwoRead.json)
          expect(j4TwoDep.state).toBe('awaiting')

          const j4Full = await previewAndCreateBooking(page, baseURL, allowedOrigins, egressAudit, {
            branchId: eastId,
            staffUserId: actors.performers[0].id,
            customerId: customers.j4Full,
            serviceItemIds: [seed.service40Price12Id],
            scheduledDate: futureDay,
            scheduledTime: '13:30',
            depositAmount: '12.000',
          })
          expect(j4Full.status).toBe(201)
          const j4FullId = asString(j4Full.json.id, 'j4Full.id')
          const j4FullRead = await apiJson(page, 'GET', `${baseURL}/api/service-appointments/${j4FullId}/deposit`, allowedOrigins, egressAudit)
          const j4FullDep = readDepositRecord(j4FullRead.json)
          expect(j4FullDep.state).toBe('awaiting')

          const j4Over = await previewAndCreateBooking(page, baseURL, allowedOrigins, egressAudit, {
            branchId: eastId,
            staffUserId: actors.performers[0].id,
            customerId: customers.j4Over,
            serviceItemIds: [seed.service40Price12Id],
            scheduledDate: futureDay,
            scheduledTime: '14:15',
            depositAmount: '12.001',
          })
          expect(j4Over.status).toBe(422)
          expect(j4Over.json.code).toBe('DEPOSIT_QUOTE_CAP')

          // Separate STEP-07 cash collection: 2.000 + 12.000 = 14.000 -> drawer 34.000 KWD.
          const collectTwo = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${j4TwoId}/deposit/collect`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: {
              method: 'cash',
              amount: '2.000',
              branchId: eastId,
              openingId: shiftStep07.openingId,
              profileId: shiftStep07.profileId,
              expectedAppointmentVersion: asNumber(j4Two.json.version, 'j4Two.ver'),
              expectedDepositVersion: asNumber(j4TwoDep.version, 'j4Two.depVer'),
            },
          })
          expect(collectTwo.status).toBe(200)

          const collectFull = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${j4FullId}/deposit/collect`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: {
              method: 'cash',
              amount: '12.000',
              branchId: eastId,
              openingId: shiftStep07.openingId,
              profileId: shiftStep07.profileId,
              expectedAppointmentVersion: asNumber(j4Full.json.version, 'j4Full.ver'),
              expectedDepositVersion: asNumber(j4FullDep.version, 'j4Full.depVer'),
            },
          })
          expect(collectFull.status).toBe(200)
          expect(fromMinorKwd(await computeDrawerCashMinor(poolHandle.pool, tenantId, shiftStep07.openingId))).toBe('34.000')
        })
      } finally {
        await closeShift(poolHandle.pool, tenantId, shiftStep07.openingId)
      }

      // =========================================================================
      // STEP-08 — CASE-07: Idempotent collect (200 -> replay -> 422 changed intent)
      // =========================================================================
      const shiftIdem = await openDedicatedShift(poolHandle.pool, dataset, actors.reception.id, '20.000', 'J7IDEM')
      try {
        await withActorPage(browser, baseURL, allowedOrigins, egressAudit, slug, tenantId, actors.reception, 'en', async (page) => {
          const created = await previewAndCreateBooking(page, baseURL, allowedOrigins, egressAudit, {
            branchId: eastId,
            staffUserId: actors.performers[0].id,
            customerId: customers.j7,
            serviceItemIds: [seed.service40Price12Id],
            scheduledDate: futureDay,
            scheduledTime: '15:00',
            depositAmount: '2.000',
          })
          expect(created.status).toBe(201)
          const apptId = asString(created.json.id, 'j7.id')
          const read = await apiJson(page, 'GET', `${baseURL}/api/service-appointments/${apptId}/deposit`, allowedOrigins, egressAudit)
          const dep = readDepositRecord(read.json)
          const idemKey = randomUUID()
          const body = {
            method: 'cash',
            amount: '2.000',
            branchId: eastId,
            openingId: shiftIdem.openingId,
            profileId: shiftIdem.profileId,
            expectedAppointmentVersion: asNumber(created.json.version, 'j7.ver'),
            expectedDepositVersion: asNumber(dep.version, 'j7.depVer'),
          }

          const first = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${apptId}/deposit/collect`, allowedOrigins, egressAudit, {
            idempotencyKey: idemKey,
            data: body,
          })
          expect(first.status).toBe(200)

          const replay = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${apptId}/deposit/collect`, allowedOrigins, egressAudit, {
            idempotencyKey: idemKey,
            data: body,
          })
          expect(replay.status).toBe(200)
          expect(replay.response.headers()['idempotent-replay']).toBe('true')
          expect(replay.json.eventId).toBe(first.json.eventId)

          const changed = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${apptId}/deposit/collect`, allowedOrigins, egressAudit, {
            idempotencyKey: idemKey,
            data: { ...body, method: 'card' },
          })
          expect(changed.status).toBe(422)
        })
      } finally {
        await closeShift(poolHandle.pool, tenantId, shiftIdem.openingId)
      }

      // =========================================================================
      // STEP-09/10/11 — CASE-08 checkout -> CASE-09 commission -> CASE-08 return
      // Conflict resolved: CONFLICT-ORDER-08-09
      // =========================================================================
      const shiftJ8 = await openDedicatedShift(poolHandle.pool, dataset, actors.cashier.id, '20.000', 'J8SALE')
      try {
        await withActorPage(browser, baseURL, allowedOrigins, egressAudit, slug, tenantId, actors.cashier, 'en', async (page) => {
          const created = await previewAndCreateBooking(page, baseURL, allowedOrigins, egressAudit, {
            branchId: eastId,
            staffUserId: actors.performers[2].id,
            customerId: customers.j8,
            serviceItemIds: [seed.service40Price8Id],
            scheduledDate: futureDay,
            scheduledTime: '10:00',
            depositAmount: '2.000',
          })
          expect(created.status).toBe(201)
          const apptId = asString(created.json.id, 'j8.id')
          const read = await apiJson(page, 'GET', `${baseURL}/api/service-appointments/${apptId}/deposit`, allowedOrigins, egressAudit)
          const dep = readDepositRecord(read.json)

          const collect = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${apptId}/deposit/collect`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: {
              method: 'cash',
              amount: '2.000',
              branchId: eastId,
              openingId: shiftJ8.openingId,
              profileId: shiftJ8.profileId,
              expectedAppointmentVersion: asNumber(created.json.version, 'j8.ver'),
              expectedDepositVersion: asNumber(dep.version, 'j8.depVer'),
            },
          })
          expect(collect.status).toBe(200)
          recordDepositAudit(
            asString(collect.json.id, 'j8.depId'),
            asString(collect.json.eventId, 'j8.eventId'),
            actors.cashier.id,
            'collect',
          )

          const confirm = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${apptId}/status`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: { action: 'confirm', expectedVersion: asNumber(created.json.version, 'j8.ver') },
          })
          expect(confirm.status).toBe(200)
          expect(confirm.json.status).toBe('confirmed')

          const arrive = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${apptId}/status`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: { action: 'arrive', expectedVersion: asNumber(confirm.json.version, 'j8.confirmedVer') },
          })
          expect(arrive.status).toBe(200)
          expect(arrive.json.status).toBe('arrived')

          const saleKey = randomUUID()
          const salePayload = {
            appointment: {
              id: apptId,
              version: asNumber(arrive.json.version, 'j8.arrivedVer'),
              depositVersion: asNumber(collect.json.version, 'j8.heldDepVer'),
            },
            customerId: customers.j8,
            warehouseId: dataset.companyA.warehouses.eastId,
            posOpeningEntryId: shiftJ8.openingId,
            cartItems: [
              {
                itemId: seed.service40Price8Id,
                name: 'SVC-40-08',
                quantity: 1,
                unitPrice: 8,
                total: 8,
                performers: [{ userId: actors.performers[2].id, shareBps: 10000 }],
              },
            ],
            payments: [{ method: 'cash', amount: '6.000' }],
            subtotal: 8,
            tax: 0,
            total: 8,
          }

          // STEP-09: Checkout 8.000 (2.000 deposit + 6.000 cash).
          const sale = await apiJson(page, 'POST', `${baseURL}/api/sales`, allowedOrigins, egressAudit, {
            idempotencyKey: saleKey,
            data: salePayload,
          })
          expect(sale.status).toBe(200)
          const saleId = asString(sale.json.id, 'SALE-J8-001.id')
          expect(sale.json.appointmentAdvance).toBe('2.000')

          // STEP-10: CASE-09 — Commission 0.800 on full 8.000 BEFORE any return + idempotent replay.
          await withTenantClient(poolHandle.pool, tenantId, async (client) => {
            const commRes = await client.query<{ base_delta: string; commission_amount: string }>(
              `SELECT base_delta::text, commission_amount::text
               FROM public.salon_commission_entries
               WHERE tenant_id = $1 AND event_sale_id = $2 AND kind = 'earn'`,
              [tenantId, saleId],
            )
            expect(commRes.rows).toEqual([{ base_delta: '8.000', commission_amount: '0.800' }])
          })

          const saleReplay = await apiJson(page, 'POST', `${baseURL}/api/sales`, allowedOrigins, egressAudit, {
            idempotencyKey: saleKey,
            data: salePayload,
          })
          expect(saleReplay.status).toBe(200)
          expect(saleReplay.response.headers()['idempotent-replay']).toBe('true')
          expect(saleReplay.json.id).toBe(saleId)

          // STEP-11: CASE-08 partial return 4.000 -> restores 1.000 deposit + 3.000 cash, zero auto credit.
          const lineId = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
            const lineRes = await client.query<{ id: string }>(
              `SELECT id FROM public.sale_items WHERE tenant_id = $1 AND sale_id = $2 LIMIT 1`,
              [tenantId, saleId],
            )
            return lineRes.rows[0]?.id ?? ''
          })
          expect(lineId).not.toBe('')

          const ret = await apiJson(page, 'POST', `${baseURL}/api/sales`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: {
              isReturn: true,
              returnAgainst: saleId,
              customerId: customers.j8,
              warehouseId: dataset.companyA.warehouses.eastId,
              posOpeningEntryId: shiftJ8.openingId,
              refundMethod: 'cash',
              refundAmount: 3,
              subtotal: -4,
              tax: 0,
              total: -4,
              cartItems: [
                {
                  itemId: seed.service40Price8Id,
                  name: 'SVC-40-08',
                  quantity: -0.5,
                  unitPrice: 8,
                  total: -4,
                  originalSaleItemId: lineId,
                },
              ],
            },
          })
          expect(ret.status).toBe(200)
          expect(ret.json.depositReturned).toBe(1)
          expect(ret.json.refundAmount).toBe(3)
          // Drawer: 20.000 opening + 2.000 deposit collect + 6.000 cash sale - 3.000 cash return = 25.000 KWD.
          expect(fromMinorKwd(await computeDrawerCashMinor(poolHandle.pool, tenantId, shiftJ8.openingId))).toBe('25.000')

          await withTenantClient(poolHandle.pool, tenantId, async (client) => {
            const depRes = await client.query<{ state: string; balance: string; refund_count: number; credit_count: number }>(
              `SELECT d.state, c.balance::text AS balance,
                      (SELECT count(*)::int FROM public.service_deposit_refunds r WHERE r.tenant_id = $1 AND r.deposit_id = d.id AND r.purpose = 'return' AND r.state = 'due' AND r.amount = '1.000') AS refund_count,
                      (SELECT count(*)::int FROM public.customer_credit_transactions ct WHERE ct.tenant_id = $1 AND ct.customer_id = d.customer_id) AS credit_count
               FROM public.service_deposits d
               JOIN public.customers c ON c.tenant_id = d.tenant_id AND c.id = d.customer_id
               WHERE d.tenant_id = $1 AND d.appointment_id = $2`,
              [tenantId, apptId],
            )
            expect(depRes.rows[0]).toEqual({
              state: 'refund_due',
              balance: '0.000',
              refund_count: 1,
              credit_count: 0,
            })
          })
        })
      } finally {
        await closeShift(poolHandle.pool, tenantId, shiftJ8.openingId)
      }

      // =========================================================================
      // STEP-12 — CASE-12 (09:59 vs 10:00 no-show refusal/release)
      // Conflict resolved: CONFLICT-SLOT-1000-PERFORMER
      // =========================================================================
      await withActorPage(browser, baseURL, allowedOrigins, egressAudit, slug, tenantId, actors.reception, 'en', async (page) => {
        const created = await previewAndCreateBooking(page, baseURL, allowedOrigins, egressAudit, {
          branchId: eastId,
          staffUserId: actors.performers[3].id,
          customerId: customers.j12,
          serviceItemIds: [seed.service40Price12Id],
          scheduledDate: futureDay,
          scheduledTime: '10:00',
        })
        expect(created.status).toBe(201)
        const apptId = asString(created.json.id, 'j12.id')
        const ver = asNumber(created.json.version, 'j12.ver')

        // Strictly before start time (+2m from truncated minute): no_show must be rejected (409).
        await shiftAppointmentPastStartForTesting(poolHandle.pool, tenantId, apptId, 2)
        const earlyNoShow = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${apptId}/status`, allowedOrigins, egressAudit, {
          idempotencyKey: randomUUID(),
          data: { action: 'no_show', expectedVersion: ver },
        })
        expect(earlyNoShow.status).toBe(409)

        // Strictly after start time (-2m from truncated minute): no_show succeeds (200).
        await shiftAppointmentPastStartForTesting(poolHandle.pool, tenantId, apptId, -2)
        const atStartNoShow = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${apptId}/status`, allowedOrigins, egressAudit, {
          idempotencyKey: randomUUID(),
          data: { action: 'no_show', expectedVersion: ver },
        })
        expect(atStartNoShow.status).toBe(200)
        expect(atStartNoShow.json.status).toBe('no_show')
      })

      // =========================================================================
      // STEP-13 — CASE-13 (no-show with no deposit leaves zero financial entries)
      // Conflict resolved: CONFLICT-SLOT-1000-PERFORMER
      // =========================================================================
      await withActorPage(browser, baseURL, allowedOrigins, egressAudit, slug, tenantId, actors.reception, 'en', async (page) => {
        const created = await previewAndCreateBooking(page, baseURL, allowedOrigins, egressAudit, {
          branchId: eastId,
          staffUserId: actors.performers[4].id,
          customerId: customers.j13,
          serviceItemIds: [seed.service40Price12Id],
          scheduledDate: futureDay,
          scheduledTime: '10:00',
        })
        expect(created.status).toBe(201)
        const apptId = asString(created.json.id, 'j13.id')
        await shiftAppointmentPastStartForTesting(poolHandle.pool, tenantId, apptId, -2)
        const marked = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${apptId}/status`, allowedOrigins, egressAudit, {
          idempotencyKey: randomUUID(),
          data: { action: 'no_show', expectedVersion: asNumber(created.json.version, 'j13.ver') },
        })
        expect(marked.status).toBe(200)
        await assertZeroFinancialEffect(poolHandle.pool, tenantId, apptId)
      })

      // =========================================================================
      // STEP-14 — CASE-10 (no-show with held 2.000 moves to decision_due, zero fee)
      // Conflict resolved: CONFLICT-SLOT-1000-PERFORMER
      // =========================================================================
      const shiftJ10 = await openDedicatedShift(poolHandle.pool, dataset, actors.reception.id, '20.000', 'J10')
      try {
        await withActorPage(browser, baseURL, allowedOrigins, egressAudit, slug, tenantId, actors.reception, 'en', async (page) => {
          const created = await previewAndCreateBooking(page, baseURL, allowedOrigins, egressAudit, {
            branchId: eastId,
            staffUserId: actors.performers[5].id,
            customerId: customers.j10,
            serviceItemIds: [seed.service40Price12Id],
            scheduledDate: futureDay,
            scheduledTime: '10:00',
            depositAmount: '2.000',
          })
          expect(created.status).toBe(201)
          const apptId = asString(created.json.id, 'j10.id')
          const read = await apiJson(page, 'GET', `${baseURL}/api/service-appointments/${apptId}/deposit`, allowedOrigins, egressAudit)
          const dep = readDepositRecord(read.json)

          const collected = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${apptId}/deposit/collect`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: {
              method: 'cash',
              amount: '2.000',
              branchId: eastId,
              openingId: shiftJ10.openingId,
              profileId: shiftJ10.profileId,
              expectedAppointmentVersion: asNumber(created.json.version, 'j10.ver'),
              expectedDepositVersion: asNumber(dep.version, 'j10.depVer'),
            },
          })
          expect(collected.status).toBe(200)

          await shiftAppointmentPastStartForTesting(poolHandle.pool, tenantId, apptId, -2)
          const marked = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${apptId}/status`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: { action: 'no_show', expectedVersion: asNumber(created.json.version, 'j10.ver') },
          })
          expect(marked.status).toBe(200)

          const after = await apiJson(page, 'GET', `${baseURL}/api/service-appointments/${apptId}/deposit`, allowedOrigins, egressAudit)
          const afterDep = readDepositRecord(after.json)
          expect(afterDep.state).toBe('decision_due')
          expect(afterDep.refunded).toBe('0.000')
          expect(afterDep.credited).toBe('0.000')
        })
      } finally {
        await closeShift(poolHandle.pool, tenantId, shiftJ10.openingId)
      }

      // =========================================================================
      // STEP-15 — CASE-11-REFUND AND CASE-11-CREDIT + POS credit redemption
      // Conflict resolved: CONFLICT-SLOT-1000-PERFORMER
      // =========================================================================
      let j11RefundApptId = ''
      let j11RefundId = ''
      let j11SelectedVer = 0
      const shiftJ11Collect = await openDedicatedShift(poolHandle.pool, dataset, actors.manager.id, '20.000', 'J11COL')
      try {
        await withActorPage(browser, baseURL, allowedOrigins, egressAudit, slug, tenantId, actors.manager, 'en', async (page) => {
          const created = await previewAndCreateBooking(page, baseURL, allowedOrigins, egressAudit, {
            branchId: eastId,
            staffUserId: actors.performers[6].id,
            customerId: customers.j11Refund,
            serviceItemIds: [seed.service40Price12Id],
            scheduledDate: futureDay,
            scheduledTime: '10:00',
            depositAmount: '2.000',
          })
          j11RefundApptId = asString(created.json.id, 'j11r.id')
          const read = await apiJson(page, 'GET', `${baseURL}/api/service-appointments/${j11RefundApptId}/deposit`, allowedOrigins, egressAudit)
          const collected = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${j11RefundApptId}/deposit/collect`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: {
              method: 'cash',
              amount: '2.000',
              branchId: eastId,
              openingId: shiftJ11Collect.openingId,
              profileId: shiftJ11Collect.profileId,
              expectedAppointmentVersion: asNumber(created.json.version, 'j11r.ver'),
              expectedDepositVersion: asNumber(readDepositRecord(read.json).version, 'j11r.depVer'),
            },
          })
          expect(collected.status).toBe(200)
          const j11rDepId = asString(collected.json.id, 'j11r.depId')
          recordDepositAudit(j11rDepId, asString(collected.json.eventId, 'j11r.collectEventId'), actors.manager.id, 'collect')
          await shiftAppointmentPastStartForTesting(poolHandle.pool, tenantId, j11RefundApptId, -2)
          const noShow = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${j11RefundApptId}/status`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: { action: 'no_show', expectedVersion: asNumber(created.json.version, 'j11r.ver') },
          })
          expect(noShow.status).toBe(200)

          const due = await apiJson(page, 'GET', `${baseURL}/api/service-appointments/${j11RefundApptId}/deposit`, allowedOrigins, egressAudit)
          const disp = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${j11RefundApptId}/deposit/disposition`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: {
              method: 'refund',
              amount: '2.000',
              expectedAppointmentVersion: asNumber(due.json.appointmentVersion, 'j11r.apptVer'),
              expectedDepositVersion: asNumber(readDepositRecord(due.json).version, 'j11r.dueVer'),
            },
          })
          expect(disp.status).toBe(200)
          expect(disp.json.state).toBe('refund_due')

          const queue = await apiJson(page, 'GET', `${baseURL}/api/service-appointments/deposit-refunds?branchId=${eastId}&appointmentId=${j11RefundApptId}`, allowedOrigins, egressAudit)
          const row = asRecord(asArray(queue.json.rows, 'j11r.queue')[0])
          j11RefundId = asString(row.id, 'j11r.refundId')

          const selected = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${j11RefundApptId}/deposit/refunds/${j11RefundId}/select`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: { version: asNumber(row.version, 'j11r.refVer'), method: 'cash', amount: '2.000' },
          })
          expect(selected.status).toBe(200)
          j11SelectedVer = asNumber(selected.json.version, 'j11r.selVer')
        })
      } finally {
        await closeShift(poolHandle.pool, tenantId, shiftJ11Collect.openingId)
      }

      // Dedicated payout shift (20.000 -> 18.000 KWD) matching run-order.json STEP-15.
      const shiftJ11Payout = await openDedicatedShift(poolHandle.pool, dataset, actors.manager.id, '20.000', 'J11PAY')
      try {
        await withActorPage(browser, baseURL, allowedOrigins, egressAudit, slug, tenantId, actors.manager, 'en', async (page) => {
          const confirmed = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${j11RefundApptId}/deposit/refunds/${j11RefundId}/confirm`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: {
              version: j11SelectedVer,
              reference: 'CV-J11-RFD-001',
              confirmed: true,
              openingId: shiftJ11Payout.openingId,
              profileId: shiftJ11Payout.profileId,
            },
          })
          expect(confirmed.status).toBe(200)
          expect(confirmed.json.state).toBe('confirmed')
          expect(fromMinorKwd(await computeDrawerCashMinor(poolHandle.pool, tenantId, shiftJ11Payout.openingId))).toBe('18.000')
        })
      } finally {
        await closeShift(poolHandle.pool, tenantId, shiftJ11Payout.openingId)
      }

      const shiftJ11Credit = await openDedicatedShift(poolHandle.pool, dataset, actors.manager.id, '20.000', 'J11CRD')
      try {
        await withActorPage(browser, baseURL, allowedOrigins, egressAudit, slug, tenantId, actors.manager, 'en', async (page) => {
          const created = await previewAndCreateBooking(page, baseURL, allowedOrigins, egressAudit, {
            branchId: eastId,
            staffUserId: actors.performers[7].id,
            customerId: customers.j11Credit,
            serviceItemIds: [seed.service40Price12Id],
            scheduledDate: futureDay,
            scheduledTime: '10:00',
            depositAmount: '2.000',
          })
          const apptId = asString(created.json.id, 'j11c.id')
          const read = await apiJson(page, 'GET', `${baseURL}/api/service-appointments/${apptId}/deposit`, allowedOrigins, egressAudit)
          const collected = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${apptId}/deposit/collect`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: {
              method: 'cash',
              amount: '2.000',
              branchId: eastId,
              openingId: shiftJ11Credit.openingId,
              profileId: shiftJ11Credit.profileId,
              expectedAppointmentVersion: asNumber(created.json.version, 'j11c.ver'),
              expectedDepositVersion: asNumber(readDepositRecord(read.json).version, 'j11c.depVer'),
            },
          })
          expect(collected.status).toBe(200)
          await shiftAppointmentPastStartForTesting(poolHandle.pool, tenantId, apptId, -2)
          await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${apptId}/status`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: { action: 'no_show', expectedVersion: asNumber(created.json.version, 'j11c.ver') },
          })
          const due = await apiJson(page, 'GET', `${baseURL}/api/service-appointments/${apptId}/deposit`, allowedOrigins, egressAudit)
          const disp = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${apptId}/deposit/disposition`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: {
              method: 'credit',
              amount: '2.000',
              expectedAppointmentVersion: asNumber(due.json.appointmentVersion, 'j11c.apptVer'),
              expectedDepositVersion: asNumber(readDepositRecord(due.json).version, 'j11c.dueVer'),
            },
          })
          expect(disp.status).toBe(200)
          expect(disp.json.state).toBe('settled')

          // Redeem converted 2.000 KWD customer credit at POS (zero fee income).
          const redeem = await apiJson(page, 'POST', `${baseURL}/api/sales`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: {
              customerId: customers.j11Credit,
              warehouseId: dataset.companyA.warehouses.eastId,
              posOpeningEntryId: shiftJ11Credit.openingId,
              cartItems: [
                {
                  itemId: seed.service40Price8Id,
                  name: 'SVC-40-08',
                  quantity: 1,
                  unitPrice: 8,
                  total: 8,
                  performers: [{ userId: actors.performers[7].id, shareBps: 10000 }],
                },
              ],
              payments: [{ method: 'cash', amount: '6.000' }],
              creditAmount: 2,
              subtotal: 8,
              tax: 0,
              total: 8,
            },
          })
          expect(redeem.status).toBe(200)
          await withTenantClient(poolHandle.pool, tenantId, async (client) => {
            const cust = await client.query<{ balance: string }>(
              `SELECT balance::text AS balance FROM public.customers WHERE tenant_id = $1 AND id = $2`,
              [tenantId, customers.j11Credit],
            )
            expect(cust.rows[0]?.balance).toBe('0.000')
          })
        })
      } finally {
        await closeShift(poolHandle.pool, tenantId, shiftJ11Credit.openingId)
      }

      // =========================================================================
      // STEP-16 — CASE-14 (15:59 cancel/refund once vs 16:00 refusal at start)
      // Conflict resolved: CONFLICT-SLOT-1600-PERFORMER
      // =========================================================================
      let j14EarlyId = ''
      let j14RefundId = ''
      let j14SelectedVer = 0
      const shiftJ14Collect = await openDedicatedShift(poolHandle.pool, dataset, actors.reception.id, '20.000', 'J14COL')
      try {
        await withActorPage(browser, baseURL, allowedOrigins, egressAudit, slug, tenantId, actors.reception, 'en', async (page) => {
          const early = await previewAndCreateBooking(page, baseURL, allowedOrigins, egressAudit, {
            branchId: eastId,
            staffUserId: actors.performers[2].id,
            customerId: customers.j14Early,
            serviceItemIds: [seed.service40Price12Id],
            scheduledDate: futureDay,
            scheduledTime: '16:00',
            depositAmount: '2.000',
          })
          j14EarlyId = asString(early.json.id, 'j14Early.id')
          const earlyRead = await apiJson(page, 'GET', `${baseURL}/api/service-appointments/${j14EarlyId}/deposit`, allowedOrigins, egressAudit)
          await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${j14EarlyId}/deposit/collect`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: {
              method: 'cash',
              amount: '2.000',
              branchId: eastId,
              openingId: shiftJ14Collect.openingId,
              profileId: shiftJ14Collect.profileId,
              expectedAppointmentVersion: asNumber(early.json.version, 'j14Early.ver'),
              expectedDepositVersion: asNumber(readDepositRecord(earlyRead.json).version, 'j14Early.depVer'),
            },
          })

          // Cancel strictly before start (+2m from truncated minute) -> 200, opens full 2.000 refund once.
          await shiftAppointmentPastStartForTesting(poolHandle.pool, tenantId, j14EarlyId, 2)
          const cancelEarly = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${j14EarlyId}/status`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: { action: 'cancel', expectedVersion: asNumber(early.json.version, 'j14Early.ver'), reason: 'CASE-14-1559' },
          })
          expect(cancelEarly.status).toBe(200)
          expect(cancelEarly.json.status).toBe('cancelled')

          const j14Queue = await apiJson(page, 'GET', `${baseURL}/api/service-appointments/deposit-refunds?branchId=${eastId}&appointmentId=${j14EarlyId}`, allowedOrigins, egressAudit)
          const j14Row = asRecord(asArray(j14Queue.json.rows, 'j14.queue')[0])
          j14RefundId = asString(j14Row.id, 'j14.refundId')
          expect(j14Row.amount).toBe('2.000')
          const j14Sel = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${j14EarlyId}/deposit/refunds/${j14RefundId}/select`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: { version: asNumber(j14Row.version, 'j14.refVer'), method: 'cash', amount: '2.000' },
          })
          expect(j14Sel.status).toBe(200)
          j14SelectedVer = asNumber(j14Sel.json.version, 'j14.selVer')

          // Distinct performer for CASE-14-1600 at start boundary (offset 0 => starts_at <= clock_timestamp()).
          // Exact sub-second starts_at === now equality is proven by injected-clock PG/unit suites.
          const atStart = await previewAndCreateBooking(page, baseURL, allowedOrigins, egressAudit, {
            branchId: eastId,
            staffUserId: actors.performers[3].id,
            customerId: customers.j14AtStart,
            serviceItemIds: [seed.service40Price12Id],
            scheduledDate: futureDay,
            scheduledTime: '16:00',
            depositAmount: '2.000',
          })
          const atStartId = asString(atStart.json.id, 'j14Start.id')
          await shiftAppointmentPastStartForTesting(poolHandle.pool, tenantId, atStartId, 0)
          const cancelAtStart = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${atStartId}/status`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: { action: 'cancel', expectedVersion: asNumber(atStart.json.version, 'j14Start.ver'), reason: 'CASE-14-1600' },
          })
          expect(cancelAtStart.status).toBe(409)
        })
      } finally {
        await closeShift(poolHandle.pool, tenantId, shiftJ14Collect.openingId)
      }

      const shiftJ14Payout = await openDedicatedShift(poolHandle.pool, dataset, actors.reception.id, '20.000', 'J14PAY')
      try {
        await withActorPage(browser, baseURL, allowedOrigins, egressAudit, slug, tenantId, actors.reception, 'en', async (page) => {
          const j14Paid = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${j14EarlyId}/deposit/refunds/${j14RefundId}/confirm`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: {
              version: j14SelectedVer,
              reference: 'CV-J14-1559',
              confirmed: true,
              openingId: shiftJ14Payout.openingId,
              profileId: shiftJ14Payout.profileId,
            },
          })
          expect(j14Paid.status).toBe(200)
          expect(fromMinorKwd(await computeDrawerCashMinor(poolHandle.pool, tenantId, shiftJ14Payout.openingId))).toBe('18.000')
        })
      } finally {
        await closeShift(poolHandle.pool, tenantId, shiftJ14Payout.openingId)
      }

      // =========================================================================
      // STEP-17/18/19 — CASE-15 (after 0.500 adj: 1.501 cap, 1.000 low drawer, 1.500 payout -> 18.500)
      // Conflict resolved: CONFLICT-DEP-REUSE-15
      // =========================================================================
      let j15ApptId = ''
      let j15DepId = ''
      let j15RefundId = ''
      let j15SelVersion = 0
      const shiftJ15Setup = await openDedicatedShift(poolHandle.pool, dataset, actors.manager.id, '20.000', 'J15SET')
      try {
        await withActorPage(browser, baseURL, allowedOrigins, egressAudit, slug, tenantId, actors.manager, 'en', async (page) => {
          const created = await previewAndCreateBooking(page, baseURL, allowedOrigins, egressAudit, {
            branchId: eastId,
            staffUserId: actors.performers[4].id,
            customerId: customers.j15Rem,
            serviceItemIds: [seed.service40Price12Id],
            scheduledDate: futureDay,
            scheduledTime: '17:00',
            depositAmount: '2.000',
          })
          j15ApptId = asString(created.json.id, 'j15.id')
          const read = await apiJson(page, 'GET', `${baseURL}/api/service-appointments/${j15ApptId}/deposit`, allowedOrigins, egressAudit)
          const depVer = asNumber(readDepositRecord(read.json).version, 'j15.depVer')
          const collect = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${j15ApptId}/deposit/collect`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: {
              method: 'cash',
              amount: '2.000',
              branchId: eastId,
              openingId: shiftJ15Setup.openingId,
              profileId: shiftJ15Setup.profileId,
              expectedAppointmentVersion: asNumber(created.json.version, 'j15.ver'),
              expectedDepositVersion: depVer,
            },
          })
          expect(collect.status).toBe(200)
          j15DepId = asString(collect.json.id, 'j15.depId')
          recordDepositAudit(j15DepId, asString(collect.json.eventId, 'j15.collectEventId'), actors.manager.id, 'collect')
          const heldVer = asNumber(collect.json.version, 'j15.heldVer')

          // Approved 0.500 decrease adjustment -> settle 0.500 payout first so deposit returns to 'held' (free = 1.500).
          const approval = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${j15ApptId}/deposit/approval`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: { action: 'decrease', expectedVersion: heldVer, amount: '0.500', reason: 'CASE-15 0.500 adjustment' },
          })
          expect(approval.status).toBe(201)
          const adjusted = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${j15ApptId}/deposit/adjust`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: {
              action: 'decrease',
              expectedVersion: heldVer,
              amount: '0.500',
              reason: 'CASE-15 0.500 adjustment',
              approvalId: asString(approval.json.approvalId, 'j15.approvalId'),
            },
          })
          expect(adjusted.status).toBe(200)

          const adjQueue = await apiJson(page, 'GET', `${baseURL}/api/service-appointments/deposit-refunds?branchId=${eastId}&appointmentId=${j15ApptId}`, allowedOrigins, egressAudit)
          const adjRow = asRecord(asArray(adjQueue.json.rows, 'j15.adjQueue')[0])
          const adjRefundId = asString(adjRow.id, 'j15.adjRefundId')
          expect(adjRow.amount).toBe('0.500')
          const adjSel = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${j15ApptId}/deposit/refunds/${adjRefundId}/select`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: { version: asNumber(adjRow.version, 'j15.adjRefVer'), method: 'cash', amount: '0.500' },
          })
          expect(adjSel.status).toBe(200)
          const adjPaid = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${j15ApptId}/deposit/refunds/${adjRefundId}/confirm`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: {
              version: asNumber(adjSel.json.version, 'j15.adjSelVer'),
              reference: 'CV-J15-ADJ-0500',
              confirmed: true,
              openingId: shiftJ15Setup.openingId,
              profileId: shiftJ15Setup.profileId,
            },
          })
          expect(adjPaid.status).toBe(200)

          // Deposit is back in 'held' with remaining = 1.500, free = 1.500.
          const afterAdj = await apiJson(page, 'GET', `${baseURL}/api/service-appointments/${j15ApptId}/deposit`, allowedOrigins, egressAudit)
          const afterAdjDep = readDepositRecord(afterAdj.json)
          expect(afterAdjDep.state).toBe('held')
          expect(afterAdjDep.remaining).toBe('1.500')

          // CASE-15-OVER: request 1.501 > remaining 1.500 cap refused 422 DEPOSIT_REMAINING_CAP.
          const overCap = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${j15ApptId}/deposit/approval`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: {
              action: 'decrease',
              expectedVersion: asNumber(afterAdjDep.version, 'j15.afterAdjVer'),
              amount: '1.501',
              reason: 'Over remaining cap',
            },
          })
          expect(overCap.status).toBe(422)
          expect(overCap.json.code).toBe('DEPOSIT_REMAINING_CAP')

          // Cancel booking -> opens remaining 1.500 refund request for low-drawer then retry tests.
          const cancelled = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${j15ApptId}/status`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: {
              action: 'cancel',
              expectedVersion: asNumber(afterAdj.json.appointmentVersion, 'j15.apptVer'),
              reason: 'CASE-15 remaining refund',
            },
          })
          expect(cancelled.status).toBe(200)

          const remQueue = await apiJson(page, 'GET', `${baseURL}/api/service-appointments/deposit-refunds?branchId=${eastId}&appointmentId=${j15ApptId}`, allowedOrigins, egressAudit)
          const remRow = asRecord(asArray(remQueue.json.rows, 'j15.remQueue')[0])
          j15RefundId = asString(remRow.id, 'j15.refundId')
          expect(remRow.amount).toBe('1.500')

          const sel = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${j15ApptId}/deposit/refunds/${j15RefundId}/select`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: { version: asNumber(remRow.version, 'j15.remRefVer'), method: 'cash', amount: '1.500' },
          })
          expect(sel.status).toBe(200)
          j15SelVersion = asNumber(sel.json.version, 'j15.selVer')
        })
      } finally {
        await closeShift(poolHandle.pool, tenantId, shiftJ15Setup.openingId)
      }

      // STEP-18: Low drawer (1.000) MUST run strictly before STEP-19 (20.000).
      const shiftLow = await openDedicatedShift(poolHandle.pool, dataset, actors.manager.id, '1.000', 'J15LOW')
      try {
        await withActorPage(browser, baseURL, allowedOrigins, egressAudit, slug, tenantId, actors.manager, 'en', async (page) => {
          const lowFail = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${j15ApptId}/deposit/refunds/${j15RefundId}/confirm`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: {
              version: j15SelVersion,
              reference: 'CV-J15-LOW',
              confirmed: true,
              openingId: shiftLow.openingId,
              profileId: shiftLow.profileId,
            },
          })
          expect(lowFail.status).toBe(422)
          expect(lowFail.json.code).toBe('DEPOSIT_DRAWER_SHORT')
          expect(fromMinorKwd(await computeDrawerCashMinor(poolHandle.pool, tenantId, shiftLow.openingId))).toBe('1.000')
        })
      } finally {
        await closeShift(poolHandle.pool, tenantId, shiftLow.openingId)
      }

      // STEP-19: Retry on 20.000 drawer succeeds once -> 18.500 + duplicate replay refused 409.
      const shiftRetry = await openDedicatedShift(poolHandle.pool, dataset, actors.manager.id, '20.000', 'J15OK')
      try {
        await withActorPage(browser, baseURL, allowedOrigins, egressAudit, slug, tenantId, actors.manager, 'en', async (page) => {
          const paid = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${j15ApptId}/deposit/refunds/${j15RefundId}/confirm`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: {
              version: j15SelVersion,
              reference: 'CV-J15-OK',
              confirmed: true,
              openingId: shiftRetry.openingId,
              profileId: shiftRetry.profileId,
            },
          })
          expect(paid.status).toBe(200)
          expect(paid.json.state).toBe('confirmed')
          recordDepositAudit(j15DepId, asString(paid.json.eventId, 'j15.refundEventId'), actors.manager.id, 'refund')
          expect(fromMinorKwd(await computeDrawerCashMinor(poolHandle.pool, tenantId, shiftRetry.openingId))).toBe('18.500')

          const duplicateAttempt = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${j15ApptId}/deposit/refunds/${j15RefundId}/confirm`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: {
              version: j15SelVersion,
              reference: 'CV-J15-DUP',
              confirmed: true,
              openingId: shiftRetry.openingId,
              profileId: shiftRetry.profileId,
            },
          })
          expect(duplicateAttempt.status).toBe(409)
          expect(duplicateAttempt.json.code).toBe('DEPOSIT_REFUND_CHANGED')
        })
      } finally {
        await closeShift(poolHandle.pool, tenantId, shiftRetry.openingId)
      }

      // =========================================================================
      // STEP-20/21/22 — CASE-16: role/branch isolation, manager edit, revoked retry LAST
      // Conflict resolved: CONFLICT-APPT-REUSE-16
      // =========================================================================
      const shiftJ16 = await openDedicatedShift(poolHandle.pool, dataset, actors.reception.id, '20.000', 'J16')
      let j16ApptId = ''
      let j16HeldVer = 0
      try {
        await withActorPage(browser, baseURL, allowedOrigins, egressAudit, slug, tenantId, actors.reception, 'en', async (page) => {
          const created = await previewAndCreateBooking(page, baseURL, allowedOrigins, egressAudit, {
            branchId: eastId,
            staffUserId: actors.performers[5].id,
            customerId: customers.j16,
            serviceItemIds: [seed.service40Price12Id],
            scheduledDate: futureDay,
            scheduledTime: '18:00',
            depositAmount: '2.000',
          })
          j16ApptId = asString(created.json.id, 'j16.id')
          const read = await apiJson(page, 'GET', `${baseURL}/api/service-appointments/${j16ApptId}/deposit`, allowedOrigins, egressAudit)
          const collect = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${j16ApptId}/deposit/collect`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: {
              method: 'cash',
              amount: '2.000',
              branchId: eastId,
              openingId: shiftJ16.openingId,
              profileId: shiftJ16.profileId,
              expectedAppointmentVersion: asNumber(created.json.version, 'j16.ver'),
              expectedDepositVersion: asNumber(readDepositRecord(read.json).version, 'j16.depVer'),
            },
          })
          expect(collect.status).toBe(200)
          j16HeldVer = asNumber(collect.json.version, 'j16.heldVer')
          recordDepositAudit(
            asString(collect.json.id, 'j16.depId'),
            asString(collect.json.eventId, 'j16.collectEventId'),
            actors.reception.id,
            'collect',
          )

          // Reception lacks approveServiceDepositExceptions -> denied (404 non-disclosure).
          const recEdit = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${j16ApptId}/deposit/approval`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: { action: 'decrease', expectedVersion: j16HeldVer, amount: '0.500', reason: 'Unauthorized reception edit' },
          })
          expect([403, 404]).toContain(recEdit.status)
        })

        // Viewer denied mutation (approve/collect require fresh permissions; view returns read-only state).
        await withActorPage(browser, baseURL, allowedOrigins, egressAudit, slug, tenantId, dataset.companyA.personas.viewer, 'en', async (page) => {
          const viewerApprove = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${j16ApptId}/deposit/approval`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: { action: 'decrease', expectedVersion: j16HeldVer, amount: '0.500', reason: 'Unauthorized viewer edit' },
          })
          expect(viewerApprove.status).toBe(404)
          const viewerRead = await apiJson(page, 'GET', `${baseURL}/api/service-appointments/${j16ApptId}/deposit`, allowedOrigins, egressAudit)
          if (viewerRead.status === 200) {
            expect(viewerRead.json.canApprove).toBe(false)
            expect(viewerRead.json.canAgree).toBe(false)
            expect(viewerRead.json.methods).toEqual([])
          } else {
            expect([403, 404]).toContain(viewerRead.status)
          }
        })

        // Other-branch reception denied (no cross-branch leakage).
        await withActorPage(browser, baseURL, allowedOrigins, egressAudit, slug, tenantId, actors.otherBranchReception, 'en', async (page) => {
          const crossRead = await apiJson(page, 'GET', `${baseURL}/api/service-appointments/${j16ApptId}/deposit`, allowedOrigins, egressAudit)
          expect(crossRead.status).toBe(404)
        })

        // STEP-21: Manager edits collected deposit 2.000 -> 1.500 (approval + adjust).
        let j16RefundId = ''
        let j16RefundVer = 0
        await withActorPage(browser, baseURL, allowedOrigins, egressAudit, slug, tenantId, actors.manager, 'en', async (page) => {
          const approval = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${j16ApptId}/deposit/approval`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: { action: 'decrease', expectedVersion: j16HeldVer, amount: '0.500', reason: 'CASE-16 manager edit' },
          })
          expect(approval.status).toBe(201)
          const adjust = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${j16ApptId}/deposit/adjust`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: {
              action: 'decrease',
              expectedVersion: j16HeldVer,
              amount: '0.500',
              reason: 'CASE-16 manager edit',
              approvalId: asString(approval.json.approvalId, 'j16.approvalId'),
            },
          })
          expect(adjust.status).toBe(200)
          const q = await apiJson(page, 'GET', `${baseURL}/api/service-appointments/deposit-refunds?branchId=${eastId}&appointmentId=${j16ApptId}`, allowedOrigins, egressAudit)
          const row = asRecord(asArray(q.json.rows, 'j16.queue')[0])
          j16RefundId = asString(row.id, 'j16.refundId')
          j16RefundVer = asNumber(row.version, 'j16.refundVer')
        })

        // STEP-22: Revoke payServiceDepositRefunds STRICTLY LAST and verify replay/write denial.
        const preRevokeKey = randomUUID()
        await withActorPage(browser, baseURL, allowedOrigins, egressAudit, slug, tenantId, actors.reception, 'en', async (page) => {
          const sel = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${j16ApptId}/deposit/refunds/${j16RefundId}/select`, allowedOrigins, egressAudit, {
            idempotencyKey: preRevokeKey,
            data: { version: j16RefundVer, method: 'cash', amount: '0.500' },
          })
          expect(sel.status).toBe(200)

          // Prove idempotent replay works BEFORE revoking payServiceDepositRefunds.
          const preRevokeReplay = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${j16ApptId}/deposit/refunds/${j16RefundId}/select`, allowedOrigins, egressAudit, {
            idempotencyKey: preRevokeKey,
            data: { version: j16RefundVer, method: 'cash', amount: '0.500' },
          })
          expect(preRevokeReplay.status).toBe(200)
          expect(preRevokeReplay.response.headers()['idempotent-replay']).toBe('true')
          expect(preRevokeReplay.json).toEqual(sel.json)
        })

        await revokeReceptionRefundPermission(poolHandle.pool, tenantId, actors.receptionRoleId, dataset.companyA.personas.owner.id)

        await withActorPage(browser, baseURL, allowedOrigins, egressAudit, slug, tenantId, actors.reception, 'en', async (page) => {
          // writeDepositReceipt authorizes payout permission before runIdempotentWrite,
          // so revoked replay returns 404 { code: 'NOT_FOUND' } with no idempotent-replay header.
          const revokedReplay = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${j16ApptId}/deposit/refunds/${j16RefundId}/select`, allowedOrigins, egressAudit, {
            idempotencyKey: preRevokeKey,
            data: { version: j16RefundVer, method: 'cash', amount: '0.500' },
          })
          expect(revokedReplay.status).toBe(404)
          expect(revokedReplay.json).toEqual({ code: 'NOT_FOUND' })
          expect(revokedReplay.response.headers()['idempotent-replay']).toBeUndefined()
        })
      } finally {
        await closeShift(poolHandle.pool, tenantId, shiftJ16.openingId)
      }

      // =========================================================================
      // STEP-23 — CASE-17: Activity log audit, POS daily summary, & Company B unchanged
      // Full external provider-mock matrix remains tracked under OQ-12.
      // =========================================================================
      await withActorPage(browser, baseURL, allowedOrigins, egressAudit, slug, tenantId, dataset.companyA.personas.owner, 'en', async (page) => {
        const logs = await apiJson(page, 'GET', `${baseURL}/api/activity-logs?entityType=service-deposit&limit=100`, allowedOrigins, egressAudit)
        expect(logs.status).toBe(200)
        const logRows = asArray(logs.json.logs, 'activityLogs.logs').map(asRecord)
        expect(logRows.length).toBeGreaterThanOrEqual(trackedDepositAudit.length)
        for (const expected of trackedDepositAudit) {
          const match = logRows.find((row) => {
            const meta = row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
              ? asRecord(row.metadata)
              : null
            return row.entityType === 'service-deposit'
              && row.entityId === expected.depositId
              && row.action === 'update'
              && row.userId === expected.actorId
              && meta?.eventId === expected.eventId
              && meta?.kind === expected.kind
          })
          expect(match, `Missing activity-log row for deposit=${expected.depositId} event=${expected.eventId}`).toBeDefined()
        }

        const summary = await apiJson(page, 'GET', `${baseURL}/api/pos-daily-summary?date=${seed.todayKuwait}&branchId=${eastId}`, allowedOrigins, egressAudit)
        expect(summary.status).toBe(200)

        const normalizeAmount = (value: unknown, label: string): string =>
          fromMinorKwd(toMinorKwd(asString(value, label)))
        const asNullableString = (value: unknown, label: string): string | null => {
          if (value === null) return null
          return asString(value, label)
        }
        const compareText = (a: string | null, b: string | null): number =>
          (a ?? '').localeCompare(b ?? '')
        const compareMovementRows = (
          a: { readonly kind: string; readonly method: string | null; readonly currency: string; readonly amount: string; readonly reference: string | null },
          b: { readonly kind: string; readonly method: string | null; readonly currency: string; readonly amount: string; readonly reference: string | null },
        ): number =>
          a.kind.localeCompare(b.kind)
          || compareText(a.method, b.method)
          || a.currency.localeCompare(b.currency)
          || a.amount.localeCompare(b.amount)
          || compareText(a.reference, b.reference)

        // Receipts: exact sorted rows — card 2.000, cash 32.000 (10 x 2.000 + 1 x 12.000).
        const receiptRows = asArray(summary.json.depositReceipts, 'depositReceipts')
          .map(asRecord)
          .map((row) => ({
            currency: asString(row.currency, 'depositReceipts.currency'),
            method: asNullableString(row.method, 'depositReceipts.method'),
            amount: normalizeAmount(row.amount, 'depositReceipts.amount'),
          }))
          .sort((a, b) => a.currency.localeCompare(b.currency) || compareText(a.method, b.method))
        expect(receiptRows).toEqual([
          { currency: CURRENCY_KWD, method: 'card', amount: '2.000' },
          { currency: CURRENCY_KWD, method: 'cash', amount: '32.000' },
        ])

        // Refunds: exact sorted rows — cash 6.000 (j11r 2.000 + j14Early 2.000 + j15 adj 0.500 + j15 rem 1.500).
        const refundRows = asArray(summary.json.depositRefunds, 'depositRefunds')
          .map(asRecord)
          .map((row) => ({
            currency: asString(row.currency, 'depositRefunds.currency'),
            method: asNullableString(row.method, 'depositRefunds.method'),
            amount: normalizeAmount(row.amount, 'depositRefunds.amount'),
          }))
          .sort((a, b) => a.currency.localeCompare(b.currency) || compareText(a.method, b.method))
        expect(refundRows).toEqual([
          { currency: CURRENCY_KWD, method: 'cash', amount: '6.000' },
        ])

        // Net by method: exact sorted rows — card 2.000, cash 26.000 (32.000 - 6.000).
        const netMethodRows = asArray(summary.json.depositNetByMethod, 'depositNetByMethod')
          .map(asRecord)
          .map((row) => ({
            currency: asString(row.currency, 'depositNetByMethod.currency'),
            method: asNullableString(row.method, 'depositNetByMethod.method'),
            amount: normalizeAmount(row.amount, 'depositNetByMethod.amount'),
          }))
          .sort((a, b) => a.currency.localeCompare(b.currency) || compareText(a.method, b.method))
        expect(netMethodRows).toEqual([
          { currency: CURRENCY_KWD, method: 'card', amount: '2.000' },
          { currency: CURRENCY_KWD, method: 'cash', amount: '26.000' },
        ])

        // Net totals: exact sorted rows — KWD 28.000 (2.000 card + 26.000 cash).
        const netTotalRows = asArray(summary.json.depositNetTotals, 'depositNetTotals')
          .map(asRecord)
          .map((row) => ({
            currency: asString(row.currency, 'depositNetTotals.currency'),
            amount: normalizeAmount(row.amount, 'depositNetTotals.amount'),
          }))
          .sort((a, b) => a.currency.localeCompare(b.currency))
        expect(netTotalRows).toEqual([
          { currency: CURRENCY_KWD, amount: '28.000' },
        ])

        // Refunds due: exact sorted rows — East branch KWD 1.500 (j8 partial return 1.000 + j16 adjustment 0.500).
        const refundsDueRows = asArray(summary.json.depositRefundsDue, 'depositRefundsDue')
          .map(asRecord)
          .map((row) => ({
            branchId: asString(row.branchId, 'depositRefundsDue.branchId'),
            branch: asNullableString(row.branch, 'depositRefundsDue.branch'),
            currency: asString(row.currency, 'depositRefundsDue.currency'),
            amount: normalizeAmount(row.amount, 'depositRefundsDue.amount'),
          }))
          .sort((a, b) => a.branchId.localeCompare(b.branchId) || a.currency.localeCompare(b.currency))
        expect(refundsDueRows).toEqual([
          {
            branchId: eastId,
            branch: dataset.companyA.branches.east.name,
            currency: CURRENCY_KWD,
            amount: '1.500',
          },
        ])

        // Movements: exact 19 rows emitted across CASE-01..CASE-16 (kinds: collect, adjust_in, apply, unapply, refund, credit).
        // 1:  STEP-05 CASE-05-CARD      collect card  2.000
        // 2:  STEP-06 CASE-05-CASH      collect cash  2.000
        // 3:  STEP-07 CASE-04 j4Two     collect cash  2.000
        // 4:  STEP-07 CASE-04 j4Full    collect cash 12.000
        // 5:  STEP-08 CASE-07 j7        collect cash  2.000
        // 6:  STEP-09 CASE-08 j8        collect cash  2.000
        // 7:  STEP-09 CASE-08 j8 sale   apply   null  2.000
        // 8:  STEP-11 CASE-08 j8 return unapply null  1.000
        // 9:  STEP-14 CASE-10 j10       collect cash  2.000
        // 10: STEP-15 CASE-11-REFUND    collect cash  2.000
        // 11: STEP-15 CASE-11-REFUND    refund  cash  2.000 ••••-001  (CV-J11-RFD-001)
        // 12: STEP-15 CASE-11-CREDIT    collect cash  2.000
        // 13: STEP-15 CASE-11-CREDIT    credit  null  2.000
        // 14: STEP-16 CASE-14 j14Early  collect cash  2.000
        // 15: STEP-16 CASE-14 j14Early  refund  cash  2.000 ••••1559  (CV-J14-1559)
        // 16: STEP-17 CASE-15 j15Rem    collect cash  2.000
        // 17: STEP-17 CASE-15 j15 adj   refund  cash  0.500 ••••0500  (CV-J15-ADJ-0500)
        // 18: STEP-19 CASE-15 j15 rem   refund  cash  1.500 ••••5-OK  (CV-J15-OK)
        // 19: STEP-20 CASE-16 j16       collect cash  2.000
        const expectedMovements = [
          { kind: 'apply', method: null, currency: CURRENCY_KWD, amount: '2.000', reference: null },
          { kind: 'collect', method: 'card', currency: CURRENCY_KWD, amount: '2.000', reference: null },
          { kind: 'collect', method: 'cash', currency: CURRENCY_KWD, amount: '12.000', reference: null },
          { kind: 'collect', method: 'cash', currency: CURRENCY_KWD, amount: '2.000', reference: null },
          { kind: 'collect', method: 'cash', currency: CURRENCY_KWD, amount: '2.000', reference: null },
          { kind: 'collect', method: 'cash', currency: CURRENCY_KWD, amount: '2.000', reference: null },
          { kind: 'collect', method: 'cash', currency: CURRENCY_KWD, amount: '2.000', reference: null },
          { kind: 'collect', method: 'cash', currency: CURRENCY_KWD, amount: '2.000', reference: null },
          { kind: 'collect', method: 'cash', currency: CURRENCY_KWD, amount: '2.000', reference: null },
          { kind: 'collect', method: 'cash', currency: CURRENCY_KWD, amount: '2.000', reference: null },
          { kind: 'collect', method: 'cash', currency: CURRENCY_KWD, amount: '2.000', reference: null },
          { kind: 'collect', method: 'cash', currency: CURRENCY_KWD, amount: '2.000', reference: null },
          { kind: 'collect', method: 'cash', currency: CURRENCY_KWD, amount: '2.000', reference: null },
          { kind: 'credit', method: null, currency: CURRENCY_KWD, amount: '2.000', reference: null },
          { kind: 'refund', method: 'cash', currency: CURRENCY_KWD, amount: '0.500', reference: '••••0500' },
          { kind: 'refund', method: 'cash', currency: CURRENCY_KWD, amount: '1.500', reference: '••••5-OK' },
          { kind: 'refund', method: 'cash', currency: CURRENCY_KWD, amount: '2.000', reference: '••••-001' },
          { kind: 'refund', method: 'cash', currency: CURRENCY_KWD, amount: '2.000', reference: '••••1559' },
          { kind: 'unapply', method: null, currency: CURRENCY_KWD, amount: '1.000', reference: null },
        ].sort(compareMovementRows)

        const movements = asArray(summary.json.depositMovements, 'depositMovements').map(asRecord)
        expect(movements).toHaveLength(19)
        const actualMovements = movements.map((mov) => {
          const currency = asString(mov.currency, 'depositMovements.currency')
          expect(currency).toBe(CURRENCY_KWD)
          const reference = asNullableString(mov.reference, 'depositMovements.reference')
          if (reference !== null) {
            expect(reference.startsWith('••••')).toBe(true)
          }
          return {
            kind: asString(mov.kind, 'depositMovements.kind'),
            method: asNullableString(mov.method, 'depositMovements.method'),
            currency,
            amount: normalizeAmount(mov.amount, 'depositMovements.amount'),
            reference,
          }
        }).sort(compareMovementRows)
        expect(actualMovements).toEqual(expectedMovements)

        const seenMaskedRefs = new Set<string>(
          actualMovements.flatMap((mov) => (mov.reference !== null ? [mov.reference] : [])),
        )
        for (const expectedMasked of ['••••-001', '••••1559', '••••0500', '••••5-OK']) {
          expect(seenMaskedRefs.has(expectedMasked), `Missing masked ref ${expectedMasked}`).toBe(true)
        }
        const summarySerialized = JSON.stringify(summary.json)
        for (const rawRef of ['CV-J11-RFD-001', 'CV-J14-1559', 'CV-J15-ADJ-0500', 'CV-J15-OK']) {
          expect(summarySerialized).not.toContain(rawRef)
        }
      })

      await assertControlCompanyUnchanged(poolHandle.pool, controlBefore)
      assertZeroExternalEgress(egressAudit)
    } finally {
      await poolHandle.end()
    }
  })

  // ===========================================================================
  // STEP-24 — CASE-18: All 8 (locale, width) layouts with fresh dataset per pass
  // Conflict resolved: CONFLICT-CASE-18-REUSE
  // ===========================================================================
  test('CASE-18: All 8 ar/en x 390/820/1024/1440px layouts with fresh datasets, >=44px touch targets, RTL/LTR, and zero overflow', async ({
    browser,
    closureBoundary,
    egressAudit,
    createLayoutHarness,
  }, testInfo) => {
    test.setTimeout(300_000)
    const baselineSha = resolveBaselineSha()
    const runtime = assertClosureRuntimeReady(process.env)
    const poolHandle = createValidatedClosurePool(runtime)
    const records: ViewportMeasurementRecord[] = []

    try {
      for (const layout of SALON_CLOSURE_LAYOUTS) {
        const harness = createLayoutHarness(layout)
        const dataset = await harness.seed()
        const seed = await seedDepositContext(poolHandle.pool, dataset)
        const controlBefore = await captureControlCompanySnapshot(poolHandle.pool, dataset.companyB.id)

        const denialReceipt = await harness.verifyDenials(dataset)
        assertDenialsVerifiedBeforeJourney(denialReceipt, {
          datasetId: dataset.datasetId,
          layoutKey: layout.key,
        })

        await withActorPage(
          browser,
          closureBoundary.baseURL,
          closureBoundary.allowedOrigins,
          egressAudit,
          dataset.companyA.slug,
          dataset.companyA.id,
          seed.actors.manager,
          layout.locale,
          async (page) => {
            const isAr = layout.locale === 'ar'
            const labels = {
              pageTitle: isAr ? 'مواعيد الخدمات' : 'Service appointments',
              detailsHeading: isAr ? 'التفاصيل' : 'Details',
              waitlistHeading: isAr ? 'قائمة الانتظار' : 'Waitlist',
              depositTitle: isAr ? 'عربون الخدمة' : 'Service deposit',
              refundTitle: isAr ? 'استرداد العربون' : 'Deposit refunds',
              depositAmount: isAr ? 'مبلغ العربون' : 'Deposit amount',
              depositAgree: isAr ? 'حفظ شروط العربون' : 'Save deposit terms',
              depositInvalidAmount: isAr
                ? 'أدخل مبلغًا صالحًا لهذه العملة.'
                : 'Enter a valid amount for this currency.',
              depositQuote12: isAr ? 'السعر المقدّر 12.000 KWD' : 'Quoted price 12.000 KWD',
              refundDue2: isAr ? 'المبلغ المستحق 2.000 KWD' : 'Refund due 2.000 KWD',
              dailyTitle: isAr ? 'الملخص اليومي' : 'Daily Summary',
              movementsHeading: isAr ? 'حركات العربون' : 'Deposit movements',
            }

            // Booking without agreed deposit terms so manager can trigger a non-mutating client/server validation error.
            const draftBooking = await previewAndCreateBooking(page, closureBoundary.baseURL, closureBoundary.allowedOrigins, egressAudit, {
              branchId: dataset.companyA.branches.east.id,
              staffUserId: seed.actors.performers[0].id,
              customerId: seed.customers.j4Zero,
              serviceItemIds: [seed.service40Price12Id],
              scheduledDate: seed.futureDay,
              scheduledTime: '12:00',
            })
            expect(draftBooking.status).toBe(201)
            const draftApptId = asString(draftBooking.json.id, `case18.${layout.key}.draftApptId`)

            // Paid then cancelled booking so DepositRefund surface and POS daily-summary deposit movements are populated.
            const refundBooking = await previewAndCreateBooking(page, closureBoundary.baseURL, closureBoundary.allowedOrigins, egressAudit, {
              branchId: dataset.companyA.branches.east.id,
              staffUserId: seed.actors.performers[1].id,
              customerId: seed.customers.j4Two,
              serviceItemIds: [seed.service40Price12Id],
              scheduledDate: seed.futureDay,
              scheduledTime: '13:00',
              depositAmount: '2.000',
            })
            expect(refundBooking.status).toBe(201)
            const refundApptId = asString(refundBooking.json.id, `case18.${layout.key}.refundApptId`)
            const refundDepRead = await apiJson(
              page,
              'GET',
              `${closureBoundary.baseURL}/api/service-appointments/${refundApptId}/deposit`,
              closureBoundary.allowedOrigins,
              egressAudit,
            )
            const shiftCase18 = await openDedicatedShift(poolHandle.pool, dataset, seed.actors.manager.id, '20.000', `C18-${layout.key}`)
            try {
              const collected = await apiJson(
                page,
                'POST',
                `${closureBoundary.baseURL}/api/service-appointments/${refundApptId}/deposit/collect`,
                closureBoundary.allowedOrigins,
                egressAudit,
                {
                  idempotencyKey: randomUUID(),
                  data: {
                    method: 'cash',
                    amount: '2.000',
                    branchId: dataset.companyA.branches.east.id,
                    openingId: shiftCase18.openingId,
                    profileId: shiftCase18.profileId,
                    expectedAppointmentVersion: asNumber(refundBooking.json.version, `case18.${layout.key}.refundVer`),
                    expectedDepositVersion: asNumber(readDepositRecord(refundDepRead.json).version, `case18.${layout.key}.refundDepVer`),
                  },
                },
              )
              expect(collected.status).toBe(200)
              const cancelled = await apiJson(
                page,
                'POST',
                `${closureBoundary.baseURL}/api/service-appointments/${refundApptId}/status`,
                closureBoundary.allowedOrigins,
                egressAudit,
                {
                  idempotencyKey: randomUUID(),
                  data: {
                    action: 'cancel',
                    expectedVersion: asNumber(refundBooking.json.version, `case18.${layout.key}.cancelVer`),
                    reason: `CASE-18 ${layout.key}`,
                  },
                },
              )
              expect(cancelled.status).toBe(200)
            } finally {
              await closeShift(poolHandle.pool, dataset.companyA.id, shiftCase18.openingId)
            }

            // Surface 1a: Seeded draft appointment — verify waitlist, deposit collect panel, and inline validation error.
            await page.setViewportSize({ width: layout.width, height: layout.height })
            await page.goto(
              `${closureBoundary.baseURL}/c/${dataset.companyA.slug}/service-appointments?appointment=${draftApptId}`,
              { waitUntil: 'domcontentloaded' },
            )
            // Use strict unique selector ('div.p-5 > main') — bare 'main' matches both shell and page landmarks.
            const apptRoot = page.locator('div.p-5 > main')
            await expect(apptRoot).toHaveCount(1, { timeout: 30_000 })
            await page.getByRole('heading', { level: 1, name: labels.pageTitle }).waitFor({ state: 'visible', timeout: 15_000 })
            await page.getByRole('heading', { level: 2, name: labels.detailsHeading }).waitFor({ state: 'visible', timeout: 15_000 })
            await page.getByRole('heading', { level: 2, name: labels.waitlistHeading }).waitFor({ state: 'visible', timeout: 15_000 })
            const depositSection = apptRoot.locator(`section[aria-label="${labels.depositTitle}"]`)
            await depositSection.waitFor({ state: 'visible', timeout: 15_000 })

            // Non-mutating validation error check on deposit amount terms (422 DEPOSIT_INVALID_AMOUNT).
            const depositBefore = await apiJson(
              page,
              'GET',
              `${closureBoundary.baseURL}/api/service-appointments/${draftApptId}/deposit`,
              closureBoundary.allowedOrigins,
              egressAudit,
            )
            expect(depositBefore.status).toBe(200)

            const amountInput = depositSection.getByLabel(labels.depositAmount)
            await amountInput.fill('invalid')
            const [putResponse] = await Promise.all([
              page.waitForResponse((res) =>
                res.url().endsWith(`/api/service-appointments/${draftApptId}/deposit`)
                && res.request().method() === 'PUT',
              ),
              depositSection.getByRole('button', { name: labels.depositAgree }).click(),
            ])
            expect(putResponse.status()).toBe(422)
            expect(await putResponse.json()).toEqual({ code: 'DEPOSIT_INVALID_AMOUNT' })
            const validationStatus = depositSection.locator('p[role="status"]').first()
            await expect(validationStatus).toBeVisible({ timeout: 10_000 })
            expect((await validationStatus.innerText()).trim()).toBe(labels.depositInvalidAmount)

            const depositAfter = await apiJson(
              page,
              'GET',
              `${closureBoundary.baseURL}/api/service-appointments/${draftApptId}/deposit`,
              closureBoundary.allowedOrigins,
              egressAudit,
            )
            expect(depositAfter.status).toBe(200)
            expect(depositAfter.json).toEqual(depositBefore.json)

            await waitForSectionParagraphExact(
              depositSection,
              labels.depositQuote12,
              'CASE18_DRAFT_QUOTE_AMOUNT_NOT_VISIBLE',
            )

            const draftRecord = await auditSalonViewportSurface(page, {
              station: STATION_ID,
              screen: DRAFT_SCREEN_ID,
              role: 'manager',
              layout,
              touchPolicy: SALON_411_TOUCH_POLICY,
              currency: CURRENCY_KWD,
              rootSelector: 'div.p-5 > main',
              noMonetaryValuesOnScreen: true,
              noDatesOnScreen: true,
              minExpectedCurrencyMatches: 1,
              minExpectedControls: 1,
              keyboard: { maxTabs: 10, minExpectedTabStops: 2 },
              screenshotPath: testInfo.outputPath(`salon-411-draft-${layout.key}.png`),
              redactSelectors: [],
              noExtraScreenPii: true,
              timeZone: TIMEZONE_KUWAIT,
            })
            records.push(draftRecord)

            // Explicit keyboard Tab focus check kept inside the draft appointment root.
            await page.getByRole('heading', { level: 2, name: labels.detailsHeading }).focus()
            await page.keyboard.press('Tab')
            const hasDraftFocus = await apptRoot.evaluate((root) => {
              const active = document.activeElement
              return active !== null && active !== document.body && active !== document.documentElement && root.contains(active)
            })
            expect(hasDraftFocus).toBe(true)

            // Surface 1b: Cancelled paid booking — verify waitlist, deposit summary, and refund panel together.
            await page.goto(
              `${closureBoundary.baseURL}/c/${dataset.companyA.slug}/service-appointments?appointment=${refundApptId}`,
              { waitUntil: 'domcontentloaded' },
            )
            await expect(apptRoot).toHaveCount(1, { timeout: 30_000 })
            await page.getByRole('heading', { level: 1, name: labels.pageTitle }).waitFor({ state: 'visible', timeout: 15_000 })
            await page.getByRole('heading', { level: 2, name: labels.detailsHeading }).waitFor({ state: 'visible', timeout: 15_000 })
            await page.getByRole('heading', { level: 2, name: labels.waitlistHeading }).waitFor({ state: 'visible', timeout: 15_000 })
            await apptRoot.locator(`section[aria-label="${labels.depositTitle}"]`).waitFor({ state: 'visible', timeout: 15_000 })
            await apptRoot.locator(`section[aria-label="${labels.refundTitle}"]`).waitFor({ state: 'visible', timeout: 15_000 })

            await waitForSectionParagraphExact(
              apptRoot.locator(`section[aria-label="${labels.depositTitle}"]`),
              labels.depositQuote12,
              'CASE18_REFUND_DEPOSIT_AMOUNT_NOT_VISIBLE',
            )
            await waitForSectionParagraphExact(
              apptRoot.locator(`section[aria-label="${labels.refundTitle}"]`),
              labels.refundDue2,
              'CASE18_REFUND_DUE_AMOUNT_NOT_VISIBLE',
            )

            const apptRecord = await auditSalonViewportSurface(page, {
              station: STATION_ID,
              screen: SCREEN_ID,
              role: 'manager',
              layout,
              touchPolicy: SALON_411_TOUCH_POLICY,
              currency: CURRENCY_KWD,
              rootSelector: 'div.p-5 > main',
              noMonetaryValuesOnScreen: true,
              noDatesOnScreen: true,
              minExpectedCurrencyMatches: 1,
              minExpectedControls: 1,
              keyboard: { maxTabs: 10, minExpectedTabStops: 2 },
              screenshotPath: testInfo.outputPath(`salon-411-${layout.key}.png`),
              redactSelectors: [],
              noExtraScreenPii: true,
              timeZone: TIMEZONE_KUWAIT,
            })
            records.push(apptRecord)

            // Explicit keyboard Tab focus check kept inside the appointment root.
            await page.getByRole('heading', { level: 2, name: labels.detailsHeading }).focus()
            await page.keyboard.press('Tab')
            const hasFocusedElement = await apptRoot.evaluate((root) => {
              const active = document.activeElement
              return active !== null && active !== document.body && active !== document.documentElement && root.contains(active)
            })
            expect(hasFocusedElement).toBe(true)

            // Surface 2: POS Daily Summary with seeded deposit movements visible.
            await page.goto(
              `${closureBoundary.baseURL}/c/${dataset.companyA.slug}/pos/daily-summary`,
              { waitUntil: 'domcontentloaded' },
            )
            const summaryRoot = page.locator('div.flex-1 > main')
            await expect(summaryRoot).toHaveCount(1, { timeout: 30_000 })
            await page.getByRole('heading', { level: 1, name: labels.dailyTitle }).waitFor({ state: 'visible', timeout: 15_000 })
            await page.getByRole('heading', { level: 2, name: labels.movementsHeading }).waitFor({ state: 'visible', timeout: 15_000 })
            const depositMovementsSection = summaryRoot.locator('section', {
              has: page.getByRole('heading', { level: 2, name: labels.movementsHeading }),
            })
            await expect(depositMovementsSection).toHaveCount(1)
            await expect(
              depositMovementsSection.locator('button, a[href], input, select, textarea, [role="button"], [role="link"]'),
            ).toHaveCount(0)

            // Verify rendered movement timestamps explicitly (layout.ts validateGregorianDateToken
            // accepts date-only tokens whereas <time> renders formatDateTime output).
            const movementTimes = depositMovementsSection.locator('time[datetime]')
            const movementTimeCount = await movementTimes.count()
            expect(movementTimeCount).toBeGreaterThanOrEqual(1)
            const kuwaitDateFormatter = new Intl.DateTimeFormat('en-CA', {
              timeZone: TIMEZONE_KUWAIT,
              year: 'numeric',
              month: '2-digit',
              day: '2-digit',
            })
            for (let i = 0; i < movementTimeCount; i += 1) {
              const timeNode = movementTimes.nth(i)
              const dateTimeAttr = (await timeNode.getAttribute('datetime')) ?? ''
              expect(dateTimeAttr.trim().length).toBeGreaterThan(0)
              const parsed = new Date(dateTimeAttr)
              expect(Number.isNaN(parsed.getTime())).toBe(false)
              expect(kuwaitDateFormatter.format(parsed)).toBe(seed.todayKuwait)
              const renderedText = (await timeNode.innerText()).trim()
              expect(renderedText.length).toBeGreaterThan(0)
              expect(/\d/.test(renderedText)).toBe(true)
              expect(/[\u0660-\u0669\u06F0-\u06F9]/.test(renderedText)).toBe(false)
              expect(/(?:14\d{2}\s*(?:هـ|ھ|AH)|Ramadan|رمضان|Muharram|محرم|Shawwal|شوال|Hijjah|الحجة)/i.test(renderedText)).toBe(false)
            }

            // Explicit keyboard Tab focus check kept inside the Daily Summary root.
            await summaryRoot.locator('#daily-summary-date').focus()
            await page.keyboard.press('Tab')
            const hasSummaryFocus = await summaryRoot.evaluate((root) => {
              const active = document.activeElement
              return active !== null && active !== document.body && active !== document.documentElement && root.contains(active)
            })
            expect(hasSummaryFocus).toBe(true)

            const summaryRecord = await auditSalonViewportSurface(page, {
              station: STATION_ID,
              screen: DAILY_SUMMARY_SCREEN_ID,
              role: 'manager',
              layout,
              touchPolicy: DAILY_SUMMARY_TOUCH_POLICY,
              currency: CURRENCY_KWD,
              // Scoped to page <main>; global Navbar.tsx chrome controls outside <main>
              // (Navbar.tsx:361,383,413,470) are outside 4.11 scope.
              rootSelector: 'div.flex-1 > main',
              amountSelectors: ['div.flex-1 > main section div:has(> time) > span:nth-of-type(2)'],
              // layout.ts validateGregorianDateToken accepts date-only tokens whereas <time>
              // renders formatDateTime output (verified explicitly above).
              noDatesOnScreen: true,
              minExpectedCurrencyMatches: 1,
              minExpectedControls: 1,
              keyboard: { maxTabs: 10, minExpectedTabStops: 2 },
              screenshotPath: testInfo.outputPath(`salon-411-daily-summary-${layout.key}.png`),
              redactSelectors: [],
              noExtraScreenPii: true,
              timeZone: TIMEZONE_KUWAIT,
            })
            records.push(summaryRecord)
          },
        )

        await assertControlCompanyUnchanged(poolHandle.pool, controlBefore)
        await harness.teardown(dataset)
      }

      const failureDiagnostics = records
        .filter((record) => record.status !== 'passed')
        .map((record) => {
          const failedCodes: string[] = []
          if (!record.rtl.passed) failedCodes.push('RTL_FAILED')
          if (!record.overflow.passed) failedCodes.push('OVERFLOW_FAILED')
          if (!record.touchTargets.passed) failedCodes.push('TOUCH_TARGETS_FAILED')
          if (!record.keyboard.passed) failedCodes.push('KEYBOARD_FAILED')
          if (record.tables.some((table) => !table.passed)) failedCodes.push('TABLES_FAILED')
          if (!record.formatting.passed) failedCodes.push('FORMATTING_FAILED')
          const formattingFailureCodes: string[] = []
          if (!record.formatting.passed) {
            if (record.formatting.hasArabicIndicDigits) formattingFailureCodes.push('ARABIC_INDIC_DIGITS')
            if (record.formatting.hasEasternArabicIndicDigits) formattingFailureCodes.push('EASTERN_ARABIC_INDIC_DIGITS')
            if (record.formatting.hasHijriDateMarker) formattingFailureCodes.push('HIJRI_DATE_MARKER')
            if (record.formatting.missingSelectors.length > 0) formattingFailureCodes.push('MISSING_SELECTOR')
            if (record.formatting.invalidDates.length > 0) formattingFailureCodes.push('INVALID_DATE')
            if (record.formatting.malformedAmounts.length > 0) formattingFailureCodes.push('MALFORMED_AMOUNT')
            if (record.formatting.currencyPrecisionViolations.length > 0) formattingFailureCodes.push('PRECISION_VIOLATION')
            if (record.formatting.currencyMatchesCount < 1) formattingFailureCodes.push('LOW_CURRENCY_MATCHES')
            if (record.formatting.missingExpectedDates.length > 0) formattingFailureCodes.push('MISSING_EXPECTED_DATE')
          }
          return {
            screen: record.screen,
            layout: `${record.locale}-${record.width}`,
            status: record.status,
            failedCodes,
            ...(record.rtl.passed
              ? {}
              : {
                  rtl: {
                    expectedDir: record.rtl.expectedDir,
                    dirMatches:
                      record.rtl.htmlDir === record.rtl.expectedDir &&
                      record.rtl.rootDir === record.rtl.expectedDir,
                    htmlDirMatches: record.rtl.htmlDir === record.rtl.expectedDir,
                    rootDirMatches: record.rtl.rootDir === record.rtl.expectedDir,
                    langMatches: validateLangTagForLocale(record.rtl.htmlLang, record.rtl.expectedLocale).matches,
                  },
                }),
            ...(record.overflow.passed
              ? {}
              : {
                  overflow: {
                    expectedWidth: record.overflow.expectedWidth,
                    scrollWidth: record.overflow.scrollWidth,
                    clientWidth: record.overflow.clientWidth,
                    scrollX: record.overflow.scrollX,
                  },
                }),
            ...(record.touchTargets.passed
              ? {}
              : {
                  touchTargets: {
                    checkedCount: record.touchTargets.checkedCount,
                    violationCount: record.touchTargets.violations.length,
                    sample: record.touchTargets.violations.slice(0, 3).map((v) => ({
                      tag: v.tag,
                      role: v.role,
                      width: v.width,
                      height: v.height,
                      minPx: v.minPx,
                    })),
                  },
                }),
            ...(record.keyboard.passed
              ? {}
              : {
                  keyboard: {
                    tabStopsObserved: record.keyboard.tabStopsObserved,
                    trapDetected: record.keyboard.trapDetected,
                    missingFocusSelectorCount: record.keyboard.missingFocusSelectors.length,
                    dialogChecked: record.keyboard.dialogChecked,
                    dialogOpenedWithEnter: record.keyboard.dialogOpenedWithEnter,
                    dialogClosedWithEscape: record.keyboard.dialogClosedWithEscape,
                    focusRestoredToTrigger: record.keyboard.focusRestoredToTrigger,
                  },
                }),
            ...(record.tables.every((table) => table.passed)
              ? {}
              : {
                  tables: record.tables
                    .filter((table) => !table.passed)
                    .map((table) => ({
                      name: table.name,
                      observedHeaderCount: table.observedHeaderCount,
                      expectedHeaderCount: table.expectedHeaderCount,
                      tableScrollWidth: table.tableScrollWidth,
                      containerClientWidth: table.containerClientWidth,
                      lastCellReachable: table.lastCellReachable,
                    })),
                }),
            ...(record.formatting.passed
              ? {}
              : {
                  formatting: {
                    currency: record.formatting.currency,
                    currencyMatchesCount: record.formatting.currencyMatchesCount,
                    hasArabicIndicDigits: record.formatting.hasArabicIndicDigits,
                    hasEasternArabicIndicDigits: record.formatting.hasEasternArabicIndicDigits,
                    hasHijriDateMarker: record.formatting.hasHijriDateMarker,
                    precisionViolationCount: record.formatting.currencyPrecisionViolations.length,
                    malformedAmountCount: record.formatting.malformedAmounts.length,
                    missingExpectedDateCount: record.formatting.missingExpectedDates.length,
                    missingSelectorCount: record.formatting.missingSelectors.length,
                    invalidDateCount: record.formatting.invalidDates.length,
                    failureCodes: formattingFailureCodes,
                    precisionViolationShapes: record.formatting.currencyPrecisionViolations
                      .slice(0, 3)
                      .map(maskAmountShapeForDiagnostic),
                    missingSelectorKinds: record.formatting.missingSelectors
                      .slice(0, 3)
                      .map((sel) =>
                        sel === 'div.p-5 > main' || sel === 'div.flex-1 > main'
                          ? 'ROOT_SELECTOR'
                          : 'FIELD_SELECTOR',
                      ),
                  },
                }),
          }
        })

      writeSanitizedClosureEvidence(
        {
          baselineSha,
          viewports: records,
          generatedAt: new Date().toISOString(),
        },
        testInfo.outputPath('salon-411-case18-evidence.json'),
      )

      const completeness = evaluateViewportMatrixCompleteness(records, [DRAFT_SCREEN_ID, SCREEN_ID, DAILY_SUMMARY_SCREEN_ID])
      expect(completeness.complete, JSON.stringify({ completeness, failureDiagnostics })).toBe(true)

      assertZeroExternalEgress(egressAudit)
    } finally {
      await poolHandle.end()
    }
  })

  // ===========================================================================
  // Deposit lifecycle tables are installed by drizzle/0182_service_deposits.sql.
  // T032 (OQ-12): Loopback provider simulation matrix (MyFatoorah, Tap, UPayments)
  // ===========================================================================
  test('T032 (OQ-12): Local loopback provider simulation matrix (MyFatoorah, Tap, UPayments) with isolation proof', async ({
    browser,
    closureBoundary,
    egressAudit,
    createLayoutHarness,
  }, testInfo) => {
    test.setTimeout(300_000)

    const endpoints = closureBoundary.mocks.endpoints
    const allowedOrigins = closureBoundary.allowedOrigins
    const baseURL = closureBoundary.baseURL
    const gatewayAppOrigin = closureBoundary.gatewayAppOrigin

    await assertProviderMocksReady(endpoints, allowedOrigins)
    await resetProviderMocks(endpoints, allowedOrigins)

    const runtime = assertClosureRuntimeReady(process.env)
    const paymentSecretsKey = getClosurePaymentSecretsKey(process.env)
    const layout = SALON_CLOSURE_LAYOUTS[0]
    const harness = createLayoutHarness(layout)

    let seededDataset: SalonClosureDataset | null = null
    let seededTenantId: string | null = null
    let seededControlTenantId: string | null = null

    const poolHandle: ValidatedClosurePool = createValidatedClosurePool(runtime)

    try {
      const dataset = await harness.seed()
      seededDataset = dataset
      const seed = await seedDepositContext(poolHandle.pool, dataset)
      const tenantId = dataset.companyA.id
      const controlTenantId = dataset.companyB.id
      seededTenantId = tenantId
      seededControlTenantId = controlTenantId
      const slug = dataset.companyA.slug
      const eastId = dataset.companyA.branches.east.id
      const westId = dataset.companyA.branches.west.id
      const { actors, futureDay } = seed
      const smsOrigin = endpoints.myfatoorah
      if (!smsOrigin || !allowedOrigins.includes(smsOrigin)) throw new Error('Missing allowed loopback SMS origin')

      const dubaiOffsetMinutes = 240
      const currentCivilDateInTz = (timeZone: string): string =>
        new Intl.DateTimeFormat('en-CA', {
          timeZone,
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).format(new Date())
      const dubaiDateNow = currentCivilDateInTz('Asia/Dubai')
      const dubaiInstantIso = (civilDate: string, hhmm: string): string => {
        const [y, m, d] = civilDate.split('-').map(Number)
        const [hh, mm] = hhmm.split(':').map(Number)
        return new Date(Date.UTC(y, m - 1, d, hh, mm, 0) - dubaiOffsetMinutes * 60_000).toISOString()
      }

      const emailDomain = `${slug}.t032.e2e.test`
      const syntheticPassword = randomBytes(18).toString('base64url')
      const westPerformer: SalonPersonaAccount = {
        key: 'self',
        id: randomUUID(),
        email: `west-perf@${emailDomain}`,
        fullName: 'OP-A-WEST-PERF',
        role: 'technician',
        accessMode: 'scoped',
        branchId: westId,
        password: syntheticPassword,
      }
      const service2000Id = randomUUID()
      const salonWamdNumber = '+96550000001'

      const providerCreds: Record<ClosureProviderName, {
        readonly connectionId: string
        readonly apiKey: string
        readonly webhookSecret: string
      }> = {
        myfatoorah: {
          connectionId: randomUUID(),
          apiKey: 'mf-closure-api-key-1001',
          webhookSecret: 'mf-closure-webhook-secret-1001',
        },
        tap: {
          connectionId: randomUUID(),
          apiKey: 'sk_test_closure_tap_key',
          webhookSecret: 'sk_test_closure_tap_key',
        },
        upayments: {
          connectionId: randomUUID(),
          apiKey: 'upay-closure-api-key-1001',
          webhookSecret: 'upay-closure-webhook-secret-1001',
        },
      }
      const companyBProviderCreds: Record<ClosureProviderName, {
        readonly connectionId: string
        readonly apiKey: string
        readonly webhookSecret: string
      }> = {
        myfatoorah: {
          connectionId: randomUUID(),
          apiKey: 'mf-company-b-api-key-2002',
          webhookSecret: 'mf-company-b-webhook-secret-2002',
        },
        tap: {
          connectionId: randomUUID(),
          apiKey: 'sk_test_closure_tap_b_key',
          webhookSecret: 'sk_test_closure_tap_b_key',
        },
        upayments: {
          connectionId: randomUUID(),
          apiKey: 'upay-company-b-api-key-2002',
          webhookSecret: 'upay-company-b-webhook-secret-2002',
        },
      }

      const customerPhoneById = new Map<string, string>()
      const createT032Customer = async (tag: string, index: number): Promise<string> => {
        const id = randomUUID()
        const phone = `+96551${String(200000 + index).slice(-6)}`
        await withTenantClient(poolHandle.pool, tenantId, async (client) => {
          await client.query(
            `INSERT INTO public.customers (id, tenant_id, name, first_name, last_name, email, phone, mobile_phone, balance)
             VALUES ($1, $2, $3, 'T032', $4, $5, $6, $6, '0.000')`,
            [id, tenantId, `T032-${tag}`, tag, `${tag}@${emailDomain}`, phone],
          )
        })
        customerPhoneById.set(id, phone)
        return id
      }

      const rawSecretsToHide = [paymentSecretsKey, salonWamdNumber, 'GB82WEST12345698765432']
      for (const provider of CLOSURE_PROVIDER_NAMES) {
        rawSecretsToHide.push(
          companyBProviderCreds[provider].apiKey,
          companyBProviderCreds[provider].webhookSecret,
        )
      }
      const rawRefsToHide = new Set<string>()
      const rawUrlsToHide = new Set<string>()
      let webhookPostCount = 0
      const sendWebhook = async (
        requestCtx: Page['request'],
        provider: ClosureProviderName,
        connectionId: string,
        envelope: SignedWebhookEnvelope,
      ) => {
        webhookPostCount += 1
        return postSignedProviderWebhook({
          request: requestCtx,
          baseURL,
          allowedOrigins,
          audit: egressAudit,
          provider,
          connectionId,
          envelope,
        })
      }

      const slotCursorByPerformer = new Map<string, number>()
      const nextSlot = (performerIndex: number): { readonly staffUserId: string; readonly scheduledTime: string } => {
        const perf = actors.performers[performerIndex]
        const idx = slotCursorByPerformer.get(perf.id) ?? 0
        slotCursorByPerformer.set(perf.id, idx + 1)
        const hour = 8 + idx
        if (hour > 20) {
          throw new Error(`Ran out of non-overlapping slots for performer index ${performerIndex}`)
        }
        return {
          staffUserId: perf.id,
          scheduledTime: `${String(hour).padStart(2, '0')}:00`,
        }
      }

      let controlBefore: Awaited<ReturnType<typeof captureControlCompanySnapshot>> | null = null
      let egressProbeBlocked = false
      const providerOutcomes: Record<string, Record<string, unknown>> = {}
      const expectedEastGrossByProvider = new Map<ClosureProviderName, bigint>([
        ['myfatoorah', BigInt(0)],
        ['tap', BigInt(0)],
        ['upayments', BigInt(0)],
      ])
      const addExpectedGross = (provider: ClosureProviderName, minor: bigint): void => {
        expectedEastGrossByProvider.set(provider, (expectedEastGrossByProvider.get(provider) ?? BigInt(0)) + minor)
      }

      const payoutMethods = ['cash', 'bank_transfer', 'wamd'] as const
      type PayoutMethod = typeof payoutMethods[number]
      const expectedEastRefundsByMethod = new Map<PayoutMethod, bigint>(payoutMethods.map(method => [method, BigInt(0)]))
      let expectedEastCashReceipts = BigInt(0)
      const addExpectedRefund = (method: PayoutMethod, minor: bigint) => {
        expectedEastRefundsByMethod.set(method, expectedEastRefundsByMethod.get(method)! + minor)
      }
      let provider1DeliveryVerified = false

      // Seed encrypted payment_connections, West performer shift, and 2.000 KWD excess service.
      await withTenantClient(poolHandle.pool, tenantId, async (client) => {
        await client.query(`INSERT INTO public.modes_of_payment
          (tenant_id, name, type, method_key, default_account_id, is_enabled)
          VALUES ($1, 'KNET', 'bank', 'knet', $2, true) ON CONFLICT DO NOTHING`,
        [tenantId, dataset.companyA.accounts.bankId])
        await client.query(`INSERT INTO public.sms_settings
          (tenant_id, provider, is_enabled, generic_api_url, generic_method, generic_message_param, generic_recipient_param)
          VALUES ($1, 'generic_http', true, $2, 'POST', 'text', 'to')`, [tenantId, `${smsOrigin}/__mock/sms`])
        for (const provider of CLOSURE_PROVIDER_NAMES) {
          const creds = providerCreds[provider]
          rawSecretsToHide.push(creds.apiKey, creds.webhookSecret)
          const aad = buildPaymentConnectionAad({
            tenantId,
            connectionId: creds.connectionId,
            provider,
            mode: 'sandbox',
          })
          const encrypted = encryptClosurePaymentSecret(
            JSON.stringify({ apiKey: creds.apiKey, webhookSecret: creds.webhookSecret }),
            aad,
            paymentSecretsKey,
          )
          await client.query(
            `INSERT INTO public.payment_connections (
              id, tenant_id, provider, mode, label, sandbox_secret_enc, sandbox_secret_last4,
              base_currency, created_by
            ) VALUES ($1, $2, $3, 'sandbox', $4, $5, $6, 'KWD', $7)`,
            [
              creds.connectionId,
              tenantId,
              provider,
              `T032 ${provider}`,
              encrypted,
              creds.apiKey.slice(-4),
              dataset.companyA.personas.owner.id,
            ],
          )
        }

        const westHash = await bcrypt.hash(syntheticPassword, 10)
        await client.query(
          `INSERT INTO public.users (id, tenant_id, email, password_hash, full_name, role, access_mode, is_active)
           VALUES ($1, $2, $3, $4, $5, 'technician', 'scoped', true)`,
          [westPerformer.id, tenantId, westPerformer.email, westHash, westPerformer.fullName],
        )
        await client.query(
          `INSERT INTO public.user_scopes (id, tenant_id, user_id, activity_id, branch_id, created_by)
           VALUES ($1, $2, $3, NULL, $4, $5)`,
          [randomUUID(), tenantId, westPerformer.id, westId, dataset.companyA.personas.owner.id],
        )
        await client.query(
          `INSERT INTO public.employee_profiles (
            id, tenant_id, user_id, employee_code, employment_type, employment_status, base_salary, salary_frequency
          ) VALUES ($1, $2, $3, 'T032-WEST-PERF', 'full_time', 'active', '1000.000', 'monthly')`,
          [randomUUID(), tenantId, westPerformer.id],
        )
        const westDefId = randomUUID()
        await client.query(
          `INSERT INTO public.attendance_shift_definitions (
            id, tenant_id, branch_id, name, start_time, end_time, retired, version, updated_by
          ) VALUES ($1, $2, $3, 'T032 West Shift', '08:00', '22:00', false, 1, $4)`,
          [westDefId, tenantId, westId, dataset.companyA.personas.owner.id],
        )
        await client.query(
          `INSERT INTO public.attendance_occurrences (
            id, tenant_id, definition_id, definition_version, branch_id, user_id, name,
            working_date, end_date, time_zone, start_time, end_time,
            start_offset_minutes, end_offset_minutes, starts_at, ends_at,
            grace_minutes, policy_version, published_by, published_at
          ) VALUES (
            $1, $2, $3, 1, $4, $5, 'T032 West Shift',
            $6::date, $6::date, 'Asia/Dubai', '08:00', '22:00',
            $7, $7, $8::timestamptz, $9::timestamptz,
            0, 1, $10, clock_timestamp()
          )`,
          [
            randomUUID(),
            tenantId,
            westDefId,
            westId,
            westPerformer.id,
            futureDay,
            dubaiOffsetMinutes,
            dubaiInstantIso(futureDay, '08:00'),
            dubaiInstantIso(futureDay, '22:00'),
            dataset.companyA.personas.owner.id,
          ],
        )

        // Dedicated 2.000 KWD service for excess check (2.000 link deposit vs 1.500 bill after 0.500 discount).
        await client.query(
          `INSERT INTO public.items (
            id, tenant_id, name, selling_price, cost_price, kind, duration_minutes,
            track_stock, track_batches, track_serial_numbers, is_active
          ) VALUES ($1, $2, 'SVC-T032-2000', '2.000', '0.000', 'service', 30, false, false, false, true)`,
          [service2000Id, tenantId],
        )
        await client.query(
          `INSERT INTO public.service_booking_buffers (tenant_id, item_id, updated_by, buffer_minutes, version)
           VALUES ($1, $2, $3, $4, 1)`,
          [tenantId, service2000Id, dataset.companyA.personas.owner.id, BUFFER_MINUTES],
        )
      })

      // Seed synthetic Company B payment_connections for all 3 providers for cross-tenant refusal.
      await withTenantClient(poolHandle.pool, controlTenantId, async (client) => {
        for (const provider of CLOSURE_PROVIDER_NAMES) {
          const creds = companyBProviderCreds[provider]
          const aad = buildPaymentConnectionAad({
            tenantId: controlTenantId,
            connectionId: creds.connectionId,
            provider,
            mode: 'sandbox',
          })
          const encrypted = encryptClosurePaymentSecret(
            JSON.stringify({ apiKey: creds.apiKey, webhookSecret: creds.webhookSecret }),
            aad,
            paymentSecretsKey,
          )
          await client.query(
            `INSERT INTO public.payment_connections (
              id, tenant_id, provider, mode, label, sandbox_secret_enc, sandbox_secret_last4,
              base_currency, created_by
            ) VALUES ($1, $2, $3, 'sandbox', $4, $5, $6, 'KWD', $7)`,
            [
              creds.connectionId,
              controlTenantId,
              provider,
              `T032 Control ${provider}`,
              encrypted,
              creds.apiKey.slice(-4),
              dataset.companyB.personas.owner.id,
            ],
          )
        }
      })

      controlBefore = await captureControlCompanySnapshot(poolHandle.pool, controlTenantId)

      // Set salon WAMD mobile via owner API + verify blocked external egress probe.
      await withActorPage(browser, baseURL, allowedOrigins, egressAudit, slug, tenantId, dataset.companyA.personas.owner, 'en', async (page) => {
        egressProbeBlocked = await probeBlockedExternalEgress(page, egressAudit)
        expect(egressProbeBlocked).toBe(true)

        const wamdRes = await apiJson(page, 'PUT', `${baseURL}/api/tenant`, allowedOrigins, egressAudit, {
          data: { salonWamdMobile: salonWamdNumber },
        })
        expect(wamdRes.status).toBe(200)
      })

      const readAttempt = async (attemptId: string): Promise<{
        readonly orderRef: string
        readonly status: string
        readonly providerRef: string | null
        readonly providerSessionId: string | null
        readonly providerTransactionId: string | null
        readonly paymentUrl: string | null
        readonly reviewRequired: boolean
        readonly reviewReason: string | null
        readonly depositId: string
      }> => {
        return withTenantClient(poolHandle.pool, tenantId, async (client) => {
          const res = await client.query<{
            order_ref: string
            status: string
            provider_ref: string | null
            provider_session_id: string | null
            provider_transaction_id: string | null
            payment_url: string | null
            review_required: boolean
            review_reason: string | null
            deposit_id: string
          }>(
            `SELECT order_ref, status, provider_ref, provider_session_id, provider_transaction_id,
                    payment_url, review_required, review_reason, deposit_id
             FROM public.gateway_transactions
             WHERE tenant_id = $1 AND id = $2`,
            [tenantId, attemptId],
          )
          const row = res.rows[0]
          if (!row) throw new Error(`Missing gateway_transactions row for attempt ${attemptId}`)
          rawRefsToHide.add(row.order_ref)
          if (row.provider_ref) rawRefsToHide.add(row.provider_ref)
          if (row.provider_session_id) rawRefsToHide.add(row.provider_session_id)
          if (row.provider_transaction_id) rawRefsToHide.add(row.provider_transaction_id)
          if (row.payment_url) rawUrlsToHide.add(row.payment_url)
          return {
            orderRef: row.order_ref,
            status: row.status,
            providerRef: row.provider_ref,
            providerSessionId: row.provider_session_id,
            providerTransactionId: row.provider_transaction_id,
            paymentUrl: row.payment_url,
            reviewRequired: row.review_required,
            reviewReason: row.review_reason,
            depositId: row.deposit_id,
          }
        })
      }

      const sweepDepositWork = () => runClosureDepositWorkOnce({
        tenantId,
        storageDir: closureBoundary.storageDir,
        databaseUrl: runtime.databaseUrl,
        privilegedDatabaseUrl: runtime.privilegedDatabaseUrl,
        appMode: closureBoundary.appMode,
        gatewayAppOrigin,
        paymentSecretsKey,
        endpoints,
        r2MockEndpoint: closureBoundary.r2MockEndpoint,
      })

      const drainDepositWorkForAttempt = async (
        attemptId: string,
      ): Promise<{ readonly state: string; readonly resultCode: string | null }> => {
        for (let sweep = 0; sweep < 8; sweep += 1) {
          await sweepDepositWork()
          const row = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
            const res = await client.query<{ state: string; result_code: string | null }>(
              `SELECT state, result_code
               FROM public.service_deposit_work
               WHERE tenant_id = $1 AND gateway_transaction_id = $2 AND kind = 'link_create'
               ORDER BY created_at DESC
               LIMIT 1`,
              [tenantId, attemptId],
            )
            return res.rows[0] ?? null
          })
          if (!row) {
            throw new Error(`Missing service_deposit_work link_create row for attempt ${attemptId}`)
          }
          if (row.state !== 'pending' && row.state !== 'processing') {
            return { state: row.state, resultCode: row.result_code }
          }
        }
        throw new Error(`service_deposit_work link_create row for attempt ${attemptId} did not settle within 8 sweeps`)
      }

      const readBranchDepositDates = async (
        branchId: string,
        timeZone: string,
        fallbackDates: readonly string[],
      ): Promise<readonly string[]> => {
        const dates = new Set<string>(fallbackDates)
        dates.add(currentCivilDateInTz(timeZone))
        await withTenantClient(poolHandle.pool, tenantId, async (client) => {
          const res = await client.query<{ day: string }>(
            `SELECT DISTINCT day FROM (
               SELECT (e.occurred_at AT TIME ZONE $3)::date::text AS day
               FROM public.service_deposit_events e
               WHERE e.tenant_id = $1 AND e.branch_id = $2
               UNION
               SELECT (r.confirmed_at AT TIME ZONE $3)::date::text AS day
               FROM public.service_deposit_refunds r
               WHERE r.tenant_id = $1 AND r.branch_id = $2 AND r.confirmed_at IS NOT NULL
             ) d
             ORDER BY day`,
            [tenantId, branchId, timeZone],
          )
          for (const row of res.rows) {
            if (row.day) dates.add(row.day)
          }
        })
        return Array.from(dates).sort()
      }

      const assertSummaryMaskedAndClean = (summaryJson: Record<string, unknown>, label: string): void => {
        for (const listName of ['depositProviderItems', 'depositMovements'] as const) {
          const items = asArray(summaryJson[listName], `${label}.${listName}`).map(asRecord)
          for (const item of items) {
            if (item.reference !== null && item.reference !== undefined) {
              expect(asString(item.reference, `${label}.${listName}.reference`).startsWith('••••')).toBe(true)
            }
          }
        }
        const serialized = JSON.stringify(summaryJson)
        for (const secret of rawSecretsToHide) {
          if (secret) expect(serialized).not.toContain(secret)
        }
        for (const rawRef of rawRefsToHide) {
          if (rawRef) expect(serialized).not.toContain(rawRef)
        }
        for (const rawUrl of rawUrlsToHide) {
          if (rawUrl) expect(serialized).not.toContain(rawUrl)
        }
      }

      const readDepositCollectStats = async (depositId: string): Promise<{
        readonly collectCount: number
        readonly glCreditCount: number
        readonly glCreditSum: string
        readonly refundRowCount: number
        readonly depositState: string
        readonly collectingBranchId: string | null
      }> => {
        return withTenantClient(poolHandle.pool, tenantId, async (client) => {
          const depRes = await client.query<{ state: string; collecting_branch_id: string | null }>(
            `SELECT state, collecting_branch_id FROM public.service_deposits WHERE tenant_id = $1 AND id = $2`,
            [tenantId, depositId],
          )
          const collectRes = await client.query<{ count: number }>(
            `SELECT count(*)::int AS count FROM public.service_deposit_events
             WHERE tenant_id = $1 AND deposit_id = $2 AND kind = 'collect'`,
            [tenantId, depositId],
          )
          const refRes = await client.query<{ count: number }>(
            `SELECT count(*)::int AS count FROM public.service_deposit_refunds
             WHERE tenant_id = $1 AND deposit_id = $2`,
            [tenantId, depositId],
          )
          const glRes = await client.query<{ count: number; credit_sum: string }>(
            `SELECT count(*)::int AS count, COALESCE(SUM(gl.credit), 0)::text AS credit_sum
             FROM public.gl_entries gl
             JOIN public.service_deposit_events e ON e.tenant_id = gl.tenant_id AND e.id = gl.voucher_id
             WHERE gl.tenant_id = $1 AND e.deposit_id = $2 AND e.kind = 'collect'
               AND gl.account_id = $3 AND gl.credit > 0`,
            [tenantId, depositId, dataset.companyA.accounts.advanceReceivedId],
          )
          return {
            collectCount: collectRes.rows[0]?.count ?? 0,
            glCreditCount: glRes.rows[0]?.count ?? 0,
            glCreditSum: fromMinorKwd(toMinorKwd(glRes.rows[0]?.credit_sum ?? '0.000')),
            refundRowCount: refRes.rows[0]?.count ?? 0,
            depositState: depRes.rows[0]?.state ?? '',
            collectingBranchId: depRes.rows[0]?.collecting_branch_id ?? null,
          }
        })
      }

      const buildMockStatusBody = (params: {
        readonly provider: ClosureProviderName
        readonly status: 'pending' | 'paid' | 'failed'
        readonly providerRef: string
        readonly paymentId: string | null
        readonly orderRef: string
        readonly amount: string
        readonly currency: string
        readonly includeFailedAttempt?: boolean
      }): unknown => {
        if (params.provider === 'myfatoorah') {
          const invoiceStatus = params.status === 'paid' ? 'Paid' : params.status === 'pending' ? 'Pending' : 'Canceled'
          const transactions: Array<Record<string, unknown>> = []
          if (params.includeFailedAttempt) {
            transactions.push({
              TransactionStatus: 'Failed',
              PaymentId: `${params.paymentId ?? params.providerRef}-failed`,
              TransactionDate: new Date(Date.now() - 30_000).toISOString(),
            })
          }
          if (params.paymentId !== null) {
            transactions.push({
              TransactionStatus: params.status === 'paid' ? 'Succss' : params.status === 'pending' ? 'InProgress' : 'Failed',
              PaymentId: params.paymentId,
              TransactionDate: new Date().toISOString(),
            })
          }
          return {
            IsSuccess: true,
            Data: {
              InvoiceId: params.providerRef,
              InvoiceStatus: invoiceStatus,
              CustomerReference: params.orderRef,
              InvoiceValue: params.amount,
              Currency: params.currency,
              InvoiceTransactions: transactions,
            },
          }
        }
        if (params.provider === 'tap') {
          const chargeStatus = params.status === 'paid' ? 'CAPTURED' : params.status === 'pending' ? 'INITIATED' : 'FAILED'
          return {
            id: params.paymentId === null ? '' : params.providerRef,
            object: 'charge',
            status: chargeStatus,
            amount: params.amount,
            currency: params.currency,
            reference: { order: params.orderRef },
            activities: params.status === 'paid' ? [{ status: 'CAPTURED', created: Date.now() }] : [],
          }
        }
        const upayResult = params.status === 'paid' ? 'CAPTURED' : params.status === 'pending' ? 'PENDING' : 'NOT CAPTURED'
        return {
          status: true,
          data: {
            transaction: {
              ...(params.paymentId !== null ? { track_id: params.paymentId } : {}),
              merchant_requested_order_id: params.orderRef,
              result: upayResult,
              total_price: params.amount,
              currency_type: params.currency,
              transaction_date: new Date().toISOString(),
            },
          },
        }
      }

      const buildSignedPaymentEnvelope = (params: {
        readonly provider: ClosureProviderName
        readonly connectionId: string
        readonly webhookSecret: string
        readonly eventId: string
        readonly providerRef: string
        readonly paymentId: string
        readonly orderRef: string
        readonly status: 'paid' | 'failed'
        readonly amount: string
        readonly currency: string
        readonly forged?: boolean
      }): SignedWebhookEnvelope => {
        if (params.provider === 'myfatoorah') {
          return buildMyfatoorahSignedWebhook({
            webhookSecret: params.webhookSecret,
            eventId: params.eventId,
            invoiceId: params.providerRef,
            invoiceStatus: params.status === 'paid' ? 'Paid' : 'Canceled',
            transactionStatus: params.status === 'paid' ? 'SUCCESS' : 'FAILED',
            paymentId: params.paymentId,
            orderRef: params.orderRef,
            forged: params.forged,
          })
        }
        if (params.provider === 'tap') {
          return buildTapSignedChargeWebhook({
            webhookSecret: params.webhookSecret,
            eventId: params.eventId,
            chargeId: params.providerRef,
            orderRef: params.orderRef,
            status: params.status === 'paid' ? 'CAPTURED' : 'FAILED',
            amount: params.amount,
            currency: params.currency,
            forged: params.forged,
          })
        }
        return buildUpaymentsSignedWebhook({
          webhookSecret: params.webhookSecret,
          gatewayAppOrigin,
          connectionId: params.connectionId,
          eventId: params.eventId,
          trackId: params.paymentId,
          orderRef: params.orderRef,
          result: params.status === 'paid' ? 'CAPTURED' : 'NOT CAPTURED',
          amount: params.amount,
          currency: params.currency,
          forged: params.forged,
        })
      }

      const createLinkBooking = async (
        page: Page,
        provider: ClosureProviderName,
        customerId: string,
        performerIndex: number,
        itemId: string = seed.service40Price12Id,
      ) => {
        const slot = nextSlot(performerIndex)
        const created = await previewAndCreateBooking(page, baseURL, allowedOrigins, egressAudit, {
          branchId: eastId,
          staffUserId: slot.staffUserId,
          customerId,
          serviceItemIds: [itemId],
          scheduledDate: futureDay,
          scheduledTime: slot.scheduledTime,
          depositAmount: '2.000',
        })
        expect(created.status).toBe(201)
        const appointmentId = asString(created.json.id, `t032.${provider}.apptId`)
        const appointmentVersion = asNumber(created.json.version, `t032.${provider}.apptVer`)
        const depRead = await apiJson(page, 'GET', `${baseURL}/api/service-appointments/${appointmentId}/deposit`, allowedOrigins, egressAudit)
        expect(depRead.status).toBe(200)
        const depositVersion = asNumber(readDepositRecord(depRead.json).version, `t032.${provider}.depVer`)

        const linkRes = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${appointmentId}/deposit/payment-link`, allowedOrigins, egressAudit, {
          idempotencyKey: randomUUID(),
          data: {
            branchId: eastId,
            provider,
            expectedDepositVersion: depositVersion,
            expectedAppointmentVersion: appointmentVersion,
          },
        })
        expect(linkRes.status).toBe(202)
        expect(linkRes.json.state).toBe('preparing')
        const attemptId = asString(linkRes.json.id, `t032.${provider}.attemptId`)
        const attempt = await readAttempt(attemptId)
        expect(attempt.paymentUrl).toBeNull()
        return { appointmentId, appointmentVersion, depositVersion, attemptId, attempt, staffUserId: slot.staffUserId }
      }

      let customerCounter = 0
      const nextCustomer = (tag: string): Promise<string> => {
        customerCounter += 1
        return createT032Customer(tag, customerCounter)
      }

      const fetchPublicPayPage = async (page: Page, orderRef: string): Promise<{ readonly status: number; readonly html: string }> => {
        const res = await isolatedApiRequest(page.request, 'GET', `${baseURL}/pay/${orderRef}`, allowedOrigins, egressAudit)
        return { status: res.status(), html: await res.text() }
      }

      let mfMainInfo: { readonly invoiceId: string; readonly paymentId: string; readonly orderRef: string; readonly depositId: string; readonly attemptId: string } | null = null
      let tapMainInfo: { readonly chargeId: string; readonly orderRef: string; readonly depositId: string; readonly attemptId: string } | null = null

      // =======================================================================
      // Matrix across all 3 providers (MyFatoorah, Tap, UPayments)
      // =======================================================================
      for (let pIdx = 0; pIdx < CLOSURE_PROVIDER_NAMES.length; pIdx += 1) {
        const provider = CLOSURE_PROVIDER_NAMES[pIdx]
        const creds = providerCreds[provider]
        const endpoint = endpoints[provider]
        const tag = `${provider}-main`
        let mainOrderRef = ''
        let mainDepositId = ''
        let mainAttemptId = ''
        let mainProviderRef = ''
        let mainPaymentId = ''
        let crossTenantStatus = 0

        await withActorPage(browser, baseURL, allowedOrigins, egressAudit, slug, tenantId, actors.reception, 'en', async (page) => {
          // 1. Create link with NO open shift -> 202 preparing, zero pre-sale invoice, neutral /pay/[orderRef]
          const mainCustId = await nextCustomer(`${provider}-main`)
          const main = await createLinkBooking(page, provider, mainCustId, pIdx)
          mainOrderRef = main.attempt.orderRef
          mainDepositId = main.attempt.depositId
          mainAttemptId = main.attemptId
          mainProviderRef = provider === 'myfatoorah'
            ? `mf-inv-${pIdx}-main`
            : provider === 'tap'
              ? `chg_t032_${pIdx}_main`
              : `upay_track_${pIdx}_main`
          mainPaymentId = provider === 'myfatoorah'
            ? `mf-pay-${pIdx}-main`
            : mainProviderRef
          rawRefsToHide.add(mainProviderRef)
          rawRefsToHide.add(mainPaymentId)

          await withTenantClient(poolHandle.pool, tenantId, async (client) => {
            const saleCount = await client.query<{ count: number }>(
              `SELECT count(*)::int AS count FROM public.sales WHERE tenant_id = $1 AND customer_id = $2`,
              [tenantId, mainCustId],
            )
            expect(saleCount.rows[0]?.count ?? 0).toBe(0)
          })

          const linkGet = await apiJson(page, 'GET', `${baseURL}/api/service-appointments/${main.appointmentId}/deposit/payment-link`, allowedOrigins, egressAudit)
          expect(linkGet.status).toBe(200)
          expect(asArray(linkGet.json.providers, `${provider}.providers`)).toContain(provider)
          const linkGetText = JSON.stringify(linkGet.json)
          expect(linkGetText).not.toContain(creds.apiKey)
          expect(linkGetText).not.toContain(creds.webhookSecret)

          const payProcessing = await fetchPublicPayPage(page, mainOrderRef)
          expect(payProcessing.status).toBe(200)
          expect(payProcessing.html).toContain('2.000')
          expect(payProcessing.html.toLowerCase()).toMatch(/being processed|processing/)
          expect(payProcessing.html).not.toContain(`T032-${provider}-main`)
          expect(payProcessing.html).not.toContain(`${provider}-main@${emailDomain}`)
          expect(payProcessing.html).not.toContain(customerPhoneById.get(mainCustId) ?? '+96551')

          // Configure mock sequence: [pending, paid]
          await configureProviderMock(endpoint, provider, allowedOrigins, {
            key: mainProviderRef,
            kind: 'status',
            sequence: [
              {
                statusCode: 200,
                body: buildMockStatusBody({
                  provider,
                  status: 'pending',
                  providerRef: mainProviderRef,
                  paymentId: mainPaymentId,
                  orderRef: mainOrderRef,
                  amount: '2.000',
                  currency: 'KWD',
                }),
              },
              {
                statusCode: 200,
                body: buildMockStatusBody({
                  provider,
                  status: 'paid',
                  providerRef: mainProviderRef,
                  paymentId: mainPaymentId,
                  orderRef: mainOrderRef,
                  amount: '2.000',
                  currency: 'KWD',
                  includeFailedAttempt: provider === 'myfatoorah',
                }),
              },
            ],
          })

          // 2. Forged signature -> 401, 0 new mock traffic calls, 0 collect/GL
          const trafficBeforeForged = (await readProviderMockTraffic(endpoints, allowedOrigins))[provider].count
          const forgedRes = await sendWebhook(
            page.request,
            provider,
            creds.connectionId,
            buildSignedPaymentEnvelope({
              provider,
              connectionId: creds.connectionId,
              webhookSecret: creds.webhookSecret,
              eventId: `${tag}-forged`,
              providerRef: mainProviderRef,
              paymentId: mainPaymentId,
              orderRef: mainOrderRef,
              status: 'paid',
              amount: '2.000',
              currency: 'KWD',
              forged: true,
            }),
          )
          expect(forgedRes.status).toBe(401)
          const trafficAfterForged = (await readProviderMockTraffic(endpoints, allowedOrigins))[provider].count
          expect(trafficAfterForged).toBe(trafficBeforeForged)
          const afterForgedStats = await readDepositCollectStats(mainDepositId)
          expect(afterForgedStats.collectCount).toBe(0)
          expect(afterForgedStats.glCreditCount).toBe(0)

          // 3. Cross-tenant connection mismatch (Company B matching provider connection ID) -> 401
          const crossCreds = companyBProviderCreds[provider]
          const crossRes = await sendWebhook(
            page.request,
            provider,
            crossCreds.connectionId,
            buildSignedPaymentEnvelope({
              provider,
              connectionId: crossCreds.connectionId,
              webhookSecret: crossCreds.webhookSecret,
              eventId: `${tag}-cross-tenant`,
              providerRef: mainProviderRef,
              paymentId: mainPaymentId,
              orderRef: mainOrderRef,
              status: 'paid',
              amount: '2.000',
              currency: 'KWD',
            }),
          )
          crossTenantStatus = crossRes.status
          expect(crossRes.status).toBe(401)
          expect((await readProviderMockTraffic(endpoints, allowedOrigins))[provider].count).toBe(trafficBeforeForged)
          const afterCrossStats = await readDepositCollectStats(mainDepositId)
          expect(afterCrossStats.collectCount).toBe(0)
          expect(afterCrossStats.glCreditCount).toBe(0)

          // 4. First valid webhook -> mock inquiry returns pending (stays pending & visible in daily summary)
          const pendingRes = await sendWebhook(
            page.request,
            provider,
            creds.connectionId,
            buildSignedPaymentEnvelope({
              provider,
              connectionId: creds.connectionId,
              webhookSecret: creds.webhookSecret,
              eventId: `${tag}-pending`,
              providerRef: mainProviderRef,
              paymentId: mainPaymentId,
              orderRef: mainOrderRef,
              status: 'paid',
              amount: '2.000',
              currency: 'KWD',
            }),
          )
          expect(pendingRes.status).toBe(200)
          expect(pendingRes.json).toEqual({ status: 'pending' })
          const pendingStats = await readDepositCollectStats(mainDepositId)
          expect(pendingStats.collectCount).toBe(0)

          // 5. Second valid webhook -> mock inquiry returns paid (early capture before paymentUrl persistence)
          const paidRes = await sendWebhook(
            page.request,
            provider,
            creds.connectionId,
            buildSignedPaymentEnvelope({
              provider,
              connectionId: creds.connectionId,
              webhookSecret: creds.webhookSecret,
              eventId: `${tag}-paid`,
              providerRef: mainProviderRef,
              paymentId: mainPaymentId,
              orderRef: mainOrderRef,
              status: 'paid',
              amount: '2.000',
              currency: 'KWD',
            }),
          )
          expect(paidRes.status).toBe(200)
          expect(paidRes.json).toEqual({ status: 'applied' })
          addExpectedGross(provider, BigInt(2000))

          const paidAttempt = await readAttempt(mainAttemptId)
          expect(paidAttempt.status).toBe('success')
          expect(paidAttempt.providerRef).toBe(mainProviderRef)
          expect(paidAttempt.providerTransactionId).toBe(mainPaymentId)
          const paidStats = await readDepositCollectStats(mainDepositId)
          expect(paidStats.collectCount).toBe(1)
          expect(paidStats.glCreditCount).toBe(1)
          expect(paidStats.glCreditSum).toBe('2.000')
          expect(paidStats.depositState).toBe('held')

          const payReceived = await fetchPublicPayPage(page, mainOrderRef)
          expect(payReceived.status).toBe(200)
          expect(payReceived.html.toLowerCase()).toContain('received')
          expect(payReceived.html).not.toContain(`T032-${provider}-main`)

          // Reconfigure static paid response for idempotent replays.
          await configureProviderMock(endpoint, provider, allowedOrigins, {
            key: mainProviderRef,
            kind: 'status',
            statusCode: 200,
            body: buildMockStatusBody({
              provider,
              status: 'paid',
              providerRef: mainProviderRef,
              paymentId: mainPaymentId,
              orderRef: mainOrderRef,
              amount: '2.000',
              currency: 'KWD',
              includeFailedAttempt: provider === 'myfatoorah',
            }),
          })

          // 6. Replay with SAME eventId and CHANGED eventId -> 200 duplicate, 1 collect / 1 GL credit
          for (const replayEventId of [`${tag}-paid`, `${tag}-paid-retry`]) {
            const replayRes = await sendWebhook(
              page.request,
              provider,
              creds.connectionId,
              buildSignedPaymentEnvelope({
                provider,
                connectionId: creds.connectionId,
                webhookSecret: creds.webhookSecret,
                eventId: replayEventId,
                providerRef: mainProviderRef,
                paymentId: mainPaymentId,
                orderRef: mainOrderRef,
                status: 'paid',
                amount: '2.000',
                currency: 'KWD',
              }),
            )
            expect(replayRes.status).toBe(200)
            expect(replayRes.json).toEqual({ status: 'duplicate' })
          }
          const afterReplayStats = await readDepositCollectStats(mainDepositId)
          expect(afterReplayStats.collectCount).toBe(1)
          expect(afterReplayStats.glCreditCount).toBe(1)

          // 7. Mismatch amount (2.001 KWD), wrong currency (USD), absent transaction ID -> needs_review
          const reviewCases: ReadonlyArray<{
            readonly label: string
            readonly amount: string
            readonly currency: string
            readonly paymentId: string | null
            readonly expectedReason: string
          }> = [
            { label: 'mismatch-amt', amount: '2.001', currency: 'KWD', paymentId: `pay-${pIdx}-amt`, expectedReason: 'amount_mismatch' },
            { label: 'wrong-curr', amount: '2.000', currency: 'USD', paymentId: `pay-${pIdx}-cur`, expectedReason: 'currency_mismatch' },
            { label: 'missing-tx', amount: '2.000', currency: 'KWD', paymentId: null, expectedReason: 'payment_id_missing' },
          ]
          for (const rc of reviewCases) {
            const custId = await nextCustomer(`${provider}-${rc.label}`)
            const booking = await createLinkBooking(page, provider, custId, pIdx)
            const ref = `${provider}-rev-${rc.label}-${pIdx}`
            const webhookPayId = rc.paymentId ?? `${provider}-wh-pay-${rc.label}-${pIdx}`
            rawRefsToHide.add(ref)
            rawRefsToHide.add(webhookPayId)
            await configureProviderMock(endpoint, provider, allowedOrigins, {
              key: provider === 'upayments' ? webhookPayId : ref,
              kind: 'status',
              statusCode: 200,
              body: buildMockStatusBody({
                provider,
                status: 'paid',
                providerRef: ref,
                paymentId: rc.paymentId,
                orderRef: booking.attempt.orderRef,
                amount: rc.amount,
                currency: rc.currency,
              }),
            })
            const revRes = await sendWebhook(
              page.request,
              provider,
              creds.connectionId,
              buildSignedPaymentEnvelope({
                provider,
                connectionId: creds.connectionId,
                webhookSecret: creds.webhookSecret,
                eventId: `${provider}-${rc.label}`,
                providerRef: ref,
                paymentId: webhookPayId,
                orderRef: booking.attempt.orderRef,
                status: 'paid',
                amount: rc.amount,
                currency: rc.currency,
              }),
            )
            expect(revRes.status).toBe(200)
            expect(revRes.json).toEqual({ status: 'needs_review' })
            const revAttempt = await readAttempt(booking.attemptId)
            expect(revAttempt.reviewRequired).toBe(true)
            expect(revAttempt.reviewReason).toBe(rc.expectedReason)
            const revStats = await readDepositCollectStats(booking.attempt.depositId)
            expect(revStats.collectCount).toBe(0)
            expect(revStats.glCreditCount).toBe(0)
          }

          // 8. Cancelled link receiving late signed paid webhook -> closed + review_required
          const cancelCustId = await nextCustomer(`${provider}-cancel`)
          const cancelBooking = await createLinkBooking(page, provider, cancelCustId, pIdx)
          const cancelLinkRes = await apiJson(
            page,
            'POST',
            `${baseURL}/api/service-appointments/${cancelBooking.appointmentId}/deposit/payment-link/${cancelBooking.attemptId}/cancel`,
            allowedOrigins,
            egressAudit,
            { idempotencyKey: randomUUID(), data: { branchId: eastId } },
          )
          expect(cancelLinkRes.status).toBe(200)
          expect(cancelLinkRes.json.state).toBe('cancelled')
          const cancelRef = `${provider}-cancelled-${pIdx}`
          rawRefsToHide.add(cancelRef)
          await configureProviderMock(endpoint, provider, allowedOrigins, {
            key: cancelRef,
            kind: 'status',
            statusCode: 200,
            body: buildMockStatusBody({
              provider,
              status: 'paid',
              providerRef: cancelRef,
              paymentId: cancelRef,
              orderRef: cancelBooking.attempt.orderRef,
              amount: '2.000',
              currency: 'KWD',
            }),
          })
          const lateCancelRes = await sendWebhook(
            page.request,
            provider,
            creds.connectionId,
            buildSignedPaymentEnvelope({
              provider,
              connectionId: creds.connectionId,
              webhookSecret: creds.webhookSecret,
              eventId: `${provider}-late-cancel`,
              providerRef: cancelRef,
              paymentId: cancelRef,
              orderRef: cancelBooking.attempt.orderRef,
              status: 'paid',
              amount: '2.000',
              currency: 'KWD',
            }),
          )
          expect(lateCancelRes.status).toBe(200)
          expect(lateCancelRes.json).toEqual({ status: 'needs_review' })
          const lateCancelAttempt = await readAttempt(cancelBooking.attemptId)
          expect(lateCancelAttempt.status).toBe('cancelled')
          expect(lateCancelAttempt.reviewRequired).toBe(true)
          expect((await readDepositCollectStats(cancelBooking.attempt.depositId)).collectCount).toBe(0)

          // 9. Expired link receiving late signed paid webhook -> closed + review_required
          const expCustId = await nextCustomer(`${provider}-expired`)
          const expBooking = await createLinkBooking(page, provider, expCustId, pIdx)
          await withTenantClient(poolHandle.pool, tenantId, async (client) => {
            await client.query(
              `UPDATE public.gateway_transactions
               SET created_at = now() - interval '2 hours',
                   deposit_expires_at = now() - interval '1 hour'
               WHERE tenant_id = $1 AND id = $2`,
              [tenantId, expBooking.attemptId],
            )
          })
          const expRef = `${provider}-expired-${pIdx}`
          rawRefsToHide.add(expRef)
          await configureProviderMock(endpoint, provider, allowedOrigins, {
            key: expRef,
            kind: 'status',
            statusCode: 200,
            body: buildMockStatusBody({
              provider,
              status: 'paid',
              providerRef: expRef,
              paymentId: expRef,
              orderRef: expBooking.attempt.orderRef,
              amount: '2.000',
              currency: 'KWD',
            }),
          })
          const lateExpRes = await sendWebhook(
            page.request,
            provider,
            creds.connectionId,
            buildSignedPaymentEnvelope({
              provider,
              connectionId: creds.connectionId,
              webhookSecret: creds.webhookSecret,
              eventId: `${provider}-late-expired`,
              providerRef: expRef,
              paymentId: expRef,
              orderRef: expBooking.attempt.orderRef,
              status: 'paid',
              amount: '2.000',
              currency: 'KWD',
            }),
          )
          expect(lateExpRes.status).toBe(200)
          expect(lateExpRes.json).toEqual({ status: 'needs_review' })
          const lateExpAttempt = await readAttempt(expBooking.attemptId)
          expect(lateExpAttempt.status).toBe('cancelled')
          expect(lateExpAttempt.reviewRequired).toBe(true)
          expect((await readDepositCollectStats(expBooking.attempt.depositId)).collectCount).toBe(0)
        })

        // 10. Pending & review visibility check in pos-daily-summary (after step 4 pending -> now pending item is cancelled/closed?
        //     Create a fresh pending link to verify depositProviderPending + depositProviderItems kind='pending' explicitly).
        await withActorPage(browser, baseURL, allowedOrigins, egressAudit, slug, tenantId, dataset.companyA.personas.owner, 'en', async (page) => {
          const pendCustId = await nextCustomer(`${provider}-pend-vis`)
          const pendBooking = await createLinkBooking(page, provider, pendCustId, pIdx)
          const pendDayKuwait = await withTenantClient(poolHandle.pool, tenantId, async (client) => {
            const res = await client.query<{ day: string }>(
              `SELECT (created_at AT TIME ZONE 'Asia/Kuwait')::date::text AS day
               FROM public.gateway_transactions
               WHERE tenant_id = $1 AND id = $2`,
              [tenantId, pendBooking.attemptId],
            )
            const day = res.rows[0]?.day
            if (!day) {
              throw new Error(`Missing gateway_transactions created_at day for attempt ${pendBooking.attemptId}`)
            }
            return day
          })
          const sumPend = await apiJson(page, 'GET', `${baseURL}/api/pos-daily-summary?date=${pendDayKuwait}&branchId=${eastId}`, allowedOrigins, egressAudit)
          expect(sumPend.status).toBe(200)
          const pendingGroups = asArray(sumPend.json.depositProviderPending, `${provider}.pendingGroups`).map(asRecord)
          expect(pendingGroups.some((g) => g.branchId === eastId && g.provider === provider && asNumber(g.count, 'count') >= 1)).toBe(true)
          const pendingItems = asArray(sumPend.json.depositProviderItems, `${provider}.providerItems`).map(asRecord)
          const matchedPending = pendingItems.find((item) => item.kind === 'pending' && item.provider === provider)
          expect(matchedPending).toBeDefined()
          expect(asString(matchedPending?.reference, `${provider}.pendingRef`).startsWith('••••')).toBe(true)

          // Cancel temporary visibility link so queue stays clean.
          await apiJson(
            page,
            'POST',
            `${baseURL}/api/service-appointments/${pendBooking.appointmentId}/deposit/payment-link/${pendBooking.attemptId}/cancel`,
            allowedOrigins,
            egressAudit,
            { idempotencyKey: randomUUID(), data: { branchId: eastId } },
          )

          // Check review items visible & masked.
          const reviewGroups = asArray(sumPend.json.depositProviderReviews, `${provider}.reviewGroups`).map(asRecord)
          expect(reviewGroups.some((g) => g.branchId === eastId && g.provider === provider && asNumber(g.count, 'count') >= 3)).toBe(true)
          const matchedReview = pendingItems.find((item) => item.kind === 'review' && item.provider === provider)
          expect(matchedReview).toBeDefined()
          expect(asString(matchedReview?.reference, `${provider}.reviewRef`).startsWith('••••')).toBe(true)

          // 11. Transfer attribution (East -> West) using company-scoped owner
          const xferCustId = await nextCustomer(`${provider}-xfer`)
          const xferBooking = await createLinkBooking(page, provider, xferCustId, pIdx)
          const moveTarget = {
            appointmentId: xferBooking.appointmentId,
            expectedVersion: xferBooking.appointmentVersion,
            branchId: westId,
            staffUserId: westPerformer.id,
            scheduledDate: futureDay,
            scheduledTime: `${String(10 + pIdx).padStart(2, '0')}:00`,
          }
          const xferPreview = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/preview`, allowedOrigins, egressAudit, {
            data: moveTarget,
          })
          expect(xferPreview.status).toBe(200)
          const xferMove = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${xferBooking.appointmentId}/move`, allowedOrigins, egressAudit, {
            idempotencyKey: randomUUID(),
            data: { ...moveTarget, previewRevision: asString(xferPreview.json.previewRevision, `${provider}.xferRev`) },
          })
          expect(xferMove.status).toBe(200)

          const xferRef = `${provider}-xfer-${pIdx}`
          rawRefsToHide.add(xferRef)
          await configureProviderMock(endpoint, provider, allowedOrigins, {
            key: xferRef,
            kind: 'status',
            statusCode: 200,
            body: buildMockStatusBody({
              provider,
              status: 'paid',
              providerRef: xferRef,
              paymentId: xferRef,
              orderRef: xferBooking.attempt.orderRef,
              amount: '2.000',
              currency: 'KWD',
            }),
          })
          const xferPaid = await sendWebhook(
            page.request,
            provider,
            creds.connectionId,
            buildSignedPaymentEnvelope({
              provider,
              connectionId: creds.connectionId,
              webhookSecret: creds.webhookSecret,
              eventId: `${provider}-xfer-paid`,
              providerRef: xferRef,
              paymentId: xferRef,
              orderRef: xferBooking.attempt.orderRef,
              status: 'paid',
              amount: '2.000',
              currency: 'KWD',
            }),
          )
          expect(xferPaid.status).toBe(200)
          expect(xferPaid.json).toEqual({ status: 'applied' })
          addExpectedGross(provider, BigInt(2000))

          const xferStats = await readDepositCollectStats(xferBooking.attempt.depositId)
          expect(xferStats.collectingBranchId).toBe(eastId)

          const eastDates = await readBranchDepositDates(eastId, 'Asia/Kuwait', [seed.todayKuwait])
          let eastProviderMinor = BigInt(0)
          for (const day of eastDates) {
            const eastSum = await apiJson(page, 'GET', `${baseURL}/api/pos-daily-summary?date=${day}&branchId=${eastId}`, allowedOrigins, egressAudit)
            expect(eastSum.status).toBe(200)
            assertSummaryMaskedAndClean(eastSum.json, `xfer.east.${provider}.${day}`)
            const dayRow = asArray(eastSum.json.depositProviderReceipts, `east.${day}.depositProviderReceipts`)
              .map(asRecord)
              .find((r) => r.branchId === eastId && r.provider === provider)
            if (dayRow && dayRow.amount !== undefined && dayRow.amount !== null) {
              eastProviderMinor += toMinorKwd(asString(dayRow.amount, `${provider}.${day}.eastGross`))
            }
          }
          expect(fromMinorKwd(eastProviderMinor)).toBe(
            fromMinorKwd(expectedEastGrossByProvider.get(provider) ?? BigInt(0)),
          )

          const westDates = await readBranchDepositDates(westId, 'Asia/Dubai', [dubaiDateNow])
          for (const day of westDates) {
            const westSum = await apiJson(page, 'GET', `${baseURL}/api/pos-daily-summary?date=${day}&branchId=${westId}`, allowedOrigins, egressAudit)
            expect(westSum.status).toBe(200)
            assertSummaryMaskedAndClean(westSum.json, `xfer.west.${provider}.${day}`)
            const westProviderRows = asArray(westSum.json.depositProviderReceipts, `west.${day}.depositProviderReceipts`)
              .map(asRecord)
              .filter((r) => r.provider === provider)
            expect(westProviderRows).toEqual([])
          }

          // 12. Real deposit worker checkout (`preparing -> ready`) for MyFatoorah and Tap.
          //     UPayments runs the real worker on the dedicated `upay-multi` booking below.
          if (provider === 'myfatoorah' || provider === 'tap') {
            const workerCustId = await nextCustomer(`${provider}-worker`)
            const workerBooking = await createLinkBooking(page, provider, workerCustId, pIdx)
            const workerProviderRef = provider === 'myfatoorah' ? 'mf-inv-worker-0' : 'chg_t032_worker_1'
            const workerPaymentId = provider === 'myfatoorah' ? 'mf-pay-worker-0' : workerProviderRef
            const workerCheckoutUrl = provider === 'myfatoorah'
              ? `https://sandbox.myfatoorah.mock/pay/${workerProviderRef}`
              : `https://sandbox.tap.mock/pay/${workerProviderRef}`
            rawRefsToHide.add(workerProviderRef)
            rawRefsToHide.add(workerPaymentId)
            rawUrlsToHide.add(workerCheckoutUrl)

            await configureProviderMock(endpoint, provider, allowedOrigins, {
              key: workerBooking.attempt.orderRef,
              kind: 'checkout',
              statusCode: 200,
              body: provider === 'myfatoorah'
                ? {
                    IsSuccess: true,
                    Data: {
                      InvoiceId: workerProviderRef,
                      InvoiceURL: workerCheckoutUrl,
                    },
                  }
                : {
                    id: workerProviderRef,
                    object: 'charge',
                    status: 'INITIATED',
                    amount: 2,
                    currency: 'KWD',
                    reference: { order: workerBooking.attempt.orderRef },
                    transaction: { url: workerCheckoutUrl },
                  },
            })

            const workerTrafficBefore = (await readProviderMockTraffic(endpoints, allowedOrigins))[provider].entries.length
            const workResult = await drainDepositWorkForAttempt(workerBooking.attemptId)
            expect(workResult).toEqual({ state: 'sent', resultCode: 'ready' })

            const workerLinkGet = await apiJson(page, 'GET', `${baseURL}/api/service-appointments/${workerBooking.appointmentId}/deposit/payment-link`, allowedOrigins, egressAudit)
            expect(workerLinkGet.status).toBe(200)
            const workerAttemptView = asRecord(workerLinkGet.json.attempt)
            const workerViewUrl = asString(workerAttemptView.url, `${provider}.worker.url`)
            expect(workerViewUrl.startsWith('https://')).toBe(true)
            expect(workerViewUrl).toBe(workerCheckoutUrl)

            const workerRePost = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${workerBooking.appointmentId}/deposit/payment-link`, allowedOrigins, egressAudit, {
              idempotencyKey: randomUUID(),
              data: {
                branchId: eastId,
                provider,
                expectedDepositVersion: workerBooking.depositVersion,
                expectedAppointmentVersion: workerBooking.appointmentVersion,
              },
            })
            expect(workerRePost.status).toBe(200)
            expect(workerRePost.json.state).toBe('ready')
            expect(workerRePost.json.id).toBe(workerBooking.attemptId)

            const workerAttempt = await readAttempt(workerBooking.attemptId)
            expect(workerAttempt.paymentUrl).toBe(workerCheckoutUrl)
            expect(workerAttempt.providerRef).toBe(workerProviderRef)
            rawUrlsToHide.add(workerAttempt.paymentUrl ?? '')
            rawRefsToHide.add(workerAttempt.providerRef ?? '')

            if (provider === 'myfatoorah') {
              const phone = customerPhoneById.get(workerCustId)!
              const email = `${provider}-worker@${emailDomain}`
              const draftHref = `https://wa.me/${phone.slice(1)}?text=${encodeURIComponent(workerCheckoutUrl)}`
              rawSecretsToHide.push(phone, phone.slice(1), email)
              rawUrlsToHide.add(draftHref)
              await configureProviderMock(smsOrigin, provider, allowedOrigins, { entries: [{
                kind: 'sms', key: 'default', sequence: [
                  { statusCode: 500, body: { error: 'transient_sms_failure' } },
                  { statusCode: 200, body: { status: '1701', id: 'sms-mock-t032-1' } },
                ],
              }] })
              const queueDelivery = async (channel: 'sms' | 'email', key: string) => {
                const queued = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${workerBooking.appointmentId}/deposit/payment-link/${workerBooking.attemptId}/send`, allowedOrigins, egressAudit, {
                  idempotencyKey: key, data: { branchId: eastId, channel, locale: 'en' },
                })
                expect(queued.status).toBe(202)
                expect(queued.json).toEqual({ id: workerBooking.attemptId, state: 'queued' })
              }
              const deliveryRows = (channel: 'sms' | 'email') => withTenantClient(poolHandle.pool, tenantId, async client => {
                const jobs = await client.query(`SELECT * FROM public.service_deposit_work
                  WHERE tenant_id=$1 AND gateway_transaction_id=$2 AND kind=$3`, [tenantId, workerBooking.attemptId, channel])
                const logs = await client.query(`SELECT status, recipient_contact, content FROM public.notification_logs
                  WHERE tenant_id=$1 AND entity_type='service-deposit-link' AND entity_id=$2 AND channel=$3`,
                [tenantId, workerBooking.attemptId, channel])
                const serialized = JSON.stringify(jobs.rows)
                for (const raw of [phone.slice(1), email, workerCheckoutUrl]) expect(serialized.includes(raw)).toBe(false)
                return { jobs: jobs.rows, logs: logs.rows }
              })
              const redactedLog = (status: 'failed' | 'sent') => ({ status, recipient_contact: '[redacted]', content: '[redacted]' })
              const uncertain = expect.objectContaining({ state: 'unknown', result_code: 'delivery_uncertain' })
              const smsKey1 = randomUUID()
              await queueDelivery('sms', smsKey1)
              await queueDelivery('sms', smsKey1)
              expect((await deliveryRows('sms')).jobs).toHaveLength(1)
              await sweepDepositWork()
              expect(await deliveryRows('sms')).toEqual({ jobs: [uncertain], logs: [redactedLog('failed')] })

              await queueDelivery('sms', randomUUID())
              await sweepDepositWork()
              expect(await deliveryRows('sms')).toEqual({
                jobs: expect.arrayContaining([uncertain, expect.objectContaining({ state: 'sent',
                  result_code: 'delivered', provider_message_id: 'sms-mock-t032-1' })]),
                logs: expect.arrayContaining([redactedLog('failed'), redactedLog('sent')]),
              })
              const smsTraffic = await readProviderSmsMockTraffic(smsOrigin, allowedOrigins)
              expect(smsTraffic).toMatchObject({ provider, count: 2, entries: [
                { status: 500, hasRecipient: true, hasPaymentUrl: true },
                { status: 200, hasRecipient: true, hasPaymentUrl: true },
              ] })

              // The isolated worker's environment excludes RESEND_API_KEY.
              const emailKey = randomUUID()
              await queueDelivery('email', emailKey)
              await queueDelivery('email', emailKey)
              expect((await deliveryRows('email')).jobs).toHaveLength(1)
              await sweepDepositWork()
              expect(await deliveryRows('email')).toEqual({ jobs: [uncertain], logs: [redactedLog('failed')] })
              assertZeroExternalEgress(egressAudit)

              // The appointment deep link opens BookingActions and its payment-link panel.
              await page.goto(`${baseURL}/c/${slug}/service-appointments?date=${futureDay}&appointment=${workerBooking.appointmentId}`, { waitUntil: 'domcontentloaded' })
              const draft = page.locator('a[href^="https://wa.me/"]')
              await expect(draft).toBeVisible({ timeout: 30_000 })
              await expect(draft).toHaveAttribute('target', '_blank')
              await expect(draft).toHaveAttribute('rel', 'noopener noreferrer')
              expect(await draft.getAttribute('href') === draftHref).toBe(true)
              await draft.evaluate((anchor: HTMLAnchorElement) => {
                anchor.addEventListener('click', event => {
                  event.preventDefault()
                  Object.assign(window, { depositDraftClick: { clicked: true, href: anchor.getAttribute('href'),
                    target: anchor.target, rel: anchor.rel } })
                }, { once: true })
              })
              await draft.click()
              const click = await page.evaluate(() => (window as Window & { depositDraftClick?: {
                clicked: boolean; href: string; target: string; rel: string
              } }).depositDraftClick)
              expect({ clicked: click?.clicked, correctHref: click?.href === draftHref, target: click?.target, rel: click?.rel })
                .toEqual({ clicked: true, correctHref: true, target: '_blank', rel: 'noopener noreferrer' })
              expect(egressAudit.blocked).toHaveLength(0)
              provider1DeliveryVerified = true
            }

            const workerTrafficAfter = (await readProviderMockTraffic(endpoints, allowedOrigins))[provider].entries.slice(workerTrafficBefore)
            const expectedCheckoutPath = provider === 'myfatoorah' ? '/v2/SendPayment' : '/v2/charges'
            expect(workerTrafficAfter.some((item) => (
              item.method === 'POST' &&
              item.path === expectedCheckoutPath &&
              item.status === 200 &&
              item.authorizationRedacted === true
            ))).toBe(true)

            await configureProviderMock(endpoint, provider, allowedOrigins, {
              key: workerProviderRef,
              kind: 'status',
              statusCode: 200,
              body: buildMockStatusBody({
                provider,
                status: 'paid',
                providerRef: workerProviderRef,
                paymentId: workerPaymentId,
                orderRef: workerBooking.attempt.orderRef,
                amount: '2.000',
                currency: 'KWD',
              }),
            })
            const workerPaid = await sendWebhook(
              page.request,
              provider,
              creds.connectionId,
              buildSignedPaymentEnvelope({
                provider,
                connectionId: creds.connectionId,
                webhookSecret: creds.webhookSecret,
                eventId: `${provider}-worker-paid`,
                providerRef: workerProviderRef,
                paymentId: workerPaymentId,
                orderRef: workerBooking.attempt.orderRef,
                status: 'paid',
                amount: '2.000',
                currency: 'KWD',
              }),
            )
            expect(workerPaid.status).toBe(200)
            expect(workerPaid.json).toEqual({ status: 'applied' })
            addExpectedGross(provider, BigInt(2000))
          }
        })

        if (provider === 'myfatoorah') {
          mfMainInfo = { invoiceId: mainProviderRef, paymentId: mainPaymentId, orderRef: mainOrderRef, depositId: mainDepositId, attemptId: mainAttemptId }
        } else if (provider === 'tap') {
          tapMainInfo = { chargeId: mainProviderRef, orderRef: mainOrderRef, depositId: mainDepositId, attemptId: mainAttemptId }
        }

        providerOutcomes[provider] = {
          crossTenantStatus,
          forgedStatus: 401,
          earlyCapture: 'applied',
          duplicateReplayVerified: true,
          reviewCasesVerified: ['amount_mismatch', 'currency_mismatch', 'payment_id_missing'],
          cancelledAndExpiredLatePaidVerified: true,
          transferAttributionVerified: true,
          ...(provider === 'myfatoorah' || provider === 'tap' ? { workerCheckoutReady: true } : {}),
        }
      }

      // =======================================================================
      // Provider-specific checks
      // =======================================================================
      await withActorPage(browser, baseURL, allowedOrigins, egressAudit, slug, tenantId, actors.reception, 'en', async (page) => {
        // MyFatoorah: Invoice ID != Payment ID + signed Dispute (Event.Code: 6) -> recorded, review_required, 0 refunds
        if (!mfMainInfo) throw new Error('Missing MyFatoorah main capture info.')
        expect(mfMainInfo.invoiceId).not.toBe(mfMainInfo.paymentId)
        const disputeEnvelope = buildMyfatoorahDisputeWebhook({
          webhookSecret: providerCreds.myfatoorah.webhookSecret,
          eventId: 'mf-dispute-1',
          disputeId: 'mf-disp-t032-1',
          disputeStatus: 'OPEN',
          invoiceId: mfMainInfo.invoiceId,
          invoiceStatus: 'Paid',
          transactionStatus: 'SUCCESS',
          paymentId: mfMainInfo.paymentId,
          orderRef: mfMainInfo.orderRef,
        })
        const disputeRes = await sendWebhook(page.request, 'myfatoorah', providerCreds.myfatoorah.connectionId, disputeEnvelope)
        expect(disputeRes.status).toBe(200)
        expect(disputeRes.json).toEqual({ status: 'recorded' })
        const mfAttempt = await readAttempt(mfMainInfo.attemptId)
        expect(mfAttempt.status).toBe('success')
        expect(mfAttempt.reviewRequired).toBe(true)
        const mfStats = await readDepositCollectStats(mfMainInfo.depositId)
        expect(mfStats.collectCount).toBe(1)
        expect(mfStats.refundRowCount).toBe(0)

        // Tap: Signed refund webhook resolving GET /v2/refunds/:id -> recorded, review_required, 0 payouts
        if (!tapMainInfo) throw new Error('Missing Tap main capture info.')
        const tapRefundId = 're_t032_1'
        rawRefsToHide.add(tapRefundId)
        await configureProviderMock(endpoints.tap, 'tap', allowedOrigins, {
          key: tapRefundId,
          kind: 'refund',
          statusCode: 200,
          body: {
            id: tapRefundId,
            object: 'refund',
            charge_id: tapMainInfo.chargeId,
            status: 'REFUNDED',
            amount: '2.000',
            currency: 'KWD',
          },
        })
        const tapRefundEnvelope = buildTapSignedRefundWebhook({
          webhookSecret: providerCreds.tap.webhookSecret,
          eventId: 'tap-refund-1',
          refundId: tapRefundId,
          chargeId: tapMainInfo.chargeId,
          status: 'REFUNDED',
          amount: '2.000',
          currency: 'KWD',
        })
        const tapRefundRes = await sendWebhook(page.request, 'tap', providerCreds.tap.connectionId, tapRefundEnvelope)
        expect(tapRefundRes.status).toBe(200)
        expect(tapRefundRes.json).toEqual({ status: 'recorded' })
        const tapAttempt = await readAttempt(tapMainInfo.attemptId)
        expect(tapAttempt.status).toBe('success')
        expect(tapAttempt.reviewRequired).toBe(true)
        const tapStats = await readDepositCollectStats(tapMainInfo.depositId)
        expect(tapStats.collectCount).toBe(1)
        expect(tapStats.refundRowCount).toBe(0)

        // UPayments: Real worker checkout (`preparing -> ready`, session_id only, no track_id),
        //            then multiple attempts in one session + late failed webhook ignored after paid.
        const upayCustId = await nextCustomer('upay-multi')
        const upayBooking = await createLinkBooking(page, 'upayments', upayCustId, 3)
        const upaySessionId = 'upay_sess_t032_multi'
        const upayCheckoutUrl = `https://sandbox.upayments.com/pay?session_id=${upaySessionId}`
        rawRefsToHide.add(upaySessionId)
        rawUrlsToHide.add(upayCheckoutUrl)

        await configureProviderMock(endpoints.upayments, 'upayments', allowedOrigins, {
          key: upayBooking.attempt.orderRef,
          kind: 'checkout',
          statusCode: 200,
          body: {
            status: true,
            data: {
              link: upayCheckoutUrl,
              session_id: upaySessionId,
            },
          },
        })

        const upayTrafficBefore = (await readProviderMockTraffic(endpoints, allowedOrigins)).upayments.entries.length
        const upayWorkResult = await drainDepositWorkForAttempt(upayBooking.attemptId)
        expect(upayWorkResult).toEqual({ state: 'sent', resultCode: 'ready' })

        const upayLinkGet = await apiJson(page, 'GET', `${baseURL}/api/service-appointments/${upayBooking.appointmentId}/deposit/payment-link`, allowedOrigins, egressAudit)
        expect(upayLinkGet.status).toBe(200)
        const upayAttemptView = asRecord(upayLinkGet.json.attempt)
        expect(asString(upayAttemptView.url, 'upayments.worker.url')).toContain(`session_id=${upaySessionId}`)

        const upayRePost = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${upayBooking.appointmentId}/deposit/payment-link`, allowedOrigins, egressAudit, {
          idempotencyKey: randomUUID(),
          data: {
            branchId: eastId,
            provider: 'upayments',
            expectedDepositVersion: upayBooking.depositVersion,
            expectedAppointmentVersion: upayBooking.appointmentVersion,
          },
        })
        expect(upayRePost.status).toBe(200)
        expect(upayRePost.json.state).toBe('ready')
        expect(upayRePost.json.id).toBe(upayBooking.attemptId)

        const upayReadyAttempt = await readAttempt(upayBooking.attemptId)
        expect(upayReadyAttempt.paymentUrl).toBe(upayCheckoutUrl)
        expect(upayReadyAttempt.providerSessionId).toBe(upaySessionId)
        expect(upayReadyAttempt.providerRef).toBeNull()
        rawRefsToHide.add(upaySessionId)
        rawUrlsToHide.add(upayCheckoutUrl)

        const upayTrafficAfter = (await readProviderMockTraffic(endpoints, allowedOrigins)).upayments.entries.slice(upayTrafficBefore)
        expect(upayTrafficAfter.some((item) => (
          item.method === 'POST' &&
          item.path === '/api/v1/charge' &&
          item.status === 200 &&
          item.authorizationRedacted === true
        ))).toBe(true)

        const track1 = 'upay_multi_t1_fail'
        const track2 = 'upay_multi_t2_paid'
        const track3 = 'upay_multi_t3_late_fail'
        rawRefsToHide.add(track1)
        rawRefsToHide.add(track2)
        rawRefsToHide.add(track3)

        await configureProviderMock(endpoints.upayments, 'upayments', allowedOrigins, {
          entries: [
            {
              key: track1,
              kind: 'status',
              statusCode: 200,
              body: buildMockStatusBody({
                provider: 'upayments',
                status: 'failed',
                providerRef: track1,
                paymentId: track1,
                orderRef: upayBooking.attempt.orderRef,
                amount: '2.000',
                currency: 'KWD',
              }),
            },
            {
              key: track2,
              kind: 'status',
              statusCode: 200,
              body: buildMockStatusBody({
                provider: 'upayments',
                status: 'paid',
                providerRef: track2,
                paymentId: track2,
                orderRef: upayBooking.attempt.orderRef,
                amount: '2.000',
                currency: 'KWD',
              }),
            },
            {
              key: track3,
              kind: 'status',
              statusCode: 200,
              body: buildMockStatusBody({
                provider: 'upayments',
                status: 'failed',
                providerRef: track3,
                paymentId: track3,
                orderRef: upayBooking.attempt.orderRef,
                amount: '2.000',
                currency: 'KWD',
              }),
            },
          ],
        })

        const t1Res = await sendWebhook(page.request, 'upayments', providerCreds.upayments.connectionId, buildSignedPaymentEnvelope({
          provider: 'upayments',
          connectionId: providerCreds.upayments.connectionId,
          webhookSecret: providerCreds.upayments.webhookSecret,
          eventId: 'upay-multi-1',
          providerRef: track1,
          paymentId: track1,
          orderRef: upayBooking.attempt.orderRef,
          status: 'failed',
          amount: '2.000',
          currency: 'KWD',
        }))
        expect(t1Res.status).toBe(200)
        expect(t1Res.json).toEqual({ status: 'pending' })
        expect((await readDepositCollectStats(upayBooking.attempt.depositId)).collectCount).toBe(0)

        const t2Res = await sendWebhook(page.request, 'upayments', providerCreds.upayments.connectionId, buildSignedPaymentEnvelope({
          provider: 'upayments',
          connectionId: providerCreds.upayments.connectionId,
          webhookSecret: providerCreds.upayments.webhookSecret,
          eventId: 'upay-multi-2',
          providerRef: track2,
          paymentId: track2,
          orderRef: upayBooking.attempt.orderRef,
          status: 'paid',
          amount: '2.000',
          currency: 'KWD',
        }))
        expect(t2Res.status).toBe(200)
        expect(t2Res.json).toEqual({ status: 'applied' })
        addExpectedGross('upayments', BigInt(2000))

        const t3Res = await sendWebhook(page.request, 'upayments', providerCreds.upayments.connectionId, buildSignedPaymentEnvelope({
          provider: 'upayments',
          connectionId: providerCreds.upayments.connectionId,
          webhookSecret: providerCreds.upayments.webhookSecret,
          eventId: 'upay-multi-3',
          providerRef: track3,
          paymentId: track3,
          orderRef: upayBooking.attempt.orderRef,
          status: 'failed',
          amount: '2.000',
          currency: 'KWD',
        }))
        expect(t3Res.status).toBe(200)
        expect(t3Res.json).toEqual({ status: 'pending' })

        const upayMultiAttempt = await readAttempt(upayBooking.attemptId)
        expect(upayMultiAttempt.status).toBe('success')
        expect(upayMultiAttempt.providerSessionId).toBe(upaySessionId)
        expect(upayMultiAttempt.providerTransactionId).toBe(track2)
        expect((await readDepositCollectStats(upayBooking.attempt.depositId)).collectCount).toBe(1)

        providerOutcomes.upayments = {
          ...(providerOutcomes.upayments ?? {}),
          workerCheckoutReady: true,
          workerSessionIdVerified: true,
        }
      })

      const providerHitCounts = async () => {
        const traffic = await readProviderMockTraffic(endpoints, allowedOrigins)
        return CLOSURE_PROVIDER_NAMES.map(provider => traffic[provider].count)
      }
      const payLink = async (page: Page, provider: ClosureProviderName, booking: Awaited<ReturnType<typeof createLinkBooking>>, tag: string) => {
        const providerRef = provider === 'myfatoorah' ? `mf-inv-${tag}` : provider === 'tap' ? `chg_${tag}` : `upay_track_${tag}`
        const paymentId = provider === 'myfatoorah' ? `mf-pay-${tag}` : providerRef
        rawRefsToHide.add(providerRef)
        rawRefsToHide.add(paymentId)
        const payment = { provider, providerRef, paymentId, orderRef: booking.attempt.orderRef,
          status: 'paid' as const, amount: '2.000', currency: 'KWD' }
        await configureProviderMock(endpoints[provider], provider, allowedOrigins, {
          key: providerRef, kind: 'status', statusCode: 200, body: buildMockStatusBody(payment),
        })
        const creds = providerCreds[provider]
        const paid = await sendWebhook(page.request, provider, creds.connectionId, buildSignedPaymentEnvelope({
          ...payment, connectionId: creds.connectionId, webhookSecret: creds.webhookSecret, eventId: `${provider}-${tag}`,
        }))
        expect(paid.status).toBe(200)
        expect(paid.json).toEqual({ status: 'applied' })
        addExpectedGross(provider, BigInt(2000))
      }
      const readDeposit = async (page: Page, appointmentId: string) => {
        const response = await apiJson(page, 'GET', `${baseURL}/api/service-appointments/${appointmentId}/deposit`, allowedOrigins, egressAudit)
        expect(response.status).toBe(200)
        return { appointmentVersion: asNumber(response.json.appointmentVersion, 'deposit.appointmentVersion'),
          deposit: readDepositRecord(response.json) }
      }
      const changeStatus = async (page: Page, id: string, action: string, version: number) => {
        const result = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${id}/status`, allowedOrigins, egressAudit, {
          idempotencyKey: randomUUID(), data: { action, expectedVersion: version, ...(action === 'cancel' && { reason: 'Customer request' }) },
        })
        expect(result.status).toBe(200)
        return asNumber(result.json.version, `${action}.version`)
      }
      const drawerAt = async (openingId: string, expected: bigint) => {
        expect(fromMinorKwd(await computeDrawerCashMinor(poolHandle.pool, tenantId, openingId))).toBe(fromMinorKwd(expected))
      }
      let provider5PayoutRejectionVerified = false
      const confirmPayout = async (page: Page, appointmentId: string, customerId: string, method: PayoutMethod,
        minor: bigint, proof: string, shift: { openingId: string; profileId: string }, rejectProvider = false) => {
        const amount = fromMinorKwd(minor)
        const queue = await apiJson(page, 'GET', `${baseURL}/api/service-appointments/deposit-refunds?branchId=${eastId}&appointmentId=${appointmentId}`, allowedOrigins, egressAudit)
        expect(queue.status).toBe(200)
        const rows = asArray(queue.json.rows, 'payout.queue')
        expect(rows).toHaveLength(1)
        const row = asRecord(rows[0])
        expect(row).toMatchObject({ amount, state: 'due' })
        const refundId = asString(row.id, 'payout.refundId')
        const url = `${baseURL}/api/service-appointments/${appointmentId}/deposit/refunds/${refundId}`
        const version = asNumber(row.version, 'payout.version')
        const selectPayout = (data: { method: string; destination?: string }) => apiJson(page, 'POST', `${url}/select`, allowedOrigins, egressAudit, {
          idempotencyKey: randomUUID(), data: { version, amount, ...data },
        })
        if (rejectProvider) {
          const counts = await providerHitCounts()
          for (const method of ['provider', 'online', 'myfatoorah', 'tap', 'upayments']) {
            const rejected = await selectPayout({ method })
            expect({ method, status: rejected.status, code: rejected.json.code })
              .toEqual({ method, status: 400, code: 'INVALID_INPUT' })
          }
          expect(await providerHitCounts()).toEqual(counts)
          provider5PayoutRejectionVerified = true
        }
        const destination = method === 'bank_transfer' ? 'GB82WEST12345698765432'
          : method === 'wamd' ? customerPhoneById.get(customerId) : undefined
        if (method !== 'cash') {
          expect(destination).toBeTruthy()
          expect(destination).not.toBe(salonWamdNumber)
          if (destination) rawSecretsToHide.push(destination)
        }
        const selected = await selectPayout({ method, ...(destination && { destination }) })
        expect(selected.status).toBe(200)
        if (destination) expect(JSON.stringify(selected.json).includes(destination)).toBe(false)
        rawSecretsToHide.push(proof)
        const confirmPayoutOnce = (key: string) => apiJson(page, 'POST', `${url}/confirm`, allowedOrigins, egressAudit, {
          idempotencyKey: key, data: { version: asNumber(selected.json.version, 'payout.selectedVersion'),
            reference: proof, confirmed: true, ...(method === 'cash' && { openingId: shift.openingId, profileId: shift.profileId }) },
        })
        const key = randomUUID()
        const confirmed = await confirmPayoutOnce(key)
        expect(confirmed.status).toBe(200)
        expect(confirmed.json.state).toBe('confirmed')
        expect((await confirmPayoutOnce(key)).status).toBe(200)
        const duplicate = await confirmPayoutOnce(randomUUID())
        expect(duplicate.status).toBe(409)
        expect(duplicate.json.code).toBe('DEPOSIT_REFUND_CHANGED')
        const { deposit } = await readDeposit(page, appointmentId)
        expect(deposit.state).toBe('settled')
        addExpectedRefund(method, minor)
      }

      let provider5PayoutCount = 0
      const payoutShift = await openDedicatedShift(poolHandle.pool, dataset, actors.reception.id, '30.000', 'T032PAY')
      try {
        let expectedDrawerMinor = BigInt(30000)
        await withActorPage(browser, baseURL, allowedOrigins, egressAudit, slug, tenantId, actors.reception, 'en', async page => {
          for (const provider of CLOSURE_PROVIDER_NAMES) {
            for (const method of payoutMethods) {
              const tag = `payout-${provider}-${method}`
              const customerId = await nextCustomer(tag)
              const booking = await createLinkBooking(page, provider, customerId, 4)
              await payLink(page, provider, booking, tag)
              await changeStatus(page, booking.appointmentId, 'cancel', booking.appointmentVersion)
              await confirmPayout(page, booking.appointmentId, customerId, method, BigInt(2000), `P5-PAYOUT-${tag}`, payoutShift,
                provider5PayoutCount === 0)
              if (method === 'cash') expectedDrawerMinor -= BigInt(2000)
              await drawerAt(payoutShift.openingId, expectedDrawerMinor)
              provider5PayoutCount += 1
            }
          }
        })
      } finally {
        await closeShift(poolHandle.pool, tenantId, payoutShift.openingId)
      }

      let provider5ExcessCount = 0
      const excessShift = await openDedicatedShift(poolHandle.pool, dataset, actors.cashier.id, '20.000', 'T032EXC')
      try {
        let expectedExcessDrawerMinor = BigInt(20000)
        await withActorPage(browser, baseURL, allowedOrigins, egressAudit, slug, tenantId, actors.cashier, 'en', async page => {
          for (const provider of CLOSURE_PROVIDER_NAMES) {
            for (const method of ['credit', ...payoutMethods] as const) {
              const tag = `excess-${provider}-${method}`
              const customerId = await nextCustomer(tag)
              const booking = await createLinkBooking(page, provider, customerId, 5, service2000Id)
              const id = booking.appointmentId
              await payLink(page, provider, booking, tag)
              const version = await changeStatus(page, id, 'confirm', booking.appointmentVersion)
              await changeStatus(page, id, 'arrive', version)
              const held = await readDeposit(page, id)
              const sell = (excessMethod?: string) => apiJson(page, 'POST', `${baseURL}/api/sales`, allowedOrigins, egressAudit, {
                idempotencyKey: randomUUID(), data: {
                  customerId, warehouseId: dataset.companyA.warehouses.eastId, posOpeningEntryId: excessShift.openingId,
                  cartItems: [{ itemId: service2000Id, name: 'SVC-T032-2000', quantity: 1, unitPrice: 2, total: 2,
                    performers: [{ userId: booking.staffUserId, shareBps: 10000 }] }],
                  subtotal: 2, discount: 0.5, discountType: 'fixed', discountReason: 'T032 excess check', tax: 0, total: 1.5,
                  appointment: { id, version: held.appointmentVersion, depositVersion: asNumber(held.deposit.version, 'excess.depositVersion'),
                    ...(excessMethod && { excess: { method: excessMethod, amount: '0.500' } }) },
                },
              })
              if (provider5ExcessCount === 0) {
                const counts = await providerHitCounts()
                const missing = await sell()
                expect(missing.status).toBe(422)
                expect(missing.json.code).toBe('DEPOSIT_EXCESS_REQUIRED')
                for (const invalid of ['online', 'provider']) expect((await sell(invalid)).status).toBe(400)
                expect(await providerHitCounts()).toEqual(counts)
              }
              await drawerAt(excessShift.openingId, expectedExcessDrawerMinor)
              const sale = await sell(method)
              expect(sale.status).toBe(200)
              expect(sale.json.appointmentAdvance).toBe('1.500')
              const needsPayout = method === 'wamd' || method === 'bank_transfer'
              expect((await readDeposit(page, id)).deposit.state).toBe(needsPayout ? 'refund_due' : 'settled')
              if (method === 'credit') {
                await withTenantClient(poolHandle.pool, tenantId, async client => {
                  const balance = await client.query('SELECT balance FROM public.customers WHERE tenant_id=$1 AND id=$2', [tenantId, customerId])
                  expect(balance.rows).toEqual([{ balance: '0.500' }])
                  const saleId = asString(sale.json.id, 'excess.saleId')
                  const payments = await client.query('SELECT count(*)::int AS count FROM public.payments WHERE tenant_id=$1 AND sale_id=$2', [tenantId, saleId])
                  expect(payments.rows).toEqual([{ count: 0 }])
                })
              } else if (method === 'cash') {
                expectedExcessDrawerMinor -= BigInt(500)
                addExpectedRefund(method, BigInt(500))
              }
              await drawerAt(excessShift.openingId, expectedExcessDrawerMinor)
              if (needsPayout) {
                await withActorPage(browser, baseURL, allowedOrigins, egressAudit, slug, tenantId, actors.reception, 'en', async reception => {
                  await confirmPayout(reception, id, customerId, method, BigInt(500), `P5-EXCESS-${tag}`, excessShift)
                })
                await drawerAt(excessShift.openingId, expectedExcessDrawerMinor)
              }
              provider5ExcessCount += 1
            }
          }
        })
      } finally {
        await closeShift(poolHandle.pool, tenantId, excessShift.openingId)
      }

      const cancelPairs = [
        ['cash', 'wamd'], ['cash', 'bank_transfer'], ['knet', 'wamd'], ['card', 'bank_transfer'],
        ['wamd', 'cash'], ['bank_transfer', 'bank_transfer'], ['bank_transfer', 'wamd'], ['bank_transfer', 'cash'],
      ] as const
      const noShowPairs = [
        ['cash', 'wamd'], ['cash', 'bank_transfer'], ['knet', 'cash'], ['card', 'bank_transfer'],
        ['wamd', 'wamd'], ['bank_transfer', 'cash'],
      ] as const
      let manual3Count = 0
      const manual3Shift = await openDedicatedShift(poolHandle.pool, dataset, actors.manager.id, '40.000', 'T032MAN')
      try {
        let expectedDrawerMinor = BigInt(40000)
        await withActorPage(browser, baseURL, allowedOrigins, egressAudit, slug, tenantId, actors.manager, 'en', async page => {
          for (const [action, pairs, performer] of [['cancel', cancelPairs, 6], ['no_show', noShowPairs, 7]] as const) {
            for (const [source, method] of pairs) {
              const tag = `manual-${action}-${source}-${method}`
              const customerId = await nextCustomer(tag)
              const slot = nextSlot(performer)
              const created = await previewAndCreateBooking(page, baseURL, allowedOrigins, egressAudit, {
                ...slot, branchId: eastId, customerId, serviceItemIds: [seed.service40Price12Id],
                scheduledDate: futureDay, depositAmount: '2.000',
              })
              expect(created.status).toBe(201)
              const id = asString(created.json.id, 'manual.appointmentId')
              const initial = await readDeposit(page, id)
              const receiptProof = `M3-IN-${tag}`
              const transfer = source === 'wamd' || source === 'bank_transfer'
              if (transfer) rawSecretsToHide.push(receiptProof)
              const collected = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${id}/deposit/collect`, allowedOrigins, egressAudit, {
                idempotencyKey: randomUUID(), data: {
                  method: source, amount: '2.000', branchId: eastId, expectedAppointmentVersion: initial.appointmentVersion,
                  expectedDepositVersion: asNumber(initial.deposit.version, 'manual.depositVersion'),
                  ...(transfer ? { reference: receiptProof, confirmed: true, ...(source === 'wamd' && { salonMobile: salonWamdNumber }) }
                    : { openingId: manual3Shift.openingId, profileId: manual3Shift.profileId }),
                },
              })
              expect(collected.status).toBe(200)
              if (source === 'cash') {
                expectedDrawerMinor += BigInt(2000)
                expectedEastCashReceipts += BigInt(2000)
              }
              await drawerAt(manual3Shift.openingId, expectedDrawerMinor)

              if (action === 'no_show') {
                const ledger = () => withTenantClient(poolHandle.pool, tenantId, async client => (await client.query(
                  'SELECT id, account_id, debit, credit FROM public.gl_entries WHERE tenant_id=$1 ORDER BY id', [tenantId])).rows)
                const ledgerBefore = await ledger()
                // Use the same post-collection backdating as CASE-10/11.
                await shiftAppointmentPastStartForTesting(poolHandle.pool, tenantId, id, -2)
                await changeStatus(page, id, action, initial.appointmentVersion)
                const due = await readDeposit(page, id)
                expect(due.deposit.state).toBe('decision_due')
                expect(await ledger()).toEqual(ledgerBefore)
                const disposition = await apiJson(page, 'POST', `${baseURL}/api/service-appointments/${id}/deposit/disposition`, allowedOrigins, egressAudit, {
                  idempotencyKey: randomUUID(), data: { method: 'refund', amount: '2.000', expectedAppointmentVersion: due.appointmentVersion,
                    expectedDepositVersion: asNumber(due.deposit.version, 'manual.decisionVersion') },
                })
                expect(disposition.status).toBe(200)
                expect(disposition.json.state).toBe('refund_due')
              } else {
                await changeStatus(page, id, action, initial.appointmentVersion)
              }
              await confirmPayout(page, id, customerId, method, BigInt(2000), `M3-OUT-${tag}`, manual3Shift)
              if (method === 'cash') expectedDrawerMinor -= BigInt(2000)
              await drawerAt(manual3Shift.openingId, expectedDrawerMinor)
              manual3Count += 1
            }
          }
        })
      } finally {
        await closeShift(poolHandle.pool, tenantId, manual3Shift.openingId)
      }
      expect(provider1DeliveryVerified).toBe(true)
      expect(provider5PayoutCount).toBe(9)
      expect(provider5PayoutRejectionVerified).toBe(true)
      expect(provider5ExcessCount).toBe(12)
      expect(manual3Count).toBe(14)

      // =======================================================================
      // Final pos-daily-summary masking, mock traffic audit, control & egress proof
      // =======================================================================
      await withActorPage(browser, baseURL, allowedOrigins, egressAudit, slug, tenantId, dataset.companyA.personas.owner, 'en', async (page) => {
        const finalEastDates = await readBranchDepositDates(eastId, 'Asia/Kuwait', [seed.todayKuwait])
        const finalGrossByProvider = new Map<ClosureProviderName, bigint>([
          ['myfatoorah', BigInt(0)],
          ['tap', BigInt(0)],
          ['upayments', BigInt(0)],
        ])
        const finalRefundsByKey = new Map<string, bigint>()
        let finalCashReceipts = BigInt(0)

        for (const day of finalEastDates) {
          const finalSummary = await apiJson(page, 'GET', `${baseURL}/api/pos-daily-summary?date=${day}&branchId=${eastId}`, allowedOrigins, egressAudit)
          expect(finalSummary.status).toBe(200)

          const providerReceipts = asArray(finalSummary.json.depositProviderReceipts, `final.${day}.depositProviderReceipts`).map(asRecord)
          for (const provider of CLOSURE_PROVIDER_NAMES) {
            const row = providerReceipts.find((r) => r.branchId === eastId && r.provider === provider)
            if (row && row.amount !== undefined && row.amount !== null) {
              finalGrossByProvider.set(
                provider,
                (finalGrossByProvider.get(provider) ?? BigInt(0)) + toMinorKwd(asString(row.amount, `final.${day}.${provider}.gross`)),
              )
            }
          }

          const receipts = asArray(finalSummary.json.depositReceipts, `final.${day}.depositReceipts`).map(asRecord)
          for (const receipt of receipts) {
            if (receipt.method === 'cash' && receipt.currency === CURRENCY_KWD) {
              finalCashReceipts += toMinorKwd(asString(receipt.amount, `final.${day}.cashReceipts`))
            }
          }
          const refunds = asArray(finalSummary.json.depositRefunds, `final.${day}.depositRefunds`).map(asRecord)
          for (const item of refunds) {
            const method = typeof item.method === 'string' ? item.method : ''
            const currency = typeof item.currency === 'string' ? item.currency : ''
            if (method !== '' && currency !== '' && item.amount !== undefined && item.amount !== null) {
              const key = `${method}:${currency}`
              finalRefundsByKey.set(
                key,
                (finalRefundsByKey.get(key) ?? BigInt(0)) + toMinorKwd(asString(item.amount, `final.${day}.refund.${key}`)),
              )
            }
          }

          assertSummaryMaskedAndClean(finalSummary.json, `final.${day}`)
        }

        // Verify gross online receipts match exact expected totals (gross stays unchanged after full payouts).
        for (const provider of CLOSURE_PROVIDER_NAMES) {
          expect(fromMinorKwd(finalGrossByProvider.get(provider) ?? BigInt(0))).toBe(
            fromMinorKwd(expectedEastGrossByProvider.get(provider) ?? BigInt(0)),
          )
        }

        // Cash receipts are gross; manual payout and checkout excess are separate refunds.
        expect(fromMinorKwd(finalCashReceipts)).toBe(fromMinorKwd(expectedEastCashReceipts))
        for (const [method, expected] of expectedEastRefundsByMethod) {
          expect(fromMinorKwd(finalRefundsByKey.get(`${method}:${CURRENCY_KWD}`) ?? BigInt(0))).toBe(fromMinorKwd(expected))
        }
      })

      const mockTraffic = await readProviderMockTraffic(endpoints, allowedOrigins)
      const trafficSummary: Record<string, { readonly count: number; readonly allAuthorizationRedacted: boolean }> = {}
      const sanitizedMockTraffic: Record<string, {
        readonly origin: string | null
        readonly count: number
        readonly allAuthorizationRedacted: boolean
        readonly requests: ReadonlyArray<{
          readonly method: string
          readonly pathTemplate: string
          readonly status: number
          readonly queryKeys: readonly string[]
          readonly authorizationRedacted: boolean
        }>
      }> = {}
      for (const provider of CLOSURE_PROVIDER_NAMES) {
        const entry = mockTraffic[provider]
        expect(entry.count).toBeGreaterThan(0)
        expect(entry.entries.every((item) => item.authorizationRedacted === true)).toBe(true)
        for (const item of entry.entries) {
          expect(item.path.startsWith('/v2/') || item.path.startsWith('/api/v1/')).toBe(true)
          for (const rawRef of rawRefsToHide) {
            if (rawRef) expect(item.path).not.toContain(rawRef)
          }
        }
        trafficSummary[provider] = {
          count: entry.count,
          allAuthorizationRedacted: entry.entries.every((item) => item.authorizationRedacted === true),
        }
        sanitizedMockTraffic[provider] = {
          origin: endpoints[provider],
          count: entry.count,
          allAuthorizationRedacted: entry.entries.every((item) => item.authorizationRedacted === true),
          requests: entry.entries.map((item) => ({
            method: item.method,
            pathTemplate: item.path,
            status: item.status,
            queryKeys: item.queryKeys,
            authorizationRedacted: item.authorizationRedacted,
          })),
        }
      }

      if (controlBefore !== null) {
        await assertControlCompanyUnchanged(poolHandle.pool, controlBefore)
      }
      assertZeroExternalEgress(egressAudit)

      expect(webhookPostCount).toBeLessThan(120)
      const evidence = {
        station: STATION_ID,
        caseId: 'T032',
        openQuestion: 'OQ-12',
        baselineSha: resolveBaselineSha(),
        generatedAt: new Date().toISOString(),
        egressProbeBlocked,
        blockedExternalEgressCount: egressAudit.blocked.length,
        webhookPostCount,
        loopbackBindings: {
          mode: closureBoundary.mocks.mode,
          appOrigin: baseURL,
          gatewayAppOrigin,
          providers: {
            myfatoorah: endpoints.myfatoorah,
            tap: endpoints.tap,
            upayments: endpoints.upayments,
          },
        },
        providers: providerOutcomes,
        expectedEastGrossByProvider: {
          myfatoorah: fromMinorKwd(expectedEastGrossByProvider.get('myfatoorah') ?? BigInt(0)),
          tap: fromMinorKwd(expectedEastGrossByProvider.get('tap') ?? BigInt(0)),
          upayments: fromMinorKwd(expectedEastGrossByProvider.get('upayments') ?? BigInt(0)),
        },
        mockTrafficSummary: trafficSummary,
        mockTraffic: sanitizedMockTraffic,
        provider1DeliveryVerified,
        provider5PayoutProviders: CLOSURE_PROVIDER_NAMES,
        provider5PayoutRejectionVerified,
        provider5ExcessMatrixVerified: provider5ExcessCount === 12,
        manual3E2ePairsVerified: manual3Count === 14,
        payoutMethodsVerified: payoutMethods,
        excessCreditVerified: { bill: '1.500', deposit: '2.000', excessCredit: '0.500' },
        companyBUnchanged: true,
      }
      const evidenceJson = JSON.stringify(evidence, null, 2)
      for (const secret of rawSecretsToHide) {
        if (secret) expect(evidenceJson).not.toContain(secret)
      }
      for (const rawRef of rawRefsToHide) {
        if (rawRef) expect(evidenceJson).not.toContain(rawRef)
      }
      for (const rawUrl of rawUrlsToHide) {
        if (rawUrl) expect(evidenceJson).not.toContain(rawUrl)
      }
      const { writeFileSync } = await import('node:fs')
      writeFileSync(testInfo.outputPath('salon-411-t032-provider-evidence.json'), evidenceJson, 'utf8')
    } finally {
      if (seededTenantId !== null) {
        await withTenantClient(poolHandle.pool, seededTenantId, async (client) => {
          await client.query(`DELETE FROM public.sms_settings WHERE tenant_id = $1`, [seededTenantId])
          await client.query(`DELETE FROM public.payment_connections WHERE tenant_id = $1`, [seededTenantId])
        }).catch(() => undefined)
      }
      if (seededControlTenantId !== null) {
        await withTenantClient(poolHandle.pool, seededControlTenantId, async (client) => {
          await client.query(`DELETE FROM public.payment_connections WHERE tenant_id = $1`, [seededControlTenantId])
        }).catch(() => undefined)
      }
      if (seededDataset !== null) {
        await harness.teardown(seededDataset).catch(() => undefined)
      }
      await poolHandle.end()
    }
  })
})
