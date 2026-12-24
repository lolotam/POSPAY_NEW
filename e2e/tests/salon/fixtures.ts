import { createHash, randomBytes, randomUUID } from 'node:crypto'
import http from 'node:http'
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
  assertLoopbackAuthCookieHeaders,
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
  'salon_payroll_allocations',
  'salon_commission_entries',
  'commission_payouts',
  'salon_statement_lines',
  'staff_documents',
  'staff_document_reminders',
  'leave_requests',
  'leave_types',
  'leave_allowances',
  'leave_dates',
  'leave_decision_notices',
  'leave_movements',
  'leave_events',
  'leave_approval_grants',
  'overtime_decisions',
  'attendance_records',
  'attendance_policies',
  'attendance_shift_definitions',
  'attendance_occurrences',
  'attendance_past_corrections',
  'service_booking_buffers',
  'service_appointment_lines',
  'service_appointment_events',
  'account_notifications',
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
 * Tenant-scoped tables whose `BEFORE DELETE` trigger unconditionally rejects
 * deletion with SQLSTATE `23514` even under `BYPASSRLS`.
 * - `pos_offline_credit_allocations`: `offline_assignment_guard`
 *   (`drizzle/0172_offline_pos_credit.sql:226-255`).
 */
const IMMUTABLE_NO_DELETE_TENANT_TABLES: readonly string[] = [
  'pos_offline_credit_allocations',
]

const IMMUTABLE_NO_DELETE_TENANT_TABLE_SET = new Set<string>(IMMUTABLE_NO_DELETE_TENANT_TABLES)

/**
 * FK- and trigger-safe tenant teardown order covering the 245 tenant-scoped
 * tables from `drizzle/*.sql`, matching `src/lib/billing/delete-tenant.ts`,
 * `src/lib/leave/cleanup.ts`, `src/lib/attendance/cleanup.ts`, and
 * `src/lib/appointments/booking/cleanup.ts`.
 * `collection_files` (no `tenant_id`) and `account_notifications` (joined via
 * `leave_decision_notices`) are deleted explicitly before the unified loop.
 * Before any `DELETE`, teardown fails fast if any table in
 * `IMMUTABLE_NO_DELETE_TENANT_TABLES` contains rows or if `public.files` has
 * cross-tenant foreign dependencies, then discovers all `tenant_id` tables and
 * immediate blocking FKs and runs `planTenantTeardownOrder` using this list as
 * priority order. `IMMUTABLE_NO_DELETE_TENANT_TABLES` are excluded from the
 * delete plan. `tenant_usage` is excluded from the main/residual passes and
 * deleted last so `AFTER DELETE` storage/usage triggers do not recreate it
 * before deleting `tenants`.
 */
const SAFE_SQL_IDENTIFIER_RE = /^[a-z0-9_]+$/

