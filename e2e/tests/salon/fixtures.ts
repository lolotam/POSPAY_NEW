import { createHash, randomBytes, randomUUID } from 'node:crypto'
import bcrypt from 'bcryptjs'
import pg from 'pg'
import {
  test as base,
  expect,
  request as playwrightRequest,
  type APIRequestContext,
  type APIResponse,
  type Browser,
  type BrowserContext,
  type Page,
  type Route,
  type WebSocketRoute,
} from '@playwright/test'
import type { UserRole } from '../../../src/lib/auth/roles'
import { utcPostgresConfig } from '../../../src/lib/db/utc-postgres.cjs'
import {
  assertClosureRuntimeReady,
  resolveSalonClosureBoundary,
  verifyClosureDatabasePreflight,
  type SalonClosureIsolationBoundary,
  type SalonClosureRuntimeBoundary,
} from '../../salon-closure.config'
import {
  SALON_CLOSURE_LAYOUTS,
  type ClosureLayout,
  type ClosureLocale,
} from './layout'

export { expect, SALON_CLOSURE_LAYOUTS }

export type SalonPersonaKey =
  | 'owner'
  | 'finance'
  | 'hr'
  | 'self'
  | 'reception'
  | 'cashier'
  | 'branchManager'
  | 'viewer'
  | 'westCashier'

export interface SalonPersonaAccount {
  readonly key: SalonPersonaKey
  readonly id: string
  readonly email: string
  readonly fullName: string
  readonly role: UserRole
  readonly accessMode: 'company' | 'scoped'
  readonly branchId: string | null
  readonly password: string
}

export interface SalonCompanyFixture {
  readonly id: string
  readonly name: string
  readonly slug: string
  readonly email: string
  readonly wamdMobile: string
  readonly activityId: string
  readonly branches: {
    readonly east: { readonly id: string; readonly name: string; readonly code: string; readonly timezone: 'Asia/Kuwait' }
    readonly west: { readonly id: string; readonly name: string; readonly code: string; readonly timezone: 'Asia/Dubai' }
  }
  readonly warehouses: {
    readonly eastId: string
    readonly westId: string
  }
  readonly customer: {
    readonly id: string
    readonly name: string
    readonly email: string
    readonly phone: string
  }
  readonly items: {
    readonly serviceId: string
    readonly serviceName: string
    readonly productId: string
    readonly productName: string
  }
  readonly accounts: {
    readonly cashId: string
    readonly bankId: string
    readonly receivableId: string
    readonly advanceReceivedId: string
    readonly incomeId: string
    readonly salaryPayableId: string
    readonly salaryExpenseId: string
  }
  readonly modesOfPayment: {
    readonly cashId: string
    readonly bankTransferId: string
    readonly wamdId: string
  }
  readonly pos: {
    readonly eastProfileId: string
    readonly westProfileId: string
    readonly eastOpeningEntryId: string
    readonly westOpeningEntryId: string
  }
  readonly personas: Readonly<Record<SalonPersonaKey, SalonPersonaAccount>>
  readonly activationSeeded: boolean
}

export interface SalonClosureDataset {
  readonly datasetId: string
  readonly layoutKey: ClosureLayout['key']
  readonly databaseName: string
  readonly companyA: SalonCompanyFixture
  readonly companyB: SalonCompanyFixture
  readonly createdAt: string
}

export interface ValidatedClosurePool {
  readonly runtime: SalonClosureRuntimeBoundary
  readonly pool: pg.Pool
  readonly tenantPool: pg.Pool | null
  readonly assertReady: () => Promise<void>
  readonly end: () => Promise<void>
}

export const CONTROL_SNAPSHOT_TABLES = [
  'tenants',
  'branches',
  'users',
  'user_scopes',
  'customers',
  'items',
  'sales',
  'payments',
  'customer_credit_transactions',
  'gl_entries',
  'chart_of_accounts',
  'pos_opening_entries',
  'pos_opening_balances',
  'pos_closing_entries',
  'service_appointments',
  'service_deposits',
  'service_deposit_events',
  'service_deposit_refunds',
  'service_deposit_refund_instructions',
  'service_deposit_work',
  'service_waitlist_entries',
  'gateway_transactions',
  'gift_cards',
  'gift_card_transactions',
  'loyalty_transactions',
  'stock_movements',
  'payroll_runs',
  'salary_slips',
  'salon_commission_entries',
  'commission_payouts',
  'salon_statement_lines',
  'staff_documents',
  'staff_document_reminders',
  'leave_requests',
  'attendance_records',
  'activity_logs',
] as const

export type ControlSnapshotTable = (typeof CONTROL_SNAPSHOT_TABLES)[number]

export interface ControlTableSnapshot {
  readonly table: ControlSnapshotTable
  readonly exists: boolean
  readonly rowCount: number
  readonly digest: string
}

export interface ControlCompanySnapshot {
  readonly tenantId: string
  readonly capturedAt: string
  readonly tables: Readonly<Record<ControlSnapshotTable, ControlTableSnapshot>>
  readonly customerBalances: Readonly<Record<string, string>>
  readonly accountBalances: Readonly<Record<string, string>>
  readonly overallDigest: string
}

export interface ControlSnapshotDiff {
  readonly unchanged: boolean
  readonly changedTables: readonly string[]
  readonly changedCustomerBalances: readonly string[]
  readonly changedAccountBalances: readonly string[]
}

export interface BlockedEgressEvent {
  readonly method: string
  readonly origin: string
  readonly pathname: string
  readonly resourceType: string
  readonly blockedAt: string
}

export interface EgressAuditLog {
  readonly allowedOrigins: readonly string[]
  readonly blocked: BlockedEgressEvent[]
  readonly probes: BlockedEgressEvent[]
}

export const REQUIRED_PRE_JOURNEY_DENIAL_CHECKS = [
  'unauth-401:/api/service-appointments',
  'unauth-401:/api/pos-daily-summary',
  'unauth-401:/api/hr/staff-documents',
  'salon-route-blocked:/appointments',
  'salon-route-blocked:/settings/commissions',
  'salon-route-blocked:/my/commissions',
  'cross-tenant:branch-daily-summary',
  'cross-tenant:create-appointment',
  'viewer-denied:pos-daily-summary',
  'viewer-denied:staff-documents',
  'reception-denied:staff-documents',
  'reception-denied:manage-appointments',
  'cashier-denied:staff-documents',
  'cashier-denied:west-branch-summary',
  'branch-manager-denied:staff-documents',
  'west-cashier-denied:east-branch-summary',
] as const

export interface DenialCheckEntry {
  readonly name: string
  readonly passed: boolean
  readonly detail: string
}

export interface VerifiedDenialReceipt {
  readonly verified: true
  readonly datasetId: string
  readonly layoutKey: ClosureLayout['key']
  readonly verifiedAt: string
  readonly checks: readonly DenialCheckEntry[]
  readonly controlDigestBefore: string
  readonly controlDigestAfter: string
}

export interface LayoutHarness {
  readonly layout: ClosureLayout
  readonly boundary: SalonClosureIsolationBoundary
  readonly seed: () => Promise<SalonClosureDataset>
  readonly teardown: (dataset: SalonClosureDataset) => Promise<void>
  readonly captureControl: (tenantId: string) => Promise<ControlCompanySnapshot>
  readonly assertControlUnchanged: (snapshot: ControlCompanySnapshot) => Promise<void>
  readonly verifyDenials: (dataset: SalonClosureDataset) => Promise<VerifiedDenialReceipt>
  readonly close: () => Promise<void>
}

interface SalonPersonaTemplate {
  readonly key: SalonPersonaKey
  readonly fullName: string
  readonly role: UserRole
  readonly accessMode: 'company' | 'scoped'
  readonly branch: 'east' | 'west' | null
  readonly createEmployeeProfile: boolean
}

const PERSONA_TEMPLATES: readonly SalonPersonaTemplate[] = [
  { key: 'owner', fullName: 'Salon Owner', role: 'owner', accessMode: 'company', branch: null, createEmployeeProfile: false },
  { key: 'finance', fullName: 'Finance Manager', role: 'accounts_manager', accessMode: 'company', branch: null, createEmployeeProfile: false },
  { key: 'hr', fullName: 'HR Manager', role: 'hr_manager', accessMode: 'company', branch: null, createEmployeeProfile: false },
  { key: 'self', fullName: 'Salon Stylist', role: 'technician', accessMode: 'scoped', branch: 'east', createEmployeeProfile: true },
  { key: 'reception', fullName: 'Front Desk Reception', role: 'pos_user', accessMode: 'scoped', branch: 'east', createEmployeeProfile: true },
  { key: 'cashier', fullName: 'East Cashier', role: 'cashier', accessMode: 'scoped', branch: 'east', createEmployeeProfile: true },
  { key: 'branchManager', fullName: 'East Branch Manager', role: 'manager', accessMode: 'scoped', branch: 'east', createEmployeeProfile: false },
  { key: 'viewer', fullName: 'Report Viewer', role: 'report_user', accessMode: 'scoped', branch: 'east', createEmployeeProfile: false },
  { key: 'westCashier', fullName: 'West Cashier', role: 'cashier', accessMode: 'scoped', branch: 'west', createEmployeeProfile: true },
]

/**
 * FK- and trigger-safe tenant teardown order matching
 * `src/lib/billing/delete-tenant.ts`, `src/lib/leave/cleanup.ts`,
 * `src/lib/attendance/cleanup.ts`, and `src/lib/appointments/booking/cleanup.ts`.
 */
const TEARDOWN_TENANT_TABLES_ORDERED: readonly string[] = [
  // Service appointments & deposits (gateway_transactions BEFORE service_deposits, payments, and sales)
  'service_deposit_refund_instructions',
  'service_deposit_events',
  'service_deposit_refunds',
  'service_deposit_work',
  'gateway_transactions',
  'service_deposits',
  'service_waitlist_entries',
  'service_appointment_events',
  'service_appointment_lines',
  'service_appointments',
  'service_booking_buffers',
  // Leave & overtime (account_notifications joined via leave_decision_notices runs first)
  'leave_decision_notices',
  'overtime_decisions',
  'leave_movements',
  'leave_events',
  'leave_dates',
  'leave_requests',
  'leave_allowances',
  'leave_types',
  'leave_approval_grants',
  // Attendance
  'attendance_past_corrections',
  'attendance_occurrences',
  'attendance_shift_definitions',
  'attendance_past_grants',
  'attendance_areas',
  'attendance_policies',
  'attendance_rate_limits',
  'attendance_window_consumptions',
  'attendance_records',
  'attendance_qr_settings',
  // Payroll & advances
  'advance_recovery_records',
  'employee_advances',
  'salary_slips',
  'payroll_runs',
  // Salon commissions
  'salon_statement_lines',
  'commissions',
  'commission_rates',
  'commission_payouts',
  'salon_commission_entries',
  'salon_commission_periods',
  'salon_commission_activations',
  'commission_service_overrides',
  'commission_plan_versions',
  'commission_plans',
  // Loyalty & gift cards
  'loyalty_transactions',
  'loyalty_tiers',
  'gift_card_transactions',
  'gift_cards',
  // Stock, sales & ledger
  'stock_movements',
  'warehouse_stock',
  'pos_payment_attempts',
  'payments',
  'refunds',
  'held_sales',
  'sale_item_performers',
  'sale_items',
  'sales',
  'gl_entries',
  // Registers & accounting configuration
  'pos_closing_reconciliation',
  'pos_closing_entries',
  'pos_opening_balances',
  'pos_opening_entries',
  'pos_profile_users',
  'pos_profiles',
  'modes_of_payment',
  'accounting_settings',
  'fiscal_years',
  'chart_of_accounts',
  // Staff documents, files & audit logs
  'staff_document_reminders',
  'staff_documents',
  'file_audit_logs',
  'file_versions',
  'files',
  'idempotency_keys',
  'activity_logs',
  // Core tenant graph
  'employee_profiles',
  'user_scopes',
  'customer_credit_transactions',
  'customers',
  'users',
  'items',
  'item_units',
  'units_of_measure',
  'warehouses',
  'branches',
  'activities',
  'tenant_usage',
]

const probeUrlRegistry = new WeakMap<EgressAuditLog, Set<string>>()

function buildEphemeralPassword(): string {
  return randomBytes(18).toString('base64url')
}

function buildPhoneSuffix(): string {
  const numeric = (randomBytes(4).readUInt32BE(0) % 90_000_000) + 10_000_000
  return String(numeric)
}

const SAFE_STATIC_PREFIX_SEGMENTS: ReadonlyArray<readonly string[]> = [
  ['_next', 'static'],
  ['images'],
  ['fonts'],
]

const KNOWN_EGRESS_PATH_TEMPLATES: ReadonlyArray<readonly string[]> = [
  ['favicon.ico'],
  ['login'],
  ['api', 'health'],
  ['api', 'auth', 'csrf'],
  ['api', 'auth', 'session'],
  ['api', 'auth', 'callback', 'credentials'],
  ['api', 'pos-daily-summary'],
  ['api', 'hr', 'staff-documents'],
  ['api', 'hr', 'staff-documents', ':redacted'],
  ['api', 'my', 'attendance', 'navigation'],
  ['api', 'service-appointments'],
  ['api', 'service-appointments', ':redacted'],
  ['api', 'service-appointments', ':redacted', 'closure-check'],
  ['api', 'salon-statements'],
  ['api', 'salon-statements', ':redacted'],
  ['api', 'payroll-runs'],
  ['api', 'payroll-runs', ':redacted'],
  ['api', 'salary-slips'],
  ['api', 'salary-slips', ':redacted'],
  ['c', ':redacted', 'dashboard'],
  ['c', ':redacted', 'appointments'],
  ['c', ':redacted', 'service-appointments'],
  ['c', ':redacted', 'settings', 'commissions'],
  ['c', ':redacted', 'my', 'commissions'],
  ['c', ':redacted', 'my', 'attendance'],
  ['c', ':redacted', 'my', 'attendance', 'manager-correction'],
  ['c', ':redacted', 'hr', 'staff-documents'],
  ['c', ':redacted', 'salon-statements'],
  ['c', ':redacted', 'sales'],
  ['c', ':redacted', 'pos'],
  ['c', ':redacted', 'pos', 'daily-summary'],
  ['c', ':redacted', 'payroll-runs'],
  ['c', ':redacted', 'salary-slips'],
  ['c', ':redacted', 'leave'],
  ['c', ':redacted', 'overtime'],
  ['c', ':redacted', 'closure-check'],
]

function sanitizeEgressPathname(rawPathname: string): string {
  const stripped = rawPathname.split('?')[0]?.split('#')[0] ?? '/'
  const rawSegments = stripped.split('/').filter((segment) => segment.length > 0)
  if (rawSegments.length === 0) {
    return '/'
  }

  const hasEncoded = rawSegments.some((segment) => segment.includes('%'))
  if (!hasEncoded) {
    const lowerSegments = rawSegments.map((segment) => segment.toLowerCase())

    for (const prefix of SAFE_STATIC_PREFIX_SEGMENTS) {
      if (
        lowerSegments.length >= prefix.length &&
        prefix.every((part, idx) => lowerSegments[idx] === part)
      ) {
        return lowerSegments.length > prefix.length
          ? `/${prefix.join('/')}/:redacted`
          : `/${prefix.join('/')}`
      }
    }

    for (const template of KNOWN_EGRESS_PATH_TEMPLATES) {
      if (template.length !== lowerSegments.length) continue
      const matched = template.every(
        (part, idx) => part === ':redacted' || part === lowerSegments[idx],
      )
      if (matched) {
        return `/${template.join('/')}`
      }
    }
  }

  return `/${rawSegments.map(() => ':redacted').join('/')}`
}

function buildCompanyBlueprint(
  label: 'a' | 'b',
  layoutKey: ClosureLayout['key'],
  datasetShortId: string,
  password: string,
): SalonCompanyFixture {
  const isControl = label === 'b'
  const name = isControl ? 'Noor Salon Control' : 'Noor Salon'
  const slug = `sc-e2e-${layoutKey}-${datasetShortId}-${label}`
  const emailDomain = `${slug}.e2e.test`
  const eastBranchId = randomUUID()
  const westBranchId = randomUUID()

  const personas = {} as Record<SalonPersonaKey, SalonPersonaAccount>
  for (const tpl of PERSONA_TEMPLATES) {
    const branchId = tpl.branch === 'east' ? eastBranchId : tpl.branch === 'west' ? westBranchId : null
    personas[tpl.key] = {
      key: tpl.key,
      id: randomUUID(),
      email: `${tpl.key}@${emailDomain}`,
      fullName: tpl.fullName,
      role: tpl.role,
      accessMode: tpl.accessMode,
      branchId,
      password,
    }
  }

  return {
    id: randomUUID(),
    name,
    slug,
    email: `owner@${emailDomain}`,
    wamdMobile: `+965${buildPhoneSuffix()}`,
    activityId: randomUUID(),
    branches: {
      east: { id: eastBranchId, name: 'East', code: 'EAST', timezone: 'Asia/Kuwait' },
      west: { id: westBranchId, name: 'West', code: 'WEST', timezone: 'Asia/Dubai' },
    },
    warehouses: {
      eastId: randomUUID(),
      westId: randomUUID(),
    },
    customer: {
      id: randomUUID(),
      name: 'Noor Ali',
      email: `noor.ali@${emailDomain}`,
      phone: `+965${buildPhoneSuffix()}`,
    },
    items: {
      serviceId: randomUUID(),
      serviceName: 'Signature Hair Treatment',
      productId: randomUUID(),
      productName: 'Botanical Hair Serum',
    },
    accounts: {
      cashId: randomUUID(),
      bankId: randomUUID(),
      receivableId: randomUUID(),
      advanceReceivedId: randomUUID(),
      incomeId: randomUUID(),
      salaryPayableId: randomUUID(),
      salaryExpenseId: randomUUID(),
    },
    modesOfPayment: {
      cashId: randomUUID(),
      bankTransferId: randomUUID(),
      wamdId: randomUUID(),
    },
    pos: {
      eastProfileId: randomUUID(),
      westProfileId: randomUUID(),
      eastOpeningEntryId: randomUUID(),
      westOpeningEntryId: randomUUID(),
    },
    personas,
    activationSeeded: false,
  }
}

async function tableExists(client: pg.PoolClient, tableName: string): Promise<boolean> {
  const result = await client.query<{ exists: boolean }>(
    `SELECT to_regclass('public.' || $1) IS NOT NULL AS exists`,
    [tableName],
  )
  return Boolean(result.rows[0]?.exists)
}

async function roleCanBypassRls(client: pg.PoolClient): Promise<boolean> {
  const result = await client.query<{ bypass: boolean }>(
    `SELECT COALESCE(rolsuper OR rolbypassrls, false) AS bypass FROM pg_roles WHERE rolname = current_user`,
  )
  return Boolean(result.rows[0]?.bypass)
}