const TEARDOWN_TENANT_TABLES_ORDERED: readonly string[] = [
  // Service appointments & deposits (gateway_transactions BEFORE service_deposits, payments, sales, subscriptions)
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
  'salon_payroll_allocations',
  'advance_recovery_records',
  'employee_advances',
  'payroll_runs',
  // Salon commissions (statement lines BEFORE commissions & immutable ledger entries)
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
  // Stock, sales lines & ledger
  'stock_movements',
  'warehouse_stock',
  'pos_payment_attempts',
  'payments',
  'refunds',
  'held_sales',
  'sale_item_performers',
  'sale_items',
  'gl_entries',
  'pos_closing_reconciliation',
  'pos_opening_balances',
  'pos_profile_users',
  'accounting_settings',
  // Staff documents, files & audit logs
  'staff_document_reminders',
  'staff_documents',
  'file_audit_logs',
  'file_versions',
  'idempotency_keys',
  'activity_logs',
  'user_scopes',
  'customer_credit_transactions',
  // Additional tenant-scoped tables in strict child-before-parent FK order
  'account_sessions',
  'ai_alerts',
  'ai_chat_messages',
  'ai_error_logs',
  'appointments',
  'bank_transactions',
  'budget_items',
  'budgets',
  'cancellation_reasons',
  'collections',
  'core_returns',
  'day_end_sessions',
  'dealer_payments',
  'dealer_allocations',
  'dealership_inspections',
  'document_comments',
  'document_counters',
  'dunnings',
  'dunning_types',
  'email_settings',
  'estimate_templates',
  'inspection_photos',
  'files',
  'inspection_damage_marks',
  'inspection_responses',
  'inspection_checklist_items',
  'inspection_categories',
  'insurance_estimate_attachments',
  'insurance_estimate_items',
  'insurance_estimate_revisions',
  'insurance_estimates',
  'insurance_assessors',
  'insurance_companies',
  'item_batches',
  'item_cost_history',
  'item_supplier_costs',
  'label_templates',
  'labor_guides',
  'layaway_items',
  'layaway_payments',
  'layaways',
  'lockout_events',
  'loyalty_programs',
  'modifier_group_items',
  'modifiers',
  'modifier_groups',
  'module_access',
  'notification_logs',
  'notification_templates',
  'notification_usage',
  'part_compatibility',
  'payment_allocations',
  'payment_connections',
  'payment_entry_deductions',
  'payment_entry_references',
  'journal_entry_items',
  'payment_ledger',
  'payment_requests',
  'payment_entries',
  'modes_of_payment',
  'bank_accounts',
  'payment_schedules',
  'payment_terms_template_items',
  'payment_terms',
  'payment_terms_templates',
  'period_closing_vouchers',
  'pos_offline_action_events',
  'pos_closing_entries',
  'pos_offline_reviews',
  'pos_offline_actions',
  'pos_offline_credit_decisions',
  'pos_offline_credit_allocations',
  'pos_offline_grants',
  'pos_offline_challenges',
  'pos_offline_credentials',
  'pos_profile_item_groups',
  'pos_profile_payment_methods',
  'print_templates',
  'letter_heads',
  'purchase_payments',
  'purchase_requisition_items',
  'recipe_ingredients',
  'recipes',
  'recurring_journal_templates',
  'reservations',
  'restaurant_bill_part_lines',
  'restaurant_bill_parts',
  'restaurant_order_item_voids',
  'kitchen_order_items',
  'kitchen_orders',
  'restaurant_order_items',
  'restaurant_orders',
  'pos_offline_devices',
  'role_permission_overrides',
  'salary_slip_components',
  'salary_slips',
  'employee_profiles',
  'salary_structure_components',
  'salary_components',
  'salary_structures',
  'sales_order_items',
  'sales_orders',
  'saved_reports',
  'serial_number_movements',
  'item_serial_numbers',
  'purchase_items',
  'purchase_receipt_items',
  'purchase_order_items',
  'purchase_receipts',
  'purchases',
  'settings',
  'setup_progress',
  'sms_settings',
  'staff_chat_messages',
  'staff_chat_participants',
  'staff_chat_conversations',
  'stock_take_items',
  'stock_takes',
  'stock_transfer_items',
  'stock_transfers',
  'storage_alerts',
  'subscriptions',
  'account_tenants',
  'supplier_balance_audit',
  'supplier_quotation_items',
  'supplier_quotations',
  'purchase_requisitions',
  'table_group_members',
  'restaurant_tables',
  'table_groups',
  'tax_template_items',
  'chart_of_accounts',
  'test_drives',
  'user_warehouses',
  'vehicle_documents',
  'vehicle_expenses',
  'journal_entries',
  'fiscal_years',
  'vehicle_imports',
  'purchase_orders',
  'suppliers',
  'vehicle_inspections',
  'inspection_templates',
  'vehicle_ownership_history',
  'vehicle_sale_details',
  'financing_options',
  'trade_in_vehicles',
  'vehicle_type_diagram_views',
  'vehicle_warranties',
  'vehicle_inventory',
  'sales',
  'pos_opening_entries',
  'pos_profiles',
  'waste_log',
  'item_units',
  'units_of_measure',
  'work_order_assignment_history',
  'work_order_parts',
  'items',
  'categories',
  'tax_templates',
  'work_order_services',
  'service_types',
  'service_type_groups',
  'work_orders',
  'cost_centers',
  'vehicles',
  'customers',
  'vehicle_types',
  'workspace_configs',
  // Core tenant graph (users & account_tenants & role_permission_overrides BEFORE custom_roles)
  'users',
  'custom_roles',
  'dealers',
  'warehouses',
  'branches',
  'activities',
  'tenant_usage',
]

interface ActiveProbeBinding {
  readonly url: string
  readonly page: Page
  readonly matchedEvents: BlockedEgressEvent[]
  readonly unexpectedBlockedEvents: BlockedEgressEvent[]
}

const activeProbeBindings = new WeakMap<EgressAuditLog, Set<ActiveProbeBinding>>()
const guardedContextAudits = new WeakMap<
  BrowserContext,
  Map<EgressAuditLog, ReadonlySet<string>>
>()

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

type EgressRouteErrorCode =
  | 'TIMEOUT'
  | 'ABORTED'
  | 'TARGET_CLOSED'
  | 'CONNECTION_REFUSED'
  | 'CONNECTION_RESET'
  | 'DNS_OR_NETWORK'
  | 'EGRESS_BLOCKED'
  | 'ROUTE_FETCH_ERROR'

function getErrorCode(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error) {
    const code = (error as { code?: unknown }).code
    if (typeof code === 'string') {
      return code.toLowerCase()
    }
  }
  return ''
}

function primaryErrorSummary(error: Error): string {
  const raw = typeof error.message === 'string' ? error.message : ''
  const beforeCallLog = raw.split(/\r?\n\s*Call log:/i)[0] ?? raw
  const firstLine = beforeCallLog.split(/\r?\n/)[0] ?? ''
  return firstLine.replace(/https?:\/\/\S+/gi, '').trim().toLowerCase()
}