/**
 * Creates a pool pair bound directly to a validated `SalonClosureRuntimeBoundary`.
 * `pool` uses the privileged owner/admin login for provisioning, snapshots, and
 * teardown; `tenantPool` uses the non-privileged tenant login when configured.
 */
export function createValidatedClosurePool(
  runtime: SalonClosureRuntimeBoundary,
): ValidatedClosurePool {
  const provisioningUrl = runtime.privilegedDatabaseUrl ?? runtime.databaseUrl
  const pool = new pg.Pool(utcPostgresConfig(provisioningUrl))
  const tenantPool =
    runtime.privilegedDatabaseUrl !== null
      ? new pg.Pool(utcPostgresConfig(runtime.databaseUrl))
      : null

  const assertReady = async (): Promise<void> => {
    const privClient = await pool.connect()
    let tenantClient: pg.PoolClient | null = null
    try {
      if (tenantPool !== null) {
        tenantClient = await tenantPool.connect()
      }
      await verifyClosureDatabasePreflight({
        databaseUrl: runtime.databaseUrl,
        privilegedDatabaseUrl: runtime.privilegedDatabaseUrl,
        appMode: runtime.appMode,
        expectedDatabaseName: runtime.databaseName,
        tenantClient: tenantClient ?? privClient,
        privilegedClient: privClient,
      })
    } finally {
      if (tenantClient !== null) {
        tenantClient.release()
      }
      privClient.release()
    }
  }

  let endPromise: Promise<void> | null = null
  const end = (): Promise<void> => {
    if (!endPromise) {
      const pools = tenantPool ? [pool, tenantPool] : [pool]
      endPromise = Promise.all(pools.map((instance) => instance.end())).then(() => undefined)
    }
    return endPromise
  }

  return { runtime, pool, tenantPool, assertReady, end }
}

async function seedSingleCompany(
  client: pg.PoolClient,
  company: SalonCompanyFixture,
  passwordHash: string,
  canBypassRls: boolean,
): Promise<boolean> {
  if (!canBypassRls) {
    throw new Error(
      'Cannot seed salon closure dataset: database role lacks rolsuper/rolbypassrls required for salon_commission_activations.',
    )
  }
  if (!(await tableExists(client, 'salon_commission_activations'))) {
    throw new Error(
      'Cannot seed salon closure dataset: required table "public.salon_commission_activations" does not exist.',
    )
  }

  await client.query(`SELECT set_config('app.tenant_id', $1, true), set_config('app.branch_ids', '*', true)`, [
    company.id,
  ])

  const nowIso = new Date().toISOString()

  await client.query(
    `INSERT INTO public.tenants (
      id, name, slug, email, business_type, country, currency, timezone,
      tax_rate, tax_inclusive, salon_wamd_mobile, setup_completed_at
    ) VALUES ($1, $2, $3, $4, 'salon', 'KW', 'KWD', 'Asia/Kuwait', 0, false, $5, $6)`,
    [company.id, company.name, company.slug, company.email, company.wamdMobile, nowIso],
  )

  const activationRes = await client.query(
    `INSERT INTO public.salon_commission_activations (
      tenant_id, epoch, activated_at, writer_version, pool_zone
    ) VALUES ($1, 1, $2, 'salon-4-5/1', 'Asia/Kuwait')
    ON CONFLICT (tenant_id) DO NOTHING
    RETURNING tenant_id`,
    [company.id, nowIso],
  )
  if ((activationRes.rowCount ?? 0) === 0) {
    throw new Error(
      `Failed to seed salon_commission_activations row for tenant "${company.id}".`,
    )
  }

  await client.query(
    `INSERT INTO public.activities (id, tenant_id, name, business_type, is_default, is_active)
     VALUES ($1, $2, 'Salon', 'salon', true, true)`,
    [company.activityId, company.id],
  )

  await client.query(
    `INSERT INTO public.branches (id, tenant_id, activity_id, name, code, timezone, is_default, is_active)
     VALUES
       ($1, $3, $4, $5, $6, $7, true, true),
       ($2, $3, $4, $8, $9, $10, false, true)`,
    [
      company.branches.east.id,
      company.branches.west.id,
      company.id,
      company.activityId,
      company.branches.east.name,
      company.branches.east.code,
      company.branches.east.timezone,
      company.branches.west.name,
      company.branches.west.code,
      company.branches.west.timezone,
    ],
  )

  await client.query(
    `INSERT INTO public.warehouses (id, tenant_id, branch_id, name, code, is_default, is_active)
     VALUES
       ($1, $3, $4, 'East Warehouse', 'WH-EAST', true, true),
       ($2, $3, $5, 'West Warehouse', 'WH-WEST', false, true)`,
    [
      company.warehouses.eastId,
      company.warehouses.westId,
      company.id,
      company.branches.east.id,
      company.branches.west.id,
    ],
  )

  for (const tpl of PERSONA_TEMPLATES) {
    const persona = company.personas[tpl.key]
    await client.query(
      `INSERT INTO public.users (id, tenant_id, email, password_hash, full_name, role, access_mode, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, true)`,
      [
        persona.id,
        company.id,
        persona.email,
        passwordHash,
        persona.fullName,
        persona.role,
        persona.accessMode,
      ],
    )

    if (persona.accessMode === 'scoped' && persona.branchId !== null) {
      await client.query(
        `INSERT INTO public.user_scopes (id, tenant_id, user_id, activity_id, branch_id, created_by)
         VALUES ($1, $2, $3, NULL, $4, $5)`,
        [randomUUID(), company.id, persona.id, persona.branchId, company.personas.owner.id],
      )
    }

    if (tpl.createEmployeeProfile) {
      await client.query(
        `INSERT INTO public.employee_profiles (
          id, tenant_id, user_id, employee_code, employment_type, employment_status, base_salary, salary_frequency
        ) VALUES ($1, $2, $3, $4, 'full_time', 'active', '1200.000', 'monthly')`,
        [randomUUID(), company.id, persona.id, `EMP-${tpl.key.toUpperCase()}`],
      )
    }
  }

  await client.query(
    `INSERT INTO public.customers (id, tenant_id, name, first_name, last_name, email, phone, balance)
     VALUES ($1, $2, $3, 'Noor', 'Ali', $4, $5, '0.000')`,
    [
      company.customer.id,
      company.id,
      company.customer.name,
      company.customer.email,
      company.customer.phone,
    ],
  )

  await client.query(
    `INSERT INTO public.items (
      id, tenant_id, name, selling_price, cost_price, kind, duration_minutes,
      track_stock, track_batches, track_serial_numbers, is_active
    ) VALUES
      ($1, $3, $4, '20.000', '0.000', 'service', 45, false, false, false, true),
      ($2, $3, $5, '10.000', '4.000', 'product', NULL, true, false, false, true)`,
    [
      company.items.serviceId,
      company.items.productId,
      company.id,
      company.items.serviceName,
      company.items.productName,
    ],
  )

  await client.query(
    `INSERT INTO public.chart_of_accounts (
      id, tenant_id, name, account_number, root_type, account_type, is_group, currency, balance, is_system_account, is_active
    ) VALUES
      ($1, $8, 'Cash on Hand', '1110', 'asset', 'cash', false, 'KWD', '0.000', true, true),
      ($2, $8, 'Main Bank', '1120', 'asset', 'bank', false, 'KWD', '0.000', true, true),
      ($3, $8, 'Accounts Receivable', '1210', 'asset', 'receivable', false, 'KWD', '0.000', true, true),
      ($4, $8, 'Customer Advances', '2140', 'liability', 'current_liability', false, 'KWD', '0.000', true, true),
      ($5, $8, 'Service Income', '4110', 'income', 'income_account', false, 'KWD', '0.000', true, true),
      ($6, $8, 'Salaries Payable', '2150', 'liability', 'payable', false, 'KWD', '0.000', true, true),
      ($7, $8, 'Salaries Expense', '5110', 'expense', 'expense_account', false, 'KWD', '0.000', true, true)`,
    [
      company.accounts.cashId,
      company.accounts.bankId,
      company.accounts.receivableId,
      company.accounts.advanceReceivedId,
      company.accounts.incomeId,
      company.accounts.salaryPayableId,
      company.accounts.salaryExpenseId,
      company.id,
    ],
  )

  await client.query(
    `INSERT INTO public.accounting_settings (
      id, tenant_id,
      default_cash_account_id,
      default_bank_account_id,
      default_receivable_account_id,
      default_advance_received_account_id,
      default_income_account_id,
      default_salary_payable_account_id,
      default_salary_expense_account_id,
      auto_post_sales,
      auto_post_purchases
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, true, false)`,
    [
      randomUUID(),
      company.id,
      company.accounts.cashId,
      company.accounts.bankId,
      company.accounts.receivableId,
      company.accounts.advanceReceivedId,
      company.accounts.incomeId,
      company.accounts.salaryPayableId,
      company.accounts.salaryExpenseId,
    ],
  )

  await client.query(
    `INSERT INTO public.modes_of_payment (id, tenant_id, name, type, method_key, default_account_id, is_enabled, sort_order)
     VALUES
       ($1, $4, 'Cash', 'cash', 'cash', $5, true, 1),
       ($2, $4, 'Bank Transfer', 'bank', 'bank_transfer', $6, true, 2),
       ($3, $4, 'WAMD', 'bank', 'wamd', $6, true, 3)`,
    [
      company.modesOfPayment.cashId,
      company.modesOfPayment.bankTransferId,
      company.modesOfPayment.wamdId,
      company.id,
      company.accounts.cashId,
      company.accounts.bankId,
    ],
  )

  await client.query(
    `INSERT INTO public.pos_profiles (
      id, tenant_id, name, code, is_default, warehouse_id, branch_id, default_customer_id, default_payment_method, status
    ) VALUES
      ($1, $3, 'East Register', 'POS-EAST', true, $4, $6, $8, 'cash', 'active'),
      ($2, $3, 'West Register', 'POS-WEST', false, $5, $7, $8, 'cash', 'active')`,
    [
      company.pos.eastProfileId,
      company.pos.westProfileId,
      company.id,
      company.warehouses.eastId,
      company.warehouses.westId,
      company.branches.east.id,
      company.branches.west.id,
      company.customer.id,
    ],
  )

  const eastProfileUserIds = [
    company.personas.owner.id,
    company.personas.branchManager.id,
    company.personas.cashier.id,
    company.personas.reception.id,
  ]
  for (const userId of eastProfileUserIds) {
    await client.query(
      `INSERT INTO public.pos_profile_users (id, tenant_id, pos_profile_id, user_id, is_default)
       VALUES ($1, $2, $3, $4, true)`,
      [randomUUID(), company.id, company.pos.eastProfileId, userId],
    )
  }

  const westProfileUserIds = [company.personas.owner.id, company.personas.westCashier.id]
  for (const userId of westProfileUserIds) {
    await client.query(
      `INSERT INTO public.pos_profile_users (id, tenant_id, pos_profile_id, user_id, is_default)
       VALUES ($1, $2, $3, $4, false)`,
      [randomUUID(), company.id, company.pos.westProfileId, userId],
    )
  }

  await client.query(
    `INSERT INTO public.pos_opening_entries (
      id, tenant_id, entry_number, pos_profile_id, user_id, warehouse_id, branch_id, status
    ) VALUES
      ($1, $3, 'OPEN-EAST-001', $4, $6, $8, $10, 'open'),
      ($2, $3, 'OPEN-WEST-001', $5, $7, $9, $11, 'open')`,
    [
      company.pos.eastOpeningEntryId,
      company.pos.westOpeningEntryId,
      company.id,
      company.pos.eastProfileId,
      company.pos.westProfileId,
      company.personas.cashier.id,
      company.personas.westCashier.id,
      company.warehouses.eastId,
      company.warehouses.westId,
      company.branches.east.id,
      company.branches.west.id,
    ],
  )

  await client.query(
    `INSERT INTO public.pos_opening_balances (id, tenant_id, opening_entry_id, payment_method, opening_amount)
     VALUES
       ($1, $3, $4, 'cash', '20.000'),
       ($2, $3, $5, 'cash', '20.000')`,
    [
      randomUUID(),
      randomUUID(),
      company.id,
      company.pos.eastOpeningEntryId,
      company.pos.westOpeningEntryId,
    ],
  )

  return true
}

/**
 * Seeds two isolated Salon companies (`companyA` active subject, `companyB`
 * immutable control) with East (`Asia/Kuwait`) and West (`Asia/Dubai`)
 * branches inside a single database transaction on the validated closure pool.
 */
export async function seedSalonClosureDataset(
  validatedPool: ValidatedClosurePool,
  layout: ClosureLayout,
): Promise<SalonClosureDataset> {
  await validatedPool.assertReady()

  const datasetId = randomUUID()
  const datasetShortId = datasetId.replace(/-/g, '').slice(0, 8)
  const ephemeralPassword = buildEphemeralPassword()
  const passwordHash = await bcrypt.hash(ephemeralPassword, 10)

  const blueprintA = buildCompanyBlueprint('a', layout.key, datasetShortId, ephemeralPassword)
  const blueprintB = buildCompanyBlueprint('b', layout.key, datasetShortId, ephemeralPassword)

  const client = await validatedPool.pool.connect()
  try {
    await client.query('BEGIN')
    const canBypassRls = await roleCanBypassRls(client)
    const activationA = await seedSingleCompany(client, blueprintA, passwordHash, canBypassRls)
    const activationB = await seedSingleCompany(client, blueprintB, passwordHash, canBypassRls)
    await client.query('COMMIT')

    return {
      datasetId,
      layoutKey: layout.key,
      databaseName: validatedPool.runtime.databaseName,
      companyA: { ...blueprintA, activationSeeded: activationA },
      companyB: { ...blueprintB, activationSeeded: activationB },
      createdAt: new Date().toISOString(),
    }
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

/**
 * Removes all rows created for `dataset` from the isolated closure database in
 * exact FK- and trigger-safe order matching `src/lib/billing/delete-tenant.ts`,
 * `src/lib/leave/cleanup.ts`, and `src/lib/attendance/cleanup.ts`.
 */
export async function teardownSalonClosureDataset(
  validatedPool: ValidatedClosurePool,
  dataset: SalonClosureDataset,
): Promise<void> {
  const client = await validatedPool.pool.connect()
  try {
    await client.query('BEGIN')
    for (const tenantId of [dataset.companyA.id, dataset.companyB.id]) {
      await client.query(
        `SELECT set_config('app.tenant_id', $1, true), set_config('app.branch_ids', '*', true)`,
        [tenantId],
      )

      if (await tableExists(client, 'leave_decision_notices')) {
        await client.query(
          `DELETE FROM public.account_notifications n USING public.leave_decision_notices c
           WHERE n.id = c.notification_id AND n.account_id = c.recipient_account_id
             AND n.type = 'salon_leave_decision' AND n.metadata->>'tenantId' = c.tenant_id::text
             AND c.tenant_id = $1`,
          [tenantId],
        )
      }

      for (const tableName of TEARDOWN_TENANT_TABLES_ORDERED) {
        if (!(await tableExists(client, tableName))) continue
        await client.query(`DELETE FROM public."${tableName}" WHERE tenant_id = $1`, [tenantId])
      }
      await client.query(`DELETE FROM public.tenants WHERE id = $1`, [tenantId])
    }
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

/**
 * Captures deterministic row counts, SHA-256 digests of sorted `row_to_json(t)`,
 * and exact customer/account balance maps for the immutable control company
 * inside a single `REPEATABLE READ READ ONLY` transaction. Fails closed if any
 * table in `CONTROL_SNAPSHOT_TABLES` is missing.
 */
export async function captureControlCompanySnapshot(
  pool: pg.Pool,
  tenantId: string,
): Promise<ControlCompanySnapshot> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')
    await client.query(`SELECT set_config('app.tenant_id', $1, true), set_config('app.branch_ids', '*', true)`, [
      tenantId,
    ])

    const tables = {} as Record<ControlSnapshotTable, ControlTableSnapshot>
    const overallHash = createHash('sha256')

    for (const table of CONTROL_SNAPSHOT_TABLES) {
      const exists = await tableExists(client, table)
      if (!exists) {
        throw new Error(
          `Control snapshot table "public.${table}" is missing from the closure database.`,
        )
      }

      const whereColumn = table === 'tenants' ? 'id' : 'tenant_id'
      const result = await client.query<{ row_json: string }>(
        `SELECT row_to_json(t)::text AS row_json
         FROM public."${table}" AS t
         WHERE t."${whereColumn}" = $1
         ORDER BY row_to_json(t)::text ASC`,
        [tenantId],
      )

      const tableHash = createHash('sha256')
      for (const row of result.rows) {
        tableHash.update(row.row_json)
        tableHash.update('\n')
      }
      const digest = tableHash.digest('hex')
      tables[table] = {
        table,
        exists: true,
        rowCount: result.rows.length,
        digest,
      }
      overallHash.update(`${table}:${result.rows.length}:${digest}\n`)
    }

    const customerRes = await client.query<{ id: string; balance: string }>(
      `SELECT id, balance::text AS balance FROM public.customers WHERE tenant_id = $1 ORDER BY id ASC`,
      [tenantId],
    )
    const customerBalances: Record<string, string> = {}
    for (const row of customerRes.rows) {
      customerBalances[row.id] = row.balance
    }

    const accountRes = await client.query<{ id: string; balance: string }>(
      `SELECT id, balance::text AS balance FROM public.chart_of_accounts WHERE tenant_id = $1 ORDER BY id ASC`,
      [tenantId],
    )
    const accountBalances: Record<string, string> = {}
    for (const row of accountRes.rows) {
      accountBalances[row.id] = row.balance
    }

    return {
      tenantId,
      capturedAt: new Date().toISOString(),
      tables,
      customerBalances,
      accountBalances,
      overallDigest: overallHash.digest('hex'),
    }
  } finally {
    await client.query('ROLLBACK').catch(() => undefined)
    client.release()
  }
}

export function diffControlCompanySnapshots(
  before: ControlCompanySnapshot,
  after: ControlCompanySnapshot,
): ControlSnapshotDiff {
  const changedTables: string[] = []
  for (const table of CONTROL_SNAPSHOT_TABLES) {
    const prev = before.tables[table]
    const next = after.tables[table]
    if (prev.exists !== next.exists || prev.rowCount !== next.rowCount || prev.digest !== next.digest) {
      changedTables.push(table)
    }
  }

  const changedCustomerBalances: string[] = []
  const customerIds = new Set([
    ...Object.keys(before.customerBalances),
    ...Object.keys(after.customerBalances),
  ])
  for (const id of customerIds) {
    if (before.customerBalances[id] !== after.customerBalances[id]) {
      changedCustomerBalances.push(id)
    }
  }

  const changedAccountBalances: string[] = []
  const accountIds = new Set([
    ...Object.keys(before.accountBalances),
    ...Object.keys(after.accountBalances),
  ])
  for (const id of accountIds) {
    if (before.accountBalances[id] !== after.accountBalances[id]) {
      changedAccountBalances.push(id)
    }
  }

  return {
    unchanged:
      before.overallDigest === after.overallDigest &&
      changedTables.length === 0 &&
      changedCustomerBalances.length === 0 &&
      changedAccountBalances.length === 0,
    changedTables,
    changedCustomerBalances,
    changedAccountBalances,
  }
}

export async function assertControlCompanyUnchanged(
  pool: pg.Pool,
  before: ControlCompanySnapshot,
): Promise<ControlCompanySnapshot> {
  const after = await captureControlCompanySnapshot(pool, before.tenantId)
  const diff = diffControlCompanySnapshots(before, after)
  if (!diff.unchanged) {
    throw new Error(
      `Immutable control company (${before.tenantId}) changed: ` +
        `tables=[${diff.changedTables.join(', ')}] ` +
        `customers=[${diff.changedCustomerBalances.join(', ')}] ` +
        `accounts=[${diff.changedAccountBalances.join(', ')}]`,
    )
  }
  return after
}

export function createEgressAuditLog(allowedOrigins: readonly string[]): EgressAuditLog {
  const audit: EgressAuditLog = {
    allowedOrigins: [...allowedOrigins],
    blocked: [],
    probes: [],
  }
  probeUrlRegistry.set(audit, new Set<string>())
  return audit
}

function recordEgressEvent(
  audit: EgressAuditLog,
  method: string,
  rawUrl: string,
  resourceType: string,
  forceProbe = false,
): void {
  let origin = 'invalid-url'
  let pathname = '/'
  try {
    const parsed = new URL(rawUrl)
    origin = parsed.origin
    pathname = sanitizeEgressPathname(parsed.pathname)
  } catch {
    origin = 'invalid-url'
    pathname = '/'
  }

  const event: BlockedEgressEvent = {
    method,
    origin,
    pathname,
    resourceType,
    blockedAt: new Date().toISOString(),
  }
  const activeProbes = probeUrlRegistry.get(audit)
  if (forceProbe || activeProbes?.has(rawUrl)) {
    audit.probes.push(event)
  } else {
    audit.blocked.push(event)
  }
}

function mapWsOriginToHttp(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol === 'ws:') {
      return `http://${parsed.host}`
    }
    if (parsed.protocol === 'wss:') {
      return `https://${parsed.host}`
    }
    return parsed.origin
  } catch {
    return null
  }
}