function classifyEgressErrorCode(error: unknown): EgressRouteErrorCode {
  if (!(error instanceof Error)) {
    return 'ROUTE_FETCH_ERROR'
  }
  const name = typeof error.name === 'string' ? error.name.toLowerCase() : ''
  const code = getErrorCode(error)
  const summary = primaryErrorSummary(error)

  if (/closure_egress_blocked|closure_provider_mock_blocked/.test(summary)) {
    return 'EGRESS_BLOCKED'
  }
  if (code === 'econnrefused' || /\b(?:econnrefused|err_connection_refused)\b/.test(summary)) {
    return 'CONNECTION_REFUSED'
  }
  if (
    code === 'econnreset' ||
    /\b(?:econnreset|err_connection_reset)\b|socket hang up/.test(summary)
  ) {
    return 'CONNECTION_RESET'
  }
  if (
    name === 'timeouterror' ||
    code === 'etimedout' ||
    /\b(?:timeout|timed out|etimedout)\b/.test(summary)
  ) {
    return 'TIMEOUT'
  }
  if (
    code === 'target_closed' ||
    /target page, context or browser has been closed|target closed|context closed|page closed|browser has been closed|request context disposed|api request context disposed|browser context closed/.test(
      summary,
    )
  ) {
    return 'TARGET_CLOSED'
  }
  if (
    name === 'aborterror' ||
    code === 'econnaborted' ||
    code === 'err_aborted' ||
    /\b(?:net::err_aborted|request\s+was\s+aborted|request\s+aborted|navigation\s+was\s+aborted|navigation\s+aborted|the\s+operation\s+was\s+aborted|operation\s+was\s+aborted|route\s+is\s+already\s+handled|route\s+is\s+not\s+available)\b/.test(
      summary,
    )
  ) {
    return 'ABORTED'
  }
  if (
    code === 'enotfound' ||
    /\b(?:enotfound|err_name_not_resolved|err_failed)\b|\bnetwork\b/.test(summary)
  ) {
    return 'DNS_OR_NETWORK'
  }
  return 'ROUTE_FETCH_ERROR'
}

function isBenignEgressTeardownError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false
  }
  const name = typeof error.name === 'string' ? error.name.toLowerCase() : ''
  const code = getErrorCode(error)
  const summary = primaryErrorSummary(error)
  return (
    code === 'target_closed' ||
    /target page, context or browser has been closed|target closed|context closed|page closed|browser has been closed|request context disposed|api request context disposed|browser context closed|route is already handled|route is not available/.test(
      summary,
    ) ||
    name === 'aborterror' ||
    /\b(?:net::err_aborted|request\s+was\s+aborted|request\s+aborted|navigation\s+was\s+aborted|navigation\s+aborted|the\s+operation\s+was\s+aborted|aborted\s+by\s+the\s+user)\b/.test(
      summary,
    )
  )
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
      email: `${tpl.key.toLowerCase()}@${emailDomain}`,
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