const MAX_ROUTE_REDIRECTS = 10
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

function omitHeadersCaseInsensitive(
  headers: Record<string, string>,
  names: readonly string[],
): Record<string, string> {
  const blocked = new Set(names.map((name) => name.toLowerCase()))
  const next: Record<string, string> = {}
  for (const [key, value] of Object.entries(headers)) {
    if (blocked.has(key.toLowerCase())) continue
    next[key] = value
  }
  return next
}

/**
 * Installs a fail-closed loopback egress guard on a `BrowserContext` or `Page`.
 * Permits only configured `allowedOrigins` plus `data:`, `blob:`, and `about:`,
 * blocks non-loopback WebSockets via `routeWebSocket`, audits every response
 * origin and redirect `Location`, and verifies redirect chains hop-by-hop
 * before returning a visible redirect response so the browser updates `page.url()`.
 */
export async function installLoopbackEgressGuard(
  target: BrowserContext | Page,
  allowedOrigins: readonly string[],
  audit: EgressAuditLog,
): Promise<void> {
  const allowed = new Set(allowedOrigins)

  const attachResponseAudit = (page: Page): void => {
    page.on('response', (res) => {
      const resUrl = res.url()
      if (resUrl.startsWith('data:') || resUrl.startsWith('blob:') || resUrl.startsWith('about:')) {
        return
      }
      let parsedResUrl: URL | null = null
      try {
        parsedResUrl = new URL(resUrl)
      } catch {
        parsedResUrl = null
      }
      if (!parsedResUrl || !allowed.has(parsedResUrl.origin)) {
        recordEgressEvent(audit, res.request().method(), resUrl, res.request().resourceType())
      }
      const resStatus = res.status()
      if (resStatus >= 300 && resStatus < 400 && resStatus !== 304) {
        const resLocation = res.headers().location
        if (typeof resLocation === 'string' && resLocation.trim() !== '') {
          let resolvedLocation: URL | null = null
          try {
            resolvedLocation = new URL(resLocation, resUrl)
          } catch {
            resolvedLocation = null
          }
          if (!resolvedLocation || !allowed.has(resolvedLocation.origin)) {
            recordEgressEvent(
              audit,
              res.request().method(),
              resolvedLocation ? resolvedLocation.toString() : resLocation,
              res.request().resourceType(),
            )
          }
        }
      }
    })
  }

  if ('mainFrame' in target) {
    attachResponseAudit(target)
  } else {
    for (const existingPage of target.pages()) {
      attachResponseAudit(existingPage)
    }
    target.on('page', attachResponseAudit)
  }

  await target.routeWebSocket(/.*/, async (ws: WebSocketRoute) => {
    const rawUrl = ws.url()
    const mappedOrigin = mapWsOriginToHttp(rawUrl)
    if (mappedOrigin && allowed.has(mappedOrigin)) {
      ws.connectToServer()
      return
    }
    recordEgressEvent(audit, 'WS', rawUrl, 'websocket')
    await ws.close({ code: 1008, reason: 'Blocked non-loopback WebSocket' })
  })

  await target.route('**/*', async (route: Route) => {
    const request = route.request()
    const rawUrl = request.url()
    if (rawUrl.startsWith('data:') || rawUrl.startsWith('blob:') || rawUrl.startsWith('about:')) {
      await route.continue()
      return
    }

    let parsed: URL | null = null
    try {
      parsed = new URL(rawUrl)
    } catch {
      parsed = null
    }

    if (!parsed || !allowed.has(parsed.origin)) {
      recordEgressEvent(audit, request.method(), rawUrl, request.resourceType())
      await route.abort('blockedbyclient')
      return
    }

    const crossOriginContexts: APIRequestContext[] = []
    let initialResponse: APIResponse | null = null
    let initialFulfilled = false
    try {
      const initialMethod = request.method().toUpperCase()
      initialResponse = await route.fetch({ maxRedirects: 0 })
      const initialStatus = initialResponse.status()

      if (initialStatus < 300 || initialStatus >= 400 || initialStatus === 304) {
        initialFulfilled = true
        await route.fulfill({ response: initialResponse })
        return
      }

      const location0 = initialResponse.headers().location
      if (
        !REDIRECT_STATUSES.has(initialStatus) ||
        typeof location0 !== 'string' ||
        location0.trim() === ''
      ) {
        await initialResponse.dispose().catch(() => undefined)
        initialFulfilled = true
        await route.abort('failed')
        return
      }

      let resolved0: URL | null = null
      try {
        resolved0 = new URL(location0, parsed.toString())
      } catch {
        resolved0 = null
      }
      if (!resolved0 || !allowed.has(resolved0.origin)) {
        recordEgressEvent(
          audit,
          initialMethod,
          resolved0 ? resolved0.toString() : location0,
          request.resourceType(),
        )
        await initialResponse.dispose().catch(() => undefined)
        initialFulfilled = true
        await route.abort('blockedbyclient')
        return
      }

      const isReadOnlyFollow =
        initialStatus === 303 ||
        ((initialStatus === 301 || initialStatus === 302) && initialMethod === 'POST') ||
        initialMethod === 'GET' ||
        initialMethod === 'HEAD'

      if (!isReadOnlyFollow) {
        initialFulfilled = true
        await route.fulfill({ response: initialResponse })
        return
      }

      let currentUrl = resolved0.toString()
      let currentOrigin = resolved0.origin
      let currentMethod =
        (initialStatus === 303 && initialMethod !== 'HEAD') ||
        ((initialStatus === 301 || initialStatus === 302) && initialMethod === 'POST')
          ? 'GET'
          : initialMethod
      let currentHeaders: Record<string, string> = { ...(await request.allHeaders()) }
      if (
        initialStatus === 303 ||
        ((initialStatus === 301 || initialStatus === 302) && initialMethod === 'POST')
      ) {
        currentHeaders = omitHeadersCaseInsensitive(currentHeaders, [
          'content-length',
          'content-type',
        ])
      }
      let taintedCrossOrigin = resolved0.origin !== parsed.origin
      if (taintedCrossOrigin) {
        currentHeaders = omitHeadersCaseInsensitive(currentHeaders, [
          'authorization',
          'cookie',
          'host',
        ])
      }

      let finalUrl = currentUrl
      for (let hop = 1; hop <= MAX_ROUTE_REDIRECTS; hop += 1) {
        const hopOptions: {
          method: string
          headers: Record<string, string>
          maxRedirects: number
        } = {
          method: currentMethod,
          headers: currentHeaders,
          maxRedirects: 0,
        }
        let probeResponse: APIResponse
        if (!taintedCrossOrigin) {
          probeResponse = await target.request.fetch(currentUrl, hopOptions)
        } else {
          const crossOriginCtx = await playwrightRequest.newContext({
            ignoreHTTPSErrors: false,
          })
          crossOriginContexts.push(crossOriginCtx)
          probeResponse = await crossOriginCtx.fetch(currentUrl, hopOptions)
        }

        const probeStatus = probeResponse.status()
        const probeLocation = probeResponse.headers().location
        await probeResponse.dispose().catch(() => undefined)

        if (probeStatus < 300 || probeStatus >= 400 || probeStatus === 304) {
          finalUrl = currentUrl
          break
        }

        if (
          !REDIRECT_STATUSES.has(probeStatus) ||
          typeof probeLocation !== 'string' ||
          probeLocation.trim() === ''
        ) {
          await initialResponse.dispose().catch(() => undefined)
          initialFulfilled = true
          await route.abort('failed')
          return
        }

        let nextResolved: URL | null = null
        try {
          nextResolved = new URL(probeLocation, currentUrl)
        } catch {
          nextResolved = null
        }
        if (!nextResolved || !allowed.has(nextResolved.origin)) {
          recordEgressEvent(
            audit,
            currentMethod,
            nextResolved ? nextResolved.toString() : probeLocation,
            request.resourceType(),
          )
          await initialResponse.dispose().catch(() => undefined)
          initialFulfilled = true
          await route.abort('blockedbyclient')
          return
        }

        if (hop >= MAX_ROUTE_REDIRECTS) {
          await initialResponse.dispose().catch(() => undefined)
          initialFulfilled = true
          await route.abort('failed')
          return
        }

        if (
          (probeStatus === 303 && currentMethod !== 'HEAD') ||
          ((probeStatus === 301 || probeStatus === 302) && currentMethod === 'POST')
        ) {
          currentMethod = 'GET'
          currentHeaders = omitHeadersCaseInsensitive(currentHeaders, [
            'content-length',
            'content-type',
          ])
        } else if (probeStatus === 303 && currentMethod === 'HEAD') {
          currentHeaders = omitHeadersCaseInsensitive(currentHeaders, [
            'content-length',
            'content-type',
          ])
        }

        if (nextResolved.origin !== currentOrigin) {
          taintedCrossOrigin = true
          currentHeaders = omitHeadersCaseInsensitive(currentHeaders, [
            'authorization',
            'cookie',
            'host',
          ])
        }

        currentUrl = nextResolved.toString()
        currentOrigin = nextResolved.origin
      }

      if (finalUrl === resolved0.toString()) {
        initialFulfilled = true
        await route.fulfill({ response: initialResponse })
      } else {
        const redirectHeaders: Record<string, string> = {
          ...initialResponse.headers(),
          location: finalUrl,
        }
        await initialResponse.dispose().catch(() => undefined)
        initialFulfilled = true
        await route.fulfill({
          status: initialStatus,
          headers: redirectHeaders,
        })
      }
    } catch {
      if (initialResponse && !initialFulfilled) {
        await initialResponse.dispose().catch(() => undefined)
      }
      await route.abort('failed').catch(() => undefined)
    } finally {
      for (const ctx of crossOriginContexts) {
        await ctx.dispose().catch(() => undefined)
      }
    }
  })
}

/**
 * Creates a hardened isolated browser context with `serviceWorkers: 'block'`,
 * `ignoreHTTPSErrors: false`, `acceptDownloads: true`, HTTP egress routing
 * guard, and WebSocket origin audit guard.
 */
export async function createIsolatedContext(
  browser: Browser,
  baseURL: string,
  allowedOrigins: readonly string[],
  audit: EgressAuditLog,
): Promise<BrowserContext> {
  const context = await browser.newContext({
    baseURL,
    serviceWorkers: 'block',
    ignoreHTTPSErrors: false,
    acceptDownloads: true,
  })
  await installLoopbackEgressGuard(context, allowedOrigins, audit)
  return context
}

export type IsolatedApiRequestOptions = Omit<
  NonNullable<Parameters<APIRequestContext['fetch']>[1]>,
  'method' | 'maxRedirects'
>

/**
 * Executes an `APIRequestContext` call after enforcing that both the target
 * origin and any `3xx` `Location` redirect target remain strictly inside
 * `allowedOrigins`, with `maxRedirects: 0`.
 */
export async function isolatedApiRequest(
  request: APIRequestContext,
  method: string,
  url: string,
  allowedOrigins: readonly string[],
  audit: EgressAuditLog,
  options?: IsolatedApiRequestOptions,
): Promise<APIResponse> {
  const allowed = new Set(allowedOrigins)
  let parsedTarget: URL
  try {
    parsedTarget = new URL(url)
  } catch {
    recordEgressEvent(audit, method, url, 'api-request')
    throw new Error(`Refusing isolated API request to invalid URL.`)
  }

  if (!allowed.has(parsedTarget.origin)) {
    recordEgressEvent(audit, method, url, 'api-request')
    throw new Error(
      `Refusing isolated API request to disallowed origin "${parsedTarget.origin}".`,
    )
  }

  const response = await request.fetch(url, {
    ...options,
    method,
    maxRedirects: 0,
  })

  const status = response.status()
  if (status >= 300 && status < 400) {
    const location = response.headers().location
    if (location) {
      let resolved: URL
      try {
        resolved = new URL(location, parsedTarget.toString())
      } catch {
        recordEgressEvent(audit, method, location, 'api-redirect')
        throw new Error('Refusing isolated API redirect to invalid Location header.')
      }
      if (!allowed.has(resolved.origin)) {
        recordEgressEvent(audit, method, resolved.toString(), 'api-redirect')
        throw new Error(
          `Refusing isolated API redirect to disallowed origin "${resolved.origin}".`,
        )
      }
    }
  }

  return response
}

export function assertZeroExternalEgress(audit: EgressAuditLog): void {
  if (audit.blocked.length > 0) {
    const summary = audit.blocked
      .map((item) => `${item.method} ${item.origin}${item.pathname} (${item.resourceType})`)
      .join('; ')
    throw new Error(`Detected blocked external egress attempt(s): ${summary}`)
  }
}

export async function probeBlockedExternalEgress(
  page: Page,
  audit: EgressAuditLog,
  probeUrl = 'https://egress-probe.invalid/closure-check',
): Promise<boolean> {
  let probeSet = probeUrlRegistry.get(audit)
  if (!probeSet) {
    probeSet = new Set<string>()
    probeUrlRegistry.set(audit, probeSet)
  }
  const beforeCount = audit.probes.length
  probeSet.add(probeUrl)
  try {
    const failed = await page.evaluate(async (url: string) => {
      try {
        await fetch(url)
        return false
      } catch {
        return true
      }
    }, probeUrl)
    const recorded = audit.probes.length > beforeCount
    if (!failed || !recorded) {
      throw new Error('Loopback egress guard failed to block and record the external probe request.')
    }
    return true
  } finally {
    probeSet.delete(probeUrl)
  }
}

interface SessionPayload {
  user?: {
    email?: string
    role?: string
    tenantId?: string
  }
}

async function fetchAndVerifySession(
  request: APIRequestContext,
  baseURL: string,
  allowedOrigins: readonly string[],
  audit: EgressAuditLog,
  persona: SalonPersonaAccount,
  expectedTenantId: string,
): Promise<void> {
  const sessionRes = await isolatedApiRequest(
    request,
    'GET',
    `${baseURL}/api/auth/session`,
    allowedOrigins,
    audit,
  )
  if (!sessionRes.ok()) {
    throw new Error(
      `Failed to verify session for persona "${persona.key}" (HTTP ${sessionRes.status()}).`,
    )
  }
  const session = (await sessionRes.json()) as SessionPayload
  const user = session?.user
  if (
    !user ||
    user.email !== persona.email ||
    user.role !== persona.role ||
    user.tenantId !== expectedTenantId
  ) {
    throw new Error(
      `Authenticated session mismatch for persona "${persona.key}": expected role="${persona.role}" tenant="${expectedTenantId}".`,
    )
  }
}

/**
 * Sets `pp_locale` cookie, logs in as `persona` through the NextAuth CSRF
 * credentials callback using `isolatedApiRequest`, verifies `/api/auth/session`
 * matches email/role/tenantId, and confirms navigation does not fall back to `/login`.
 */
export async function loginAsSalonPersona(
  page: Page,
  baseURL: string,
  tenantSlug: string,
  expectedTenantId: string,
  persona: SalonPersonaAccount,
  locale: ClosureLocale,
  allowedOrigins: readonly string[],
  audit: EgressAuditLog,
): Promise<void> {
  await page.context().addCookies([
    {
      name: 'pp_locale',
      value: locale,
      url: baseURL,
    },
  ])

  const csrfResponse = await isolatedApiRequest(
    page.request,
    'GET',
    `${baseURL}/api/auth/csrf`,
    allowedOrigins,
    audit,
  )
  if (!csrfResponse.ok()) {
    throw new Error(`Failed to fetch CSRF token (HTTP ${csrfResponse.status()}).`)
  }
  const csrfPayload = (await csrfResponse.json()) as { csrfToken?: string }
  if (!csrfPayload.csrfToken) {
    throw new Error('CSRF token missing from /api/auth/csrf response.')
  }

  const loginResponse = await isolatedApiRequest(
    page.request,
    'POST',
    `${baseURL}/api/auth/callback/credentials`,
    allowedOrigins,
    audit,
    {
      form: {
        email: persona.email,
        password: persona.password,
        tenantSlug,
        csrfToken: csrfPayload.csrfToken,
        callbackUrl: `${baseURL}/c/${tenantSlug}/dashboard`,
      },
    },
  )

  if (loginResponse.status() >= 400) {
    throw new Error(
      `Credentials login failed for persona "${persona.key}" in tenant "${tenantSlug}" (HTTP ${loginResponse.status()}).`,
    )
  }
  const redirectLocation = loginResponse.headers().location ?? ''
  if (redirectLocation.includes('error=')) {
    throw new Error(
      `Credentials login redirected with an error for persona "${persona.key}" in tenant "${tenantSlug}".`,
    )
  }

  await fetchAndVerifySession(
    page.request,
    baseURL,
    allowedOrigins,
    audit,
    persona,
    expectedTenantId,
  )

  const dashRes = await page.goto(`${baseURL}/c/${tenantSlug}/dashboard`, {
    waitUntil: 'domcontentloaded',
  })
  const dashStatus = dashRes?.status() ?? 0
  const landedPath = new URL(page.url()).pathname
  if (
    dashRes === null ||
    dashStatus < 200 ||
    dashStatus >= 300 ||
    landedPath !== `/c/${tenantSlug}/dashboard`
  ) {
    throw new Error(
      `Dashboard navigation after login failed for persona "${persona.key}": expected HTTP 2xx on "/c/${tenantSlug}/dashboard", received status=${dashStatus} path="${landedPath}".`,
    )
  }
}