async function procedureExists(client: pg.PoolClient, signature: string): Promise<boolean> {
  const result = await client.query<{ exists: boolean }>(
    `SELECT to_regprocedure($1) IS NOT NULL AS exists`,
    [signature],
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

function assertSafeSqlIdentifier(name: string): string {
  if (!SAFE_SQL_IDENTIFIER_RE.test(name)) {
    throw new Error(`Unsafe SQL table identifier encountered during tenant teardown: "${name}".`)
  }
  return name
}

const TEARDOWN_KNOWN_TABLE_SET = new Set<string>(TEARDOWN_TENANT_TABLES_ORDERED)

interface ForeignKeyEdge {
  readonly child_table: string
  readonly parent_table: string
}

function planTenantTeardownOrder(
  discoveredTables: readonly string[],
  edges: readonly ForeignKeyEdge[],
  staticOrder: readonly string[] = TEARDOWN_TENANT_TABLES_ORDERED,
): string[] {
  const staticRank = new Map<string, number>()
  staticOrder.forEach((table, index) => {
    staticRank.set(table, index)
  })

  const comparePriority = (a: string, b: string): number => {
    const rankA = staticRank.has(a) ? (staticRank.get(a) as number) : -1
    const rankB = staticRank.has(b) ? (staticRank.get(b) as number) : -1
    if (rankA !== rankB) return rankA - rankB
    return a.localeCompare(b)
  }

  const uniqueTables = [...new Set(discoveredTables)]
    .map(assertSafeSqlIdentifier)
    .filter(
      (name) =>
        name !== 'tenants' &&
        name !== 'tenant_usage' &&
        !IMMUTABLE_NO_DELETE_TENANT_TABLE_SET.has(name),
    )

  const tableSet = new Set(uniqueTables)
  const childrenToParents = new Map<string, Set<string>>()
  const inDegree = new Map<string, number>()
  for (const name of uniqueTables) {
    childrenToParents.set(name, new Set())
    inDegree.set(name, 0)
  }

  for (const edge of edges) {
    if (
      edge.child_table === edge.parent_table ||
      !tableSet.has(edge.child_table) ||
      !tableSet.has(edge.parent_table)
    ) {
      continue
    }
    const parents = childrenToParents.get(edge.child_table)
    if (!parents || parents.has(edge.parent_table)) continue
    parents.add(edge.parent_table)
    inDegree.set(edge.parent_table, (inDegree.get(edge.parent_table) ?? 0) + 1)
  }

  const remaining = new Set(uniqueTables)
  const ordered: string[] = []
  while (remaining.size > 0) {
    const ready = [...remaining]
      .filter((name) => (inDegree.get(name) ?? 0) === 0)
      .sort(comparePriority)
    const picked = ready.length > 0 ? ready[0] : [...remaining].sort(comparePriority)[0]
    if (!picked) break
    remaining.delete(picked)
    ordered.push(picked)
    const parents = childrenToParents.get(picked)
    if (parents) {
      for (const parent of parents) {
        if (!remaining.has(parent)) continue
        inDegree.set(parent, Math.max(0, (inDegree.get(parent) ?? 0) - 1))
      }
    }
  }
  return ordered
}

async function detachTenantSubscriptions(client: pg.PoolClient, tenantId: string): Promise<void> {
  const hasSub = await client.query<{ present: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM public.subscriptions WHERE tenant_id = $1) AS present`,
    [tenantId],
  )
  if (hasSub.rows[0]?.present !== true) return

  if (await tableExists(client, 'payhere_transactions')) {
    await client.query(
      `UPDATE public.payhere_transactions
       SET subscription_id = NULL,
           status = CASE WHEN status = 'pending' THEN 'cancelled'::payhere_transaction_status ELSE status END,
           status_message = CASE WHEN status = 'pending' THEN 'Cancelled: the company was deleted' ELSE status_message END,
           updated_at = now()
       WHERE subscription_id IN (SELECT id FROM public.subscriptions WHERE tenant_id = $1)`,
      [tenantId],
    )
  }
  if (await tableExists(client, 'gateway_transactions')) {
    await client.query(
      `UPDATE public.gateway_transactions
       SET subscription_id = NULL,
           status = CASE WHEN status = 'pending' THEN 'cancelled'::gateway_transaction_status ELSE status END,
           updated_at = now()
       WHERE subscription_id IN (SELECT id FROM public.subscriptions WHERE tenant_id = $1)`,
      [tenantId],
    )
  }
  if (await tableExists(client, 'credit_transactions')) {
    await client.query(
      `UPDATE public.credit_transactions
       SET subscription_id = NULL
       WHERE subscription_id IN (SELECT id FROM public.subscriptions WHERE tenant_id = $1)`,
      [tenantId],
    )
  }
  if (await tableExists(client, 'payment_deposits')) {
    await client.query(
      `UPDATE public.payment_deposits
       SET subscription_id = NULL
       WHERE subscription_id IN (SELECT id FROM public.subscriptions WHERE tenant_id = $1)`,
      [tenantId],
    )
  }
}

async function deleteTenantTablesWithRetry(
  client: pg.PoolClient,
  tenantId: string,
  orderedTables: readonly string[],
  knownTableSet: ReadonlySet<string>,
  options: { readonly maxPasses: number; readonly requireExistsCheck: boolean },
): Promise<void> {
  let pending: string[] = [...orderedTables]
  for (let pass = 0; pass < options.maxPasses && pending.length > 0; pass += 1) {
    const deferred: string[] = []
    for (const tableName of pending) {
      const safeName = assertSafeSqlIdentifier(tableName)
      if (options.requireExistsCheck || !knownTableSet.has(safeName)) {
        const existsRes = await client.query<{ present: boolean }>(
          `SELECT EXISTS (SELECT 1 FROM public."${safeName}" WHERE tenant_id = $1) AS present`,
          [tenantId],
        )
        if (existsRes.rows[0]?.present !== true) continue
      }

      await client.query('SAVEPOINT closure_teardown_drain_sp')
      try {
        if (safeName === 'subscriptions') {
          await detachTenantSubscriptions(client, tenantId)
        }
        await client.query(`DELETE FROM public."${safeName}" WHERE tenant_id = $1`, [tenantId])
      } catch (error) {
        const pgCode =
          typeof error === 'object' && error !== null && 'code' in error
            ? String((error as { code?: unknown }).code ?? '')
            : ''
        if (pass === 0 && options.maxPasses > 1 && pgCode === '23503') {
          await client.query('ROLLBACK TO SAVEPOINT closure_teardown_drain_sp')
          await client.query('RELEASE SAVEPOINT closure_teardown_drain_sp')
          deferred.push(safeName)
          continue
        }
        const detail = error instanceof Error ? error.message : String(error)
        throw new Error(
          `Tenant teardown failed for "public.${safeName}" on pass ${pass + 1} (code=${pgCode || 'unknown'}): ${detail}`,
          { cause: error },
        )
      }
      await client.query('RELEASE SAVEPOINT closure_teardown_drain_sp')
    }
    pending = deferred
  }
}

async function discoverTenantTeardownPlan(client: pg.PoolClient): Promise<string[]> {
  const excludedTables = ['tenants', 'tenant_usage', ...IMMUTABLE_NO_DELETE_TENANT_TABLES]
  const catalogResult = await client.query<{ table_name: string }>(
    `SELECT c.relname AS table_name
     FROM pg_class c
     JOIN pg_namespace n ON n.oid = c.relnamespace
     JOIN pg_attribute a ON a.attrelid = c.oid
     WHERE n.nspname = 'public'
       AND c.relkind = 'r'
       AND c.relname <> ALL($1::text[])
       AND a.attname = 'tenant_id'
       AND a.attnum > 0
       AND NOT a.attisdropped
     ORDER BY c.relname ASC`,
    [excludedTables],
  )

  const discoveredTables = catalogResult.rows.map((row) => assertSafeSqlIdentifier(row.table_name))
  if (discoveredTables.length === 0) return []

  const fkEdgesResult = await client.query<ForeignKeyEdge>(
    `SELECT DISTINCT child_c.relname AS child_table, parent_c.relname AS parent_table
     FROM pg_constraint con
     JOIN pg_class child_c ON child_c.oid = con.conrelid
     JOIN pg_namespace child_ns ON child_ns.oid = child_c.relnamespace
     JOIN pg_class parent_c ON parent_c.oid = con.confrelid
     JOIN pg_namespace parent_ns ON parent_ns.oid = parent_c.relnamespace
     WHERE con.contype = 'f'
       AND con.conrelid <> con.confrelid
       AND NOT con.condeferred
       AND con.confdeltype IN ('a', 'r', 'c')
       AND child_ns.nspname = 'public'
       AND parent_ns.nspname = 'public'
       AND child_c.relname = ANY($1::text[])
       AND parent_c.relname = ANY($1::text[])`,
    [discoveredTables],
  )

  return planTenantTeardownOrder(discoveredTables, fkEdgesResult.rows)
}

/**
 * Removes all rows created for `dataset` from the isolated closure database.
 * Fails fast before any `DELETE` if immutable no-delete tables contain rows
 * or if `public.files` rows have cross-tenant foreign dependencies. Discovers
 * all `tenant_id` tables and immediate blocking FKs up front, deletes them in
 * unified topological order with `TEARDOWN_TENANT_TABLES_ORDERED` as priority
 * tie-breaker and bounded 2-pass `SAVEPOINT` retry for cycles, runs 1 bounded
 * residual pass, then deletes `tenant_usage` and finally `tenants`.
 */
export async function teardownSalonClosureDataset(
  validatedPool: ValidatedClosurePool,
  dataset: SalonClosureDataset,
): Promise<void> {
  const client = await validatedPool.pool.connect()
  try {
    await client.query('BEGIN')
    const tenantIds = [dataset.companyA.id, dataset.companyB.id]

    // Phase 1: read-only pre-flight checks across every tenant before any DELETE runs.
    const teardownPlan = await discoverTenantTeardownPlan(client)
    const hasFilesTable = await tableExists(client, 'files')
    const hasFileDepGuard = hasFilesTable
      ? await procedureExists(client, 'public.pospay_file_row_has_foreign_dependencies(uuid)')
      : false
    const existingImmutableTables: string[] = []
    for (const immutableTable of IMMUTABLE_NO_DELETE_TENANT_TABLES) {
      const safeName = assertSafeSqlIdentifier(immutableTable)
      if (await tableExists(client, safeName)) existingImmutableTables.push(safeName)
    }

    for (const tenantId of tenantIds) {
      await client.query(
        `SELECT set_config('app.tenant_id', $1, true), set_config('app.branch_ids', '*', true)`,
        [tenantId],
      )

      for (const safeName of existingImmutableTables) {
        const presentRes = await client.query<{ present: boolean }, [string]>(
          `SELECT EXISTS (SELECT 1 FROM public."${safeName}" WHERE tenant_id = $1) AS present`,
          [tenantId],
        )
        if (presentRes.rows[0]?.present === true) {
          throw new Error(
            `Cannot teardown closure tenant "${tenantId}": immutable table "public.${safeName}" contains rows whose deletion is blocked by database trigger (SQLSTATE 23514). Run scenarios that write to "${safeName}" against a dedicated ephemeral database instead of reusing teardown.`,
          )
        }
      }

      if (hasFilesTable) {
        const hasTenantFiles = await client.query<{ present: boolean }, [string]>(
          `SELECT EXISTS (SELECT 1 FROM public.files WHERE tenant_id = $1) AS present`,
          [tenantId],
        )
        if (hasTenantFiles.rows[0]?.present === true) {
          if (!hasFileDepGuard) {
            throw new Error(
              `Cannot teardown closure tenant "${tenantId}": public.files has rows but guard procedure public.pospay_file_row_has_foreign_dependencies(uuid) is missing.`,
            )
          }
          const crossTenantFileLinks = await client.query<{ present: boolean }, [string]>(
            `SELECT EXISTS (
               SELECT 1 FROM public.files f
               WHERE f.tenant_id = $1 AND public.pospay_file_row_has_foreign_dependencies(f.id)
             ) AS present`,
            [tenantId],
          )
          if (crossTenantFileLinks.rows[0]?.present === true) {
            throw new Error(
              `Cannot teardown closure tenant "${tenantId}": public.files rows have cross-tenant foreign dependencies.`,
            )
          }
        }
      }
    }

    // Phase 2: tenant-by-tenant deletion in the unified plan order.
    for (const tenantId of tenantIds) {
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

      if ((await tableExists(client, 'collection_files')) && (await tableExists(client, 'collections'))) {
        await client.query(
          `DELETE FROM public.collection_files WHERE collection_id IN (SELECT id FROM public.collections WHERE tenant_id = $1)`,
          [tenantId],
        )
      }

      await deleteTenantTablesWithRetry(
        client,
        tenantId,
        teardownPlan,
        TEARDOWN_KNOWN_TABLE_SET,
        { maxPasses: 2, requireExistsCheck: false },
      )
      await deleteTenantTablesWithRetry(
        client,
        tenantId,
        teardownPlan,
        TEARDOWN_KNOWN_TABLE_SET,
        { maxPasses: 1, requireExistsCheck: true },
      )

      if (await tableExists(client, 'tenant_usage')) {
        await client.query(`DELETE FROM public.tenant_usage WHERE tenant_id = $1`, [tenantId])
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

      const result =
        table === 'account_notifications'
          ? await client.query<{ row_json: string }>(
              `SELECT row_to_json(t)::text AS row_json
               FROM public."account_notifications" AS t
               WHERE (t.metadata->>'tenantId') = $1::uuid::text
                  OR t.id IN (
                    SELECT sdr.notification_id FROM public.staff_document_reminders AS sdr
                    WHERE sdr.tenant_id = $1::uuid AND sdr.notification_id IS NOT NULL
                  )
                  OR t.id IN (
                    SELECT ldn.notification_id FROM public.leave_decision_notices AS ldn
                    WHERE ldn.tenant_id = $1::uuid AND ldn.notification_id IS NOT NULL
                  )
               ORDER BY row_to_json(t)::text ASC`,
              [tenantId],
            )
          : await client.query<{ row_json: string }>(
              `SELECT row_to_json(t)::text AS row_json
               FROM public."${table}" AS t
               WHERE t."${table === 'tenants' ? 'id' : 'tenant_id'}" = $1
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
  activeProbeBindings.set(audit, new Set<ActiveProbeBinding>())
  return audit
}

function recordEgressEvent(
  audit: EgressAuditLog,
  method: string,
  rawUrl: string,
  resourceType: string,
  forceProbe = false,
  sourcePage: Page | null = null,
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
  const bindings = activeProbeBindings.get(audit)
  let pageBinding: ActiveProbeBinding | null = null
  if (bindings && sourcePage !== null) {
    for (const binding of bindings) {
      if (binding.page === sourcePage) {
        pageBinding = binding
        break
      }
    }
  }
  if (pageBinding !== null && pageBinding.url === rawUrl) {
    audit.probes.push(event)
    pageBinding.matchedEvents.push(event)
  } else if (forceProbe) {
    audit.probes.push(event)
  } else {
    audit.blocked.push(event)
    if (pageBinding !== null) {
      pageBinding.unexpectedBlockedEvents.push(event)
    }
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
const HOP_BY_HOP_RESPONSE_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
])
const STATIC_FORWARD_REQUEST_HEADERS = [
  'accept',
  'if-none-match',
  'if-modified-since',
  'range',
] as const

function fetchLoopbackStaticRaw(
  url: URL,
  method: 'GET' | 'HEAD',
  requestHeaders: Record<string, string>,
  timeoutMs: number,
  closeTargets: readonly (Page | BrowserContext)[],
): Promise<{ readonly status: number; readonly headers: Record<string, string>; readonly body: Buffer }> {
  return new Promise<{
    readonly status: number
    readonly headers: Record<string, string>
    readonly body: Buffer
  }>((resolve, reject) => {
    const hostname =
      url.hostname.startsWith('[') && url.hostname.endsWith(']')
        ? url.hostname.slice(1, -1)
        : url.hostname
    const port = url.port !== '' ? Number(url.port) : 80
    const outHeaders: Record<string, string> = { 'accept-encoding': 'identity' }
    for (const [key, value] of Object.entries(requestHeaders)) {
      const lowerKey = key.toLowerCase()
      if ((STATIC_FORWARD_REQUEST_HEADERS as readonly string[]).includes(lowerKey)) {
        outHeaders[lowerKey] = value
      }
    }

    let settled = false
    const closeListeners: Array<{ target: Page | BrowserContext; onClose: () => void }> = []
    const cleanup = () => {
      for (const entry of closeListeners) {
        if ('mainFrame' in entry.target) {
          entry.target.off('close', entry.onClose)
        } else {
          entry.target.off('close', entry.onClose)
        }
      }
      closeListeners.length = 0
    }
    const settle = (value: {
      readonly status: number
      readonly headers: Record<string, string>
      readonly body: Buffer
    }) => {
      if (settled) return
      settled = true
      cleanup()
      resolve(value)
    }
    const fail = (error: Error) => {
      if (settled) return
      settled = true
      cleanup()
      reject(error)
    }

    const req = http.request(
      {
        hostname,
        port,
        path: `${url.pathname}${url.search}`,
        method,
        headers: outHeaders,
      },
      (res) => {
        const status = res.statusCode ?? 502
        const flatHeaders: Record<string, string> = {}
        for (const [rawKey, rawValue] of Object.entries(res.headers)) {
          if (rawValue === undefined) continue
          const lowerKey = rawKey.toLowerCase()
          if (HOP_BY_HOP_RESPONSE_HEADERS.has(lowerKey)) continue
          if (Array.isArray(rawValue)) {
            flatHeaders[lowerKey] =
              lowerKey === 'set-cookie' ? rawValue.join('\n') : rawValue.join(', ')
          } else {
            flatHeaders[lowerKey] = String(rawValue)
          }
        }
        if (
          (status >= 300 && status < 400 && status !== 304) ||
          method === 'HEAD' ||
          status === 204 ||
          status === 304
        ) {
          res.resume()
          settle({ status, headers: flatHeaders, body: Buffer.alloc(0) })
          return
        }
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
        })
        res.on('error', fail)
        res.on('aborted', () =>
          fail(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })),
        )
        res.on('close', () => {
          if (!settled && !res.complete) {
            fail(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }))
          }
        })
        res.on('end', () => {
          const body = Buffer.concat(chunks)
          flatHeaders['content-length'] = String(body.byteLength)
          settle({ status, headers: flatHeaders, body })
        })
      },
    )

    for (const target of new Set(closeTargets)) {
      const onClose = () => {
        req.destroy(
          Object.assign(new Error('Target page, context or browser has been closed'), {
            code: 'TARGET_CLOSED',
          }),
        )
      }
      if ('mainFrame' in target) {
        target.once('close', onClose)
      } else {
        target.once('close', onClose)
      }
      closeListeners.push({ target, onClose })
    }
    req.setTimeout(timeoutMs, () =>
      req.destroy(Object.assign(new Error('ETIMEDOUT'), { code: 'ETIMEDOUT' })),
    )
    req.on('error', fail)
    req.end()
  })
}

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
        recordEgressEvent(
          audit,
          res.request().method(),
          resUrl,
          res.request().resourceType(),
          false,
          page,
        )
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
              false,
              page,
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
    let sourcePage: Page | null = null
    try {
      sourcePage = request.frame().page()
    } catch {
      sourcePage = null
    }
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
      recordEgressEvent(
        audit,
        request.method(),
        rawUrl,
        request.resourceType(),
        false,
        sourcePage,
      )
      await route.abort('blockedbyclient')
      return
    }

    const initialMethod = request.method().toUpperCase()
    const isLoopbackNextStatic =
      (initialMethod === 'GET' || initialMethod === 'HEAD') &&
      parsed.protocol === 'http:' &&
      (parsed.hostname === '127.0.0.1' ||
        parsed.hostname === 'localhost' ||
        parsed.hostname === '[::1]') &&
      parsed.pathname.startsWith('/_next/static/') &&
      !/%(?:2e|2f|5c)|\\/i.test(parsed.pathname)
    if (isLoopbackNextStatic) {
      const staticMethod: 'GET' | 'HEAD' = initialMethod === 'HEAD' ? 'HEAD' : 'GET'
      const closeTargets: (Page | BrowserContext)[] = [target]
      if (sourcePage && sourcePage !== target) {
        closeTargets.push(sourcePage)
      }
      try {
        const staticRes = await fetchLoopbackStaticRaw(
          parsed,
          staticMethod,
          request.headers(),
          30_000,
          closeTargets,
        )
        if (staticRes.status >= 300 && staticRes.status < 400 && staticRes.status !== 304) {
          const location0 = staticRes.headers.location
          if (
            !REDIRECT_STATUSES.has(staticRes.status) ||
            typeof location0 !== 'string' ||
            location0.trim() === ''
          ) {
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
              false,
              sourcePage,
            )
            await route.abort('blockedbyclient')
            return
          }
        } else {
          await route.fulfill({
            status: staticRes.status,
            headers: staticRes.headers,
            body: staticRes.body,
          })
          return
        }
      } catch (error) {
        if (!isBenignEgressTeardownError(error)) {
          console.error(
            `[salon-closure:egress-guard] ${request.method()} ${parsed.origin}${sanitizeEgressPathname(parsed.pathname)} (${request.resourceType()}) failed: ${classifyEgressErrorCode(error)}`,
          )
          await route.abort('failed').catch(() => undefined)
        }
        return
      }
    }

    const crossOriginContexts: APIRequestContext[] = []
    let initialResponse: APIResponse | null = null
    let initialFulfilled = false
    try {
      initialResponse = await route.fetch({ maxRedirects: 0, timeout: 120_000 })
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
          false,
          sourcePage,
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
          timeout: number
        } = {
          method: currentMethod,
          headers: currentHeaders,
          maxRedirects: 0,
          timeout: 120_000,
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
            false,
            sourcePage,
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
    } catch (error) {
      if (!isBenignEgressTeardownError(error)) {
        console.error(
          `[salon-closure:egress-guard] ${request.method()} ${parsed.origin}${sanitizeEgressPathname(parsed.pathname)} (${request.resourceType()}) failed: ${classifyEgressErrorCode(error)}`,
        )
        await route.abort('failed').catch(() => undefined)
      }
      if (initialResponse && !initialFulfilled) {
        await initialResponse.dispose().catch(() => undefined)
      }
    } finally {
      for (const ctx of crossOriginContexts) {
        await ctx.dispose().catch(() => undefined)
      }
    }
  })

  if (!('mainFrame' in target)) {
    let contextAudits = guardedContextAudits.get(target)
    if (!contextAudits) {
      contextAudits = new Map<EgressAuditLog, ReadonlySet<string>>()
      guardedContextAudits.set(target, contextAudits)
    }
    contextAudits.set(audit, allowed)
  }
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
  let parsedProbe: URL
  try {
    parsedProbe = new URL(probeUrl)
  } catch {
    throw new Error('Cannot probe blocked external egress with an invalid URL.')
  }
  if (parsedProbe.protocol !== 'http:' && parsedProbe.protocol !== 'https:') {
    throw new Error(
      `Cannot probe blocked external egress with unsupported protocol "${parsedProbe.protocol}".`,
    )
  }
  parsedProbe.hash = ''
  const normalizedProbeUrl = parsedProbe.toString()
  const guardAllowedOrigins = guardedContextAudits.get(page.context())?.get(audit)
  if (!guardAllowedOrigins) {
    throw new Error(
      'Cannot probe blocked external egress: browser context is not guarded by installLoopbackEgressGuard for this audit log.',
    )
  }
  if (
    guardAllowedOrigins.has(parsedProbe.origin) ||
    audit.allowedOrigins.includes(parsedProbe.origin)
  ) {
    throw new Error(
      `Cannot probe blocked external egress against an allowed origin "${parsedProbe.origin}".`,
    )
  }

  const existingBindings = activeProbeBindings.get(audit)
  let bindings: Set<ActiveProbeBinding>
  if (existingBindings) {
    bindings = existingBindings
  } else {
    bindings = new Set<ActiveProbeBinding>()
    activeProbeBindings.set(audit, bindings)
  }
  const probePage = await page.context().newPage()
  const binding: ActiveProbeBinding = {
    url: normalizedProbeUrl,
    page: probePage,
    matchedEvents: [],
    unexpectedBlockedEvents: [],
  }
  bindings.add(binding)
  let blockedByClient = false
  try {
    try {
      await probePage.goto(normalizedProbeUrl, { waitUntil: 'commit', timeout: 10_000 })
      blockedByClient = false
    } catch (error) {
      const errMessage = error instanceof Error ? error.message : String(error)
      blockedByClient = /ERR_BLOCKED_BY_CLIENT/i.test(errMessage)
    }
  } finally {
    await probePage.close().catch(() => undefined)
    bindings.delete(binding)
  }
  const recorded = binding.matchedEvents.some(
    (event) =>
      event.method === 'GET' &&
      event.resourceType === 'document' &&
      event.origin === parsedProbe.origin,
  )
  const leakedFromProbePage = binding.unexpectedBlockedEvents.length > 0
  if (!blockedByClient || !recorded || leakedFromProbePage) {
    throw new Error(
      `Loopback egress guard failed to block and record the external probe request (blockedByClient=${blockedByClient}, recorded=${recorded}, leakedFromProbePage=${leakedFromProbePage}).`,
    )
  }
  return true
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