function todayInZone(timeZone: string): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
  return formatter.format(new Date())
}

async function assertDeniedApiJson(
  response: APIResponse,
  expectedStatuses: readonly number[],
): Promise<{ readonly passed: boolean; readonly detail: string }> {
  const status = response.status()
  if (!expectedStatuses.includes(status)) {
    return {
      passed: false,
      detail: `expected HTTP ${expectedStatuses.join('/')}, received ${status}`,
    }
  }

  let parsed: unknown = null
  try {
    parsed = await response.json()
  } catch {
    return {
      passed: false,
      detail: `HTTP ${status} returned non-JSON body (expected non-empty code or error string)`,
    }
  }

  if (parsed !== null && typeof parsed === 'object') {
    const body = parsed as { code?: unknown; error?: unknown }
    const hasCode = typeof body.code === 'string' && body.code.trim() !== ''
    const hasError = typeof body.error === 'string' && body.error.trim() !== ''
    if (hasCode || hasError) {
      return {
        passed: true,
        detail: `HTTP ${status} with ${hasCode ? 'code' : 'error'}`,
      }
    }
  }

  return {
    passed: false,
    detail: `HTTP ${status} missing non-empty JSON "code" or "error" string`,
  }
}

async function withPersonaContext<T>(
  browser: Browser,
  baseURL: string,
  allowedOrigins: readonly string[],
  audit: EgressAuditLog,
  tenantSlug: string,
  expectedTenantId: string,
  persona: SalonPersonaAccount,
  locale: ClosureLocale,
  run: (page: Page) => Promise<T>,
): Promise<T> {
  const context = await createIsolatedContext(browser, baseURL, allowedOrigins, audit)
  try {
    const page = await context.newPage()
    await loginAsSalonPersona(
      page,
      baseURL,
      tenantSlug,
      expectedTenantId,
      persona,
      locale,
      allowedOrigins,
      audit,
    )
    return await run(page)
  } finally {
    await context.close()
  }
}

export interface VerifyDenialPathsParams {
  readonly browser: Browser
  readonly pool: pg.Pool
  readonly baseURL: string
  readonly allowedOrigins: readonly string[]
  readonly dataset: SalonClosureDataset
  readonly layout: ClosureLayout
}

/**
 * Verifies live app readiness, unauthenticated API denials, forbidden legacy
 * Salon routes, restricted role denials, branch/cross-tenant isolation,
 * control-company immutability, and zero external egress before the positive
 * journey starts.
 */
export async function verifyDenialPathsBeforePositiveJourney(
  params: VerifyDenialPathsParams,
): Promise<VerifiedDenialReceipt> {
  const { browser, pool, baseURL, allowedOrigins, dataset, layout } = params
  const checks: DenialCheckEntry[] = []
  const egressAudit = createEgressAuditLog(allowedOrigins)
  const controlBefore = await captureControlCompanySnapshot(pool, dataset.companyB.id)
  const kuwaitToday = todayInZone('Asia/Kuwait')

  const record = (name: string, passed: boolean, detail: string) => {
    checks.push({ name, passed, detail })
    if (!passed) {
      throw new Error(`Pre-journey denial gate failed [${name}]: ${detail}`)
    }
  }

  // 0. Live app readiness & 1. Unauthenticated API calls must return 401 with JSON error.
  const anonContext = await createIsolatedContext(browser, baseURL, allowedOrigins, egressAudit)
  try {
    const healthRes = await isolatedApiRequest(
      anonContext.request,
      'GET',
      `${baseURL}/api/health`,
      allowedOrigins,
      egressAudit,
    )
    if (healthRes.status() !== 200) {
      throw new Error(`App readiness check GET /api/health returned HTTP ${healthRes.status()}.`)
    }
    const csrfRes = await isolatedApiRequest(
      anonContext.request,
      'GET',
      `${baseURL}/api/auth/csrf`,
      allowedOrigins,
      egressAudit,
    )
    if (csrfRes.status() !== 200) {
      throw new Error(`App readiness check GET /api/auth/csrf returned HTTP ${csrfRes.status()}.`)
    }

    const unauthRoutes = [
      `/api/service-appointments?day=${kuwaitToday}&branchId=${dataset.companyA.branches.east.id}`,
      `/api/pos-daily-summary?date=${kuwaitToday}`,
      '/api/hr/staff-documents',
    ]
    for (const route of unauthRoutes) {
      const response = await isolatedApiRequest(
        anonContext.request,
        'GET',
        `${baseURL}${route}`,
        allowedOrigins,
        egressAudit,
      )
      const outcome = await assertDeniedApiJson(response, [401])
      record(`unauth-401:${route.split('?')[0]}`, outcome.passed, outcome.detail)
    }
  } finally {
    await anonContext.close()
  }

  // 2. Salon forbidden legacy routes (owner session).
  await withPersonaContext(
    browser,
    baseURL,
    allowedOrigins,
    egressAudit,
    dataset.companyA.slug,
    dataset.companyA.id,
    dataset.companyA.personas.owner,
    layout.locale,
    async (page) => {
      for (const forbiddenPath of ['/appointments', '/settings/commissions', '/my/commissions']) {
        const expectedPath = `/c/${dataset.companyA.slug}${forbiddenPath}`
        const res = await isolatedApiRequest(
          page.request,
          'GET',
          `${baseURL}${expectedPath}`,
          allowedOrigins,
          egressAudit,
        )
        const status = res.status()
        const redirectLocation = res.headers().location ?? ''
        await res.dispose().catch(() => undefined)
        await fetchAndVerifySession(
          page.request,
          baseURL,
          allowedOrigins,
          egressAudit,
          dataset.companyA.personas.owner,
          dataset.companyA.id,
        )
        let locationDetail = ''
        if (redirectLocation) {
          try {
            locationDetail = ` location="${sanitizeEgressPathname(new URL(redirectLocation, baseURL).pathname)}"`
          } catch {
            locationDetail = ' location=":redacted"'
          }
        }
        const blocked = status === 404
        record(
          `salon-route-blocked:${forbiddenPath}`,
          blocked,
          `expected authenticated first-hop HTTP 404 on exact path "${expectedPath}", received status=${status}${locationDetail}`,
        )
      }

      // 4. Cross-tenant isolation: Company A owner targeting Company B IDs.
      const crossBranchRes = await isolatedApiRequest(
        page.request,
        'GET',
        `${baseURL}/api/pos-daily-summary?date=${kuwaitToday}&branchId=${dataset.companyB.branches.east.id}`,
        allowedOrigins,
        egressAudit,
      )
      const crossBranchCheck = await assertDeniedApiJson(crossBranchRes, [403, 404])
      record('cross-tenant:branch-daily-summary', crossBranchCheck.passed, crossBranchCheck.detail)

      const crossBookingRes = await isolatedApiRequest(
        page.request,
        'POST',
        `${baseURL}/api/service-appointments`,
        allowedOrigins,
        egressAudit,
        {
          headers: { 'Idempotency-Key': randomUUID() },
          data: {
            branchId: dataset.companyB.branches.east.id,
            staffUserId: dataset.companyB.personas.self.id,
            customerId: dataset.companyB.customer.id,
            scheduledDate: kuwaitToday,
            scheduledTime: '10:00',
            serviceItemIds: [dataset.companyB.items.serviceId],
            previewRevision: 'cross-tenant-denial-probe',
          },
        },
      )
      const crossBookingCheck = await assertDeniedApiJson(crossBookingRes, [403, 404])
      record('cross-tenant:create-appointment', crossBookingCheck.passed, crossBookingCheck.detail)
    },
  )

  // 3. Restricted role denials: viewer, reception, cashier, branchManager, westCashier.
  await withPersonaContext(
    browser,
    baseURL,
    allowedOrigins,
    egressAudit,
    dataset.companyA.slug,
    dataset.companyA.id,
    dataset.companyA.personas.viewer,
    layout.locale,
    async (page) => {
      const posSummary = await isolatedApiRequest(
        page.request,
        'GET',
        `${baseURL}/api/pos-daily-summary?date=${kuwaitToday}`,
        allowedOrigins,
        egressAudit,
      )
      const posCheck = await assertDeniedApiJson(posSummary, [403])
      record('viewer-denied:pos-daily-summary', posCheck.passed, posCheck.detail)

      const staffDocs = await isolatedApiRequest(
        page.request,
        'GET',
        `${baseURL}/api/hr/staff-documents`,
        allowedOrigins,
        egressAudit,
      )
      const docsCheck = await assertDeniedApiJson(staffDocs, [403])
      record('viewer-denied:staff-documents', docsCheck.passed, docsCheck.detail)
    },
  )

  await withPersonaContext(
    browser,
    baseURL,
    allowedOrigins,
    egressAudit,
    dataset.companyA.slug,
    dataset.companyA.id,
    dataset.companyA.personas.reception,
    layout.locale,
    async (page) => {
      const staffDocs = await isolatedApiRequest(
        page.request,
        'GET',
        `${baseURL}/api/hr/staff-documents`,
        allowedOrigins,
        egressAudit,
      )
      const docsCheck = await assertDeniedApiJson(staffDocs, [403])
      record('reception-denied:staff-documents', docsCheck.passed, docsCheck.detail)

      const createBooking = await isolatedApiRequest(
        page.request,
        'POST',
        `${baseURL}/api/service-appointments`,
        allowedOrigins,
        egressAudit,
        {
          headers: { 'Idempotency-Key': randomUUID() },
          data: {
            branchId: dataset.companyA.branches.east.id,
            staffUserId: dataset.companyA.personas.self.id,
            customerId: dataset.companyA.customer.id,
            scheduledDate: kuwaitToday,
            scheduledTime: '11:00',
            serviceItemIds: [dataset.companyA.items.serviceId],
            previewRevision: 'reception-denial-probe',
          },
        },
      )
      const bookingCheck = await assertDeniedApiJson(createBooking, [403])
      record('reception-denied:manage-appointments', bookingCheck.passed, bookingCheck.detail)
    },
  )

  await withPersonaContext(
    browser,
    baseURL,
    allowedOrigins,
    egressAudit,
    dataset.companyA.slug,
    dataset.companyA.id,
    dataset.companyA.personas.cashier,
    layout.locale,
    async (page) => {
      const staffDocs = await isolatedApiRequest(
        page.request,
        'GET',
        `${baseURL}/api/hr/staff-documents`,
        allowedOrigins,
        egressAudit,
      )
      const docsCheck = await assertDeniedApiJson(staffDocs, [403])
      record('cashier-denied:staff-documents', docsCheck.passed, docsCheck.detail)

      const westSummary = await isolatedApiRequest(
        page.request,
        'GET',
        `${baseURL}/api/pos-daily-summary?date=${kuwaitToday}&branchId=${dataset.companyA.branches.west.id}`,
        allowedOrigins,
        egressAudit,
      )
      const westCheck = await assertDeniedApiJson(westSummary, [403, 404])
      record('cashier-denied:west-branch-summary', westCheck.passed, westCheck.detail)
    },
  )

  await withPersonaContext(
    browser,
    baseURL,
    allowedOrigins,
    egressAudit,
    dataset.companyA.slug,
    dataset.companyA.id,
    dataset.companyA.personas.branchManager,
    layout.locale,
    async (page) => {
      const staffDocs = await isolatedApiRequest(
        page.request,
        'GET',
        `${baseURL}/api/hr/staff-documents`,
        allowedOrigins,
        egressAudit,
      )
      const docsCheck = await assertDeniedApiJson(staffDocs, [403])
      record('branch-manager-denied:staff-documents', docsCheck.passed, docsCheck.detail)
    },
  )

  await withPersonaContext(
    browser,
    baseURL,
    allowedOrigins,
    egressAudit,
    dataset.companyA.slug,
    dataset.companyA.id,
    dataset.companyA.personas.westCashier,
    layout.locale,
    async (page) => {
      const eastSummary = await isolatedApiRequest(
        page.request,
        'GET',
        `${baseURL}/api/pos-daily-summary?date=${kuwaitToday}&branchId=${dataset.companyA.branches.east.id}`,
        allowedOrigins,
        egressAudit,
      )
      const eastCheck = await assertDeniedApiJson(eastSummary, [403, 404])
      record('west-cashier-denied:east-branch-summary', eastCheck.passed, eastCheck.detail)
    },
  )

  // 5. Control company unchanged and zero external egress.
  const controlAfter = await assertControlCompanyUnchanged(pool, controlBefore)
  assertZeroExternalEgress(egressAudit)

  return {
    verified: true,
    datasetId: dataset.datasetId,
    layoutKey: layout.key,
    verifiedAt: new Date().toISOString(),
    checks,
    controlDigestBefore: controlBefore.overallDigest,
    controlDigestAfter: controlAfter.overallDigest,
  }
}

export interface ExpectedDenialReceiptBinding {
  readonly datasetId: string
  readonly layoutKey: ClosureLayout['key']
}

export function assertDenialsVerifiedBeforeJourney(
  receipt: VerifiedDenialReceipt | null | undefined,
  expected: ExpectedDenialReceiptBinding,
): asserts receipt is VerifiedDenialReceipt {
  if (!receipt || receipt.verified !== true) {
    throw new Error('Cannot start positive Salon closure journey before pre-journey denial checks pass.')
  }
  if (receipt.datasetId !== expected.datasetId) {
    throw new Error(
      `Denial receipt datasetId mismatch: expected "${expected.datasetId}", received "${receipt.datasetId}".`,
    )
  }
  if (receipt.layoutKey !== expected.layoutKey) {
    throw new Error(
      `Denial receipt layoutKey mismatch: expected "${expected.layoutKey}", received "${receipt.layoutKey}".`,
    )
  }

  const byName = new Map(receipt.checks.map((check) => [check.name, check]))
  const missingOrFailedRequired = REQUIRED_PRE_JOURNEY_DENIAL_CHECKS.filter((name) => {
    const entry = byName.get(name)
    return !entry || !entry.passed
  })
  if (missingOrFailedRequired.length > 0) {
    throw new Error(
      `Cannot start positive Salon closure journey; missing or failed required denial check(s): ${missingOrFailedRequired.join(', ')}.`,
    )
  }

  const failed = receipt.checks.filter((check) => !check.passed)
  if (failed.length > 0) {
    throw new Error(
      `Cannot start positive Salon closure journey; failed denial checks: ${failed.map((c) => c.name).join(', ')}.`,
    )
  }
  if (receipt.controlDigestBefore !== receipt.controlDigestAfter) {
    throw new Error('Control company digest changed during pre-journey denial verification.')
  }
}

export interface SalonClosureFixtures {
  closureBoundary: SalonClosureIsolationBoundary
  egressAudit: EgressAuditLog
  createLayoutHarness: (layout: ClosureLayout) => LayoutHarness
}

export const test = base.extend<SalonClosureFixtures>({
  closureBoundary: async ({ browserName: _browserName }, use) => {
    const boundary = resolveSalonClosureBoundary(process.env)
    await use(boundary)
  },

  egressAudit: async ({ context, closureBoundary }, use) => {
    const audit = createEgressAuditLog(closureBoundary.allowedOrigins)
    await installLoopbackEgressGuard(context, closureBoundary.allowedOrigins, audit)
    await use(audit)
    assertZeroExternalEgress(audit)
  },

  createLayoutHarness: async ({ browser }, use) => {
    const activeHarnesses: LayoutHarness[] = []

    const factory = (layout: ClosureLayout): LayoutHarness => {
      const runtime = assertClosureRuntimeReady(process.env)
      const validatedPool = createValidatedClosurePool(runtime)
      const pendingDatasets = new Map<string, SalonClosureDataset>()

      let closePromise: Promise<void> | null = null

      const harness: LayoutHarness = {
        layout,
        boundary: runtime,
        seed: async () => {
          const dataset = await seedSalonClosureDataset(validatedPool, layout)
          pendingDatasets.set(dataset.datasetId, dataset)
          return dataset
        },
        teardown: async (dataset) => {
          await teardownSalonClosureDataset(validatedPool, dataset)
          pendingDatasets.delete(dataset.datasetId)
        },
        captureControl: (tenantId) => captureControlCompanySnapshot(validatedPool.pool, tenantId),
        assertControlUnchanged: async (snapshot) => {
          await assertControlCompanyUnchanged(validatedPool.pool, snapshot)
        },
        verifyDenials: (dataset) =>
          verifyDenialPathsBeforePositiveJourney({
            browser,
            pool: validatedPool.pool,
            baseURL: runtime.baseURL,
            allowedOrigins: runtime.allowedOrigins,
            dataset,
            layout,
          }),
        close: () => {
          if (!closePromise) {
            closePromise = (async () => {
              const errors: string[] = []
              for (const dataset of Array.from(pendingDatasets.values())) {
                try {
                  await teardownSalonClosureDataset(validatedPool, dataset)
                  pendingDatasets.delete(dataset.datasetId)
                } catch (error) {
                  errors.push(
                    `teardown(${dataset.datasetId}): ${error instanceof Error ? error.message : String(error)}`,
                  )
                }
              }
              try {
                await validatedPool.end()
              } catch (error) {
                errors.push(`pool.end(): ${error instanceof Error ? error.message : String(error)}`)
              }
              if (errors.length > 0) {
                throw new Error(`Salon closure harness cleanup failed: ${errors.join(' | ')}`)
              }
            })()
          }
          return closePromise
        },
      }

      activeHarnesses.push(harness)
      return harness
    }

    try {
      await use(factory)
    } finally {
      const closeErrors: string[] = []
      for (const harness of activeHarnesses) {
        try {
          await harness.close()
        } catch (error) {
          closeErrors.push(error instanceof Error ? error.message : String(error))
        }
      }
      if (closeErrors.length > 0) {
        throw new Error(`Salon closure fixture teardown failed: ${closeErrors.join(' | ')}`)
      }
    }
  },
})