function deriveGatewayAppOrigin(baseURL: string): string {
  const parsed = new URL(baseURL)
  if (parsed.hostname === '127.0.0.1' && parsed.port !== '') {
    return 'http://localhost:' + parsed.port
  }
  return parsed.origin
}

function extractSetCookieHeaders(res: APIResponse): string[] {
  return res
    .headersArray()
    .filter((h) => h.name.toLowerCase() === 'set-cookie')
    .map((h) => h.value)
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

  const existingCsrfCookies = (await page.context().cookies(baseURL)).filter(
    (cookie) => cookie.name === 'company-auth.csrf-token',
  )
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
  const gatewayAppOrigin = deriveGatewayAppOrigin(baseURL)
  const invalidExistingCookie = existingCsrfCookies.find(
    (cookie) => cookie.secure === true || cookie.domain.startsWith('.'),
  )
  if (invalidExistingCookie) {
    throw new Error(
      `Next.js server reused a non-host-only or Secure "company-auth.csrf-token" cookie on loopback HTTP (build baked a non-localhost NEXT_PUBLIC_BASE_DOMAIN, causing MissingCSRF on SALON_CLOSURE_APP_MODE=start). Rebuild with NEXT_PUBLIC_APP_URL=${gatewayAppOrigin} NEXT_PUBLIC_BASE_DOMAIN=localhost.`,
    )
  }
  const csrfSetCookies = extractSetCookieHeaders(csrfResponse)
  assertLoopbackAuthCookieHeaders(csrfSetCookies, gatewayAppOrigin, {
    requireCsrfCookie: existingCsrfCookies.length === 0,
  })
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
    timeout: 90_000,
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
    assertLoopbackAuthCookieHeaders(
      extractSetCookieHeaders(csrfRes),
      deriveGatewayAppOrigin(baseURL),
    )
    await csrfRes.dispose().catch(() => undefined)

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
