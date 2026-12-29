import { char, customType, doublePrecision, pgTable, uuid, varchar, text, timestamp, decimal, integer, boolean, jsonb, date, time, pgEnum, index, uniqueIndex, unique, foreignKey, bigint, real, smallint, check, primaryKey, type AnyPgColumn } from 'drizzle-orm/pg-core'
import { relations, sql, type SQL } from 'drizzle-orm'
// The body of a commission plan is the shape the engine validates
// (src/lib/commissions/engine/plan-wire.ts). The import is type only: the
// schema never pulls the engine into the runtime of the database layer.
import type { CommissionPlanWire } from '@/lib/commissions/engine/plan-wire'
// The order types of the restaurant are one list: the enum of the database
// reads it, so the database and the code never name a type the other does
// not know.
import { RESTAURANT_ORDER_TYPES } from '@/lib/pos/restaurant-order-type-policy'
import type {
  DeliveryDayHours,
  DeliveryDecisionEvidence,
  DeliveryDraftConfirmation,
  DeliveryOrderPolicyState,
  WeeklyHours,
} from '@/lib/pos/delivery/types'

// ==================== ENUMS ====================

export const planEnum = pgEnum('plan', ['trial', 'basic', 'standard', 'premium'])
export const tenantStatusEnum = pgEnum('tenant_status', ['active', 'suspended', 'cancelled', 'locked'])
export const businessTypeEnum = pgEnum('business_type', ['retail', 'restaurant', 'supermarket', 'auto_service', 'dealership', 'salon'])
export const userRoleEnum = pgEnum('user_role', [
  'owner', 'manager', 'cashier', 'technician', 'chef', 'waiter',
  'system_manager', 'accounts_manager', 'sales_manager', 'purchase_manager',
  'hr_manager', 'stock_manager', 'pos_user', 'report_user', 'dealer_sales'
])
export const paymentMethodEnum = pgEnum('payment_method', ['cash', 'card', 'bank_transfer', 'credit', 'gift_card', 'online', 'knet'])
export type PaymentMethod = 'cash' | 'card' | 'bank_transfer' | 'credit' | 'gift_card' | 'online' | 'knet'
export const saleStatusEnum = pgEnum('sale_status', ['pending', 'partial', 'completed', 'void'])
export const workOrderStatusEnum = pgEnum('work_order_status', ['draft', 'confirmed', 'in_progress', 'completed', 'invoiced', 'cancelled'])
export const appointmentStatusEnum = pgEnum('appointment_status', ['scheduled', 'confirmed', 'arrived', 'completed', 'cancelled', 'no_show'])
export const reservationStatusEnum = pgEnum('reservation_status', ['pending', 'confirmed', 'seated', 'completed', 'cancelled', 'no_show'])
export const tableStatusEnum = pgEnum('table_status', ['available', 'occupied', 'reserved', 'unavailable'])
export const orderTypeEnum = pgEnum('order_type', RESTAURANT_ORDER_TYPES)
export const deliveryStatusEnum = pgEnum('delivery_status', ['pending', 'dispatched', 'in_transit', 'delivered', 'failed'])
export const kitchenOrderStatusEnum = pgEnum('kitchen_order_status', ['pending', 'preparing', 'ready', 'served', 'cancelled'])
export const stockMovementTypeEnum = pgEnum('stock_movement_type', ['in', 'out', 'adjustment'])
export const layawayStatusEnum = pgEnum('layaway_status', ['active', 'fully_paid', 'completed', 'cancelled', 'forfeited'])
export const giftCardStatusEnum = pgEnum('gift_card_status', ['inactive', 'active', 'used', 'expired', 'blocked'])
export const loyaltyTierEnum = pgEnum('loyalty_tier', ['bronze', 'silver', 'gold', 'platinum'])
export const commissionStatusEnum = pgEnum('commission_status', ['pending', 'approved', 'paid', 'cancelled'])
export const payoutStatusEnum = pgEnum('payout_status', ['draft', 'approved', 'paid', 'cancelled'])
export const coreReturnStatusEnum = pgEnum('core_return_status', ['pending', 'returned', 'forfeited'])

// Insurance Estimate enums
export const estimateTypeEnum = pgEnum('estimate_type', ['insurance', 'direct'])
export const insuranceEstimateStatusEnum = pgEnum('insurance_estimate_status', [
  'draft', 'submitted', 'under_review', 'approved',
  'partially_approved', 'rejected', 'work_order_created', 'cancelled'
])
export const estimateItemStatusEnum = pgEnum('estimate_item_status', [
  'pending', 'approved', 'price_adjusted', 'rejected', 'requires_reinspection'
])
export const estimateItemTypeEnum = pgEnum('estimate_item_type', ['service', 'part'])

// Vehicle Body Type enum
export const vehicleBodyTypeEnum = pgEnum('vehicle_body_type', [
  'motorcycle', 'scooter', 'three_wheeler',
  'sedan', 'hatchback', 'suv', 'pickup', 'van',
  'coupe', 'wagon', 'convertible', 'mini_truck',
  'lorry', 'bus', 'other'
])

// Vehicle Inspection enums
export const inspectionTypeEnum = pgEnum('inspection_type', ['check_in', 'check_out'])
export const inspectionStatusEnum = pgEnum('inspection_status', ['draft', 'completed'])
export const checklistResponseEnum = pgEnum('checklist_response', ['ok', 'concern', 'fail', 'na'])
export const damageTypeEnum = pgEnum('damage_type', [
  'scratch', 'dent', 'crack', 'rust', 'paint', 'broken', 'missing', 'other'
])
export const damageSeverityEnum = pgEnum('damage_severity', ['minor', 'moderate', 'severe'])
export const checklistItemTypeEnum = pgEnum('checklist_item_type', ['checkbox', 'select', 'text', 'number'])

// A17: Recurring Appointment enums
export const recurrencePatternEnum = pgEnum('recurrence_pattern', ['none', 'daily', 'weekly', 'biweekly', 'monthly'])

// X4: Activity log enum
export const activityActionEnum = pgEnum('activity_action', [
  'create', 'update', 'delete', 'status_change',
  'submit', 'approve', 'reject', 'cancel', 'convert',
  'login', 'logout', 'print', 'export', 'import'
])

// Multi-company support enums
export const subscriptionStatusEnum = pgEnum('subscription_status', ['trial', 'active', 'past_due', 'cancelled', 'locked'])
export const invoiceStatusEnum = pgEnum('invoice_status', ['draft', 'pending', 'paid', 'failed'])
export const paymentDepositStatusEnum = pgEnum('payment_deposit_status', ['pending', 'approved', 'rejected'])

// PayHere transaction status enum
export const payhereTransactionStatusEnum = pgEnum('payhere_transaction_status', ['pending', 'success', 'failed', 'cancelled', 'refunded', 'charged_back'])

// The payment providers the platform can talk to
export const gatewayProviderEnum = pgEnum('gateway_provider', ['tap', 'myfatoorah', 'upayments'])

// Who owns the money of a gateway transaction: the platform itself, or a tenant
export const gatewayOwnerScopeEnum = pgEnum('gateway_owner_scope', ['platform', 'tenant'])

// The mode a gateway connection runs in. The sandbox and the live environment of a
// provider carry separate credentials, so the mode is part of the key of a secret
// blob and the mode of a connection is stored next to it.
export const gatewayModeEnum = pgEnum('gateway_mode', ['sandbox', 'live'])

// Gateway transaction status enum. A duplicate is a second successful payment for the
// same period; it is recorded for the admin and never applied. A needs_review is a
// payment that was taken but cannot be applied (the company expired or was deleted);
// it waits for a human and is never a success without the apply.
export const gatewayTransactionStatusEnum = pgEnum('gateway_transaction_status', [
  'pending',
  'success',
  'failed',
  'cancelled',
  'duplicate',
  'refunded',
  'charged_back',
  'needs_review',
])

// Lockout event type enum
export const lockoutEventTypeEnum = pgEnum('lockout_event_type', [
  'trial_expiring', 'trial_expired', 'storage_warning', 'storage_critical',
  'subscription_expiring', 'subscription_expired',
  'locked', 'deletion_warning', 'deleted', 'unlocked'
])

// Admin security enums
export const adminAuditActionEnum = pgEnum('admin_audit_action', [
  'login', 'logout', 'view', 'create', 'update', 'delete', 'approve', 'reject', 'extend'
])

// Pending company status enum
export const pendingCompanyStatusEnum = pgEnum('pending_company_status', [
  'pending_payment', 'pending_approval', 'approved', 'rejected', 'expired'
])

// Stock transfer status enum
export const stockTransferStatusEnum = pgEnum('stock_transfer_status', [
  'draft', 'pending_approval', 'approved', 'in_transit', 'completed', 'cancelled', 'rejected'
])

// Purchase order status enum (similar to estimates workflow)
// Workflow: draft → submitted → confirmed → partially_received/fully_received → invoice_created → (cancelled)
// Includes legacy enum values (pending_approval, approved, ordered, received) present in DB migrations
export const purchaseOrderStatusEnum = pgEnum('purchase_order_status', [
  'draft',
  'pending_approval',
  'approved',
  'ordered',
  'partially_received',
  'fully_received',
  'received',
  'cancelled',
  'submitted',
  'confirmed',
  'invoice_created',
])

// Sales order status enum
// Workflow: draft → confirmed → partially_fulfilled/fulfilled → (cancelled)
export const salesOrderStatusEnum = pgEnum('sales_order_status', [
  'draft', 'confirmed', 'partially_fulfilled', 'fulfilled', 'cancelled'
])

// Purchase invoice status enum
export const purchaseStatusEnum = pgEnum('purchase_status', [
  'draft', 'pending', 'partial', 'paid', 'cancelled'
])

// Purchase receipt (GRN) status enum
export const purchaseReceiptStatusEnum = pgEnum('purchase_receipt_status', [
  'draft', 'completed', 'cancelled'
])

// Stock take status enum
export const stockTakeStatusEnum = pgEnum('stock_take_status', [
  'draft', 'in_progress', 'pending_review', 'completed', 'cancelled'
])

// Batch status enum
export const batchStatusEnum = pgEnum('batch_status', [
  'active', 'quarantine', 'expired', 'consumed'
])

export const serialNumberStatusEnum = pgEnum('serial_number_status', [
  'available', 'reserved', 'sold', 'returned', 'defective', 'scrapped', 'lost'
])

export const purchaseRequisitionStatusEnum = pgEnum('purchase_requisition_status', [
  'draft', 'pending_approval', 'approved', 'partially_ordered', 'ordered', 'rejected', 'cancelled'
])

export const supplierQuotationStatusEnum = pgEnum('supplier_quotation_status', [
  'draft', 'submitted', 'received', 'awarded', 'rejected', 'expired', 'cancelled'
])

// Cost change source enum
export const costChangeSourceEnum = pgEnum('cost_change_source', [
  'purchase', 'purchase_cancellation', 'manual_adjustment', 'purchase_return'
])

// ==================== HR & PAYROLL ENUMS ====================

export const employmentTypeEnum = pgEnum('employment_type', ['full_time', 'part_time', 'contract', 'intern', 'probation'])
export const employmentStatusEnum = pgEnum('employment_status', ['active', 'on_leave', 'suspended', 'terminated', 'resigned'])
export const salaryComponentTypeEnum = pgEnum('salary_component_type', ['earning', 'deduction'])
export const salarySlipStatusEnum = pgEnum('salary_slip_status', ['draft', 'submitted', 'cancelled'])
export const payrollRunStatusEnum = pgEnum('payroll_run_status', ['draft', 'processing', 'completed', 'failed', 'cancelled'])
export const employeeAdvanceStatusEnum = pgEnum('employee_advance_status', [
  'draft', 'pending_approval', 'approved', 'disbursed', 'partially_recovered', 'fully_recovered', 'cancelled'
])

// ==================== ACCOUNTING MODULE ====================

// Account root types (balance sheet classification)
export const accountRootTypeEnum = pgEnum('account_root_type', ['asset', 'liability', 'income', 'expense', 'equity'])

// Account types (specific classifications)
export const accountTypeEnum = pgEnum('account_type', [
  'bank', 'cash', 'receivable', 'payable', 'stock', 'cost_of_goods_sold',
  'income_account', 'expense_account', 'tax', 'fixed_asset', 'depreciation',
  'accumulated_depreciation', 'equity', 'round_off', 'temporary',
  'current_asset', 'current_liability', 'capital_work_in_progress'
])

// GL entry party types
export const partyTypeEnum = pgEnum('party_type', ['customer', 'supplier', 'employee'])

// Journal entry types
export const journalEntryTypeEnum = pgEnum('journal_entry_type', ['journal', 'opening', 'adjustment', 'depreciation', 'closing'])

// Journal entry status
export const journalEntryStatusEnum = pgEnum('journal_entry_status', ['draft', 'submitted', 'cancelled'])

// Bank transaction status
export const bankTransactionStatusEnum = pgEnum('bank_transaction_status', ['unmatched', 'matched', 'reconciled'])

// Budget control action
export const budgetControlActionEnum = pgEnum('budget_control_action', ['warn', 'stop', 'ignore'])

// Budget status
export const budgetStatusEnum = pgEnum('budget_status', ['draft', 'active', 'cancelled'])

// Period closing status
export const periodClosingStatusEnum = pgEnum('period_closing_status', ['draft', 'submitted'])

// ==================== MULTI-COMPANY SUPPORT ====================

// Global user accounts (cross-tenant identity)
export const accounts = pgTable('accounts', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: varchar('email', { length: 255 }).notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  fullName: varchar('full_name', { length: 255 }).notNull(),
  // The phone is optional: a Google account has no phone number. The unique index below
  // keeps two accounts from sharing the same number, while accounts without one are free.
  phone: varchar('phone', { length: 50 }),
  country: varchar('country', { length: 2 }).notNull().default('KW'), // ISO 3166-1 alpha-2
  currency: varchar('currency', { length: 3 }).notNull().default('KWD'), // ISO 4217
  // Preferences
  // Arabic is the product default (owner decision A1): an account created without a
  // language of its own reads in Arabic, not English.
  language: varchar('language', { length: 10 }).notNull().default('ar'),
  timezone: varchar('timezone', { length: 50 }).notNull().default('Asia/Kuwait'),
  dateFormat: varchar('date_format', { length: 20 }).notNull().default('DD/MM/YYYY'),
  theme: varchar('theme', { length: 20 }).notNull().default('system'), // 'light', 'dark', 'system'
  // Notification preferences
  notifyEmail: boolean('notify_email').notNull().default(true),
  notifyBilling: boolean('notify_billing').notNull().default(true),
  notifySecurity: boolean('notify_security').notNull().default(true),
  notifyMarketing: boolean('notify_marketing').notNull().default(false),
  // Wallet balance
  walletBalance: decimal('wallet_balance', { precision: 14, scale: 3 }).notNull().default('0'),
  googleId: varchar('google_id', { length: 255 }),
  tosAcceptedAt: timestamp('tos_accepted_at'),
  // When this account started its one free trial. Set once; a second free trial is refused.
  trialUsedAt: timestamp('trial_used_at'),
  emailVerified: boolean('email_verified').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  isSuperAdmin: boolean('is_super_admin').notNull().default(false),
  deactivatedAt: timestamp('deactivated_at'),
  deactivationReason: text('deactivation_reason'),
  avatarUrl: text('avatar_url'),
  passwordChangedAt: timestamp('password_changed_at'),
  lastLoginAt: timestamp('last_login_at'),
  lastActiveAt: timestamp('last_active_at').defaultNow(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  uniqueIndex('accounts_google_id_unique').on(table.googleId).where(sql`${table.googleId} IS NOT NULL`),
  // Only a non-empty phone number is unique: two accounts without one are allowed.
  uniqueIndex('accounts_phone_unique_idx').on(table.phone).where(sql`${table.phone} IS NOT NULL AND ${table.phone} <> ''`),
])

// Active login sessions for session management & revocation
export const accountSessions = pgTable('account_sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  accountId: uuid('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  sessionToken: varchar('session_token', { length: 255 }).notNull().unique('account_sessions_session_token_key'),
  scope: varchar('scope', { length: 20 }).notNull().default('company'), // 'account' | 'company'
  tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
  tenantSlug: varchar('tenant_slug', { length: 100 }),
  ipAddress: varchar('ip_address', { length: 45 }),
  userAgent: text('user_agent'),
  deviceName: varchar('device_name', { length: 255 }),
  lastActivityAt: timestamp('last_activity_at').defaultNow().notNull(),
  isRevoked: boolean('is_revoked').notNull().default(false),
  revokedAt: timestamp('revoked_at'),
  revokedReason: varchar('revoked_reason', { length: 100 }),
  expiresAt: timestamp('expires_at').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('idx_account_sessions_account_id').on(table.accountId),
  index('idx_account_sessions_active').on(table.accountId, table.isRevoked, table.expiresAt),
  index('idx_account_sessions_token').on(table.sessionToken),
])

// ==================== MULTI-TENANT CORE ====================

// Tenants (Your customers - the businesses)
export const tenants = pgTable('tenants', {
  posOfflineSettingsRevision: bigint('pos_offline_settings_revision', { mode: 'number' }).notNull().default(0),
  serviceChargeEnabled: boolean('service_charge_enabled').notNull().default(false),
  serviceChargeRateBps: integer('service_charge_rate_bps'),
  serviceChargeRevision: bigint('service_charge_revision', { mode: 'number' }).notNull().default(0),
  serviceChargeUpdatedAt: timestamp('service_charge_updated_at', { withTimezone: true }),
  id: uuid('id').primaryKey().defaultRandom(),
  name: varchar('name', { length: 255 }).notNull(),
  slug: varchar('slug', { length: 100 }).notNull().unique(), // subdomain
  email: varchar('email', { length: 255 }).notNull(),
  phone: varchar('phone', { length: 50 }),
  salonWamdMobile: varchar('salon_wamd_mobile', { length: 16 }),
  address: text('address'),
  logoUrl: text('logo_url'),
  logoSize: integer('logo_size'), // Logo file size in bytes (for storage tracking)
  businessType: businessTypeEnum('business_type').notNull().default('retail'),
  country: varchar('country', { length: 2 }).notNull().default('KW'), // ISO 3166-1 alpha-2
  currency: varchar('currency', { length: 3 }).notNull().default('KWD'), // ISO 4217
  dateFormat: varchar('date_format', { length: 20 }).notNull().default('DD/MM/YYYY'),
  timeFormat: varchar('time_format', { length: 10 }).notNull().default('12h'),
  timezone: varchar('timezone', { length: 50 }).notNull().default('Asia/Kuwait'),
  plan: planEnum('plan').notNull().default('trial'),
  planExpiresAt: timestamp('plan_expires_at'),
  status: tenantStatusEnum('status').notNull().default('active'),
  settings: jsonb('settings').default('{}'), // TODO: Currently unused — reserved for future tenant-level config
  // DEPRECATED: Legacy flat-rate tax. Use tax templates via accountingSettings instead.
  taxRate: decimal('tax_rate', { precision: 5, scale: 2 }).notNull().default('0'),
  taxInclusive: boolean('tax_inclusive').notNull().default(false),
  // AI opt-in (per-tenant consent required for third-party AI features)
  aiEnabled: boolean('ai_enabled').notNull().default(false),
  aiConsentAcceptedAt: timestamp('ai_consent_accepted_at'),
  // Multi-company support
  primaryOwnerId: uuid('primary_owner_id'), // References accounts.id (nullable for migration)
  // Setup wizard
  setupCompletedAt: timestamp('setup_completed_at'),
  // Lockout fields
  lockedAt: timestamp('locked_at'),
  lockedReason: varchar('locked_reason', { length: 50 }), // 'trial_expired', 'storage_full', 'subscription_expired'
  deletionScheduledAt: timestamp('deletion_scheduled_at'),
  lastWarningSentAt: timestamp('last_warning_sent_at'),
  fileStorageCapOverrideBytes: bigint('file_storage_cap_override_bytes', { mode: 'number' }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  check('tenants_offline_revision_check', sql`pos_offline_settings_revision>=0`),
  check('tenants_service_charge_rate_check', sql`(NOT service_charge_enabled AND service_charge_rate_bps IS NULL) OR (service_charge_enabled AND service_charge_rate_bps IS NOT NULL AND service_charge_rate_bps BETWEEN 1 AND 10000)`),
  check('tenants_service_charge_revision_check', sql`service_charge_revision >= 0`),
  check('tenants_salon_wamd_mobile_check', sql`salon_wamd_mobile IS NULL
    OR (country = 'KW' AND currency = 'KWD' AND salon_wamd_mobile ~ '^[+]965[0-9]{8}$')`),
  index('idx_tenants_deletion_scheduled').on(table.deletionScheduledAt).where(sql`${table.deletionScheduledAt} IS NOT NULL`),
  index('idx_tenants_locked_at').on(table.lockedAt).where(sql`${table.lockedAt} IS NOT NULL`),
  check('tenants_file_storage_cap_override_bytes_non_negative', sql`${table.fileStorageCapOverrideBytes} >= 0`),
])

// Subscription Plans (single yearly plan)
export const subscriptionPlans = pgTable('subscription_plans', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: varchar('code', { length: 30 }).notNull().unique(),
  priceYearly: decimal('price_yearly', { precision: 14, scale: 3 }).notNull().default('50.000'),
  currency: varchar('currency', { length: 3 }).notNull().default('KWD'),
  fileStorageCapBytes: bigint('file_storage_cap_bytes', { mode: 'number' }).notNull().default(5368709120),
  version: integer('version').notNull().default(1),
  updatedBy: uuid('updated_by'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  check('subscription_plans_price_yearly_positive', sql`${table.priceYearly} > 0`),
  check('subscription_plans_file_storage_cap_bytes_non_negative', sql`${table.fileStorageCapBytes} >= 0`),
])

// Plan price and cap audit history
export const planPriceHistory = pgTable('plan_price_history', {
  id: uuid('id').primaryKey().defaultRandom(),
  planId: uuid('plan_id').notNull().references(() => subscriptionPlans.id),
  field: varchar('field', { length: 30 }).notNull(),
  oldValue: text('old_value'),
  newValue: text('new_value').notNull(),
  changedBy: uuid('changed_by'),
  changedAt: timestamp('changed_at').defaultNow().notNull(),
}, (table) => [
  index('idx_plan_price_history_plan_changed').on(table.planId, table.changedAt),
])

// Account-to-Tenant memberships
export const accountTenants = pgTable('account_tenants', {
  id: uuid('id').primaryKey().defaultRandom(),
  accountId: uuid('account_id').notNull().references(() => accounts.id),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  role: userRoleEnum('role').notNull().default('cashier'),
  isOwner: boolean('is_owner').notNull().default(false), // Can manage billing
  isActive: boolean('is_active').notNull().default(true),
  invitedBy: uuid('invited_by'), // References accounts.id
  acceptedAt: timestamp('accepted_at'),
  customRoleId: uuid('custom_role_id'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  uniqueIndex('offline_membership_parent').on(table.tenantId, table.id),
  foreignKey({
    name: 'account_tenants_custom_role_id_fkey',
    columns: [table.customRoleId],
    foreignColumns: [customRoles.id],
  }),
])

// Staff invitations (multi-company)
export const staffInvites = pgTable('staff_invites', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: varchar('email', { length: 255 }).notNull(),
  token: varchar('token', { length: 255 }).notNull().unique(),
  tenantAssignments: jsonb('tenant_assignments').notNull(), // [{tenantId, role}]
  invitedBy: uuid('invited_by').references(() => accounts.id),
  expiresAt: timestamp('expires_at').notNull(),
  acceptedAt: timestamp('accepted_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

// Subscriptions (per-tenant)
export const subscriptions = pgTable('subscriptions', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id).unique(),
  billingAccountId: uuid('billing_account_id').notNull().references(() => accounts.id),
  planId: uuid('plan_id').notNull().references(() => subscriptionPlans.id),
  status: subscriptionStatusEnum('status').notNull().default('trial'),
  currentPeriodStart: timestamp('current_period_start'),
  currentPeriodEnd: timestamp('current_period_end'),
  trialEndsAt: timestamp('trial_ends_at'),
  cancelAtPeriodEnd: boolean('cancel_at_period_end').notNull().default(false),
  billingCycle: varchar('billing_cycle', { length: 20 }).default('yearly'),
  payhereSubscriptionId: varchar('payhere_subscription_id', { length: 100 }),
  lastPaymentAt: timestamp('last_payment_at'),
  subscribedPriceYearly: decimal('subscribed_price_yearly', { precision: 14, scale: 3 }),
  priceLockedAt: timestamp('price_locked_at'),
  // Whether this subscription was paid for. It is the flag the billing totals and the deletion
  // credit read, because the paid snapshot alone cannot tell: a paid year can carry no snapshot
  // (an old credit that does not know the amount), and a free company can carry one.
  isPaid: boolean('is_paid').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

// Account Subscription Credits — remaining time saved when a company is deleted mid-plan
export const accountSubscriptionCredits = pgTable('account_subscription_credits', {
  id: uuid('id').primaryKey().defaultRandom(),
  accountId: uuid('account_id').notNull().references(() => accounts.id),
  billingCycle: varchar('billing_cycle', { length: 20 }).notNull().default('yearly'),
  type: varchar('type', { length: 20 }).notNull().default('trial'), // 'trial' | 'paid'
  remainingDays: integer('remaining_days').notNull(),
  originalEnd: timestamp('original_end'),
  // The yearly amount that was paid for the deleted company. A company rebuilt from this
  // credit keeps that price, not the plan price of the day.
  paidPriceYearly: decimal('paid_price_yearly', { precision: 14, scale: 3 }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  usedAt: timestamp('used_at'),
  usedTenantId: uuid('used_tenant_id'),
})

// Tenant Usage Tracking (auto-updated by database triggers)
export const tenantUsage = pgTable('tenant_usage', {
  tenantId: uuid('tenant_id').primaryKey(),

  // Core counts
  usersCount: integer('users_count').notNull().default(0),
  customersCount: integer('customers_count').notNull().default(0),
  vehiclesCount: integer('vehicles_count').notNull().default(0),

  // Inventory counts
  itemsCount: integer('items_count').notNull().default(0),
  categoriesCount: integer('categories_count').notNull().default(0),
  serviceTypesCount: integer('service_types_count').notNull().default(0),
  suppliersCount: integer('suppliers_count').notNull().default(0),

  // Transaction counts
  salesCount: integer('sales_count').notNull().default(0),
  saleItemsCount: integer('sale_items_count').notNull().default(0),
  workOrdersCount: integer('work_orders_count').notNull().default(0),
  workOrderServicesCount: integer('work_order_services_count').notNull().default(0),
  workOrderPartsCount: integer('work_order_parts_count').notNull().default(0),
  appointmentsCount: integer('appointments_count').notNull().default(0),

  // Document counts
  insuranceEstimatesCount: integer('insurance_estimates_count').notNull().default(0),
  purchasesCount: integer('purchases_count').notNull().default(0),
  purchaseOrdersCount: integer('purchase_orders_count').notNull().default(0),
  stockTransfersCount: integer('stock_transfers_count').notNull().default(0),

  // Storage tracking (in bytes)
  storageBytes: bigint('storage_bytes', { mode: 'number' }).notNull().default(0),
  fileStorageBytes: bigint('file_storage_bytes', { mode: 'number' }).notNull().default(0),

  // Timestamps
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
}, (table) => [
  foreignKey({
    name: 'tenant_usage_tenant_id_fkey',
    columns: [table.tenantId],
    foreignColumns: [tenants.id],
  }).onDelete('cascade'),
  index('idx_tenant_usage_updated_at').on(table.updatedAt),
])

// Billing invoices (consolidated)
export const billingInvoices = pgTable('billing_invoices', {
  id: uuid('id').primaryKey().defaultRandom(),
  accountId: uuid('account_id').notNull().references(() => accounts.id),
  invoiceNumber: varchar('invoice_number', { length: 50 }).notNull(),
  periodStart: date('period_start').notNull(),
  periodEnd: date('period_end').notNull(),
  subtotal: decimal('subtotal', { precision: 14, scale: 3 }).notNull(),
  volumeDiscount: decimal('volume_discount', { precision: 14, scale: 3 }).notNull().default('0'),
  total: decimal('total', { precision: 14, scale: 3 }).notNull(),
  status: invoiceStatusEnum('status').notNull().default('draft'),
  paidAt: timestamp('paid_at'),
  lineItems: jsonb('line_items').notNull().default('[]'), // [{tenantId, tenantName, tierName, amount}]
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

// Bank deposit payments
export const paymentDeposits = pgTable('payment_deposits', {
  id: uuid('id').primaryKey().defaultRandom(),
  accountId: uuid('account_id').notNull().references(() => accounts.id),
  subscriptionId: uuid('subscription_id').references(() => subscriptions.id),
  amount: decimal('amount', { precision: 14, scale: 3 }).notNull(),
  currency: varchar('currency', { length: 3 }).notNull().default('KWD'),
  bankReference: varchar('bank_reference', { length: 100 }), // Bank transaction reference
  depositDate: date('deposit_date').notNull(), // When user made the deposit
  receiptUrl: text('receipt_url'), // Uploaded receipt image
  notes: text('notes'), // User notes
  status: paymentDepositStatusEnum('status').notNull().default('pending'),
  reviewedBy: uuid('reviewed_by').references(() => accounts.id),
  reviewedAt: timestamp('reviewed_at'),
  reviewNotes: text('review_notes'), // Admin notes
  periodMonths: integer('period_months').notNull().default(1), // How many months this payment covers
  // The yearly plan price that was accepted when the deposit was submitted. It is stored with
  // the deposit so the admin list keeps showing the accepted reference price after the 14-day
  // price window has passed. Null on a row written before the column existed (legacy rows).
  expectedAmount: decimal('expected_amount', { precision: 14, scale: 3 }),
  // Whether the deposit carried the accepted price at submission. Null on a legacy row.
  amountMatched: boolean('amount_matched'),
  // For wallet credit deposits (not subscription payments)
  isWalletDeposit: boolean('is_wallet_deposit').notNull().default(false),
  // For pending company payments
  pendingCompanyId: uuid('pending_company_id'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  foreignKey({
    name: 'payment_deposits_pending_company_id_pending_companies_id_fk',
    columns: [table.pendingCompanyId],
    foreignColumns: [pendingCompanies.id],
  }),
])

// Pending companies (waiting for payment before creation)
export const pendingCompanies = pgTable('pending_companies', {
  id: uuid('id').primaryKey().defaultRandom(),
  accountId: uuid('account_id').notNull().references(() => accounts.id),
  // Company details
  name: varchar('name', { length: 255 }).notNull(),
  slug: varchar('slug', { length: 100 }).notNull(),
  email: varchar('email', { length: 255 }),
  phone: varchar('phone', { length: 50 }),
  address: text('address'),
  businessType: businessTypeEnum('business_type').notNull(),
  country: varchar('country', { length: 2 }).notNull(),
  dateFormat: varchar('date_format', { length: 20 }).notNull(),
  timeFormat: varchar('time_format', { length: 10 }).notNull(),
  // Selected plan
  billingCycle: varchar('billing_cycle', { length: 20 }).notNull().default('yearly'),
  // Status
  status: pendingCompanyStatusEnum('status').notNull().default('pending_payment'),
  paymentDepositId: uuid('payment_deposit_id'),
  expiresAt: timestamp('expires_at').notNull(),
  adminNotes: text('admin_notes'),
  rejectionReason: text('rejection_reason'),
  // Admin user for the company (created on activation)
  adminEmail: varchar('admin_email', { length: 255 }),
  adminFullName: varchar('admin_full_name', { length: 255 }),
  adminPasswordHash: text('admin_password_hash'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

// Credit transactions for wallet
export const creditTransactions = pgTable('credit_transactions', {
  id: uuid('id').primaryKey().defaultRandom(),
  accountId: uuid('account_id').notNull().references(() => accounts.id),
  type: varchar('type', { length: 10 }).notNull(), // 'credit' or 'debit'
  amount: decimal('amount', { precision: 14, scale: 3 }).notNull(),
  currency: varchar('currency', { length: 3 }).notNull().default('KWD'),
  description: text('description').notNull(),
  balanceAfter: decimal('balance_after', { precision: 14, scale: 3 }).notNull(),
  // Reference to payment deposit if this was from a bank deposit
  paymentDepositId: uuid('payment_deposit_id').references(() => paymentDeposits.id),
  // Reference to subscription if this was a debit for subscription
  subscriptionId: uuid('subscription_id').references(() => subscriptions.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

// ==================== ACCOUNT NOTIFICATIONS ====================

// Account notifications - in-app notifications for users
export const accountNotifications = pgTable('account_notifications', {
  id: uuid('id').primaryKey().defaultRandom(),
  accountId: uuid('account_id').notNull().references(() => accounts.id),
  type: varchar('type', { length: 50 }).notNull(), // 'payment', 'subscription', 'security', 'billing', 'info'
  title: varchar('title', { length: 255 }).notNull(),
  message: text('message').notNull(),
  link: varchar('link', { length: 500 }), // Optional link to related page
  isRead: boolean('is_read').notNull().default(false),
  readAt: timestamp('read_at'),
  metadata: jsonb('metadata').default('{}'), // Additional context
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

// Messaging system - conversations between accounts and admin support
export const conversations = pgTable('conversations', {
  id: uuid('id').primaryKey().defaultRandom(),
  accountId: uuid('account_id').notNull().references(() => accounts.id),
  subject: varchar('subject', { length: 255 }).notNull(),
  status: varchar('status', { length: 20 }).notNull().default('open'), // open, closed, archived
  priority: varchar('priority', { length: 20 }).notNull().default('normal'), // low, normal, high, urgent
  category: varchar('category', { length: 50 }), // billing, technical, account, general
  lastMessageAt: timestamp('last_message_at').defaultNow(),
  lastMessagePreview: text('last_message_preview'),
  unreadByAccount: boolean('unread_by_account').notNull().default(false),
  unreadByAdmin: boolean('unread_by_admin').notNull().default(true),
  closedAt: timestamp('closed_at'),
  closedBy: varchar('closed_by', { length: 50 }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_conversations_account_id').on(table.accountId),
  index('idx_conversations_last_message').on(table.lastMessageAt.desc().nullsFirst()),
  index('idx_conversations_status').on(table.status),
])

export const messages = pgTable('messages', {
  id: uuid('id').primaryKey().defaultRandom(),
  conversationId: uuid('conversation_id').notNull().references(() => conversations.id, { onDelete: 'cascade' }),
  senderType: varchar('sender_type', { length: 20 }).notNull(), // account, admin
  senderId: uuid('sender_id'),
  senderName: varchar('sender_name', { length: 255 }),
  content: text('content').notNull(),
  metadata: jsonb('metadata').default('{}'),
  isSystemMessage: boolean('is_system_message').notNull().default(false),
  readAt: timestamp('read_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('idx_messages_conversation_id').on(table.conversationId),
  index('idx_messages_created_at').on(table.createdAt),
])

export const conversationsRelations = relations(conversations, ({ one, many }) => ({
  account: one(accounts, { fields: [conversations.accountId], references: [accounts.id] }),
  messages: many(messages),
}))

export const messagesRelations = relations(messages, ({ one }) => ({
  conversation: one(conversations, { fields: [messages.conversationId], references: [conversations.id] }),
}))

// ==================== STAFF CHAT ====================

export const staffChatConversations = pgTable('staff_chat_conversations', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  type: varchar('type', { length: 20 }).notNull().default('direct'),
  name: varchar('name', { length: 255 }),
  description: text('description'),
  avatarColor: varchar('avatar_color', { length: 20 }),
  lastMessageAt: timestamp('last_message_at').defaultNow(),
  lastMessagePreview: text('last_message_preview'),
  lastMessageSenderName: varchar('last_message_sender_name', { length: 255 }),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_staff_chat_conv_last_msg').on(table.lastMessageAt.desc().nullsFirst()),
  index('idx_staff_chat_conv_tenant').on(table.tenantId),
  index('idx_staff_chat_conv_type').on(table.type),
])

export const staffChatParticipants = pgTable('staff_chat_participants', {
  id: uuid('id').primaryKey().defaultRandom(),
  conversationId: uuid('conversation_id').notNull().references(() => staffChatConversations.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  unreadCount: integer('unread_count').notNull().default(0),
  lastReadAt: timestamp('last_read_at'),
  isMuted: boolean('is_muted').notNull().default(false),
  role: varchar('role', { length: 20 }).notNull().default('member'),
  joinedAt: timestamp('joined_at').defaultNow().notNull(),
  leftAt: timestamp('left_at'),
}, (table) => [
  index('idx_staff_chat_part_conv').on(table.conversationId),
  index('idx_staff_chat_part_tenant').on(table.tenantId),
  index('idx_staff_chat_part_user').on(table.userId),
  unique('staff_chat_participants_conversation_id_user_id_key').on(table.conversationId, table.userId),
])

export const staffChatMessages = pgTable('staff_chat_messages', {
  id: uuid('id').primaryKey().defaultRandom(),
  conversationId: uuid('conversation_id').notNull().references(() => staffChatConversations.id, { onDelete: 'cascade' }),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  senderId: uuid('sender_id').notNull().references(() => users.id),
  senderName: varchar('sender_name', { length: 255 }).notNull(),
  content: text('content').notNull(),
  messageType: varchar('message_type', { length: 20 }).notNull().default('text'),
  metadata: jsonb('metadata').default('{}'),
  editedAt: timestamp('edited_at'),
  deletedAt: timestamp('deleted_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('idx_staff_chat_msg_conv').on(table.conversationId),
  index('idx_staff_chat_msg_created').on(table.createdAt.desc().nullsFirst()),
  index('idx_staff_chat_msg_sender').on(table.senderId),
  index('idx_staff_chat_msg_tenant').on(table.tenantId),
])

export const staffChatConversationsRelations = relations(staffChatConversations, ({ one, many }) => ({
  tenant: one(tenants, { fields: [staffChatConversations.tenantId], references: [tenants.id] }),
  creator: one(users, { fields: [staffChatConversations.createdBy], references: [users.id] }),
  participants: many(staffChatParticipants),
  messages: many(staffChatMessages),
}))

export const staffChatParticipantsRelations = relations(staffChatParticipants, ({ one }) => ({
  conversation: one(staffChatConversations, { fields: [staffChatParticipants.conversationId], references: [staffChatConversations.id] }),
  user: one(users, { fields: [staffChatParticipants.userId], references: [users.id] }),
}))

export const staffChatMessagesRelations = relations(staffChatMessages, ({ one }) => ({
  conversation: one(staffChatConversations, { fields: [staffChatMessages.conversationId], references: [staffChatConversations.id] }),
  sender: one(users, { fields: [staffChatMessages.senderId], references: [users.id] }),
}))

// Storage alerts tracking
export const storageAlerts = pgTable('storage_alerts', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  alertType: varchar('alert_type', { length: 20 }).notNull(), // 'db_80','db_90','db_100','file_80','file_90','file_100'
  sentAt: timestamp('sent_at').defaultNow().notNull(),
  acknowledgedAt: timestamp('acknowledged_at'),
}, (table) => [
  index('idx_storage_alerts_tenant').on(table.tenantId),
  index('idx_storage_alerts_type').on(table.tenantId, table.alertType),
])

// ==================== ADMIN SECURITY ====================

// Admin audit logs - track all admin actions
export const adminAuditLogs = pgTable('admin_audit_logs', {
  id: uuid('id').primaryKey().defaultRandom(),
  superAdminId: uuid('super_admin_id').notNull().references(() => superAdmins.id),
  action: adminAuditActionEnum('action').notNull(),
  resource: varchar('resource', { length: 100 }).notNull(), // e.g., 'payment', 'user', 'subscription'
  resourceId: uuid('resource_id'), // ID of the affected resource
  details: jsonb('details').default('{}'), // Additional details about the action
  ipAddress: varchar('ip_address', { length: 45 }), // IPv4 or IPv6
  userAgent: text('user_agent'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

// Admin sessions - track active admin sessions with timeout
export const adminSessions = pgTable('admin_sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  superAdminId: uuid('super_admin_id').notNull().references(() => superAdmins.id),
  sessionToken: varchar('session_token', { length: 255 }).notNull().unique(),
  ipAddress: varchar('ip_address', { length: 45 }),
  userAgent: text('user_agent'),
  lastActivityAt: timestamp('last_activity_at').defaultNow().notNull(),
  expiresAt: timestamp('expires_at').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

// Rate limiting - request counts per bucket ("login:<sha256 of email>:<ip>" or "admin:<id>")
export const adminRateLimits = pgTable('admin_rate_limits', {
  id: uuid('id').primaryKey().defaultRandom(),
  bucketKey: varchar('bucket_key', { length: 255 }).notNull(),
  endpoint: varchar('endpoint', { length: 255 }).notNull(),
  requestCount: integer('request_count').notNull().default(1),
  windowStart: timestamp('window_start').defaultNow().notNull(),
})

// System settings - global configuration
export const systemSettings = pgTable('system_settings', {
  id: uuid('id').primaryKey().defaultRandom(),
  key: varchar('key', { length: 100 }).notNull().unique(),
  value: jsonb('value').notNull().default('{}'),
  description: text('description'),
  updatedBy: uuid('updated_by').references(() => accounts.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

// ==================== COUPON CODES ====================

export const couponCodes = pgTable('coupon_codes', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: varchar('code', { length: 50 }).notNull().unique('coupon_codes_code_key'),
  description: text('description'),
  discountType: varchar('discount_type', { length: 20 }).notNull().default('percentage'), // 'percentage' | 'fixed_amount'
  discountValue: decimal('discount_value', { precision: 14, scale: 3 }).notNull().default('0'),
  maxUses: integer('max_uses'), // null = unlimited
  usedCount: integer('used_count').notNull().default(0),
  maxUsesPerAccount: integer('max_uses_per_account').notNull().default(1),
  validFrom: timestamp('valid_from'),
  validUntil: timestamp('valid_until'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

// ==================== SUPER ADMINS (ISOLATED TABLE) ====================
// This table is completely separate from user accounts for security
// DO NOT include in any migration resets or bulk operations
// DO NOT reference from any other table
export const superAdmins = pgTable('super_admins', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: varchar('email', { length: 255 }).notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  fullName: varchar('full_name', { length: 255 }).notNull(),
  phone: varchar('phone', { length: 50 }),
  isActive: boolean('is_active').notNull().default(true),
  lastLoginAt: timestamp('last_login_at'),
  lastLoginIp: varchar('last_login_ip', { length: 45 }),
  failedLoginAttempts: integer('failed_login_attempts').notNull().default(0),
  lockedUntil: timestamp('locked_until'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

// ==================== USERS ====================

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  accountId: uuid('account_id').references(() => accounts.id), // Link to global account (nullable for migration)
  email: varchar('email', { length: 255 }).notNull(),
  passwordHash: text('password_hash').notNull(),
  fullName: varchar('full_name', { length: 255 }).notNull(),
  role: userRoleEnum('role').notNull().default('cashier'),
  isActive: boolean('is_active').notNull().default(true),
  isSuperAdmin: boolean('is_super_admin').notNull().default(false),
  lastLoginAt: timestamp('last_login_at'),
  passwordChangedAt: timestamp('password_changed_at'),
  // The version of the sessions of the person. A company session (JWT) carries the
  // value it was signed with; every event that must end the open sessions of the
  // person (a password change, a reset, a sync from the account, a Google link, a
  // revocation) raises it by one in the same statement that changes the row. The
  // jwt callback compares the two for EQUALITY: a timestamp cannot be used, because
  // Auth.js re-signs the cookie with a fresh `iat` on every refresh.
  sessionVersion: integer('session_version').notNull().default(0),
  lastActiveAt: timestamp('last_active_at').defaultNow(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
  dealerId: uuid('dealer_id').references(() => dealers.id), // References dealers table - for dealer portal users
  customRoleId: uuid('custom_role_id').references(() => customRoles.id),
  // Station 1.9 (R1): the scope of the person. 'company' sees the whole company,
  // 'scoped' sees only the branches of the grants in user_scopes.
  accessMode: text('access_mode').notNull().default('company'),
  // 037 mobile (T014): the optional tenant-local contact number of the person.
  // Profile data of the tenant user only: never the global account phone, never
  // a credential and never an authority. Reads and edits stay inside authorized
  // in-scope staff management (live manageUsers plus branch containment), and
  // staff without a linked account can carry one too.
  contactPhone: varchar('contact_phone', { length: 20 }),
}, (table) => [
  index('idx_users_tenant_id').on(table.tenantId),
  // The target of the composite foreign keys of user_scopes (R2).
  unique('users_tenant_id_id_key').on(table.tenantId, table.id),
])

// ==================== ACTIVITIES & BRANCHES ====================

// Business activity (station 1.7): the kind of business a company runs.
// Exactly one active default activity per tenant; it is the authority for
// tenants.business_type. UNIQUE (tenant_id, id) is the target of the composite
// foreign keys from branches and from the branch links on warehouses/profiles.
export const activities = pgTable('activities', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  nameAr: text('name_ar'),
  businessType: businessTypeEnum('business_type').notNull(),
  isDefault: boolean('is_default').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index('idx_activities_tenant_id').on(table.tenantId),
  unique('activities_tenant_id_id_key').on(table.tenantId, table.id),
  unique('activities_tenant_id_name_key').on(table.tenantId, table.name),
  uniqueIndex('activities_one_default').on(table.tenantId).where(sql`${table.isDefault}`),
])

// Branch: a site of the company, owned by one activity.
// Exactly one active default branch per tenant. The code is unique per tenant.
export const branches = pgTable('branches', {
  kitchenStationsEnabled: boolean('kitchen_stations_enabled').notNull().default(false),
  kitchenStationRevision: integer('kitchen_station_revision').notNull().default(0),
  kitchenOutput: text('kitchen_output').$type<import('@/lib/print/output-mode').KitchenOutput>().notNull().default('kds'),
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  activityId: uuid('activity_id').notNull(),
  name: text('name').notNull(),
  nameAr: text('name_ar'),
  code: varchar('code', { length: 20 }).notNull(),
  address: text('address'),
  phone: text('phone'),
  timezone: text('timezone'),
  isDefault: boolean('is_default').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  uniqueIndex('offline_activity_parent').on(table.tenantId, table.activityId, table.id),
  check('branches_kitchen_revision', sql`kitchen_station_revision >= 0`),
  check('branches_kitchen_output_check', sql`${table.kitchenOutput} IN ('kds', 'cashier', 'cashier_kds', 'kitchen_pc')`),
  index('idx_branches_tenant_id').on(table.tenantId),
  index('idx_branches_activity_id').on(table.activityId),
  unique('branches_tenant_id_id_key').on(table.tenantId, table.id),
  unique('branches_tenant_id_code_key').on(table.tenantId, table.code),
  uniqueIndex('branches_one_default').on(table.tenantId).where(sql`${table.isDefault}`),
  foreignKey({
    name: 'branches_tenant_id_activity_id_activities_tenant_id_id_fk',
    columns: [table.tenantId, table.activityId],
    foreignColumns: [activities.tenantId, activities.id],
  }),
])

// ==================== USER SCOPES ====================

// The branch scope of a person (station 1.9, R2).
// One row per grant: an activity grant (activity_id) or a branch grant (branch_id),
// never both. The composite keys carry the tenant on both sides, so a grant of
// another tenant cannot be attached to a user of this tenant.
export const userScopes = pgTable('user_scopes', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull(),
  activityId: uuid('activity_id'),
  branchId: uuid('branch_id'),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index('idx_user_scopes_tenant_user').on(table.tenantId, table.userId),
  // Exactly one target: a grant names an activity or a branch, never both.
  check('user_scopes_one_target_check', sql`(${table.activityId} IS NULL) <> (${table.branchId} IS NULL)`),
  foreignKey({
    name: 'user_scopes_tenant_id_user_id_users_tenant_id_id_fk',
    columns: [table.tenantId, table.userId],
    foreignColumns: [users.tenantId, users.id],
  }).onDelete('cascade'),
  foreignKey({
    name: 'user_scopes_tenant_id_activity_id_activities_tenant_id_id_fk',
    columns: [table.tenantId, table.activityId],
    foreignColumns: [activities.tenantId, activities.id],
  }),
  foreignKey({
    name: 'user_scopes_tenant_id_branch_id_branches_tenant_id_id_fk',
    columns: [table.tenantId, table.branchId],
    foreignColumns: [branches.tenantId, branches.id],
  }),
  // The same activity (or the same branch) is not granted twice to the same user.
  unique('user_scopes_tenant_id_user_id_activity_id_branch_id_key')
    .on(table.tenantId, table.userId, table.activityId, table.branchId)
    .nullsNotDistinct(),
])

// ==================== WAREHOUSES ====================

// Warehouse locations
export const warehouses = pgTable('warehouses', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  name: varchar('name', { length: 255 }).notNull(),
  code: varchar('code', { length: 50 }).notNull(), // Short code like "MAIN", "WH2"
  address: text('address'),
  phone: varchar('phone', { length: 50 }),
  email: varchar('email', { length: 255 }),
  isDefault: boolean('is_default').notNull().default(false), // Default warehouse for new inventory
  isActive: boolean('is_active').notNull().default(true),
  // The branch this stock location belongs to (station 1.8): required after the contract step.
  branchId: uuid('branch_id').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  uniqueIndex('offline_warehouses_parent').on(table.tenantId, table.branchId, table.id),
  index('idx_warehouses_tenant_id').on(table.tenantId),
  index('idx_warehouses_branch_id').on(table.branchId),
  // Migration 0169: one default stock location per company, and a code is
  // unique in a company whatever its case (the screens compare codes that way).
  uniqueIndex('uq_warehouses_tenant_default').on(table.tenantId).where(sql`${table.isDefault}`),
  uniqueIndex('uq_warehouses_tenant_code_lower').on(table.tenantId, sql`lower(${table.code})`),
  foreignKey({
    name: 'warehouses_tenant_id_branch_id_branches_tenant_id_id_fk',
    columns: [table.tenantId, table.branchId],
    foreignColumns: [branches.tenantId, branches.id],
  }),
])

// User-to-warehouse assignment (many-to-many)
export const userWarehouses = pgTable('user_warehouses', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  userId: uuid('user_id').notNull().references(() => users.id),
  warehouseId: uuid('warehouse_id').notNull().references(() => warehouses.id),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

// Per-warehouse inventory levels
export const warehouseStock = pgTable('warehouse_stock', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  warehouseId: uuid('warehouse_id').notNull().references(() => warehouses.id),
  itemId: uuid('item_id').notNull().references(() => items.id),
  currentStock: decimal('current_stock', { precision: 12, scale: 3 }).notNull().default('0'),
  reservedStock: decimal('reserved_stock', { precision: 12, scale: 3 }).notNull().default('0'),
  minStock: decimal('min_stock', { precision: 12, scale: 3 }).notNull().default('0'),
  reorderQty: decimal('reorder_qty', { precision: 12, scale: 3 }),
  binLocation: varchar('bin_location', { length: 50 }), // Shelf A-3, Rack B-2
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
  // Unique constraint on (warehouseId, itemId) handled at DB level
}, (table) => [
  uniqueIndex('idx_warehouse_stock_unique').on(table.warehouseId, table.itemId, table.tenantId),
])

// Inter-warehouse stock transfers
export const stockTransfers = pgTable('stock_transfers', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  transferNo: varchar('transfer_no', { length: 50 }).notNull(),
  fromWarehouseId: uuid('from_warehouse_id').notNull().references(() => warehouses.id),
  toWarehouseId: uuid('to_warehouse_id').notNull().references(() => warehouses.id),
  // The branch of each end of the transfer (station 1.8): required after the contract step.
  fromBranchId: uuid('from_branch_id').notNull(),
  toBranchId: uuid('to_branch_id').notNull(),
  status: stockTransferStatusEnum('status').notNull().default('draft'),
  notes: text('notes'),
  requestedBy: uuid('requested_by').references(() => users.id),
  approvedBy: uuid('approved_by').references(() => users.id),
  approvedAt: timestamp('approved_at'),
  shippedAt: timestamp('shipped_at'),
  shippedBy: uuid('shipped_by').references(() => users.id),
  receivedAt: timestamp('received_at'),
  receivedBy: uuid('received_by').references(() => users.id),
  cancellationReason: text('cancellation_reason'),
  cancelledAt: timestamp('cancelled_at'),
  // Rejection tracking (STW-8)
  rejectedAt: timestamp('rejected_at'),
  rejectedBy: uuid('rejected_by').references(() => users.id),
  rejectionReason: text('rejection_reason'),
  approvalNotes: text('approval_notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_stock_transfers_rejected_at').on(table.rejectedAt).where(sql`${table.rejectedAt} IS NOT NULL`),
  index('idx_stock_transfers_status').on(table.status),
  foreignKey({
    name: 'stock_transfers_from_branch_id_branches_tenant_id_id_fk',
    columns: [table.tenantId, table.fromBranchId],
    foreignColumns: [branches.tenantId, branches.id],
  }),
  foreignKey({
    name: 'stock_transfers_to_branch_id_branches_tenant_id_id_fk',
    columns: [table.tenantId, table.toBranchId],
    foreignColumns: [branches.tenantId, branches.id],
  }),
  index('idx_stock_transfers_tenant_from_branch_created').on(table.tenantId, table.fromBranchId, table.createdAt),
  index('idx_stock_transfers_tenant_to_branch_created').on(table.tenantId, table.toBranchId, table.createdAt),
  index('idx_stock_transfers_tenant_from_branch').on(table.tenantId, table.fromBranchId),
  index('idx_stock_transfers_tenant_to_branch').on(table.tenantId, table.toBranchId),
])

// Items in a stock transfer
export const stockTransferItems = pgTable('stock_transfer_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  transferId: uuid('transfer_id').notNull().references(() => stockTransfers.id),
  itemId: uuid('item_id').notNull().references(() => items.id),
  quantity: decimal('quantity', { precision: 12, scale: 3 }).notNull(),
  receivedQuantity: decimal('received_quantity', { precision: 12, scale: 3 }), // May differ on receipt
  unitCost: decimal('unit_cost', { precision: 14, scale: 3 }).default('0'),
  totalCost: decimal('total_cost', { precision: 14, scale: 3 }).default('0'),
  notes: text('notes'),
  serialNumberIds: jsonb('serial_number_ids').$type<string[]>(),
})

// ==================== POS PROFILES & SHIFT MANAGEMENT ====================

// Discount type enum
export const discountTypeEnum = pgEnum('discount_type', ['percentage', 'fixed'])

// POS shift status enum
export const posShiftStatusEnum = pgEnum('pos_shift_status', ['open', 'closed', 'cancelled'])

// POS closing status enum
export const posClosingStatusEnum = pgEnum('pos_closing_status', ['draft', 'submitted', 'cancelled'])

// Enhanced POS Profiles (ERPNext-style)
export const posProfiles = pgTable('pos_profiles', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  name: varchar('name', { length: 100 }).notNull(),
  code: varchar('code', { length: 20 }),
  isDefault: boolean('is_default').notNull().default(false),

  // Core Settings
  warehouseId: uuid('warehouse_id').references(() => warehouses.id),
  // The branch this register belongs to (station 1.8): required after the contract step.
  branchId: uuid('branch_id').notNull(),
  defaultCustomerId: uuid('default_customer_id').references(() => customers.id),

  // Tax moved to tenant-level settings (tenants.tax_rate, tenants.tax_inclusive)
  applyDiscountOn: varchar('apply_discount_on', { length: 20 }).notNull().default('grand_total'), // 'grand_total', 'net_total'

  // Permissions
  allowRateChange: boolean('allow_rate_change').notNull().default(true),
  allowDiscountChange: boolean('allow_discount_change').notNull().default(true),
  maxDiscountPercent: decimal('max_discount_percent', { precision: 5, scale: 2 }).notNull().default('100'),
  allowNegativeStock: boolean('allow_negative_stock').notNull().default(false),
  validateStockOnSave: boolean('validate_stock_on_save').notNull().default(true),

  // Display Options
  hideUnavailableItems: boolean('hide_unavailable_items').notNull().default(true),
  autoAddItemToCart: boolean('auto_add_item_to_cart').notNull().default(false),

  // Print Settings
  printReceiptOnComplete: boolean('print_receipt_on_complete').notNull().default(false),
  skipPrintPreview: boolean('skip_print_preview').notNull().default(false),
  receiptPrintFormat: varchar('receipt_print_format', { length: 20 }).notNull().default('80mm'), // '58mm', '80mm', 'A4'
  showLogoOnReceipt: boolean('show_logo_on_receipt').notNull().default(true),
  receiptHeader: text('receipt_header'),
  receiptFooter: text('receipt_footer'),

  // Payment Settings
  defaultPaymentMethod: varchar('default_payment_method', { length: 30 }).notNull().default('cash'),
  allowCreditSale: boolean('allow_credit_sale').notNull().default(true),
  costCenterId: uuid('cost_center_id').references(() => costCenters.id),

  status: varchar('status', { length: 20 }).notNull().default('active'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  uniqueIndex('offline_profile_parent').on(table.tenantId, table.branchId, table.id),
  index('idx_pos_profiles_status').on(table.tenantId, table.status),
  index('idx_pos_profiles_tenant').on(table.tenantId),
  index('idx_pos_profiles_branch_id').on(table.branchId),
  foreignKey({
    name: 'pos_profiles_tenant_id_branch_id_branches_tenant_id_id_fk',
    columns: [table.tenantId, table.branchId],
    foreignColumns: [branches.tenantId, branches.id],
  }),
])

// POS Profile Payment Methods (enabled payment methods per profile)
export const posProfilePaymentMethods = pgTable('pos_profile_payment_methods', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  posProfileId: uuid('pos_profile_id').notNull().references(() => posProfiles.id, { onDelete: 'cascade' }),
  paymentMethod: varchar('payment_method', { length: 30 }).notNull(), // 'cash', 'card', 'bank_transfer', 'credit', 'gift_card'
  isDefault: boolean('is_default').notNull().default(false),
  allowInReturns: boolean('allow_in_returns').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
  accountId: uuid('account_id').references(() => chartOfAccounts.id),
}, (table) => [
  index('idx_pos_profile_payment_methods_tenant_id').on(table.tenantId),
])

// POS Profile Users (who can use this profile)
export const posProfileUsers = pgTable('pos_profile_users', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  posProfileId: uuid('pos_profile_id').notNull().references(() => posProfiles.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  isDefault: boolean('is_default').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('idx_pos_profile_users_profile').on(table.posProfileId),
  index('idx_pos_profile_users_tenant').on(table.tenantId),
  index('idx_pos_profile_users_tenant_id').on(table.tenantId),
  index('idx_pos_profile_users_user').on(table.userId),
  unique('pos_profile_users_pos_profile_id_user_id_key').on(table.posProfileId, table.userId),
])

// POS Profile Item Groups (filter items by category)
export const posProfileItemGroups = pgTable('pos_profile_item_groups', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  posProfileId: uuid('pos_profile_id').notNull().references(() => posProfiles.id, { onDelete: 'cascade' }),
  categoryId: uuid('category_id').notNull().references(() => categories.id, { onDelete: 'cascade' }),
}, (table) => [
  index('idx_pos_profile_item_groups_tenant_id').on(table.tenantId),
  unique('pos_profile_item_groups_pos_profile_id_category_id_key').on(table.posProfileId, table.categoryId),
])

// POS Opening Entry (shift start)
export const posOpeningEntries = pgTable('pos_opening_entries', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  entryNumber: varchar('entry_number', { length: 30 }).notNull(),

  posProfileId: uuid('pos_profile_id').notNull().references(() => posProfiles.id),
  userId: uuid('user_id').notNull().references(() => users.id),
  warehouseId: uuid('warehouse_id').notNull().references(() => warehouses.id),
  // The branch this shift was opened at (station 1.8): required after the contract step.
  branchId: uuid('branch_id').notNull(),

  openingTime: timestamp('opening_time').defaultNow().notNull(),
  status: posShiftStatusEnum('status').notNull().default('open'),

  notes: text('notes'),
  cancellationReason: text('cancellation_reason'),
  cancelledAt: timestamp('cancelled_at'),
  cancelledBy: uuid('cancelled_by'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  foreignKey({
    name: 'pos_opening_entries_cancelled_by_fkey',
    columns: [table.cancelledBy],
    foreignColumns: [users.id],
  }).onDelete('set null'),
  index('idx_pos_opening_entries_profile').on(table.posProfileId),
  index('idx_pos_opening_entries_status').on(table.tenantId, table.status),
  index('idx_pos_opening_entries_tenant').on(table.tenantId),
  index('idx_pos_opening_entries_tenant_id').on(table.tenantId),
  index('idx_pos_opening_entries_user').on(table.userId),
  // The read path of the branch scope (station 1.9): the rows of a branch per time.
  index('idx_pos_opening_entries_tenant_branch_created').on(table.tenantId, table.branchId, table.createdAt),
  // The branch key of the shift stamp (station 1.8): the tenant is on both sides.
  unique('pos_opening_entries_tenant_id_branch_id_id_key').on(table.tenantId, table.branchId, table.id),
  // The tenant key of the shift (owner decision B): a payment row names the
  // shift whose drawer holds its money with the tenant on both sides. The key
  // is the tenant and the id alone, because the collector of a later payment
  // may work in another branch than the branch of the invoice.
  unique('pos_opening_entries_tenant_id_id_key').on(table.tenantId, table.id),
  foreignKey({
    name: 'pos_opening_entries_branch_id_branches_tenant_id_id_fk',
    columns: [table.tenantId, table.branchId],
    foreignColumns: [branches.tenantId, branches.id],
  }),
])

// Opening Entry Payment Balances (cash in drawer at start)
export const posOpeningBalances = pgTable('pos_opening_balances', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  openingEntryId: uuid('opening_entry_id').notNull().references(() => posOpeningEntries.id, { onDelete: 'cascade' }),
  paymentMethod: varchar('payment_method', { length: 30 }).notNull(),
  openingAmount: decimal('opening_amount', { precision: 16, scale: 3 }).notNull().default('0'),
}, (table) => [
  index('idx_pos_opening_balances_tenant_id').on(table.tenantId),
])

// POS Closing Entry (shift end)
export const posClosingEntries = pgTable('pos_closing_entries', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  entryNumber: varchar('entry_number', { length: 30 }).notNull(),

  openingEntryId: uuid('opening_entry_id').notNull().references(() => posOpeningEntries.id),
  posProfileId: uuid('pos_profile_id').notNull().references(() => posProfiles.id),
  userId: uuid('user_id').notNull().references(() => users.id),
  // The branch this shift was closed at (station 1.8): required after the contract step.
  branchId: uuid('branch_id').notNull(),

  openingTime: timestamp('opening_time').notNull(),
  closingTime: timestamp('closing_time').defaultNow().notNull(),

  // Totals
  totalSales: decimal('total_sales', { precision: 16, scale: 3 }).notNull().default('0'),
  totalReturns: decimal('total_returns', { precision: 16, scale: 3 }).notNull().default('0'),
  netSales: decimal('net_sales', { precision: 16, scale: 3 }).notNull().default('0'),
  totalTransactions: integer('total_transactions').notNull().default(0),

  status: posClosingStatusEnum('status').notNull().default('draft'),
  submittedAt: timestamp('submitted_at'),
  submittedBy: uuid('submitted_by').references(() => users.id),

  notes: text('notes'),
  cancellationReason: text('cancellation_reason'),
  cancelledAt: timestamp('cancelled_at'),
  cancelledBy: uuid('cancelled_by'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  uniqueIndex('offline_cash_closing').on(table.tenantId, table.branchId, table.openingEntryId, table.id),
  foreignKey({
    name: 'pos_closing_entries_cancelled_by_fkey',
    columns: [table.cancelledBy],
    foreignColumns: [users.id],
  }).onDelete('set null'),
  index('idx_pos_closing_entries_opening').on(table.openingEntryId),
  index('idx_pos_closing_entries_tenant').on(table.tenantId),
  index('idx_pos_closing_entries_tenant_id').on(table.tenantId),
  // The read path of the branch scope (station 1.9): the rows of a branch per time.
  index('idx_pos_closing_entries_tenant_branch_created').on(table.tenantId, table.branchId, table.createdAt),
  foreignKey({
    name: 'pos_closing_entries_branch_id_branches_tenant_id_id_fk',
    columns: [table.tenantId, table.branchId],
    foreignColumns: [branches.tenantId, branches.id],
  }),
  // The closing sits on the branch of the shift it closes.
  foreignKey({
    name: 'pos_closing_entries_tenant_id_branch_id_opening_entry_id_fkey',
    columns: [table.tenantId, table.branchId, table.openingEntryId],
    foreignColumns: [posOpeningEntries.tenantId, posOpeningEntries.branchId, posOpeningEntries.id],
  }),
])

// Closing Entry Payment Reconciliation
export const posClosingReconciliation = pgTable('pos_closing_reconciliation', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  closingEntryId: uuid('closing_entry_id').notNull().references(() => posClosingEntries.id, { onDelete: 'cascade' }),
  paymentMethod: varchar('payment_method', { length: 30 }).notNull(),
  openingAmount: decimal('opening_amount', { precision: 16, scale: 3 }).notNull().default('0'),
  expectedAmount: decimal('expected_amount', { precision: 16, scale: 3 }).notNull().default('0'),
  actualAmount: decimal('actual_amount', { precision: 16, scale: 3 }).notNull().default('0'),
  difference: decimal('difference', { precision: 16, scale: 3 }).generatedAlwaysAs(
    (): SQL => sql`actual_amount - expected_amount`
  ),
}, (table) => [
  index('idx_pos_closing_reconciliation_tenant_id').on(table.tenantId),
])

// Loyalty Program Configuration
export const loyaltyPrograms = pgTable('loyalty_programs', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  name: varchar('name', { length: 100 }).notNull(),

  // Points Configuration
  collectionFactor: decimal('collection_factor', { precision: 10, scale: 4 }).notNull().default('1'), // points per currency unit
  conversionFactor: decimal('conversion_factor', { precision: 10, scale: 4 }).notNull().default('0.01'), // currency per point
  minRedemptionPoints: integer('min_redemption_points').notNull().default(100),

  // Expiry
  pointsExpire: boolean('points_expire').notNull().default(false),
  expiryDays: integer('expiry_days').notNull().default(365),

  status: varchar('status', { length: 20 }).notNull().default('active'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_loyalty_programs_tenant').on(table.tenantId),
  index('idx_loyalty_programs_tenant_id').on(table.tenantId),
])

// ==================== CUSTOMERS ====================

export const customerBusinessTypeEnum = pgEnum('customer_business_type', ['individual', 'company'])
export const customerTypeEnum = pgEnum('customer_type', ['retail', 'wholesale', 'vip'])

// PostgreSQL bigint versions travel as decimal strings, including generic JSON responses.
const versionText = customType<{ data: string; driverData: string }>({
  dataType: () => 'bigint',
  fromDriver: value => String(value),
})
const policyCursor = () => versionText('policy_cursor').notNull().default(sql`0`)
const sourcePolicy = () => ({
  policyCursor: policyCursor(),
  revision: versionText('policy_revision').notNull().default(sql`0`),
})
const orderPolicy = () => ({
  policyCursor: policyCursor(),
  creditRevision: versionText('credit_revision').notNull().default(sql`0`),
  creditHeld: decimal('credit_held', { precision: 14, scale: 3 }).notNull().default('0'),
  creditCurrency: text('credit_currency'),
})

export const customers = pgTable('customers', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),

  // Basic Information
  name: varchar('name', { length: 255 }).notNull(), // Display name (auto-generated from first+last or company)
  firstName: varchar('first_name', { length: 100 }),
  lastName: varchar('last_name', { length: 100 }),
  companyName: varchar('company_name', { length: 255 }),
  email: varchar('email', { length: 255 }),
  phone: varchar('phone', { length: 50 }),
  mobilePhone: varchar('mobile_phone', { length: 50 }),
  alternatePhone: varchar('alternate_phone', { length: 50 }),

  // Primary Address
  address: text('address'), // Legacy field - keep for backward compatibility
  addressLine1: varchar('address_line_1', { length: 255 }),
  addressLine2: varchar('address_line_2', { length: 255 }),
  city: varchar('city', { length: 100 }),
  state: varchar('state', { length: 100 }),
  postalCode: varchar('postal_code', { length: 20 }),
  country: varchar('country', { length: 100 }),

  // Billing Address
  useSameBillingAddress: boolean('use_same_billing_address').default(true),
  billingAddressLine1: varchar('billing_address_line_1', { length: 255 }),
  billingAddressLine2: varchar('billing_address_line_2', { length: 255 }),
  billingCity: varchar('billing_city', { length: 100 }),
  billingState: varchar('billing_state', { length: 100 }),
  billingPostalCode: varchar('billing_postal_code', { length: 20 }),
  billingCountry: varchar('billing_country', { length: 100 }),

  // Business/Tax
  taxId: varchar('tax_id', { length: 50 }),
  taxExempt: boolean('tax_exempt').default(false),
  businessType: customerBusinessTypeEnum('business_type').default('individual'),

  // Financial
  balance: decimal('balance', { precision: 14, scale: 3 }).notNull().default('0'),
  creditLimit: decimal('credit_limit', { precision: 14, scale: 3 }),
  blockStatus: text('block_status').$type<'active' | 'full' | 'credit_only'>().notNull().default('active'),
  displayReason: text('display_reason').$type<'contact_management' | 'payment_review'>(),
  policyVersion: versionText('policy_version').notNull().default(sql`0`),
  paymentTerms: varchar('payment_terms', { length: 50 }), // e.g., 'Net 30', 'COD', 'Due on Receipt' (legacy)
  paymentTermsTemplateId: uuid('payment_terms_template_id'), // FK to paymentTermsTemplates
  defaultPaymentMethod: varchar('default_payment_method', { length: 50 }), // e.g., 'cash', 'card', 'credit'

  // Marketing
  customerType: customerTypeEnum('customer_type').default('retail'),
  referralSource: varchar('referral_source', { length: 100 }),
  marketingOptIn: boolean('marketing_opt_in').default(false),
  birthday: date('birthday'),

  // Notes
  notes: text('notes'),
  specialInstructions: text('special_instructions'),

  // Auto Service
  driverLicenseNumber: varchar('driver_license_number', { length: 50 }),

  archivedAt: timestamp('archived_at', { withTimezone: true }),
  archivedBy: uuid('archived_by'),

  // Loyalty
  loyaltyTier: loyaltyTierEnum('loyalty_tier').default('bronze'),
  loyaltyPoints: integer('loyalty_points').notNull().default(0),

  // Timestamps
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  uniqueIndex('customers_tenant_email_unique').on(table.tenantId, table.email).where(sql`${table.archivedAt} IS NULL AND ${table.email} IS NOT NULL AND ${table.email} != ''`),
  uniqueIndex('customers_tenant_phone_unique').on(table.tenantId, table.phone).where(sql`${table.archivedAt} IS NULL AND ${table.phone} IS NOT NULL AND ${table.phone} != ''`),
  check('offline_customer_archive_pair', sql`(archived_at IS NULL) = (archived_by IS NULL)`),
  foreignKey({ name: 'offline_customer_archiver_fk', columns: [table.tenantId, table.archivedBy], foreignColumns: [users.tenantId, users.id] }),
  uniqueIndex('offline_customer_owner').on(table.tenantId, table.id),
  index('idx_customers_tenant').on(table.tenantId),
  index('idx_customers_tenant_id').on(table.tenantId),
  check('customers_policy_version_nonnegative', sql`policy_version >= 0`),
  check('customers_block_status_shape', sql`(block_status = 'active' AND display_reason IS NULL) OR (block_status IN ('full', 'credit_only') AND coalesce(display_reason, '') IN ('contact_management', 'payment_review'))`),
  check('customer_limit_range', sql`credit_limit >= 0 AND credit_limit < 'NaN'::numeric`),
])

// Customer credit transactions
export const customerCreditTransactions = pgTable('customer_credit_transactions', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  customerId: uuid('customer_id').notNull().references(() => customers.id),
  type: varchar('type', { length: 20 }).notNull(), // 'add', 'use', 'refund', 'adjustment'
  amount: decimal('amount', { precision: 14, scale: 3 }).notNull(),
  balanceAfter: decimal('balance_after', { precision: 14, scale: 3 }).notNull(),
  referenceType: varchar('reference_type', { length: 50 }), // 'sale', 'work_order', 'manual', 'overpayment'
  referenceId: uuid('reference_id'),
  notes: text('notes'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  unique('customer_credit_transactions_tenant_id_id_key').on(table.tenantId, table.id),
])

// ==================== VEHICLES (Auto Service) ====================

export const vehicleMakes = pgTable('vehicle_makes', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: varchar('name', { length: 100 }).notNull(),
  country: varchar('country', { length: 100 }),
  isActive: boolean('is_active').notNull().default(true),
})

export const vehicleModels = pgTable('vehicle_models', {
  id: uuid('id').primaryKey().defaultRandom(),
  makeId: uuid('make_id').notNull().references(() => vehicleMakes.id),
  name: varchar('name', { length: 100 }).notNull(),
  isActive: boolean('is_active').notNull().default(true),
})

// Vehicle Types (customizable per tenant)
export const vehicleTypes = pgTable('vehicle_types', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').references(() => tenants.id), // null = system default
  name: varchar('name', { length: 100 }).notNull(),
  bodyType: vehicleBodyTypeEnum('body_type').notNull(),
  description: text('description'),
  wheelCount: integer('wheel_count').notNull().default(4),
  isSystemDefault: boolean('is_system_default').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

// Vehicle Type Diagram Views (image-based diagrams for each vehicle type)
export const vehicleTypeDiagramViews = pgTable('vehicle_type_diagram_views', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').references(() => tenants.id),
  vehicleTypeId: uuid('vehicle_type_id').notNull().references(() => vehicleTypes.id, { onDelete: 'cascade' }),
  viewName: varchar('view_name', { length: 50 }).notNull().default('top'), // simplified to single view
  imageUrl: text('image_url'), // path to uploaded master diagram image
  imageWidth: integer('image_width'), // original image width for aspect ratio
  imageHeight: integer('image_height'), // original image height for aspect ratio
  sortOrder: integer('sort_order').notNull().default(0),
}, (table) => [
  index('idx_vehicle_type_diagram_views_tenant_id').on(table.tenantId),
])

export const vehicles = pgTable('vehicles', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  customerId: uuid('customer_id').references(() => customers.id),
  vehicleTypeId: uuid('vehicle_type_id').references(() => vehicleTypes.id),
  make: varchar('make', { length: 100 }).notNull(),
  model: varchar('model', { length: 100 }).notNull(),
  year: integer('year'),
  vin: varchar('vin', { length: 50 }),
  licensePlate: varchar('license_plate', { length: 20 }),
  color: varchar('color', { length: 50 }),
  currentMileage: integer('current_mileage'),
  notes: text('notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_vehicles_customer_id').on(table.customerId),
  index('idx_vehicles_tenant_id').on(table.tenantId),
  uniqueIndex('vehicles_tenant_license_plate_unique').on(table.tenantId, table.licensePlate).where(sql`${table.licensePlate} IS NOT NULL AND ${table.licensePlate} != ''`),
  uniqueIndex('vehicles_tenant_vin_unique').on(table.tenantId, table.vin).where(sql`${table.vin} IS NOT NULL AND ${table.vin} != ''`),
])

// Vehicle Ownership History - tracks when vehicles change owners
export const vehicleOwnershipHistory = pgTable('vehicle_ownership_history', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  vehicleId: uuid('vehicle_id').references(() => vehicles.id, { onDelete: 'set null' }), // Preserve history if vehicle deleted
  customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'set null' }), // Preserve history if customer deleted
  previousCustomerId: uuid('previous_customer_id').references(() => customers.id, { onDelete: 'set null' }),
  // Denormalized fields for historical accuracy
  vehiclePlate: varchar('vehicle_plate', { length: 20 }), // Snapshot of license plate at time of change
  vehicleDescription: varchar('vehicle_description', { length: 255 }), // e.g., "2020 Toyota Corolla"
  customerName: varchar('customer_name', { length: 255 }), // New owner name at time of change
  previousCustomerName: varchar('previous_customer_name', { length: 255 }), // Previous owner name
  changedAt: timestamp('changed_at').defaultNow().notNull(),
  changedBy: uuid('changed_by').references(() => users.id),
  changedByName: varchar('changed_by_name', { length: 255 }), // Who made the change
  notes: text('notes'),
})

// ==================== DEALERSHIP ====================

export const vehicleInventory = pgTable('vehicle_inventory', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  vin: varchar('vin', { length: 50 }),
  stockNo: varchar('stock_no', { length: 50 }),
  makeId: uuid('make_id').references(() => vehicleMakes.id),
  modelId: uuid('model_id').references(() => vehicleModels.id),
  year: integer('year'),
  trim: varchar('trim', { length: 100 }),
  exteriorColor: varchar('exterior_color', { length: 50 }),
  interiorColor: varchar('interior_color', { length: 50 }),
  mileage: integer('mileage'),
  condition: varchar('condition', { length: 20 }).default('new'), // new, used, certified_preowned, demo
  bodyType: varchar('body_type', { length: 50 }),
  engineType: varchar('engine_type', { length: 50 }),
  transmission: varchar('transmission', { length: 50 }), // auto, manual, cvt
  fuelType: varchar('fuel_type', { length: 50 }),
  drivetrain: varchar('drivetrain', { length: 50 }), // FWD, RWD, AWD, 4WD
  purchasePrice: decimal('purchase_price', { precision: 14, scale: 3 }),
  askingPrice: decimal('asking_price', { precision: 14, scale: 3 }),
  minimumPrice: decimal('minimum_price', { precision: 14, scale: 3 }),
  status: varchar('status', { length: 20 }).default('available'), // available, reserved, sold, in_transit, in_preparation
  warehouseId: uuid('warehouse_id').references(() => warehouses.id),
  location: varchar('location', { length: 100 }),
  description: text('description'),
  features: jsonb('features').default([]),
  photos: jsonb('photos').default([]),
  purchasedFrom: varchar('purchased_from', { length: 255 }),
  purchaseDate: date('purchase_date'),
  soldDate: date('sold_date'),
  soldPrice: decimal('sold_price', { precision: 14, scale: 3 }),
  saleId: uuid('sale_id').references(() => sales.id),
  isActive: boolean('is_active').notNull().default(true),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
  // Import & dealer fields
  source: varchar('source', { length: 20 }).default('direct'), // import, local_purchase, trade_in, consignment, direct
  landedCost: decimal('landed_cost', { precision: 16, scale: 3 }),
  totalExpenses: decimal('total_expenses', { precision: 16, scale: 3 }).default('0'),
  registrationNo: varchar('registration_no', { length: 50 }),
  engineCapacityCc: integer('engine_capacity_cc'),
  enginePowerKw: decimal('engine_power_kw', { precision: 8, scale: 2 }),
}, (table) => [
  uniqueIndex('vehicle_inventory_tenant_vin').on(table.tenantId, table.vin),
  index('idx_vehicle_inventory_make').on(table.makeId),
  index('idx_vehicle_inventory_model').on(table.modelId),
  index('idx_vehicle_inventory_sale').on(table.saleId),
  index('idx_vehicle_inventory_status').on(table.tenantId, table.status),
  index('idx_vehicle_inventory_tenant').on(table.tenantId),
])

export const testDrives = pgTable('test_drives', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  vehicleInventoryId: uuid('vehicle_inventory_id').notNull().references(() => vehicleInventory.id),
  customerId: uuid('customer_id').references(() => customers.id),
  customerName: varchar('customer_name', { length: 255 }),
  customerPhone: varchar('customer_phone', { length: 50 }),
  customerEmail: varchar('customer_email', { length: 255 }),
  scheduledDate: date('scheduled_date').notNull(),
  scheduledTime: varchar('scheduled_time', { length: 10 }),
  durationMinutes: integer('duration_minutes').default(30),
  status: varchar('status', { length: 20 }).default('scheduled'), // scheduled, completed, cancelled, no_show
  salespersonId: uuid('salesperson_id').references(() => users.id),
  notes: text('notes'),
  feedback: text('feedback'),
  cancellationReason: text('cancellation_reason'),
  cancelledAt: timestamp('cancelled_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_test_drives_customer').on(table.customerId),
  index('idx_test_drives_date').on(table.scheduledDate),
  index('idx_test_drives_salesperson').on(table.salespersonId),
  index('idx_test_drives_status').on(table.tenantId, table.status),
  index('idx_test_drives_tenant').on(table.tenantId),
  index('idx_test_drives_vehicle').on(table.vehicleInventoryId),
])

export const tradeInVehicles = pgTable('trade_in_vehicles', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  saleId: uuid('sale_id').references(() => sales.id),
  make: varchar('make', { length: 100 }),
  model: varchar('model', { length: 100 }),
  year: integer('year'),
  vin: varchar('vin', { length: 50 }),
  mileage: integer('mileage'),
  condition: varchar('condition', { length: 20 }),
  color: varchar('color', { length: 50 }),
  appraisalValue: decimal('appraisal_value', { precision: 14, scale: 3 }),
  tradeInAllowance: decimal('trade_in_allowance', { precision: 14, scale: 3 }),
  conditionNotes: text('condition_notes'),
  status: varchar('status', { length: 20 }).default('pending'), // pending, accepted, rejected, added_to_inventory
  addedToInventoryId: uuid('added_to_inventory_id').references(() => vehicleInventory.id),
  appraisedBy: uuid('appraised_by').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_trade_in_vehicles_sale').on(table.saleId),
  index('idx_trade_in_vehicles_status').on(table.tenantId, table.status),
  index('idx_trade_in_vehicles_tenant').on(table.tenantId),
])

export const financingOptions = pgTable('financing_options', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  lenderName: varchar('lender_name', { length: 100 }).notNull(),
  contactInfo: varchar('contact_info', { length: 255 }),
  loanType: varchar('loan_type', { length: 50 }), // new, used, refinance
  minAmount: decimal('min_amount', { precision: 14, scale: 3 }),
  maxAmount: decimal('max_amount', { precision: 14, scale: 3 }),
  minTermMonths: integer('min_term_months'),
  maxTermMonths: integer('max_term_months'),
  interestRateMin: decimal('interest_rate_min', { precision: 5, scale: 2 }),
  interestRateMax: decimal('interest_rate_max', { precision: 5, scale: 2 }),
  isActive: boolean('is_active').notNull().default(true),
  notes: text('notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_financing_options_tenant').on(table.tenantId),
])

export const vehicleSaleDetails = pgTable('vehicle_sale_details', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  saleId: uuid('sale_id').notNull().references(() => sales.id),
  vehicleInventoryId: uuid('vehicle_inventory_id').notNull().references(() => vehicleInventory.id),
  tradeInVehicleId: uuid('trade_in_vehicle_id').references(() => tradeInVehicles.id),
  tradeInAllowance: decimal('trade_in_allowance', { precision: 14, scale: 3 }),
  financingOptionId: uuid('financing_option_id').references(() => financingOptions.id),
  downPayment: decimal('down_payment', { precision: 14, scale: 3 }),
  financeAmount: decimal('finance_amount', { precision: 14, scale: 3 }),
  loanTermMonths: integer('loan_term_months'),
  interestRate: decimal('interest_rate', { precision: 5, scale: 2 }),
  monthlyPayment: decimal('monthly_payment', { precision: 14, scale: 3 }),
  warrantyType: varchar('warranty_type', { length: 50 }),
  warrantyMonths: integer('warranty_months'),
  warrantyMileage: integer('warranty_mileage'),
  warrantyPrice: decimal('warranty_price', { precision: 14, scale: 3 }),
  salespersonId: uuid('salesperson_id').references(() => users.id),
  commissionAmount: decimal('commission_amount', { precision: 14, scale: 3 }),
  deliveryDate: date('delivery_date'),
  deliveryNotes: text('delivery_notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  uniqueIndex('vehicle_sale_details_sale_unique').on(table.saleId),
  index('idx_vehicle_sale_details_salesperson').on(table.salespersonId),
  index('idx_vehicle_sale_details_tenant').on(table.tenantId),
  index('idx_vehicle_sale_details_vehicle').on(table.vehicleInventoryId),
])

export const vehicleWarranties = pgTable('vehicle_warranties', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  saleId: uuid('sale_id').notNull().references(() => sales.id),
  vehicleInventoryId: uuid('vehicle_inventory_id').notNull().references(() => vehicleInventory.id),
  warrantyType: varchar('warranty_type', { length: 50 }), // manufacturer, extended, certified_preowned, powertrain
  provider: varchar('provider', { length: 255 }),
  policyNumber: varchar('policy_number', { length: 100 }),
  startDate: date('start_date'),
  endDate: date('end_date'),
  mileageLimit: integer('mileage_limit'),
  coverageDetails: text('coverage_details'),
  price: decimal('price', { precision: 14, scale: 3 }),
  status: varchar('status', { length: 20 }).default('active'), // active, expired, claimed, cancelled
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_vehicle_warranties_sale').on(table.saleId),
  index('idx_vehicle_warranties_status').on(table.tenantId, table.status),
  index('idx_vehicle_warranties_tenant').on(table.tenantId),
  index('idx_vehicle_warranties_vehicle').on(table.vehicleInventoryId),
])

// Dealers in the dealer network
export const dealers = pgTable('dealers', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  name: varchar('name', { length: 255 }).notNull(),
  code: varchar('code', { length: 50 }).notNull(),
  type: varchar('type', { length: 20 }).default('authorized'), // authorized, sub_dealer, agent, franchise
  contactPerson: varchar('contact_person', { length: 255 }),
  email: varchar('email', { length: 255 }),
  phone: varchar('phone', { length: 50 }),
  address: text('address'),
  warehouseId: uuid('warehouse_id').references(() => warehouses.id),
  territory: varchar('territory', { length: 255 }),
  commissionRate: decimal('commission_rate', { precision: 5, scale: 2 }),
  creditLimit: decimal('credit_limit', { precision: 16, scale: 3 }),
  currentBalance: decimal('current_balance', { precision: 16, scale: 3 }).default('0'),
  paymentTermDays: integer('payment_term_days').default(30),
  status: varchar('status', { length: 20 }).default('active'), // active, suspended, inactive
  contractStartDate: date('contract_start_date'),
  contractEndDate: date('contract_end_date'),
  notes: text('notes'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  uniqueIndex('dealers_tenant_code').on(table.tenantId, table.code),
])

// Vehicle imports - CIF and tax tracking for imported vehicles
export const vehicleImports = pgTable('vehicle_imports', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  vehicleInventoryId: uuid('vehicle_inventory_id').references(() => vehicleInventory.id),
  importNo: varchar('import_no', { length: 50 }).notNull(),
  supplierId: uuid('supplier_id').references(() => suppliers.id),
  purchaseOrderId: uuid('purchase_order_id').references(() => purchaseOrders.id),
  // CIF Components
  fobValue: decimal('fob_value', { precision: 16, scale: 3 }),
  freightCost: decimal('freight_cost', { precision: 16, scale: 3 }),
  insuranceCost: decimal('insurance_cost', { precision: 16, scale: 3 }),
  cifValue: decimal('cif_value', { precision: 16, scale: 3 }),
  cifCurrency: varchar('cif_currency', { length: 3 }).default('USD'),
  exchangeRate: decimal('exchange_rate', { precision: 12, scale: 6 }),
  cifValueLocal: decimal('cif_value_local', { precision: 16, scale: 3 }),
  // GCC customs
  customsImportDuty: decimal('customs_import_duty', { precision: 16, scale: 3 }),
  customsImportDutyRate: decimal('customs_import_duty_rate', { precision: 5, scale: 2 }),
  // Legacy Sri Lankan tax columns — kept so existing data is not dropped, not written by new calculations
  surcharge: decimal('surcharge', { precision: 16, scale: 3 }),
  surchargeRate: decimal('surcharge_rate', { precision: 5, scale: 2 }),
  exciseDuty: decimal('excise_duty', { precision: 16, scale: 3 }),
  exciseDutyRate: decimal('excise_duty_rate', { precision: 7, scale: 2 }),
  luxuryTax: decimal('luxury_tax', { precision: 16, scale: 3 }),
  luxuryTaxRate: decimal('luxury_tax_rate', { precision: 5, scale: 2 }),
  vatAmount: decimal('vat_amount', { precision: 16, scale: 3 }),
  vatRate: decimal('vat_rate', { precision: 5, scale: 2 }),
  palCharge: decimal('pal_charge', { precision: 16, scale: 3 }),
  cessFee: decimal('cess_fee', { precision: 16, scale: 3 }),
  totalTaxes: decimal('total_taxes', { precision: 16, scale: 3 }),
  totalLandedCost: decimal('total_landed_cost', { precision: 16, scale: 3 }),
  // Vehicle Identification
  hsCode: varchar('hs_code', { length: 20 }),
  engineCapacityCc: integer('engine_capacity_cc'),
  enginePowerKw: decimal('engine_power_kw', { precision: 8, scale: 2 }),
  importCountry: varchar('import_country', { length: 100 }),
  yearOfManufacture: integer('year_of_manufacture'),
  // Tracking
  billOfLadingNo: varchar('bill_of_lading_no', { length: 100 }),
  lcNo: varchar('lc_no', { length: 100 }),
  customsDeclarationNo: varchar('customs_declaration_no', { length: 100 }),
  portOfEntry: varchar('port_of_entry', { length: 100 }),
  arrivalDate: date('arrival_date'),
  clearanceDate: date('clearance_date'),
  registrationNo: varchar('registration_no', { length: 50 }),
  status: varchar('status', { length: 20 }).default('pending'), // pending, in_transit, at_port, customs_clearing, cleared, registered
  notes: text('notes'),
  additionalCosts: decimal('additional_costs', { precision: 16, scale: 3 }),
  additionalCostsBreakdown: jsonb('additional_costs_breakdown').default([]),
  documents: jsonb('documents').default([]),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  uniqueIndex('vehicle_imports_tenant_no').on(table.tenantId, table.importNo),
])

// Dealer inventory allocations
export const dealerAllocations = pgTable('dealer_allocations', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  dealerId: uuid('dealer_id').notNull().references(() => dealers.id),
  vehicleInventoryId: uuid('vehicle_inventory_id').notNull().references(() => vehicleInventory.id),
  allocatedAt: timestamp('allocated_at').defaultNow().notNull(),
  allocatedBy: uuid('allocated_by').references(() => users.id),
  returnedAt: timestamp('returned_at'),
  returnedBy: uuid('returned_by').references(() => users.id),
  returnReason: text('return_reason'),
  status: varchar('status', { length: 20 }).default('allocated'), // allocated, returned, sold
  stockTransferId: uuid('stock_transfer_id').references(() => stockTransfers.id),
  askingPrice: decimal('asking_price', { precision: 14, scale: 3 }),
  minimumPrice: decimal('minimum_price', { precision: 14, scale: 3 }),
  notes: text('notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

// Vehicle expenses (preparation, transport, registration, etc.)
export const vehicleExpenses = pgTable('vehicle_expenses', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  vehicleInventoryId: uuid('vehicle_inventory_id').notNull().references(() => vehicleInventory.id),
  category: varchar('category', { length: 50 }).notNull(), // preparation, transport, registration, repair, marketing, inspection, storage, other
  description: varchar('description', { length: 255 }),
  amount: decimal('amount', { precision: 14, scale: 3 }).notNull(),
  vendorName: varchar('vendor_name', { length: 255 }),
  supplierId: uuid('supplier_id').references(() => suppliers.id),
  receiptNo: varchar('receipt_no', { length: 100 }),
  expenseDate: date('expense_date'),
  isCapitalized: boolean('is_capitalized').notNull().default(true),
  glPosted: boolean('gl_posted').notNull().default(false),
  journalEntryId: uuid('journal_entry_id').references(() => journalEntries.id),
  notes: text('notes'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

// Dealership inspections (PDI, trade-in, receiving)
export const dealershipInspections = pgTable('dealership_inspections', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  vehicleInventoryId: uuid('vehicle_inventory_id').references(() => vehicleInventory.id),
  type: varchar('type', { length: 20 }).notNull(), // pdi, trade_in, service_check, receiving
  inspectedBy: uuid('inspected_by').references(() => users.id),
  inspectionDate: date('inspection_date'),
  overallRating: varchar('overall_rating', { length: 20 }), // excellent, good, fair, poor
  checklist: jsonb('checklist').default([]),
  photos: jsonb('photos').default([]),
  mileageAtInspection: integer('mileage_at_inspection'),
  notes: text('notes'),
  status: varchar('status', { length: 20 }).default('draft'), // draft, completed
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

// Dealer payments and settlements
export const dealerPayments = pgTable('dealer_payments', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  dealerId: uuid('dealer_id').notNull().references(() => dealers.id),
  paymentNo: varchar('payment_no', { length: 50 }).notNull(),
  type: varchar('type', { length: 20 }).notNull(), // advance, settlement, commission, refund, adjustment
  direction: varchar('direction', { length: 10 }).notNull(), // inbound (dealer->company), outbound (company->dealer)
  amount: decimal('amount', { precision: 16, scale: 3 }).notNull(),
  paymentMethod: varchar('payment_method', { length: 20 }), // cash, bank_transfer, cheque, offset
  referenceNo: varchar('reference_no', { length: 100 }),
  // Linked records
  vehicleInventoryId: uuid('vehicle_inventory_id').references(() => vehicleInventory.id),
  dealerAllocationId: uuid('dealer_allocation_id').references(() => dealerAllocations.id),
  saleId: uuid('sale_id').references(() => sales.id),
  // Balance tracking
  balanceBefore: decimal('balance_before', { precision: 16, scale: 3 }),
  balanceAfter: decimal('balance_after', { precision: 16, scale: 3 }),
  // GL integration
  glPosted: boolean('gl_posted').notNull().default(false),
  journalEntryId: uuid('journal_entry_id').references(() => journalEntries.id),
  // Meta
  paymentDate: date('payment_date'),
  dueDate: date('due_date'),
  status: varchar('status', { length: 20 }).default('pending'), // pending, confirmed, cancelled
  cancellationReason: text('cancellation_reason'),
  cancelledAt: timestamp('cancelled_at'),
  notes: text('notes'),
  createdBy: uuid('created_by').references(() => users.id),
  confirmedBy: uuid('confirmed_by').references(() => users.id),
  confirmedAt: timestamp('confirmed_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  uniqueIndex('dealer_payments_tenant_no').on(table.tenantId, table.paymentNo),
])

// Vehicle documents (centralized document store)
export const vehicleDocuments = pgTable('vehicle_documents', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  // Polymorphic links
  vehicleInventoryId: uuid('vehicle_inventory_id').references(() => vehicleInventory.id),
  vehicleImportId: uuid('vehicle_import_id').references(() => vehicleImports.id),
  dealerId: uuid('dealer_id').references(() => dealers.id),
  // Document info
  documentType: varchar('document_type', { length: 50 }).notNull(), // bill_of_lading, letter_of_credit, customs_declaration, insurance_certificate, registration_certificate, revenue_license, emission_certificate, purchase_invoice, tax_receipt, inspection_report, dealer_contract, dealer_license, warranty_certificate, other
  name: varchar('name', { length: 255 }).notNull(),
  description: text('description'),
  fileUrl: varchar('file_url', { length: 500 }),
  fileType: varchar('file_type', { length: 50 }),
  fileSize: integer('file_size'),
  // Validity tracking
  issueDate: date('issue_date'),
  expiryDate: date('expiry_date'),
  isExpired: boolean('is_expired').notNull().default(false),
  alertBeforeDays: integer('alert_before_days').default(30),
  // Meta
  documentNo: varchar('document_no', { length: 100 }),
  issuedBy: varchar('issued_by', { length: 255 }),
  status: varchar('status', { length: 20 }).default('valid'), // valid, expired, revoked, pending
  uploadedBy: uuid('uploaded_by').references(() => users.id),
  notes: text('notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('vehicle_documents_tenant_dealer').on(table.tenantId, table.dealerId),
  index('vehicle_documents_tenant_expiry').on(table.tenantId, table.expiryDate),
  index('vehicle_documents_tenant_vehicle').on(table.tenantId, table.vehicleInventoryId),
])

// ==================== INVENTORY ====================

export const categories = pgTable('categories', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  name: varchar('name', { length: 255 }).notNull(),
  parentId: uuid('parent_id'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  unique('categories_tenant_id_id_key').on(table.tenantId, table.id),
  uniqueIndex('categories_tenant_name_unique').on(table.tenantId, table.name).where(sql`${table.name} IS NOT NULL AND ${table.name} != ''`),
  index('idx_categories_tenant_id').on(table.tenantId),
])

// Part condition enum for auto parts
export const partConditionEnum = pgEnum('part_condition', ['new', 'refurbished', 'used'])

// What an item in the catalog is: a good the company holds, or a service it
// performs (salon station 4.2). Every row of the table keeps the kind, so a
// sale line, a tax line and a report read the same way for both.
export const itemKindEnum = pgEnum('item_kind', ['product', 'service'])

export const items = pgTable('items', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),

  // Identification
  sku: varchar('sku', { length: 100 }),
  barcode: varchar('barcode', { length: 100 }),
  oemPartNumber: varchar('oem_part_number', { length: 100 }), // Original manufacturer part number
  alternatePartNumbers: jsonb('alternate_part_numbers').$type<string[]>(), // Cross-reference numbers

  // Basic info
  name: varchar('name', { length: 255 }).notNull(),
  description: text('description'),
  categoryId: uuid('category_id').references(() => categories.id),
  brand: varchar('brand', { length: 100 }), // Bosch, Denso, OEM, Generic, etc.
  condition: partConditionEnum('condition').default('new'), // new, refurbished, used

  // Pricing
  costPrice: decimal('cost_price', { precision: 14, scale: 3 }).notNull().default('0'),
  sellingPrice: decimal('selling_price', { precision: 14, scale: 3 }).notNull().default('0'),
  valuationRate: decimal('valuation_rate', { precision: 14, scale: 3 }).notNull().default('0'),
  coreCharge: decimal('core_charge', { precision: 14, scale: 3 }), // Deposit for returnable parts

  // Inventory (stock levels are in warehouseStock table)
  trackStock: boolean('track_stock').notNull().default(true),
  trackBatches: boolean('track_batches').notNull().default(false),
  trackSerialNumbers: boolean('track_serial_numbers').notNull().default(false),
  unit: varchar('unit', { length: 50 }).default('pcs'),
  isWeighable: boolean('is_weighable').notNull().default(false),
  requiresWholeQuantity: boolean('requires_whole_quantity').notNull().default(false),

  // Salon station 4.2: a service is an item the company performs, not a good
  // it holds. Its duration is in minutes and it is never stock-tracked.
  kind: itemKindEnum('kind').notNull().default('product'),
  durationMinutes: integer('duration_minutes'),

  // Supplier
  supplierId: uuid('supplier_id'), // Primary supplier (reference added in relations)
  supplierPartNumber: varchar('supplier_part_number', { length: 100 }), // Supplier's own code
  leadTimeDays: integer('lead_time_days'), // Expected delivery time

  // Physical attributes
  weight: decimal('weight', { precision: 10, scale: 3 }), // Weight in kg for shipping
  dimensions: varchar('dimensions', { length: 50 }), // L x W x H (e.g., "10x5x3 cm")

  // Additional
  warrantyMonths: integer('warranty_months'), // 6, 12, 24 months
  imageUrl: text('image_url'), // Product image
  imageSize: integer('image_size'), // Image file size in bytes (for storage tracking)
  supersededBy: uuid('superseded_by'), // Replacement part when discontinued

  // Restaurant fields
  preparationTime: integer('preparation_time'), // Minutes
  allergens: jsonb('allergens').$type<string[]>(), // e.g. ['gluten', 'dairy', 'nuts']
  calories: integer('calories'),
  isVegetarian: boolean('is_vegetarian').notNull().default(false),
  isVegan: boolean('is_vegan').notNull().default(false),
  isGlutenFree: boolean('is_gluten_free').notNull().default(false),
  spiceLevel: varchar('spice_level', { length: 20 }), // none, mild, medium, hot, extra_hot
  availableFrom: time('available_from'),
  availableTo: time('available_to'),

  // Supermarket fields
  pluCode: varchar('plu_code', { length: 20 }), // Price Look-Up code
  shelfLifeDays: integer('shelf_life_days'),
  storageTemp: varchar('storage_temp', { length: 20 }), // ambient, chilled, frozen
  expiryDate: date('expiry_date'),

  // Tax
  taxInclusive: boolean('tax_inclusive').notNull().default(false), // DEPRECATED: use taxTemplateId instead
  taxTemplateId: uuid('tax_template_id').references(() => taxTemplates.id, { onDelete: 'set null' }),
  // Flags
  isGiftCard: boolean('is_gift_card').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),

  // Timestamps
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_items_is_active').on(table.isActive),
  index('idx_items_tax_template_id').on(table.taxTemplateId).where(sql`${table.taxTemplateId} IS NOT NULL`),
  index('idx_items_tenant_active').on(table.tenantId, table.isActive),
  index('idx_items_tenant_id').on(table.tenantId),
  index('idx_items_track_serial_numbers').on(table.tenantId).where(sql`${table.trackSerialNumbers} = true`),
  // Station 4.4: the target of the composite foreign key of
  // commission_service_overrides. A service of one company can never be named
  // by an override of another company.
  unique('items_tenant_id_id_key').on(table.tenantId, table.id),
  uniqueIndex('items_tenant_barcode_unique').on(table.tenantId, table.barcode).where(sql`${table.barcode} IS NOT NULL AND ${table.barcode} != ''`),
  uniqueIndex('items_tenant_sku_unique').on(table.tenantId, table.sku).where(sql`${table.sku} IS NOT NULL AND ${table.sku} != ''`),
  // A service always states how long it takes and is never stock-tracked; a
  // product never carries a service duration.
  check('items_service_duration', sql`${table.kind} <> 'service' OR (${table.durationMinutes} IS NOT NULL AND ${table.durationMinutes} > 0)`),
  check('items_product_no_duration', sql`${table.kind} = 'service' OR ${table.durationMinutes} IS NULL`),
  check('items_service_no_stock', sql`${table.kind} <> 'service' OR (${table.trackStock} = false AND ${table.trackBatches} = false AND ${table.trackSerialNumbers} = false)`),
])

// ==================== UNITS OF MEASURE (Station 6.1) ====================

/**
 * Shared commercial-line snapshot columns (plan section 1.5). Every line that
 * names a mapping carries all seven columns or none of them.
 */
function uomCommercialSnapshotColumns() {
  return {
    itemUnitId: uuid('item_unit_id'),
    unitCode: varchar('unit_code', { length: 50 }),
    baseUnitCode: varchar('base_unit_code', { length: 50 }),
    conversionFactor: decimal('conversion_factor', { precision: 20, scale: 9 }),
    quantityIncrement: decimal('quantity_increment', { precision: 12, scale: 4 }),
    unitVersion: integer('unit_version'),
    baseQuantity: decimal('base_quantity', { precision: 12, scale: 3 }),
  }
}

function uomReceiptSnapshotColumns() {
  return {
    itemUnitId: uuid('item_unit_id'),
    unitCode: varchar('unit_code', { length: 50 }),
    baseUnitCode: varchar('base_unit_code', { length: 50 }),
    conversionFactor: decimal('conversion_factor', { precision: 20, scale: 9 }),
    quantityIncrement: decimal('quantity_increment', { precision: 12, scale: 4 }),
    unitVersion: integer('unit_version'),
  }
}

export const unitsOfMeasure = pgTable('units_of_measure', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  code: varchar('code', { length: 50 }).notNull(),
  nameEn: varchar('name_en', { length: 100 }).notNull(),
  nameAr: varchar('name_ar', { length: 100 }).notNull(),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique('units_of_measure_tenant_id_id_key').on(table.tenantId, table.id),
  uniqueIndex('units_of_measure_tenant_code_key').on(table.tenantId, sql`lower(btrim(${table.code}))`),
  index('units_of_measure_tenant_active_idx').on(table.tenantId, table.isActive, table.code),
  check('units_of_measure_code_nonblank', sql`btrim(code) <> ''`),
  check('units_of_measure_name_en_nonblank', sql`btrim(name_en) <> ''`),
  check('units_of_measure_name_ar_nonblank', sql`btrim(name_ar) <> ''`),
])

export const itemUnits = pgTable('item_units', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  itemId: uuid('item_id').notNull(),
  unitId: uuid('unit_id').notNull(),
  conversionFactor: decimal('conversion_factor', { precision: 20, scale: 9 }).notNull(),
  quantityIncrement: decimal('quantity_increment', { precision: 12, scale: 4 }).notNull(),
  isBase: boolean('is_base').notNull().default(false),
  allowPurchase: boolean('allow_purchase').notNull(),
  allowSale: boolean('allow_sale').notNull(),
  allowConsumption: boolean('allow_consumption').notNull(),
  isDefaultPurchase: boolean('is_default_purchase').notNull().default(false),
  isDefaultSale: boolean('is_default_sale').notNull().default(false),
  sellingPrice: decimal('selling_price', { precision: 14, scale: 3 }),
  barcode: varchar('barcode', { length: 100 }),
  isActive: boolean('is_active').notNull().default(true),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique('item_units_tenant_id_id_key').on(table.tenantId, table.id),
  unique('item_units_tenant_item_id_id_key').on(table.tenantId, table.itemId, table.id),
  unique('item_units_tenant_item_unit_key').on(table.tenantId, table.itemId, table.unitId),
  uniqueIndex('item_units_active_base_key').on(table.tenantId, table.itemId).where(sql`${table.isBase} AND ${table.isActive}`),
  uniqueIndex('item_units_default_purchase_key').on(table.tenantId, table.itemId).where(sql`${table.isDefaultPurchase} AND ${table.isActive}`),
  uniqueIndex('item_units_default_sale_key').on(table.tenantId, table.itemId).where(sql`${table.isDefaultSale} AND ${table.isActive}`),
  uniqueIndex('item_units_tenant_barcode_key').on(table.tenantId, table.barcode).where(sql`${table.barcode} IS NOT NULL`),
  index('item_units_tenant_unit_idx').on(table.tenantId, table.unitId),
  index('item_units_tenant_item_active_idx').on(table.tenantId, table.itemId, table.isActive),
  foreignKey({ name: 'item_units_item_fk', columns: [table.tenantId, table.itemId], foreignColumns: [items.tenantId, items.id] }).onDelete('cascade'),
  foreignKey({ name: 'item_units_unit_fk', columns: [table.tenantId, table.unitId], foreignColumns: [unitsOfMeasure.tenantId, unitsOfMeasure.id] }),
  check('item_units_base_rule', sql`NOT ${table.isBase} OR (${table.isActive} AND ${table.conversionFactor} = 1)`),
  check('item_units_default_purchase_rule', sql`NOT ${table.isDefaultPurchase} OR (${table.isActive} AND ${table.allowPurchase})`),
  check('item_units_default_sale_rule', sql`NOT ${table.isDefaultSale} OR (${table.isActive} AND ${table.allowSale})`),
  check('item_units_amounts_finite', sql`${table.conversionFactor} > 0 AND ${table.conversionFactor} < 'Infinity'::numeric AND ${table.quantityIncrement} > 0 AND ${table.quantityIncrement} < 'Infinity'::numeric`),
  check('item_units_price_rule', sql`${table.sellingPrice} IS NULL OR (${table.sellingPrice} >= 0 AND ${table.sellingPrice} < 'Infinity'::numeric)`),
  check('item_units_barcode_rule', sql`${table.barcode} IS NULL OR btrim(${table.barcode}) <> ''`),
  check('item_units_version_rule', sql`${table.version} > 0`),
])

export const partCompatibility = pgTable('part_compatibility', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  itemId: uuid('item_id').notNull().references(() => items.id),
  makeId: uuid('make_id').references(() => vehicleMakes.id),
  modelId: uuid('model_id').references(() => vehicleModels.id),
  yearFrom: integer('year_from'),
  yearTo: integer('year_to'),
})

// ==================== SERVICES (Auto Service) ====================

export const serviceTypeGroups = pgTable('service_type_groups', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  name: varchar('name', { length: 255 }).notNull(),
  description: text('description'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

export const serviceTypes = pgTable('service_types', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  groupId: uuid('group_id').references(() => serviceTypeGroups.id),
  name: varchar('name', { length: 255 }).notNull(),
  description: text('description'),
  defaultHours: decimal('default_hours', { precision: 6, scale: 2 }),
  defaultRate: decimal('default_rate', { precision: 14, scale: 3 }),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('idx_service_types_tenant_id').on(table.tenantId),
  uniqueIndex('service_types_tenant_name_unique').on(table.tenantId, table.name).where(sql`${table.name} IS NOT NULL AND ${table.name} != ''`),
])

export const laborGuides = pgTable('labor_guides', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  serviceTypeId: uuid('service_type_id').notNull().references(() => serviceTypes.id),
  makeId: uuid('make_id').references(() => vehicleMakes.id),
  modelId: uuid('model_id').references(() => vehicleModels.id),
  yearFrom: integer('year_from'),
  yearTo: integer('year_to'),
  hours: decimal('hours', { precision: 6, scale: 2 }).notNull(),
})

// ==================== WORK ORDERS (Auto Service) ====================

export const workOrders = pgTable('work_orders', {
  ...orderPolicy(),
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  orderNo: varchar('order_no', { length: 50 }).notNull(),
  customerId: uuid('customer_id').references(() => customers.id),
  vehicleId: uuid('vehicle_id').references(() => vehicles.id),
  warehouseId: uuid('warehouse_id').references(() => warehouses.id), // Inventory warehouse
  // The branch this order belongs to (station 1.8): required after the contract step.
  branchId: uuid('branch_id').notNull(),
  // Denormalized fields for historical accuracy
  customerName: varchar('customer_name', { length: 255 }), // Snapshot at time of creation
  vehiclePlate: varchar('vehicle_plate', { length: 20 }), // Snapshot at time of creation
  vehicleDescription: varchar('vehicle_description', { length: 255 }), // e.g., "2020 Toyota Corolla"
  status: workOrderStatusEnum('status').notNull().default('draft'),
  priority: varchar('priority', { length: 20 }).default('normal'),
  odometerIn: integer('odometer_in'),
  customerComplaint: text('customer_complaint'),
  diagnosis: text('diagnosis'),
  subtotal: decimal('subtotal', { precision: 14, scale: 3 }).notNull().default('0'),
  taxAmount: decimal('tax_amount', { precision: 14, scale: 3 }).notNull().default('0'),
  taxBreakdown: jsonb('tax_breakdown'),
  total: decimal('total', { precision: 14, scale: 3 }).notNull().default('0'),
  saleId: uuid('sale_id'),
  assignedTo: uuid('assigned_to').references(() => users.id),
  assignedToName: varchar('assigned_to_name', { length: 255 }), // Snapshot of technician name
  createdBy: uuid('created_by').references(() => users.id),
  cancellationReason: text('cancellation_reason'),
  cancelledAt: timestamp('cancelled_at'),
  costCenterId: uuid('cost_center_id').references(() => costCenters.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_work_orders_cost_center_id').on(table.costCenterId),
  index('idx_work_orders_customer_id').on(table.customerId),
  index('idx_work_orders_status').on(table.status),
  index('idx_work_orders_tenant_id').on(table.tenantId),
  index('idx_work_orders_tenant_status').on(table.tenantId, table.status, table.createdAt),
  index('idx_work_orders_tenant_branch').on(table.tenantId, table.branchId),
  foreignKey({
    name: 'work_orders_branch_id_branches_tenant_id_id_fk',
    columns: [table.tenantId, table.branchId],
    foreignColumns: [branches.tenantId, branches.id],
  }),
  uniqueIndex('policy_owner_work_orders').on(table.tenantId, table.id),
  index('held_work_orders').on(table.tenantId, table.customerId).where(sql`credit_held > 0::numeric`),
  check('work_orders_policy_cursor_valid', sql`policy_cursor >= 0`),
  check('work_orders_credit_revision_valid', sql`credit_revision >= 0`),
  check('work_orders_credit_held_valid', sql`credit_held >= 0 AND credit_held < 'NaN'::numeric AND (credit_held = 0 OR (customer_id IS NOT NULL AND credit_currency IS NOT NULL)) AND (credit_currency IS NULL OR (credit_currency IN ('KWD', 'BHD', 'OMR', 'SAR', 'AED', 'QAR') AND (credit_currency IN ('KWD', 'BHD', 'OMR') OR credit_held = round(credit_held, 2)) AND status IN ('confirmed', 'in_progress', 'completed') AND sale_id IS NULL))`),
])

export const workOrderServices = pgTable('work_order_services', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  workOrderId: uuid('work_order_id').notNull().references(() => workOrders.id),
  serviceTypeId: uuid('service_type_id').references(() => serviceTypes.id),
  description: text('description'),
  hours: decimal('hours', { precision: 6, scale: 2 }).notNull(),
  rate: decimal('rate', { precision: 14, scale: 3 }).notNull(),
  amount: decimal('amount', { precision: 14, scale: 3 }).notNull(),
  technicianId: uuid('technician_id').references(() => users.id),
})

export const workOrderParts = pgTable('work_order_parts', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  workOrderId: uuid('work_order_id').notNull().references(() => workOrders.id),
  itemId: uuid('item_id').notNull().references(() => items.id),
  quantity: decimal('quantity', { precision: 12, scale: 3 }).notNull(),
  unitPrice: decimal('unit_price', { precision: 14, scale: 3 }).notNull(),
  discount: decimal('discount', { precision: 14, scale: 3 }).notNull().default('0'),
  total: decimal('total', { precision: 14, scale: 3 }).notNull(),
  coreCharge: decimal('core_charge', { precision: 14, scale: 3 }),
})

// Work Order Assignment History - tracks technician assignments
export const workOrderAssignmentHistory = pgTable('work_order_assignment_history', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  workOrderId: uuid('work_order_id').notNull().references(() => workOrders.id),
  assignedTo: uuid('assigned_to').references(() => users.id),
  previousAssignedTo: uuid('previous_assigned_to').references(() => users.id),
  // Denormalized for history preservation
  assignedToName: varchar('assigned_to_name', { length: 255 }),
  previousAssignedToName: varchar('previous_assigned_to_name', { length: 255 }),
  changedBy: uuid('changed_by').references(() => users.id),
  changedByName: varchar('changed_by_name', { length: 255 }),
  reason: text('reason'),
  changedAt: timestamp('changed_at').defaultNow().notNull(),
})

export const coreReturns = pgTable('core_returns', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  workOrderId: uuid('work_order_id').references(() => workOrders.id),
  itemId: uuid('item_id').notNull().references(() => items.id),
  customerId: uuid('customer_id').references(() => customers.id),
  depositAmount: decimal('deposit_amount', { precision: 14, scale: 3 }).notNull(),
  status: coreReturnStatusEnum('status').notNull().default('pending'),
  returnedAt: timestamp('returned_at'),
  cancellationReason: text('cancellation_reason'),
  cancelledAt: timestamp('cancelled_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

// ==================== VEHICLE INSPECTIONS ====================

// Inspection Templates (checklist templates per vehicle type)
export const inspectionTemplates = pgTable('inspection_templates', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').references(() => tenants.id), // null = system default
  vehicleTypeId: uuid('vehicle_type_id').references(() => vehicleTypes.id),
  name: varchar('name', { length: 255 }).notNull(),
  description: text('description'),
  inspectionType: inspectionTypeEnum('inspection_type').notNull().default('check_in'),
  isDefault: boolean('is_default').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

// Inspection Categories (checklist categories like Exterior, Mechanical, etc.)
export const inspectionCategories = pgTable('inspection_categories', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').references(() => tenants.id),
  templateId: uuid('template_id').notNull().references(() => inspectionTemplates.id, { onDelete: 'cascade' }),
  name: varchar('name', { length: 255 }).notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
}, (table) => [
  index('idx_inspection_categories_tenant_id').on(table.tenantId),
])

// Inspection Checklist Items
export const inspectionChecklistItems = pgTable('inspection_checklist_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').references(() => tenants.id),
  categoryId: uuid('category_id').notNull().references(() => inspectionCategories.id, { onDelete: 'cascade' }),
  itemName: varchar('item_name', { length: 255 }).notNull(),
  itemType: checklistItemTypeEnum('item_type').notNull().default('checkbox'),
  options: jsonb('options').default('[]'), // for select type
  isRequired: boolean('is_required').notNull().default(false),
  sortOrder: integer('sort_order').notNull().default(0),
}, (table) => [
  index('idx_inspection_checklist_items_tenant_id').on(table.tenantId),
])

// Vehicle Inspections (inspection records linked to work orders)
export const vehicleInspections = pgTable('vehicle_inspections', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  workOrderId: uuid('work_order_id').notNull().references(() => workOrders.id),
  vehicleId: uuid('vehicle_id').notNull().references(() => vehicles.id),
  templateId: uuid('template_id').references(() => inspectionTemplates.id),
  inspectionType: inspectionTypeEnum('inspection_type').notNull().default('check_in'),
  status: inspectionStatusEnum('status').notNull().default('draft'),
  fuelLevel: integer('fuel_level'), // 0-100
  odometerReading: integer('odometer_reading'),
  inspectedBy: uuid('inspected_by').references(() => users.id),
  startedAt: timestamp('started_at').defaultNow().notNull(),
  completedAt: timestamp('completed_at'),
  customerSignature: text('customer_signature'), // base64 encoded
  notes: text('notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

// Inspection Responses (checklist item responses)
export const inspectionResponses = pgTable('inspection_responses', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  inspectionId: uuid('inspection_id').notNull().references(() => vehicleInspections.id, { onDelete: 'cascade' }),
  checklistItemId: uuid('checklist_item_id').notNull().references(() => inspectionChecklistItems.id),
  response: checklistResponseEnum('response'), // ok, concern, fail, na
  value: text('value'), // for text/number types
  notes: text('notes'),
}, (table) => [
  index('idx_inspection_responses_tenant_id').on(table.tenantId),
])

// Inspection Damage Marks (damage markings on diagram)
export const inspectionDamageMarks = pgTable('inspection_damage_marks', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  inspectionId: uuid('inspection_id').notNull().references(() => vehicleInspections.id, { onDelete: 'cascade' }),
  diagramViewId: uuid('diagram_view_id').references(() => vehicleTypeDiagramViews.id),
  positionX: decimal('position_x', { precision: 6, scale: 2 }).notNull(), // percentage 0-100
  positionY: decimal('position_y', { precision: 6, scale: 2 }).notNull(), // percentage 0-100
  damageType: damageTypeEnum('damage_type').notNull(),
  severity: damageSeverityEnum('severity').notNull().default('minor'),
  description: text('description'),
  isPreExisting: boolean('is_pre_existing').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('idx_inspection_damage_marks_tenant_id').on(table.tenantId),
])

// Inspection Photos
export const inspectionPhotos = pgTable('inspection_photos', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  inspectionId: uuid('inspection_id').notNull().references(() => vehicleInspections.id, { onDelete: 'cascade' }),
  damageMarkId: uuid('damage_mark_id').references(() => inspectionDamageMarks.id, { onDelete: 'set null' }),
  responseId: uuid('response_id').references(() => inspectionResponses.id, { onDelete: 'set null' }),
  photoUrl: varchar('photo_url', { length: 500 }).notNull(),
  // Station 1.9c.iv (review round 2, finding 6): the private copy of the object
  // of a photo written before the unified `files` table. Such a photo has no
  // row of its own, so the copy script records the private object here and the
  // protected route reads it after the public original was purged.
  privatePhotoUrl: text('private_photo_url'),
  // Station 1.9c.iv (review round 3, finding 4): the moment the copy script
  // verified the private copy of the object of the photo. A photo has no
  // `updated_at` of its own, so the log of the copies used to be rebuilt from
  // `created_at` and a photo older than the grace period became eligible for
  // the purge right after the rebuild. A photo without a date is never old
  // enough.
  privateCopiedAt: timestamp('private_copied_at'),
  caption: text('caption'),
  fileId: uuid('file_id').references(() => files.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('idx_inspection_photos_tenant_id').on(table.tenantId),
])

// ==================== APPOINTMENTS ====================

export const appointments = pgTable('appointments', {
  ...sourcePolicy(),
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  customerId: uuid('customer_id').references(() => customers.id),
  vehicleId: uuid('vehicle_id').references(() => vehicles.id),
  serviceTypeId: uuid('service_type_id').references(() => serviceTypes.id),
  // Denormalized fields for historical accuracy
  customerName: varchar('customer_name', { length: 255 }), // Snapshot at time of creation
  vehiclePlate: varchar('vehicle_plate', { length: 20 }), // Snapshot at time of creation
  vehicleDescription: varchar('vehicle_description', { length: 255 }), // e.g., "2020 Toyota Corolla"
  serviceName: varchar('service_name', { length: 255 }), // Snapshot of service type name
  scheduledDate: date('scheduled_date').notNull(),
  scheduledTime: time('scheduled_time').notNull(),
  durationMinutes: integer('duration_minutes').default(60),
  status: appointmentStatusEnum('status').notNull().default('scheduled'),
  notes: text('notes'),
  workOrderId: uuid('work_order_id').references(() => workOrders.id),
  // The branch this appointment belongs to (station 1.8): required after the contract step.
  branchId: uuid('branch_id').notNull(),
  cancellationReason: text('cancellation_reason'),
  cancelledAt: timestamp('cancelled_at'),
  // A17: Recurring appointment fields
  recurrencePattern: recurrencePatternEnum('recurrence_pattern').default('none'),
  recurrenceEndDate: date('recurrence_end_date'),
  parentAppointmentId: uuid('parent_appointment_id'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_appointments_status').on(table.status),
  index('idx_appointments_tenant_date').on(table.tenantId, table.scheduledDate),
  index('idx_appointments_tenant_id').on(table.tenantId),
  index('idx_appointments_tenant_branch').on(table.tenantId, table.branchId),
  foreignKey({
    name: 'appointments_branch_id_branches_tenant_id_id_fk',
    columns: [table.tenantId, table.branchId],
    foreignColumns: [branches.tenantId, branches.id],
  }),
  uniqueIndex('policy_owner_appointments').on(table.tenantId, table.id),
  check('appointments_policy_cursor_valid', sql`policy_cursor >= 0`),
  check('appointments_policy_revision_valid', sql`policy_revision >= 0`),
])

// ==================== INSURANCE ESTIMATES (Auto Service) ====================

export const insuranceCompanies = pgTable('insurance_companies', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  name: varchar('name', { length: 255 }).notNull(),
  shortName: varchar('short_name', { length: 50 }),
  phone: varchar('phone', { length: 50 }),
  email: varchar('email', { length: 255 }),
  claimHotline: varchar('claim_hotline', { length: 50 }),
  isPartnerGarage: boolean('is_partner_garage').notNull().default(false),
  estimateThreshold: decimal('estimate_threshold', { precision: 14, scale: 3 }),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

export const insuranceAssessors = pgTable('insurance_assessors', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  insuranceCompanyId: uuid('insurance_company_id').references(() => insuranceCompanies.id),
  name: varchar('name', { length: 255 }).notNull(),
  phone: varchar('phone', { length: 50 }),
  email: varchar('email', { length: 255 }),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

export const insuranceEstimates = pgTable('insurance_estimates', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  estimateNo: varchar('estimate_no', { length: 50 }).notNull(),
  estimateType: estimateTypeEnum('estimate_type').notNull().default('insurance'),
  customerId: uuid('customer_id').references(() => customers.id),
  vehicleId: uuid('vehicle_id').references(() => vehicles.id),
  warehouseId: uuid('warehouse_id').references(() => warehouses.id), // Inventory warehouse
  insuranceCompanyId: uuid('insurance_company_id').references(() => insuranceCompanies.id),
  policyNumber: varchar('policy_number', { length: 100 }),
  claimNumber: varchar('claim_number', { length: 100 }),
  assessorId: uuid('assessor_id').references(() => insuranceAssessors.id),
  assessorName: varchar('assessor_name', { length: 255 }),
  assessorPhone: varchar('assessor_phone', { length: 50 }),
  assessorEmail: varchar('assessor_email', { length: 255 }),
  incidentDate: date('incident_date'),
  incidentDescription: text('incident_description'),
  odometerIn: integer('odometer_in'),
  status: insuranceEstimateStatusEnum('status').notNull().default('draft'),
  revisionNumber: integer('revision_number').notNull().default(1),
  originalSubtotal: decimal('original_subtotal', { precision: 14, scale: 3 }).notNull().default('0'),
  originalTaxAmount: decimal('original_tax_amount', { precision: 14, scale: 3 }).notNull().default('0'),
  originalTotal: decimal('original_total', { precision: 14, scale: 3 }).notNull().default('0'),
  approvedSubtotal: decimal('approved_subtotal', { precision: 14, scale: 3 }).notNull().default('0'),
  approvedTaxAmount: decimal('approved_tax_amount', { precision: 14, scale: 3 }).notNull().default('0'),
  approvedTotal: decimal('approved_total', { precision: 14, scale: 3 }).notNull().default('0'),
  taxBreakdown: jsonb('tax_breakdown'),
  taxTemplateId: uuid('tax_template_id').references(() => taxTemplates.id, { onDelete: 'set null' }),
  insuranceRemarks: text('insurance_remarks'),
  reviewedAt: timestamp('reviewed_at'),
  workOrderId: uuid('work_order_id').references(() => workOrders.id),
  workOrderIds: uuid('work_order_ids').array().default([]), // Track multiple partial conversions (AEW-3)
  createdBy: uuid('created_by').references(() => users.id),
  submittedBy: uuid('submitted_by').references(() => users.id),
  submittedAt: timestamp('submitted_at'),
  cancellationReason: text('cancellation_reason'),
  cancelledAt: timestamp('cancelled_at'),
  holdStock: boolean('hold_stock').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_insurance_estimates_status').on(table.status),
  index('idx_insurance_estimates_tax_template_id').on(table.taxTemplateId).where(sql`${table.taxTemplateId} IS NOT NULL`),
  index('idx_insurance_estimates_tenant_id').on(table.tenantId),
  index('idx_insurance_estimates_tenant_status').on(table.tenantId, table.status, table.createdAt),
  index('idx_insurance_estimates_work_order_ids').using('gin', table.workOrderIds),
])

export const insuranceEstimateItems = pgTable('insurance_estimate_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  estimateId: uuid('estimate_id').notNull().references(() => insuranceEstimates.id),
  itemType: estimateItemTypeEnum('item_type').notNull(),
  // For services
  serviceTypeId: uuid('service_type_id').references(() => serviceTypes.id),
  description: text('description'),
  hours: decimal('hours', { precision: 6, scale: 2 }),
  rate: decimal('rate', { precision: 14, scale: 3 }),
  // For parts
  itemId: uuid('item_id').references(() => items.id),
  partName: varchar('part_name', { length: 255 }),
  quantity: decimal('quantity', { precision: 12, scale: 3 }),
  unitPrice: decimal('unit_price', { precision: 14, scale: 3 }),
  // Amounts
  originalAmount: decimal('original_amount', { precision: 14, scale: 3 }).notNull(),
  approvedAmount: decimal('approved_amount', { precision: 14, scale: 3 }),
  // Status
  status: estimateItemStatusEnum('status').notNull().default('pending'),
  rejectionReason: text('rejection_reason'),
  assessorNotes: text('assessor_notes'),
  // Conversion tracking
  convertedToWorkOrderId: uuid('converted_to_work_order_id').references(() => workOrders.id),
  conversionSkippedReason: text('conversion_skipped_reason'), // e.g., "Insufficient stock (need: 4, available: 0)"
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

export const insuranceEstimateRevisions = pgTable('insurance_estimate_revisions', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  estimateId: uuid('estimate_id').notNull().references(() => insuranceEstimates.id),
  revisionNumber: integer('revision_number').notNull(),
  estimateSnapshot: jsonb('estimate_snapshot').notNull(),
  itemsSnapshot: jsonb('items_snapshot').notNull(),
  changeReason: text('change_reason'),
  changedBy: uuid('changed_by').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('insurance_estimate_revisions_estimate_id_idx').on(table.estimateId),
])

// X4: Activity Logs
export const activityLogs = pgTable('activity_logs', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  userId: uuid('user_id').references(() => users.id),
  action: activityActionEnum('action').notNull(),
  entityType: varchar('entity_type', { length: 50 }).notNull(), // e.g., 'work_order', 'estimate', 'customer'
  entityId: uuid('entity_id'),
  entityName: varchar('entity_name', { length: 255 }), // Human-readable name/number
  description: text('description'),
  metadata: jsonb('metadata'), // Additional context
  ipAddress: varchar('ip_address', { length: 45 }),
  userAgent: text('user_agent'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('activity_logs_created_at_idx').on(table.createdAt.desc().nullsFirst()),
  index('activity_logs_entity_idx').on(table.entityType, table.entityId),
  index('activity_logs_attempt_key_idx').on(table.tenantId, sql`(metadata ->> 'attemptKey')`)
    .where(sql`metadata ? 'attemptKey'`),
  index('activity_logs_tenant_id_idx').on(table.tenantId),
  index('idx_activity_logs_tenant_created').on(table.tenantId, table.createdAt),
  index('idx_activity_logs_user_id').on(table.userId),
])

// X5: Document comments — threaded comments on any document type
export const documentComments = pgTable('document_comments', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  documentType: varchar('document_type', { length: 50 }).notNull(), // purchase_order, purchase, sales_order, work_order, etc.
  documentId: uuid('document_id').notNull(),
  userId: uuid('user_id').notNull().references(() => users.id),
  content: text('content').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_document_comments_document').on(table.documentType, table.documentId),
  index('idx_document_comments_tenant').on(table.tenantId),
  index('idx_document_comments_user').on(table.userId),
])

// E25: Estimate templates
export const estimateTemplates = pgTable('estimate_templates', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  name: varchar('name', { length: 255 }).notNull(),
  description: text('description'),
  itemsTemplate: jsonb('items_template').notNull().default('[]'), // Array of template items
  isActive: boolean('is_active').notNull().default(true),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

// E23: Photo attachments for estimates
export const insuranceEstimateAttachments = pgTable('insurance_estimate_attachments', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  estimateId: uuid('estimate_id').notNull(),
  fileName: varchar('file_name', { length: 255 }).notNull(),
  fileType: varchar('file_type', { length: 100 }).notNull(), // e.g., 'image/jpeg', 'image/png'
  fileSize: integer('file_size').notNull(), // Size in bytes
  filePath: text('file_path').notNull(), // Storage path
  fileHash: varchar('file_hash', { length: 64 }), // SHA-256 hash for duplicate detection
  category: varchar('category', { length: 50 }), // e.g., 'damage', 'document', 'before', 'after'
  description: text('description'),
  uploadedBy: uuid('uploaded_by').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  foreignKey({
    name: 'insurance_estimate_attachments_estimate_id_insurance_estimates_',
    columns: [table.estimateId],
    foreignColumns: [insuranceEstimates.id],
  }).onDelete('cascade'),
  index('insurance_estimate_attachments_estimate_id_idx').on(table.estimateId),
])

// ==================== SALES ====================

export const sales = pgTable('sales', {
  restaurantBillPartId: uuid('restaurant_bill_part_id'),
  restaurantPartNo: integer('restaurant_part_no'),
  restaurantPartCount: integer('restaurant_part_count'),
  restaurantPartMode: text('restaurant_part_mode'),
  restaurantAllocatedTotal: decimal('restaurant_allocated_total', { precision: 14, scale: 3 }),
  restaurantAllocatedTip: decimal('restaurant_allocated_tip', { precision: 14, scale: 3 }),
  restaurantAddedTip: decimal('restaurant_added_tip', { precision: 14, scale: 3 }),
  restaurantLoyaltyReduction: decimal('restaurant_loyalty_reduction', { precision: 14, scale: 3 }),
  deliveryFeeCharged: decimal('delivery_fee_charged', { precision: 14, scale: 3 }),
  restaurantReceiptEvidence: jsonb('restaurant_receipt_evidence'),
  offlineReceiptNo: varchar('offline_receipt_no', { length: 64 }),
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  invoiceNo: varchar('invoice_no', { length: 50 }).notNull(),
  workOrderId: uuid('work_order_id').references(() => workOrders.id),
  customerId: uuid('customer_id').references(() => customers.id),
  vehicleId: uuid('vehicle_id').references(() => vehicles.id), // Track which vehicle the sale is for
  warehouseId: uuid('warehouse_id').references(() => warehouses.id), // Inventory warehouse
  // The branch this sale happened at (station 1.8): required after the contract step.
  branchId: uuid('branch_id').notNull(),
  // The branch of the invoice a return was made against (station 1.8).
  originalBranchId: uuid('original_branch_id'),
  // POS Shift link
  posOpeningEntryId: uuid('pos_opening_entry_id').references(() => posOpeningEntries.id),
  // Denormalized fields for historical accuracy
  customerName: varchar('customer_name', { length: 255 }), // Snapshot at time of sale
  vehiclePlate: varchar('vehicle_plate', { length: 20 }), // Snapshot at time of sale
  vehicleDescription: varchar('vehicle_description', { length: 255 }), // e.g., "2020 Toyota Corolla"
  subtotal: decimal('subtotal', { precision: 14, scale: 3 }).notNull().default('0'),
  discountAmount: decimal('discount_amount', { precision: 14, scale: 3 }).notNull().default('0'),
  discountType: discountTypeEnum('discount_type'),
  discountReason: text('discount_reason'),
  taxAmount: decimal('tax_amount', { precision: 14, scale: 3 }).notNull().default('0'),
  taxBreakdown: jsonb('tax_breakdown'),
  total: decimal('total', { precision: 14, scale: 3 }).notNull().default('0'),
  // The tip this invoice charged. It is NULL when the invoice records no tip:
  // an invoice written before the rule existed, or an invoice of a path that
  // has no tip at all. The money of an invoice never replaces it.
  tipAmount: decimal('tip_amount', { precision: 14, scale: 3 }),
  paidAmount: decimal('paid_amount', { precision: 14, scale: 3 }).notNull().default('0'),
  paymentMethod: paymentMethodEnum('payment_method'),
  // Station 3.4 (D2): the cash the cashier handed over and the change he gave
  // back. They are for audit and printing only: the cash payment row stays
  // gross and the shift engine keeps deriving the change the way it always did.
  cashTendered: decimal('cash_tendered', { precision: 14, scale: 3 }),
  changeAmount: decimal('change_amount', { precision: 14, scale: 3 }),
  paymentTermsTemplateId: uuid('payment_terms_template_id'), // FK to paymentTermsTemplates
  status: saleStatusEnum('status').notNull().default('pending'),
  isReturn: boolean('is_return').notNull().default(false),
  returnAgainst: uuid('return_against'),
  notes: text('notes'),
  voidReason: text('void_reason'),
  voidedAt: timestamp('voided_at'),
  restaurantOrderId: uuid('restaurant_order_id'),
  restaurantOrderNo: varchar('restaurant_order_no', { length: 50 }),
  restaurantOrderType: orderTypeEnum('restaurant_order_type'),
  restaurantTableName: varchar('restaurant_table_name', { length: 50 }),
  restaurantServerName: text('restaurant_server_name'),
  salesOrderId: uuid('sales_order_id'), // References sales_orders.id (no FK to avoid circular dep, added after table defined)
  createdBy: uuid('created_by').references(() => users.id),
  costCenterId: uuid('cost_center_id').references(() => costCenters.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  // Station 4.5 (section 2.2): the side of the fence the invoice was written
  // on, the writer that wrote it and who owns its commission. Epoch 0 is the
  // historical side and carries no ownership; epoch 1 is the live side and
  // always carries a known writer and a classified owner.
  salonPostingEpoch: smallint('salon_posting_epoch').notNull().default(0),
  salonPostingWriter: text('salon_posting_writer'),
  salonCommissionOwner: text('salon_commission_owner'),
  servicePolicyRevision: bigint('service_policy_revision', { mode: 'number' }),
  serviceRateBps: integer('service_rate_bps'),
  serviceBase: decimal('service_base', { precision: 14, scale: 3 }),
  serviceAmount: decimal('service_amount', { precision: 14, scale: 3 }),
  serviceRemovalId: uuid('service_removal_id'),
  servicePostingException: varchar('service_posting_exception', { length: 64 }),
  servicePostingEvidenceStatus: varchar('service_posting_evidence_status', { length: 32 }),
  serviceReturnPostingBasis: varchar('service_return_posting_basis', { length: 32 }),
  // Station 5.8 (023): the delivery platform that owns the invoice. It is NULL
  // on every ordinary invoice. A set marker makes the invoice a platform sale:
  // the platform collects from the customer and the restaurant never tenders it.
  deliveryPlatformId: uuid('delivery_platform_id'),
  // Station 5.8 (023): the kind of source of the invoice, computed from the
  // marker: true for a platform invoice and false for an ordinary one. It is on
  // both sides of the links that keep an invoice with a kind of its own.
  platformSource: boolean('platform_source').notNull().generatedAlwaysAs((): SQL => sql`delivery_platform_id IS NOT NULL`),
}, (table) => [
  check('offline_sale_format', sql`offline_receipt_no IS NULL OR offline_receipt_no ~ '^OFF-[A-F0-9]{8}-[0-9]{8,}$'`),
  uniqueIndex('offline_sale_receipt').on(table.tenantId, table.offlineReceiptNo).where(sql`offline_receipt_no IS NOT NULL`),
  uniqueIndex('offline_cash_invoice').on(table.tenantId, table.branchId, table.restaurantOrderId, table.id),
  uniqueIndex('offline_cash_association').on(table.tenantId, table.id, table.offlineReceiptNo),
  foreignKey({
    name: 'sales_restaurant_order_id_fkey',
    columns: [table.tenantId, table.restaurantOrderId],
    foreignColumns: [restaurantOrders.tenantId, restaurantOrders.id],
  }),
  index('idx_sales_cost_center_id').on(table.costCenterId),
  index('idx_sales_customer_id').on(table.customerId),
  index('idx_sales_opening_entry').on(table.posOpeningEntryId),
  uniqueIndex('sale_split_original').on(table.tenantId, table.restaurantBillPartId)
    .where(sql`${table.restaurantBillPartId} IS NOT NULL AND (NOT ${table.isReturn})`),
  uniqueIndex('sale_live_order').on(table.tenantId, table.restaurantOrderId)
    .where(sql`${table.restaurantOrderId} IS NOT NULL AND ${table.restaurantBillPartId} IS NULL AND ${table.status} <> 'void'::sale_status AND (NOT ${table.isReturn})`),
  check('sales_restaurant_allocated_total_check', sql`restaurant_allocated_total >= 0 AND restaurant_allocated_total < 'Infinity'::numeric`),
  check('sales_restaurant_allocated_tip_check', sql`restaurant_allocated_tip >= 0 AND restaurant_allocated_tip < 'Infinity'::numeric`),
  check('sales_restaurant_added_tip_check', sql`restaurant_added_tip >= 0 AND restaurant_added_tip < 'Infinity'::numeric`),
  foreignKey({ name: 'split_sale_part', columns: [table.tenantId, table.branchId, table.restaurantOrderId, table.restaurantBillPartId],
    foreignColumns: [restaurantBillParts.tenantId, restaurantBillParts.branchId, restaurantBillParts.orderId, restaurantBillParts.id] }),
  foreignKey({ name: 'split_return_invoice', columns: [table.tenantId, table.branchId, table.returnAgainst, table.restaurantOrderId, table.restaurantBillPartId],
    foreignColumns: [table.tenantId, table.branchId, table.id, table.restaurantOrderId, table.restaurantBillPartId] }),
  check('sales_restaurant_loyalty_reduction_check', sql`restaurant_loyalty_reduction >= 0 AND restaurant_loyalty_reduction < 'Infinity'::numeric`),
  check('sales_check', sql`CASE WHEN restaurant_bill_part_id IS NULL THEN num_nonnulls(restaurant_part_no,restaurant_part_count,restaurant_part_mode,restaurant_allocated_total, restaurant_allocated_tip,restaurant_added_tip,restaurant_loyalty_reduction,restaurant_receipt_evidence)=0 ELSE restaurant_order_id IS NOT NULL AND (status<>'void' OR (NOT is_return AND restaurant_order_type IS NOT DISTINCT FROM 'delivery')) AND is_return=(return_against IS NOT NULL) AND (is_return OR (num_nonnulls(restaurant_part_no,restaurant_part_count,restaurant_part_mode, restaurant_allocated_total,restaurant_allocated_tip,restaurant_added_tip,restaurant_loyalty_reduction,restaurant_receipt_evidence)=8 AND restaurant_part_no>0 AND restaurant_part_count>0 AND restaurant_part_mode IN ('item','equal','remaining'))) END`),
  unique('split_invoice_key').on(table.tenantId, table.branchId, table.id, table.restaurantOrderId, table.restaurantBillPartId),
  index('sale_split_order').on(table.tenantId, table.branchId, table.restaurantOrderId, table.restaurantBillPartId),
  index('idx_sales_restaurant_order_id').on(table.restaurantOrderId),
  index('idx_sales_sales_order').on(table.salesOrderId),
  index('idx_sales_status').on(table.status),
  index('idx_sales_tenant_customer').on(table.tenantId, table.customerId, table.createdAt),
  index('idx_sales_tenant_id').on(table.tenantId),
  index('idx_sales_tenant_status_created').on(table.tenantId, table.status, table.createdAt),
  // One invoice number per tenant (station 1.10): the counter allocates it, the index enforces it.
  uniqueIndex('sales_tenant_invoice_no_uidx').on(table.tenantId, table.invoiceNo),
  // The branch stamp of the sale (station 1.8): the tenant is on both sides.
  unique('sales_tenant_id_id_key').on(table.tenantId, table.id),
  unique('sales_tenant_id_branch_id_id_key').on(table.tenantId, table.branchId, table.id),
  foreignKey({
    name: 'sales_branch_id_branches_tenant_id_id_fk',
    columns: [table.tenantId, table.branchId],
    foreignColumns: [branches.tenantId, branches.id],
  }),
  foreignKey({
    name: 'sales_original_branch_id_branches_tenant_id_id_fk',
    columns: [table.tenantId, table.originalBranchId],
    foreignColumns: [branches.tenantId, branches.id],
  }),
  // The sale sits on the branch of the shift it was posted in.
  foreignKey({
    name: 'sales_tenant_id_branch_id_pos_opening_entry_id_fkey',
    columns: [table.tenantId, table.branchId, table.posOpeningEntryId],
    foreignColumns: [posOpeningEntries.tenantId, posOpeningEntries.branchId, posOpeningEntries.id],
  }),
  // The origin branch of a return names the branch of the invoice it was made against.
  foreignKey({
    name: 'sales_tenant_id_original_branch_id_return_against_fkey',
    columns: [table.tenantId, table.originalBranchId, table.returnAgainst],
    foreignColumns: [table.tenantId, table.branchId, table.id],
  }),
  foreignKey({
    name: 'sales_tenant_id_return_against_fkey',
    columns: [table.tenantId, table.returnAgainst],
    foreignColumns: [table.tenantId, table.id],
  }),
  // The origin branch and the origin invoice belong together.
  check(
    'sales_origin_branch_and_return_together_check',
    sql`(${table.originalBranchId} IS NULL) = (${table.returnAgainst} IS NULL)`
  ),
  index('idx_sales_tenant_branch_created').on(table.tenantId, table.branchId, table.createdAt),
  // Station 4.5: the target of the foreign key of the ledger that names the
  // invoice a return was made against.
  uniqueIndex('sc_return_sale_origin_uq').on(table.tenantId, table.id, table.returnAgainst),
  // Station 4.5: the epoch and the ownership of an invoice agree with each
  // other; the live classifier of the database enforces the same rule.
  check(
    'sc_sale_epoch_ck',
    sql`(${table.salonPostingEpoch} = 0 AND ${table.salonPostingWriter} IS NULL
         AND ${table.salonCommissionOwner} IS NULL)
        OR
        (${table.salonPostingEpoch} = 1
         AND ${table.salonPostingWriter} IS NOT NULL
         AND ${table.salonCommissionOwner} IS NOT NULL
         AND ${table.salonCommissionOwner} IN ('salon_v1', 'legacy', 'outside'))`
  ),
  // Station 4.5: the reads of the ownership guard (the invoices of a company
  // on one side of the fence, and the invoices of a work order).
  index('sc_sale_owner_idx').on(table.tenantId, table.salonPostingEpoch, table.salonCommissionOwner),
  index('sc_sale_work_order_idx')
    .on(table.tenantId, table.workOrderId)
    .where(sql`${table.workOrderId} IS NOT NULL`),
  check('sales_service_amounts_check', sql`(service_rate_bps IS NULL OR service_rate_bps BETWEEN 0 AND 10000) AND (service_policy_revision IS NULL OR service_policy_revision >= 0) AND (service_base IS NULL OR (service_base >= 0 AND service_base < 'Infinity'::numeric)) AND (service_amount IS NULL OR (service_amount >= 0 AND service_amount < 'Infinity'::numeric))`),
  check('sales_service_posting_exception_check', sql`(service_return_posting_basis IS NULL OR service_return_posting_basis IN ('original_posting','current_income_mapping','posting_disabled')) AND ((service_posting_exception IS NULL AND service_posting_evidence_status IS NULL) OR (service_posting_exception IS NOT NULL AND service_posting_evidence_status IS NOT NULL AND service_return_posting_basis IS NOT NULL AND service_posting_exception = 'SERVICE_CHARGE_ORIGINAL_POSTING_MISSING' AND service_posting_evidence_status IN ('missing','unusable') AND service_return_posting_basis IN ('current_income_mapping','posting_disabled') AND is_return))`),
  // Station 5.8 (023): the platform of the invoice. The tenant is on both sides.
  foreignKey({ name: 'sales_delivery_platform_fk', columns: [table.tenantId, table.deliveryPlatformId],
    foreignColumns: [restaurantDeliveryPlatforms.tenantId, restaurantDeliveryPlatforms.id] }),
  // Station 5.8 (023): one live platform invoice per order. A return against it
  // is the only other invoice of that order that carries the marker.
  uniqueIndex('sales_platform_order_once_uidx').on(table.tenantId, table.restaurantOrderId)
    .where(sql`delivery_platform_id IS NOT NULL AND is_return = false`),
  index('sales_tenant_branch_platform_created_idx').on(table.tenantId, table.branchId, table.deliveryPlatformId, table.createdAt)
    .where(sql`delivery_platform_id IS NOT NULL`),
  // Station 5.8 (023): the target of the links of the source kind. The tenant
  // is on both sides of every link, and so is the kind of source.
  unique('sales_tenant_id_platform_source_key').on(table.tenantId, table.id, table.platformSource),
  // An invoice belongs to an order of its own kind, and a return comes from an
  // invoice of its own kind. The first link is deferred by the migration, like
  // the link of the order it completes.
  foreignKey({ name: 'sales_order_platform_source_fk', columns: [table.tenantId, table.restaurantOrderId, table.platformSource],
    foreignColumns: [restaurantOrders.tenantId, restaurantOrders.id, restaurantOrders.platformSource] }),
  foreignKey({ name: 'sales_return_platform_source_fk', columns: [table.tenantId, table.returnAgainst, table.platformSource],
    foreignColumns: [table.tenantId, table.id, table.platformSource] }),
  // Station 5.8 (023): a platform invoice belongs to a delivery order of its
  // branch. The platform collected it: no tender, no customer, no part of a
  // split, no charge of the restaurant. A live one is fully paid by the
  // platform collection, a return names the invoice it comes from.
  check('sales_platform_marker_check', sql`delivery_platform_id IS NULL OR (restaurant_order_id IS NOT NULL AND restaurant_order_type IS NOT NULL AND restaurant_order_type = 'delivery'::order_type AND payment_method IS NULL AND customer_id IS NULL AND restaurant_bill_part_id IS NULL AND restaurant_receipt_evidence IS NULL AND offline_receipt_no IS NULL AND COALESCE(delivery_fee_charged, 0) = 0 AND COALESCE(tip_amount, 0) = 0 AND COALESCE(service_amount, 0) = 0 AND cash_tendered IS NULL AND change_amount IS NULL AND ((NOT is_return AND return_against IS NULL AND status IN ('completed'::sale_status, 'void'::sale_status) AND paid_amount = total) OR (is_return AND return_against IS NOT NULL AND status = 'completed'::sale_status)))`),
])

/** One person a line of a salon invoice was expected to earn for (station 4.5). */
export interface SalonExpectedStaffMember {
  userId: string
  /** The original share of the line, in basis points. */
  shareBps: number
}

export const saleItems = pgTable('sale_items', {
  restaurantBillPartLineId: uuid('restaurant_bill_part_line_id'),
  restaurantBillPartId: uuid('restaurant_bill_part_id'),
  restaurantOrderId: uuid('restaurant_order_id'),
  restaurantBranchId: uuid('restaurant_branch_id'),
  restaurantReturnQuantityNumerator: decimal('restaurant_return_quantity_numerator'),
  restaurantReturnQuantityDenominator: decimal('restaurant_return_quantity_denominator'),
  restaurantAllocatedCost: decimal('restaurant_allocated_cost', { precision: 16, scale: 3 }),
  restaurantOrderItemId: uuid('restaurant_order_item_id'),
  restaurantModifiers: jsonb('restaurant_modifiers'),
  restaurantNotes: text('restaurant_notes'),
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  saleId: uuid('sale_id').notNull().references(() => sales.id),
  itemId: uuid('item_id').references(() => items.id),
  itemName: varchar('item_name', { length: 255 }).notNull(),
  quantity: decimal('quantity', { precision: 12, scale: 3 }).notNull(),
  unitPrice: decimal('unit_price', { precision: 14, scale: 3 }).notNull(),
  discount: decimal('discount', { precision: 14, scale: 3 }).notNull().default('0'),
  discountType: discountTypeEnum('discount_type'),
  tax: decimal('tax', { precision: 14, scale: 3 }).notNull().default('0'), // DEPRECATED: unused, use taxAmount instead
  taxAmount: decimal('tax_amount', { precision: 16, scale: 3 }).notNull().default('0'),
  taxRate: decimal('tax_rate', { precision: 5, scale: 2 }).notNull().default('0'),
  taxTemplateId: uuid('tax_template_id'),
  taxBreakdown: jsonb('tax_breakdown'),
  total: decimal('total', { precision: 14, scale: 3 }).notNull(),
  serialNumberIds: jsonb('serial_number_ids').$type<string[]>(),
  // Station 4.3: the line of the original sale a return line comes from. A
  // partial return is matched on this id, so a second return of the same
  // invoice is not taken from the first line of the same item and price.
  originalSaleItemId: uuid('original_sale_item_id'),
  salesOrderItemId: uuid('sales_order_item_id'),
  measuredQuantity: decimal('measured_quantity', { precision: 12, scale: 4 }),
  measurementUnitCode: varchar('measurement_unit_code', { length: 50 }),
  lineCogs: decimal('line_cogs', { precision: 16, scale: 3 }),
  returnedCogs: decimal('returned_cogs', { precision: 16, scale: 3 }),
  ...uomCommercialSnapshotColumns(),
  pricingBaseAmount: decimal('pricing_base_amount', { precision: 14, scale: 3 }),
  // Station 4.5 (section 2.2): the staff a line of a salon invoice was
  // expected to earn for, with the original share of every person. A line of
  // any other invoice carries no mark.
  salonCommissionExpectedCount: smallint('salon_commission_expected_count'),
  salonCommissionExpectedStaff: jsonb('salon_commission_expected_staff').$type<SalonExpectedStaffMember[]>(),
  lineKind: varchar('line_kind', { length: 40 }),
  serviceEligibleBase: decimal('service_eligible_base', { precision: 14, scale: 3 }),
}, (table) => [
  // Station 4.3: the target of the composite foreign key of sale_item_performers.
  // The line and the performer of a line always belong to the same tenant.
  unique('sale_items_tenant_id_id_key').on(table.tenantId, table.id),
  // Station 4.3: a return line names the line of the original sale it comes
  // from. The key is composite (the tenant is on both sides), so a line can
  // never name a line of another company. The column stays nullable: a sold
  // line has no original line.
  foreignKey({
    name: 'sale_items_tenant_id_original_sale_item_id_fkey',
    columns: [table.tenantId, table.originalSaleItemId],
    foreignColumns: [table.tenantId, table.id],
  }),
  // Both reverse restaurant references are deferred by the migration.
  foreignKey({ name: 'sale_line_order_fk', columns: [table.tenantId, table.restaurantOrderItemId], foreignColumns: [restaurantOrderItems.tenantId, restaurantOrderItems.id] }),
  check('sale_items_restaurant_allocated_cost_check', sql`restaurant_allocated_cost >= 0 AND restaurant_allocated_cost < 'Infinity'::numeric`),
  foreignKey({ name: 'split_item_sale', columns: [table.tenantId, table.restaurantBranchId, table.saleId, table.restaurantOrderId, table.restaurantBillPartId],
    foreignColumns: [sales.tenantId, sales.branchId, sales.id, sales.restaurantOrderId, sales.restaurantBillPartId] }),
  foreignKey({ name: 'split_item_line', columns: [table.tenantId, table.restaurantBranchId, table.restaurantOrderId, table.restaurantBillPartId, table.restaurantBillPartLineId, table.restaurantOrderItemId],
    foreignColumns: [restaurantBillPartLines.tenantId, restaurantBillPartLines.branchId, restaurantBillPartLines.orderId, restaurantBillPartLines.partId, restaurantBillPartLines.id, restaurantBillPartLines.restaurantOrderItemId] }),
  check('sale_items_check', sql`CASE WHEN restaurant_bill_part_id IS NULL THEN num_nonnulls(restaurant_branch_id,restaurant_order_id,restaurant_bill_part_line_id,restaurant_return_quantity_numerator, restaurant_return_quantity_denominator,restaurant_allocated_cost)=0 ELSE num_nonnulls(restaurant_branch_id,restaurant_order_id,restaurant_bill_part_line_id,restaurant_order_item_id)=4 AND abs(quantity)<'Infinity'::numeric AND CASE WHEN original_sale_item_id IS NULL THEN quantity>=0 AND num_nonnulls(restaurant_return_quantity_numerator,restaurant_return_quantity_denominator)=0 ELSE quantity<=0 AND split_fraction_valid(restaurant_return_quantity_numerator,restaurant_return_quantity_denominator) IS TRUE END END`),
  uniqueIndex('split_original_line').on(table.tenantId, table.restaurantBillPartLineId)
    .where(sql`${table.restaurantBillPartLineId} IS NOT NULL AND ${table.originalSaleItemId} IS NULL`),
  index('split_line_parent').on(table.tenantId, table.restaurantBillPartId, table.restaurantBillPartLineId),
  index('idx_sale_items_tenant_original').on(table.tenantId, table.originalSaleItemId),
  // Station 4.5: the targets of the composite foreign keys of the ledger. The
  // key of station 4.3 covers (tenant_id, id); the ledger also names the
  // document of a line, the catalog item of a line and the origin of a return
  // line.
  uniqueIndex('sc_line_document_uq').on(table.tenantId, table.saleId, table.id),
  uniqueIndex('sc_return_line_origin_uq').on(table.tenantId, table.id, table.originalSaleItemId),
  uniqueIndex('sc_line_item_uq').on(table.tenantId, table.id, table.itemId),
  // Station 4.5: the mark of a line agrees with its own shape: the staff is
  // an array as long as the count, and a line carries at most ten people.
  check('sale_items_line_kind_check', sql`line_kind IS NULL OR line_kind IN ('goods','service_charge')`),
  check('sale_items_service_eligible_base_check', sql`service_eligible_base >= 0 AND service_eligible_base < 'Infinity'::numeric`),
  check('sale_items_service_line_check', sql`line_kind IS DISTINCT FROM 'service_charge' OR (item_id IS NULL AND discount = 0 AND tax = 0 AND tax_amount = 0 AND tax_rate = 0 AND tax_template_id IS NULL AND serial_number_ids IS NULL AND restaurant_modifiers IS NULL AND restaurant_bill_part_id IS NULL AND restaurant_order_item_id IS NULL AND restaurant_bill_part_line_id IS NULL)`),
  uniqueIndex('sale_items_service_line_once').on(table.tenantId, table.saleId).where(sql`${table.lineKind} = 'service_charge'`),
  check(
    'sc_line_expectation_ck',
    sql`(${table.salonCommissionExpectedCount} IS NULL
         AND ${table.salonCommissionExpectedStaff} IS NULL)
        OR
        (${table.salonCommissionExpectedCount} IS NOT NULL
         AND ${table.salonCommissionExpectedCount} BETWEEN 0 AND 10
         AND ${table.salonCommissionExpectedStaff} IS NOT NULL
         AND CASE WHEN jsonb_typeof(${table.salonCommissionExpectedStaff}) = 'array'
                  THEN jsonb_array_length(${table.salonCommissionExpectedStaff})
                         = ${table.salonCommissionExpectedCount}
                  ELSE false END)`
  ),
  index('sale_items_tenant_order_item_idx').on(table.tenantId, table.salesOrderItemId),
  index('sale_items_tenant_item_unit_idx').on(table.tenantId, table.itemUnitId),
  foreignKey({ name: 'sale_items_item_unit_fk', columns: [table.tenantId, table.itemId, table.itemUnitId], foreignColumns: [itemUnits.tenantId, itemUnits.itemId, itemUnits.id] }),
  foreignKey({ name: 'sale_items_sales_order_item_fk', columns: [table.tenantId, table.salesOrderItemId], foreignColumns: [salesOrderItems.tenantId, salesOrderItems.id] }),
  check('sale_items_uom_snapshot_complete', sql`(item_unit_id IS NULL AND unit_code IS NULL AND base_unit_code IS NULL AND conversion_factor IS NULL AND quantity_increment IS NULL AND unit_version IS NULL AND base_quantity IS NULL) OR (item_unit_id IS NOT NULL AND unit_code IS NOT NULL AND base_unit_code IS NOT NULL AND conversion_factor IS NOT NULL AND quantity_increment IS NOT NULL AND unit_version IS NOT NULL AND base_quantity IS NOT NULL)`),
  check('sale_items_uom_item_required', sql`item_unit_id IS NULL OR item_id IS NOT NULL`),
  check('sale_items_uom_values', sql`conversion_factor IS NULL OR (conversion_factor > 0 AND conversion_factor < 'Infinity'::numeric AND quantity_increment > 0 AND quantity_increment < 'Infinity'::numeric AND unit_version > 0 AND base_quantity > '-Infinity'::numeric AND base_quantity < 'Infinity'::numeric AND ((quantity >= 0 AND base_quantity >= 0) OR (quantity < 0 AND base_quantity <= 0)) AND btrim(unit_code) <> '' AND btrim(base_unit_code) <> '')`),
  check('sale_items_pricing_basis', sql`pricing_base_amount IS NULL OR (pricing_base_amount >= 0 AND pricing_base_amount < 'Infinity'::numeric)`),
  check('sale_items_cogs', sql`(line_cogs IS NULL OR (line_cogs >= 0 AND line_cogs < 'Infinity'::numeric)) AND (returned_cogs IS NULL OR (returned_cogs >= 0 AND returned_cogs < 'Infinity'::numeric)) AND NOT (line_cogs IS NOT NULL AND returned_cogs IS NOT NULL) AND (item_unit_id IS NULL OR (CASE WHEN original_sale_item_id IS NULL THEN line_cogs IS NOT NULL AND returned_cogs IS NULL ELSE line_cogs IS NULL AND returned_cogs IS NOT NULL END))`),
  check('sale_items_measurement', sql`(measured_quantity IS NULL AND measurement_unit_code IS NULL) OR (measured_quantity IS NOT NULL AND measured_quantity > 0 AND measured_quantity < 'Infinity'::numeric AND measurement_unit_code IS NOT NULL AND btrim(measurement_unit_code) <> '')`),
])

// The performers of a sale line (station 4.3).
//
// One line may be served by several people: one row per performer, with the
// share of the line that belongs to them. The shares of a line add up to 10000
// (100%): a rule of the server inside the sale transaction, and a deferred
// constraint trigger of the database.
//
// The tenant is on both sides of every key, so a line can never name a person
// of another company.
export const saleItemPerformers = pgTable('sale_item_performers', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  saleItemId: uuid('sale_item_id').notNull(),
  userId: uuid('user_id').notNull(),
  // The share of the line, in basis points: 10000 is the whole line.
  shareBps: integer('share_bps').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index('idx_sale_item_performers_tenant_user').on(table.tenantId, table.userId),
  index('idx_sale_item_performers_tenant_sale_item').on(table.tenantId, table.saleItemId),
  // A share is a part of the line: never zero, never more than the whole line.
  check('sale_item_performers_share_bps_check', sql`${table.shareBps} BETWEEN 1 AND 10000`),
  foreignKey({
    name: 'sale_item_performers_sale_item_fk',
    columns: [table.tenantId, table.saleItemId],
    foreignColumns: [saleItems.tenantId, saleItems.id],
  }).onDelete('cascade'),
  // The person is deactivated, never deleted, so the reference refuses the delete.
  foreignKey({
    name: 'sale_item_performers_tenant_id_user_id_users_tenant_id_id_fk',
    columns: [table.tenantId, table.userId],
    foreignColumns: [users.tenantId, users.id],
  }),
  // The same person is not twice on the same line.
  unique('sale_item_performers_tenant_id_sale_item_id_user_id_key')
    .on(table.tenantId, table.saleItemId, table.userId),
])

export const payments = pgTable('payments', {
  splitCollectionUnassigned: boolean('split_collection_unassigned').default(false).notNull(),
  terminalId: text('terminal_id'),
  terminalBusinessDate: date('terminal_business_date'),
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  saleId: uuid('sale_id').notNull().references(() => sales.id),
  // The branch this payment was taken at (station 1.8): required after the contract step.
  branchId: uuid('branch_id').notNull(),
  // The shift whose drawer holds this money (station QA, owner decision B).
  // A cash payment that is collected later belongs to the drawer of the
  // collector, which is not the shift of the invoice: the drawer can no longer
  // reach the money through the sale alone. NULL means the row was written
  // before this column existed: such a row is read through its sale, the way
  // every row was read before. No backfill.
  posOpeningEntryId: uuid('pos_opening_entry_id'),
  amount: decimal('amount', { precision: 14, scale: 3 }).notNull(),
  // Station 3.4, fix round 7 (QA): the part of the receipt that settled the
  // invoice. The gross amount above is what the cashier handed over (the
  // cash of the drawer, the change included); this is what the invoice was
  // paid with. The two are equal unless part of the receipt was credited to
  // the customer or came back as the change.
  // NULL means the full amount settled the invoice: the rows that were
  // written before this column existed are read that way.
  appliedAmount: decimal('applied_amount', { precision: 14, scale: 3 }),
  method: paymentMethodEnum('method').notNull(),
  reference: varchar('reference', { length: 255 }),
  receivedBy: uuid('received_by').references(() => users.id),
  // Station 3.4: the order of the tender inside the sale, the order the
  // cashier gave the tenders in. The tenders of a sale are read in this
  // order, so the remainder of a proportional split of a refund lands on
  // the same tender on every side of the return.
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  // Void tracking for audit trail (RC-12)
  voidedAt: timestamp('voided_at'),
  voidedBy: uuid('voided_by').references(() => users.id),
  voidReason: text('void_reason'),
}, (table) => [
  foreignKey({
    name: 'payments_branch_id_branches_tenant_id_id_fk',
    columns: [table.tenantId, table.branchId],
    foreignColumns: [branches.tenantId, branches.id],
  }),
  // The payment sits on the branch of the invoice it was paid against.
  foreignKey({
    name: 'payments_tenant_id_branch_id_sale_id_fkey',
    columns: [table.tenantId, table.branchId, table.saleId],
    foreignColumns: [sales.tenantId, sales.branchId, sales.id],
  }),
  // The shift of the payment is a shift of the same company (owner decision B).
  // The branch is deliberately not part of the key: a payment still sits on
  // the branch of its invoice, while the collector who took the money later may
  // work in another branch.
  foreignKey({
    // The name stays inside the 63 characters PostgreSQL keeps for an
    // identifier: a longer one is truncated by the database and the catalog of
    // the schema no longer matches the name declared here.
    name: 'payments_tenant_id_pos_opening_entry_id_fkey',
    columns: [table.tenantId, table.posOpeningEntryId],
    foreignColumns: [posOpeningEntries.tenantId, posOpeningEntries.id],
  }),
  check('payments_check', sql`NOT split_collection_unassigned OR (pos_opening_entry_id IS NULL AND method<>'cash')`),
  check('payments_check1', sql`(terminal_id IS NULL AND terminal_business_date IS NULL) OR (terminal_id IS NOT NULL AND btrim(terminal_id)<>'' AND terminal_business_date IS NOT NULL AND reference IS NOT NULL AND btrim(reference)<>'' AND method IN ('card','knet'))`),
  uniqueIndex('split_terminal_assignment').on(table.tenantId, table.branchId, table.terminalId,
    table.terminalBusinessDate, table.method, table.reference).where(sql`${table.terminalId} IS NOT NULL`),
  index('idx_payments_tenant_branch_created').on(table.tenantId, table.branchId, table.createdAt),
  // The read path of the drawer (owner decision B): the rows that name a
  // shift. A legacy row (NULL) is read through its sale, so it is not in the
  // index (fix round 2, P1-4).
  index('idx_payments_tenant_shift')
    .on(table.tenantId, table.posOpeningEntryId)
    .where(sql`${table.posOpeningEntryId} IS NOT NULL`),
])

// Refund audit trail (8K)
export const refunds = pgTable('refunds', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  saleId: uuid('sale_id').notNull().references(() => sales.id),
  originalSaleId: uuid('original_sale_id').references(() => sales.id),
  // The branch this refund was paid at (station 1.8): required after the contract step.
  branchId: uuid('branch_id').notNull(),
  amount: decimal('amount', { precision: 14, scale: 3 }).notNull(),
  method: varchar('method', { length: 50 }).notNull(),
  processedBy: uuid('processed_by').references(() => users.id),
  reason: text('reason'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('idx_refunds_created_at').on(table.createdAt),
  index('idx_refunds_original_sale').on(table.originalSaleId),
  index('idx_refunds_sale').on(table.saleId),
  index('idx_refunds_tenant').on(table.tenantId),
  index('idx_refunds_tenant_id').on(table.tenantId),
  // The read path of the branch scope (station 1.9): the rows of a branch per time.
  index('idx_refunds_tenant_branch_created').on(table.tenantId, table.branchId, table.createdAt),
  foreignKey({
    name: 'refunds_branch_id_branches_tenant_id_id_fk',
    columns: [table.tenantId, table.branchId],
    foreignColumns: [branches.tenantId, branches.id],
  }),
  // The refund sits on the branch of the return invoice it was paid against.
  foreignKey({
    name: 'refunds_tenant_id_branch_id_sale_id_fkey',
    columns: [table.tenantId, table.branchId, table.saleId],
    foreignColumns: [sales.tenantId, sales.branchId, sales.id],
  }),
  // The audit link of a refund is a sale of the same tenant.
  foreignKey({
    name: 'refunds_tenant_id_original_sale_id_fkey',
    columns: [table.tenantId, table.originalSaleId],
    foreignColumns: [sales.tenantId, sales.id],
  }),
])

// Held/Parked Sales for POS
export const heldSales = pgTable('held_sales', {
  ...sourcePolicy(),
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  holdNumber: varchar('hold_number', { length: 20 }).notNull(),
  customerId: uuid('customer_id').references(() => customers.id),
  vehicleId: uuid('vehicle_id').references(() => vehicles.id),
  warehouseId: uuid('warehouse_id').references(() => warehouses.id), // Inventory warehouse
  // The branch this hold was taken at (station 1.8): required after the contract step.
  branchId: uuid('branch_id').notNull(),
  // The shift that owns this hold (station 1.8); NULL for a hold without a shift.
  posOpeningEntryId: uuid('pos_opening_entry_id'),
  // Denormalized fields for display
  customerName: varchar('customer_name', { length: 255 }),
  vehiclePlate: varchar('vehicle_plate', { length: 20 }),
  vehicleDescription: varchar('vehicle_description', { length: 255 }),
  cartItems: jsonb('cart_items').notNull(), // Array of {itemId, name, quantity, unitPrice, total}
  subtotal: decimal('subtotal', { precision: 14, scale: 3 }).notNull().default('0'),
  notes: text('notes'),
  heldBy: uuid('held_by').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  expiresAt: timestamp('expires_at').notNull().default(sql`now() + '24:00:00'::interval`),
}, (table) => [
  index('idx_held_sales_expires_at').on(table.expiresAt),
  index('idx_held_sales_tenant_expires').on(table.tenantId, table.expiresAt),
  index('idx_held_sales_tenant_branch').on(table.tenantId, table.branchId),
  foreignKey({
    name: 'held_sales_branch_id_branches_tenant_id_id_fk',
    columns: [table.tenantId, table.branchId],
    foreignColumns: [branches.tenantId, branches.id],
  }),
  // A hold that names a shift sits on the branch of that shift.
  foreignKey({
    name: 'held_sales_tenant_id_branch_id_pos_opening_entry_id_fkey',
    columns: [table.tenantId, table.branchId, table.posOpeningEntryId],
    foreignColumns: [posOpeningEntries.tenantId, posOpeningEntries.branchId, posOpeningEntries.id],
  }),
  uniqueIndex('policy_owner_held_sales').on(table.tenantId, table.id),
  check('held_sales_policy_cursor_valid', sql`policy_cursor >= 0`),
  check('held_sales_policy_revision_valid', sql`policy_revision >= 0`),
])

// ==================== RESTAURANT ====================

export const tableGroups = pgTable('table_groups', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  name: varchar('name', { length: 100 }).notNull(),
  combinedCapacity: integer('combined_capacity').notNull().default(0),
  status: varchar('status', { length: 50 }).notNull().default('active'),
  serverId: uuid('server_id').references(() => users.id),
  notes: text('notes'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  disbandedAt: timestamp('disbanded_at'),
}, (table) => [
  index('idx_table_groups_status').on(table.tenantId, table.status),
  index('idx_table_groups_tenant').on(table.tenantId),
])

export const tableGroupMembers = pgTable('table_group_members', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  tableGroupId: uuid('table_group_id').notNull().references(() => tableGroups.id, { onDelete: 'cascade' }),
  tableId: uuid('table_id').notNull().references(() => restaurantTables.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('idx_table_group_members_table').on(table.tableId),
  index('idx_table_group_members_tenant').on(table.tenantId),
  unique('table_group_members_table_group_id_table_id_key').on(table.tableGroupId, table.tableId),
])

export const restaurantTables = pgTable('restaurant_tables', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  name: varchar('name', { length: 50 }).notNull(),
  area: varchar('area', { length: 100 }),
  capacity: integer('capacity').notNull().default(4),
  status: tableStatusEnum('status').notNull().default('available'),
  positionX: integer('position_x'),
  positionY: integer('position_y'),
  width: integer('width'),
  height: integer('height'),
  shape: varchar('shape', { length: 20 }).default('rectangle'),
  rotation: integer('rotation').default(0),
  isActive: boolean('is_active').notNull().default(true),
  serverId: uuid('server_id').references(() => users.id),
  currentOrderId: uuid('current_order_id'),
  tableGroupId: uuid('table_group_id'),
  occupiedAt: timestamp('occupied_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow(),
}, (table): import('drizzle-orm/pg-core').PgTableExtraConfigValue[] => [
  unique('restaurantTables_tenant_id_id_key').on(table.tenantId, table.id),
  foreignKey({
    name: 'restaurant_tables_current_order_id_fkey',
    columns: [table.tenantId, table.currentOrderId],
    foreignColumns: [restaurantOrders.tenantId, restaurantOrders.id],
  }).onDelete('set null'), // SQL clears current_order_id only.
  foreignKey({
    name: 'restaurant_tables_table_group_id_fkey',
    columns: [table.tableGroupId],
    foreignColumns: [tableGroups.id],
  }),
])

export const modifierGroups = pgTable('modifier_groups', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  name: varchar('name', { length: 100 }).notNull(),
  description: text('description'),
  minSelections: integer('min_selections').default(0),
  maxSelections: integer('max_selections'),
  isRequired: boolean('is_required').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  sortOrder: integer('sort_order').default(0),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
})

export const modifiers = pgTable('modifiers', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  groupId: uuid('group_id').notNull().references(() => modifierGroups.id),
  name: varchar('name', { length: 100 }).notNull(),
  description: text('description'),
  price: decimal('price', { precision: 14, scale: 3 }).notNull().default('0'),
  sku: varchar('sku', { length: 50 }),
  isDefault: boolean('is_default').default(false),
  isActive: boolean('is_active').notNull().default(true),
  allergens: text('allergens').array(),
  calories: integer('calories'),
  sortOrder: integer('sort_order').default(0),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
})

export const modifierGroupItems = pgTable('modifier_group_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  modifierGroupId: uuid('modifier_group_id').notNull().references(() => modifierGroups.id, { onDelete: 'cascade' }),
  itemId: uuid('item_id').notNull().references(() => items.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('idx_modifier_group_items_group').on(table.modifierGroupId),
  index('idx_modifier_group_items_item').on(table.itemId),
  index('idx_modifier_group_items_tenant').on(table.tenantId),
  unique('modifier_group_items_modifier_group_id_item_id_key').on(table.modifierGroupId, table.itemId),
])

// ==================== RESTAURANT DELIVERY ZONES & HOURS (STATION 5.10) ====================

// One branch delivery policy per tenant and branch. The row stays after
// deactivation so acceptance and configuration keep one stable slot 2b lock
// target. Existing orders that predate this table keep a NULL policy state
// (the historical rollout evidence); a new row that omits the state receives
// the protected 'unclassified' default instead.
export const restaurantDeliveryPolicies = pgTable('restaurant_delivery_policies', {
  tenantId: uuid('tenant_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  isActive: boolean('is_active').notNull().default(false),
  revision: integer('revision').notNull().default(1),
  weeklyHours: jsonb('weekly_hours').$type<WeeklyHours | null>(),
  activatedAt: timestamp('activated_at', { withTimezone: true }),
  updatedBy: uuid('updated_by').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table): import('drizzle-orm/pg-core').PgTableExtraConfigValue[] => [
  unique('restaurant_delivery_policies_tenant_branch_key').on(table.tenantId, table.branchId),
  foreignKey({
    name: 'restaurant_delivery_policies_tenant_fk',
    columns: [table.tenantId],
    foreignColumns: [tenants.id],
  }).onDelete('cascade'),
  foreignKey({
    name: 'restaurant_delivery_policies_branch_fk',
    columns: [table.tenantId, table.branchId],
    foreignColumns: [branches.tenantId, branches.id],
  }),
  foreignKey({
    name: 'restaurant_delivery_policies_updated_by_fk',
    columns: [table.tenantId, table.updatedBy],
    foreignColumns: [users.tenantId, users.id],
  }),
  check('restaurant_delivery_policies_check', sql`revision > 0 AND (NOT is_active OR activated_at IS NOT NULL) AND (weekly_hours IS NULL OR jsonb_typeof(weekly_hours) = 'object') AND isfinite(updated_at)`),
])

// Named delivery areas of a branch. Historic areas are deactivated, never
// removed while an accepted order names them. Active normalized names are
// unique per branch through partial indexes.
export const restaurantDeliveryAreas = pgTable('restaurant_delivery_areas', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  nameAr: text('name_ar').notNull(),
  nameEn: text('name_en').notNull(),
  normalizedNameAr: text('normalized_name_ar').notNull(),
  normalizedNameEn: text('normalized_name_en').notNull(),
  fee: decimal('fee', { precision: 14, scale: 3 }).notNull(),
  minimumOrder: decimal('minimum_order', { precision: 14, scale: 3 }),
  freeDeliveryFrom: decimal('free_delivery_from', { precision: 14, scale: 3 }),
  isActive: boolean('is_active').notNull().default(true),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table): import('drizzle-orm/pg-core').PgTableExtraConfigValue[] => [
  unique('restaurant_delivery_areas_tenant_id_key').on(table.tenantId, table.id),
  unique('restaurant_delivery_areas_tenant_branch_id_key').on(table.tenantId, table.branchId, table.id),
  foreignKey({
    name: 'restaurant_delivery_areas_policy_fk',
    columns: [table.tenantId, table.branchId],
    foreignColumns: [restaurantDeliveryPolicies.tenantId, restaurantDeliveryPolicies.branchId],
  }),
  check('restaurant_delivery_areas_names_check', sql`btrim(name_ar) <> '' AND char_length(name_ar) <= 120 AND btrim(name_en) <> '' AND char_length(name_en) <= 120 AND btrim(normalized_name_ar) <> '' AND btrim(normalized_name_en) <> ''`),
  check('restaurant_delivery_areas_amounts_check', sql`fee >= 0 AND fee < 'Infinity'::numeric AND (minimum_order IS NULL OR (minimum_order >= 0 AND minimum_order < 'Infinity'::numeric)) AND (free_delivery_from IS NULL OR (free_delivery_from >= 0 AND free_delivery_from < 'Infinity'::numeric)) AND (minimum_order IS NULL OR free_delivery_from IS NULL OR free_delivery_from >= minimum_order)`),
  check('restaurant_delivery_areas_timestamps_check', sql`isfinite(updated_at)`),
  uniqueIndex('restaurant_delivery_areas_active_name_ar').on(table.tenantId, table.branchId, table.normalizedNameAr).where(sql`is_active = true`),
  uniqueIndex('restaurant_delivery_areas_active_name_en').on(table.tenantId, table.branchId, table.normalizedNameEn).where(sql`is_active = true`),
  index('restaurant_delivery_areas_branch_idx').on(table.tenantId, table.branchId),
])

// Dated calendar replacements (closure, continuous service or replacement
// periods). One row per local Gregorian date per branch.
export const restaurantDeliveryCalendarExceptions = pgTable('restaurant_delivery_calendar_exceptions', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  localDate: date('local_date').notNull(),
  hours: jsonb('hours').$type<DeliveryDayHours>().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table): import('drizzle-orm/pg-core').PgTableExtraConfigValue[] => [
  unique('restaurant_delivery_calendar_exceptions_tenant_id_key').on(table.tenantId, table.id),
  unique('restaurant_delivery_calendar_exceptions_branch_date_key').on(table.tenantId, table.branchId, table.localDate),
  foreignKey({
    name: 'restaurant_delivery_calendar_exceptions_policy_fk',
    columns: [table.tenantId, table.branchId],
    foreignColumns: [restaurantDeliveryPolicies.tenantId, restaurantDeliveryPolicies.branchId],
  }),
  check('restaurant_delivery_calendar_exceptions_hours_check', sql`(isfinite(local_date) AND isfinite(updated_at) AND jsonb_typeof(hours) = 'object' AND hours ? 'mode' AND hours->>'mode' IN ('periods','closed','all_day') AND ((hours->>'mode' = 'periods' AND jsonb_typeof(hours->'periods') = 'array') OR (hours->>'mode' <> 'periods' AND NOT (hours ? 'periods')))) IS TRUE`),
])

export const restaurantOrders = pgTable('restaurant_orders', {
  ...sourcePolicy(),
  splitMode: text('split_mode'),
  splitCurrency: varchar('split_currency', { length: 3 }),
  splitAutomaticBatchId: uuid('split_automatic_batch_id'),
  splitAllocationDigest: char('split_allocation_digest', { length: 64 }),
  pendingOfflineActionId: uuid('pending_offline_action_id'),
  clientOrderId: uuid('client_order_id'),
  originDeviceId: uuid('origin_device_id'),
  servicePolicyRevision: bigint('service_policy_revision', { mode: 'number' }),
  serviceRateBps: integer('service_rate_bps'),
  serviceBase: decimal('service_base', { precision: 14, scale: 3 }),
  serviceAmount: decimal('service_amount', { precision: 14, scale: 3 }),
  serviceCurrency: varchar('service_currency', { length: 3 }),
  serviceRemovedAt: timestamp('service_removed_at', { withTimezone: true }),
  serviceRemovedAmount: decimal('service_removed_amount', { precision: 14, scale: 3 }),
  serviceRemovalId: uuid('service_removal_id'),
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  orderNo: varchar('order_no', { length: 50 }).notNull(),
  tableId: uuid('table_id').references((): AnyPgColumn => restaurantTables.id),
  customerId: uuid('customer_id').references(() => customers.id),
  // The branch this order was taken at (station 1.8): required after the contract step.
  branchId: uuid('branch_id').notNull(),
  orderType: orderTypeEnum('order_type').notNull().default('dine_in'),
  status: varchar('status', { length: 50 }).notNull().default('open'),
  customerCount: integer('customer_count').default(1),
  discountType: discountTypeEnum('discount_type'),
  discountValue: decimal('discount_value', { precision: 14, scale: 3 }),
  discountAmount: decimal('discount_amount', { precision: 14, scale: 3 }).notNull().default('0'),
  discountReason: text('discount_reason'),
  subtotal: decimal('subtotal', { precision: 14, scale: 3 }).notNull().default('0'),
  taxAmount: decimal('tax_amount', { precision: 14, scale: 3 }).notNull().default('0'),
  taxBreakdown: jsonb('tax_breakdown'),
  tipAmount: decimal('tip_amount', { precision: 14, scale: 3 }).notNull().default('0'),
  total: decimal('total', { precision: 14, scale: 3 }).notNull().default('0'),
  saleId: uuid('sale_id').references((): AnyPgColumn => sales.id),
  cancellationReason: text('cancellation_reason'),
  cancelledAt: timestamp('cancelled_at'),
  // Delivery fields
  deliveryAddress: text('delivery_address'),
  deliveryPhone: varchar('delivery_phone', { length: 50 }),
  deliveryNotes: text('delivery_notes'),
  driverName: varchar('driver_name', { length: 255 }),
  driverPhone: varchar('driver_phone', { length: 50 }),
  estimatedDeliveryTime: timestamp('estimated_delivery_time'),
  actualDeliveryTime: timestamp('actual_delivery_time'),
  deliveryStatus: deliveryStatusEnum('delivery_status').default('pending'),
  deliveryFee: decimal('delivery_fee', { precision: 14, scale: 3 }).default('0'),
  // Delivery zones, fees and hours (station 5.10). Existing rows keep NULL state as historical evidence;
  // the default protects new rows that omit a state from claiming the historical exemption.
  deliveryPolicyState: text('delivery_policy_state').$type<DeliveryOrderPolicyState>().default('unclassified'),
  deliveryAreaId: uuid('delivery_area_id'),
  deliveryAreaName: text('delivery_area_name'),
  deliveryAcceptedAt: timestamp('delivery_accepted_at', { withTimezone: true }),
  deliveryPolicyRevision: integer('delivery_policy_revision'),
  deliveryDecisionRevision: integer('delivery_decision_revision').notNull().default(0),
  deliveryEligibleAmount: decimal('delivery_eligible_amount', { precision: 14, scale: 3 }),
  deliveryBaseFee: decimal('delivery_base_fee', { precision: 14, scale: 3 }),
  deliveryMinimumOrder: decimal('delivery_minimum_order', { precision: 14, scale: 3 }),
  deliveryFreeFrom: decimal('delivery_free_from', { precision: 14, scale: 3 }),
  deliveryOrdinaryFee: decimal('delivery_ordinary_fee', { precision: 14, scale: 3 }),
  deliveryDecision: jsonb('delivery_decision').$type<DeliveryDecisionEvidence | null>(),
  deliveryDraftConfirmation: jsonb('delivery_draft_confirmation').$type<DeliveryDraftConfirmation | null>(),
  // Station 5.8 (023): the delivery platform identity of the order. A platform
  // order carries the eight columns together; every ordinary order keeps them
  // NULL. They are written once, when the order is accepted, and never change.
  deliveryPlatformId: uuid('delivery_platform_id'),
  platformReference: varchar('platform_reference', { length: 160 }),
  platformNameSnapshot: varchar('platform_name_snapshot', { length: 120 }),
  platformOrigin: text('platform_origin'),
  platformCommissionBps: integer('platform_commission_bps'),
  platformPolicyRevision: integer('platform_policy_revision'),
  platformCurrency: varchar('platform_currency', { length: 3 }),
  platformAcceptedAt: timestamp('platform_accepted_at', { withTimezone: true }),
  // Station 5.8 (023): the kind of source of the order, computed from the mark:
  // true for a platform order and false for an ordinary one.
  platformSource: boolean('platform_source').notNull().generatedAlwaysAs((): SQL => sql`delivery_platform_id IS NOT NULL`),
  serverId: uuid('server_id').references(() => users.id),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) : import('drizzle-orm/pg-core').PgTableExtraConfigValue[] => [
  foreignKey({ name: 'offline_cash_guard_fk', columns: [table.tenantId, table.branchId, table.id, table.pendingOfflineActionId], foreignColumns: [posOfflineActions.tenantId, posOfflineActions.branchId, posOfflineActions.restaurantOrderId, posOfflineActions.id] }),
  unique('restaurantOrders_tenant_id_id_key').on(table.tenantId, table.id),
  unique('ro_branch_key').on(table.tenantId, table.branchId, table.id),
  uniqueIndex('ro_running_table').on(table.tenantId, table.tableId)
    .where(sql`${table.tableId} IS NOT NULL AND ${table.orderType} = 'dine_in'::order_type AND ${table.status}::text = ANY ((ARRAY['open'::varchar, 'closed'::varchar])::text[])`),
  foreignKey({ name: 'split_order_batch', columns: [table.tenantId, table.id, table.splitAutomaticBatchId],
    foreignColumns: [kitchenOrders.tenantId, kitchenOrders.restaurantOrderId, kitchenOrders.id] }),
  check('restaurant_orders_check', sql`CASE WHEN split_mode IS NULL THEN num_nonnulls(split_currency,split_allocation_digest,split_automatic_batch_id)=0 ELSE split_mode IN ('item','equal','remaining') AND ((order_type='dine_in' AND table_id IS NOT NULL) OR (order_type='delivery' AND table_id IS NULL)) AND sale_id IS NULL AND split_currency IS NOT NULL AND split_currency IN ('KWD','BHD','OMR','AED','SAR','QAR') AND split_allocation_digest IS NOT NULL AND split_allocation_digest ~ '^[0-9a-f]{64}$' END`),
  check('ro_discount_valid', sql`${table.discountAmount} >= 0 AND ${table.discountValue} >= 0`),
  check('restaurant_orders_service_snapshot_check', sql`num_nonnulls(service_policy_revision, service_rate_bps, service_base, service_amount, service_currency) = 0 OR (num_nonnulls(service_policy_revision, service_rate_bps, service_base, service_amount, service_currency) = 5 AND service_policy_revision >= 0 AND service_rate_bps BETWEEN 0 AND 10000 AND service_base >= 0 AND service_base < 'Infinity'::numeric AND service_amount >= 0 AND service_amount < 'Infinity'::numeric AND service_currency IN ('KWD','BHD','OMR','AED','SAR','QAR'))`),
  check('restaurant_orders_service_removal_check', sql`(service_removed_at IS NULL AND service_removed_amount IS NULL AND service_removal_id IS NULL) OR (service_removed_at IS NOT NULL AND service_removed_amount IS NOT NULL AND service_removal_id IS NOT NULL AND service_removed_amount > 0 AND service_removed_amount < 'Infinity'::numeric AND service_amount IS NOT NULL AND service_amount = 0)`),
  uniqueIndex('ro_service_removal_uidx').on(table.tenantId, table.serviceRemovalId).where(sql`${table.serviceRemovalId} IS NOT NULL`),
  check('restaurant_orders_delivery_state_check', sql`(delivery_policy_state IS NULL OR delivery_policy_state IN ('draft','accepted','manual','historical','unclassified')) AND delivery_decision_revision >= 0 AND (delivery_accepted_at IS NULL OR isfinite(delivery_accepted_at)) AND (delivery_policy_revision IS NULL OR delivery_policy_revision > 0) AND (delivery_draft_confirmation IS NULL OR ((delivery_policy_state IN ('accepted','manual') AND jsonb_typeof(delivery_draft_confirmation) = 'object' AND delivery_draft_confirmation->>'schemaVersion' = '1' AND (delivery_draft_confirmation->>'draftKey') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND delivery_draft_confirmation->>'orderId' = id::text AND COALESCE(btrim(delivery_draft_confirmation->>'orderNo'),'') <> '' AND delivery_draft_confirmation->>'outcome' = 'CONFIRMED' AND jsonb_typeof(delivery_draft_confirmation->'kitchen') = 'object' AND delivery_draft_confirmation->'kitchen'->>'state' = 'sent' AND (delivery_draft_confirmation->'kitchen'->>'batchId') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND (delivery_draft_confirmation->'kitchen'->>'sentQuantity') ~ '^[1-9][0-9]*$' AND jsonb_typeof(delivery_draft_confirmation->'kitchen'->'lines') = 'array') IS TRUE)) AND (CASE delivery_policy_state WHEN 'accepted' THEN delivery_accepted_at IS NOT NULL AND delivery_decision_revision > 0 AND delivery_fee IS NOT NULL AND delivery_eligible_amount IS NOT NULL AND delivery_decision IS NOT NULL AND jsonb_typeof(delivery_decision) = 'object' AND (delivery_area_id IS NOT NULL OR COALESCE(btrim(delivery_area_name), '') <> '') AND COALESCE(btrim(delivery_address), '') <> '' AND COALESCE(btrim(delivery_phone), '') <> '' WHEN 'manual' THEN delivery_accepted_at IS NOT NULL AND delivery_decision_revision > 0 AND delivery_fee IS NOT NULL AND delivery_area_id IS NULL AND delivery_area_name IS NULL AND delivery_policy_revision IS NULL AND delivery_eligible_amount IS NULL AND delivery_base_fee IS NULL AND delivery_minimum_order IS NULL AND delivery_free_from IS NULL AND delivery_ordinary_fee IS NULL AND delivery_decision IS NULL WHEN 'draft' THEN delivery_accepted_at IS NULL AND delivery_fee IS NULL AND delivery_policy_revision IS NULL AND delivery_eligible_amount IS NULL AND delivery_base_fee IS NULL AND delivery_minimum_order IS NULL AND delivery_free_from IS NULL AND delivery_ordinary_fee IS NULL AND delivery_decision IS NULL WHEN 'unclassified' THEN delivery_accepted_at IS NULL AND delivery_decision_revision = 0 AND delivery_area_id IS NULL AND delivery_area_name IS NULL AND delivery_policy_revision IS NULL AND delivery_eligible_amount IS NULL AND delivery_base_fee IS NULL AND delivery_minimum_order IS NULL AND delivery_free_from IS NULL AND delivery_ordinary_fee IS NULL AND delivery_decision IS NULL WHEN 'historical' THEN delivery_accepted_at IS NULL AND delivery_decision_revision = 0 AND delivery_area_id IS NULL AND delivery_area_name IS NULL AND delivery_policy_revision IS NULL AND delivery_eligible_amount IS NULL AND delivery_base_fee IS NULL AND delivery_minimum_order IS NULL AND delivery_free_from IS NULL AND delivery_ordinary_fee IS NULL AND delivery_decision IS NULL ELSE delivery_accepted_at IS NULL AND delivery_decision_revision = 0 AND delivery_area_id IS NULL AND delivery_area_name IS NULL AND delivery_policy_revision IS NULL AND delivery_eligible_amount IS NULL AND delivery_base_fee IS NULL AND delivery_minimum_order IS NULL AND delivery_free_from IS NULL AND delivery_ordinary_fee IS NULL AND delivery_decision IS NULL AND delivery_draft_confirmation IS NULL END)`),
  check('restaurant_orders_delivery_amounts_check', sql`(delivery_fee IS NULL OR (delivery_fee >= 0 AND delivery_fee < 'Infinity'::numeric)) AND (delivery_eligible_amount IS NULL OR (delivery_eligible_amount >= 0 AND delivery_eligible_amount < 'Infinity'::numeric)) AND (delivery_base_fee IS NULL OR (delivery_base_fee >= 0 AND delivery_base_fee < 'Infinity'::numeric)) AND (delivery_minimum_order IS NULL OR (delivery_minimum_order >= 0 AND delivery_minimum_order < 'Infinity'::numeric)) AND (delivery_free_from IS NULL OR (delivery_free_from >= 0 AND delivery_free_from < 'Infinity'::numeric)) AND (delivery_ordinary_fee IS NULL OR (delivery_ordinary_fee >= 0 AND delivery_ordinary_fee < 'Infinity'::numeric)) AND (delivery_minimum_order IS NULL OR delivery_free_from IS NULL OR delivery_free_from >= delivery_minimum_order) AND (delivery_decision IS NULL OR jsonb_typeof(delivery_decision) = 'object')`),
  foreignKey({ name: 'restaurant_orders_delivery_area_fk', columns: [table.tenantId, table.branchId, table.deliveryAreaId], foreignColumns: [restaurantDeliveryAreas.tenantId, restaurantDeliveryAreas.branchId, restaurantDeliveryAreas.id] }),
  foreignKey({ name: 'ro_table_fk', columns: [table.tenantId, table.tableId], foreignColumns: [restaurantTables.tenantId, restaurantTables.id] }),
  uniqueIndex('offline_restaurant_orders_parent').on(table.tenantId, table.branchId, table.id),
  uniqueIndex('offline_client_order').on(table.tenantId, table.clientOrderId).where(sql`client_order_id IS NOT NULL`),
  foreignKey({ name: 'offline_order_origin', columns: [table.tenantId, table.branchId, table.originDeviceId], foreignColumns: [posOfflineDevices.tenantId, posOfflineDevices.branchId, posOfflineDevices.id] }).onDelete('set null'),
  index('idx_restaurant_orders_status').on(table.status),
  index('idx_restaurant_orders_tenant_status').on(table.tenantId, table.status, table.createdAt),
  index('idx_restaurant_orders_tenant_branch').on(table.tenantId, table.branchId),
  foreignKey({
    name: 'restaurant_orders_branch_id_branches_tenant_id_id_fk',
    columns: [table.tenantId, table.branchId],
    foreignColumns: [branches.tenantId, branches.id],
  }),
  uniqueIndex('policy_owner_restaurant_orders').on(table.tenantId, table.id),
  check('restaurant_orders_policy_cursor_valid', sql`policy_cursor >= 0`),
  check('restaurant_orders_policy_revision_valid', sql`policy_revision >= 0`),
  // Station 5.8 (023): the platform order identity. The platform acts in one
  // branch of the tenant, so the tenant is on both sides of the link.
  foreignKey({ name: 'ro_delivery_platform_branch_fk', columns: [table.tenantId, table.deliveryPlatformId, table.branchId],
    foreignColumns: [restaurantDeliveryPlatformBranches.tenantId, restaurantDeliveryPlatformBranches.platformId, restaurantDeliveryPlatformBranches.branchId] }),
  // Station 5.8 (023): the platform says an order once. The reference keeps its
  // case, its leading zeros and its punctuation, so the index is not folded.
  uniqueIndex('ro_platform_identity_uidx').on(table.tenantId, table.branchId, table.deliveryPlatformId, table.platformReference)
    .where(sql`delivery_platform_id IS NOT NULL`),
  index('ro_platform_created_idx').on(table.tenantId, table.branchId, table.deliveryPlatformId, table.createdAt)
    .where(sql`delivery_platform_id IS NOT NULL`),
  index('ro_platform_reference_idx').on(table.tenantId, table.deliveryPlatformId, table.platformReference)
    .where(sql`delivery_platform_id IS NOT NULL`),
  // Station 5.8 (023): the target of the link of the source kind, and the link
  // itself: the invoice an order takes is an invoice of its own kind. The link
  // is deferred by the migration.
  unique('ro_tenant_id_platform_source_key').on(table.tenantId, table.id, table.platformSource),
  foreignKey({ name: 'ro_sale_platform_source_fk', columns: [table.tenantId, table.saleId, table.platformSource],
    foreignColumns: [sales.tenantId, sales.id, sales.platformSource] }),
  // Station 5.8 (023): an ordinary order carries none of the platform columns.
  // A platform order is a delivery order of the manual origin with nothing of
  // the restaurant's own delivery flow on it: no table, no customer, no driver,
  // no fee, no tip, no service, no split, no offline evidence, and no state of
  // the delivery policy of the tenant.
  check('ro_platform_identity_check', sql`CASE WHEN delivery_platform_id IS NULL THEN num_nonnulls(platform_reference, platform_name_snapshot, platform_origin, platform_commission_bps, platform_policy_revision, platform_currency, platform_accepted_at) = 0 ELSE num_nonnulls(platform_reference, platform_name_snapshot, platform_origin, platform_commission_bps, platform_policy_revision, platform_currency, platform_accepted_at) = 7 AND order_type = 'delivery'::order_type AND platform_reference = btrim(platform_reference) AND platform_reference <> '' AND char_length(platform_reference) <= 160 AND platform_reference !~ '[[:cntrl:]]' AND platform_name_snapshot = btrim(platform_name_snapshot) AND platform_name_snapshot <> '' AND char_length(platform_name_snapshot) <= 120 AND platform_name_snapshot !~ '[[:cntrl:]]' AND platform_origin = 'manual' AND platform_commission_bps BETWEEN 0 AND 10000 AND platform_policy_revision > 0 AND platform_currency IN ('KWD','BHD','OMR','AED','SAR','QAR') AND isfinite(platform_accepted_at) AND table_id IS NULL AND customer_id IS NULL AND delivery_address IS NULL AND delivery_phone IS NULL AND delivery_notes IS NULL AND driver_name IS NULL AND driver_phone IS NULL AND estimated_delivery_time IS NULL AND actual_delivery_time IS NULL AND (delivery_status IS NULL OR delivery_status = 'pending'::delivery_status) AND COALESCE(delivery_fee, 0) = 0 AND tip_amount = 0 AND (service_amount IS NULL OR service_amount = 0) AND service_removed_at IS NULL AND service_removed_amount IS NULL AND service_removal_id IS NULL AND split_mode IS NULL AND client_order_id IS NULL AND origin_device_id IS NULL AND pending_offline_action_id IS NULL AND delivery_policy_state IS NOT NULL AND delivery_policy_state = 'unclassified' AND delivery_area_id IS NULL AND delivery_area_name IS NULL AND delivery_accepted_at IS NULL AND delivery_policy_revision IS NULL AND delivery_decision_revision = 0 AND delivery_decision IS NULL AND delivery_draft_confirmation IS NULL END`),
])

export const restaurantOrderItems = pgTable('restaurant_order_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  orderId: uuid('order_id').notNull(),
  itemId: uuid('item_id').references(() => items.id),
  itemName: varchar('item_name', { length: 255 }).notNull(),
  quantity: integer('quantity').notNull(),
  ...uomCommercialSnapshotColumns(),
  pricingBaseAmount: decimal('pricing_base_amount', { precision: 14, scale: 3 }),
  unitPrice: decimal('unit_price', { precision: 14, scale: 3 }).notNull(),
  performers: jsonb('performers').$type<Array<{ userId: string; shareBps: number }>>(),
  modifiers: jsonb('modifiers').default('[]'),
  notes: text('notes'),
  status: varchar('status', { length: 50 }).default('pending'),
}, (table) => [
  unique('split_source_key').on(table.tenantId, table.orderId, table.id),
  unique('restaurantOrderItems_tenant_id_id_key').on(table.tenantId, table.id),
  foreignKey({ name: 'roi_order_fk', columns: [table.tenantId, table.orderId], foreignColumns: [restaurantOrders.tenantId, restaurantOrders.id] }).onDelete('cascade'),
  check('roi_amounts', sql`${table.quantity} >= 0 AND ${table.unitPrice} >= 0`),
  index('roi_order').on(table.tenantId, table.orderId),
  index('restaurant_order_items_tenant_item_unit_idx').on(table.tenantId, table.itemUnitId),
  foreignKey({ name: 'restaurant_order_items_item_unit_fk', columns: [table.tenantId, table.itemId, table.itemUnitId], foreignColumns: [itemUnits.tenantId, itemUnits.itemId, itemUnits.id] }),
  check('restaurant_order_items_uom_snapshot_complete', sql`(item_unit_id IS NULL AND unit_code IS NULL AND base_unit_code IS NULL AND conversion_factor IS NULL AND quantity_increment IS NULL AND unit_version IS NULL AND base_quantity IS NULL) OR (item_unit_id IS NOT NULL AND unit_code IS NOT NULL AND base_unit_code IS NOT NULL AND conversion_factor IS NOT NULL AND quantity_increment IS NOT NULL AND unit_version IS NOT NULL AND base_quantity IS NOT NULL)`),
  check('restaurant_order_items_uom_item_required', sql`item_unit_id IS NULL OR item_id IS NOT NULL`),
  check('restaurant_order_items_uom_values', sql`conversion_factor IS NULL OR (conversion_factor > 0 AND conversion_factor < 'Infinity'::numeric AND quantity_increment > 0 AND quantity_increment < 'Infinity'::numeric AND unit_version > 0 AND base_quantity >= 0 AND base_quantity < 'Infinity'::numeric AND btrim(unit_code) <> '' AND btrim(base_unit_code) <> '')`),
  check('restaurant_order_items_pricing_basis', sql`pricing_base_amount IS NULL OR (pricing_base_amount >= 0 AND pricing_base_amount < 'Infinity'::numeric)`),
])

export const posPaymentAttempts = pgTable('pos_payment_attempts', {
  tenantId: uuid('tenant_id').notNull(),
  id: uuid('id').defaultRandom().primaryKey(),
  branchId: uuid('branch_id').notNull(),
  restaurantOrderId: uuid('restaurant_order_id'),
  attemptKey: uuid('attempt_key').notNull(),
  actor: uuid('actor').notNull(),
  terms: jsonb('terms').notNull(),
  amount: decimal('amount', { precision: 14, scale: 3 }).notNull(),
  currency: text('currency').notNull(),
  state: text('state').notNull(),
  results: jsonb('results').default({}).notNull(),
  saleId: uuid('sale_id'),
  resolvedBy: uuid('resolved_by'),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  version: integer('version').default(1).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique('pos_payment_attempts_tenant_id_key').on(table.tenantId, table.id),
  unique('pos_payment_attempts_attempt_key').on(table.tenantId, table.attemptKey),
  foreignKey({ name: 'pos_payment_attempts_branch_fk', columns: [table.tenantId, table.branchId],
    foreignColumns: [branches.tenantId, branches.id] }),
  foreignKey({ name: 'pos_payment_attempts_sale_fk', columns: [table.tenantId, table.saleId],
    foreignColumns: [sales.tenantId, sales.id] }),
  foreignKey({ name: 'pos_payment_attempts_order_fk', columns: [table.tenantId, table.branchId, table.restaurantOrderId],
    foreignColumns: [restaurantOrders.tenantId, restaurantOrders.branchId, restaurantOrders.id] }),
  index('pos_payment_attempts_order_idx').on(table.tenantId, table.branchId, table.restaurantOrderId)
    .where(sql`${table.restaurantOrderId} IS NOT NULL`),
  check('pos_payment_attempts_state_check', sql`${table.state} IN ('pending', 'review', 'approved', 'declined', 'compensated', 'settled')
    AND (${table.state} = 'settled') = (${table.saleId} IS NOT NULL)`),
  // The predicate is written the way the catalog stores it: PostgreSQL turns
  // `state IN (...)` into `state = ANY (ARRAY[...])` and `pg_get_expr` reads it
  // back in that form, so the declaration has to be the same text or the index
  // parity check (schema-indexes.pglite.test.ts) reports a mismatch.
  index('pos_payment_attempts_open_branch_idx').on(table.tenantId, table.branchId)
    .where(sql`${table.state} = ANY (ARRAY['pending', 'review', 'approved'])`),
])

// 037 mobile (T022): the narrow coordination registry for mobile writes that
// must stay answerable after a lost response. One row per operation binds the
// initiating membership to a stable scoped work reference (sale draft, order
// or bill identity, return intent plus original invoice), the accepted
// revision, the fingerprint of the reviewed terms, the confirmation
// generation and the terminal outcome. The sale, return or collection write
// itself stays the authority for committed effects; no commercial payload is
// duplicated here. Every reference is composite with tenant_id, so a
// cross-tenant id can never satisfy a foreign key; the migration also enables
// and forces RLS with a restrictive branch-scope policy. Exactly one
// UNRESOLVED operation (reserved, in_progress or manual_review) may exist per
// branch, kind and work reference across all cashiers; terminal rows sit
// outside that rule so a fresh explicit attempt can follow a closed
// generation, and the migration's guard trigger freezes identity, accepted
// terms, generation and terminal state (a committed or closed_no_effect row
// can never be revived or overwritten).
export const mobileOperations = pgTable('mobile_operations', {
  tenantId: uuid('tenant_id').notNull(),
  id: uuid('id').defaultRandom().primaryKey(),
  branchId: uuid('branch_id').notNull(),
  userId: uuid('user_id').notNull(),
  kind: text('kind').notNull(),
  workRef: text('work_ref').notNull(),
  revision: integer('revision').notNull(),
  termsFingerprint: varchar('terms_fingerprint', { length: 64 }).notNull(),
  generation: integer('generation').default(1).notNull(),
  state: text('state').default('reserved').notNull(),
  resultRef: uuid('result_ref'),
  paymentAttemptId: uuid('payment_attempt_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique('mobile_operations_tenant_id_key').on(table.tenantId, table.id),
  foreignKey({ name: 'mobile_operations_branch_fk', columns: [table.tenantId, table.branchId],
    foreignColumns: [branches.tenantId, branches.id] }),
  foreignKey({ name: 'mobile_operations_user_fk', columns: [table.tenantId, table.userId],
    foreignColumns: [users.tenantId, users.id] }),
  foreignKey({ name: 'mobile_operations_payment_attempt_fk', columns: [table.tenantId, table.paymentAttemptId],
    foreignColumns: [posPaymentAttempts.tenantId, posPaymentAttempts.id] }),
  check('mobile_operations_kind_check', sql`${table.kind} IN ('sale', 'return', 'stockCount', 'stockAdjust', 'stockTransfer', 'collect')`),
  check('mobile_operations_terms_check', sql`${table.revision} > 0 AND ${table.generation} > 0 AND btrim(${table.workRef}) <> ''
    AND ${table.termsFingerprint} ~ '^[0-9a-f]{64}$'`),
  check('mobile_operations_state_check', sql`${table.state} IN ('reserved', 'in_progress', 'committed', 'closed_no_effect', 'manual_review')
    AND (${table.state} = 'committed') = (${table.resultRef} IS NOT NULL)`),
  index('mobile_operations_work_idx').on(table.tenantId, table.branchId, table.kind, table.workRef),
  index('mobile_operations_branch_state_idx').on(table.tenantId, table.branchId, table.state),
  index('mobile_operations_payment_attempt_idx').on(table.tenantId, table.paymentAttemptId),
  // The predicate is written the way the catalog stores it: PostgreSQL turns
  // `state IN (...)` into `state = ANY (ARRAY[...])` and `pg_get_expr` reads it
  // back in that form, so the declaration has to be the same text or the index
  // parity check (schema-indexes.pglite.test.ts) reports a mismatch.
  uniqueIndex('mobile_operations_pending_work_key').on(table.tenantId, table.branchId, table.kind, table.workRef)
    .where(sql`${table.state} = ANY (ARRAY['reserved', 'in_progress', 'manual_review'])`),
])

// 037 mobile (037-F T038–T040): the scoped durable evidence of one
// management operation (the stockCount, stockAdjust, stockTransfer and
// collect kinds the 0196 migration wires onto mobile_operations). One row is
// sealed at the reservation with the frozen reviewed terms, the live
// snapshot and the fingerprint of the re-presented body, then sealed again
// at the commit — inside the confirming transaction — with the canonical
// committed answer and its durable record reference; never deleted, never
// rewritten elsewhere. The replay of a lost confirmation and the read-only
// outcome return that answer verbatim after a fresh authorization. The
// business effects themselves stay in the shared records the writers already
// use (stock_takes, stock_movements, stock_transfers, payments, customers,
// customer_credit_transactions); this row is the frozen answer of the
// operation, not a second ledger, and mobile_operations still carries no
// commercial payload — only this result reference. RLS is forced with a
// restrictive branch-scope policy, exactly like the registry itself.
export const mobileManagementResults = pgTable('mobile_management_results', {
  tenantId: uuid('tenant_id').notNull(),
  id: uuid('id').defaultRandom().primaryKey(),
  branchId: uuid('branch_id').notNull(),
  operationId: uuid('operation_id').notNull(),
  kind: text('kind').notNull(),
  inputFingerprint: varchar('input_fingerprint', { length: 64 }).notNull(),
  terms: jsonb('terms').$type<Record<string, unknown>>().notNull(),
  snapshot: jsonb('snapshot').$type<Record<string, unknown>>().notNull(),
  recordRef: varchar('record_ref', { length: 255 }),
  result: jsonb('result').$type<Record<string, unknown>>(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique('mobile_management_results_tenant_id_key').on(table.tenantId, table.id),
  foreignKey({ name: 'mobile_management_results_branch_fk', columns: [table.tenantId, table.branchId],
    foreignColumns: [branches.tenantId, branches.id] }),
  foreignKey({ name: 'mobile_management_results_operation_fk', columns: [table.tenantId, table.operationId],
    foreignColumns: [mobileOperations.tenantId, mobileOperations.id] }),
  check('mobile_management_results_kind_check', sql`${table.kind} IN ('stockCount', 'stockAdjust', 'stockTransfer', 'collect')`),
  check('mobile_management_results_commit_check', sql`(${table.recordRef} IS NULL) = (${table.result} IS NULL)`),
  uniqueIndex('mobile_management_results_operation_key').on(table.tenantId, table.operationId),
])

// 037 mobile (T044, FR-020): the tenant- and branch-scoped print routing of
// the mobile station. A destination registers one approved output target of a
// branch for one document kind — the automatic/manual mode, the transport
// (LAN, Bluetooth, system print or PDF), the 58/80 mm paper profile with its
// printable dot width (384/576) and a capability revision that changes
// whenever transport, paper or target changes. target_ref is the registered
// transport reference held by the server: a raw endpoint or device credential
// is never accepted from the page, and no job ever carries printer commands.
// RLS is forced with a restrictive branch-scope policy, exactly like
// mobile_operations (drizzle/0197).
export const mobilePrintDestinations = pgTable('mobile_print_destinations', {
  tenantId: uuid('tenant_id').notNull(),
  id: uuid('id').defaultRandom().primaryKey(),
  branchId: uuid('branch_id').notNull(),
  name: varchar('name', { length: 100 }).notNull(),
  documentKind: text('document_kind').notNull(),
  mode: text('mode').default('automatic').notNull(),
  transport: text('transport').notNull(),
  paperMm: integer('paper_mm'),
  printableDots: integer('printable_dots'),
  targetRef: varchar('target_ref', { length: 200 }).notNull(),
  active: boolean('active').default(true).notNull(),
  capabilityRevision: integer('capability_revision').default(1).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique('mobile_print_destinations_tenant_id_key').on(table.tenantId, table.id),
  foreignKey({ name: 'mobile_print_destinations_branch_fk', columns: [table.tenantId, table.branchId],
    foreignColumns: [branches.tenantId, branches.id] }).onDelete('cascade'),
  check('mobile_print_destinations_kind_check', sql`${table.documentKind} IN ('receipt', 'kitchen')`),
  check('mobile_print_destinations_mode_check', sql`${table.mode} IN ('automatic', 'manual')`),
  check('mobile_print_destinations_transport_check', sql`${table.transport} IN ('lan', 'bluetooth', 'system', 'pdf')`),
  check('mobile_print_destinations_paper_check', sql`${table.paperMm} IS NULL OR ${table.paperMm} IN (58, 80)`),
  check('mobile_print_destinations_dots_check', sql`${table.printableDots} IS NULL OR ${table.printableDots} IN (384, 576)`),
  check('mobile_print_destinations_profile_check', sql`(${table.transport} IN ('lan', 'bluetooth')) =
    (${table.paperMm} IS NOT NULL AND ${table.printableDots} IS NOT NULL)`),
  check('mobile_print_destinations_registration_check', sql`${table.capabilityRevision} >= 1
    AND btrim(${table.name}) <> '' AND btrim(${table.targetRef}) <> ''`),
  index('mobile_print_destinations_branch_kind_idx').on(table.tenantId, table.branchId, table.documentKind, table.active),
])

// One durable print job per tenant, branch, destination, document kind,
// document identity and revision, persisted inside the business transaction
// of the authoritative write (the fenced sale confirmation for receipts, the
// kitchen send for station portions). The state follows the delivery
// vocabulary of the mobile data model: unclaimed, claimed, not_sent when
// proven, accepted when known and uncertain after a possible delivery, so an
// uncertain outcome suppresses any automatic duplicate. A marked copy is a
// separate row that reads the existing document only and never creates a
// sale, tender, stock movement, kitchen order or portion.
export const mobilePrintJobs = pgTable('mobile_print_jobs', {
  tenantId: uuid('tenant_id').notNull(),
  id: uuid('id').defaultRandom().primaryKey(),
  branchId: uuid('branch_id').notNull(),
  destinationId: uuid('destination_id').notNull(),
  documentKind: text('document_kind').notNull(),
  documentId: uuid('document_id').notNull(),
  documentRevision: integer('document_revision').default(1).notNull(),
  copy: boolean('copy').default(false).notNull(),
  state: text('state').default('unclaimed').notNull(),
  claimedBy: uuid('claimed_by'),
  claimedAt: timestamp('claimed_at', { withTimezone: true }),
  outcomeAt: timestamp('outcome_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique('mobile_print_jobs_tenant_id_key').on(table.tenantId, table.id),
  foreignKey({ name: 'mobile_print_jobs_branch_fk', columns: [table.tenantId, table.branchId],
    foreignColumns: [branches.tenantId, branches.id] }).onDelete('cascade'),
  foreignKey({ name: 'mobile_print_jobs_destination_fk', columns: [table.tenantId, table.destinationId],
    foreignColumns: [mobilePrintDestinations.tenantId, mobilePrintDestinations.id] }).onDelete('cascade'),
  foreignKey({ name: 'mobile_print_jobs_claimant_fk', columns: [table.tenantId, table.claimedBy],
    foreignColumns: [users.tenantId, users.id] }),
  check('mobile_print_jobs_kind_check', sql`${table.documentKind} IN ('receipt', 'kitchen')`),
  check('mobile_print_jobs_state_check', sql`${table.state} IN ('unclaimed', 'claimed', 'not_sent', 'accepted', 'uncertain')`),
  check('mobile_print_jobs_claim_check', sql`(${table.state} = 'unclaimed') =
    (${table.claimedBy} IS NULL AND ${table.claimedAt} IS NULL)
    AND (${table.state} IN ('not_sent', 'accepted', 'uncertain')) = (${table.outcomeAt} IS NOT NULL)`),
  check('mobile_print_jobs_revision_check', sql`${table.documentRevision} >= 1`),
  uniqueIndex('mobile_print_jobs_one_original').on(
    table.tenantId, table.branchId, table.destinationId, table.documentKind,
    table.documentId, table.documentRevision,
  ).where(sql`copy = false`),
  index('mobile_print_jobs_document_idx').on(
    table.tenantId, table.branchId, table.documentKind, table.documentId, table.copy,
  ),
])

export const restaurantBillParts = pgTable('restaurant_bill_parts', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  orderId: uuid('order_id').notNull(),
  partNo: integer('part_no').notNull(),
  mode: text('mode').notNull(),
  subtotal: decimal('subtotal', { precision: 14, scale: 3 }).notNull(),
  discountAmount: decimal('discount_amount', { precision: 14, scale: 3 }).notNull(),
  taxAmount: decimal('tax_amount', { precision: 14, scale: 3 }).notNull(),
  taxBreakdown: jsonb('tax_breakdown').notNull(),
  tipAmount: decimal('tip_amount', { precision: 14, scale: 3 }).notNull(),
  deliveryFee: decimal('delivery_fee', { precision: 14, scale: 3 }).notNull().default('0'),
  serviceAmount: decimal('service_amount', { precision: 14, scale: 3 }),
  total: decimal('total', { precision: 14, scale: 3 }).notNull(),
  pendingAttemptKey: uuid('pending_attempt_key'),
  pendingAttempt: jsonb('pending_attempt'),
  createdBy: uuid('created_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, t => [
  index('rbp_creator').on(t.tenantId, t.createdBy),
  unique('rbp_owner').on(t.tenantId, t.id),
  unique('rbp_order').on(t.tenantId, t.branchId, t.orderId, t.id),
  unique('rbp_number').on(t.tenantId, t.orderId, t.partNo),
  uniqueIndex('rbp_attempt').on(t.tenantId, t.pendingAttemptKey).where(sql`${t.pendingAttemptKey} IS NOT NULL`),
  uniqueIndex('rbp_active').on(t.tenantId, t.orderId).where(sql`${t.pendingAttemptKey} IS NOT NULL`),
  foreignKey({ name: 'restaurant_bill_parts_tenant_id_branch_id_order_id_fkey', columns: [t.tenantId, t.branchId, t.orderId],
    foreignColumns: [restaurantOrders.tenantId, restaurantOrders.branchId, restaurantOrders.id] }).onDelete('cascade'),
  foreignKey({ name: 'restaurant_bill_parts_tenant_id_created_by_fkey', columns: [t.tenantId, t.createdBy], foreignColumns: [users.tenantId, users.id] }),
  check('rbp_number_positive', sql`${t.partNo} > 0`),
  check('restaurant_bill_parts_subtotal_check', sql`subtotal >= 0 AND subtotal < 'Infinity'::numeric`),
  check('restaurant_bill_parts_discount_amount_check', sql`discount_amount >= 0 AND discount_amount < 'Infinity'::numeric`),
  check('restaurant_bill_parts_tax_amount_check', sql`tax_amount >= 0 AND tax_amount < 'Infinity'::numeric`),
  check('restaurant_bill_parts_tip_amount_check', sql`tip_amount >= 0 AND tip_amount < 'Infinity'::numeric`),
  check('restaurant_bill_parts_service_amount_check', sql`service_amount >= 0 AND service_amount < 'Infinity'::numeric`),
  check('restaurant_bill_parts_delivery_fee_check', sql`delivery_fee >= 0 AND delivery_fee <= total`),
  check('restaurant_bill_parts_total_check', sql`total >= 0 AND total < 'Infinity'::numeric`),
  check('restaurant_bill_parts_check', sql`mode IN ('item','equal','remaining') AND discount_amount<=subtotal`),
  check('rbp_pending', sql`(${t.pendingAttemptKey} IS NULL) = (${t.pendingAttempt} IS NULL)`),
])

export const restaurantBillPartLines = pgTable('restaurant_bill_part_lines', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  orderId: uuid('order_id').notNull(),
  partId: uuid('part_id').notNull(),
  restaurantOrderItemId: uuid('restaurant_order_item_id').notNull(),
  quantityNumerator: decimal('quantity_numerator').notNull(),
  quantityDenominator: decimal('quantity_denominator').notNull(),
  postingQuantity: decimal('posting_quantity', { precision: 12, scale: 3 }).notNull(),
  grossAmount: decimal('gross_amount', { precision: 14, scale: 3 }).notNull(),
  discountAmount: decimal('discount_amount', { precision: 14, scale: 3 }).notNull(),
  serviceEligibleBase: decimal('service_eligible_base', { precision: 14, scale: 3 }),
  taxAmount: decimal('tax_amount', { precision: 16, scale: 3 }).notNull(),
  taxBreakdown: jsonb('tax_breakdown').notNull(),
  total: decimal('total', { precision: 14, scale: 3 }).notNull(),
  allocatedCost: decimal('allocated_cost', { precision: 16, scale: 3 }),
  allocatedBaseQuantity: decimal('allocated_base_quantity', { precision: 12, scale: 3 }),
}, t => [
  check('restaurant_bill_part_lines_posting_quantity_check', sql`posting_quantity >= 0 AND posting_quantity < 'Infinity'::numeric`),
  check('restaurant_bill_part_lines_allocated_base_quantity_check', sql`allocated_base_quantity IS NULL OR (allocated_base_quantity >= 0 AND allocated_base_quantity < 'Infinity'::numeric)`),
  check('restaurant_bill_part_lines_gross_amount_check', sql`gross_amount >= 0 AND gross_amount < 'Infinity'::numeric`),
  check('restaurant_bill_part_lines_discount_amount_check', sql`discount_amount >= 0 AND discount_amount < 'Infinity'::numeric`),
  check('restaurant_bill_part_lines_tax_amount_check', sql`tax_amount >= 0 AND tax_amount < 'Infinity'::numeric`),
  check('restaurant_bill_part_lines_total_check', sql`total >= 0 AND total < 'Infinity'::numeric`),
  check('restaurant_bill_part_lines_allocated_cost_check', sql`allocated_cost >= 0 AND allocated_cost < 'Infinity'::numeric`),
  check('restaurant_bill_part_lines_service_eligible_base_check', sql`service_eligible_base >= 0 AND service_eligible_base < 'Infinity'::numeric`),
  check('restaurant_bill_part_lines_check', sql`split_fraction_valid(quantity_numerator,quantity_denominator) AND discount_amount<=gross_amount`),
  unique('rbpl_owner').on(t.tenantId, t.id),
  unique('rbpl_source').on(t.tenantId, t.partId, t.restaurantOrderItemId),
  unique('rbpl_order').on(t.tenantId, t.branchId, t.orderId, t.partId, t.id, t.restaurantOrderItemId),
  index('rbpl_lookup').on(t.tenantId, t.orderId, t.restaurantOrderItemId),
  foreignKey({ name: 'restaurant_bill_part_lines_tenant_id_branch_id_order_id_pa_fkey', columns: [t.tenantId, t.branchId, t.orderId, t.partId],
    foreignColumns: [restaurantBillParts.tenantId, restaurantBillParts.branchId, restaurantBillParts.orderId, restaurantBillParts.id] }).onDelete('cascade'),
  foreignKey({ name: 'restaurant_bill_part_lines_tenant_id_order_id_restaurant_o_fkey', columns: [t.tenantId, t.orderId, t.restaurantOrderItemId],
    foreignColumns: [restaurantOrderItems.tenantId, restaurantOrderItems.orderId, restaurantOrderItems.id] }).onDelete('cascade'),
])

export const kitchenOrders = pgTable('kitchen_orders', {
  routingVersion: integer('routing_version').notNull().default(0),
  offlineSubmittedAt: timestamp('offline_submitted_at',{withTimezone:true}),
  offlineHandoff: varchar('offline_handoff',{length:24}),
  offlineHandoffRevision: integer('offline_handoff_revision'),
  offlineHandoffDigest: varchar('offline_handoff_digest',{length:64}),
  offlineHandoffAt: timestamp('offline_handoff_at',{withTimezone:true}),
  offlineHandoffBy: uuid('offline_handoff_by'),
  offlineDeliveryRequired: boolean('offline_delivery_required').notNull().default(false),
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  restaurantOrderId: uuid('restaurant_order_id').notNull(),
  batchNo: integer('batch_no'),
  leftScreenAt: timestamp('left_screen_at'),
  printedAt: timestamp('printed_at', { withTimezone: true }),
  printedBy: uuid('printed_by'),
  status: kitchenOrderStatusEnum('status').notNull().default('pending'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  unique('ko_offline_owner').on(table.tenantId,table.restaurantOrderId,table.id),
  foreignKey({name:'ko_offline_actor',columns:[table.tenantId,table.offlineHandoffBy],foreignColumns:[users.tenantId,users.id]}),
  index('ko_offline_delivery').on(table.tenantId,table.restaurantOrderId,table.id).where(sql`offline_delivery_required`),
  check('ko_offline_state', sql`CASE WHEN routing_version = 1 THEN batch_no IS NOT NULL AND num_nonnulls(printed_at,printed_by,offline_handoff,offline_handoff_revision,offline_handoff_digest,offline_handoff_at,offline_handoff_by) = 0 AND (offline_submitted_at IS NOT NULL OR NOT offline_delivery_required) ELSE routing_version = 0 AND ((offline_submitted_at IS NULL AND offline_handoff IS NULL AND offline_handoff_revision IS NULL AND offline_handoff_digest IS NULL AND offline_handoff_at IS NULL AND offline_handoff_by IS NULL AND NOT offline_delivery_required) OR (offline_submitted_at IS NOT NULL AND offline_handoff IS NOT NULL AND offline_handoff IN ('unspecified','handed','not_handed','uncertain','resolved') AND offline_handoff_revision IS NOT NULL AND offline_handoff_revision > 0 AND offline_handoff_digest IS NOT NULL AND offline_handoff_digest ~ '^[a-f0-9]{64}$' AND offline_handoff_at IS NOT NULL AND offline_handoff_by IS NOT NULL AND offline_delivery_required = (offline_handoff IN ('unspecified','not_handed','uncertain')))) END`),
  unique('kitchenOrders_tenant_id_id_key').on(table.tenantId, table.id),
  foreignKey({ name: 'ko_order_fk', columns: [table.tenantId, table.restaurantOrderId], foreignColumns: [restaurantOrders.tenantId, restaurantOrders.id] }).onDelete('cascade'),
  check('ko_number', sql`${table.batchNo} > 0`),
  unique('split_batch_key').on(table.tenantId, table.restaurantOrderId, table.id),
  unique('ko_batch').on(table.tenantId, table.restaurantOrderId, table.batchNo),
  index('ko_reconcile').on(table.tenantId, table.updatedAt, table.id),
])

export const kitchenStations = pgTable('kitchen_stations', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  name: varchar('name', { length: 100 }).notNull(),
  nameAr: varchar('name_ar', { length: 100 }).notNull(),
  isGeneral: boolean('is_general').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, t => [
  foreignKey({ name: 'ks_branch', columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }),
  unique('ks_scope').on(t.tenantId, t.branchId, t.id),
  uniqueIndex('ks_general').on(t.tenantId, t.branchId).where(sql`is_general`),
  uniqueIndex('ks_en').on(t.tenantId, t.branchId, sql`lower(btrim(name))`),
  uniqueIndex('ks_ar').on(t.tenantId, t.branchId, sql`lower(btrim(name_ar))`),
  index('ks_active').on(t.tenantId, t.branchId, t.isActive, t.id),
  check('ks_names', sql`name <> '' AND name_ar <> '' AND name !~ '^[[:space:]]|[[:space:]]$' AND name_ar !~ '^[[:space:]]|[[:space:]]$'`),
  check('ks_general_active', sql`NOT is_general OR is_active`),
]).enableRLS()

export const kitchenStationAssignments = pgTable('kitchen_station_assignments', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  stationId: uuid('station_id').notNull(),
  itemId: uuid('item_id'),
  categoryId: uuid('category_id'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, t => [
  foreignKey({ name: 'ksa_station', columns: [t.tenantId, t.branchId, t.stationId],
    foreignColumns: [kitchenStations.tenantId, kitchenStations.branchId, kitchenStations.id] }),
  foreignKey({ name: 'ksa_item', columns: [t.tenantId, t.itemId], foreignColumns: [items.tenantId, items.id] }).onDelete('cascade'),
  foreignKey({ name: 'ksa_category', columns: [t.tenantId, t.categoryId], foreignColumns: [categories.tenantId, categories.id] }).onDelete('cascade'),
  uniqueIndex('ksa_by_item').on(t.tenantId, t.branchId, t.itemId).where(sql`item_id IS NOT NULL`),
  uniqueIndex('ksa_by_category').on(t.tenantId, t.branchId, t.categoryId).where(sql`category_id IS NOT NULL`),
  index('ksa_impact').on(t.tenantId, t.branchId, t.stationId),
  check('ksa_subject', sql`num_nonnulls(item_id,category_id) = 1`),
]).enableRLS()

export const kitchenStationPortions = pgTable('kitchen_station_portions', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  restaurantOrderId: uuid('restaurant_order_id').notNull(),
  kitchenOrderId: uuid('kitchen_order_id').notNull(),
  stationId: uuid('station_id').notNull(),
  stationName: varchar('station_name', { length: 100 }).notNull(),
  stationNameAr: varchar('station_name_ar', { length: 100 }).notNull(),
  routingRevision: integer('routing_revision').notNull(),
  routingSourceVersion: integer('routing_source_version').notNull().default(1),
  leftScreenAt: timestamp('left_screen_at', { withTimezone: true }),
  departureReason: text('departure_reason'),
  handoffState: text('handoff_state'),
  handoffRevision: integer('handoff_revision'),
  handoffAt: timestamp('handoff_at', { withTimezone: true }),
  handoffBy: uuid('handoff_by'),
  handoffDigest: text('handoff_digest'),
  deliveryRequired: boolean('delivery_required').notNull().default(false),
  dispatchedAt: timestamp('dispatched_at', { withTimezone: true }),
  dispatchSource: text('dispatch_source'),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  resolvedBy: uuid('resolved_by'),
  resolutionReason: text('resolution_reason'),
  resolutionOutcome: text('resolution_outcome'),
  printedAt: timestamp('printed_at', { withTimezone: true }),
  printedBy: uuid('printed_by'),
  printOrigin: text('print_origin'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, t => [
  unique('ksp_destination').on(t.tenantId, t.kitchenOrderId, t.stationId),
  unique('ksp_member').on(t.tenantId, t.kitchenOrderId, t.id),
  foreignKey({ name: 'ksp_order', columns: [t.tenantId, t.branchId, t.restaurantOrderId],
    foreignColumns: [restaurantOrders.tenantId, restaurantOrders.branchId, restaurantOrders.id] }),
  foreignKey({ name: 'ksp_batch', columns: [t.tenantId, t.restaurantOrderId, t.kitchenOrderId],
    foreignColumns: [kitchenOrders.tenantId, kitchenOrders.restaurantOrderId, kitchenOrders.id] }).onDelete('cascade'),
  foreignKey({ name: 'ksp_station', columns: [t.tenantId, t.branchId, t.stationId],
    foreignColumns: [kitchenStations.tenantId, kitchenStations.branchId, kitchenStations.id] }),
  foreignKey({ name: 'ksp_actor', columns: [t.tenantId, t.handoffBy], foreignColumns: [users.tenantId, users.id] }),
  foreignKey({ name: 'ksp_resolver', columns: [t.tenantId, t.resolvedBy], foreignColumns: [users.tenantId, users.id] }),
  foreignKey({ name: 'ksp_printer', columns: [t.tenantId, t.printedBy], foreignColumns: [users.tenantId, users.id] }),
  index('ksp_cursor').on(t.tenantId, t.branchId, t.stationId, t.updatedAt, t.id),
  index('ksp_live').on(t.tenantId, t.branchId, t.stationId).where(sql`left_screen_at IS NULL`),
  index('ksp_delivery').on(t.tenantId, t.branchId, t.stationId, t.updatedAt).where(sql`delivery_required`),
  index('ksp_projection').on(t.tenantId, t.restaurantOrderId, t.kitchenOrderId),
  check('ksp_route', sql`routing_source_version = 1 AND routing_revision >= 0 AND btrim(station_name) <> '' AND btrim(station_name_ar) <> ''`),
  check('ksp_departure', sql`(left_screen_at IS NULL) = (departure_reason IS NULL) AND departure_reason IN ('served','cancelled','withdrawn','dismissed','settled')`),
  check('ksp_receipt', sql`CASE WHEN handoff_state IS NULL THEN num_nonnulls(handoff_revision,handoff_at,handoff_by,handoff_digest) = 0 AND NOT delivery_required ELSE handoff_state IN ('unspecified','uncertain','handed','not_handed','resolved') AND num_nonnulls(handoff_revision,handoff_at,handoff_by,handoff_digest) = 4 AND handoff_revision > 0 AND handoff_digest ~ '^[a-f0-9]{64}$' AND delivery_required = (handoff_state IN ('unspecified','uncertain') OR (handoff_state = 'not_handed' AND dispatched_at IS NULL)) END`),
  check('ksp_resolution', sql`CASE WHEN handoff_state = 'resolved' THEN num_nonnulls(resolved_at,resolved_by,resolution_reason,resolution_outcome) = 4 AND btrim(resolution_reason) <> '' AND resolution_outcome IN ('received','not_received') AND (resolution_outcome = 'not_received') = (dispatched_at IS NOT NULL) ELSE num_nonnulls(resolved_at,resolved_by,resolution_reason,resolution_outcome) = 0 END`),
  check('ksp_dispatch', sql`CASE WHEN dispatched_at IS NULL THEN dispatch_source IS NULL ELSE dispatch_source IS NOT NULL AND CASE WHEN handoff_state IS NULL THEN dispatch_source = 'online' ELSE dispatch_source = 'recovery' AND (handoff_state = 'not_handed' OR (handoff_state = 'resolved' AND resolution_outcome = 'not_received')) END END`),
  check('ksp_print', sql`num_nonnulls(printed_at,printed_by,print_origin) IN (0,3) AND print_origin IN ('online','offline','inherited')`),
]).enableRLS()

// ==================== DELIVERY PLATFORMS (STATION 5.8, 023) ====================

// A delivery platform the restaurant takes orders from. The name is what the
// staff and the reports show. A platform belongs to one tenant and acts in the
// branches its configuration enables. The tenant is on both sides of every
// link, so a platform never reaches a branch or a person of another tenant.
// The name, the active flag and the terms change; the identity never does.
export const restaurantDeliveryPlatforms = pgTable('restaurant_delivery_platforms', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  name: varchar('name', { length: 120 }).notNull(), nameKey: text('name_key').notNull(),
  active: boolean('active').notNull().default(true),
  revision: integer('revision').notNull().default(1),
  createdBy: uuid('created_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedBy: uuid('updated_by').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, t => [
  foreignKey({ name: 'rdp_tenant_fk', columns: [t.tenantId], foreignColumns: [tenants.id] }).onDelete('cascade'),
  foreignKey({ name: 'rdp_created_by_fk', columns: [t.tenantId, t.createdBy], foreignColumns: [users.tenantId, users.id] }),
  foreignKey({ name: 'rdp_updated_by_fk', columns: [t.tenantId, t.updatedBy], foreignColumns: [users.tenantId, users.id] }),
  unique('rdp_tenant_id_key').on(t.tenantId, t.id),
  // Two platforms of a tenant never share a name, whatever their case or spacing.
  unique('rdp_tenant_name_key').on(t.tenantId, t.nameKey),
  index('rdp_tenant_active_idx').on(t.tenantId, t.active, t.id),
  check('rdp_name_check', sql`name = btrim(name) AND name <> '' AND char_length(name) <= 120 AND name !~ '[[:cntrl:]]' AND name_key = btrim(name_key) AND name_key <> '' AND name_key = lower(name_key) AND name_key !~ '[[:cntrl:]]'`),
  check('rdp_revision_check', sql`revision > 0 AND isfinite(created_at) AND isfinite(updated_at)`),
]).enableRLS()

// The terms of a platform in one branch of the tenant. The commission is in
// basis points of the eligible base of an order (2000 is twenty percent). A
// branch that is not enabled takes no platform order. The terms are copied onto
// every platform order when it is accepted, so a later change never rewrites
// what was accepted.
export const restaurantDeliveryPlatformBranches = pgTable('restaurant_delivery_platform_branches', {
  tenantId: uuid('tenant_id').notNull(),
  platformId: uuid('platform_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  enabled: boolean('enabled').notNull().default(false),
  commissionBps: integer('commission_bps').notNull(),
  revision: integer('revision').notNull().default(1),
  updatedBy: uuid('updated_by').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, t => [
  primaryKey({ name: 'rdpb_pk', columns: [t.tenantId, t.platformId, t.branchId] }),
  foreignKey({ name: 'rdpb_platform_fk', columns: [t.tenantId, t.platformId],
    foreignColumns: [restaurantDeliveryPlatforms.tenantId, restaurantDeliveryPlatforms.id] }),
  foreignKey({ name: 'rdpb_branch_fk', columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }),
  foreignKey({ name: 'rdpb_updated_by_fk', columns: [t.tenantId, t.updatedBy], foreignColumns: [users.tenantId, users.id] }),
  index('rdpb_branch_enabled_idx').on(t.tenantId, t.branchId, t.enabled, t.platformId),
  check('rdpb_terms_check', sql`commission_bps BETWEEN 0 AND 10000 AND revision > 0 AND isfinite(updated_at)`),
]).enableRLS()

// The financial statement of one platform invoice: what the platform pays the
// restaurant and what it keeps. A collection is written when the platform
// confirms an order. A refund is written when the platform takes its money back
// for a return, and names the collection it comes from. A row is written once,
// with its posting state, and is never changed or removed by a tenant session.
export const restaurantPlatformFinancials = pgTable('restaurant_platform_financials', {
  tenantId: uuid('tenant_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  saleId: uuid('sale_id').notNull(),
  orderId: uuid('order_id').notNull(),
  platformId: uuid('platform_id').notNull(),
  kind: text('kind').$type<'collection' | 'refund'>().notNull(),
  originalSaleId: uuid('original_sale_id'),
  currency: varchar('currency', { length: 3 }).notNull(),
  commissionBps: integer('commission_bps').notNull(),
  eligibleBase: decimal('eligible_base', { precision: 14, scale: 3 }).notNull(),
  restaurantDiscount: decimal('restaurant_discount', { precision: 14, scale: 3 }).notNull(),
  taxAmount: decimal('tax_amount', { precision: 14, scale: 3 }).notNull(),
  grossAmount: decimal('gross_amount', { precision: 14, scale: 3 }).notNull(),
  estimatedCommission: decimal('estimated_commission', { precision: 14, scale: 3 }).notNull(),
  confirmedBy: uuid('confirmed_by').notNull(),
  confirmedAt: timestamp('confirmed_at', { withTimezone: true }).defaultNow().notNull(),
  reason: text('reason'),
  clearingAccountId: uuid('clearing_account_id'),
  posted: boolean('posted').notNull().default(false),
  operationKey: uuid('operation_key').notNull(),
}, t => [
  primaryKey({ name: 'rpf_pk', columns: [t.tenantId, t.saleId] }),
  foreignKey({ name: 'rpf_branch_fk', columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }),
  foreignKey({ name: 'rpf_sale_fk', columns: [t.tenantId, t.branchId, t.saleId],
    foreignColumns: [sales.tenantId, sales.branchId, sales.id] }),
  foreignKey({ name: 'rpf_order_fk', columns: [t.tenantId, t.branchId, t.orderId],
    foreignColumns: [restaurantOrders.tenantId, restaurantOrders.branchId, restaurantOrders.id] }),
  foreignKey({ name: 'rpf_platform_branch_fk', columns: [t.tenantId, t.platformId, t.branchId],
    foreignColumns: [restaurantDeliveryPlatformBranches.tenantId, restaurantDeliveryPlatformBranches.platformId, restaurantDeliveryPlatformBranches.branchId] }),
  // A refund names the collection of the same tenant it comes from.
  foreignKey({ name: 'rpf_original_sale_fk', columns: [t.tenantId, t.originalSaleId], foreignColumns: [t.tenantId, t.saleId] }),
  foreignKey({ name: 'rpf_confirmed_by_fk', columns: [t.tenantId, t.confirmedBy], foreignColumns: [users.tenantId, users.id] }),
  foreignKey({ name: 'rpf_clearing_account_fk', columns: [t.tenantId, t.clearingAccountId],
    foreignColumns: [chartOfAccounts.tenantId, chartOfAccounts.id] }),
  // An order is collected once. The returns of its collection each name another invoice.
  uniqueIndex('rpf_collection_order_uidx').on(t.tenantId, t.orderId).where(sql`kind = 'collection'`),
  unique('rpf_branch_sale_key').on(t.tenantId, t.branchId, t.saleId),
  // A command that reaches the server twice writes one statement.
  unique('rpf_operation_key').on(t.tenantId, t.operationKey),
  index('rpf_platform_confirmed_idx').on(t.tenantId, t.branchId, t.platformId, t.confirmedAt),
  index('rpf_original_sale_idx').on(t.tenantId, t.originalSaleId).where(sql`original_sale_id IS NOT NULL`),
  check('rpf_kind_check', sql`kind IN ('collection', 'refund') AND ((kind = 'collection' AND original_sale_id IS NULL AND reason IS NULL) OR (kind = 'refund' AND original_sale_id IS NOT NULL AND original_sale_id <> sale_id AND reason IS NOT NULL AND btrim(reason) <> '' AND char_length(btrim(reason)) <= 1000))`),
  check('rpf_amounts_check', sql`currency IN ('KWD','BHD','OMR','AED','SAR','QAR') AND commission_bps BETWEEN 0 AND 10000 AND eligible_base >= 0 AND eligible_base < 'Infinity'::numeric AND restaurant_discount >= 0 AND restaurant_discount < 'Infinity'::numeric AND tax_amount >= 0 AND tax_amount < 'Infinity'::numeric AND gross_amount >= 0 AND gross_amount < 'Infinity'::numeric AND estimated_commission >= 0 AND estimated_commission < 'Infinity'::numeric AND estimated_commission <= eligible_base AND (NOT posted OR clearing_account_id IS NOT NULL) AND isfinite(confirmed_at)`),
]).enableRLS()

// One line of the statement of a platform invoice. A collection line carries
// the share of its sale line in the eligible base, the discount, the tax and
// the gross amount. A refund line also names the collection line it returns and
// where the returned units went: back to stock, to waste, or split between both.
export const restaurantPlatformFinancialLines = pgTable('restaurant_platform_financial_lines', {
  tenantId: uuid('tenant_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  saleId: uuid('sale_id').notNull(),
  saleItemId: uuid('sale_item_id').notNull(),
  originalSaleItemId: uuid('original_sale_item_id'),
  eligibleBase: decimal('eligible_base', { precision: 14, scale: 3 }).notNull(),
  discountShare: decimal('discount_share', { precision: 14, scale: 3 }).notNull(),
  taxShare: decimal('tax_share', { precision: 14, scale: 3 }).notNull(),
  grossShare: decimal('gross_share', { precision: 14, scale: 3 }).notNull(),
  restockQuantity: decimal('restock_quantity', { precision: 12, scale: 3 }).notNull().default('0'),
  wasteQuantity: decimal('waste_quantity', { precision: 12, scale: 3 }).notNull().default('0'),
}, t => [
  primaryKey({ name: 'rpfl_pk', columns: [t.tenantId, t.saleItemId] }),
  foreignKey({ name: 'rpfl_financial_fk', columns: [t.tenantId, t.branchId, t.saleId],
    foreignColumns: [restaurantPlatformFinancials.tenantId, restaurantPlatformFinancials.branchId, restaurantPlatformFinancials.saleId] }),
  foreignKey({ name: 'rpfl_sale_item_fk', columns: [t.tenantId, t.saleId, t.saleItemId],
    foreignColumns: [saleItems.tenantId, saleItems.saleId, saleItems.id] }),
  // A refund line names the collection line of the same tenant it returns.
  foreignKey({ name: 'rpfl_original_sale_item_fk', columns: [t.tenantId, t.originalSaleItemId], foreignColumns: [t.tenantId, t.saleItemId] }),
  unique('rpfl_branch_sale_item_key').on(t.tenantId, t.branchId, t.saleId, t.saleItemId),
  index('rpfl_sale_idx').on(t.tenantId, t.branchId, t.saleId),
  index('rpfl_original_line_idx').on(t.tenantId, t.originalSaleItemId).where(sql`original_sale_item_id IS NOT NULL`),
  check('rpfl_amounts_check', sql`eligible_base >= 0 AND eligible_base < 'Infinity'::numeric AND discount_share >= 0 AND discount_share < 'Infinity'::numeric AND tax_share >= 0 AND tax_share < 'Infinity'::numeric AND gross_share >= 0 AND gross_share < 'Infinity'::numeric AND restock_quantity >= 0 AND restock_quantity < 'Infinity'::numeric AND waste_quantity >= 0 AND waste_quantity < 'Infinity'::numeric AND (original_sale_item_id IS NULL OR original_sale_item_id <> sale_item_id)`),
]).enableRLS()

export const kitchenOrderItems = pgTable('kitchen_order_items', {
  stationPortionId: uuid('station_portion_id'),
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  kitchenOrderId: uuid('kitchen_order_id').notNull(),
  restaurantOrderItemId: uuid('restaurant_order_item_id').notNull(),
  submittedQuantity: integer('submitted_quantity'),
  legacyBaselineQuantity: integer('legacy_baseline_quantity'),
  status: kitchenOrderStatusEnum('status').notNull().default('pending'),
}, (table) => [
  foreignKey({ name: 'koi_portion', columns: [table.tenantId, table.kitchenOrderId, table.stationPortionId],
    foreignColumns: [kitchenStationPortions.tenantId, kitchenStationPortions.kitchenOrderId, kitchenStationPortions.id] }),
  unique('kitchenOrderItems_tenant_id_id_key').on(table.tenantId, table.id),
  unique('cd_allocation_key').on(table.tenantId, table.kitchenOrderId, table.restaurantOrderItemId, table.id),
  foreignKey({ name: 'koi_batch_fk', columns: [table.tenantId, table.kitchenOrderId], foreignColumns: [kitchenOrders.tenantId, kitchenOrders.id] }).onDelete('cascade'),
  foreignKey({ name: 'koi_line_fk', columns: [table.tenantId, table.restaurantOrderItemId], foreignColumns: [restaurantOrderItems.tenantId, restaurantOrderItems.id] }).onDelete('cascade'),
  check('koi_quantities', sql`${table.submittedQuantity} > 0 AND ${table.legacyBaselineQuantity} >= 0 AND num_nonnulls(${table.submittedQuantity}, ${table.legacyBaselineQuantity}) <= 1`),
  uniqueIndex('koi_verified_line').on(table.tenantId, table.kitchenOrderId, table.restaurantOrderItemId).where(sql`${table.submittedQuantity} IS NOT NULL`),
  index('koi_line').on(table.tenantId, table.restaurantOrderItemId),
])

export const restaurantOrderItemVoids = pgTable('restaurant_order_item_voids', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  correctionId: uuid('correction_id').notNull(),
  restaurantOrderId: uuid('restaurant_order_id').notNull(),
  restaurantOrderItemId: uuid('restaurant_order_item_id').notNull(),
  kitchenOrderItemId: uuid('kitchen_order_item_id').notNull(),
  quantity: integer('quantity').notNull(),
  unitPrice: decimal('unit_price', { precision: 14, scale: 3 }).notNull(),
  value: decimal('value', { precision: 16, scale: 3 }).notNull(),
  reason: text('reason').notNull(),
  voidedBy: uuid('voided_by').notNull(),
  voidedAt: timestamp('voided_at', { withTimezone: true }).notNull(),
  posOpeningEntryId: uuid('pos_opening_entry_id'),
  acknowledgedBy: uuid('acknowledged_by'),
  acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
}, t => [
  foreignKey({ name: 'restaurant_order_item_voids_tenant_id_fkey', columns: [t.tenantId], foreignColumns: [tenants.id] }),
  unique('void_correction').on(t.tenantId, t.correctionId, t.kitchenOrderItemId),
  check('void_amount', sql`${t.quantity} > 0 AND ${t.unitPrice} >= 0 AND ${t.value} = ${t.unitPrice} * ${t.quantity}`),
  check('void_ack', sql`(${t.acknowledgedAt} IS NULL) = (${t.acknowledgedBy} IS NULL)`),
  foreignKey({ name: 'restaurant_order_item_voids_tenant_id_branch_id_restaurant_fkey', columns: [t.tenantId, t.branchId, t.restaurantOrderId], foreignColumns: [restaurantOrders.tenantId, restaurantOrders.branchId, restaurantOrders.id] }).onDelete('cascade'),
  foreignKey({ name: 'restaurant_order_item_voids_tenant_id_restaurant_order_ite_fkey', columns: [t.tenantId, t.restaurantOrderItemId], foreignColumns: [restaurantOrderItems.tenantId, restaurantOrderItems.id] }).onDelete('cascade'),
  foreignKey({ name: 'restaurant_order_item_voids_tenant_id_kitchen_order_item_i_fkey', columns: [t.tenantId, t.kitchenOrderItemId], foreignColumns: [kitchenOrderItems.tenantId, kitchenOrderItems.id] }).onDelete('cascade'),
  foreignKey({ name: 'restaurant_order_item_voids_tenant_id_voided_by_fkey', columns: [t.tenantId, t.voidedBy], foreignColumns: [users.tenantId, users.id] }),
  foreignKey({ name: 'restaurant_order_item_voids_tenant_id_acknowledged_by_fkey', columns: [t.tenantId, t.acknowledgedBy], foreignColumns: [users.tenantId, users.id] }),
  // The migration limits SET NULL to the opening column.
  foreignKey({ name: 'restaurant_order_item_voids_tenant_id_branch_id_pos_openin_fkey', columns: [t.tenantId, t.branchId, t.posOpeningEntryId], foreignColumns: [posOpeningEntries.tenantId, posOpeningEntries.branchId, posOpeningEntries.id] }).onDelete('set null'),
  index('void_allocation').on(t.tenantId, t.kitchenOrderItemId),
  index('void_daily').on(t.tenantId, t.branchId, t.voidedAt, t.voidedBy),
  index('void_shift').on(t.tenantId, t.posOpeningEntryId, t.voidedBy),
  index('void_outstanding').on(t.tenantId, t.branchId, t.voidedAt).where(sql`${t.acknowledgedAt} IS NULL`),
])

// ============================================
// Recipes & Waste Log (Restaurant / Food Cost)
// ============================================
export const recipes = pgTable('recipes', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  itemId: uuid('item_id').references(() => items.id),
  name: varchar('name', { length: 255 }).notNull(),
  description: text('description'),
  yieldQuantity: decimal('yield_quantity', { precision: 12, scale: 2 }).notNull().default('1'),
  yieldUnit: varchar('yield_unit', { length: 50 }).default('portion'),
  preparationTime: integer('preparation_time'),
  instructions: text('instructions'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('recipes_tenant_idx').on(table.tenantId),
  uniqueIndex('recipes_tenant_item_idx').on(table.tenantId, table.itemId).where(sql`${table.itemId} IS NOT NULL`),
])

export const recipeIngredients = pgTable('recipe_ingredients', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  recipeId: uuid('recipe_id').notNull().references(() => recipes.id, { onDelete: 'cascade' }),
  ingredientItemId: uuid('ingredient_item_id').notNull().references(() => items.id),
  quantity: decimal('quantity', { precision: 12, scale: 4 }).notNull(),
  unit: varchar('unit', { length: 50 }).notNull().default('pcs'),
  itemUnitId: uuid('item_unit_id'),
  conversionFactor: decimal('conversion_factor', { precision: 20, scale: 9 }),
  baseQuantity: decimal('base_quantity', { precision: 32, scale: 13 }),
  baseUnitCode: varchar('base_unit_code', { length: 50 }),
  unitVersion: integer('unit_version'),
  quantityIncrement: decimal('quantity_increment', { precision: 12, scale: 4 }),
  wastePercentage: decimal('waste_percentage', { precision: 5, scale: 2 }).default('0'),
  notes: text('notes'),
  sortOrder: integer('sort_order').default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('recipe_ingredients_recipe_idx').on(table.recipeId),
  index('recipe_ingredients_tenant_item_unit_idx').on(table.tenantId, table.ingredientItemId, table.itemUnitId),
  foreignKey({ name: 'recipe_ingredients_item_unit_fk', columns: [table.tenantId, table.ingredientItemId, table.itemUnitId], foreignColumns: [itemUnits.tenantId, itemUnits.itemId, itemUnits.id] }),
  check('recipe_ingredients_uom_snapshot_complete', sql`(item_unit_id IS NULL AND conversion_factor IS NULL AND base_quantity IS NULL AND base_unit_code IS NULL AND unit_version IS NULL AND quantity_increment IS NULL) OR (item_unit_id IS NOT NULL AND conversion_factor IS NOT NULL AND base_quantity IS NOT NULL AND base_unit_code IS NOT NULL AND unit_version IS NOT NULL AND quantity_increment IS NOT NULL)`),
  check('recipe_ingredients_uom_values', sql`conversion_factor IS NULL OR (conversion_factor > 0 AND conversion_factor < 'Infinity'::numeric AND quantity_increment > 0 AND quantity_increment < 'Infinity'::numeric AND unit_version > 0 AND base_quantity >= 0 AND base_quantity < 'Infinity'::numeric AND btrim(base_unit_code) <> '')`),
])

export const wasteLog = pgTable('waste_log', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  itemId: uuid('item_id').notNull().references(() => items.id),
  quantity: decimal('quantity', { precision: 12, scale: 4 }).notNull(),
  unit: varchar('unit', { length: 50 }).notNull().default('pcs'),
  itemUnitId: uuid('item_unit_id'),
  conversionFactor: decimal('conversion_factor', { precision: 20, scale: 9 }),
  baseQuantity: decimal('base_quantity', { precision: 32, scale: 13 }),
  baseUnitCode: varchar('base_unit_code', { length: 50 }),
  unitVersion: integer('unit_version'),
  quantityIncrement: decimal('quantity_increment', { precision: 12, scale: 4 }),
  reason: varchar('reason', { length: 100 }).notNull(),
  notes: text('notes'),
  costAmount: decimal('cost_amount', { precision: 14, scale: 3 }),
  recordedBy: uuid('recorded_by').references(() => users.id),
  recordedAt: timestamp('recorded_at').defaultNow().notNull(),
  // Station 5.8 (023): the platform refund that wrote this entry. All four
  // columns are NULL together on every entry a person wrote by hand.
  branchId: uuid('branch_id'),
  sourceSaleId: uuid('source_sale_id'),
  sourceSaleItemId: uuid('source_sale_item_id'),
  sourceOperationKey: uuid('source_operation_key'),
}, (table) => [
  index('waste_log_item_idx').on(table.itemId),
  index('waste_log_recorded_at_idx').on(table.recordedAt),
  index('waste_log_tenant_idx').on(table.tenantId),
  index('waste_log_tenant_item_unit_idx').on(table.tenantId, table.itemId, table.itemUnitId),
  foreignKey({ name: 'waste_log_item_unit_fk', columns: [table.tenantId, table.itemId, table.itemUnitId], foreignColumns: [itemUnits.tenantId, itemUnits.itemId, itemUnits.id] }),
  check('waste_log_uom_snapshot_complete', sql`(item_unit_id IS NULL AND conversion_factor IS NULL AND base_quantity IS NULL AND base_unit_code IS NULL AND unit_version IS NULL AND quantity_increment IS NULL) OR (item_unit_id IS NOT NULL AND conversion_factor IS NOT NULL AND base_quantity IS NOT NULL AND base_unit_code IS NOT NULL AND unit_version IS NOT NULL AND quantity_increment IS NOT NULL)`),
  check('waste_log_uom_values', sql`conversion_factor IS NULL OR (conversion_factor > 0 AND conversion_factor < 'Infinity'::numeric AND quantity_increment > 0 AND quantity_increment < 'Infinity'::numeric AND unit_version > 0 AND base_quantity >= 0 AND base_quantity < 'Infinity'::numeric AND btrim(base_unit_code) <> '')`),
  // Station 5.8 (023): the platform refund behind an entry. The tenant is on
  // both sides of both links.
  check('waste_log_platform_source_check', sql`num_nonnulls(branch_id, source_sale_id, source_sale_item_id, source_operation_key) IN (0, 4)`),
  foreignKey({ name: 'waste_log_branch_fk', columns: [table.tenantId, table.branchId], foreignColumns: [branches.tenantId, branches.id] }),
  foreignKey({ name: 'waste_log_platform_financial_line_fk', columns: [table.tenantId, table.branchId, table.sourceSaleId, table.sourceSaleItemId],
    foreignColumns: [restaurantPlatformFinancialLines.tenantId, restaurantPlatformFinancialLines.branchId, restaurantPlatformFinancialLines.saleId, restaurantPlatformFinancialLines.saleItemId] }),
  // One waste entry per refund line and command: a command that reaches the
  // server twice writes one entry.
  uniqueIndex('waste_log_platform_operation_line_uidx').on(table.tenantId, table.sourceOperationKey, table.sourceSaleItemId)
    .where(sql`source_operation_key IS NOT NULL`),
  index('waste_log_source_sale_idx').on(table.tenantId, table.sourceSaleId).where(sql`source_sale_id IS NOT NULL`),
  // Station 5.8 (023): one waste entry per line of an invoice, whatever the
  // command that wrote it.
  uniqueIndex('waste_log_platform_source_line_uidx').on(table.tenantId, table.sourceSaleId, table.sourceSaleItemId)
    .where(sql`source_sale_item_id IS NOT NULL`),
])

export const reservations = pgTable('reservations', {
  ...sourcePolicy(),
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  customerId: uuid('customer_id').references(() => customers.id),
  customerName: varchar('customer_name', { length: 255 }),
  customerPhone: varchar('customer_phone', { length: 50 }),
  customerEmail: varchar('customer_email', { length: 255 }),
  tableId: uuid('table_id').references(() => restaurantTables.id),
  reservationDate: date('reservation_date').notNull(),
  reservationTime: time('reservation_time').notNull(),
  partySize: integer('party_size').notNull().default(2),
  estimatedDuration: integer('estimated_duration').default(60),
  status: reservationStatusEnum('status').notNull().default('pending'),
  notes: text('notes'),
  specialRequests: text('special_requests'),
  source: varchar('source', { length: 50 }).default('walk_in'),
  confirmationCode: varchar('confirmation_code', { length: 20 }),
  waitlistPosition: integer('waitlist_position'),
  estimatedSeatingTime: timestamp('estimated_seating_time'),
  reminderSentAt: timestamp('reminder_sent_at'),
  confirmationSentAt: timestamp('confirmation_sent_at'),
  cancellationReason: text('cancellation_reason'),
  cancelledAt: timestamp('cancelled_at'),
  restaurantOrderId: uuid('restaurant_order_id').references(() => restaurantOrders.id),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow(),
}, (table) => [
  index('idx_reservations_confirmation').on(table.confirmationCode).where(sql`${table.confirmationCode} IS NOT NULL`),
  index('idx_reservations_date').on(table.tenantId, table.reservationDate),
  index('idx_reservations_status').on(table.tenantId, table.status),
  uniqueIndex('policy_owner_reservations').on(table.tenantId, table.id),
  check('reservations_policy_cursor_valid', sql`policy_cursor >= 0`),
  check('reservations_policy_revision_valid', sql`policy_revision >= 0`),
])

// ==================== LAYAWAY ====================

export const layaways = pgTable('layaways', {
  ...sourcePolicy(),
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  layawayNo: varchar('layaway_no', { length: 50 }).notNull(),
  customerId: uuid('customer_id').notNull().references(() => customers.id),
  subtotal: decimal('subtotal', { precision: 14, scale: 3 }).notNull(),
  taxAmount: decimal('tax_amount', { precision: 14, scale: 3 }).notNull().default('0'),
  taxBreakdown: jsonb('tax_breakdown'),
  taxTemplateId: uuid('tax_template_id').references(() => taxTemplates.id, { onDelete: 'set null' }),
  total: decimal('total', { precision: 14, scale: 3 }).notNull(),
  depositAmount: decimal('deposit_amount', { precision: 14, scale: 3 }).notNull(),
  paidAmount: decimal('paid_amount', { precision: 14, scale: 3 }).notNull().default('0'),
  balanceDue: decimal('balance_due', { precision: 14, scale: 3 }).notNull(),
  status: layawayStatusEnum('status').notNull().default('active'),
  dueDate: date('due_date'),
  notes: text('notes'),
  cancellationReason: text('cancellation_reason'),
  cancelledAt: timestamp('cancelled_at'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_layaways_status').on(table.status),
  index('idx_layaways_tax_template_id').on(table.taxTemplateId).where(sql`${table.taxTemplateId} IS NOT NULL`),
  uniqueIndex('policy_owner_layaways').on(table.tenantId, table.id),
  check('layaways_policy_cursor_valid', sql`policy_cursor >= 0`),
  check('layaways_policy_revision_valid', sql`policy_revision >= 0`),
])

export const layawayItems = pgTable('layaway_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  layawayId: uuid('layaway_id').notNull().references(() => layaways.id),
  itemId: uuid('item_id').references(() => items.id),
  itemName: varchar('item_name', { length: 255 }).notNull(),
  quantity: decimal('quantity', { precision: 12, scale: 3 }).notNull(),
  ...uomCommercialSnapshotColumns(),
  pricingBaseAmount: decimal('pricing_base_amount', { precision: 14, scale: 3 }),
  unitPrice: decimal('unit_price', { precision: 14, scale: 3 }).notNull(),
  taxRate: decimal('tax_rate', { precision: 5, scale: 2 }).notNull().default('0'),
  taxAmount: decimal('tax_amount', { precision: 16, scale: 3 }).notNull().default('0'),
  taxTemplateId: uuid('tax_template_id'),
  taxBreakdown: jsonb('tax_breakdown'),
  total: decimal('total', { precision: 14, scale: 3 }).notNull(),
}, (table) => [
  index('layaway_items_tenant_item_unit_idx').on(table.tenantId, table.itemUnitId),
  foreignKey({ name: 'layaway_items_item_unit_fk', columns: [table.tenantId, table.itemId, table.itemUnitId], foreignColumns: [itemUnits.tenantId, itemUnits.itemId, itemUnits.id] }),
  check('layaway_items_uom_snapshot_complete', sql`(item_unit_id IS NULL AND unit_code IS NULL AND base_unit_code IS NULL AND conversion_factor IS NULL AND quantity_increment IS NULL AND unit_version IS NULL AND base_quantity IS NULL) OR (item_unit_id IS NOT NULL AND unit_code IS NOT NULL AND base_unit_code IS NOT NULL AND conversion_factor IS NOT NULL AND quantity_increment IS NOT NULL AND unit_version IS NOT NULL AND base_quantity IS NOT NULL)`),
  check('layaway_items_uom_item_required', sql`item_unit_id IS NULL OR item_id IS NOT NULL`),
  check('layaway_items_uom_values', sql`conversion_factor IS NULL OR (conversion_factor > 0 AND conversion_factor < 'Infinity'::numeric AND quantity_increment > 0 AND quantity_increment < 'Infinity'::numeric AND unit_version > 0 AND base_quantity >= 0 AND base_quantity < 'Infinity'::numeric AND btrim(unit_code) <> '' AND btrim(base_unit_code) <> '')`),
  check('layaway_items_pricing_basis', sql`pricing_base_amount IS NULL OR (pricing_base_amount >= 0 AND pricing_base_amount < 'Infinity'::numeric)`),
])

export const layawayPayments = pgTable('layaway_payments', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  layawayId: uuid('layaway_id').notNull().references(() => layaways.id),
  amount: decimal('amount', { precision: 14, scale: 3 }).notNull(),
  paymentMethod: paymentMethodEnum('payment_method').notNull(),
  reference: varchar('reference', { length: 255 }),
  receivedBy: uuid('received_by').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

// ==================== GIFT CARDS ====================

export const giftCards = pgTable('gift_cards', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  cardNumber: varchar('card_number', { length: 50 }).notNull(),
  pin: varchar('pin', { length: 10 }),
  initialBalance: decimal('initial_balance', { precision: 14, scale: 3 }).notNull(),
  currentBalance: decimal('current_balance', { precision: 14, scale: 3 }).notNull(),
  status: giftCardStatusEnum('status').notNull().default('inactive'),
  expiryDate: date('expiry_date'),
  issuedTo: uuid('issued_to').references(() => customers.id),
  createdBy: uuid('created_by').references(() => users.id),
  purchaseSaleId: uuid('purchase_sale_id').references(() => sales.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('idx_gift_cards_status').on(table.status),
])

export const giftCardTransactions = pgTable('gift_card_transactions', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  giftCardId: uuid('gift_card_id').notNull().references(() => giftCards.id),
  type: varchar('type', { length: 50 }).notNull(),
  amount: decimal('amount', { precision: 14, scale: 3 }).notNull(),
  balanceAfter: decimal('balance_after', { precision: 14, scale: 3 }).notNull(),
  saleId: uuid('sale_id').references(() => sales.id),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

// ==================== LOYALTY ====================

export const loyaltyTiers = pgTable('loyalty_tiers', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  name: varchar('name', { length: 100 }).notNull(),
  tier: loyaltyTierEnum('tier').notNull(),
  minPoints: integer('min_points').notNull().default(0),
  earnRate: decimal('earn_rate', { precision: 6, scale: 2 }).notNull(),
  redeemRate: decimal('redeem_rate', { precision: 6, scale: 2 }).notNull(),
  isActive: boolean('is_active').notNull().default(true),
})

export const loyaltyTransactions = pgTable('loyalty_transactions', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  customerId: uuid('customer_id').notNull().references(() => customers.id),
  type: varchar('type', { length: 50 }).notNull(),
  points: integer('points').notNull(),
  balanceAfter: integer('balance_after').notNull(),
  saleId: uuid('sale_id').references(() => sales.id),
  notes: text('notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

// ==================== COMMISSIONS ====================

export const commissionRates = pgTable('commission_rates', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  userId: uuid('user_id').references(() => users.id),
  serviceTypeId: uuid('service_type_id').references(() => serviceTypes.id),
  categoryId: uuid('category_id').references(() => categories.id),
  rate: decimal('rate', { precision: 14, scale: 3 }).notNull(),
  rateType: varchar('rate_type', { length: 20 }).notNull().default('percentage'),
  isActive: boolean('is_active').notNull().default(true),
})

export const commissions = pgTable('commissions', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  userId: uuid('user_id').notNull().references(() => users.id),
  saleId: uuid('sale_id').references(() => sales.id),
  workOrderId: uuid('work_order_id').references(() => workOrders.id),
  itemName: varchar('item_name', { length: 255 }),
  amount: decimal('amount', { precision: 14, scale: 3 }).notNull(),
  rate: decimal('rate', { precision: 14, scale: 3 }).notNull(),
  rateType: varchar('rate_type', { length: 20 }).notNull(),
  commissionAmount: decimal('commission_amount', { precision: 14, scale: 3 }).notNull(),
  status: commissionStatusEnum('status').notNull().default('pending'),
  payoutId: uuid('payout_id'),
  approvedBy: uuid('approved_by').references(() => users.id),
  approvedAt: timestamp('approved_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

export const commissionPayouts = pgTable('commission_payouts', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  payoutNo: varchar('payout_no', { length: 50 }).notNull(),
  userId: uuid('user_id').notNull().references(() => users.id),
  periodStart: date('period_start'),
  periodEnd: date('period_end'),
  totalAmount: decimal('total_amount', { precision: 14, scale: 3 }).notNull(),
  commissionsCount: integer('commissions_count').notNull(),
  status: payoutStatusEnum('status').notNull().default('draft'),
  paymentMethod: varchar('payment_method', { length: 50 }),
  paymentReference: varchar('payment_reference', { length: 255 }),
  paidAt: timestamp('paid_at'),
  paidBy: uuid('paid_by').references(() => users.id),
  approvedBy: uuid('approved_by').references(() => users.id),
  approvedAt: timestamp('approved_at'),
  notes: text('notes'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  salarySlipId: uuid('salary_slip_id'),

  // ---- Station 4.6: the salon commission statement (data-model.md section 2) ----
  //
  // The header of the auto-service payout keeps every column it had. The salon
  // statement shares the payout identity, the numbering and the lifecycle enum,
  // and adds the columns below; they stay NULL on a legacy row, and the salon
  // constraints of drizzle/0160_salon_commission_statements.sql only apply when
  // origin is 'salon'.
  //
  // origin: 'legacy' for every payout that existed before the station and for
  // every payout the auto-service workflow writes; 'salon' for a statement.
  origin: text('origin').notNull().default('legacy'),
  // The name of the employee, frozen at approval.
  employeeName: text('employee_name'),
  // One of the six GCC currencies.
  currency: varchar('currency', { length: 3 }),
  // 1 for the primary statement of a month, 2 and up for its supplements.
  edition: integer('edition'),
  // Null in draft, then 'payable', 'closed_zero' or 'carry_forward'.
  disposition: text('disposition'),
  // The exact amount the bank transfer settled, at the precision of the currency.
  settledAmount: decimal('settled_amount', { precision: 14, scale: 3 }),
  // True when the settlement posted its voucher, false when auto-post was off.
  autoPosted: boolean('auto_posted'),
  // Exactly 'posting skipped: auto-post off' when no voucher was posted.
  postingNote: text('posting_note'),
}, (table) => [
  // The target of the tenant-qualified foreign keys of salon_statement_lines.
  uniqueIndex('commission_payouts_tenant_id_id_user_id_uq').on(table.tenantId, table.id, table.userId),
  uniqueIndex('salon_payout_tenant_id_uq').on(table.tenantId, table.id),
  // One edition of a month per employee and currency.
  uniqueIndex('salon_payout_edition_uq')
    .on(table.tenantId, table.userId, table.currency, table.periodStart, table.edition)
    .where(sql`${table.origin} = 'salon'`),
  // One active draft per employee, currency and month.
  uniqueIndex('salon_payout_active_draft_uq')
    .on(table.tenantId, table.userId, table.currency, table.periodStart)
    .where(sql`${table.origin} = 'salon' AND ${table.status} = 'draft'::payout_status`),
  // The lifecycle and the state combinations of a salon statement
  // (data-model.md section 2). The very same definition lives in
  // drizzle/0160_salon_commission_statements.sql: the database enforces it,
  // and the schema of the repository declares it, so the definition of the
  // constraint does not live in one of them only (P2-2 of the review of the
  // station).
  //
  // The check is total: a NULL never passes it, so a statement without a
  // currency, without a disposition or without the note of a skipped posting
  // is refused and not stored.
  check(
    'salon_payout_statement_ck',
    sql`${table.origin} IN ('legacy', 'salon')
      AND (
        ${table.origin} = 'legacy'
        OR (
          ${table.employeeName} IS NOT NULL AND length(btrim(${table.employeeName})) > 0
          AND ${table.currency} IS NOT NULL
          AND ${table.currency} IN ('KWD', 'BHD', 'OMR', 'SAR', 'AED', 'QAR')
          AND ${table.periodStart} IS NOT NULL AND ${table.periodEnd} IS NOT NULL
          AND extract(day FROM ${table.periodStart}) = 1
          AND ${table.periodEnd} = (date_trunc('month', ${table.periodStart}::timestamp) + interval '1 month' - interval '1 day')::date
          AND ${table.edition} IS NOT NULL AND ${table.edition} >= 1
          AND ${table.commissionsCount} >= 1
          AND ${table.createdBy} IS NOT NULL
          AND ${table.salarySlipId} IS NULL
          AND ${table.status} IN ('draft', 'approved', 'paid')
          AND (
            (
              ${table.status} = 'draft'
              AND ${table.approvedBy} IS NULL AND ${table.approvedAt} IS NULL
              AND ${table.disposition} IS NULL
              AND ${table.paidBy} IS NULL AND ${table.paidAt} IS NULL
              AND ${table.paymentMethod} IS NULL AND ${table.paymentReference} IS NULL
              AND ${table.settledAmount} IS NULL
              AND ${table.autoPosted} IS NULL AND ${table.postingNote} IS NULL
            )
            OR (
              ${table.status} = 'approved'
              AND ${table.approvedBy} IS NOT NULL AND ${table.approvedAt} IS NOT NULL
              AND ${table.disposition} IS NOT NULL
              AND ${table.disposition} IN ('payable', 'closed_zero', 'carry_forward')
              AND ${table.paidBy} IS NULL AND ${table.paidAt} IS NULL
              AND ${table.paymentMethod} IS NULL AND ${table.paymentReference} IS NULL
              AND ${table.settledAmount} IS NULL
              AND ${table.autoPosted} IS NULL AND ${table.postingNote} IS NULL
            )
            OR (
              -- A paid statement settles an amount: it is PAYABLE and never
              -- carried forward.
              ${table.status} = 'paid'
              AND ${table.approvedBy} IS NOT NULL AND ${table.approvedAt} IS NOT NULL
              AND ${table.disposition} IS NOT NULL AND ${table.disposition} = 'payable'
              AND ${table.paidBy} IS NOT NULL AND ${table.paidAt} IS NOT NULL
              AND ${table.paymentMethod} IS NOT NULL
              AND ${table.paymentMethod} = 'bank_transfer'
              AND ${table.paymentReference} IS NOT NULL
              AND ${table.paymentReference} = btrim(${table.paymentReference})
              AND length(${table.paymentReference}) BETWEEN 1 AND 255
              AND ${table.settledAmount} IS NOT NULL AND ${table.settledAmount} > 0
              -- The settled amount is the exact approved amount rounded at the
              -- precision of the currency of the statement: the three decimals
              -- of KWD, BHD and OMR, the two of SAR, AED and QAR. A settlement
              -- may never settle another amount (P2-3 of the review of the
              -- station).
              AND ${table.settledAmount} = round(${table.totalAmount}, CASE WHEN ${table.currency} IN ('KWD', 'BHD', 'OMR') THEN 3 ELSE 2 END)
              AND ${table.autoPosted} IS NOT NULL
              AND (
                (${table.autoPosted} AND ${table.postingNote} IS NULL)
                OR (
                  NOT ${table.autoPosted} AND ${table.postingNote} IS NOT NULL
                  AND ${table.postingNote} = 'posting skipped: auto-post off'
                )
              )
            )
          )
        )
      )`,
  ),
])

// ==================== COMMISSION PLANS (station 4.4) ====================

// The commission rules of the staff (station 4.4).
//
// Three tables, one decision of the owner (2026-12-10, choice S4, option 2):
// the old commission_rates stays untouched for the auto service, and the salon
// gets its own rules.
//
// - commission_plans: the named rule set a manager writes. It carries the
//   editable body of the plan.
// - commission_plan_versions: the assignment of a plan to a staff member from
//   a date, with the body frozen at the moment of the assignment. The engine
//   never reads the plan head: it reads the versions.
// - commission_service_overrides: the exception of one service for one staff
//   member. It beats the plan of the staff member (owner decision, 2026-12-10,
//   choice P1).
//
// The body of a plan is the shape the engine validates
// (src/lib/commissions/engine/plan-wire.ts): a base component, the tiers and
// the package sale. The thresholds and the fixed amounts are text, so a
// thousandth of a currency unit is never lost in the jsonb. The API writes the
// body only after validateWireCommissionPlan has accepted it.

export const commissionPlans = pgTable('commission_plans', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  name: varchar('name', { length: 255 }).notNull(),
  description: text('description'),
  // The body of the plan as it is written in the builder screen. A version
  // freezes its own copy, so an edit here never touches a period that is
  // already computed.
  plan: jsonb('plan').$type<CommissionPlanWire>().notNull(),
  isActive: boolean('is_active').notNull().default(true),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index('idx_commission_plans_tenant_id').on(table.tenantId),
  index('idx_commission_plans_tenant_active').on(table.tenantId, table.isActive),
  // The target of the composite foreign key of commission_plan_versions.
  unique('commission_plans_tenant_id_id_key').on(table.tenantId, table.id),
  // The name of a plan is unique inside the company, so the list of the plans
  // never shows two plans a reader cannot tell apart.
  unique('commission_plans_tenant_id_name_key').on(table.tenantId, table.name),
  check('commission_plans_plan_object_check', sql`jsonb_typeof(${table.plan}) = 'object'`),
  // The body carries the three parts of the plan, and every part is an
  // object: a part that is a JSON null is not a part, and the engine would
  // read it as a body it cannot understand.
  check(
    'commission_plans_plan_parts_check',
    sql`${table.plan} ? 'base' AND ${table.plan} ? 'tiers' AND ${table.plan} ? 'package_sale' AND jsonb_typeof(${table.plan}->'base') = 'object' AND jsonb_typeof(${table.plan}->'tiers') = 'object' AND jsonb_typeof(${table.plan}->'package_sale') = 'object'`,
  ),
  // The tiers are either off, or a mode and an accumulator and a list of
  // steps. The check is total: a NULL never passes it, so a body that
  // enables the tiers without them is refused and not stored.
  check(
    'commission_plans_tiers_shape_check',
    sql`COALESCE(
      (${table.plan}->'tiers'->>'enabled') IS DISTINCT FROM 'true'
      OR (
        (${table.plan}->'tiers'->>'mode') IN ('MARGINAL','WHOLE')
        AND (${table.plan}->'tiers'->>'accumulator') IN ('AMOUNT','SESSIONS')
        AND jsonb_typeof(${table.plan}->'tiers'->'steps') = 'array'
        AND jsonb_array_length(
          CASE
            WHEN jsonb_typeof(${table.plan}->'tiers'->'steps') = 'array'
              THEN ${table.plan}->'tiers'->'steps'
            ELSE '[]'::jsonb
          END
        ) > 0
      ),
      false
    )`,
  ),
  // The whole mode of 4.4 is the single percentage of the revenue: one band,
  // from zero, measured by the amount, and the rate is a percentage.
  //
  // The shape belongs to the tiers that are ON: a plan whose tiers are off
  // carries no bands, so there is nothing to shape. The API reads the same
  // way (wholeTiersAreSingleBand in src/lib/commissions/rules.ts).
  check(
    'commission_plans_whole_shape_check',
    sql`COALESCE(
      (${table.plan}->'tiers'->>'enabled') IS DISTINCT FROM 'true'
      OR (
        (${table.plan}->'tiers'->>'mode') IS DISTINCT FROM 'WHOLE'
        OR (
          (${table.plan}->'tiers'->>'accumulator') = 'AMOUNT'
          AND jsonb_array_length(
            CASE
              WHEN jsonb_typeof(${table.plan}->'tiers'->'steps') = 'array'
                THEN ${table.plan}->'tiers'->'steps'
              ELSE '[]'::jsonb
            END
          ) = 1
          AND (${table.plan}->'tiers'->'steps'->0->'from'->>'kind') = 'AMOUNT'
          AND (${table.plan}->'tiers'->'steps'->0->'calc'->>'kind') = 'PCT'
          AND CASE
            WHEN jsonb_typeof(${table.plan}->'tiers'->'steps'->0->'from'->'value') = 'number'
              THEN (${table.plan}->'tiers'->'steps'->0->'from'->>'value')::numeric = 0
            WHEN (${table.plan}->'tiers'->'steps'->0->'from'->>'value') ~ '^[0-9]+(\\.[0-9]+)?$'
              THEN (${table.plan}->'tiers'->'steps'->0->'from'->>'value')::numeric = 0
            ELSE false
          END
        )
      ),
      false
    )`,
  ),
  // A component that is enabled carries a calculation of a known kind.
  check(
    'commission_plans_base_shape_check',
    sql`COALESCE(
      (${table.plan}->'base'->>'enabled') IS DISTINCT FROM 'true'
      OR (
        jsonb_typeof(${table.plan}->'base'->'calc') = 'object'
        AND (${table.plan}->'base'->'calc'->>'kind') IN ('PCT','FIXED')
      ),
      false
    )`,
  ),
  check(
    'commission_plans_package_sale_shape_check',
    sql`COALESCE(
      (${table.plan}->'package_sale'->>'enabled') IS DISTINCT FROM 'true'
      OR (
        jsonb_typeof(${table.plan}->'package_sale'->'calc') = 'object'
        AND (${table.plan}->'package_sale'->'calc'->>'kind') IN ('PCT','FIXED')
      ),
      false
    )`,
  ),
  // Every percentage of the body is between 0 and 10000 basis points.
  check(
    'commission_plans_pct_bounds_check',
    sql`NOT jsonb_path_exists(${table.plan}, '$.**.calc ? (@.kind == "PCT" && (!exists(@.bps) || @.bps < 0 || @.bps > 10000))')`,
  ),
  // Every threshold of the body is an amount, a number of sessions or a
  // salary multiplier.
  check(
    'commission_plans_threshold_kind_check',
    sql`NOT jsonb_path_exists(${table.plan}, '$.**.from ? (!(@.kind == "AMOUNT" || @.kind == "SESSIONS" || @.kind == "SALARY_MULTIPLE"))')`,
  ),
])

// The versions of a plan: the assignment of a plan to a staff member from a
// date (station 4.4).
//
// A version is a snapshot: the body of the plan at the moment of the
// assignment, the date it starts at, and the sequence number of the staff
// member. The engine picks the version of a staff member by the business date
// of the line, then by the newest creation, then by the greatest version; it
// never sorts by the effective date to choose the winner.
//
// A version that is in effect is never edited: a change is a new version with
// a later date. The database refuses the update of a version whose date has
// arrived (see drizzle/0153_salon_commission_plans.sql).

export const commissionPlanVersions = pgTable('commission_plan_versions', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  planId: uuid('plan_id').notNull(),
  // The staff member the version belongs to.
  userId: uuid('user_id').notNull(),
  // The sequence of the versions of one staff member: the greatest number is
  // the newest when two versions carry the same creation time.
  version: integer('version').notNull(),
  // The business date the version starts at. The engine decides the date of
  // every line before it reads the versions.
  effectiveFrom: date('effective_from').notNull(),
  // A whole period version applies to the whole month of its effective date,
  // not only to the days after it.
  wholePeriod: boolean('whole_period').notNull().default(false),
  // The frozen body of the plan, in the shape of the engine.
  plan: jsonb('plan').$type<CommissionPlanWire>().notNull(),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index('idx_commission_plan_versions_tenant_user').on(table.tenantId, table.userId),
  index('idx_commission_plan_versions_tenant_plan').on(table.tenantId, table.planId),
  // The target of the composite foreign keys that point at a version.
  unique('commission_plan_versions_tenant_id_id_key').on(table.tenantId, table.id),
  // The sequence of the versions of one staff member never repeats.
  unique('commission_plan_versions_tenant_id_user_id_version_key')
    .on(table.tenantId, table.userId, table.version),
  // Station 4.5: the target of the foreign key of the ledger that names the
  // version and the staff member it was selected for.
  uniqueIndex('sc_version_staff_uq').on(table.tenantId, table.userId, table.id),
  // The plan and the version belong to the same company.
  foreignKey({
    name: 'commission_plan_versions_plan_fk',
    columns: [table.tenantId, table.planId],
    foreignColumns: [commissionPlans.tenantId, commissionPlans.id],
  }).onDelete('cascade'),
  // The staff member is deactivated, never deleted, so the reference refuses
  // the delete.
  foreignKey({
    name: 'commission_plan_versions_user_fk',
    columns: [table.tenantId, table.userId],
    foreignColumns: [users.tenantId, users.id],
  }),
  check('commission_plan_versions_version_check', sql`${table.version} >= 1`),
  check('commission_plan_versions_effective_from_check', sql`${table.effectiveFrom} >= DATE '2000-01-01'`),
  check('commission_plan_versions_plan_object_check', sql`jsonb_typeof(${table.plan}) = 'object'`),
  // The body carries the three parts of the plan, and every part is an
  // object: a part that is a JSON null is not a part, and the engine would
  // read it as a body it cannot understand.
  check(
    'commission_plan_versions_plan_parts_check',
    sql`${table.plan} ? 'base' AND ${table.plan} ? 'tiers' AND ${table.plan} ? 'package_sale' AND jsonb_typeof(${table.plan}->'base') = 'object' AND jsonb_typeof(${table.plan}->'tiers') = 'object' AND jsonb_typeof(${table.plan}->'package_sale') = 'object'`,
  ),
  // The tiers are either off, or a mode and an accumulator and a list of
  // steps. The check is total: a NULL never passes it, so a body that
  // enables the tiers without them is refused and not stored.
  check(
    'commission_plan_versions_tiers_shape_check',
    sql`COALESCE(
      (${table.plan}->'tiers'->>'enabled') IS DISTINCT FROM 'true'
      OR (
        (${table.plan}->'tiers'->>'mode') IN ('MARGINAL','WHOLE')
        AND (${table.plan}->'tiers'->>'accumulator') IN ('AMOUNT','SESSIONS')
        AND jsonb_typeof(${table.plan}->'tiers'->'steps') = 'array'
        AND jsonb_array_length(
          CASE
            WHEN jsonb_typeof(${table.plan}->'tiers'->'steps') = 'array'
              THEN ${table.plan}->'tiers'->'steps'
            ELSE '[]'::jsonb
          END
        ) > 0
      ),
      false
    )`,
  ),
  // The whole mode of 4.4 is the single percentage of the revenue: one band,
  // from zero, measured by the amount, and the rate is a percentage.
  //
  // The shape belongs to the tiers that are ON: a plan whose tiers are off
  // carries no bands, so there is nothing to shape. The API reads the same
  // way (wholeTiersAreSingleBand in src/lib/commissions/rules.ts).
  check(
    'commission_plan_versions_whole_shape_check',
    sql`COALESCE(
      (${table.plan}->'tiers'->>'enabled') IS DISTINCT FROM 'true'
      OR (
        (${table.plan}->'tiers'->>'mode') IS DISTINCT FROM 'WHOLE'
        OR (
          (${table.plan}->'tiers'->>'accumulator') = 'AMOUNT'
          AND jsonb_array_length(
            CASE
              WHEN jsonb_typeof(${table.plan}->'tiers'->'steps') = 'array'
                THEN ${table.plan}->'tiers'->'steps'
              ELSE '[]'::jsonb
            END
          ) = 1
          AND (${table.plan}->'tiers'->'steps'->0->'from'->>'kind') = 'AMOUNT'
          AND (${table.plan}->'tiers'->'steps'->0->'calc'->>'kind') = 'PCT'
          AND CASE
            WHEN jsonb_typeof(${table.plan}->'tiers'->'steps'->0->'from'->'value') = 'number'
              THEN (${table.plan}->'tiers'->'steps'->0->'from'->>'value')::numeric = 0
            WHEN (${table.plan}->'tiers'->'steps'->0->'from'->>'value') ~ '^[0-9]+(\\.[0-9]+)?$'
              THEN (${table.plan}->'tiers'->'steps'->0->'from'->>'value')::numeric = 0
            ELSE false
          END
        )
      ),
      false
    )`,
  ),
  // A component that is enabled carries a calculation of a known kind.
  check(
    'commission_plan_versions_base_shape_check',
    sql`COALESCE(
      (${table.plan}->'base'->>'enabled') IS DISTINCT FROM 'true'
      OR (
        jsonb_typeof(${table.plan}->'base'->'calc') = 'object'
        AND (${table.plan}->'base'->'calc'->>'kind') IN ('PCT','FIXED')
      ),
      false
    )`,
  ),
  check(
    'commission_plan_versions_package_sale_shape_check',
    sql`COALESCE(
      (${table.plan}->'package_sale'->>'enabled') IS DISTINCT FROM 'true'
      OR (
        jsonb_typeof(${table.plan}->'package_sale'->'calc') = 'object'
        AND (${table.plan}->'package_sale'->'calc'->>'kind') IN ('PCT','FIXED')
      ),
      false
    )`,
  ),
  // Every percentage of the body is between 0 and 10000 basis points.
  check(
    'commission_plan_versions_pct_bounds_check',
    sql`NOT jsonb_path_exists(${table.plan}, '$.**.calc ? (@.kind == "PCT" && (!exists(@.bps) || @.bps < 0 || @.bps > 10000))')`,
  ),
  // Every threshold of the body is an amount, a number of sessions or a
  // salary multiplier.
  check(
    'commission_plan_versions_threshold_kind_check',
    sql`NOT jsonb_path_exists(${table.plan}, '$.**.from ? (!(@.kind == "AMOUNT" || @.kind == "SESSIONS" || @.kind == "SALARY_MULTIPLE"))')`,
  ),
])

// The override of one service for one staff member (station 4.4).
//
// The override beats the plan of the staff member (owner decision, 2026-12-10,
// choice P1). It is a history of inputs: a new row cancels the older row by
// the order of the engine, and an old row is never edited.
//
// The rule is one of four:
// - FOLLOW_PLAN: the plan of the staff member prices the line.
// - ZERO: the line earns nothing.
// - PCT: a percentage in basis points, with the percentage in rule_pct_bps.
// - FIXED: a fixed amount, with the amount in rule_fixed_amount.
export const commissionServiceOverrides = pgTable('commission_service_overrides', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  // The staff member the override belongs to.
  userId: uuid('user_id').notNull(),
  // The service of the override. A service of the salon is an item (station
  // 4.2), so the reference points at the catalog of the company.
  serviceId: uuid('service_id').notNull(),
  ruleKind: varchar('rule_kind', { length: 20 }).notNull(),
  // The percentage in basis points: 10000 is the whole line.
  rulePctBps: integer('rule_pct_bps'),
  // The fixed amount at the scale of three decimals of the company.
  ruleFixedAmount: decimal('rule_fixed_amount', { precision: 14, scale: 3 }),
  // The business date the override starts at.
  effectiveFrom: date('effective_from').notNull(),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index('idx_commission_service_overrides_tenant_user_service')
    .on(table.tenantId, table.userId, table.serviceId),
  index('idx_commission_service_overrides_tenant_service').on(table.tenantId, table.serviceId),
  // The target of the composite foreign keys that point at an override.
  unique('commission_service_overrides_tenant_id_id_key').on(table.tenantId, table.id),
  // One override per staff member, per service, per date: two rows with the
  // same date would leave the reader guessing which one is the current rule.
  unique('commission_service_overrides_user_service_date_key')
    .on(table.tenantId, table.userId, table.serviceId, table.effectiveFrom),
  // Station 4.5: the target of the foreign key of the ledger that names the
  // override, the staff member and the service it prices.
  uniqueIndex('sc_override_staff_item_uq')
    .on(table.tenantId, table.userId, table.serviceId, table.id),
  // The staff member is deactivated, never deleted, so the reference refuses
  // the delete.
  foreignKey({
    name: 'commission_service_overrides_user_fk',
    columns: [table.tenantId, table.userId],
    foreignColumns: [users.tenantId, users.id],
  }),
  // The service and the override belong to the same company.
  foreignKey({
    name: 'commission_service_overrides_service_fk',
    columns: [table.tenantId, table.serviceId],
    foreignColumns: [items.tenantId, items.id],
  }),
  check(
    'commission_service_overrides_rule_kind_check',
    sql`${table.ruleKind} IN ('FOLLOW_PLAN','ZERO','PCT','FIXED')`,
  ),
  check(
    'commission_service_overrides_rule_pct_present_check',
    sql`(${table.ruleKind} = 'PCT') = (${table.rulePctBps} IS NOT NULL)`,
  ),
  check(
    'commission_service_overrides_rule_pct_bounds_check',
    sql`${table.rulePctBps} IS NULL OR ${table.rulePctBps} BETWEEN 0 AND 10000`,
  ),
  check(
    'commission_service_overrides_rule_fixed_present_check',
    sql`(${table.ruleKind} = 'FIXED') = (${table.ruleFixedAmount} IS NOT NULL)`,
  ),
  check(
    'commission_service_overrides_rule_fixed_nonnegative_check',
    sql`${table.ruleFixedAmount} IS NULL OR ${table.ruleFixedAmount} >= 0`,
  ),
  check(
    'commission_service_overrides_effective_from_check',
    sql`${table.effectiveFrom} >= DATE '2000-01-01'`,
  ),
])

// The activation record of the automatic commission of the salon (station 4.5).
//
// One row per company: the pool calendar of the shared month is fixed once, at
// the activation fence, and never changes. A company that has no record cannot
// post an invoice; the record is written by the trusted cutover and
// provisioning operations only, and ordinary checkout only reads it.
export const salonCommissionActivations = pgTable('salon_commission_activations', {
  tenantId: uuid('tenant_id').primaryKey(),
  // The epoch of the writer: 1 is the live side of the fence.
  epoch: smallint('epoch').notNull(),
  activatedAt: timestamp('activated_at', { withTimezone: true }).notNull(),
  // The version of the writer that activated the company.
  writerVersion: text('writer_version').notNull(),
  // The IANA zone that labels the shared tier month of the company.
  poolZone: text('pool_zone').notNull(),
}, (table) => [
  foreignKey({
    name: 'salon_commission_activations_tenant_id_tenants_id_fk',
    columns: [table.tenantId],
    foreignColumns: [tenants.id],
  }),
  check('salon_commission_activations_epoch_check', sql`${table.epoch} = 1`),
  check(
    'salon_commission_activations_writer_version_check',
    sql`length(${table.writerVersion}) > 0`,
  ),
  check('salon_commission_activations_pool_zone_check', sql`length(${table.poolZone}) > 0`),
])

// The accumulator of one pooled month of the automatic commission (station 4.5).
//
// One row per person, currency and month of the pool calendar: the qualifying
// amount and the number of sessions the person reached in that month. It
// starts at zero and is only ever advanced by the entries of the ledger.
export const salonCommissionPeriods = pgTable('salon_commission_periods', {
  salaryBasis: decimal('salary_basis', { precision: 14, scale: 3 }),
  salaryProfileId: uuid('salary_profile_id'),
  salarySampledAt: timestamp('salary_sampled_at', { withTimezone: true }),
  tenantId: uuid('tenant_id').notNull(),
  userId: uuid('user_id').notNull(),
  currency: varchar('currency', { length: 3 }).notNull(),
  // The first day of the month of the pool calendar.
  tierMonth: date('tier_month').notNull(),
  qualifyingAmount: decimal('qualifying_amount', { precision: 30, scale: 3 }).notNull().default('0'),
  sessions: bigint('sessions', { mode: 'number' }).notNull().default(0),
  // The sequence of the last entry that advanced the period.
  lastSeq: bigint('last_seq', { mode: 'number' }).notNull().default(0),
}, (table) => [
  check('salon_commission_periods_salary_basis_chk', sql`${table.salaryBasis} >= 0`),
  check('salon_commission_periods_salary_triplet_chk', sql`num_nonnulls(${table.salaryBasis}, ${table.salaryProfileId}, ${table.salarySampledAt}) IN (0, 3)`),
  foreignKey({
    columns: [table.tenantId, table.salaryProfileId, table.userId],
    foreignColumns: [employeeProfiles.tenantId, employeeProfiles.id, employeeProfiles.userId],
    name: 'salon_commission_periods_salary_profile_fk',
  }),
  primaryKey({
    name: 'salon_commission_periods_pkey',
    columns: [table.tenantId, table.userId, table.currency, table.tierMonth],
  }),
  foreignKey({
    name: 'salon_commission_periods_tenant_id_tenants_id_fk',
    columns: [table.tenantId],
    foreignColumns: [tenants.id],
  }),
  // The person is deactivated, never deleted, so the reference refuses the
  // delete; the company delete path removes the periods first.
  foreignKey({
    name: 'salon_commission_periods_user_fk',
    columns: [table.tenantId, table.userId],
    foreignColumns: [users.tenantId, users.id],
  }),
  check('salon_commission_periods_currency_check', sql`${table.currency} ~ '^[A-Z]{3}$'`),
  check(
    'salon_commission_periods_tier_month_check',
    sql`extract(day FROM ${table.tierMonth}) = 1`,
  ),
  check(
    'salon_commission_periods_qualifying_amount_check',
    sql`${table.qualifyingAmount} >= 0 AND ${table.qualifyingAmount} < 'Infinity'::numeric`,
  ),
  check('salon_commission_periods_sessions_check', sql`${table.sessions} >= 0`),
  check('salon_commission_periods_last_seq_check', sql`${table.lastSeq} >= 0`),
])

// The immutable ledger of the automatic commission of the salon (station 4.5).
//
// One row per performer and per event. An earn names the line it comes from,
// the month it advances (progress_month) and the month it is reported in
// (statement_month). A reversal names its parent earn, and the key of the
// parent binds the performer, the source line, the currency, the pool month,
// the share and both zones to it: a clawback can never be attributed to
// another person, another month or another calendar.
//
// An entry is appended, never edited: a correction is a linked return and a
// new sale. Only the controlled tenant erasure removes rows.
export const salonCommissionEntries = pgTable('salon_commission_entries', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  // earn: the work of a line. return: a quantity that came back. void: the
  // complete reversal of an earn.
  kind: text('kind').notNull(),
  userId: uuid('user_id').notNull(),
  currency: varchar('currency', { length: 3 }).notNull(),
  // The month of the pool calendar of the parent earn (the original earn for
  // a reversal).
  sourceTierMonth: date('source_tier_month').notNull(),
  // The month of the accumulator this entry moves (FP1).
  progressMonth: date('progress_month').notNull(),
  // The month the money is reported in (FS1).
  statementMonth: date('statement_month').notNull(),
  // The position of the entry inside its period.
  seq: bigint('seq', { mode: 'number' }).notNull(),

  // The document and the line of the event: the sale for an earn, the return
  // for a return, the original sale for a void.
  eventSaleId: uuid('event_sale_id').notNull(),
  eventLineId: uuid('event_line_id').notNull(),
  // The branch the event was posted in.
  branchId: uuid('branch_id').notNull(),
  // The document and the line the work was earned on.
  sourceSaleId: uuid('source_sale_id').notNull(),
  sourceLineId: uuid('source_line_id').notNull(),
  // The branch of the original sale.
  earningBranchId: uuid('earning_branch_id').notNull(),
  itemId: uuid('item_id').notNull(),
  parentId: uuid('parent_id'),
  // The kind of the parent: always an earn, so a reversal can only point at
  // an earn.
  parentKind: text('parent_kind').notNull().generatedAlwaysAs((): SQL => sql`'earn'::text`),
  // The document and the line of a return; NULL on an earn and on a void.
  returnSaleId: uuid('return_sale_id').generatedAlwaysAs(
    (): SQL => sql`CASE WHEN kind = 'return' THEN event_sale_id END`
  ),
  returnLineId: uuid('return_line_id').generatedAlwaysAs(
    (): SQL => sql`CASE WHEN kind = 'return' THEN event_line_id END`
  ),

  postedAt: timestamp('posted_at', { withTimezone: true }).notNull(),
  // The zone of the earning branch (with the tenant fallback) that produced
  // the business date.
  postingZone: text('posting_zone').notNull(),
  // The fixed pool zone of the activation record.
  poolZone: text('pool_zone').notNull(),
  businessDate: date('business_date').notNull(),
  // The order of the line inside the checkout; it breaks the ties of the
  // allocation of the invoice discount.
  lineOrdinal: integer('line_ordinal').notNull(),
  // The share of the performer on the line, in basis points.
  shareBps: integer('share_bps').notNull(),
  quantityDelta: decimal('quantity_delta', { precision: 12, scale: 3 }).notNull(),
  baseDelta: decimal('base_delta', { precision: 14, scale: 3 }).notNull(),
  sessionDelta: smallint('session_delta').notNull(),
  commissionAmount: decimal('commission_amount', { precision: 14, scale: 3 }).notNull(),

  // The rule that priced an earn, and the evidence of its basis. A reversal
  // inherits them through its parent.
  ruleKind: text('rule_kind'),
  versionId: uuid('version_id'),
  overrideId: uuid('override_id'),
  preTaxLineNet: decimal('pre_tax_line_net', { precision: 14, scale: 3 }),
  allocatedDiscount: decimal('allocated_discount', { precision: 14, scale: 3 }),
  pricingSnapshot: jsonb('pricing_snapshot'),
}, (table) => [
  foreignKey({
    name: 'salon_commission_entries_tenant_id_tenants_id_fk',
    columns: [table.tenantId],
    foreignColumns: [tenants.id],
  }),
  // The accumulator the entry moves; it is created before the entry.
  foreignKey({
    name: 'sc_entry_period_fk',
    columns: [table.tenantId, table.userId, table.currency, table.progressMonth],
    foreignColumns: [
      salonCommissionPeriods.tenantId,
      salonCommissionPeriods.userId,
      salonCommissionPeriods.currency,
      salonCommissionPeriods.tierMonth,
    ],
  }),
  // The event sits on the branch it was posted in.
  foreignKey({
    name: 'sc_entry_event_sale_fk',
    columns: [table.tenantId, table.branchId, table.eventSaleId],
    foreignColumns: [sales.tenantId, sales.branchId, sales.id],
  }),
  // The original sale sits on the branch the work was earned in.
  foreignKey({
    name: 'sc_entry_source_sale_fk',
    columns: [table.tenantId, table.earningBranchId, table.sourceSaleId],
    foreignColumns: [sales.tenantId, sales.branchId, sales.id],
  }),
  foreignKey({
    name: 'sc_entry_event_line_fk',
    columns: [table.tenantId, table.eventSaleId, table.eventLineId],
    foreignColumns: [saleItems.tenantId, saleItems.saleId, saleItems.id],
  }),
  foreignKey({
    name: 'sc_entry_source_line_fk',
    columns: [table.tenantId, table.sourceSaleId, table.sourceLineId],
    foreignColumns: [saleItems.tenantId, saleItems.saleId, saleItems.id],
  }),
  // The catalog item of the line the work was earned on.
  foreignKey({
    name: 'sc_entry_source_item_fk',
    columns: [table.tenantId, table.sourceLineId, table.itemId],
    foreignColumns: [saleItems.tenantId, saleItems.id, saleItems.itemId],
  }),
  // The performer of the line: an entry can only exist for a person who
  // really served the line.
  foreignKey({
    name: 'sc_entry_performer_fk',
    columns: [table.tenantId, table.sourceLineId, table.userId],
    foreignColumns: [saleItemPerformers.tenantId, saleItemPerformers.saleItemId, saleItemPerformers.userId],
  }),
  // A return line names the line of the original sale it comes from.
  foreignKey({
    name: 'sc_entry_return_sale_fk',
    columns: [table.tenantId, table.returnSaleId, table.sourceSaleId],
    foreignColumns: [sales.tenantId, sales.id, sales.returnAgainst],
  }),
  foreignKey({
    name: 'sc_entry_return_line_fk',
    columns: [table.tenantId, table.returnLineId, table.sourceLineId],
    foreignColumns: [saleItems.tenantId, saleItems.id, saleItems.originalSaleItemId],
  }),
  // The version that proved the eligibility of the person.
  foreignKey({
    name: 'sc_entry_version_fk',
    columns: [table.tenantId, table.userId, table.versionId],
    foreignColumns: [commissionPlanVersions.tenantId, commissionPlanVersions.userId, commissionPlanVersions.id],
  }),
  // The override that priced the line, for the person and the service.
  foreignKey({
    name: 'sc_entry_override_fk',
    columns: [table.tenantId, table.userId, table.itemId, table.overrideId],
    foreignColumns: [
      commissionServiceOverrides.tenantId,
      commissionServiceOverrides.userId,
      commissionServiceOverrides.serviceId,
      commissionServiceOverrides.id,
    ],
  }),
  // The sequence of a period never repeats.
  unique('sc_entry_seq_key').on(
    table.tenantId,
    table.userId,
    table.currency,
    table.progressMonth,
    table.seq,
  ),
  // The key a reversal points at: the parent is an earn of the same person,
  // of the same source line, in the same currency, with the same pool month,
  // the same share and the same two zones.
  unique('sc_entry_parent_key').on(
    table.tenantId,
    table.id,
    table.kind,
    table.userId,
    table.sourceLineId,
    table.currency,
    table.sourceTierMonth,
    table.shareBps,
    table.postingZone,
    table.poolZone,
  ),
  foreignKey({
    name: 'sc_entry_parent_fk',
    columns: [
      table.tenantId,
      table.parentId,
      table.parentKind,
      table.userId,
      table.sourceLineId,
      table.currency,
      table.sourceTierMonth,
      table.shareBps,
      table.postingZone,
      table.poolZone,
    ],
    foreignColumns: [
      table.tenantId,
      table.id,
      table.kind,
      table.userId,
      table.sourceLineId,
      table.currency,
      table.sourceTierMonth,
      table.shareBps,
      table.postingZone,
      table.poolZone,
    ],
  }),
  check('sc_entry_kind_check', sql`${table.kind} IN ('earn','return','void')`),
  check(
    'sc_entry_source_month_check',
    sql`extract(day FROM ${table.sourceTierMonth}) = 1`,
  ),
  check(
    'sc_entry_progress_month_day_check',
    sql`extract(day FROM ${table.progressMonth}) = 1`,
  ),
  check(
    'sc_entry_statement_month_check',
    sql`extract(day FROM ${table.statementMonth}) = 1`,
  ),
  check('sc_entry_seq_check', sql`${table.seq} > 0`),
  check('sc_entry_posting_zone_check', sql`length(${table.postingZone}) > 0`),
  check('sc_entry_pool_zone_check', sql`length(${table.poolZone}) > 0`),
  check('sc_entry_line_ordinal_check', sql`${table.lineOrdinal} >= 0`),
  check('sc_entry_share_bps_check', sql`${table.shareBps} BETWEEN 1 AND 10000`),
  check('sc_entry_session_delta_check', sql`${table.sessionDelta} BETWEEN -1 AND 1`),
  // The business date is the posting instant in the zone of the earning branch.
  check(
    'sc_entry_business_date_check',
    sql`${table.businessDate} = (${table.postedAt} AT TIME ZONE ${table.postingZone})::date`,
  ),
  // FS1: the money is reported in the month of the business date of the event.
  check(
    'sc_entry_statement_month_value_check',
    sql`${table.statementMonth} = date_trunc('month', ${table.businessDate}::timestamp)::date`,
  ),
  // FP1: the progress month is the pool month of the parent.
  check('sc_entry_progress_month_check', sql`${table.progressMonth} = ${table.sourceTierMonth}`),
  check(
    'sc_entry_finite_check',
    sql`${table.quantityDelta} < 'Infinity'::numeric
      AND ${table.baseDelta} < 'Infinity'::numeric
      AND ${table.commissionAmount} < 'Infinity'::numeric`,
  ),
  check(
    'sc_entry_shape_check',
    sql`(
      ${table.kind} = 'earn' AND ${table.parentId} IS NULL
      AND ${table.eventSaleId} = ${table.sourceSaleId}
      AND ${table.eventLineId} = ${table.sourceLineId}
      AND ${table.branchId} = ${table.earningBranchId}
      AND ${table.sourceTierMonth} =
          date_trunc('month', ${table.postedAt} AT TIME ZONE ${table.poolZone})::date
      AND ${table.quantityDelta} > 0 AND ${table.baseDelta} >= 0
      AND ${table.commissionAmount} >= 0 AND ${table.sessionDelta} = 1)
    OR
    (${table.kind} IN ('return','void') AND ${table.parentId} IS NOT NULL
      AND ${table.quantityDelta} < 0 AND ${table.baseDelta} <= 0
      AND ${table.commissionAmount} <= 0 AND ${table.sessionDelta} IN (-1,0))`,
  ),
  check(
    'sc_entry_void_check',
    sql`${table.kind} <> 'void' OR
      (${table.eventSaleId} = ${table.sourceSaleId}
       AND ${table.eventLineId} = ${table.sourceLineId}
       AND ${table.branchId} = ${table.earningBranchId}
       AND ${table.sessionDelta} = -1)`,
  ),
  // An earn carries its rule, its basis and its pricing evidence; a reversal
  // carries none of them and inherits them through its parent.
  check(
    'sc_entry_pricing_check',
    sql`(
      ${table.kind} = 'earn'
      AND ${table.ruleKind} IS NOT NULL
      AND ${table.ruleKind} IN ('FOLLOW_PLAN','ZERO','PCT','FIXED')
      AND (${table.ruleKind} <> 'FOLLOW_PLAN' OR ${table.versionId} IS NOT NULL)
      AND (${table.ruleKind} = 'FOLLOW_PLAN' OR ${table.overrideId} IS NOT NULL)
      AND ${table.preTaxLineNet} IS NOT NULL AND ${table.preTaxLineNet} >= 0
      AND ${table.preTaxLineNet} < 'Infinity'::numeric
      AND ${table.allocatedDiscount} IS NOT NULL
      AND ${table.allocatedDiscount} BETWEEN 0 AND ${table.preTaxLineNet}
      AND ${table.baseDelta} <= ${table.preTaxLineNet} - ${table.allocatedDiscount}
      AND ${table.pricingSnapshot} IS NOT NULL
      AND jsonb_typeof(${table.pricingSnapshot}) = 'object')
    OR
    (${table.kind} <> 'earn' AND ${table.ruleKind} IS NULL AND ${table.versionId} IS NULL
      AND ${table.overrideId} IS NULL AND ${table.preTaxLineNet} IS NULL
      AND ${table.allocatedDiscount} IS NULL AND ${table.pricingSnapshot} IS NULL)`,
  ),
  // One earn per source line and per person: a replay of the same sale finds
  // the row and writes nothing.
  uniqueIndex('sc_earn_once')
    .on(table.tenantId, table.sourceLineId, table.userId)
    .where(sql`${table.kind} = 'earn'`),
  // One reversal per return line and per parent earn.
  uniqueIndex('sc_return_once')
    .on(table.tenantId, table.eventLineId, table.parentId)
    .where(sql`${table.kind} = 'return'`),
  // One void per parent earn.
  uniqueIndex('sc_void_once')
    .on(table.tenantId, table.parentId)
    .where(sql`${table.kind} = 'void'`),
  // The history of a parent: the bounded read of the reversals of the
  // verified earns of one locked sale.
  index('sc_by_parent')
    .on(table.tenantId, table.parentId)
    .where(sql`${table.parentId} IS NOT NULL`),
  index('sc_by_source').on(table.tenantId, table.sourceSaleId),
  index('sc_by_event').on(table.tenantId, table.eventSaleId),
  // The read of station 4.6: the signed commission of a person, per currency
  // and per statement month, in posting order.
  index('sc_statement').on(
    table.tenantId,
    table.userId,
    table.currency,
    table.statementMonth,
    table.postedAt,
    table.id,
  ),
  index('sc_event_branch').on(table.tenantId, table.branchId, table.businessDate),
  index('sc_earning_branch').on(table.tenantId, table.earningBranchId, table.businessDate),
  // The target of the tenant-qualified foreign key of salon_statement_lines.
  uniqueIndex('salon_entry_tenant_id_uq').on(table.tenantId, table.id),
])

// The membership of a salon commission statement (station 4.6, data-model.md
// section 3).
//
// A row is either the claim of an immutable station 4.5 event or the claim of
// the carry of an earlier approved statement, never both. The row carries no
// surrogate identifier on purpose: the two partial unique identities below are
// the identity of a line.
//
// claimed is false while the line is the preview of a draft and true once the
// statement is approved: a claimed line is evidence and is immutable for every
// ordinary session (the guards live in the station migration).
export const salonStatementLines = pgTable('salon_statement_lines', {
  tenantId: uuid('tenant_id').notNull(),
  payoutId: uuid('payout_id').notNull(),
  eventId: uuid('event_id'),
  carryFromId: uuid('carry_from_id'),
  claimed: boolean('claimed').notNull().default(false),
}, (table) => [
  foreignKey({
    name: 'salon_line_payout_fk',
    columns: [table.tenantId, table.payoutId],
    foreignColumns: [commissionPayouts.tenantId, commissionPayouts.id],
  }),
  foreignKey({
    name: 'salon_line_event_fk',
    columns: [table.tenantId, table.eventId],
    foreignColumns: [salonCommissionEntries.tenantId, salonCommissionEntries.id],
  }),
  foreignKey({
    name: 'salon_line_carry_fk',
    columns: [table.tenantId, table.carryFromId],
    foreignColumns: [commissionPayouts.tenantId, commissionPayouts.id],
  }),
  // Exactly one of the two sources.
  check(
    'salon_line_one_source_ck',
    sql`(${table.eventId} IS NOT NULL) <> (${table.carryFromId} IS NOT NULL)`,
  ),
  // The identity of a line inside its statement.
  uniqueIndex('salon_line_event_identity_uq')
    .on(table.tenantId, table.payoutId, table.eventId)
    .where(sql`${table.eventId} IS NOT NULL`),
  uniqueIndex('salon_line_carry_identity_uq')
    .on(table.tenantId, table.payoutId, table.carryFromId)
    .where(sql`${table.carryFromId} IS NOT NULL`),
  // A claimed source is consumed once: the safeguard against a double recovery.
  uniqueIndex('salon_line_event_claim_uq')
    .on(table.tenantId, table.eventId)
    .where(sql`${table.eventId} IS NOT NULL AND ${table.claimed}`),
  uniqueIndex('salon_line_carry_claim_uq')
    .on(table.tenantId, table.carryFromId)
    .where(sql`${table.carryFromId} IS NOT NULL AND ${table.claimed}`),
  index('salon_line_by_payout').on(table.tenantId, table.payoutId),
])

// ==================== HR & PAYROLL ====================

// Employee profiles (1:1 extension of users for HR data)
export const employeeProfiles = pgTable('employee_profiles', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  userId: uuid('user_id').notNull().references(() => users.id),
  // Employment details
  employeeCode: varchar('employee_code', { length: 50 }),
  employmentType: employmentTypeEnum('employment_type').notNull().default('full_time'),
  employmentStatus: employmentStatusEnum('employment_status').notNull().default('active'),
  department: varchar('department', { length: 100 }),
  designation: varchar('designation', { length: 100 }),
  hireDate: date('hire_date'),
  confirmationDate: date('confirmation_date'),
  terminationDate: date('termination_date'),
  // Compensation
  baseSalary: decimal('base_salary', { precision: 14, scale: 3 }).notNull().default('0'),
  salaryFrequency: varchar('salary_frequency', { length: 20 }).notNull().default('monthly'), // monthly, biweekly, weekly
  // Bank details
  bankName: varchar('bank_name', { length: 100 }),
  bankBranch: varchar('bank_branch', { length: 100 }),
  bankAccountNumber: varchar('bank_account_number', { length: 50 }),
  bankAccountName: varchar('bank_account_name', { length: 100 }),
  bankRoutingNumber: varchar('bank_routing_number', { length: 50 }),
  // Statutory IDs (international - generic field names)
  taxId: varchar('tax_id', { length: 50 }),
  taxIdType: varchar('tax_id_type', { length: 30 }), // NIC, SSN, TIN, etc.
  socialSecurityId: varchar('social_security_id', { length: 50 }),
  socialSecurityIdType: varchar('social_security_id_type', { length: 30 }), // EPF No, Social Security No
  employerContributionId: varchar('employer_contribution_id', { length: 50 }),
  employerContributionIdType: varchar('employer_contribution_id_type', { length: 30 }), // ETF No, etc.
  // Personal
  dateOfBirth: date('date_of_birth'),
  gender: varchar('gender', { length: 20 }),
  emergencyContactName: varchar('emergency_contact_name', { length: 100 }),
  emergencyContactPhone: varchar('emergency_contact_phone', { length: 50 }),
  address: text('address'),
  // Salary structure assignment (Phase 2)
  salaryStructureId: uuid('salary_structure_id'),
  // Metadata
  notes: text('notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  foreignKey({
    name: 'fk_employee_profiles_salary_structure',
    columns: [table.salaryStructureId],
    foreignColumns: [salaryStructures.id],
  }),
  uniqueIndex('employee_profiles_tenant_id_id_user_id_uq').on(table.tenantId, table.id, table.userId),
  index('idx_employee_profiles_status').on(table.tenantId, table.employmentStatus),
  index('idx_employee_profiles_tenant').on(table.tenantId),
  uniqueIndex('idx_employee_profiles_tenant_user').on(table.tenantId, table.userId),
  index('idx_employee_profiles_user').on(table.userId),
])

// Salary components (ERPNext-style configurable earning/deduction types)
export const salaryComponents = pgTable('salary_components', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  name: varchar('name', { length: 100 }).notNull(),
  abbreviation: varchar('abbreviation', { length: 20 }).notNull(), // e.g. "BP", "EPF_E"
  componentType: salaryComponentTypeEnum('component_type').notNull(),
  // Formula
  formulaExpression: text('formula_expression'), // e.g. "base * 0.08"
  defaultAmount: decimal('default_amount', { precision: 14, scale: 3 }),
  // Flags
  isStatutory: boolean('is_statutory').notNull().default(false),
  isFlexibleBenefit: boolean('is_flexible_benefit').notNull().default(false),
  dependsOnPaymentDays: boolean('depends_on_payment_days').notNull().default(true),
  doNotIncludeInTotal: boolean('do_not_include_in_total').notNull().default(false),
  isPayableByEmployer: boolean('is_payable_by_employer').notNull().default(false),
  // Accounting links
  expenseAccountId: uuid('expense_account_id').references(() => chartOfAccounts.id),
  payableAccountId: uuid('payable_account_id').references(() => chartOfAccounts.id),
  // Metadata
  description: text('description'),
  sortOrder: integer('sort_order').notNull().default(0),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_salary_components_tenant').on(table.tenantId),
  index('idx_salary_components_type').on(table.tenantId, table.componentType),
])

// Salary structures (templates grouping components)
export const salaryStructures = pgTable('salary_structures', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  name: varchar('name', { length: 100 }).notNull(),
  description: text('description'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_salary_structures_tenant').on(table.tenantId),
])

// Salary structure components (structure <-> component join)
export const salaryStructureComponents = pgTable('salary_structure_components', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  structureId: uuid('structure_id').notNull().references(() => salaryStructures.id),
  componentId: uuid('component_id').notNull().references(() => salaryComponents.id),
  overrideFormula: text('override_formula'),
  overrideAmount: decimal('override_amount', { precision: 14, scale: 3 }),
  sortOrder: integer('sort_order').notNull().default(0),
  isActive: boolean('is_active').notNull().default(true),
}, (table) => [
  index('idx_salary_structure_components_structure').on(table.structureId),
])

// Salary slips (monthly payroll document per employee)
export const salarySlips = pgTable('salary_slips', {
  evidence: jsonb('evidence'),
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  slipNo: varchar('slip_no', { length: 50 }).notNull(),
  // Employee
  employeeProfileId: uuid('employee_profile_id').notNull().references(() => employeeProfiles.id),
  userId: uuid('user_id').notNull().references(() => users.id),
  employeeName: varchar('employee_name', { length: 255 }).notNull(), // snapshot
  // Period
  payrollMonth: integer('payroll_month').notNull(), // 1-12
  payrollYear: integer('payroll_year').notNull(),
  startDate: date('start_date').notNull(),
  endDate: date('end_date').notNull(),
  // Working days
  totalWorkingDays: decimal('total_working_days', { precision: 5, scale: 1 }).notNull().default('30'),
  paymentDays: decimal('payment_days', { precision: 5, scale: 1 }).notNull().default('30'),
  baseSalary: decimal('base_salary', { precision: 14, scale: 3 }).notNull(), // snapshot
  // Totals
  grossPay: decimal('gross_pay', { precision: 14, scale: 3 }).notNull().default('0'),
  totalDeductions: decimal('total_deductions', { precision: 14, scale: 3 }).notNull().default('0'),
  totalEmployerContributions: decimal('total_employer_contributions', { precision: 14, scale: 3 }).notNull().default('0'),
  netPay: decimal('net_pay', { precision: 14, scale: 3 }).notNull().default('0'),
  // Commission link
  commissionPayoutId: uuid('commission_payout_id'),
  commissionAmount: decimal('commission_amount', { precision: 14, scale: 3 }).notNull().default('0'),
  // Advance deduction (Phase 3)
  advanceDeduction: decimal('advance_deduction', { precision: 14, scale: 3 }).notNull().default('0'),
  // Structure snapshot
  salaryStructureId: uuid('salary_structure_id'),
  salaryStructureName: varchar('salary_structure_name', { length: 100 }),
  // Status
  status: salarySlipStatusEnum('status').notNull().default('draft'),
  submittedAt: timestamp('submitted_at'),
  submittedBy: uuid('submitted_by'),
  cancelledAt: timestamp('cancelled_at'),
  cancelledBy: uuid('cancelled_by'),
  cancellationReason: text('cancellation_reason'),
  // Payment
  paymentMethod: varchar('payment_method', { length: 50 }),
  paymentReference: varchar('payment_reference', { length: 255 }),
  paidAt: timestamp('paid_at'),
  // Accounting
  journalEntryId: uuid('journal_entry_id'),
  payrollRunId: uuid('payroll_run_id'),
  // Metadata
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  uniqueIndex('salary_slips_tenant_id_id_user_id_uq').on(table.tenantId, table.id, table.userId),
  uniqueIndex('salary_slips_evidence_period_uq')
    .on(table.tenantId, table.userId, table.payrollYear, table.payrollMonth)
    .where(sql`${table.evidence} IS NOT NULL AND ${table.status} <> 'cancelled'::salary_slip_status`),
  index('idx_salary_slips_employee').on(table.employeeProfileId),
  index('idx_salary_slips_payroll_run').on(table.payrollRunId),
  index('idx_salary_slips_period').on(table.tenantId, table.payrollYear, table.payrollMonth),
  index('idx_salary_slips_tenant').on(table.tenantId),
])

// Salary slip components (line items in a slip)
export const salarySlipComponents = pgTable('salary_slip_components', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  salarySlipId: uuid('salary_slip_id').notNull().references(() => salarySlips.id, { onDelete: 'cascade' }),
  componentId: uuid('component_id').references(() => salaryComponents.id),
  // Snapshots
  componentName: varchar('component_name', { length: 100 }).notNull(),
  componentType: salaryComponentTypeEnum('component_type').notNull(),
  abbreviation: varchar('abbreviation', { length: 20 }).notNull(),
  formulaUsed: text('formula_used'),
  amount: decimal('amount', { precision: 14, scale: 3 }).notNull().default('0'),
  // Flag snapshots
  isStatutory: boolean('is_statutory').notNull().default(false),
  doNotIncludeInTotal: boolean('do_not_include_in_total').notNull().default(false),
  isPayableByEmployer: boolean('is_payable_by_employer').notNull().default(false),
  sortOrder: integer('sort_order').notNull().default(0),
}, (table) => [
  index('idx_salary_slip_components_slip').on(table.salarySlipId),
])

// Payroll runs (bulk processing batch)
export const payrollRuns = pgTable('payroll_runs', {
  branchId: uuid('branch_id'),
  reviewVersion: integer('review_version'),
  posting: jsonb('posting'),
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  runNo: varchar('run_no', { length: 50 }).notNull(),
  payrollMonth: integer('payroll_month').notNull(),
  payrollYear: integer('payroll_year').notNull(),
  // Filters
  employmentTypes: jsonb('employment_types').$type<string[]>(),
  departments: jsonb('departments').$type<string[]>(),
  // Totals
  totalEmployees: integer('total_employees').notNull().default(0),
  totalGrossPay: decimal('total_gross_pay', { precision: 16, scale: 3 }).notNull().default('0'),
  totalDeductions: decimal('total_deductions', { precision: 16, scale: 3 }).notNull().default('0'),
  totalEmployerContributions: decimal('total_employer_contributions', { precision: 16, scale: 3 }).notNull().default('0'),
  totalNetPay: decimal('total_net_pay', { precision: 16, scale: 3 }).notNull().default('0'),
  totalCommissions: decimal('total_commissions', { precision: 16, scale: 3 }).notNull().default('0'),
  // Status
  status: payrollRunStatusEnum('status').notNull().default('draft'),
  processedAt: timestamp('processed_at'),
  processedBy: uuid('processed_by'),
  cancelledAt: timestamp('cancelled_at'),
  cancelledBy: uuid('cancelled_by'),
  cancellationReason: text('cancellation_reason'),
  // Accounting
  journalEntryId: uuid('journal_entry_id'),
  // Metadata
  notes: text('notes'),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  foreignKey({
    columns: [table.tenantId, table.branchId],
    foreignColumns: [branches.tenantId, branches.id],
    name: 'payroll_runs_tenant_branch_fk',
  }),
  check('payroll_runs_review_version_chk', sql`${table.reviewVersion} > 0`),
  check('payroll_runs_posting_object_chk', sql`jsonb_typeof(${table.posting}) = 'object'`),
  index('idx_payroll_runs_period').on(table.tenantId, table.payrollYear, table.payrollMonth),
  index('idx_payroll_runs_tenant').on(table.tenantId),
])

// Employee advances
export const employeeAdvances = pgTable('employee_advances', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  advanceNo: varchar('advance_no', { length: 50 }).notNull(),
  employeeProfileId: uuid('employee_profile_id').notNull().references(() => employeeProfiles.id),
  userId: uuid('user_id').notNull().references(() => users.id),
  employeeName: varchar('employee_name', { length: 255 }).notNull(),
  // Amounts
  requestedAmount: decimal('requested_amount', { precision: 14, scale: 3 }).notNull(),
  approvedAmount: decimal('approved_amount', { precision: 14, scale: 3 }),
  disbursedAmount: decimal('disbursed_amount', { precision: 14, scale: 3 }),
  recoveredAmount: decimal('recovered_amount', { precision: 14, scale: 3 }).notNull().default('0'),
  balanceAmount: decimal('balance_amount', { precision: 14, scale: 3 }).notNull().default('0'),
  // Recovery
  recoveryMethod: varchar('recovery_method', { length: 30 }).notNull().default('salary_deduction'), // salary_deduction, lump_sum
  recoveryInstallments: integer('recovery_installments'),
  recoveryAmountPerInstallment: decimal('recovery_amount_per_installment', { precision: 14, scale: 3 }),
  // Details
  purpose: varchar('purpose', { length: 255 }),
  reason: text('reason'),
  status: employeeAdvanceStatusEnum('status').notNull().default('draft'),
  // Approval workflow
  requestedAt: timestamp('requested_at'),
  approvedAt: timestamp('approved_at'),
  approvedBy: uuid('approved_by'),
  approvalNotes: text('approval_notes'),
  // Disbursement
  disbursedAt: timestamp('disbursed_at'),
  disbursedBy: uuid('disbursed_by'),
  disbursementMethod: varchar('disbursement_method', { length: 50 }),
  disbursementReference: varchar('disbursement_reference', { length: 255 }),
  // Cancellation
  cancelledAt: timestamp('cancelled_at'),
  cancelledBy: uuid('cancelled_by'),
  cancellationReason: text('cancellation_reason'),
  // Accounting
  journalEntryId: uuid('journal_entry_id'),
  // Metadata
  notes: text('notes'),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  uniqueIndex('employee_advances_tenant_id_id_user_id_uq').on(table.tenantId, table.id, table.userId),
  index('idx_employee_advances_employee').on(table.employeeProfileId),
  index('idx_employee_advances_status').on(table.tenantId, table.status),
  index('idx_employee_advances_tenant').on(table.tenantId),
])

// Advance recovery records (tracks each salary slip deduction)
export const advanceRecoveryRecords = pgTable('advance_recovery_records', {
  userId: uuid('user_id'),
  appliedAt: timestamp('applied_at', { withTimezone: true }),
  reversedAt: timestamp('reversed_at', { withTimezone: true }),
  reversedBy: uuid('reversed_by'),
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  advanceId: uuid('advance_id').notNull().references(() => employeeAdvances.id),
  salarySlipId: uuid('salary_slip_id').notNull().references(() => salarySlips.id),
  amount: decimal('amount', { precision: 14, scale: 3 }).notNull(),
  balanceAfter: decimal('balance_after', { precision: 14, scale: 3 }).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  uniqueIndex('advance_recovery_records_applied_uq')
    .on(table.tenantId, table.advanceId, table.salarySlipId)
    .where(sql`${table.appliedAt} IS NOT NULL`),
  check('advance_recovery_records_marked_chk', sql`${table.appliedAt} IS NULL OR (${table.userId} IS NOT NULL AND ${table.amount} IS NOT NULL AND ${table.amount} > 0 AND ${table.balanceAfter} IS NOT NULL AND ${table.balanceAfter} >= 0)`),
  check('advance_recovery_records_reversal_pair_chk', sql`(${table.appliedAt} IS NULL AND ${table.reversedAt} IS NULL AND ${table.reversedBy} IS NULL) OR (${table.appliedAt} IS NOT NULL AND ((${table.reversedAt} IS NULL AND ${table.reversedBy} IS NULL) OR (${table.reversedAt} IS NOT NULL AND ${table.reversedBy} IS NOT NULL)))`),
  foreignKey({
    columns: [table.tenantId, table.advanceId, table.userId],
    foreignColumns: [employeeAdvances.tenantId, employeeAdvances.id, employeeAdvances.userId],
    name: 'advance_recovery_records_advance_user_fk',
  }),
  foreignKey({
    columns: [table.tenantId, table.salarySlipId, table.userId],
    foreignColumns: [salarySlips.tenantId, salarySlips.id, salarySlips.userId],
    name: 'advance_recovery_records_salary_slip_user_fk',
  }),
  foreignKey({
    columns: [table.tenantId, table.reversedBy],
    foreignColumns: [users.tenantId, users.id],
    name: 'advance_recovery_records_reversed_by_fk',
  }),
  index('idx_advance_recovery_records_advance').on(table.advanceId),
  index('idx_advance_recovery_records_slip').on(table.salarySlipId),
])

export const salonPayrollAllocations = pgTable('salon_payroll_allocations', {
  tenantId: uuid('tenant_id').notNull(),
  slipId: uuid('slip_id').notNull(),
  payoutId: uuid('payout_id').notNull(),
  userId: uuid('user_id').notNull(),
  currency: varchar('currency', { length: 3 }).notNull(),
  approvedDue: decimal('approved_due', { precision: 14, scale: 3 }).notNull(),
  payable: decimal('payable', { precision: 14, scale: 3 }).notNull(),
  difference: decimal('difference', { precision: 14, scale: 3 }).notNull(),
  createdBy: uuid('created_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  releasedAt: timestamp('released_at', { withTimezone: true }),
  releasedBy: uuid('released_by'),
}, (table) => [
  primaryKey({
    name: 'salon_payroll_allocations_pkey',
    columns: [table.tenantId, table.slipId, table.payoutId],
  }),
  uniqueIndex('salon_payroll_allocations_open_payout_uq')
    .on(table.tenantId, table.payoutId)
    .where(sql`${table.releasedAt} IS NULL`),
  foreignKey({
    columns: [table.tenantId],
    foreignColumns: [tenants.id],
    name: 'salon_payroll_allocations_tenant_fk',
  }),
  foreignKey({
    columns: [table.tenantId, table.slipId, table.userId],
    foreignColumns: [salarySlips.tenantId, salarySlips.id, salarySlips.userId],
    name: 'salon_payroll_allocations_slip_user_fk',
  }),
  foreignKey({
    columns: [table.tenantId, table.payoutId, table.userId],
    foreignColumns: [commissionPayouts.tenantId, commissionPayouts.id, commissionPayouts.userId],
    name: 'salon_payroll_allocations_payout_user_fk',
  }),
  foreignKey({
    columns: [table.tenantId, table.userId],
    foreignColumns: [users.tenantId, users.id],
    name: 'salon_payroll_allocations_user_fk',
  }),
  foreignKey({
    columns: [table.tenantId, table.createdBy],
    foreignColumns: [users.tenantId, users.id],
    name: 'salon_payroll_allocations_created_by_fk',
  }),
  foreignKey({
    columns: [table.tenantId, table.releasedBy],
    foreignColumns: [users.tenantId, users.id],
    name: 'salon_payroll_allocations_released_by_fk',
  }),
  check('salon_payroll_allocations_currency_chk', sql`${table.currency} IN ('AED', 'SAR', 'QAR', 'KWD', 'BHD', 'OMR')`),
  check('salon_payroll_allocations_amounts_chk', sql`${table.approvedDue} > 0 AND ${table.payable} > 0`),
  check('salon_payroll_allocations_payable_chk', sql`${table.payable} = ${table.approvedDue} + ${table.difference}`),
  check('salon_payroll_allocations_release_pair_chk', sql`(${table.releasedAt} IS NULL AND ${table.releasedBy} IS NULL) OR (${table.releasedAt} IS NOT NULL AND ${table.releasedBy} IS NOT NULL)`),
])
// Module access (admin-configurable module visibility per role)
export const moduleAccess = pgTable('module_access', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  moduleKey: varchar('module_key', { length: 50 }).notNull(),
  role: userRoleEnum('role').notNull(),
  isEnabled: boolean('is_enabled').notNull().default(true),
  updatedBy: uuid('updated_by'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_module_access_tenant').on(table.tenantId),
  unique('module_access_tenant_id_module_key_role_key').on(table.tenantId, table.moduleKey, table.role),
])

// ==================== CUSTOM ROLES & PERMISSION OVERRIDES ====================

// Tenant-created custom roles based on built-in roles
export const customRoles = pgTable('custom_roles', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  name: varchar('name', { length: 100 }).notNull(),
  slug: varchar('slug', { length: 50 }).notNull(),
  baseRole: userRoleEnum('base_role').notNull(),
  description: text('description'),
  color: varchar('color', { length: 7 }),
  isActive: boolean('is_active').notNull().default(true),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  unique('custom_roles_tenant_id_slug_key').on(table.tenantId, table.slug),
  index('idx_custom_roles_tenant').on(table.tenantId),
])

// Per-tenant permission overrides for built-in roles or custom roles
export const rolePermissionOverrides = pgTable('role_permission_overrides', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  role: userRoleEnum('role'),
  customRoleId: uuid('custom_role_id').references(() => customRoles.id, { onDelete: 'cascade' }),
  permissionKey: varchar('permission_key', { length: 60 }).notNull(),
  isGranted: boolean('is_granted').notNull(),
  updatedBy: uuid('updated_by'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  uniqueIndex('idx_rpo_builtin').on(table.tenantId, table.role, table.permissionKey).where(sql`${table.role} IS NOT NULL`),
  uniqueIndex('idx_rpo_custom').on(table.tenantId, table.customRoleId, table.permissionKey).where(sql`${table.customRoleId} IS NOT NULL`),
  index('idx_rpo_tenant').on(table.tenantId),
])

// ==================== DAY END SESSIONS ====================

export const dayEndSessions = pgTable('day_end_sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  sessionDate: date('session_date').notNull(),
  // The branch this session belongs to (station 1.8): required after the contract step.
  branchId: uuid('branch_id').notNull(),
  openingCash: decimal('opening_cash', { precision: 14, scale: 3 }).notNull().default('0'),
  closingCash: decimal('closing_cash', { precision: 14, scale: 3 }),
  expectedCash: decimal('expected_cash', { precision: 14, scale: 3 }),
  difference: decimal('difference', { precision: 14, scale: 3 }),
  totalSales: decimal('total_sales', { precision: 14, scale: 3 }).notNull().default('0'),
  totalReturns: decimal('total_returns', { precision: 14, scale: 3 }).notNull().default('0'),
  status: varchar('status', { length: 20 }).notNull().default('open'),
  openedBy: uuid('opened_by').references(() => users.id),
  closedBy: uuid('closed_by').references(() => users.id),
  openedAt: timestamp('opened_at').defaultNow().notNull(),
  closedAt: timestamp('closed_at'),
  notes: text('notes'),
}, (table) => [
  index('idx_day_end_sessions_tenant_branch').on(table.tenantId, table.branchId),
  foreignKey({
    name: 'day_end_sessions_branch_id_branches_tenant_id_id_fk',
    columns: [table.tenantId, table.branchId],
    foreignColumns: [branches.tenantId, branches.id],
  }),
])

// ==================== SUPPLIERS & PURCHASES ====================

export const suppliers = pgTable('suppliers', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  name: varchar('name', { length: 255 }).notNull(),
  email: varchar('email', { length: 255 }),
  phone: varchar('phone', { length: 50 }),
  address: text('address'),
  taxId: varchar('tax_id', { length: 50 }),
  balance: decimal('balance', { precision: 14, scale: 3 }).notNull().default('0'),
  paymentTermsTemplateId: uuid('payment_terms_template_id'), // FK to paymentTermsTemplates
  taxInclusive: boolean('tax_inclusive').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('idx_suppliers_is_active').on(table.isActive),
  index('idx_suppliers_tenant_id').on(table.tenantId),
  uniqueIndex('suppliers_tenant_name_unique').on(table.tenantId, table.name).where(sql`${table.name} IS NOT NULL AND ${table.name} != ''`),
])

export const purchases = pgTable('purchases', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  purchaseNo: varchar('purchase_no', { length: 50 }).notNull(),
  purchaseOrderId: uuid('purchase_order_id'), // Link to purchase order (if converted from PO)
  supplierId: uuid('supplier_id').references(() => suppliers.id),
  warehouseId: uuid('warehouse_id').references(() => warehouses.id), // Receiving warehouse
  // The branch this invoice belongs to (station 1.8): required after the contract step.
  branchId: uuid('branch_id').notNull(),
  // Supplier invoice details (moved from purchase orders)
  supplierInvoiceNo: varchar('supplier_invoice_no', { length: 100 }),
  supplierBillDate: date('supplier_bill_date'),
  paymentTerm: varchar('payment_term', { length: 20 }).default('cash'), // 'cash' or 'credit'
  paymentTermsTemplateId: uuid('payment_terms_template_id'), // FK to paymentTermsTemplates
  // Amounts
  subtotal: decimal('subtotal', { precision: 14, scale: 3 }).notNull().default('0'),
  taxAmount: decimal('tax_amount', { precision: 14, scale: 3 }).notNull().default('0'),
  taxBreakdown: jsonb('tax_breakdown'), // Array of TaxBreakdownItem for per-account GL posting
  taxTemplateId: uuid('tax_template_id').references(() => taxTemplates.id, { onDelete: 'set null' }),
  total: decimal('total', { precision: 14, scale: 3 }).notNull().default('0'),
  paidAmount: decimal('paid_amount', { precision: 14, scale: 3 }).notNull().default('0'),
  // Status tracks payment: pending (unpaid), partial, paid, cancelled
  status: purchaseStatusEnum('status').notNull().default('pending'),
  isReturn: boolean('is_return').notNull().default(false),
  returnAgainst: uuid('return_against'),
  returnReason: varchar('return_reason', { length: 50 }), // defective, wrong_item, excess_quantity, damaged, expired, other
  notes: text('notes'),
  tags: text('tags'), // JSON array of tag strings
  cancellationReason: text('cancellation_reason'),
  cancelledAt: timestamp('cancelled_at'),
  createdBy: uuid('created_by').references(() => users.id),
  costCenterId: uuid('cost_center_id').references(() => costCenters.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
  poCommandId: uuid('po_command_id'),
  poCommandActorId: uuid('po_command_actor_id'),
  poCommandHash: text('po_command_hash'),
  poCommandResult: jsonb('po_command_result'),
}, (table) => [
  index('idx_purchases_cost_center_id').on(table.costCenterId),
  index('idx_purchases_status').on(table.status),
  index('idx_purchases_tax_template_id').on(table.taxTemplateId).where(sql`${table.taxTemplateId} IS NOT NULL`),
  index('idx_purchases_tenant_id').on(table.tenantId),
  index('idx_purchases_tenant_status').on(table.tenantId, table.status, table.createdAt),
  index('idx_purchases_tenant_branch').on(table.tenantId, table.branchId),
  foreignKey({
    name: 'purchases_branch_id_branches_tenant_id_id_fk',
    columns: [table.tenantId, table.branchId],
    foreignColumns: [branches.tenantId, branches.id],
  }),
  foreignKey({ name: 'purchases_po_command_actor_fk', columns: [table.tenantId, table.poCommandActorId], foreignColumns: [users.tenantId, users.id] }),
  uniqueIndex('purchases_po_command_key').on(table.tenantId, table.purchaseOrderId, table.poCommandId).where(sql`${table.poCommandId} IS NOT NULL`),
  check('purchases_po_command_tuple', sql`(po_command_id IS NULL AND po_command_actor_id IS NULL AND po_command_hash IS NULL AND po_command_result IS NULL) OR (po_command_id IS NOT NULL AND po_command_actor_id IS NOT NULL AND po_command_hash IS NOT NULL AND btrim(po_command_hash) <> '' AND po_command_result IS NOT NULL AND jsonb_typeof(po_command_result) = 'object' AND purchase_order_id IS NOT NULL)`),
])

export const purchaseItems = pgTable('purchase_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  purchaseId: uuid('purchase_id').notNull().references(() => purchases.id),
  itemId: uuid('item_id').references(() => items.id),
  itemName: varchar('item_name', { length: 255 }).notNull(),
  quantity: decimal('quantity', { precision: 12, scale: 3 }).notNull(),
  originalPurchaseItemId: uuid('original_purchase_item_id'),
  purchaseOrderItemId: uuid('purchase_order_item_id'),
  purchaseReceiptItemId: uuid('purchase_receipt_item_id'),
  stockPosted: boolean('stock_posted'),
  allocatedComponents: jsonb('allocated_components'),
  ...uomCommercialSnapshotColumns(),
  unitPrice: decimal('unit_price', { precision: 14, scale: 3 }).notNull(),
  tax: decimal('tax', { precision: 14, scale: 3 }).notNull().default('0'), // LEGACY: flat amount, kept for backward compat
  taxRate: decimal('tax_rate', { precision: 5, scale: 2 }).notNull().default('0'),
  taxAmount: decimal('tax_amount', { precision: 16, scale: 3 }).notNull().default('0'),
  taxTemplateId: uuid('tax_template_id'),
  taxBreakdown: jsonb('tax_breakdown'),
  total: decimal('total', { precision: 14, scale: 3 }).notNull(),
}, (table) => [
  unique('purchase_items_tenant_id_id_key').on(table.tenantId, table.id),
  index('purchase_items_tenant_original_idx').on(table.tenantId, table.originalPurchaseItemId),
  index('purchase_items_tenant_order_item_idx').on(table.tenantId, table.purchaseOrderItemId),
  index('purchase_items_tenant_receipt_item_idx').on(table.tenantId, table.purchaseReceiptItemId),
  index('purchase_items_tenant_item_unit_idx').on(table.tenantId, table.itemUnitId),
  foreignKey({ name: 'purchase_items_original_fk', columns: [table.tenantId, table.originalPurchaseItemId], foreignColumns: [table.tenantId, table.id] }),
  foreignKey({ name: 'purchase_items_purchase_order_item_fk', columns: [table.tenantId, table.purchaseOrderItemId], foreignColumns: [purchaseOrderItems.tenantId, purchaseOrderItems.id] }),
  foreignKey({ name: 'purchase_items_purchase_receipt_item_fk', columns: [table.tenantId, table.purchaseReceiptItemId], foreignColumns: [purchaseReceiptItems.tenantId, purchaseReceiptItems.id] }),
  foreignKey({ name: 'purchase_items_item_unit_fk', columns: [table.tenantId, table.itemId, table.itemUnitId], foreignColumns: [itemUnits.tenantId, itemUnits.itemId, itemUnits.id] }),
  check('purchase_items_uom_snapshot_complete', sql`(item_unit_id IS NULL AND unit_code IS NULL AND base_unit_code IS NULL AND conversion_factor IS NULL AND quantity_increment IS NULL AND unit_version IS NULL AND base_quantity IS NULL) OR (item_unit_id IS NOT NULL AND unit_code IS NOT NULL AND base_unit_code IS NOT NULL AND conversion_factor IS NOT NULL AND quantity_increment IS NOT NULL AND unit_version IS NOT NULL AND base_quantity IS NOT NULL)`),
  check('purchase_items_uom_item_required', sql`item_unit_id IS NULL OR item_id IS NOT NULL`),
  check('purchase_items_uom_values', sql`conversion_factor IS NULL OR (conversion_factor > 0 AND conversion_factor < 'Infinity'::numeric AND quantity_increment > 0 AND quantity_increment < 'Infinity'::numeric AND unit_version > 0 AND base_quantity > '-Infinity'::numeric AND base_quantity < 'Infinity'::numeric AND ((quantity >= 0 AND base_quantity >= 0) OR (quantity < 0 AND base_quantity <= 0)) AND btrim(unit_code) <> '' AND btrim(base_unit_code) <> '')`),
  check('purchase_items_components', sql`allocated_components IS NULL OR public.uom_component_evidence_valid(allocated_components)`),
])

// ==================== PURCHASE ORDERS ====================

export const purchaseOrders = pgTable('purchase_orders', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  orderNo: varchar('order_no', { length: 50 }).notNull(),
  supplierId: uuid('supplier_id').notNull().references(() => suppliers.id),
  warehouseId: uuid('warehouse_id').notNull().references(() => warehouses.id),
  // The branch this order belongs to (station 1.8): required after the contract step.
  branchId: uuid('branch_id').notNull(),
  expectedDeliveryDate: date('expected_delivery_date'),
  // Note: supplierInvoiceNo and supplierBillDate are now on purchases table
  subtotal: decimal('subtotal', { precision: 14, scale: 3 }).notNull().default('0'),
  taxAmount: decimal('tax_amount', { precision: 14, scale: 3 }).notNull().default('0'),
  taxBreakdown: jsonb('tax_breakdown'),
  taxTemplateId: uuid('tax_template_id').references(() => taxTemplates.id, { onDelete: 'set null' }),
  total: decimal('total', { precision: 14, scale: 3 }).notNull().default('0'),
  // Status: draft → submitted → confirmed → invoice_created → (cancelled)
  status: purchaseOrderStatusEnum('status').notNull().default('draft'),
  notes: text('notes'),
  tags: text('tags'), // JSON array of tag strings
  cancellationReason: text('cancellation_reason'),
  cancelledAt: timestamp('cancelled_at'),
  createdBy: uuid('created_by').references(() => users.id),
  approvedBy: uuid('approved_by').references(() => users.id),
  approvedAt: timestamp('approved_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_purchase_orders_status').on(table.status),
  index('idx_purchase_orders_tax_template_id').on(table.taxTemplateId).where(sql`${table.taxTemplateId} IS NOT NULL`),
  index('idx_purchase_orders_tenant_id').on(table.tenantId),
  index('idx_purchase_orders_tenant_status').on(table.tenantId, table.status, table.createdAt),
  index('idx_purchase_orders_tenant_branch').on(table.tenantId, table.branchId),
  foreignKey({
    name: 'purchase_orders_branch_id_branches_tenant_id_id_fk',
    columns: [table.tenantId, table.branchId],
    foreignColumns: [branches.tenantId, branches.id],
  }),
])

export const purchaseOrderItems = pgTable('purchase_order_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  purchaseOrderId: uuid('purchase_order_id').notNull().references(() => purchaseOrders.id),
  itemId: uuid('item_id').references(() => items.id),
  itemName: varchar('item_name', { length: 255 }).notNull(),
  quantity: decimal('quantity', { precision: 12, scale: 3 }).notNull(),
  receivedQuantity: decimal('received_quantity', { precision: 12, scale: 3 }).default('0'),
  receivedBaseQuantity: decimal('received_base_quantity', { precision: 12, scale: 3 }),
  orderedComponents: jsonb('ordered_components'),
  ...uomCommercialSnapshotColumns(),
  unitPrice: decimal('unit_price', { precision: 14, scale: 3 }).notNull(),
  tax: decimal('tax', { precision: 14, scale: 3 }).notNull().default('0'), // LEGACY: flat amount, kept for backward compat
  taxRate: decimal('tax_rate', { precision: 5, scale: 2 }).notNull().default('0'),
  taxAmount: decimal('tax_amount', { precision: 16, scale: 3 }).notNull().default('0'),
  taxTemplateId: uuid('tax_template_id'),
  taxBreakdown: jsonb('tax_breakdown'),
  total: decimal('total', { precision: 14, scale: 3 }).notNull(),
}, (table) => [
  unique('purchase_order_items_tenant_id_id_key').on(table.tenantId, table.id),
  index('purchase_order_items_tenant_order_idx').on(table.tenantId, table.purchaseOrderId),
  index('purchase_order_items_tenant_item_unit_idx').on(table.tenantId, table.itemUnitId),
  foreignKey({ name: 'purchase_order_items_item_unit_fk', columns: [table.tenantId, table.itemId, table.itemUnitId], foreignColumns: [itemUnits.tenantId, itemUnits.itemId, itemUnits.id] }),
  check('purchase_order_items_uom_snapshot_complete', sql`(item_unit_id IS NULL AND unit_code IS NULL AND base_unit_code IS NULL AND conversion_factor IS NULL AND quantity_increment IS NULL AND unit_version IS NULL AND base_quantity IS NULL) OR (item_unit_id IS NOT NULL AND unit_code IS NOT NULL AND base_unit_code IS NOT NULL AND conversion_factor IS NOT NULL AND quantity_increment IS NOT NULL AND unit_version IS NOT NULL AND base_quantity IS NOT NULL)`),
  check('purchase_order_items_uom_item_required', sql`item_unit_id IS NULL OR item_id IS NOT NULL`),
  check('purchase_order_items_uom_values', sql`conversion_factor IS NULL OR (conversion_factor > 0 AND conversion_factor < 'Infinity'::numeric AND quantity_increment > 0 AND quantity_increment < 'Infinity'::numeric AND unit_version > 0 AND base_quantity >= 0 AND base_quantity < 'Infinity'::numeric AND btrim(unit_code) <> '' AND btrim(base_unit_code) <> '')`),
  check('purchase_order_items_received_base', sql`received_base_quantity IS NULL OR (received_base_quantity >= 0 AND received_base_quantity < 'Infinity'::numeric)`),
  check('purchase_order_items_components', sql`ordered_components IS NULL OR public.uom_component_evidence_valid(ordered_components)`),
])

// Purchase payments for tracking payment history
export const purchasePayments = pgTable('purchase_payments', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  purchaseId: uuid('purchase_id').notNull().references(() => purchases.id),
  amount: decimal('amount', { precision: 14, scale: 3 }).notNull(),
  paymentMethod: paymentMethodEnum('payment_method').notNull().default('cash'),
  paymentReference: varchar('payment_reference', { length: 100 }),
  notes: text('notes'),
  paidAt: timestamp('paid_at').defaultNow().notNull(),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

// Supplier balance audit trail - tracks all changes to supplier balances
export const supplierBalanceAudit = pgTable('supplier_balance_audit', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  supplierId: uuid('supplier_id').notNull().references(() => suppliers.id),
  type: varchar('type', { length: 50 }).notNull(), // 'purchase', 'payment', 'cancel', 'adjustment', 'delete'
  amount: decimal('amount', { precision: 14, scale: 3 }).notNull(),
  previousBalance: decimal('previous_balance', { precision: 14, scale: 3 }).notNull(),
  newBalance: decimal('new_balance', { precision: 14, scale: 3 }).notNull(),
  referenceType: varchar('reference_type', { length: 50 }), // 'purchase', 'purchase_payment'
  referenceId: uuid('reference_id'),
  notes: text('notes'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('idx_supplier_balance_audit_created').on(table.createdAt),
  index('idx_supplier_balance_audit_reference').on(table.referenceType, table.referenceId),
  index('idx_supplier_balance_audit_supplier').on(table.supplierId),
  index('idx_supplier_balance_audit_tenant').on(table.tenantId),
  index('idx_supplier_balance_audit_tenant_id').on(table.tenantId),
  index('idx_supplier_balance_audit_type').on(table.type),
])

// ==================== ITEM SUPPLIER COSTS ====================

export const itemSupplierCosts = pgTable('item_supplier_costs', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  itemId: uuid('item_id').notNull().references(() => items.id),
  supplierId: uuid('supplier_id').notNull().references(() => suppliers.id),
  lastCostPrice: decimal('last_cost_price', { precision: 14, scale: 3 }).notNull().default('0'),
  lastPurchaseDate: timestamp('last_purchase_date'),
  lastPurchaseId: uuid('last_purchase_id').references(() => purchases.id),
  totalPurchasedQty: decimal('total_purchased_qty', { precision: 12, scale: 3 }).notNull().default('0'),
  supplierPartNumber: varchar('supplier_part_number', { length: 100 }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('item_supplier_costs_tenant_item_idx').on(table.tenantId, table.itemId),
  uniqueIndex('item_supplier_costs_tenant_item_supplier_idx').on(table.tenantId, table.itemId, table.supplierId),
  index('item_supplier_costs_tenant_supplier_idx').on(table.tenantId, table.supplierId),
])

// ==================== ITEM COST HISTORY ====================

export const itemCostHistory = pgTable('item_cost_history', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  itemId: uuid('item_id').notNull().references(() => items.id),
  supplierId: uuid('supplier_id').references(() => suppliers.id),
  source: costChangeSourceEnum('source').notNull(),
  previousCostPrice: decimal('previous_cost_price', { precision: 14, scale: 3 }).notNull().default('0'),
  newCostPrice: decimal('new_cost_price', { precision: 14, scale: 3 }).notNull().default('0'),
  purchasePrice: decimal('purchase_price', { precision: 14, scale: 3 }),
  quantity: decimal('quantity', { precision: 12, scale: 3 }),
  stockBefore: decimal('stock_before', { precision: 12, scale: 3 }),
  stockAfter: decimal('stock_after', { precision: 12, scale: 3 }),
  purchaseItemId: uuid('purchase_item_id'),
  purchaseReceiptItemId: uuid('purchase_receipt_item_id'),
  commercialValue: decimal('commercial_value', { precision: 16, scale: 3 }),
  referenceId: uuid('reference_id'),
  referenceNo: varchar('reference_no', { length: 50 }),
  notes: text('notes'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('item_cost_history_tenant_item_created_idx').on(table.tenantId, table.itemId, table.createdAt.desc().nullsFirst()),
  index('item_cost_history_tenant_item_idx').on(table.tenantId, table.itemId),
  index('item_cost_history_tenant_purchase_item_idx').on(table.tenantId, table.purchaseItemId),
  index('item_cost_history_tenant_receipt_item_idx').on(table.tenantId, table.purchaseReceiptItemId),
  foreignKey({ name: 'item_cost_history_purchase_item_fk', columns: [table.tenantId, table.purchaseItemId], foreignColumns: [purchaseItems.tenantId, purchaseItems.id] }),
  foreignKey({ name: 'item_cost_history_purchase_receipt_item_fk', columns: [table.tenantId, table.purchaseReceiptItemId], foreignColumns: [purchaseReceiptItems.tenantId, purchaseReceiptItems.id] }),
  check('item_cost_history_commercial_value', sql`commercial_value IS NULL OR (commercial_value >= 0 AND commercial_value < 'Infinity'::numeric)`),
])

// ==================== PURCHASE RECEIPTS (GRN) ====================

export const purchaseReceipts = pgTable('purchase_receipts', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  receiptNo: varchar('receipt_no', { length: 50 }).notNull(), // GRN-YYYYMMDD-###
  purchaseOrderId: uuid('purchase_order_id').references(() => purchaseOrders.id),
  warehouseId: uuid('warehouse_id').references(() => warehouses.id),
  supplierId: uuid('supplier_id').references(() => suppliers.id),
  receiptDate: date('receipt_date').notNull(),
  status: purchaseReceiptStatusEnum('status').notNull().default('draft'),
  supplierInvoiceNo: varchar('supplier_invoice_no', { length: 100 }),
  supplierBillDate: date('supplier_bill_date'),
  notes: text('notes'),
  receivedBy: uuid('received_by').references(() => users.id),
  cancellationReason: text('cancellation_reason'),
  cancelledAt: timestamp('cancelled_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

export const purchaseReceiptItems = pgTable('purchase_receipt_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  receiptId: uuid('receipt_id').notNull().references(() => purchaseReceipts.id, { onDelete: 'cascade' }),
  purchaseOrderItemId: uuid('purchase_order_item_id'),
  itemId: uuid('item_id').references(() => items.id),
  itemName: varchar('item_name', { length: 255 }).notNull(),
  quantityReceived: decimal('quantity_received', { precision: 12, scale: 3 }).notNull(),
  quantityAccepted: decimal('quantity_accepted', { precision: 12, scale: 3 }).notNull(),
  quantityRejected: decimal('quantity_rejected', { precision: 12, scale: 3 }).notNull().default('0'),
  baseQuantityReceived: decimal('base_quantity_received', { precision: 12, scale: 3 }),
  baseQuantityAccepted: decimal('base_quantity_accepted', { precision: 12, scale: 3 }),
  baseQuantityRejected: decimal('base_quantity_rejected', { precision: 12, scale: 3 }),
  unitPrice: decimal('unit_price', { precision: 14, scale: 3 }),
  receivedValue: decimal('received_value', { precision: 16, scale: 3 }),
  acceptedValue: decimal('accepted_value', { precision: 16, scale: 3 }),
  stockPosted: boolean('stock_posted'),
  receivedComponents: jsonb('received_components'),
  acceptedComponents: jsonb('accepted_components'),
  ...uomReceiptSnapshotColumns(),
  rejectionReason: text('rejection_reason'),
  notes: text('notes'),
}, (table) => [
  unique('purchase_receipt_items_tenant_id_id_key').on(table.tenantId, table.id),
  index('purchase_receipt_items_tenant_order_item_idx').on(table.tenantId, table.purchaseOrderItemId),
  index('purchase_receipt_items_tenant_item_unit_idx').on(table.tenantId, table.itemUnitId),
  foreignKey({ name: 'purchase_receipt_items_purchase_order_item_fk', columns: [table.tenantId, table.purchaseOrderItemId], foreignColumns: [purchaseOrderItems.tenantId, purchaseOrderItems.id] }),
  foreignKey({ name: 'purchase_receipt_items_item_unit_fk', columns: [table.tenantId, table.itemId, table.itemUnitId], foreignColumns: [itemUnits.tenantId, itemUnits.itemId, itemUnits.id] }),
  check('purchase_receipt_items_uom_snapshot_complete', sql`(item_unit_id IS NULL AND unit_code IS NULL AND base_unit_code IS NULL AND conversion_factor IS NULL AND quantity_increment IS NULL AND unit_version IS NULL) OR (item_unit_id IS NOT NULL AND unit_code IS NOT NULL AND base_unit_code IS NOT NULL AND conversion_factor IS NOT NULL AND quantity_increment IS NOT NULL AND unit_version IS NOT NULL)`),
  check('purchase_receipt_items_uom_item_required', sql`item_unit_id IS NULL OR item_id IS NOT NULL`),
  check('purchase_receipt_items_uom_values', sql`conversion_factor IS NULL OR (conversion_factor > 0 AND conversion_factor < 'Infinity'::numeric AND quantity_increment > 0 AND quantity_increment < 'Infinity'::numeric AND unit_version > 0 AND btrim(unit_code) <> '' AND btrim(base_unit_code) <> '')`),
  check('purchase_receipt_items_base_quantities', sql`(base_quantity_received IS NULL AND base_quantity_accepted IS NULL AND base_quantity_rejected IS NULL) OR (base_quantity_received IS NOT NULL AND base_quantity_accepted IS NOT NULL AND base_quantity_rejected IS NOT NULL AND base_quantity_received = base_quantity_accepted + base_quantity_rejected AND base_quantity_accepted >= 0 AND base_quantity_rejected >= 0 AND base_quantity_received < 'Infinity'::numeric)`),
  check('purchase_receipt_items_uom_base_quantities', sql`item_unit_id IS NULL OR (base_quantity_received IS NOT NULL AND base_quantity_accepted IS NOT NULL AND base_quantity_rejected IS NOT NULL)`),
  check('purchase_receipt_items_values', sql`(unit_price IS NULL OR (unit_price >= 0 AND unit_price < 'Infinity'::numeric)) AND (received_value IS NULL OR (received_value >= 0 AND received_value < 'Infinity'::numeric)) AND (accepted_value IS NULL OR (accepted_value >= 0 AND accepted_value < 'Infinity'::numeric))`),
  check('purchase_receipt_items_components', sql`(received_components IS NULL OR public.uom_component_evidence_valid(received_components)) AND (accepted_components IS NULL OR public.uom_component_evidence_valid(accepted_components))`),
])

export const stockMovements = pgTable('stock_movements', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  warehouseId: uuid('warehouse_id').references(() => warehouses.id), // Nullable for migration
  // The branch this movement happened at (station 1.8): required after the contract step.
  branchId: uuid('branch_id').notNull(),
  itemId: uuid('item_id').notNull().references(() => items.id),
  type: stockMovementTypeEnum('type').notNull(),
  quantity: decimal('quantity', { precision: 12, scale: 3 }).notNull(),
  referenceType: varchar('reference_type', { length: 50 }),
  referenceId: uuid('reference_id'),
  saleItemId: uuid('sale_item_id'),
  purchaseItemId: uuid('purchase_item_id'),
  purchaseReceiptItemId: uuid('purchase_receipt_item_id'),
  notes: text('notes'),
  createdBy: uuid('created_by').references(() => users.id),
  costCenterId: uuid('cost_center_id').references(() => costCenters.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('idx_stock_movements_cost_center_id').on(table.costCenterId),
  foreignKey({
    name: 'stock_movements_branch_id_branches_tenant_id_id_fk',
    columns: [table.tenantId, table.branchId],
    foreignColumns: [branches.tenantId, branches.id],
  }),
  index('idx_stock_movements_tenant_branch_created').on(table.tenantId, table.branchId, table.createdAt),
  foreignKey({ name: 'stock_movements_sale_item_fk', columns: [table.tenantId, table.saleItemId], foreignColumns: [saleItems.tenantId, saleItems.id] }),
  foreignKey({ name: 'stock_movements_purchase_item_fk', columns: [table.tenantId, table.purchaseItemId], foreignColumns: [purchaseItems.tenantId, purchaseItems.id] }),
  foreignKey({ name: 'stock_movements_purchase_receipt_item_fk', columns: [table.tenantId, table.purchaseReceiptItemId], foreignColumns: [purchaseReceiptItems.tenantId, purchaseReceiptItems.id] }),
  index('stock_movements_tenant_sale_item_idx').on(table.tenantId, table.saleItemId).where(sql`${table.saleItemId} IS NOT NULL`),
  index('stock_movements_tenant_purchase_item_idx').on(table.tenantId, table.purchaseItemId).where(sql`${table.purchaseItemId} IS NOT NULL`),
  index('stock_movements_tenant_receipt_item_idx').on(table.tenantId, table.purchaseReceiptItemId).where(sql`${table.purchaseReceiptItemId} IS NOT NULL`),
])

// ==================== STOCK TAKES (PHYSICAL INVENTORY COUNT) ====================

export const stockTakes = pgTable('stock_takes', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  countNo: varchar('count_no', { length: 50 }).notNull(), // SC-YYYYMMDD-###
  warehouseId: uuid('warehouse_id').notNull().references(() => warehouses.id),
  status: stockTakeStatusEnum('status').notNull().default('draft'),
  countType: varchar('count_type', { length: 20 }).notNull().default('full'), // full, partial, category
  categoryId: uuid('category_id').references(() => categories.id), // For category-based counts
  notes: text('notes'),
  createdBy: uuid('created_by').references(() => users.id),
  approvedBy: uuid('approved_by').references(() => users.id),
  approvedAt: timestamp('approved_at'),
  startedAt: timestamp('started_at'),
  completedAt: timestamp('completed_at'),
  totalItems: integer('total_items').notNull().default(0),
  itemsCounted: integer('items_counted').notNull().default(0),
  varianceCount: integer('variance_count').notNull().default(0),
  totalVarianceValue: decimal('total_variance_value', { precision: 14, scale: 3 }).notNull().default('0'),
  cancellationReason: text('cancellation_reason'),
  cancelledAt: timestamp('cancelled_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_stock_takes_status').on(table.status),
])

export const stockTakeItems = pgTable('stock_take_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  stockTakeId: uuid('stock_take_id').notNull().references(() => stockTakes.id, { onDelete: 'cascade' }),
  itemId: uuid('item_id').notNull().references(() => items.id),
  itemName: varchar('item_name', { length: 255 }).notNull(),
  itemSku: varchar('item_sku', { length: 100 }),
  binLocation: varchar('bin_location', { length: 50 }),
  expectedQuantity: decimal('expected_quantity', { precision: 12, scale: 3 }).notNull(),
  countedQuantity: decimal('counted_quantity', { precision: 12, scale: 3 }),
  variance: decimal('variance', { precision: 12, scale: 3 }),
  varianceValue: decimal('variance_value', { precision: 14, scale: 3 }),
  costPrice: decimal('cost_price', { precision: 14, scale: 3 }).notNull().default('0'),
  countedBy: uuid('counted_by').references(() => users.id),
  countedAt: timestamp('counted_at'),
  notes: text('notes'),
})

// ==================== ITEM BATCHES (LOT/BATCH TRACKING) ====================

export const itemBatches = pgTable('item_batches', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  itemId: uuid('item_id').notNull().references(() => items.id),
  batchNumber: varchar('batch_number', { length: 100 }).notNull(),
  warehouseId: uuid('warehouse_id').references(() => warehouses.id),
  manufacturingDate: date('manufacturing_date'),
  expiryDate: date('expiry_date'),
  initialQuantity: decimal('initial_quantity', { precision: 12, scale: 3 }).notNull(),
  currentQuantity: decimal('current_quantity', { precision: 12, scale: 3 }).notNull(),
  supplierBatchNumber: varchar('supplier_batch_number', { length: 100 }),
  purchaseReceiptId: uuid('purchase_receipt_id').references(() => purchaseReceipts.id),
  supplierId: uuid('supplier_id').references(() => suppliers.id),
  status: batchStatusEnum('status').notNull().default('active'),
  notes: text('notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_item_batches_status').on(table.status),
])

// ==================== SERIAL NUMBER TRACKING ====================

export const itemSerialNumbers = pgTable('item_serial_numbers', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  itemId: uuid('item_id').notNull().references(() => items.id),
  warehouseId: uuid('warehouse_id').references(() => warehouses.id),
  serialNumber: varchar('serial_number', { length: 255 }).notNull(),
  status: serialNumberStatusEnum('status').notNull().default('available'),
  warrantyStartDate: date('warranty_start_date'),
  warrantyEndDate: date('warranty_end_date'),
  warrantyNotes: text('warranty_notes'),
  notes: text('notes'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_serial_numbers_number').on(table.tenantId, table.serialNumber),
  index('idx_serial_numbers_status').on(table.tenantId, table.status),
  index('idx_serial_numbers_tenant_item').on(table.tenantId, table.itemId),
  index('idx_serial_numbers_warehouse').on(table.tenantId, table.warehouseId).where(sql`${table.warehouseId} IS NOT NULL`),
  index('idx_serial_numbers_warranty').on(table.tenantId, table.warrantyEndDate).where(sql`${table.warrantyEndDate} IS NOT NULL`),
  unique('item_serial_numbers_tenant_id_item_id_serial_number_key').on(table.tenantId, table.itemId, table.serialNumber),
])

export const serialNumberMovements = pgTable('serial_number_movements', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  serialNumberId: uuid('serial_number_id').notNull().references(() => itemSerialNumbers.id),
  fromStatus: serialNumberStatusEnum('from_status'),
  toStatus: serialNumberStatusEnum('to_status').notNull(),
  fromWarehouseId: uuid('from_warehouse_id').references(() => warehouses.id),
  toWarehouseId: uuid('to_warehouse_id').references(() => warehouses.id),
  referenceType: varchar('reference_type', { length: 50 }),
  referenceId: uuid('reference_id'),
  purchaseItemId: uuid('purchase_item_id'),
  purchaseReceiptItemId: uuid('purchase_receipt_item_id'),
  changedBy: uuid('changed_by').references(() => users.id),
  notes: text('notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('idx_serial_movements_reference').on(table.referenceType, table.referenceId).where(sql`${table.referenceId} IS NOT NULL`),
  index('idx_serial_movements_serial').on(table.serialNumberId),
  index('idx_serial_movements_tenant').on(table.tenantId),
  index('serial_number_movements_tenant_purchase_item_idx').on(table.tenantId, table.purchaseItemId),
  index('serial_number_movements_tenant_receipt_item_idx').on(table.tenantId, table.purchaseReceiptItemId),
  foreignKey({ name: 'serial_number_movements_purchase_item_fk', columns: [table.tenantId, table.purchaseItemId], foreignColumns: [purchaseItems.tenantId, purchaseItems.id] }),
  foreignKey({ name: 'serial_number_movements_purchase_receipt_item_fk', columns: [table.tenantId, table.purchaseReceiptItemId], foreignColumns: [purchaseReceiptItems.tenantId, purchaseReceiptItems.id] }),
])

// ==================== PURCHASE REQUISITIONS ====================

export const purchaseRequisitions = pgTable('purchase_requisitions', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  requisitionNo: varchar('requisition_no', { length: 50 }).notNull(),
  status: purchaseRequisitionStatusEnum('status').notNull().default('draft'),
  requestedBy: uuid('requested_by').references(() => users.id),
  department: varchar('department', { length: 100 }),
  costCenterId: uuid('cost_center_id').references(() => costCenters.id),
  requiredByDate: date('required_by_date'),
  purpose: text('purpose'),
  notes: text('notes'),
  estimatedTotal: decimal('estimated_total', { precision: 14, scale: 3 }).notNull().default('0'),
  approvedBy: uuid('approved_by').references(() => users.id),
  approvedAt: timestamp('approved_at'),
  approvalNotes: text('approval_notes'),
  rejectedBy: uuid('rejected_by').references(() => users.id),
  rejectedAt: timestamp('rejected_at'),
  rejectionReason: text('rejection_reason'),
  cancellationReason: text('cancellation_reason'),
  cancelledAt: timestamp('cancelled_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_purchase_requisitions_status').on(table.tenantId, table.status),
  index('idx_purchase_requisitions_tenant').on(table.tenantId),
])

export const purchaseRequisitionItems = pgTable('purchase_requisition_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  requisitionId: uuid('requisition_id').notNull().references(() => purchaseRequisitions.id, { onDelete: 'cascade' }),
  itemId: uuid('item_id').references(() => items.id),
  itemName: varchar('item_name', { length: 255 }).notNull(),
  quantity: decimal('quantity', { precision: 12, scale: 3 }).notNull(),
  orderedQuantity: decimal('ordered_quantity', { precision: 12, scale: 3 }).notNull().default('0'),
  estimatedUnitPrice: decimal('estimated_unit_price', { precision: 14, scale: 3 }).notNull().default('0'),
  estimatedTotal: decimal('estimated_total', { precision: 14, scale: 3 }).notNull().default('0'),
  preferredSupplierId: uuid('preferred_supplier_id').references(() => suppliers.id),
  warehouseId: uuid('warehouse_id').references(() => warehouses.id),
  notes: text('notes'),
}, (table) => [
  index('idx_purchase_requisition_items_requisition').on(table.requisitionId),
])

// ==================== SUPPLIER QUOTATIONS ====================

export const supplierQuotations = pgTable('supplier_quotations', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  quotationNo: varchar('quotation_no', { length: 50 }).notNull(),
  supplierId: uuid('supplier_id').notNull().references(() => suppliers.id),
  requisitionId: uuid('requisition_id').references(() => purchaseRequisitions.id),
  status: supplierQuotationStatusEnum('status').notNull().default('draft'),
  validUntil: date('valid_until'),
  deliveryDays: integer('delivery_days'),
  paymentTerms: varchar('payment_terms', { length: 255 }),
  subtotal: decimal('subtotal', { precision: 14, scale: 3 }).notNull().default('0'),
  taxAmount: decimal('tax_amount', { precision: 14, scale: 3 }).notNull().default('0'),
  taxBreakdown: jsonb('tax_breakdown'),
  taxTemplateId: uuid('tax_template_id').references(() => taxTemplates.id, { onDelete: 'set null' }),
  total: decimal('total', { precision: 14, scale: 3 }).notNull().default('0'),
  supplierReference: varchar('supplier_reference', { length: 100 }),
  notes: text('notes'),
  convertedToPOId: uuid('converted_to_po_id').references(() => purchaseOrders.id),
  cancellationReason: text('cancellation_reason'),
  cancelledAt: timestamp('cancelled_at'),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_supplier_quotations_status').on(table.tenantId, table.status),
  index('idx_supplier_quotations_supplier').on(table.supplierId),
  index('idx_supplier_quotations_tenant').on(table.tenantId),
])

export const supplierQuotationItems = pgTable('supplier_quotation_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  quotationId: uuid('quotation_id').notNull().references(() => supplierQuotations.id, { onDelete: 'cascade' }),
  itemId: uuid('item_id').references(() => items.id),
  itemName: varchar('item_name', { length: 255 }).notNull(),
  quantity: decimal('quantity', { precision: 12, scale: 3 }).notNull(),
  ...uomCommercialSnapshotColumns(),
  unitPrice: decimal('unit_price', { precision: 14, scale: 3 }).notNull().default('0'),
  tax: decimal('tax', { precision: 14, scale: 3 }).notNull().default('0'), // LEGACY: flat amount, kept for backward compat
  taxRate: decimal('tax_rate', { precision: 5, scale: 2 }).notNull().default('0'),
  taxAmount: decimal('tax_amount', { precision: 16, scale: 3 }).notNull().default('0'),
  taxTemplateId: uuid('tax_template_id'),
  taxBreakdown: jsonb('tax_breakdown'),
  total: decimal('total', { precision: 14, scale: 3 }).notNull().default('0'),
  deliveryDays: integer('delivery_days'),
  notes: text('notes'),
}, (table) => [
  index('idx_supplier_quotation_items_quotation').on(table.quotationId),
  index('supplier_quotation_items_tenant_item_unit_idx').on(table.tenantId, table.itemUnitId),
  foreignKey({ name: 'supplier_quotation_items_item_unit_fk', columns: [table.tenantId, table.itemId, table.itemUnitId], foreignColumns: [itemUnits.tenantId, itemUnits.itemId, itemUnits.id] }),
  check('supplier_quotation_items_uom_snapshot_complete', sql`(item_unit_id IS NULL AND unit_code IS NULL AND base_unit_code IS NULL AND conversion_factor IS NULL AND quantity_increment IS NULL AND unit_version IS NULL AND base_quantity IS NULL) OR (item_unit_id IS NOT NULL AND unit_code IS NOT NULL AND base_unit_code IS NOT NULL AND conversion_factor IS NOT NULL AND quantity_increment IS NOT NULL AND unit_version IS NOT NULL AND base_quantity IS NOT NULL)`),
  check('supplier_quotation_items_uom_item_required', sql`item_unit_id IS NULL OR item_id IS NOT NULL`),
  check('supplier_quotation_items_uom_values', sql`conversion_factor IS NULL OR (conversion_factor > 0 AND conversion_factor < 'Infinity'::numeric AND quantity_increment > 0 AND quantity_increment < 'Infinity'::numeric AND unit_version > 0 AND base_quantity >= 0 AND base_quantity < 'Infinity'::numeric AND btrim(unit_code) <> '' AND btrim(base_unit_code) <> '')`),
])

// ==================== SETTINGS ====================

export const settings = pgTable('settings', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').references(() => tenants.id),
  key: varchar('key', { length: 100 }).notNull(),
  value: text('value'),
  type: varchar('type', { length: 20 }).default('string'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  uniqueIndex('offline_setting').on(table.tenantId, table.key)
    .where(sql`${table.key}::text = ANY ((ARRAY['pos_offline_idle_minutes'::varchar, 'pos_offline_customer_cap'::varchar, 'pos_offline_device_cap'::varchar])::text[])`),
])

// ==================== UNIFIED FILE SYSTEM ====================

export const files = pgTable('files', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  fileName: varchar('file_name', { length: 255 }).notNull(),
  fileUrl: text('file_url').notNull(),
  fileSize: integer('file_size'),
  fileType: varchar('file_type', { length: 100 }),
  contentHash: varchar('content_hash', { length: 64 }),
  isPrivate: boolean('is_private').notNull().default(false),
  isFolder: boolean('is_folder').notNull().default(false),
  folderId: uuid('folder_id'),
  attachedToType: varchar('attached_to_type', { length: 50 }),
  attachedToId: uuid('attached_to_id'),
  attachedToField: varchar('attached_to_field', { length: 50 }),
  // Station 1.9c.iv: the branch of the document the attachment belongs to. It is
  // stamped on upload and backfilled by 0156 for the five branch-parented
  // types; a row whose branch cannot be resolved stays NULL and is answered as
  // a company-only row by the resolver (never as a row of no branch).
  branchId: uuid('branch_id'),
  // Station 1.9c.iv (review round 2, finding 2): the private copy of the object
  // the copy script wrote. `fileUrl` keeps the original url for the grace
  // period, so a rollback answers the url the client rendered before the
  // station; the serving route reads the private copy from here.
  privateFileUrl: text('private_file_url'),
  // Station 1.9c.iv (review round 3, finding 4): the moment the copy script
  // verified the private copy. The copy log is rebuilt from this column, and a
  // row without a date is never old enough for the purge to delete its public
  // original.
  privateCopiedAt: timestamp('private_copied_at'),
  // Station 1.9c.iv (review round 2, finding 3): the row this one was linked
  // from. A linked row keeps the branch stamp of its source and is never
  // re-stamped by a move of the stock location of the estimate it is linked to.
  // It is a durable mark: the column carries no foreign key, so deleting the
  // source never erases it (review round 3, finding 2).
  linkedFromFileId: uuid('linked_from_file_id'),
  // Station 1.9c.iv (review round 3, finding 2): the branch scope of the source
  // of a linked row. It is written when the link is created and outlives the
  // source, so a linked row never follows the estimate after the source is
  // deleted.
  linkSourceBranchId: uuid('link_source_branch_id'),
  thumbnailUrl: text('thumbnail_url'),
  imageWidth: integer('image_width'),
  imageHeight: integer('image_height'),
  description: text('description'),
  category: varchar('category', { length: 50 }),
  uploadedBy: uuid('uploaded_by').references(() => users.id),

  // Enhanced metadata
  metadata: jsonb('metadata'), // EXIF data, document properties, etc.
  tags: text('tags').array(), // Tags for organization
  processingStatus: varchar('processing_status', { length: 20 }).default('none'), // none, pending, processing, completed, failed
  previewUrl: text('preview_url'), // Generated preview URL

  // Versioning
  versionNumber: integer('version_number').default(1),
  latestVersionId: uuid('latest_version_id'), // Self-ref to latest version (for original files)
  originalFileId: uuid('original_file_id'), // Points to the original file (for versioned copies)

  // Full-text search
  searchContent: text('search_content'), // Extracted text from documents

  // Starred/pinned
  isStarred: boolean('is_starred').default(false),

  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  foreignKey({
    name: 'files_folder_id_fkey',
    columns: [table.folderId],
    foreignColumns: [table.id],
  }).onDelete('set null'),
  foreignKey({
    name: 'files_latest_version_fk',
    columns: [table.latestVersionId],
    foreignColumns: [table.id],
  }).onDelete('set null'),
  foreignKey({
    name: 'files_original_file_fk',
    columns: [table.originalFileId],
    foreignColumns: [table.id],
  }).onDelete('set null'),
  foreignKey({
    name: 'files_tenant_branch_fk',
    columns: [table.tenantId, table.branchId],
    foreignColumns: [branches.tenantId, branches.id],
  }),
  index('idx_files_is_starred').on(table.isStarred).where(sql`${table.isStarred} = true`),
  index('idx_files_link_source_branch').on(table.tenantId, table.linkSourceBranchId),
  index('idx_files_linked_from').on(table.tenantId, table.linkedFromFileId),
  index('idx_files_original_file_id').on(table.originalFileId),
  index('idx_files_processing_status').on(table.processingStatus),
  index('idx_files_search_content').using('gin', sql`to_tsvector('english', coalesce(${table.searchContent}, ''))`),
  index('idx_files_tags').using('gin', table.tags),
  index('idx_files_tenant_attached').on(table.tenantId, table.attachedToType, table.attachedToId),
  index('idx_files_tenant_branch').on(table.tenantId, table.branchId),
  index('idx_files_tenant_folder').on(table.tenantId, table.folderId),
  index('idx_files_tenant_hash').on(table.tenantId, table.contentHash).where(sql`${table.contentHash} IS NOT NULL`),
  index('idx_files_tenant_id').on(table.tenantId),
])

// ==================== FILE SYSTEM ENHANCEMENTS ====================

// File version history
export const fileVersions = pgTable('file_versions', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  fileId: uuid('file_id').notNull().references(() => files.id, { onDelete: 'cascade' }),
  versionNumber: integer('version_number').notNull(),
  fileUrl: text('file_url').notNull(),
  fileSize: integer('file_size'),
  contentHash: varchar('content_hash', { length: 64 }),
  changeDescription: text('change_description'),
  uploadedBy: uuid('uploaded_by').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  unique('file_versions_file_version_unique').on(table.fileId, table.versionNumber),
  index('idx_file_versions_file_id').on(table.fileId),
  index('idx_file_versions_tenant_id').on(table.tenantId),
])

// User-created collections for organizing files
export const collections = pgTable('collections', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  name: varchar('name', { length: 255 }).notNull(),
  description: text('description'),
  color: varchar('color', { length: 7 }), // Hex color like #FF5733
  icon: varchar('icon', { length: 50 }), // Icon name
  isSmartCollection: boolean('is_smart_collection').default(false),
  filterRules: jsonb('filter_rules'), // For smart collections
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_collections_created_by').on(table.createdBy),
  index('idx_collections_tenant_id').on(table.tenantId),
])

// Junction table: collections <-> files
export const collectionFiles = pgTable('collection_files', {
  id: uuid('id').primaryKey().defaultRandom(),
  collectionId: uuid('collection_id').notNull().references(() => collections.id, { onDelete: 'cascade' }),
  fileId: uuid('file_id').notNull().references(() => files.id, { onDelete: 'cascade' }),
  addedBy: uuid('added_by').references(() => users.id),
  addedAt: timestamp('added_at').defaultNow().notNull(),
}, (table) => [
  unique('collection_files_unique').on(table.collectionId, table.fileId),
  index('idx_collection_files_collection_id').on(table.collectionId),
  index('idx_collection_files_file_id').on(table.fileId),
])

// File audit log - tracks access and modifications
export const fileAuditLogs = pgTable('file_audit_logs', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  fileId: uuid('file_id').references(() => files.id, { onDelete: 'set null' }),
  userId: uuid('user_id').references(() => users.id),
  action: varchar('action', { length: 50 }).notNull(), // 'viewed', 'downloaded', 'uploaded', 'deleted', 'renamed', 'moved', 'shared', 'version_created', 'restored'
  fileName: varchar('file_name', { length: 255 }), // Snapshot of file name at time of action
  ipAddress: varchar('ip_address', { length: 45 }),
  userAgent: text('user_agent'),
  details: jsonb('details'), // Additional context
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('idx_file_audit_logs_action').on(table.action),
  index('idx_file_audit_logs_created_at').on(table.createdAt.desc().nullsFirst()),
  index('idx_file_audit_logs_file_id').on(table.fileId),
  index('idx_file_audit_logs_tenant_id').on(table.tenantId),
  index('idx_file_audit_logs_user_id').on(table.userId),
])

// ==================== NOTIFICATION SYSTEM ====================

// SMS Settings (per tenant)
export const smsSettings = pgTable('sms_settings', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }).unique('sms_settings_tenant_id_key'),

  provider: varchar('provider', { length: 50 }).notNull().default('none'), // 'none', 'websms_lk', 'twilio', 'generic_http'
  isEnabled: boolean('is_enabled').notNull().default(false),

  // WebSMS.lk / Newsletters.lk
  websmsApiKey: varchar('websms_api_key', { length: 255 }),
  websmsApiToken: varchar('websms_api_token', { length: 255 }),
  websmsSenderId: varchar('websms_sender_id', { length: 20 }),

  // Twilio
  twilioAccountSid: varchar('twilio_account_sid', { length: 100 }),
  twilioAuthToken: varchar('twilio_auth_token', { length: 255 }),
  twilioPhoneNumber: varchar('twilio_phone_number', { length: 20 }),

  // Generic HTTP Gateway
  genericApiUrl: varchar('generic_api_url', { length: 500 }),
  genericMethod: varchar('generic_method', { length: 10 }).default('POST'),
  genericHeaders: jsonb('generic_headers').default('{}'),
  genericBodyTemplate: text('generic_body_template'),
  genericAuthType: varchar('generic_auth_type', { length: 20 }), // 'none', 'basic', 'bearer', 'api_key'
  genericAuthValue: varchar('generic_auth_value', { length: 255 }),
  // ERPNext-style params
  genericMessageParam: varchar('generic_message_param', { length: 50 }).default('text'),
  genericRecipientParam: varchar('generic_recipient_param', { length: 50 }).default('to'),
  genericStaticParams: jsonb('generic_static_params').default('[]'), // Array of {key, value}

  dailyLimit: integer('daily_limit').default(500),
  monthlyLimit: integer('monthly_limit').default(10000),

  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_sms_settings_tenant_id').on(table.tenantId),
])

// Email Settings (per tenant)
export const emailSettings = pgTable('email_settings', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }).unique('email_settings_tenant_id_key'),

  provider: varchar('provider', { length: 50 }).notNull().default('none'), // 'none', 'smtp', 'sendgrid', 'resend'
  isEnabled: boolean('is_enabled').notNull().default(false),

  fromName: varchar('from_name', { length: 100 }),
  fromEmail: varchar('from_email', { length: 255 }),
  replyToEmail: varchar('reply_to_email', { length: 255 }),

  // SMTP (Nodemailer)
  smtpHost: varchar('smtp_host', { length: 255 }),
  smtpPort: integer('smtp_port').default(587),
  smtpSecure: boolean('smtp_secure').default(true),
  smtpUser: varchar('smtp_user', { length: 255 }),
  smtpPassword: varchar('smtp_password', { length: 255 }),

  // SendGrid
  sendgridApiKey: varchar('sendgrid_api_key', { length: 255 }),

  // Resend
  resendApiKey: varchar('resend_api_key', { length: 255 }),

  dailyLimit: integer('daily_limit').default(500),
  monthlyLimit: integer('monthly_limit').default(10000),

  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_email_settings_tenant_id').on(table.tenantId),
])

// Notification Templates
export const notificationTemplates = pgTable('notification_templates', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),

  name: varchar('name', { length: 100 }).notNull(),
  channel: varchar('channel', { length: 20 }).notNull(), // 'sms', 'email', 'both'

  // Auto-trigger settings
  triggerEvent: varchar('trigger_event', { length: 100 }), // 'work_order.created', 'appointment.reminder', etc.
  isAutoTrigger: boolean('is_auto_trigger').default(false),

  // SMS content
  smsContent: text('sms_content'),

  // Email content
  emailSubject: varchar('email_subject', { length: 255 }),
  emailBody: text('email_body'),

  isActive: boolean('is_active').notNull().default(true),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_notification_templates_tenant').on(table.tenantId),
  index('idx_notification_templates_tenant_id').on(table.tenantId),
  index('idx_notification_templates_trigger').on(table.tenantId, table.triggerEvent).where(sql`${table.isAutoTrigger} = true`),
])

// Notification Logs (message history)
export const notificationLogs = pgTable('notification_logs', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),

  channel: varchar('channel', { length: 20 }).notNull(), // 'sms', 'email'
  status: varchar('status', { length: 20 }).notNull().default('pending'), // 'pending', 'sent', 'delivered', 'failed'

  // Recipient info
  recipientType: varchar('recipient_type', { length: 50 }), // 'customer', 'supplier', 'staff', 'manual'
  recipientId: uuid('recipient_id'),
  recipientName: varchar('recipient_name', { length: 255 }),
  recipientContact: varchar('recipient_contact', { length: 255 }).notNull(), // phone number or email

  // Message content
  templateId: uuid('template_id').references(() => notificationTemplates.id, { onDelete: 'set null' }),
  subject: varchar('subject', { length: 255 }), // for emails
  content: text('content').notNull(),

  // Related entity
  entityType: varchar('entity_type', { length: 50 }), // 'work_order', 'appointment', 'sale', etc.
  entityId: uuid('entity_id'),
  entityReference: varchar('entity_reference', { length: 50 }), // work order number, invoice number, etc.

  // Provider response
  provider: varchar('provider', { length: 50 }),
  providerMessageId: varchar('provider_message_id', { length: 255 }),
  providerResponse: jsonb('provider_response'),
  errorMessage: text('error_message'),

  // Cost tracking
  cost: decimal('cost', { precision: 10, scale: 4 }).default('0'),
  segments: integer('segments').default(1), // SMS segments

  // Timestamps
  sentBy: uuid('sent_by').references(() => users.id),
  sentAt: timestamp('sent_at'),
  deliveredAt: timestamp('delivered_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('idx_notification_logs_channel').on(table.tenantId, table.channel),
  index('idx_notification_logs_recipient').on(table.tenantId, table.recipientContact),
  index('idx_notification_logs_status').on(table.tenantId, table.status),
  index('idx_notification_logs_tenant_date').on(table.tenantId, table.createdAt.desc().nullsFirst()),
  index('idx_notification_logs_tenant_id').on(table.tenantId),
])

// Usage Tracking (monthly aggregates)
export const notificationUsage = pgTable('notification_usage', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  channel: varchar('channel', { length: 20 }).notNull(), // 'sms', 'email'
  periodMonth: date('period_month').notNull(), // First day of month
  sentCount: integer('sent_count').notNull().default(0),
  failedCount: integer('failed_count').notNull().default(0),
  totalCost: decimal('total_cost', { precision: 14, scale: 3 }).default('0'),
}, (table) => [
  index('idx_notification_usage_tenant_id').on(table.tenantId),
  index('idx_notification_usage_tenant_period').on(table.tenantId, table.periodMonth),
  unique('notification_usage_tenant_id_channel_period_month_key').on(table.tenantId, table.channel, table.periodMonth),
])

// ==================== WORKSPACE CONFIGS ====================

export const workspaceConfigs = pgTable('workspace_configs', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  userId: uuid('user_id').notNull().references(() => users.id),
  workspaceKey: varchar('workspace_key', { length: 50 }).notNull(),
  blocks: jsonb('blocks').notNull(), // WorkspaceBlock[]
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  uniqueIndex('workspace_configs_tenant_user_key').on(table.tenantId, table.userId, table.workspaceKey),
  index('idx_workspace_configs_tenant_id').on(table.tenantId),
])

// ==================== RELATIONS ====================

// Account relations (global user accounts)
export const accountsRelations = relations(accounts, ({ many }) => ({
  accountTenants: many(accountTenants),
  staffInvites: many(staffInvites),
  subscriptions: many(subscriptions),
  billingInvoices: many(billingInvoices),
  users: many(users),
  adminSessions: many(adminSessions),
  accountSessions: many(accountSessions),
  pendingCompanies: many(pendingCompanies),
  payhereTransactions: many(payhereTransactions),
  gatewayTransactions: many(gatewayTransactions),
}))

export const accountSessionsRelations = relations(accountSessions, ({ one }) => ({
  account: one(accounts, {
    fields: [accountSessions.accountId],
    references: [accounts.id],
  }),
}))

// Account-Tenant membership relations
export const accountTenantsRelations = relations(accountTenants, ({ one }) => ({
  account: one(accounts, { fields: [accountTenants.accountId], references: [accounts.id] }),
  tenant: one(tenants, { fields: [accountTenants.tenantId], references: [tenants.id] }),
  invitedByAccount: one(accounts, { fields: [accountTenants.invitedBy], references: [accounts.id] }),
}))

// Pending company relations
export const pendingCompaniesRelations = relations(pendingCompanies, ({ one }) => ({
  account: one(accounts, { fields: [pendingCompanies.accountId], references: [accounts.id] }),
}))

// Subscription plan relations
export const subscriptionPlansRelations = relations(subscriptionPlans, ({ many }) => ({
  subscriptions: many(subscriptions),
  priceHistory: many(planPriceHistory),
}))

export const planPriceHistoryRelations = relations(planPriceHistory, ({ one }) => ({
  plan: one(subscriptionPlans, { fields: [planPriceHistory.planId], references: [subscriptionPlans.id] }),
}))

// Subscription relations
export const subscriptionsRelations = relations(subscriptions, ({ one }) => ({
  tenant: one(tenants, { fields: [subscriptions.tenantId], references: [tenants.id] }),
  billingAccount: one(accounts, { fields: [subscriptions.billingAccountId], references: [accounts.id] }),
  plan: one(subscriptionPlans, { fields: [subscriptions.planId], references: [subscriptionPlans.id] }),
}))

// Staff invite relations
export const staffInvitesRelations = relations(staffInvites, ({ one }) => ({
  invitedByAccount: one(accounts, { fields: [staffInvites.invitedBy], references: [accounts.id] }),
}))

// Billing invoice relations
export const billingInvoicesRelations = relations(billingInvoices, ({ one }) => ({
  account: one(accounts, { fields: [billingInvoices.accountId], references: [accounts.id] }),
}))

export const paymentDepositsRelations = relations(paymentDeposits, ({ one }) => ({
  account: one(accounts, { fields: [paymentDeposits.accountId], references: [accounts.id] }),
  subscription: one(subscriptions, { fields: [paymentDeposits.subscriptionId], references: [subscriptions.id] }),
  reviewer: one(accounts, { fields: [paymentDeposits.reviewedBy], references: [accounts.id] }),
}))

// Admin audit log relations
export const adminAuditLogsRelations = relations(adminAuditLogs, ({ one }) => ({
  superAdmin: one(superAdmins, { fields: [adminAuditLogs.superAdminId], references: [superAdmins.id] }),
}))

// Admin session relations
export const adminSessionsRelations = relations(adminSessions, ({ one }) => ({
  superAdmin: one(superAdmins, { fields: [adminSessions.superAdminId], references: [superAdmins.id] }),
}))

// Tenant relations
export const tenantsRelations = relations(tenants, ({ one, many }) => ({
  primaryOwner: one(accounts, { fields: [tenants.primaryOwnerId], references: [accounts.id] }),
  accountTenants: many(accountTenants),
  subscription: one(subscriptions),
  users: many(users),
  customers: many(customers),
  items: many(items),
  categories: many(categories),
  sales: many(sales),
  workOrders: many(workOrders),
  vehicles: many(vehicles),
  appointments: many(appointments),
  serviceTypes: many(serviceTypes),
  insuranceCompanies: many(insuranceCompanies),
  insuranceEstimates: many(insuranceEstimates),
  vehicleTypes: many(vehicleTypes),
  inspectionTemplates: many(inspectionTemplates),
  vehicleInspections: many(vehicleInspections),
  warehouses: many(warehouses),
  activities: many(activities),
  branches: many(branches),
  stockTransfers: many(stockTransfers),
  usage: one(tenantUsage),
  lockoutEvents: many(lockoutEvents),
  vehicleInventory: many(vehicleInventory),
}))

// Tenant Usage relations
export const tenantUsageRelations = relations(tenantUsage, ({ one }) => ({
  tenant: one(tenants, { fields: [tenantUsage.tenantId], references: [tenants.id] }),
}))

// User relations
export const usersRelations = relations(users, ({ one, many }) => ({
  tenant: one(tenants, { fields: [users.tenantId], references: [tenants.id] }),
  account: one(accounts, { fields: [users.accountId], references: [accounts.id] }),
  dealer: one(dealers, { fields: [users.dealerId], references: [dealers.id] }),
  employeeProfile: one(employeeProfiles),
  sales: many(sales),
  workOrdersAssigned: many(workOrders),
  workOrdersCreated: many(workOrders),
  userWarehouses: many(userWarehouses),
  posProfileUsers: many(posProfileUsers),
  posOpeningEntries: many(posOpeningEntries),
  scopes: many(userScopes),
  // Station 4.3: the lines this person served.
  saleItemPerformances: many(saleItemPerformers),
  // Station 4.4: the plan versions of this person and the overrides of
  // their services.
  commissionPlanVersions: many(commissionPlanVersions),
  commissionServiceOverrides: many(commissionServiceOverrides),
}))

// Customer relations
export const customersRelations = relations(customers, ({ one, many }) => ({
  tenant: one(tenants, { fields: [customers.tenantId], references: [tenants.id] }),
  vehicles: many(vehicles),
  sales: many(sales),
  workOrders: many(workOrders),
  appointments: many(appointments),
  creditTransactions: many(customerCreditTransactions),
  insuranceEstimates: many(insuranceEstimates),
}))

// Customer credit transaction relations
export const customerCreditTransactionsRelations = relations(customerCreditTransactions, ({ one }) => ({
  tenant: one(tenants, { fields: [customerCreditTransactions.tenantId], references: [tenants.id] }),
  customer: one(customers, { fields: [customerCreditTransactions.customerId], references: [customers.id] }),
  createdByUser: one(users, { fields: [customerCreditTransactions.createdBy], references: [users.id] }),
}))

// ==================== ACTIVITY & BRANCH RELATIONS ====================

// Activity relations
export const activitiesRelations = relations(activities, ({ one, many }) => ({
  tenant: one(tenants, { fields: [activities.tenantId], references: [tenants.id] }),
  branches: many(branches),
  scopes: many(userScopes),
}))

// Branch relations
export const branchesRelations = relations(branches, ({ one, many }) => ({
  tenant: one(tenants, { fields: [branches.tenantId], references: [tenants.id] }),
  activity: one(activities, {
    fields: [branches.tenantId, branches.activityId],
    references: [activities.tenantId, activities.id],
  }),
  warehouses: many(warehouses),
  posProfiles: many(posProfiles),
  scopes: many(userScopes),
}))

// User scope relations
export const userScopesRelations = relations(userScopes, ({ one }) => ({
  tenant: one(tenants, { fields: [userScopes.tenantId], references: [tenants.id] }),
  user: one(users, {
    fields: [userScopes.tenantId, userScopes.userId],
    references: [users.tenantId, users.id],
  }),
  activity: one(activities, {
    fields: [userScopes.tenantId, userScopes.activityId],
    references: [activities.tenantId, activities.id],
  }),
  branch: one(branches, {
    fields: [userScopes.tenantId, userScopes.branchId],
    references: [branches.tenantId, branches.id],
  }),
}))

// ==================== WAREHOUSE RELATIONS ====================

// Warehouse relations
export const warehousesRelations = relations(warehouses, ({ one, many }) => ({
  tenant: one(tenants, { fields: [warehouses.tenantId], references: [tenants.id] }),
  branch: one(branches, {
    fields: [warehouses.tenantId, warehouses.branchId],
    references: [branches.tenantId, branches.id],
  }),
  userWarehouses: many(userWarehouses),
  warehouseStock: many(warehouseStock),
  transfersFrom: many(stockTransfers, { relationName: 'fromWarehouse' }),
  transfersTo: many(stockTransfers, { relationName: 'toWarehouse' }),
  posProfiles: many(posProfiles),
  sales: many(sales),
  workOrders: many(workOrders),
  purchases: many(purchases),
  heldSales: many(heldSales),
  insuranceEstimates: many(insuranceEstimates),
  stockMovements: many(stockMovements),
}))

// User-Warehouse assignment relations
export const userWarehousesRelations = relations(userWarehouses, ({ one }) => ({
  tenant: one(tenants, { fields: [userWarehouses.tenantId], references: [tenants.id] }),
  user: one(users, { fields: [userWarehouses.userId], references: [users.id] }),
  warehouse: one(warehouses, { fields: [userWarehouses.warehouseId], references: [warehouses.id] }),
}))

// Warehouse stock relations
export const warehouseStockRelations = relations(warehouseStock, ({ one }) => ({
  tenant: one(tenants, { fields: [warehouseStock.tenantId], references: [tenants.id] }),
  warehouse: one(warehouses, { fields: [warehouseStock.warehouseId], references: [warehouses.id] }),
  item: one(items, { fields: [warehouseStock.itemId], references: [items.id] }),
}))

// Stock transfer relations
export const stockTransfersRelations = relations(stockTransfers, ({ one, many }) => ({
  tenant: one(tenants, { fields: [stockTransfers.tenantId], references: [tenants.id] }),
  fromWarehouse: one(warehouses, { fields: [stockTransfers.fromWarehouseId], references: [warehouses.id], relationName: 'fromWarehouse' }),
  toWarehouse: one(warehouses, { fields: [stockTransfers.toWarehouseId], references: [warehouses.id], relationName: 'toWarehouse' }),
  requestedByUser: one(users, { fields: [stockTransfers.requestedBy], references: [users.id] }),
  approvedByUser: one(users, { fields: [stockTransfers.approvedBy], references: [users.id] }),
  shippedByUser: one(users, { fields: [stockTransfers.shippedBy], references: [users.id] }),
  receivedByUser: one(users, { fields: [stockTransfers.receivedBy], references: [users.id] }),
  items: many(stockTransferItems),
}))

// Stock transfer items relations
export const stockTransferItemsRelations = relations(stockTransferItems, ({ one }) => ({
  tenant: one(tenants, { fields: [stockTransferItems.tenantId], references: [tenants.id] }),
  transfer: one(stockTransfers, { fields: [stockTransferItems.transferId], references: [stockTransfers.id] }),
  item: one(items, { fields: [stockTransferItems.itemId], references: [items.id] }),
}))

// POS profile relations
export const posProfilesRelations = relations(posProfiles, ({ one, many }) => ({
  tenant: one(tenants, { fields: [posProfiles.tenantId], references: [tenants.id] }),
  warehouse: one(warehouses, { fields: [posProfiles.tenantId, posProfiles.warehouseId], references: [warehouses.tenantId, warehouses.id] }),
  branch: one(branches, {
    fields: [posProfiles.tenantId, posProfiles.branchId],
    references: [branches.tenantId, branches.id],
  }),
  defaultCustomer: one(customers, { fields: [posProfiles.defaultCustomerId], references: [customers.id] }),
  costCenter: one(costCenters, { fields: [posProfiles.costCenterId], references: [costCenters.id] }),
  paymentMethods: many(posProfilePaymentMethods),
  users: many(posProfileUsers),
  itemGroups: many(posProfileItemGroups),
  openingEntries: many(posOpeningEntries),
}))

// POS Profile Payment Methods relations
export const posProfilePaymentMethodsRelations = relations(posProfilePaymentMethods, ({ one }) => ({
  tenant: one(tenants, { fields: [posProfilePaymentMethods.tenantId], references: [tenants.id] }),
  posProfile: one(posProfiles, { fields: [posProfilePaymentMethods.posProfileId], references: [posProfiles.id] }),
  account: one(chartOfAccounts, { fields: [posProfilePaymentMethods.accountId], references: [chartOfAccounts.id] }),
}))

// POS Profile Users relations
export const posProfileUsersRelations = relations(posProfileUsers, ({ one }) => ({
  tenant: one(tenants, { fields: [posProfileUsers.tenantId], references: [tenants.id] }),
  posProfile: one(posProfiles, { fields: [posProfileUsers.posProfileId], references: [posProfiles.id] }),
  user: one(users, { fields: [posProfileUsers.userId], references: [users.id] }),
}))

// POS Profile Item Groups relations
export const posProfileItemGroupsRelations = relations(posProfileItemGroups, ({ one }) => ({
  tenant: one(tenants, { fields: [posProfileItemGroups.tenantId], references: [tenants.id] }),
  posProfile: one(posProfiles, { fields: [posProfileItemGroups.posProfileId], references: [posProfiles.id] }),
  category: one(categories, { fields: [posProfileItemGroups.categoryId], references: [categories.id] }),
}))

// POS Opening Entry relations
export const posOpeningEntriesRelations = relations(posOpeningEntries, ({ one, many }) => ({
  tenant: one(tenants, { fields: [posOpeningEntries.tenantId], references: [tenants.id] }),
  posProfile: one(posProfiles, { fields: [posOpeningEntries.tenantId, posOpeningEntries.posProfileId], references: [posProfiles.tenantId, posProfiles.id] }),
  user: one(users, { fields: [posOpeningEntries.tenantId, posOpeningEntries.userId], references: [users.tenantId, users.id], relationName: 'posOpeningUser' }),
  cancelledByUser: one(users, { fields: [posOpeningEntries.cancelledBy], references: [users.id], relationName: 'posOpeningCancelledBy' }),
  warehouse: one(warehouses, { fields: [posOpeningEntries.tenantId, posOpeningEntries.warehouseId], references: [warehouses.tenantId, warehouses.id] }),
  branch: one(branches, {
    fields: [posOpeningEntries.tenantId, posOpeningEntries.branchId],
    references: [branches.tenantId, branches.id],
  }),
  balances: many(posOpeningBalances),
  closingEntry: one(posClosingEntries),
  sales: many(sales),
}))

// POS Opening Balances relations
export const posOpeningBalancesRelations = relations(posOpeningBalances, ({ one }) => ({
  tenant: one(tenants, { fields: [posOpeningBalances.tenantId], references: [tenants.id] }),
  openingEntry: one(posOpeningEntries, { fields: [posOpeningBalances.openingEntryId], references: [posOpeningEntries.id] }),
}))

// POS Closing Entry relations
export const posClosingEntriesRelations = relations(posClosingEntries, ({ one, many }) => ({
  tenant: one(tenants, { fields: [posClosingEntries.tenantId], references: [tenants.id] }),
  openingEntry: one(posOpeningEntries, { fields: [posClosingEntries.openingEntryId], references: [posOpeningEntries.id] }),
  posProfile: one(posProfiles, { fields: [posClosingEntries.posProfileId], references: [posProfiles.id] }),
  user: one(users, { fields: [posClosingEntries.userId], references: [users.id], relationName: 'posClosingUser' }),
  submittedByUser: one(users, { fields: [posClosingEntries.submittedBy], references: [users.id], relationName: 'posClosingSubmittedBy' }),
  cancelledByUser: one(users, { fields: [posClosingEntries.cancelledBy], references: [users.id], relationName: 'posClosingCancelledBy' }),
  branch: one(branches, {
    fields: [posClosingEntries.tenantId, posClosingEntries.branchId],
    references: [branches.tenantId, branches.id],
  }),
  reconciliation: many(posClosingReconciliation),
}))

// POS Closing Reconciliation relations
export const posClosingReconciliationRelations = relations(posClosingReconciliation, ({ one }) => ({
  tenant: one(tenants, { fields: [posClosingReconciliation.tenantId], references: [tenants.id] }),
  closingEntry: one(posClosingEntries, { fields: [posClosingReconciliation.closingEntryId], references: [posClosingEntries.id] }),
}))

// Loyalty Programs relations
export const loyaltyProgramsRelations = relations(loyaltyPrograms, ({ one }) => ({
  tenant: one(tenants, { fields: [loyaltyPrograms.tenantId], references: [tenants.id] }),
}))

export const loyaltyTiersRelations = relations(loyaltyTiers, ({ one }) => ({
  tenant: one(tenants, { fields: [loyaltyTiers.tenantId], references: [tenants.id] }),
}))

export const loyaltyTransactionsRelations = relations(loyaltyTransactions, ({ one }) => ({
  tenant: one(tenants, { fields: [loyaltyTransactions.tenantId], references: [tenants.id] }),
  customer: one(customers, { fields: [loyaltyTransactions.customerId], references: [customers.id] }),
  sale: one(sales, { fields: [loyaltyTransactions.saleId], references: [sales.id] }),
}))

// Category relations
export const categoriesRelations = relations(categories, ({ one, many }) => ({
  tenant: one(tenants, { fields: [categories.tenantId], references: [tenants.id] }),
  items: many(items),
  posProfileItemGroups: many(posProfileItemGroups),
}))

// Item relations
export const itemsRelations = relations(items, ({ one, many }) => ({
  tenant: one(tenants, { fields: [items.tenantId], references: [tenants.id] }),
  category: one(categories, { fields: [items.categoryId], references: [categories.id] }),
  supplier: one(suppliers, { fields: [items.supplierId], references: [suppliers.id] }),
  supersededByItem: one(items, { fields: [items.supersededBy], references: [items.id] }),
  taxTemplate: one(taxTemplates, { fields: [items.taxTemplateId], references: [taxTemplates.id] }),
  saleItems: many(saleItems),
  workOrderParts: many(workOrderParts),
  compatibility: many(partCompatibility),
  warehouseStock: many(warehouseStock),
  supplierCosts: many(itemSupplierCosts),
  costHistory: many(itemCostHistory),
  // Station 4.4: the commission overrides that name this item as a service.
  commissionServiceOverrides: many(commissionServiceOverrides),
}))

// Vehicle Make relations
export const vehicleMakesRelations = relations(vehicleMakes, ({ many }) => ({
  models: many(vehicleModels),
  vehicleInventory: many(vehicleInventory),
}))

// Vehicle Model relations
export const vehicleModelsRelations = relations(vehicleModels, ({ one, many }) => ({
  make: one(vehicleMakes, { fields: [vehicleModels.makeId], references: [vehicleMakes.id] }),
  vehicleInventory: many(vehicleInventory),
}))

// Vehicle Type relations
export const vehicleTypesRelations = relations(vehicleTypes, ({ one, many }) => ({
  tenant: one(tenants, { fields: [vehicleTypes.tenantId], references: [tenants.id] }),
  diagramViews: many(vehicleTypeDiagramViews),
  vehicles: many(vehicles),
  inspectionTemplates: many(inspectionTemplates),
}))

// Vehicle Type Diagram View relations
export const vehicleTypeDiagramViewsRelations = relations(vehicleTypeDiagramViews, ({ one }) => ({
  tenant: one(tenants, { fields: [vehicleTypeDiagramViews.tenantId], references: [tenants.id] }),
  vehicleType: one(vehicleTypes, { fields: [vehicleTypeDiagramViews.vehicleTypeId], references: [vehicleTypes.id] }),
}))

// Vehicle relations
export const vehiclesRelations = relations(vehicles, ({ one, many }) => ({
  tenant: one(tenants, { fields: [vehicles.tenantId], references: [tenants.id] }),
  customer: one(customers, { fields: [vehicles.tenantId, vehicles.customerId], references: [customers.tenantId, customers.id] }),
  vehicleType: one(vehicleTypes, { fields: [vehicles.vehicleTypeId], references: [vehicleTypes.id] }),
  workOrders: many(workOrders),
  appointments: many(appointments),
  insuranceEstimates: many(insuranceEstimates),
  inspections: many(vehicleInspections),
  ownershipHistory: many(vehicleOwnershipHistory),
}))

export const vehicleOwnershipHistoryRelations = relations(vehicleOwnershipHistory, ({ one }) => ({
  tenant: one(tenants, { fields: [vehicleOwnershipHistory.tenantId], references: [tenants.id] }),
  vehicle: one(vehicles, { fields: [vehicleOwnershipHistory.vehicleId], references: [vehicles.id] }),
  customer: one(customers, { fields: [vehicleOwnershipHistory.customerId], references: [customers.id] }),
  previousCustomer: one(customers, { fields: [vehicleOwnershipHistory.previousCustomerId], references: [customers.id] }),
  changedByUser: one(users, { fields: [vehicleOwnershipHistory.changedBy], references: [users.id] }),
}))

// Service Type Group relations
export const serviceTypeGroupsRelations = relations(serviceTypeGroups, ({ one, many }) => ({
  tenant: one(tenants, { fields: [serviceTypeGroups.tenantId], references: [tenants.id] }),
  serviceTypes: many(serviceTypes),
}))

// Service Type relations
export const serviceTypesRelations = relations(serviceTypes, ({ one, many }) => ({
  tenant: one(tenants, { fields: [serviceTypes.tenantId], references: [tenants.id] }),
  group: one(serviceTypeGroups, { fields: [serviceTypes.groupId], references: [serviceTypeGroups.id] }),
  workOrderServices: many(workOrderServices),
  appointments: many(appointments),
  laborGuides: many(laborGuides),
}))

// Labor Guide relations
export const laborGuidesRelations = relations(laborGuides, ({ one }) => ({
  tenant: one(tenants, { fields: [laborGuides.tenantId], references: [tenants.id] }),
  serviceType: one(serviceTypes, { fields: [laborGuides.serviceTypeId], references: [serviceTypes.id] }),
  make: one(vehicleMakes, { fields: [laborGuides.makeId], references: [vehicleMakes.id] }),
  model: one(vehicleModels, { fields: [laborGuides.modelId], references: [vehicleModels.id] }),
}))

// Work Order relations
export const workOrdersRelations = relations(workOrders, ({ one, many }) => ({
  tenant: one(tenants, { fields: [workOrders.tenantId], references: [tenants.id] }),
  customer: one(customers, { fields: [workOrders.tenantId, workOrders.customerId], references: [customers.tenantId, customers.id] }),
  vehicle: one(vehicles, { fields: [workOrders.tenantId, workOrders.vehicleId], references: [vehicles.tenantId, vehicles.id] }),
  warehouse: one(warehouses, { fields: [workOrders.tenantId, workOrders.warehouseId], references: [warehouses.tenantId, warehouses.id] }),
  branch: one(branches, {
    fields: [workOrders.tenantId, workOrders.branchId],
    references: [branches.tenantId, branches.id],
  }),
  assignedUser: one(users, { fields: [workOrders.tenantId, workOrders.assignedTo], references: [users.tenantId, users.id] }),
  createdByUser: one(users, { fields: [workOrders.tenantId, workOrders.createdBy], references: [users.tenantId, users.id] }),
  services: many(workOrderServices),
  parts: many(workOrderParts),
  appointments: many(appointments),
  insuranceEstimates: many(insuranceEstimates),
  inspections: many(vehicleInspections),
  assignmentHistory: many(workOrderAssignmentHistory),
  sales: many(sales),
}))

// Work Order Assignment History relations
export const workOrderAssignmentHistoryRelations = relations(workOrderAssignmentHistory, ({ one }) => ({
  tenant: one(tenants, { fields: [workOrderAssignmentHistory.tenantId], references: [tenants.id] }),
  workOrder: one(workOrders, { fields: [workOrderAssignmentHistory.workOrderId], references: [workOrders.id] }),
  assignedToUser: one(users, { fields: [workOrderAssignmentHistory.assignedTo], references: [users.id] }),
  previousAssignedToUser: one(users, { fields: [workOrderAssignmentHistory.previousAssignedTo], references: [users.id] }),
  changedByUser: one(users, { fields: [workOrderAssignmentHistory.changedBy], references: [users.id] }),
}))

// Work Order Service relations
export const workOrderServicesRelations = relations(workOrderServices, ({ one }) => ({
  tenant: one(tenants, { fields: [workOrderServices.tenantId], references: [tenants.id] }),
  workOrder: one(workOrders, { fields: [workOrderServices.tenantId, workOrderServices.workOrderId], references: [workOrders.tenantId, workOrders.id] }),
  serviceType: one(serviceTypes, { fields: [workOrderServices.tenantId, workOrderServices.serviceTypeId], references: [serviceTypes.tenantId, serviceTypes.id] }),
  technician: one(users, { fields: [workOrderServices.tenantId, workOrderServices.technicianId], references: [users.tenantId, users.id] }),
}))

// Work Order Parts relations
export const workOrderPartsRelations = relations(workOrderParts, ({ one }) => ({
  tenant: one(tenants, { fields: [workOrderParts.tenantId], references: [tenants.id] }),
  workOrder: one(workOrders, { fields: [workOrderParts.tenantId, workOrderParts.workOrderId], references: [workOrders.tenantId, workOrders.id] }),
  item: one(items, { fields: [workOrderParts.tenantId, workOrderParts.itemId], references: [items.tenantId, items.id] }),
}))

// Appointment relations
export const appointmentsRelations = relations(appointments, ({ one }) => ({
  tenant: one(tenants, { fields: [appointments.tenantId], references: [tenants.id] }),
  customer: one(customers, { fields: [appointments.customerId], references: [customers.id] }),
  vehicle: one(vehicles, { fields: [appointments.vehicleId], references: [vehicles.id] }),
  serviceType: one(serviceTypes, { fields: [appointments.serviceTypeId], references: [serviceTypes.id] }),
  workOrder: one(workOrders, { fields: [appointments.workOrderId], references: [workOrders.id] }),
  branch: one(branches, {
    fields: [appointments.tenantId, appointments.branchId],
    references: [branches.tenantId, branches.id],
  }),
}))

// Insurance Company relations
export const insuranceCompaniesRelations = relations(insuranceCompanies, ({ one, many }) => ({
  tenant: one(tenants, { fields: [insuranceCompanies.tenantId], references: [tenants.id] }),
  estimates: many(insuranceEstimates),
  assessors: many(insuranceAssessors),
}))

// Insurance Assessor relations
export const insuranceAssessorsRelations = relations(insuranceAssessors, ({ one, many }) => ({
  tenant: one(tenants, { fields: [insuranceAssessors.tenantId], references: [tenants.id] }),
  insuranceCompany: one(insuranceCompanies, { fields: [insuranceAssessors.insuranceCompanyId], references: [insuranceCompanies.id] }),
  estimates: many(insuranceEstimates),
}))

// Insurance Estimate relations
export const insuranceEstimatesRelations = relations(insuranceEstimates, ({ one, many }) => ({
  tenant: one(tenants, { fields: [insuranceEstimates.tenantId], references: [tenants.id] }),
  customer: one(customers, { fields: [insuranceEstimates.tenantId, insuranceEstimates.customerId], references: [customers.tenantId, customers.id] }),
  vehicle: one(vehicles, { fields: [insuranceEstimates.tenantId, insuranceEstimates.vehicleId], references: [vehicles.tenantId, vehicles.id] }),
  warehouse: one(warehouses, { fields: [insuranceEstimates.tenantId, insuranceEstimates.warehouseId], references: [warehouses.tenantId, warehouses.id] }),
  insuranceCompany: one(insuranceCompanies, { fields: [insuranceEstimates.tenantId, insuranceEstimates.insuranceCompanyId], references: [insuranceCompanies.tenantId, insuranceCompanies.id] }),
  assessor: one(insuranceAssessors, { fields: [insuranceEstimates.tenantId, insuranceEstimates.assessorId], references: [insuranceAssessors.tenantId, insuranceAssessors.id] }),
  workOrder: one(workOrders, { fields: [insuranceEstimates.tenantId, insuranceEstimates.workOrderId], references: [workOrders.tenantId, workOrders.id] }),
  createdByUser: one(users, { fields: [insuranceEstimates.tenantId, insuranceEstimates.createdBy], references: [users.tenantId, users.id] }),
  submittedByUser: one(users, { fields: [insuranceEstimates.tenantId, insuranceEstimates.submittedBy], references: [users.tenantId, users.id] }),
  items: many(insuranceEstimateItems),
  revisions: many(insuranceEstimateRevisions),
  attachments: many(insuranceEstimateAttachments), // E23
}))

// Insurance Estimate Item relations
export const insuranceEstimateItemsRelations = relations(insuranceEstimateItems, ({ one }) => ({
  tenant: one(tenants, { fields: [insuranceEstimateItems.tenantId], references: [tenants.id] }),
  estimate: one(insuranceEstimates, { fields: [insuranceEstimateItems.tenantId, insuranceEstimateItems.estimateId], references: [insuranceEstimates.tenantId, insuranceEstimates.id] }),
  serviceType: one(serviceTypes, { fields: [insuranceEstimateItems.tenantId, insuranceEstimateItems.serviceTypeId], references: [serviceTypes.tenantId, serviceTypes.id] }),
  item: one(items, { fields: [insuranceEstimateItems.tenantId, insuranceEstimateItems.itemId], references: [items.tenantId, items.id] }),
}))

// E23: Insurance Estimate Attachment relations
export const insuranceEstimateAttachmentsRelations = relations(insuranceEstimateAttachments, ({ one }) => ({
  tenant: one(tenants, { fields: [insuranceEstimateAttachments.tenantId], references: [tenants.id] }),
  estimate: one(insuranceEstimates, { fields: [insuranceEstimateAttachments.estimateId], references: [insuranceEstimates.id] }),
  uploadedByUser: one(users, { fields: [insuranceEstimateAttachments.uploadedBy], references: [users.id] }),
}))

// E25: Estimate Template relations
export const estimateTemplatesRelations = relations(estimateTemplates, ({ one }) => ({
  tenant: one(tenants, { fields: [estimateTemplates.tenantId], references: [tenants.id] }),
  createdByUser: one(users, { fields: [estimateTemplates.createdBy], references: [users.id] }),
}))

// X4: Activity Log relations
export const activityLogsRelations = relations(activityLogs, ({ one }) => ({
  tenant: one(tenants, { fields: [activityLogs.tenantId], references: [tenants.id] }),
  user: one(users, { fields: [activityLogs.userId], references: [users.id] }),
}))

export const documentCommentsRelations = relations(documentComments, ({ one }) => ({
  tenant: one(tenants, { fields: [documentComments.tenantId], references: [tenants.id] }),
  user: one(users, { fields: [documentComments.userId], references: [users.id] }),
}))

// Insurance Estimate Revision relations
export const insuranceEstimateRevisionsRelations = relations(insuranceEstimateRevisions, ({ one }) => ({
  tenant: one(tenants, { fields: [insuranceEstimateRevisions.tenantId], references: [tenants.id] }),
  estimate: one(insuranceEstimates, { fields: [insuranceEstimateRevisions.estimateId], references: [insuranceEstimates.id] }),
  changedByUser: one(users, { fields: [insuranceEstimateRevisions.changedBy], references: [users.id] }),
}))

// Sale relations
export const salesRelations = relations(sales, ({ one, many }) => ({
  tenant: one(tenants, { fields: [sales.tenantId], references: [tenants.id] }),
  customer: one(customers, { fields: [sales.tenantId, sales.customerId], references: [customers.tenantId, customers.id] }),
  vehicle: one(vehicles, { fields: [sales.vehicleId], references: [vehicles.id] }),
  warehouse: one(warehouses, { fields: [sales.warehouseId], references: [warehouses.id] }),
  branch: one(branches, {
    fields: [sales.tenantId, sales.branchId],
    references: [branches.tenantId, branches.id],
    relationName: 'saleBranch',
  }),
  originalBranch: one(branches, {
    fields: [sales.tenantId, sales.originalBranchId],
    references: [branches.tenantId, branches.id],
    relationName: 'saleOriginalBranch',
  }),
  posOpeningEntry: one(posOpeningEntries, { fields: [sales.posOpeningEntryId], references: [posOpeningEntries.id] }),
  user: one(users, { fields: [sales.tenantId, sales.createdBy], references: [users.tenantId, users.id] }),
  workOrder: one(workOrders, { fields: [sales.workOrderId], references: [workOrders.id] }),
  restaurantOrder: one(restaurantOrders, { fields: [sales.tenantId, sales.restaurantOrderId], references: [restaurantOrders.tenantId, restaurantOrders.id] }),
  items: many(saleItems),
  payments: many(payments),
  refunds: many(refunds),
  vehicleSaleDetails: one(vehicleSaleDetails),
  tradeInVehicles: many(tradeInVehicles),
  vehicleWarranties: many(vehicleWarranties),
  vehicleInventorySold: many(vehicleInventory),
}))

// Sale Items relations
export const saleItemsRelations = relations(saleItems, ({ one, many }) => ({
  tenant: one(tenants, { fields: [saleItems.tenantId], references: [tenants.id] }),
  sale: one(sales, { fields: [saleItems.tenantId, saleItems.saleId], references: [sales.tenantId, sales.id] }),
  item: one(items, { fields: [saleItems.tenantId, saleItems.itemId], references: [items.tenantId, items.id] }),
  // Station 4.3: the people who served this line.
  performers: many(saleItemPerformers),
}))

// Sale Item Performers relations (station 4.3)
export const saleItemPerformersRelations = relations(saleItemPerformers, ({ one }) => ({
  tenant: one(tenants, { fields: [saleItemPerformers.tenantId], references: [tenants.id] }),
  saleItem: one(saleItems, {
    fields: [saleItemPerformers.tenantId, saleItemPerformers.saleItemId],
    references: [saleItems.tenantId, saleItems.id],
  }),
  // The name of the performer comes from the join to the user (Q4): a renamed
  // person shows the new name on the receipt.
  user: one(users, {
    fields: [saleItemPerformers.tenantId, saleItemPerformers.userId],
    references: [users.tenantId, users.id],
  }),
}))

// Payment relations
export const paymentsRelations = relations(payments, ({ one }) => ({
  tenant: one(tenants, { fields: [payments.tenantId], references: [tenants.id] }),
  sale: one(sales, { fields: [payments.saleId], references: [sales.id] }),
  branch: one(branches, {
    fields: [payments.tenantId, payments.branchId],
    references: [branches.tenantId, branches.id],
  }),
  receivedByUser: one(users, { fields: [payments.receivedBy], references: [users.id] }),
}))

// Refund relations
export const refundsRelations = relations(refunds, ({ one }) => ({
  tenant: one(tenants, { fields: [refunds.tenantId], references: [tenants.id] }),
  sale: one(sales, { fields: [refunds.saleId], references: [sales.id], relationName: 'refundSale' }),
  originalSale: one(sales, { fields: [refunds.originalSaleId], references: [sales.id], relationName: 'refundOriginalSale' }),
  branch: one(branches, {
    fields: [refunds.tenantId, refunds.branchId],
    references: [branches.tenantId, branches.id],
  }),
  processedByUser: one(users, { fields: [refunds.processedBy], references: [users.id] }),
}))

// Held Sales relations
export const heldSalesRelations = relations(heldSales, ({ one }) => ({
  tenant: one(tenants, { fields: [heldSales.tenantId], references: [tenants.id] }),
  customer: one(customers, { fields: [heldSales.customerId], references: [customers.id] }),
  vehicle: one(vehicles, { fields: [heldSales.vehicleId], references: [vehicles.id] }),
  warehouse: one(warehouses, { fields: [heldSales.warehouseId], references: [warehouses.id] }),
  branch: one(branches, {
    fields: [heldSales.tenantId, heldSales.branchId],
    references: [branches.tenantId, branches.id],
  }),
  posOpeningEntry: one(posOpeningEntries, { fields: [heldSales.posOpeningEntryId], references: [posOpeningEntries.id] }),
  heldByUser: one(users, { fields: [heldSales.heldBy], references: [users.id] }),
}))

// Stock Movement relations
export const stockMovementsRelations = relations(stockMovements, ({ one }) => ({
  tenant: one(tenants, { fields: [stockMovements.tenantId], references: [tenants.id] }),
  warehouse: one(warehouses, { fields: [stockMovements.warehouseId], references: [warehouses.id] }),
  branch: one(branches, {
    fields: [stockMovements.tenantId, stockMovements.branchId],
    references: [branches.tenantId, branches.id],
  }),
  item: one(items, { fields: [stockMovements.itemId], references: [items.id] }),
  createdByUser: one(users, { fields: [stockMovements.createdBy], references: [users.id] }),
}))

// Day end session relations
export const dayEndSessionsRelations = relations(dayEndSessions, ({ one }) => ({
  tenant: one(tenants, { fields: [dayEndSessions.tenantId], references: [tenants.id] }),
  branch: one(branches, {
    fields: [dayEndSessions.tenantId, dayEndSessions.branchId],
    references: [branches.tenantId, branches.id],
  }),
}))

// ==================== PURCHASING RELATIONS ====================

// Supplier relations
export const suppliersRelations = relations(suppliers, ({ one, many }) => ({
  tenant: one(tenants, { fields: [suppliers.tenantId], references: [tenants.id] }),
  items: many(items),
  purchases: many(purchases),
  purchaseOrders: many(purchaseOrders),
  balanceAudit: many(supplierBalanceAudit),
  itemCosts: many(itemSupplierCosts),
}))

// Purchase relations
export const purchasesRelations = relations(purchases, ({ one, many }) => ({
  tenant: one(tenants, { fields: [purchases.tenantId], references: [tenants.id] }),
  purchaseOrder: one(purchaseOrders, { fields: [purchases.purchaseOrderId], references: [purchaseOrders.id] }),
  supplier: one(suppliers, { fields: [purchases.supplierId], references: [suppliers.id] }),
  warehouse: one(warehouses, { fields: [purchases.warehouseId], references: [warehouses.id] }),
  branch: one(branches, {
    fields: [purchases.tenantId, purchases.branchId],
    references: [branches.tenantId, branches.id],
  }),
  createdByUser: one(users, { fields: [purchases.createdBy], references: [users.id] }),
  items: many(purchaseItems),
  payments: many(purchasePayments),
}))

// Purchase Items relations
export const purchaseItemsRelations = relations(purchaseItems, ({ one }) => ({
  tenant: one(tenants, { fields: [purchaseItems.tenantId], references: [tenants.id] }),
  purchase: one(purchases, { fields: [purchaseItems.purchaseId], references: [purchases.id] }),
  item: one(items, { fields: [purchaseItems.itemId], references: [items.id] }),
}))

// Purchase Order relations
export const purchaseOrdersRelations = relations(purchaseOrders, ({ one, many }) => ({
  tenant: one(tenants, { fields: [purchaseOrders.tenantId], references: [tenants.id] }),
  supplier: one(suppliers, { fields: [purchaseOrders.supplierId], references: [suppliers.id] }),
  warehouse: one(warehouses, { fields: [purchaseOrders.warehouseId], references: [warehouses.id] }),
  branch: one(branches, {
    fields: [purchaseOrders.tenantId, purchaseOrders.branchId],
    references: [branches.tenantId, branches.id],
  }),
  createdByUser: one(users, { fields: [purchaseOrders.createdBy], references: [users.id] }),
  approvedByUser: one(users, { fields: [purchaseOrders.approvedBy], references: [users.id] }),
  items: many(purchaseOrderItems),
  receipts: many(purchaseReceipts),
}))

// Purchase Order Items relations
export const purchaseOrderItemsRelations = relations(purchaseOrderItems, ({ one }) => ({
  tenant: one(tenants, { fields: [purchaseOrderItems.tenantId], references: [tenants.id] }),
  purchaseOrder: one(purchaseOrders, { fields: [purchaseOrderItems.purchaseOrderId], references: [purchaseOrders.id] }),
  item: one(items, { fields: [purchaseOrderItems.itemId], references: [items.id] }),
}))

// Purchase Payments relations
export const purchasePaymentsRelations = relations(purchasePayments, ({ one }) => ({
  tenant: one(tenants, { fields: [purchasePayments.tenantId], references: [tenants.id] }),
  purchase: one(purchases, { fields: [purchasePayments.purchaseId], references: [purchases.id] }),
  createdByUser: one(users, { fields: [purchasePayments.createdBy], references: [users.id] }),
}))

// Supplier Balance Audit relations
export const supplierBalanceAuditRelations = relations(supplierBalanceAudit, ({ one }) => ({
  tenant: one(tenants, { fields: [supplierBalanceAudit.tenantId], references: [tenants.id] }),
  supplier: one(suppliers, { fields: [supplierBalanceAudit.supplierId], references: [suppliers.id] }),
  createdByUser: one(users, { fields: [supplierBalanceAudit.createdBy], references: [users.id] }),
}))

// Item Supplier Costs relations
export const itemSupplierCostsRelations = relations(itemSupplierCosts, ({ one }) => ({
  tenant: one(tenants, { fields: [itemSupplierCosts.tenantId], references: [tenants.id] }),
  item: one(items, { fields: [itemSupplierCosts.itemId], references: [items.id] }),
  supplier: one(suppliers, { fields: [itemSupplierCosts.supplierId], references: [suppliers.id] }),
  lastPurchase: one(purchases, { fields: [itemSupplierCosts.lastPurchaseId], references: [purchases.id] }),
}))

// Item Cost History relations
export const itemCostHistoryRelations = relations(itemCostHistory, ({ one }) => ({
  tenant: one(tenants, { fields: [itemCostHistory.tenantId], references: [tenants.id] }),
  item: one(items, { fields: [itemCostHistory.itemId], references: [items.id] }),
  supplier: one(suppliers, { fields: [itemCostHistory.supplierId], references: [suppliers.id] }),
  createdByUser: one(users, { fields: [itemCostHistory.createdBy], references: [users.id] }),
}))

// Purchase Receipt relations
export const purchaseReceiptsRelations = relations(purchaseReceipts, ({ one, many }) => ({
  tenant: one(tenants, { fields: [purchaseReceipts.tenantId], references: [tenants.id] }),
  purchaseOrder: one(purchaseOrders, { fields: [purchaseReceipts.purchaseOrderId], references: [purchaseOrders.id] }),
  warehouse: one(warehouses, { fields: [purchaseReceipts.warehouseId], references: [warehouses.id] }),
  supplier: one(suppliers, { fields: [purchaseReceipts.supplierId], references: [suppliers.id] }),
  receivedByUser: one(users, { fields: [purchaseReceipts.receivedBy], references: [users.id] }),
  items: many(purchaseReceiptItems),
}))

// Purchase Receipt Items relations
export const purchaseReceiptItemsRelations = relations(purchaseReceiptItems, ({ one }) => ({
  tenant: one(tenants, { fields: [purchaseReceiptItems.tenantId], references: [tenants.id] }),
  receipt: one(purchaseReceipts, { fields: [purchaseReceiptItems.receiptId], references: [purchaseReceipts.id] }),
  purchaseOrderItem: one(purchaseOrderItems, { fields: [purchaseReceiptItems.purchaseOrderItemId], references: [purchaseOrderItems.id] }),
  item: one(items, { fields: [purchaseReceiptItems.itemId], references: [items.id] }),
}))

// Stock Take relations
export const stockTakesRelations = relations(stockTakes, ({ one, many }) => ({
  tenant: one(tenants, { fields: [stockTakes.tenantId], references: [tenants.id] }),
  warehouse: one(warehouses, { fields: [stockTakes.warehouseId], references: [warehouses.id] }),
  category: one(categories, { fields: [stockTakes.categoryId], references: [categories.id] }),
  createdByUser: one(users, { fields: [stockTakes.createdBy], references: [users.id] }),
  approvedByUser: one(users, { fields: [stockTakes.approvedBy], references: [users.id] }),
  items: many(stockTakeItems),
}))

export const stockTakeItemsRelations = relations(stockTakeItems, ({ one }) => ({
  tenant: one(tenants, { fields: [stockTakeItems.tenantId], references: [tenants.id] }),
  stockTake: one(stockTakes, { fields: [stockTakeItems.stockTakeId], references: [stockTakes.id] }),
  item: one(items, { fields: [stockTakeItems.itemId], references: [items.id] }),
  countedByUser: one(users, { fields: [stockTakeItems.countedBy], references: [users.id] }),
}))

// Item Batch relations
export const itemBatchesRelations = relations(itemBatches, ({ one }) => ({
  tenant: one(tenants, { fields: [itemBatches.tenantId], references: [tenants.id] }),
  item: one(items, { fields: [itemBatches.itemId], references: [items.id] }),
  warehouse: one(warehouses, { fields: [itemBatches.warehouseId], references: [warehouses.id] }),
  purchaseReceipt: one(purchaseReceipts, { fields: [itemBatches.purchaseReceiptId], references: [purchaseReceipts.id] }),
  supplier: one(suppliers, { fields: [itemBatches.supplierId], references: [suppliers.id] }),
}))

// ==================== SERIAL NUMBER RELATIONS ====================

export const itemSerialNumbersRelations = relations(itemSerialNumbers, ({ one, many }) => ({
  tenant: one(tenants, { fields: [itemSerialNumbers.tenantId], references: [tenants.id] }),
  item: one(items, { fields: [itemSerialNumbers.itemId], references: [items.id] }),
  warehouse: one(warehouses, { fields: [itemSerialNumbers.warehouseId], references: [warehouses.id] }),
  createdByUser: one(users, { fields: [itemSerialNumbers.createdBy], references: [users.id] }),
  movements: many(serialNumberMovements),
}))

export const serialNumberMovementsRelations = relations(serialNumberMovements, ({ one }) => ({
  tenant: one(tenants, { fields: [serialNumberMovements.tenantId], references: [tenants.id] }),
  serialNumber: one(itemSerialNumbers, { fields: [serialNumberMovements.serialNumberId], references: [itemSerialNumbers.id] }),
  changedByUser: one(users, { fields: [serialNumberMovements.changedBy], references: [users.id] }),
}))

// ==================== INSPECTION RELATIONS ====================

// Inspection Template relations
export const inspectionTemplatesRelations = relations(inspectionTemplates, ({ one, many }) => ({
  tenant: one(tenants, { fields: [inspectionTemplates.tenantId], references: [tenants.id] }),
  vehicleType: one(vehicleTypes, { fields: [inspectionTemplates.vehicleTypeId], references: [vehicleTypes.id] }),
  categories: many(inspectionCategories),
  inspections: many(vehicleInspections),
}))

// Inspection Category relations
export const inspectionCategoriesRelations = relations(inspectionCategories, ({ one, many }) => ({
  tenant: one(tenants, { fields: [inspectionCategories.tenantId], references: [tenants.id] }),
  template: one(inspectionTemplates, { fields: [inspectionCategories.templateId], references: [inspectionTemplates.id] }),
  items: many(inspectionChecklistItems),
}))

// Inspection Checklist Item relations
export const inspectionChecklistItemsRelations = relations(inspectionChecklistItems, ({ one, many }) => ({
  tenant: one(tenants, { fields: [inspectionChecklistItems.tenantId], references: [tenants.id] }),
  category: one(inspectionCategories, { fields: [inspectionChecklistItems.categoryId], references: [inspectionCategories.id] }),
  responses: many(inspectionResponses),
}))

// Vehicle Inspection relations
export const vehicleInspectionsRelations = relations(vehicleInspections, ({ one, many }) => ({
  tenant: one(tenants, { fields: [vehicleInspections.tenantId], references: [tenants.id] }),
  workOrder: one(workOrders, { fields: [vehicleInspections.workOrderId], references: [workOrders.id] }),
  vehicle: one(vehicles, { fields: [vehicleInspections.vehicleId], references: [vehicles.id] }),
  template: one(inspectionTemplates, { fields: [vehicleInspections.templateId], references: [inspectionTemplates.id] }),
  inspectedByUser: one(users, { fields: [vehicleInspections.inspectedBy], references: [users.id] }),
  responses: many(inspectionResponses),
  damageMarks: many(inspectionDamageMarks),
  photos: many(inspectionPhotos),
}))

// Inspection Response relations
export const inspectionResponsesRelations = relations(inspectionResponses, ({ one, many }) => ({
  tenant: one(tenants, { fields: [inspectionResponses.tenantId], references: [tenants.id] }),
  inspection: one(vehicleInspections, { fields: [inspectionResponses.inspectionId], references: [vehicleInspections.id] }),
  checklistItem: one(inspectionChecklistItems, { fields: [inspectionResponses.checklistItemId], references: [inspectionChecklistItems.id] }),
  photos: many(inspectionPhotos),
}))

// Inspection Damage Mark relations
export const inspectionDamageMarksRelations = relations(inspectionDamageMarks, ({ one, many }) => ({
  tenant: one(tenants, { fields: [inspectionDamageMarks.tenantId], references: [tenants.id] }),
  inspection: one(vehicleInspections, { fields: [inspectionDamageMarks.inspectionId], references: [vehicleInspections.id] }),
  diagramView: one(vehicleTypeDiagramViews, { fields: [inspectionDamageMarks.diagramViewId], references: [vehicleTypeDiagramViews.id] }),
  photos: many(inspectionPhotos),
}))

// Inspection Photo relations
export const inspectionPhotosRelations = relations(inspectionPhotos, ({ one }) => ({
  tenant: one(tenants, { fields: [inspectionPhotos.tenantId], references: [tenants.id] }),
  inspection: one(vehicleInspections, { fields: [inspectionPhotos.inspectionId], references: [vehicleInspections.id] }),
  damageMark: one(inspectionDamageMarks, { fields: [inspectionPhotos.damageMarkId], references: [inspectionDamageMarks.id] }),
  response: one(inspectionResponses, { fields: [inspectionPhotos.responseId], references: [inspectionResponses.id] }),
}))

// ==================== NOTIFICATION SYSTEM RELATIONS ====================

// SMS Settings relations
export const smsSettingsRelations = relations(smsSettings, ({ one }) => ({
  tenant: one(tenants, { fields: [smsSettings.tenantId], references: [tenants.id] }),
}))

// Email Settings relations
export const emailSettingsRelations = relations(emailSettings, ({ one }) => ({
  tenant: one(tenants, { fields: [emailSettings.tenantId], references: [tenants.id] }),
}))

// Notification Templates relations
export const notificationTemplatesRelations = relations(notificationTemplates, ({ one, many }) => ({
  tenant: one(tenants, { fields: [notificationTemplates.tenantId], references: [tenants.id] }),
  createdByUser: one(users, { fields: [notificationTemplates.createdBy], references: [users.id] }),
  logs: many(notificationLogs),
}))

// Notification Logs relations
export const notificationLogsRelations = relations(notificationLogs, ({ one }) => ({
  tenant: one(tenants, { fields: [notificationLogs.tenantId], references: [tenants.id] }),
  template: one(notificationTemplates, { fields: [notificationLogs.templateId], references: [notificationTemplates.id] }),
  sentByUser: one(users, { fields: [notificationLogs.sentBy], references: [users.id] }),
}))

// Notification Usage relations
export const notificationUsageRelations = relations(notificationUsage, ({ one }) => ({
  tenant: one(tenants, { fields: [notificationUsage.tenantId], references: [tenants.id] }),
}))

// ==================== UNIFIED FILE SYSTEM RELATIONS ====================

export const filesRelations = relations(files, ({ one, many }) => ({
  tenant: one(tenants, { fields: [files.tenantId], references: [tenants.id] }),
  uploadedByUser: one(users, { fields: [files.uploadedBy], references: [users.id] }),
  parentFolder: one(files, { fields: [files.folderId], references: [files.id], relationName: 'children' }),
  versions: many(fileVersions),
  auditLogs: many(fileAuditLogs),
  collectionFiles: many(collectionFiles),
  originalFile: one(files, { fields: [files.originalFileId], references: [files.id], relationName: 'fileVersions' }),
}))

export const fileVersionsRelations = relations(fileVersions, ({ one }) => ({
  tenant: one(tenants, { fields: [fileVersions.tenantId], references: [tenants.id] }),
  file: one(files, { fields: [fileVersions.fileId], references: [files.id] }),
  uploadedByUser: one(users, { fields: [fileVersions.uploadedBy], references: [users.id] }),
}))

export const collectionsRelations = relations(collections, ({ one, many }) => ({
  tenant: one(tenants, { fields: [collections.tenantId], references: [tenants.id] }),
  createdByUser: one(users, { fields: [collections.createdBy], references: [users.id] }),
  collectionFiles: many(collectionFiles),
}))

export const collectionFilesRelations = relations(collectionFiles, ({ one }) => ({
  collection: one(collections, { fields: [collectionFiles.collectionId], references: [collections.id] }),
  file: one(files, { fields: [collectionFiles.fileId], references: [files.id] }),
  addedByUser: one(users, { fields: [collectionFiles.addedBy], references: [users.id] }),
}))

export const fileAuditLogsRelations = relations(fileAuditLogs, ({ one }) => ({
  tenant: one(tenants, { fields: [fileAuditLogs.tenantId], references: [tenants.id] }),
  file: one(files, { fields: [fileAuditLogs.fileId], references: [files.id] }),
  user: one(users, { fields: [fileAuditLogs.userId], references: [users.id] }),
}))

// ==================== WORKSPACE CONFIG RELATIONS ====================

export const workspaceConfigsRelations = relations(workspaceConfigs, ({ one }) => ({
  tenant: one(tenants, { fields: [workspaceConfigs.tenantId], references: [tenants.id] }),
  user: one(users, { fields: [workspaceConfigs.userId], references: [users.id] }),
}))

// Gift Card relations
export const giftCardsRelations = relations(giftCards, ({ one, many }) => ({
  tenant: one(tenants, { fields: [giftCards.tenantId], references: [tenants.id] }),
  issuedToCustomer: one(customers, { fields: [giftCards.issuedTo], references: [customers.id] }),
  createdByUser: one(users, { fields: [giftCards.createdBy], references: [users.id] }),
  purchaseSale: one(sales, { fields: [giftCards.purchaseSaleId], references: [sales.id] }),
  transactions: many(giftCardTransactions),
}))

export const giftCardTransactionsRelations = relations(giftCardTransactions, ({ one }) => ({
  tenant: one(tenants, { fields: [giftCardTransactions.tenantId], references: [tenants.id] }),
  giftCard: one(giftCards, { fields: [giftCardTransactions.giftCardId], references: [giftCards.id] }),
  sale: one(sales, { fields: [giftCardTransactions.saleId], references: [sales.id] }),
  createdByUser: one(users, { fields: [giftCardTransactions.createdBy], references: [users.id] }),
}))

// Restaurant Tables relations
export const tableGroupsRelations = relations(tableGroups, ({ one, many }) => ({
  tenant: one(tenants, { fields: [tableGroups.tenantId], references: [tenants.id] }),
  server: one(users, { fields: [tableGroups.serverId], references: [users.id] }),
  members: many(tableGroupMembers),
}))

export const tableGroupMembersRelations = relations(tableGroupMembers, ({ one }) => ({
  tenant: one(tenants, { fields: [tableGroupMembers.tenantId], references: [tenants.id] }),
  tableGroup: one(tableGroups, { fields: [tableGroupMembers.tableGroupId], references: [tableGroups.id] }),
  table: one(restaurantTables, { fields: [tableGroupMembers.tableId], references: [restaurantTables.id] }),
}))

export const modifierGroupsRelations = relations(modifierGroups, ({ one, many }) => ({
  tenant: one(tenants, { fields: [modifierGroups.tenantId], references: [tenants.id] }),
  modifiers: many(modifiers),
  itemAssociations: many(modifierGroupItems),
}))

export const modifiersRelations = relations(modifiers, ({ one }) => ({
  tenant: one(tenants, { fields: [modifiers.tenantId], references: [tenants.id] }),
  group: one(modifierGroups, { fields: [modifiers.groupId], references: [modifierGroups.id] }),
}))

export const modifierGroupItemsRelations = relations(modifierGroupItems, ({ one }) => ({
  tenant: one(tenants, { fields: [modifierGroupItems.tenantId], references: [tenants.id] }),
  modifierGroup: one(modifierGroups, { fields: [modifierGroupItems.modifierGroupId], references: [modifierGroups.id] }),
  item: one(items, { fields: [modifierGroupItems.itemId], references: [items.id] }),
}))

export const restaurantTablesRelations = relations(restaurantTables, ({ one, many }) => ({
  tenant: one(tenants, { fields: [restaurantTables.tenantId], references: [tenants.id] }),
  server: one(users, { fields: [restaurantTables.serverId], references: [users.id] }),
  orders: many(restaurantOrders),
  reservations: many(reservations),
  groupMemberships: many(tableGroupMembers),
}))

// Restaurant Orders relations
export const restaurantOrdersRelations = relations(restaurantOrders, ({ one, many }) => ({
  tenant: one(tenants, { fields: [restaurantOrders.tenantId], references: [tenants.id] }),
  table: one(restaurantTables, { fields: [restaurantOrders.tableId], references: [restaurantTables.id] }),
  customer: one(customers, { fields: [restaurantOrders.customerId], references: [customers.id] }),
  branch: one(branches, {
    fields: [restaurantOrders.tenantId, restaurantOrders.branchId],
    references: [branches.tenantId, branches.id],
  }),
  createdByUser: one(users, { fields: [restaurantOrders.createdBy], references: [users.id] }),
  sale: one(sales, { fields: [restaurantOrders.saleId], references: [sales.id] }),
  items: many(restaurantOrderItems),
  kitchenOrders: many(kitchenOrders),
}))

// Restaurant Order Items relations
export const restaurantOrderItemsRelations = relations(restaurantOrderItems, ({ one }) => ({
  tenant: one(tenants, { fields: [restaurantOrderItems.tenantId], references: [tenants.id] }),
  order: one(restaurantOrders, { fields: [restaurantOrderItems.tenantId, restaurantOrderItems.orderId], references: [restaurantOrders.tenantId, restaurantOrders.id] }),
  item: one(items, { fields: [restaurantOrderItems.itemId], references: [items.id] }),
}))

// Kitchen Orders relations
export const kitchenOrdersRelations = relations(kitchenOrders, ({ one, many }) => ({
  tenant: one(tenants, { fields: [kitchenOrders.tenantId], references: [tenants.id] }),
  restaurantOrder: one(restaurantOrders, { fields: [kitchenOrders.tenantId, kitchenOrders.restaurantOrderId], references: [restaurantOrders.tenantId, restaurantOrders.id] }),
  items: many(kitchenOrderItems),
}))

// Kitchen Order Items relations
export const kitchenOrderItemsRelations = relations(kitchenOrderItems, ({ one }) => ({
  tenant: one(tenants, { fields: [kitchenOrderItems.tenantId], references: [tenants.id] }),
  kitchenOrder: one(kitchenOrders, { fields: [kitchenOrderItems.tenantId, kitchenOrderItems.kitchenOrderId], references: [kitchenOrders.tenantId, kitchenOrders.id] }),
  restaurantOrderItem: one(restaurantOrderItems, { fields: [kitchenOrderItems.tenantId, kitchenOrderItems.restaurantOrderItemId], references: [restaurantOrderItems.tenantId, restaurantOrderItems.id] }),
}))

// Recipes relations
export const recipesRelations = relations(recipes, ({ one, many }) => ({
  tenant: one(tenants, { fields: [recipes.tenantId], references: [tenants.id] }),
  item: one(items, { fields: [recipes.itemId], references: [items.id] }),
  ingredients: many(recipeIngredients),
}))

// Recipe Ingredients relations
export const recipeIngredientsRelations = relations(recipeIngredients, ({ one }) => ({
  tenant: one(tenants, { fields: [recipeIngredients.tenantId], references: [tenants.id] }),
  recipe: one(recipes, { fields: [recipeIngredients.recipeId], references: [recipes.id] }),
  ingredientItem: one(items, { fields: [recipeIngredients.ingredientItemId], references: [items.id] }),
}))

// Waste Log relations
export const wasteLogRelations = relations(wasteLog, ({ one }) => ({
  tenant: one(tenants, { fields: [wasteLog.tenantId], references: [tenants.id] }),
  item: one(items, { fields: [wasteLog.itemId], references: [items.id] }),
  recordedByUser: one(users, { fields: [wasteLog.recordedBy], references: [users.id] }),
}))

// Reservations relations
export const reservationsRelations = relations(reservations, ({ one }) => ({
  tenant: one(tenants, { fields: [reservations.tenantId], references: [tenants.id] }),
  customer: one(customers, { fields: [reservations.customerId], references: [customers.id] }),
  table: one(restaurantTables, { fields: [reservations.tableId], references: [restaurantTables.id] }),
  restaurantOrder: one(restaurantOrders, { fields: [reservations.restaurantOrderId], references: [restaurantOrders.id] }),
}))

// ==================== LAYAWAY RELATIONS ====================

// Layaway relations
export const layawaysRelations = relations(layaways, ({ one, many }) => ({
  tenant: one(tenants, { fields: [layaways.tenantId], references: [tenants.id] }),
  customer: one(customers, { fields: [layaways.customerId], references: [customers.id] }),
  createdByUser: one(users, { fields: [layaways.createdBy], references: [users.id] }),
  items: many(layawayItems),
  payments: many(layawayPayments),
}))

// Layaway Items relations
export const layawayItemsRelations = relations(layawayItems, ({ one }) => ({
  tenant: one(tenants, { fields: [layawayItems.tenantId], references: [tenants.id] }),
  layaway: one(layaways, { fields: [layawayItems.layawayId], references: [layaways.id] }),
  item: one(items, { fields: [layawayItems.itemId], references: [items.id] }),
}))

// Layaway Payments relations
export const layawayPaymentsRelations = relations(layawayPayments, ({ one }) => ({
  tenant: one(tenants, { fields: [layawayPayments.tenantId], references: [tenants.id] }),
  layaway: one(layaways, { fields: [layawayPayments.layawayId], references: [layaways.id] }),
  receivedByUser: one(users, { fields: [layawayPayments.receivedBy], references: [users.id] }),
}))

// ==================== SALES ORDERS ====================

export const salesOrders = pgTable('sales_orders', {
  ...orderPolicy(),
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  orderNo: varchar('order_no', { length: 50 }).notNull(),
  customerId: uuid('customer_id').references(() => customers.id),
  vehicleId: uuid('vehicle_id').references(() => vehicles.id),
  warehouseId: uuid('warehouse_id').notNull().references(() => warehouses.id),
  customerName: varchar('customer_name', { length: 255 }),
  vehiclePlate: varchar('vehicle_plate', { length: 20 }),
  vehicleDescription: varchar('vehicle_description', { length: 255 }),
  expectedDeliveryDate: date('expected_delivery_date'),
  deliveryAddress: text('delivery_address'),
  subtotal: decimal('subtotal', { precision: 14, scale: 3 }).notNull().default('0'),
  discountAmount: decimal('discount_amount', { precision: 14, scale: 3 }).notNull().default('0'),
  discountType: discountTypeEnum('discount_type'),
  taxAmount: decimal('tax_amount', { precision: 14, scale: 3 }).notNull().default('0'),
  taxBreakdown: jsonb('tax_breakdown'),
  taxTemplateId: uuid('tax_template_id').references(() => taxTemplates.id, { onDelete: 'set null' }),
  total: decimal('total', { precision: 14, scale: 3 }).notNull().default('0'),
  status: salesOrderStatusEnum('status').notNull().default('draft'),
  notes: text('notes'),
  cancellationReason: text('cancellation_reason'),
  cancelledAt: timestamp('cancelled_at'),
  confirmedAt: timestamp('confirmed_at'),
  createdBy: uuid('created_by').references(() => users.id),
  confirmedBy: uuid('confirmed_by').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_sales_orders_customer').on(table.customerId),
  index('idx_sales_orders_status').on(table.tenantId, table.status),
  index('idx_sales_orders_tax_template_id').on(table.taxTemplateId).where(sql`${table.taxTemplateId} IS NOT NULL`),
  index('idx_sales_orders_tenant').on(table.tenantId),
  index('idx_sales_orders_tenant_status').on(table.tenantId, table.status, table.createdAt),
  index('idx_sales_orders_warehouse').on(table.warehouseId),
  uniqueIndex('policy_owner_sales_orders').on(table.tenantId, table.id),
  index('held_sales_orders').on(table.tenantId, table.customerId).where(sql`credit_held > 0::numeric`),
  check('sales_orders_policy_cursor_valid', sql`policy_cursor >= 0`),
  check('sales_orders_credit_revision_valid', sql`credit_revision >= 0`),
  check('sales_orders_credit_held_valid', sql`credit_held >= 0 AND credit_held < 'NaN'::numeric AND (credit_held = 0 OR (customer_id IS NOT NULL AND credit_currency IS NOT NULL)) AND (credit_currency IS NULL OR (credit_currency IN ('KWD', 'BHD', 'OMR', 'SAR', 'AED', 'QAR') AND (credit_currency IN ('KWD', 'BHD', 'OMR') OR credit_held = round(credit_held, 2)) AND status IN ('confirmed', 'partially_fulfilled')))`),
])

export const salesOrderItems = pgTable('sales_order_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  salesOrderId: uuid('sales_order_id').notNull().references(() => salesOrders.id),
  itemId: uuid('item_id').references(() => items.id),
  itemName: varchar('item_name', { length: 255 }).notNull(),
  quantity: decimal('quantity', { precision: 12, scale: 3 }).notNull(),
  fulfilledQuantity: decimal('fulfilled_quantity', { precision: 12, scale: 3 }).notNull().default('0'),
  fulfilledBaseQuantity: decimal('fulfilled_base_quantity', { precision: 12, scale: 3 }),
  ...uomCommercialSnapshotColumns(),
  pricingBaseAmount: decimal('pricing_base_amount', { precision: 14, scale: 3 }),
  unitPrice: decimal('unit_price', { precision: 14, scale: 3 }).notNull(),
  discount: decimal('discount', { precision: 14, scale: 3 }).notNull().default('0'),
  discountType: discountTypeEnum('discount_type'),
  tax: decimal('tax', { precision: 14, scale: 3 }).notNull().default('0'),
  taxAmount: decimal('tax_amount', { precision: 16, scale: 3 }).notNull().default('0'),
  taxRate: decimal('tax_rate', { precision: 5, scale: 2 }).notNull().default('0'),
  taxTemplateId: uuid('tax_template_id'),
  taxBreakdown: jsonb('tax_breakdown'),
  total: decimal('total', { precision: 14, scale: 3 }).notNull(),
}, (table) => [
  index('idx_sales_order_items_order').on(table.salesOrderId),
  index('idx_sales_order_items_tenant').on(table.tenantId),
  unique('sales_order_items_tenant_id_id_key').on(table.tenantId, table.id),
  index('sales_order_items_tenant_item_unit_idx').on(table.tenantId, table.itemUnitId),
  foreignKey({ name: 'sales_order_items_item_unit_fk', columns: [table.tenantId, table.itemId, table.itemUnitId], foreignColumns: [itemUnits.tenantId, itemUnits.itemId, itemUnits.id] }),
  check('sales_order_items_uom_snapshot_complete', sql`(item_unit_id IS NULL AND unit_code IS NULL AND base_unit_code IS NULL AND conversion_factor IS NULL AND quantity_increment IS NULL AND unit_version IS NULL AND base_quantity IS NULL) OR (item_unit_id IS NOT NULL AND unit_code IS NOT NULL AND base_unit_code IS NOT NULL AND conversion_factor IS NOT NULL AND quantity_increment IS NOT NULL AND unit_version IS NOT NULL AND base_quantity IS NOT NULL)`),
  check('sales_order_items_uom_item_required', sql`item_unit_id IS NULL OR item_id IS NOT NULL`),
  check('sales_order_items_uom_values', sql`conversion_factor IS NULL OR (conversion_factor > 0 AND conversion_factor < 'Infinity'::numeric AND quantity_increment > 0 AND quantity_increment < 'Infinity'::numeric AND unit_version > 0 AND base_quantity >= 0 AND base_quantity < 'Infinity'::numeric AND btrim(unit_code) <> '' AND btrim(base_unit_code) <> '')`),
  check('sales_order_items_pricing_basis', sql`pricing_base_amount IS NULL OR (pricing_base_amount >= 0 AND pricing_base_amount < 'Infinity'::numeric)`),
  check('sales_order_items_fulfilled_base', sql`fulfilled_base_quantity IS NULL OR (fulfilled_base_quantity >= 0 AND fulfilled_base_quantity < 'Infinity'::numeric)`),
])

// Sales Orders relations
export const salesOrdersRelations = relations(salesOrders, ({ one, many }) => ({
  tenant: one(tenants, { fields: [salesOrders.tenantId], references: [tenants.id] }),
  customer: one(customers, { fields: [salesOrders.customerId], references: [customers.id] }),
  vehicle: one(vehicles, { fields: [salesOrders.vehicleId], references: [vehicles.id] }),
  warehouse: one(warehouses, { fields: [salesOrders.warehouseId], references: [warehouses.id] }),
  createdByUser: one(users, { fields: [salesOrders.createdBy], references: [users.id] }),
  confirmedByUser: one(users, { fields: [salesOrders.confirmedBy], references: [users.id] }),
  items: many(salesOrderItems),
}))

// Sales Order Items relations
export const salesOrderItemsRelations = relations(salesOrderItems, ({ one }) => ({
  tenant: one(tenants, { fields: [salesOrderItems.tenantId], references: [tenants.id] }),
  salesOrder: one(salesOrders, { fields: [salesOrderItems.salesOrderId], references: [salesOrders.id] }),
  item: one(items, { fields: [salesOrderItems.itemId], references: [items.id] }),
}))

// ==================== BILLING OVERHAUL ====================

// PayHere transactions - tracks all PayHere payments
export const payhereTransactions = pgTable('payhere_transactions', {
  id: uuid('id').primaryKey().defaultRandom(),
  accountId: uuid('account_id').notNull().references(() => accounts.id),
  subscriptionId: uuid('subscription_id').references(() => subscriptions.id),
  pendingCompanyId: uuid('pending_company_id').references(() => pendingCompanies.id),
  orderId: varchar('order_id', { length: 100 }).notNull().unique('payhere_transactions_order_id_key'),
  payherePaymentId: varchar('payhere_payment_id', { length: 100 }),
  amount: decimal('amount', { precision: 14, scale: 3 }).notNull(),
  currency: varchar('currency', { length: 3 }).notNull().default('KWD'),
  status: payhereTransactionStatusEnum('status').notNull().default('pending'),
  paymentMethod: varchar('payment_method', { length: 50 }),
  description: text('description'),
  periodMonths: integer('period_months').notNull().default(1),
  billingCycle: varchar('billing_cycle', { length: 20 }).default('yearly'),
  statusCode: varchar('status_code', { length: 10 }),
  statusMessage: text('status_message'),
  md5sig: varchar('md5sig', { length: 100 }),
  cardHolderName: varchar('card_holder_name', { length: 255 }),
  cardNo: varchar('card_no', { length: 20 }),
  // History only: kept as a plain uuid after the pricing tiers were removed.
  newTierId: uuid('new_tier_id'),
  walletCreditApplied: decimal('wallet_credit_applied', { precision: 14, scale: 3 }).default('0'),
  paidAt: timestamp('paid_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_payhere_transactions_account').on(table.accountId),
  index('idx_payhere_transactions_order_id').on(table.orderId),
  index('idx_payhere_transactions_status').on(table.status),
  index('idx_payhere_transactions_subscription').on(table.subscriptionId),
])

// PayHere transactions relations
export const payhereTransactionsRelations = relations(payhereTransactions, ({ one }) => ({
  account: one(accounts, { fields: [payhereTransactions.accountId], references: [accounts.id] }),
  subscription: one(subscriptions, { fields: [payhereTransactions.subscriptionId], references: [subscriptions.id] }),
  pendingCompany: one(pendingCompanies, { fields: [payhereTransactions.pendingCompanyId], references: [pendingCompanies.id] }),
}))

// Gateway transactions - tracks card payments made through a payment gateway.
// The table is shared by the platform (it bills the yearly plan) and, later, by the
// tenants (a company pays its own gateway bill). ownerScope says who owns the money
// of a row, and the CHECK below ties it to tenantId: a platform row has no tenant,
// a tenant row always has one.
export const gatewayTransactions = pgTable('gateway_transactions', {
  id: uuid('id').primaryKey().defaultRandom(),
  provider: gatewayProviderEnum('provider').notNull(),
  ownerScope: gatewayOwnerScopeEnum('owner_scope').notNull().default('platform'),
  tenantId: uuid('tenant_id').references(() => tenants.id),
  // The connection the payment was started with. The webhook of a transaction is
  // verified with the secrets of this connection, never with another one.
  connectionId: varchar('connection_id', { length: 100 }).notNull(),
  // The account and the months are the plan of the platform: a card payment of
  // the platform always pays for an account and for a period. A row of a
  // company pays for a sale instead, so it carries no account and no period.
  // The shape of the two owners is held by the check at the end of the table.
  accountId: uuid('account_id').references(() => accounts.id),
  subscriptionId: uuid('subscription_id').references(() => subscriptions.id),
  pendingCompanyId: uuid('pending_company_id').references(() => pendingCompanies.id),
  orderRef: varchar('order_ref', { length: 100 }).notNull().unique('gateway_transactions_order_ref_key'),
  providerRef: varchar('provider_ref', { length: 100 }),
  // The session of the payment at the provider, when the provider names one.
  //
  // UPayments knows a payment by the session it belongs to, and the session
  // exists from the moment the checkout is made: it is the reference the
  // provider can be asked about before any attempt exists, and it survives
  // an attempt that failed. It is never the reference of an attempt: that is
  // the provider reference above.
  providerSessionId: varchar('provider_session_id', { length: 100 }),
  amount: decimal('amount', { precision: 14, scale: 3 }).notNull(),
  currency: varchar('currency', { length: 3 }).notNull().default('KWD'),
  periodMonths: integer('period_months').default(12),
  // The sale a row of a company pays for. It is the sale the payment is
  // applied to, and the row of the payment it created is named below.
  //
  // The sale is named with the company on both sides of the key: a row of a
  // company may only name a sale of its own company.
  saleId: uuid('sale_id'),
  depositId: uuid('deposit_id'),
  depositBranchId: uuid('deposit_branch_id'),
  depositExpiresAt: timestamp('deposit_expires_at', { withTimezone: true }),
  depositClosedAt: timestamp('deposit_closed_at', { withTimezone: true }),
  depositCloseReason: text('deposit_close_reason'),
  providerTransactionId: text('provider_transaction_id'),
  providerOrderId: text('provider_order_id'),
  // The payment this row created. It is set in the same statement that makes
  // the row a success, so a row that is a success always names its payment.
  paymentId: uuid('payment_id').references(() => payments.id, { onDelete: 'set null' }),
  // The member of the company who created the link of the payment.
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  // Where the customer goes to pay. It is the url of the provider, and it is
  // kept so that the same open link is handed out again instead of a second
  // checkout being started for the same sale.
  paymentUrl: text('payment_url'),
  status: gatewayTransactionStatusEnum('status').notNull().default('pending'),
  // The last event the provider sent, kept for the admin and for the audit trail.
  lastEvent: jsonb('last_event'),
  // Every event the provider sent for this transaction, so a later event never hides
  // the one that went wrong.
  events: jsonb('events').notNull().default('[]'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  // The last time the provider was asked about this row. The owner return
  // re-checks the provider at most once every 5 seconds, so repeated visits
  // cannot spend the query quota of the provider.
  lastCheckedAt: timestamp('last_checked_at', { withTimezone: true }),
  // The status the row was in when the provider was asked the last time.
  lastCheckedStatus: varchar('last_checked_status', { length: 32 }),
  // The moment the payment became a success. The crossing window of the card
  // and the bank deposit counts from this moment, not from the creation of the
  // row: a checkout that was started three days ago and paid an hour ago is a
  // payment of an hour ago.
  succeededAt: timestamp('succeeded_at', { withTimezone: true }),
  // Set when a verified refund or dispute webhook arrives: flags the row for
  // manual review without changing its payment status.
  reviewRequired: boolean('review_required').notNull().default(false),
  reviewReason: text('review_reason'),
  reviewFlaggedAt: timestamp('review_flagged_at', { withTimezone: true }),
  // Set atomically on any verified refund or dispute webhook (regardless of provider
  // status); survives event log capping, is never cleared automatically, and may only
  // be cleared by a super admin after manual review (that admin action is not in this PR).
  activationBlocked: boolean('activation_blocked').notNull().default(false),
  activationBlockedReason: text('activation_blocked_reason'),
  activationBlockedAt: timestamp('activation_blocked_at', { withTimezone: true }),
}, (table) => [
  index('idx_gateway_transactions_account').on(table.accountId),
  index('idx_gateway_transactions_order_ref').on(table.orderRef),
  index('idx_gateway_transactions_status').on(table.status),
  index('idx_gateway_transactions_subscription').on(table.subscriptionId),
  index('idx_gateway_transactions_tenant').on(table.tenantId),
  // The rows of a company, of one sale: the link of the sale, the payment that
  // was applied to it and the rows that wait for a person.
  index('idx_gateway_transactions_tenant_sale_status').on(table.tenantId, table.saleId, table.status),
  // A provider reference is unique per connection. Two merchants may reuse the same
  // invoice id, so the connection is part of the key. PostgreSQL keeps NULLs distinct,
  // so the rows that have no provider reference yet do not collide.
  uniqueIndex('gateway_transactions_provider_ref_key').on(table.connectionId, table.providerRef),
  // One open link per sale: two checkouts of the same sale would take the money
  // of the customer twice. The index is the guarantee, not a check that a
  // request may lose in a race.
  uniqueIndex('gateway_transactions_open_link_per_sale_key')
    .on(table.saleId)
    // The cast of the enum is written here because the database prints it:
    // the predicate of the index has to read the same in the catalog and in
    // the schema, or the schema drifts away from the database.
    .where(sql`${table.status} = 'pending'::gateway_transaction_status`),
  // One payment belongs to one row: a payment that is applied to two rows
  // would be paid out twice.
  uniqueIndex('gateway_transactions_payment_id_key').on(table.paymentId),
  unique('gateway_transactions_tenant_id_id_key').on(table.tenantId, table.id),
  unique('gateway_transactions_deposit_target_key').on(table.tenantId, table.depositId, table.id),
  uniqueIndex('gateway_transactions_pending_deposit_key').on(table.tenantId, table.depositId)
    // The cast of the enum is written here because the database prints it:
    // the predicate of the index has to read the same in the catalog and in
    // the schema, or the schema drifts away from the database.
    .where(sql`deposit_id IS NOT NULL AND status = 'pending'::gateway_transaction_status`),
  uniqueIndex('gateway_transactions_provider_transaction_key').on(table.connectionId, table.provider, table.providerTransactionId)
    .where(sql`provider_transaction_id IS NOT NULL`),
  index('gateway_transactions_deposit_idx').on(table.tenantId, table.depositId).where(sql`deposit_id IS NOT NULL`),
  index('gateway_transactions_deposit_expiry_idx').on(table.tenantId, table.depositExpiresAt)
    // The cast of the enum is written here because the database prints it:
    // the predicate of the index has to read the same in the catalog and in
    // the schema, or the schema drifts away from the database.
    .where(sql`deposit_id IS NOT NULL AND status = 'pending'::gateway_transaction_status`),
  foreignKey({ name: 'gateway_transactions_deposit_fk', columns: [table.tenantId, table.depositId],
    foreignColumns: [serviceDeposits.tenantId, serviceDeposits.id] }),
  foreignKey({ name: 'gateway_transactions_deposit_branch_fk', columns: [table.tenantId, table.depositBranchId],
    foreignColumns: [branches.tenantId, branches.id] }),
  check('gateway_transactions_provider_identity', sql`
    (provider_transaction_id IS NULL OR btrim(provider_transaction_id) <> '')
    AND (provider_order_id IS NULL OR btrim(provider_order_id) <> '')`),
  // The sale of a row of a company is a sale of that company: the key names
  // the company on both sides, so a row cannot name the sale of another
  // company.
  foreignKey({
    name: 'gateway_transactions_tenant_id_sale_id_fkey',
    columns: [table.tenantId, table.saleId],
    foreignColumns: [sales.tenantId, sales.id],
  }).onDelete('restrict'),
  check(
    'gateway_transactions_owner_scope_tenant_check',
    sql`(${table.ownerScope} = 'platform' AND ${table.tenantId} IS NULL) OR (${table.ownerScope} = 'tenant' AND ${table.tenantId} IS NOT NULL)`,
  ),
  // The shape of the two owners: the platform pays for an account and for a
  // period and never for a sale, a company pays for a sale and never for an
  // account.
  check(
    'gateway_transactions_scope_shape_check',
    sql`(deposit_id IS NULL AND deposit_branch_id IS NULL AND deposit_expires_at IS NULL
        AND deposit_closed_at IS NULL AND deposit_close_reason IS NULL AND (
      (owner_scope = 'platform' AND account_id IS NOT NULL AND period_months IS NOT NULL AND sale_id IS NULL AND payment_id IS NULL)
      OR (owner_scope = 'tenant' AND sale_id IS NOT NULL AND account_id IS NULL AND subscription_id IS NULL AND pending_company_id IS NULL)
    )) OR (owner_scope = 'tenant' AND deposit_id IS NOT NULL AND deposit_branch_id IS NOT NULL
      AND sale_id IS NULL AND payment_id IS NULL AND period_months IS NULL
      AND account_id IS NULL AND subscription_id IS NULL AND pending_company_id IS NULL
      AND amount > 0 AND amount < 'Infinity'::numeric
      AND deposit_expires_at IS NOT NULL AND isfinite(deposit_expires_at) AND deposit_expires_at > created_at
      AND ((deposit_closed_at IS NULL AND deposit_close_reason IS NULL)
        OR (deposit_closed_at IS NOT NULL AND isfinite(deposit_closed_at) AND deposit_closed_at >= created_at
          AND COALESCE(btrim(deposit_close_reason), '') <> '' AND status <> 'pending'))
      AND (status <> 'success' OR (provider_transaction_id IS NOT NULL AND succeeded_at IS NOT NULL AND isfinite(succeeded_at)))
    )`,
  ),
])

// Gateway transactions relations
export const gatewayTransactionsRelations = relations(gatewayTransactions, ({ one }) => ({
  account: one(accounts, { fields: [gatewayTransactions.accountId], references: [accounts.id] }),
  subscription: one(subscriptions, { fields: [gatewayTransactions.subscriptionId], references: [subscriptions.id] }),
  pendingCompany: one(pendingCompanies, { fields: [gatewayTransactions.pendingCompanyId], references: [pendingCompanies.id] }),
  tenant: one(tenants, { fields: [gatewayTransactions.tenantId], references: [tenants.id] }),
  sale: one(sales, { fields: [gatewayTransactions.saleId], references: [sales.id] }),
  payment: one(payments, { fields: [gatewayTransactions.paymentId], references: [payments.id] }),
  createdByUser: one(users, { fields: [gatewayTransactions.createdBy], references: [users.id] }),
}))

// Payment connections - the credentials a company enters for a payment provider.
// A company has at most one connection per provider. The credentials of the
// sandbox and of the live mode are separate and encrypted at rest, so the row
// never holds a secret in clear text. The row is never deleted: disconnecting
// clears the secrets (an update), so the audit trail stays complete.
export const paymentConnections = pgTable('payment_connections', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  provider: gatewayProviderEnum('provider').notNull(),
  // The mode the company currently runs with. Live is only allowed once the live
  // credentials are set, and the switch is the company's decision.
  mode: gatewayModeEnum('mode').notNull().default('sandbox'),
  // A free name for the company, shown in the settings page.
  label: varchar('label', { length: 100 }),
  // The encrypted credential set of the sandbox, and the last four characters of
  // its API key. The blob holds the whole set of the mode as JSON.
  sandboxSecretEnc: text('sandbox_secret_enc'),
  sandboxSecretLast4: varchar('sandbox_secret_last4', { length: 4 }),
  // The same two columns for the live mode.
  liveSecretEnc: text('live_secret_enc'),
  liveSecretLast4: varchar('live_secret_last4', { length: 4 }),
  // The currency of the tenant at the moment the connection was created. It is
  // the currency the provider is called with, and it never changes afterwards.
  baseCurrency: varchar('base_currency', { length: 3 }).notNull(),
  // The result of the last read-only test of the connection. A null lastTestOk
  // means the provider could not be reached, not that the credentials are wrong.
  lastTestedAt: timestamp('last_tested_at', { withTimezone: true }),
  lastTestOk: boolean('last_test_ok'),
  lastTestMode: gatewayModeEnum('last_test_mode'),
  // The user who created the connection may leave the company before the
  // company is removed: the row keeps the connection, and the name of the
  // user is not what the row is about.
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  // One connection per provider per company.
  uniqueIndex('payment_connections_tenant_provider_key').on(table.tenantId, table.provider),
  index('idx_payment_connections_tenant').on(table.tenantId),
])

// Payment connections relations
export const paymentConnectionsRelations = relations(paymentConnections, ({ one }) => ({
  tenant: one(tenants, { fields: [paymentConnections.tenantId], references: [tenants.id] }),
  creator: one(users, { fields: [paymentConnections.createdBy], references: [users.id] }),
}))

// Lockout events - audit trail for lockout lifecycle
export const lockoutEvents = pgTable('lockout_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  eventType: lockoutEventTypeEnum('event_type').notNull(),
  details: jsonb('details').default('{}'),
  notificationSent: boolean('notification_sent').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('idx_lockout_events_created').on(table.createdAt),
  index('idx_lockout_events_tenant').on(table.tenantId),
  index('idx_lockout_events_tenant_id').on(table.tenantId),
  index('idx_lockout_events_type').on(table.eventType),
])

// Lockout events relations
export const lockoutEventsRelations = relations(lockoutEvents, ({ one }) => ({
  tenant: one(tenants, { fields: [lockoutEvents.tenantId], references: [tenants.id] }),
}))

// Exchange rate cache - server-side rate storage
export const exchangeRateCache = pgTable('exchange_rate_cache', {
  id: uuid('id').primaryKey().defaultRandom(),
  baseCurrency: varchar('base_currency', { length: 3 }).notNull().default('USD'),
  rates: jsonb('rates').notNull().default('{}'),
  source: varchar('source', { length: 50 }),
  fetchedAt: timestamp('fetched_at').defaultNow().notNull(),
  expiresAt: timestamp('expires_at').notNull(),
}, (table) => [
  index('idx_exchange_rate_cache_base').on(table.baseCurrency),
  index('idx_exchange_rate_cache_expires').on(table.expiresAt),
])

// ==================== ACCOUNTING MODULE TABLES ====================

// Fiscal Years
export const fiscalYears = pgTable('fiscal_years', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  name: varchar('name', { length: 50 }).notNull(), // e.g. '2025-2026'
  startDate: date('start_date').notNull(),
  endDate: date('end_date').notNull(),
  isClosed: boolean('is_closed').notNull().default(false),
  closedAt: timestamp('closed_at'),
  closedBy: uuid('closed_by'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

export const fiscalYearsRelations = relations(fiscalYears, ({ one }) => ({
  tenant: one(tenants, { fields: [fiscalYears.tenantId], references: [tenants.id] }),
}))

// Chart of Accounts
export const chartOfAccounts = pgTable('chart_of_accounts', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  name: varchar('name', { length: 255 }).notNull(),
  accountNumber: varchar('account_number', { length: 20 }).notNull(),
  parentId: uuid('parent_id'), // self-reference for tree structure
  rootType: accountRootTypeEnum('root_type').notNull(),
  accountType: accountTypeEnum('account_type').notNull(),
  isGroup: boolean('is_group').notNull().default(false),
  currency: varchar('currency', { length: 3 }).notNull().default('KWD'),
  balance: decimal('balance', { precision: 16, scale: 3 }).notNull().default('0'),
  isSystemAccount: boolean('is_system_account').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  description: text('description'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_chart_of_accounts_tenant').on(table.tenantId, table.accountNumber),
  unique('chart_of_accounts_tenant_id_id_key').on(table.tenantId, table.id),
])

export const chartOfAccountsRelations = relations(chartOfAccounts, ({ one, many }) => ({
  tenant: one(tenants, { fields: [chartOfAccounts.tenantId], references: [tenants.id] }),
  parent: one(chartOfAccounts, { fields: [chartOfAccounts.parentId], references: [chartOfAccounts.id], relationName: 'parentChild' }),
  children: many(chartOfAccounts, { relationName: 'parentChild' }),
  glEntries: many(glEntries),
}))

// General Ledger Entries
export const glEntries = pgTable('gl_entries', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  postingDate: date('posting_date').notNull(),
  accountId: uuid('account_id').notNull().references(() => chartOfAccounts.id),
  debit: decimal('debit', { precision: 16, scale: 3 }).notNull().default('0'),
  credit: decimal('credit', { precision: 16, scale: 3 }).notNull().default('0'),
  partyType: partyTypeEnum('party_type'),
  partyId: uuid('party_id'),
  costCenterId: uuid('cost_center_id').references(() => costCenters.id),
  voucherType: varchar('voucher_type', { length: 50 }).notNull(), // 'sale','purchase','payment','payment_entry','journal_entry','refund','stock_adjustment'
  voucherId: uuid('voucher_id').notNull(),
  voucherNumber: varchar('voucher_number', { length: 100 }),
  lineKind: varchar('line_kind', { length: 40 }),
  // Against voucher fields - for tracking which invoice a payment settles
  againstVoucherType: varchar('against_voucher_type', { length: 50 }), // 'sale','purchase'
  againstVoucherId: uuid('against_voucher_id'),
  remarks: text('remarks'),
  isOpening: boolean('is_opening').notNull().default(false),
  fiscalYearId: uuid('fiscal_year_id').references(() => fiscalYears.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('idx_gl_entries_against_voucher').on(table.againstVoucherType, table.againstVoucherId),
  index('idx_gl_entries_cost_center_id').on(table.costCenterId),
  index('idx_gl_entries_party').on(table.tenantId, table.partyType, table.partyId),
  index('idx_gl_entries_tenant_account').on(table.tenantId, table.accountId),
  index('idx_gl_entries_tenant_date').on(table.tenantId, table.postingDate),
  index('idx_gl_entries_tenant_voucher').on(table.tenantId, table.voucherType, table.voucherId),
  check('gl_entries_line_kind_check', sql`line_kind IS NULL OR line_kind IN ('goods','service_charge')`),
  check('gl_entries_service_line_check', sql`line_kind IS DISTINCT FROM 'service_charge' OR (((debit > 0 AND credit = 0) OR (credit > 0 AND debit = 0)) AND voucher_type IN ('sale','refund','journal_entry'))`),
])

export const glEntriesRelations = relations(glEntries, ({ one }) => ({
  tenant: one(tenants, { fields: [glEntries.tenantId], references: [tenants.id] }),
  account: one(chartOfAccounts, { fields: [glEntries.accountId], references: [chartOfAccounts.id] }),
  fiscalYear: one(fiscalYears, { fields: [glEntries.fiscalYearId], references: [fiscalYears.id] }),
}))

// Accounting Settings (per tenant)
export const accountingSettings = pgTable('accounting_settings', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id).unique('accounting_settings_tenant_id_key'),
  defaultReceivableAccountId: uuid('default_receivable_account_id').references(() => chartOfAccounts.id),
  defaultPayableAccountId: uuid('default_payable_account_id').references(() => chartOfAccounts.id),
  defaultIncomeAccountId: uuid('default_income_account_id').references(() => chartOfAccounts.id),
  deliveryRevenueAccountId: uuid('delivery_revenue_account_id'),
  // Station 5.8 (023): the account that receives what the delivery platforms
  // collect for the restaurant. It stays NULL until the tenant chooses one.
  platformClearingAccountId: uuid('platform_clearing_account_id'),
  defaultExpenseAccountId: uuid('default_expense_account_id').references(() => chartOfAccounts.id),
  defaultCashAccountId: uuid('default_cash_account_id').references(() => chartOfAccounts.id),
  defaultBankAccountId: uuid('default_bank_account_id').references(() => chartOfAccounts.id),
  defaultTaxAccountId: uuid('default_tax_account_id').references(() => chartOfAccounts.id),
  defaultCOGSAccountId: uuid('default_cogs_account_id').references(() => chartOfAccounts.id),
  defaultRoundOffAccountId: uuid('default_round_off_account_id').references(() => chartOfAccounts.id),
  defaultStockAccountId: uuid('default_stock_account_id').references(() => chartOfAccounts.id),
  defaultWriteOffAccountId: uuid('default_write_off_account_id').references(() => chartOfAccounts.id),
  defaultAdvanceReceivedAccountId: uuid('default_advance_received_account_id').references(() => chartOfAccounts.id),
  defaultAdvancePaidAccountId: uuid('default_advance_paid_account_id').references(() => chartOfAccounts.id),
  currentFiscalYearId: uuid('current_fiscal_year_id').references(() => fiscalYears.id),
  autoPostSales: boolean('auto_post_sales').notNull().default(true),
  autoPostPurchases: boolean('auto_post_purchases').notNull().default(true),
  // Payroll defaults
  defaultSalaryPayableAccountId: uuid('default_salary_payable_account_id').references(() => chartOfAccounts.id),
  defaultStatutoryPayableAccountId: uuid('default_statutory_payable_account_id').references(() => chartOfAccounts.id),
  defaultSalaryExpenseAccountId: uuid('default_salary_expense_account_id').references(() => chartOfAccounts.id),
  defaultEmployerContributionAccountId: uuid('default_employer_contribution_account_id').references(() => chartOfAccounts.id),
  defaultEmployeeAdvanceAccountId: uuid('default_employee_advance_account_id').references(() => chartOfAccounts.id),
  // Cost center & stock adjustment defaults
  defaultCostCenterId: uuid('default_cost_center_id').references(() => costCenters.id),
  defaultStockAdjustmentAccountId: uuid('default_stock_adjustment_account_id').references(() => chartOfAccounts.id),
  // Work In Progress (WIP) for work orders
  defaultWipAccountId: uuid('default_wip_account_id').references(() => chartOfAccounts.id),
  // Gift card liability account
  defaultGiftCardLiabilityAccountId: uuid('default_gift_card_liability_account_id').references(() => chartOfAccounts.id),
  // POS shift closing - cash over/short
  defaultCashOverShortAccountId: uuid('default_cash_over_short_account_id').references(() => chartOfAccounts.id, { onDelete: 'set null' }),
  // Default tax templates (sales + purchase)
  defaultTaxTemplateId: uuid('default_tax_template_id').references(() => taxTemplates.id, { onDelete: 'set null' }),
  defaultPurchaseTaxTemplateId: uuid('default_purchase_tax_template_id').references(() => taxTemplates.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, table => [
  foreignKey({ name: 'accounting_settings_delivery_revenue_account_fk',
    columns: [table.tenantId, table.deliveryRevenueAccountId],
    foreignColumns: [chartOfAccounts.tenantId, chartOfAccounts.id] }),
  // Station 5.8 (023): the clearing account is an account of the same tenant.
  foreignKey({ name: 'accounting_settings_platform_clearing_account_fk',
    columns: [table.tenantId, table.platformClearingAccountId],
    foreignColumns: [chartOfAccounts.tenantId, chartOfAccounts.id] }),
])

export const accountingSettingsRelations = relations(accountingSettings, ({ one }) => ({
  tenant: one(tenants, { fields: [accountingSettings.tenantId], references: [tenants.id] }),
  defaultReceivableAccount: one(chartOfAccounts, { fields: [accountingSettings.defaultReceivableAccountId], references: [chartOfAccounts.id], relationName: 'receivable' }),
  defaultPayableAccount: one(chartOfAccounts, { fields: [accountingSettings.defaultPayableAccountId], references: [chartOfAccounts.id], relationName: 'payable' }),
  defaultIncomeAccount: one(chartOfAccounts, { fields: [accountingSettings.defaultIncomeAccountId], references: [chartOfAccounts.id], relationName: 'income' }),
  deliveryRevenueAccount: one(chartOfAccounts, { fields: [accountingSettings.tenantId, accountingSettings.deliveryRevenueAccountId],
    references: [chartOfAccounts.tenantId, chartOfAccounts.id], relationName: 'deliveryRevenue' }),
  // Station 5.8 (023): the clearing account of the delivery platforms.
  platformClearingAccount: one(chartOfAccounts, { fields: [accountingSettings.tenantId, accountingSettings.platformClearingAccountId],
    references: [chartOfAccounts.tenantId, chartOfAccounts.id], relationName: 'platformClearing' }),
  defaultExpenseAccount: one(chartOfAccounts, { fields: [accountingSettings.defaultExpenseAccountId], references: [chartOfAccounts.id], relationName: 'expense' }),
  defaultCashAccount: one(chartOfAccounts, { fields: [accountingSettings.defaultCashAccountId], references: [chartOfAccounts.id], relationName: 'cash' }),
  defaultBankAccount: one(chartOfAccounts, { fields: [accountingSettings.defaultBankAccountId], references: [chartOfAccounts.id], relationName: 'bank' }),
  defaultTaxAccount: one(chartOfAccounts, { fields: [accountingSettings.defaultTaxAccountId], references: [chartOfAccounts.id], relationName: 'tax' }),
  defaultCOGSAccount: one(chartOfAccounts, { fields: [accountingSettings.defaultCOGSAccountId], references: [chartOfAccounts.id], relationName: 'cogs' }),
  defaultRoundOffAccount: one(chartOfAccounts, { fields: [accountingSettings.defaultRoundOffAccountId], references: [chartOfAccounts.id], relationName: 'roundOff' }),
  defaultStockAccount: one(chartOfAccounts, { fields: [accountingSettings.defaultStockAccountId], references: [chartOfAccounts.id], relationName: 'stock' }),
  defaultWriteOffAccount: one(chartOfAccounts, { fields: [accountingSettings.defaultWriteOffAccountId], references: [chartOfAccounts.id], relationName: 'writeOff' }),
  defaultAdvanceReceivedAccount: one(chartOfAccounts, { fields: [accountingSettings.defaultAdvanceReceivedAccountId], references: [chartOfAccounts.id], relationName: 'advanceReceived' }),
  defaultAdvancePaidAccount: one(chartOfAccounts, { fields: [accountingSettings.defaultAdvancePaidAccountId], references: [chartOfAccounts.id], relationName: 'advancePaid' }),
  currentFiscalYear: one(fiscalYears, { fields: [accountingSettings.currentFiscalYearId], references: [fiscalYears.id] }),
  defaultSalaryPayableAccount: one(chartOfAccounts, { fields: [accountingSettings.defaultSalaryPayableAccountId], references: [chartOfAccounts.id], relationName: 'salaryPayable' }),
  defaultStatutoryPayableAccount: one(chartOfAccounts, { fields: [accountingSettings.defaultStatutoryPayableAccountId], references: [chartOfAccounts.id], relationName: 'statutoryPayable' }),
  defaultSalaryExpenseAccount: one(chartOfAccounts, { fields: [accountingSettings.defaultSalaryExpenseAccountId], references: [chartOfAccounts.id], relationName: 'salaryExpense' }),
  defaultEmployerContributionAccount: one(chartOfAccounts, { fields: [accountingSettings.defaultEmployerContributionAccountId], references: [chartOfAccounts.id], relationName: 'employerContribution' }),
  defaultEmployeeAdvanceAccount: one(chartOfAccounts, { fields: [accountingSettings.defaultEmployeeAdvanceAccountId], references: [chartOfAccounts.id], relationName: 'employeeAdvance' }),
  defaultGiftCardLiabilityAccount: one(chartOfAccounts, { fields: [accountingSettings.defaultGiftCardLiabilityAccountId], references: [chartOfAccounts.id], relationName: 'giftCardLiability' }),
  defaultCashOverShortAccount: one(chartOfAccounts, { fields: [accountingSettings.defaultCashOverShortAccountId], references: [chartOfAccounts.id], relationName: 'cashOverShort' }),
  defaultTaxTemplate: one(taxTemplates, { fields: [accountingSettings.defaultTaxTemplateId], references: [taxTemplates.id], relationName: 'defaultSalesTaxTemplate' }),
  defaultPurchaseTaxTemplate: one(taxTemplates, { fields: [accountingSettings.defaultPurchaseTaxTemplateId], references: [taxTemplates.id], relationName: 'defaultPurchaseTaxTemplate' }),
}))

// Journal Entries
export const journalEntries = pgTable('journal_entries', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  entryNumber: varchar('entry_number', { length: 50 }).notNull(),
  entryType: journalEntryTypeEnum('entry_type').notNull().default('journal'),
  postingDate: date('posting_date').notNull(),
  totalDebit: decimal('total_debit', { precision: 16, scale: 3 }).notNull().default('0'),
  totalCredit: decimal('total_credit', { precision: 16, scale: 3 }).notNull().default('0'),
  status: journalEntryStatusEnum('status').notNull().default('draft'),
  remarks: text('remarks'),
  fiscalYearId: uuid('fiscal_year_id').references(() => fiscalYears.id),
  cancelledAt: timestamp('cancelled_at'),
  cancelledBy: uuid('cancelled_by'),
  cancellationReason: text('cancellation_reason'),
  submittedAt: timestamp('submitted_at'),
  submittedBy: uuid('submitted_by'),
  createdBy: uuid('created_by').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_journal_entries_status').on(table.status),
  index('idx_journal_entries_tenant').on(table.tenantId, table.createdAt.desc().nullsFirst()),
  index('idx_journal_entries_tenant_status').on(table.tenantId, table.status),
])

export const journalEntriesRelations = relations(journalEntries, ({ one, many }) => ({
  tenant: one(tenants, { fields: [journalEntries.tenantId], references: [tenants.id] }),
  fiscalYear: one(fiscalYears, { fields: [journalEntries.fiscalYearId], references: [fiscalYears.id] }),
  items: many(journalEntryItems),
}))

// Journal Entry Items (line items for each journal entry)
export const journalEntryItems = pgTable('journal_entry_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  journalEntryId: uuid('journal_entry_id').notNull().references(() => journalEntries.id, { onDelete: 'cascade' }),
  accountId: uuid('account_id').notNull().references(() => chartOfAccounts.id),
  debit: decimal('debit', { precision: 16, scale: 3 }).notNull().default('0'),
  credit: decimal('credit', { precision: 16, scale: 3 }).notNull().default('0'),
  partyType: partyTypeEnum('party_type'),
  partyId: uuid('party_id'),
  costCenterId: uuid('cost_center_id').references(() => costCenters.id),
  remarks: text('remarks'),
}, (table) => [
  index('idx_journal_entry_items_tenant_id').on(table.tenantId),
])

export const journalEntryItemsRelations = relations(journalEntryItems, ({ one }) => ({
  tenant: one(tenants, { fields: [journalEntryItems.tenantId], references: [tenants.id] }),
  journalEntry: one(journalEntries, { fields: [journalEntryItems.journalEntryId], references: [journalEntries.id] }),
  account: one(chartOfAccounts, { fields: [journalEntryItems.accountId], references: [chartOfAccounts.id] }),
}))

// Recurring Journal Templates
export const recurringJournalTemplates = pgTable('recurring_journal_templates', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  name: varchar('name', { length: 255 }).notNull(),
  isActive: boolean('is_active').notNull().default(true),
  entryType: varchar('entry_type', { length: 50 }).notNull().default('journal'),
  remarks: text('remarks'),
  recurrencePattern: varchar('recurrence_pattern', { length: 20 }).notNull().default('monthly'),
  startDate: varchar('start_date', { length: 10 }).notNull(),
  endDate: varchar('end_date', { length: 10 }),
  nextRunDate: varchar('next_run_date', { length: 10 }),
  items: jsonb('items').notNull().default([]),
  lastGeneratedAt: timestamp('last_generated_at', { withTimezone: true }),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

export const recurringJournalTemplatesRelations = relations(recurringJournalTemplates, ({ one }) => ({
  tenant: one(tenants, { fields: [recurringJournalTemplates.tenantId], references: [tenants.id] }),
  creator: one(users, { fields: [recurringJournalTemplates.createdBy], references: [users.id] }),
}))

// Payment Allocations (links payments to invoices for AR/AP)
export const paymentAllocations = pgTable('payment_allocations', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  paymentId: uuid('payment_id').notNull(),
  paymentType: varchar('payment_type', { length: 50 }).notNull(), // 'sale_payment','purchase_payment'
  invoiceId: uuid('invoice_id').notNull(),
  invoiceType: varchar('invoice_type', { length: 50 }).notNull(), // 'sale','purchase'
  allocatedAmount: decimal('allocated_amount', { precision: 16, scale: 3 }).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

export const paymentAllocationsRelations = relations(paymentAllocations, ({ one }) => ({
  tenant: one(tenants, { fields: [paymentAllocations.tenantId], references: [tenants.id] }),
}))

// Cost Centers (hierarchical)
export const costCenters = pgTable('cost_centers', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  name: varchar('name', { length: 255 }).notNull(),
  parentId: uuid('parent_id'), // self-reference
  isGroup: boolean('is_group').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

export const costCentersRelations = relations(costCenters, ({ one, many }) => ({
  tenant: one(tenants, { fields: [costCenters.tenantId], references: [tenants.id] }),
  parent: one(costCenters, { fields: [costCenters.parentId], references: [costCenters.id], relationName: 'parentChild' }),
  children: many(costCenters, { relationName: 'parentChild' }),
}))

// ==================== PHASE 4: Bank Accounts + Reconciliation ====================

export const bankAccounts = pgTable('bank_accounts', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  accountName: varchar('account_name', { length: 255 }).notNull(),
  bankName: varchar('bank_name', { length: 255 }),
  accountNumber: varchar('account_number', { length: 100 }),
  branchCode: varchar('branch_code', { length: 50 }),
  iban: varchar('iban', { length: 50 }),
  swiftCode: varchar('swift_code', { length: 20 }),
  accountId: uuid('account_id').references(() => chartOfAccounts.id), // links to CoA bank ledger
  isDefault: boolean('is_default').notNull().default(false),
  currentBalance: decimal('current_balance', { precision: 16, scale: 3 }).notNull().default('0'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_bank_accounts_tenant').on(table.tenantId),
])

export const bankAccountsRelations = relations(bankAccounts, ({ one, many }) => ({
  tenant: one(tenants, { fields: [bankAccounts.tenantId], references: [tenants.id] }),
  coaAccount: one(chartOfAccounts, { fields: [bankAccounts.accountId], references: [chartOfAccounts.id] }),
  transactions: many(bankTransactions),
}))

export const bankTransactions = pgTable('bank_transactions', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  bankAccountId: uuid('bank_account_id').notNull().references(() => bankAccounts.id),
  transactionDate: date('transaction_date').notNull(),
  description: text('description'),
  referenceNumber: varchar('reference_number', { length: 255 }),
  debit: decimal('debit', { precision: 16, scale: 3 }).notNull().default('0'),
  credit: decimal('credit', { precision: 16, scale: 3 }).notNull().default('0'),
  status: bankTransactionStatusEnum('status').notNull().default('unmatched'),
  matchedVoucherType: varchar('matched_voucher_type', { length: 50 }),
  matchedVoucherId: uuid('matched_voucher_id'),
  importBatch: varchar('import_batch', { length: 100 }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('idx_bank_transactions_bank_account').on(table.bankAccountId),
  index('idx_bank_transactions_date').on(table.tenantId, table.transactionDate),
  index('idx_bank_transactions_status').on(table.tenantId, table.status),
  index('idx_bank_transactions_tenant').on(table.tenantId),
])

export const bankTransactionsRelations = relations(bankTransactions, ({ one }) => ({
  tenant: one(tenants, { fields: [bankTransactions.tenantId], references: [tenants.id] }),
  bankAccount: one(bankAccounts, { fields: [bankTransactions.bankAccountId], references: [bankAccounts.id] }),
}))

// ==================== PHASE 5: Budgets + Tax Templates ====================

export const budgets = pgTable('budgets', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  name: varchar('name', { length: 255 }).notNull(),
  fiscalYearId: uuid('fiscal_year_id').references(() => fiscalYears.id),
  costCenterId: uuid('cost_center_id').references(() => costCenters.id),
  status: budgetStatusEnum('status').notNull().default('draft'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_budgets_fiscal_year').on(table.fiscalYearId),
  index('idx_budgets_tenant').on(table.tenantId),
])

export const budgetsRelations = relations(budgets, ({ one, many }) => ({
  tenant: one(tenants, { fields: [budgets.tenantId], references: [tenants.id] }),
  fiscalYear: one(fiscalYears, { fields: [budgets.fiscalYearId], references: [fiscalYears.id] }),
  costCenter: one(costCenters, { fields: [budgets.costCenterId], references: [costCenters.id] }),
  items: many(budgetItems),
}))

export const budgetItems = pgTable('budget_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  budgetId: uuid('budget_id').notNull().references(() => budgets.id, { onDelete: 'cascade' }),
  accountId: uuid('account_id').notNull().references(() => chartOfAccounts.id),
  monthlyAmount: decimal('monthly_amount', { precision: 16, scale: 3 }).notNull().default('0'),
  annualAmount: decimal('annual_amount', { precision: 16, scale: 3 }).notNull().default('0'),
  controlAction: budgetControlActionEnum('control_action').notNull().default('warn'),
}, (table) => [
  index('idx_budget_items_budget').on(table.budgetId),
  index('idx_budget_items_tenant_id').on(table.tenantId),
])

export const budgetItemsRelations = relations(budgetItems, ({ one }) => ({
  tenant: one(tenants, { fields: [budgetItems.tenantId], references: [tenants.id] }),
  budget: one(budgets, { fields: [budgetItems.budgetId], references: [budgets.id] }),
  account: one(chartOfAccounts, { fields: [budgetItems.accountId], references: [chartOfAccounts.id] }),
}))

export const taxTemplates = pgTable('tax_templates', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  name: varchar('name', { length: 255 }).notNull(),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_tax_templates_tenant').on(table.tenantId),
])

export const taxTemplatesRelations = relations(taxTemplates, ({ one, many }) => ({
  tenant: one(tenants, { fields: [taxTemplates.tenantId], references: [tenants.id] }),
  items: many(taxTemplateItems),
}))

export const taxTemplateItems = pgTable('tax_template_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  taxTemplateId: uuid('tax_template_id').notNull().references(() => taxTemplates.id, { onDelete: 'cascade' }),
  taxName: varchar('tax_name', { length: 100 }).notNull(),
  rate: decimal('rate', { precision: 5, scale: 2 }).notNull(),
  accountId: uuid('account_id').references(() => chartOfAccounts.id),
  includedInPrice: boolean('included_in_price').notNull().default(false),
}, (table) => [
  index('idx_tax_template_items_template').on(table.taxTemplateId),
  index('idx_tax_template_items_tenant_id').on(table.tenantId),
])

export const taxTemplateItemsRelations = relations(taxTemplateItems, ({ one }) => ({
  tenant: one(tenants, { fields: [taxTemplateItems.tenantId], references: [tenants.id] }),
  taxTemplate: one(taxTemplates, { fields: [taxTemplateItems.taxTemplateId], references: [taxTemplates.id] }),
  account: one(chartOfAccounts, { fields: [taxTemplateItems.tenantId, taxTemplateItems.accountId], references: [chartOfAccounts.tenantId, chartOfAccounts.id] }),
}))

// ==================== PHASE 6: Period Closing ====================

export const periodClosingVouchers = pgTable('period_closing_vouchers', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  fiscalYearId: uuid('fiscal_year_id').notNull().references(() => fiscalYears.id),
  closingDate: date('closing_date').notNull(),
  closingAccountId: uuid('closing_account_id').notNull().references(() => chartOfAccounts.id), // e.g. Retained Earnings
  netProfitLoss: decimal('net_profit_loss', { precision: 16, scale: 3 }).notNull().default('0'),
  status: periodClosingStatusEnum('status').notNull().default('draft'),
  submittedAt: timestamp('submitted_at'),
  submittedBy: uuid('submitted_by'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('idx_period_closing_fiscal_year').on(table.fiscalYearId),
  index('idx_period_closing_tenant').on(table.tenantId),
])

export const periodClosingVouchersRelations = relations(periodClosingVouchers, ({ one }) => ({
  tenant: one(tenants, { fields: [periodClosingVouchers.tenantId], references: [tenants.id] }),
  fiscalYear: one(fiscalYears, { fields: [periodClosingVouchers.fiscalYearId], references: [fiscalYears.id] }),
  closingAccount: one(chartOfAccounts, { fields: [periodClosingVouchers.closingAccountId], references: [chartOfAccounts.id] }),
}))

// ==================== PAYMENT MODULE ====================

// Enums for payment module
export const modeOfPaymentTypeEnum = pgEnum('mode_of_payment_type', ['cash', 'bank', 'general'])
export const dueDateBasedOnEnum = pgEnum('due_date_based_on', ['days_after_invoice', 'days_after_month_end', 'months_after_month_end'])
export const paymentScheduleStatusEnum = pgEnum('payment_schedule_status', ['unpaid', 'partly_paid', 'paid', 'overdue'])
export const paymentEntryTypeEnum = pgEnum('payment_entry_type', ['receive', 'pay', 'internal_transfer'])
export const paymentEntryStatusEnum = pgEnum('payment_entry_status', ['draft', 'submitted', 'cancelled'])
export const paymentEntryPartyTypeEnum = pgEnum('payment_entry_party_type', ['customer', 'supplier'])
export const paymentLedgerAccountTypeEnum = pgEnum('payment_ledger_account_type', ['receivable', 'payable'])
export const paymentRequestTypeEnum = pgEnum('payment_request_type', ['inward', 'outward'])
export const paymentRequestStatusEnum = pgEnum('payment_request_status', ['draft', 'requested', 'paid', 'cancelled'])
export const dunningStatusEnum = pgEnum('dunning_status', ['draft', 'unresolved', 'resolved', 'cancelled'])

// Phase 1: Modes of Payment
export const modesOfPayment = pgTable('modes_of_payment', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  name: varchar('name', { length: 100 }).notNull(),
  type: modeOfPaymentTypeEnum('type').notNull().default('general'),
  methodKey: varchar('method_key', { length: 30 }), // Maps to POS payment method strings: 'cash', 'card', 'bank_transfer', etc.
  defaultAccountId: uuid('default_account_id').references(() => chartOfAccounts.id),
  isEnabled: boolean('is_enabled').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_modes_of_payment_tenant').on(table.tenantId),
  uniqueIndex('idx_modes_of_payment_tenant_method_key').on(table.tenantId, table.methodKey).where(sql`${table.methodKey} IS NOT NULL`),
])

export const modesOfPaymentRelations = relations(modesOfPayment, ({ one }) => ({
  tenant: one(tenants, { fields: [modesOfPayment.tenantId], references: [tenants.id] }),
  defaultAccount: one(chartOfAccounts, { fields: [modesOfPayment.defaultAccountId], references: [chartOfAccounts.id] }),
}))

// Phase 2: Payment Terms
export const paymentTerms = pgTable('payment_terms', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  name: varchar('name', { length: 100 }).notNull(),
  invoicePortion: decimal('invoice_portion', { precision: 5, scale: 2 }).notNull(), // percentage e.g. 100, 50
  dueDateBasedOn: dueDateBasedOnEnum('due_date_based_on').notNull().default('days_after_invoice'),
  creditDays: integer('credit_days').notNull().default(0),
  discountType: varchar('discount_type', { length: 20 }), // 'percentage' | 'amount' | null
  discount: decimal('discount', { precision: 14, scale: 3 }),
  discountValidityDays: integer('discount_validity_days'),
  description: text('description'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('idx_payment_terms_tenant').on(table.tenantId),
])

export const paymentTermsRelations = relations(paymentTerms, ({ one }) => ({
  tenant: one(tenants, { fields: [paymentTerms.tenantId], references: [tenants.id] }),
}))

export const paymentTermsTemplates = pgTable('payment_terms_templates', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  name: varchar('name', { length: 100 }).notNull(),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('idx_payment_terms_templates_tenant').on(table.tenantId),
])

export const paymentTermsTemplatesRelations = relations(paymentTermsTemplates, ({ one, many }) => ({
  tenant: one(tenants, { fields: [paymentTermsTemplates.tenantId], references: [tenants.id] }),
  items: many(paymentTermsTemplateItems),
}))

export const paymentTermsTemplateItems = pgTable('payment_terms_template_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  templateId: uuid('template_id').notNull().references(() => paymentTermsTemplates.id, { onDelete: 'cascade' }),
  paymentTermId: uuid('payment_term_id').notNull().references(() => paymentTerms.id),
  sortOrder: integer('sort_order').notNull().default(0),
}, (table) => [
  index('idx_payment_terms_template_items_tenant_id').on(table.tenantId),
])

export const paymentTermsTemplateItemsRelations = relations(paymentTermsTemplateItems, ({ one }) => ({
  tenant: one(tenants, { fields: [paymentTermsTemplateItems.tenantId], references: [tenants.id] }),
  template: one(paymentTermsTemplates, { fields: [paymentTermsTemplateItems.templateId], references: [paymentTermsTemplates.id] }),
  paymentTerm: one(paymentTerms, { fields: [paymentTermsTemplateItems.paymentTermId], references: [paymentTerms.id] }),
}))

export const paymentSchedules = pgTable('payment_schedules', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  invoiceType: varchar('invoice_type', { length: 20 }).notNull(), // 'sale' | 'purchase'
  invoiceId: uuid('invoice_id').notNull(),
  paymentTermId: uuid('payment_term_id').references(() => paymentTerms.id),
  dueDate: date('due_date').notNull(),
  invoicePortion: decimal('invoice_portion', { precision: 5, scale: 2 }).notNull(),
  paymentAmount: decimal('payment_amount', { precision: 16, scale: 3 }).notNull(),
  paidAmount: decimal('paid_amount', { precision: 16, scale: 3 }).notNull().default('0'),
  outstanding: decimal('outstanding', { precision: 16, scale: 3 }).notNull(),
  discountType: varchar('discount_type', { length: 20 }),
  discount: decimal('discount', { precision: 14, scale: 3 }),
  discountDate: date('discount_date'),
  status: paymentScheduleStatusEnum('status').notNull().default('unpaid'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('idx_payment_schedules_invoice').on(table.invoiceType, table.invoiceId),
  index('idx_payment_schedules_tenant').on(table.tenantId),
])

export const paymentSchedulesRelations = relations(paymentSchedules, ({ one }) => ({
  tenant: one(tenants, { fields: [paymentSchedules.tenantId], references: [tenants.id] }),
  paymentTerm: one(paymentTerms, { fields: [paymentSchedules.paymentTermId], references: [paymentTerms.id] }),
}))

// Phase 3: Payment Entries
export const paymentEntries = pgTable('payment_entries', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  entryNumber: varchar('entry_number', { length: 50 }).notNull(),
  paymentType: paymentEntryTypeEnum('payment_type').notNull(),
  postingDate: date('posting_date').notNull(),
  partyType: paymentEntryPartyTypeEnum('party_type'),
  partyId: uuid('party_id'),
  partyName: varchar('party_name', { length: 255 }),

  // Account fields
  paidFromAccountId: uuid('paid_from_account_id').references(() => chartOfAccounts.id),
  paidToAccountId: uuid('paid_to_account_id').references(() => chartOfAccounts.id),
  modeOfPaymentId: uuid('mode_of_payment_id').references(() => modesOfPayment.id),

  // Amount fields
  paidAmount: decimal('paid_amount', { precision: 16, scale: 3 }).notNull().default('0'),
  receivedAmount: decimal('received_amount', { precision: 16, scale: 3 }).notNull().default('0'),
  totalAllocatedAmount: decimal('total_allocated_amount', { precision: 16, scale: 3 }).notNull().default('0'),
  unallocatedAmount: decimal('unallocated_amount', { precision: 16, scale: 3 }).notNull().default('0'),
  writeOffAmount: decimal('write_off_amount', { precision: 16, scale: 3 }).notNull().default('0'),

  // Reference fields
  referenceNo: varchar('reference_no', { length: 255 }),
  referenceDate: date('reference_date'),
  bankAccountId: uuid('bank_account_id').references(() => bankAccounts.id),
  clearanceDate: date('clearance_date'),

  // Status
  status: paymentEntryStatusEnum('status').notNull().default('draft'),
  remarks: text('remarks'),

  // Audit
  submittedAt: timestamp('submitted_at'),
  submittedBy: uuid('submitted_by'),
  cancelledAt: timestamp('cancelled_at'),
  cancelledBy: uuid('cancelled_by'),
  cancellationReason: text('cancellation_reason'),
  createdBy: uuid('created_by').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_payment_entries_party').on(table.partyType, table.partyId),
  index('idx_payment_entries_posting_date').on(table.postingDate),
  index('idx_payment_entries_status').on(table.status),
  index('idx_payment_entries_tenant').on(table.tenantId),
  index('idx_payment_entries_tenant_status').on(table.tenantId, table.status),
])

export const paymentEntriesRelations = relations(paymentEntries, ({ one, many }) => ({
  tenant: one(tenants, { fields: [paymentEntries.tenantId], references: [tenants.id] }),
  paidFromAccount: one(chartOfAccounts, { fields: [paymentEntries.paidFromAccountId], references: [chartOfAccounts.id], relationName: 'paidFrom' }),
  paidToAccount: one(chartOfAccounts, { fields: [paymentEntries.paidToAccountId], references: [chartOfAccounts.id], relationName: 'paidTo' }),
  modeOfPayment: one(modesOfPayment, { fields: [paymentEntries.modeOfPaymentId], references: [modesOfPayment.id] }),
  bankAccount: one(bankAccounts, { fields: [paymentEntries.bankAccountId], references: [bankAccounts.id] }),
  references: many(paymentEntryReferences),
  deductions: many(paymentEntryDeductions),
}))

export const paymentEntryReferences = pgTable('payment_entry_references', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  paymentEntryId: uuid('payment_entry_id').references(() => paymentEntries.id, { onDelete: 'cascade' }),
  sourceJeItemId: uuid('source_je_item_id').references(() => journalEntryItems.id),
  referenceType: varchar('reference_type', { length: 50 }).notNull(), // 'sale' | 'purchase' | 'journal_entry'
  referenceId: uuid('reference_id').notNull(),
  referenceNumber: varchar('reference_number', { length: 100 }),
  totalAmount: decimal('total_amount', { precision: 16, scale: 3 }).notNull(),
  outstandingAmount: decimal('outstanding_amount', { precision: 16, scale: 3 }).notNull(),
  allocatedAmount: decimal('allocated_amount', { precision: 16, scale: 3 }).notNull(),
  paymentScheduleId: uuid('payment_schedule_id').references(() => paymentSchedules.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('idx_payment_entry_references_tenant_id').on(table.tenantId),
])

export const paymentEntryReferencesRelations = relations(paymentEntryReferences, ({ one }) => ({
  tenant: one(tenants, { fields: [paymentEntryReferences.tenantId], references: [tenants.id] }),
  paymentEntry: one(paymentEntries, { fields: [paymentEntryReferences.paymentEntryId], references: [paymentEntries.id] }),
  sourceJeItem: one(journalEntryItems, { fields: [paymentEntryReferences.sourceJeItemId], references: [journalEntryItems.id] }),
  paymentSchedule: one(paymentSchedules, { fields: [paymentEntryReferences.paymentScheduleId], references: [paymentSchedules.id] }),
}))

export const paymentEntryDeductions = pgTable('payment_entry_deductions', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  paymentEntryId: uuid('payment_entry_id').notNull().references(() => paymentEntries.id, { onDelete: 'cascade' }),
  accountId: uuid('account_id').notNull().references(() => chartOfAccounts.id),
  costCenterId: uuid('cost_center_id').references(() => costCenters.id),
  amount: decimal('amount', { precision: 16, scale: 3 }).notNull(),
  description: text('description'),
}, (table) => [
  index('idx_payment_entry_deductions_tenant_id').on(table.tenantId),
])

export const paymentEntryDeductionsRelations = relations(paymentEntryDeductions, ({ one }) => ({
  tenant: one(tenants, { fields: [paymentEntryDeductions.tenantId], references: [tenants.id] }),
  paymentEntry: one(paymentEntries, { fields: [paymentEntryDeductions.paymentEntryId], references: [paymentEntries.id] }),
  account: one(chartOfAccounts, { fields: [paymentEntryDeductions.accountId], references: [chartOfAccounts.id] }),
  costCenter: one(costCenters, { fields: [paymentEntryDeductions.costCenterId], references: [costCenters.id] }),
}))

// Phase 7: Payment Ledger
export const paymentLedger = pgTable('payment_ledger', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  postingDate: date('posting_date').notNull(),
  accountType: paymentLedgerAccountTypeEnum('account_type').notNull(),
  accountId: uuid('account_id').notNull().references(() => chartOfAccounts.id),
  partyType: paymentEntryPartyTypeEnum('party_type').notNull(),
  partyId: uuid('party_id').notNull(),
  voucherType: varchar('voucher_type', { length: 50 }).notNull(), // 'sale','purchase','payment_entry','journal_entry'
  voucherId: uuid('voucher_id').notNull(),
  againstVoucherType: varchar('against_voucher_type', { length: 50 }),
  againstVoucherId: uuid('against_voucher_id'),
  amount: decimal('amount', { precision: 16, scale: 3 }).notNull(), // positive = increases outstanding, negative = reduces
  dueDate: date('due_date'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('idx_payment_ledger_against').on(table.againstVoucherType, table.againstVoucherId),
  index('idx_payment_ledger_party').on(table.partyType, table.partyId),
  index('idx_payment_ledger_tenant').on(table.tenantId),
  index('idx_payment_ledger_voucher').on(table.voucherType, table.voucherId),
])

export const paymentLedgerRelations = relations(paymentLedger, ({ one }) => ({
  tenant: one(tenants, { fields: [paymentLedger.tenantId], references: [tenants.id] }),
  account: one(chartOfAccounts, { fields: [paymentLedger.accountId], references: [chartOfAccounts.id] }),
}))

// Phase 8: Payment Requests
export const paymentRequests = pgTable('payment_requests', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  requestNumber: varchar('request_number', { length: 50 }).notNull(),
  requestType: paymentRequestTypeEnum('request_type').notNull(),
  referenceType: varchar('reference_type', { length: 50 }).notNull(), // 'sale' | 'purchase'
  referenceId: uuid('reference_id').notNull(),
  partyType: paymentEntryPartyTypeEnum('party_type').notNull(),
  partyId: uuid('party_id').notNull(),
  amount: decimal('amount', { precision: 16, scale: 3 }).notNull(),
  currency: varchar('currency', { length: 3 }).notNull().default('KWD'),
  emailTo: varchar('email_to', { length: 255 }),
  subject: varchar('subject', { length: 255 }),
  message: text('message'),
  paymentUrl: text('payment_url'),
  status: paymentRequestStatusEnum('status').notNull().default('draft'),
  modeOfPaymentId: uuid('mode_of_payment_id').references(() => modesOfPayment.id),
  paidAt: timestamp('paid_at'),
  paymentEntryId: uuid('payment_entry_id').references(() => paymentEntries.id),
  createdBy: uuid('created_by').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_payment_requests_tenant').on(table.tenantId),
])

export const paymentRequestsRelations = relations(paymentRequests, ({ one }) => ({
  tenant: one(tenants, { fields: [paymentRequests.tenantId], references: [tenants.id] }),
  modeOfPayment: one(modesOfPayment, { fields: [paymentRequests.modeOfPaymentId], references: [modesOfPayment.id] }),
  paymentEntry: one(paymentEntries, { fields: [paymentRequests.paymentEntryId], references: [paymentEntries.id] }),
}))

// Phase 9: Dunning
export const dunningTypes = pgTable('dunning_types', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  name: varchar('name', { length: 100 }).notNull(),
  startDay: integer('start_day').notNull(),
  endDay: integer('end_day').notNull(),
  dunningFee: decimal('dunning_fee', { precision: 14, scale: 3 }).notNull().default('0'),
  interestRate: decimal('interest_rate', { precision: 5, scale: 2 }).notNull().default('0'),
  bodyText: text('body_text'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('idx_dunning_types_tenant').on(table.tenantId),
])

export const dunningTypesRelations = relations(dunningTypes, ({ one }) => ({
  tenant: one(tenants, { fields: [dunningTypes.tenantId], references: [tenants.id] }),
}))

export const dunnings = pgTable('dunnings', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  dunningNumber: varchar('dunning_number', { length: 50 }).notNull(),
  dunningTypeId: uuid('dunning_type_id').notNull().references(() => dunningTypes.id),
  customerId: uuid('customer_id').notNull().references(() => customers.id),
  saleId: uuid('sale_id').notNull().references(() => sales.id),
  outstandingAmount: decimal('outstanding_amount', { precision: 16, scale: 3 }).notNull(),
  dunningFee: decimal('dunning_fee', { precision: 14, scale: 3 }).notNull().default('0'),
  dunningInterest: decimal('dunning_interest', { precision: 14, scale: 3 }).notNull().default('0'),
  grandTotal: decimal('grand_total', { precision: 16, scale: 3 }).notNull(),
  status: dunningStatusEnum('status').notNull().default('draft'),
  sentAt: timestamp('sent_at'),
  resolvedAt: timestamp('resolved_at'),
  createdBy: uuid('created_by').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('idx_dunnings_customer').on(table.customerId),
  index('idx_dunnings_tenant').on(table.tenantId),
])

export const dunningsRelations = relations(dunnings, ({ one }) => ({
  tenant: one(tenants, { fields: [dunnings.tenantId], references: [tenants.id] }),
  dunningType: one(dunningTypes, { fields: [dunnings.dunningTypeId], references: [dunningTypes.id] }),
  customer: one(customers, { fields: [dunnings.customerId], references: [customers.id] }),
  sale: one(sales, { fields: [dunnings.saleId], references: [sales.id] }),
}))

// ==================== CANCELLATION REASONS ====================

export const cancellationReasons = pgTable('cancellation_reasons', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  documentType: varchar('document_type', { length: 30 }).notNull(),
  // Values: 'purchase_order', 'purchase_invoice', 'sales_order',
  //         'sales_invoice', 'estimate', 'work_order'
  reason: text('reason').notNull(),
  isActive: boolean('is_active').notNull().default(true),
  sortOrder: integer('sort_order').default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('idx_cancellation_reasons_tenant_doctype').on(table.tenantId, table.documentType),
])

// ==================== EMAIL VERIFICATION ====================

// Email verification OTPs (global, no RLS)
export const emailVerificationOtps = pgTable('email_verification_otps', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: varchar('email', { length: 255 }).notNull(),
  otpHash: text('otp_hash').notNull(),
  type: varchar('type', { length: 20 }).notNull().default('registration'), // 'registration' | 'password_reset'
  attempts: integer('attempts').notNull().default(0),
  expiresAt: timestamp('expires_at').notNull(),
  verifiedAt: timestamp('verified_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('idx_email_verification_otps_email_type').on(table.email, table.type),
  index('idx_email_verification_otps_expires_at').on(table.expiresAt),
])

// ==================== AI INTELLIGENCE ====================

// AI error log levels
export const aiLogLevelEnum = pgEnum('ai_log_level', ['error', 'warning', 'info'])

// AI alert types
export const aiAlertTypeEnum = pgEnum('ai_alert_type', ['anomaly', 'insight', 'error', 'suggestion'])
export const aiAlertSeverityEnum = pgEnum('ai_alert_severity', ['low', 'medium', 'high', 'critical'])

// Centralized error logging with AI analysis
export const aiErrorLogs = pgTable('ai_error_logs', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').references(() => tenants.id), // nullable — some errors are system-wide
  level: aiLogLevelEnum('level').notNull().default('error'),
  source: varchar('source', { length: 255 }).notNull(), // API route path or component name
  message: text('message').notNull(),
  stack: text('stack'),
  context: jsonb('context'), // { userId, method, path, body, params }
  aiAnalysis: text('ai_analysis'), // AI-generated explanation (filled async)
  aiSuggestion: text('ai_suggestion'), // AI-generated fix suggestion
  groupHash: varchar('group_hash', { length: 64 }), // hash for grouping similar errors
  resolvedAt: timestamp('resolved_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  // Error logging enhancements
  reportedByUserId: uuid('reported_by_user_id').references(() => users.id), // who reported (user bug reports)
  userDescription: text('user_description'), // user's bug description
  reportedUrl: text('reported_url'), // URL where error occurred
  errorSource: varchar('error_source', { length: 20 }).default('system'), // 'system' | 'user_report' | 'frontend'
  resolutionStatus: varchar('resolution_status', { length: 20 }).default('open'), // 'open' | 'investigating' | 'resolved' | 'wont_fix'
  resolutionNotes: text('resolution_notes'), // admin notes on resolution
  errorFingerprint: varchar('error_fingerprint', { length: 64 }), // hash for dedup (message + first stack frame)
  occurrenceCount: integer('occurrence_count').default(1), // count of duplicate errors
  lastOccurredAt: timestamp('last_occurred_at'), // when this error last occurred
  userAgent: text('user_agent'), // browser/client info
  browserInfo: jsonb('browser_info'), // structured browser data for frontend errors
}, (table) => [
  index('ai_error_logs_created_at_idx').on(table.createdAt.desc().nullsFirst()),
  index('ai_error_logs_group_hash_idx').on(table.groupHash),
  index('ai_error_logs_level_idx').on(table.level),
  index('ai_error_logs_tenant_idx').on(table.tenantId),
  index('idx_ai_error_logs_created_at').on(table.createdAt),
  index('idx_ai_error_logs_error_source').on(table.errorSource),
  index('idx_ai_error_logs_fingerprint').on(table.errorFingerprint),
  index('idx_ai_error_logs_reported_by').on(table.reportedByUserId),
  index('idx_ai_error_logs_resolution').on(table.resolutionStatus),
  index('idx_ai_error_logs_tenant_id').on(table.tenantId),
])

export const aiErrorLogsRelations = relations(aiErrorLogs, ({ one }) => ({
  tenant: one(tenants, { fields: [aiErrorLogs.tenantId], references: [tenants.id] }),
  reportedBy: one(users, { fields: [aiErrorLogs.reportedByUserId], references: [users.id] }),
}))

// AI alerts for anomalies, insights, and suggestions
export const aiAlerts = pgTable('ai_alerts', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  type: aiAlertTypeEnum('type').notNull(),
  severity: aiAlertSeverityEnum('severity').notNull().default('medium'),
  title: varchar('title', { length: 255 }).notNull(),
  message: text('message').notNull(),
  entityType: varchar('entity_type', { length: 50 }), // sale, work_order, item, etc.
  entityId: uuid('entity_id'),
  metadata: jsonb('metadata'),
  readAt: timestamp('read_at'),
  dismissedAt: timestamp('dismissed_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('ai_alerts_created_at_idx').on(table.createdAt.desc().nullsFirst()),
  index('ai_alerts_tenant_idx').on(table.tenantId),
  index('ai_alerts_type_idx').on(table.type),
  index('ai_alerts_unread_idx').on(table.tenantId, table.readAt).where(sql`${table.readAt} IS NULL`),
  index('idx_ai_alerts_tenant_id').on(table.tenantId),
])

export const aiAlertsRelations = relations(aiAlerts, ({ one }) => ({
  tenant: one(tenants, { fields: [aiAlerts.tenantId], references: [tenants.id] }),
}))

// ==================== AI CHAT MESSAGES ====================

export const aiChatMessages = pgTable('ai_chat_messages', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  userId: uuid('user_id').notNull().references(() => users.id),
  role: varchar('role', { length: 20 }).notNull(), // 'user' | 'assistant'
  content: text('content').notNull(),
  toolsUsed: jsonb('tools_used'), // string[] of tool names used
  metadata: jsonb('metadata'), // { page, businessType, etc. }
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('idx_ai_chat_messages_tenant').on(table.tenantId),
  index('idx_ai_chat_messages_user').on(table.userId),
  index('idx_ai_chat_messages_user_created').on(table.userId, table.createdAt.desc().nullsFirst()),
])

export const aiChatMessagesRelations = relations(aiChatMessages, ({ one }) => ({
  tenant: one(tenants, { fields: [aiChatMessages.tenantId], references: [tenants.id] }),
  user: one(users, { fields: [aiChatMessages.userId], references: [users.id] }),
}))

// ==================== LETTER HEADS ====================

export const letterHeadAlignmentEnum = pgEnum('letter_head_alignment', ['left', 'center', 'right'])

export const letterHeads = pgTable('letter_heads', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  name: varchar('name', { length: 100 }).notNull(),
  isDefault: boolean('is_default').notNull().default(false),
  headerHtml: text('header_html'),
  footerHtml: text('footer_html'),
  headerImage: text('header_image'),
  footerImage: text('footer_image'),
  headerHeight: integer('header_height').notNull().default(60),
  footerHeight: integer('footer_height').notNull().default(30),
  alignment: letterHeadAlignmentEnum('alignment').notNull().default('center'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_letter_heads_is_active').on(table.tenantId, table.isActive).where(sql`${table.isActive} = true`),
  index('idx_letter_heads_is_default').on(table.tenantId, table.isDefault).where(sql`${table.isDefault} = true`),
  index('idx_letter_heads_tenant').on(table.tenantId),
])

export const letterHeadsRelations = relations(letterHeads, ({ one }) => ({
  tenant: one(tenants, { fields: [letterHeads.tenantId], references: [tenants.id] }),
}))

// ==================== PRINT TEMPLATES ====================

export const printTemplates = pgTable('print_templates', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  name: varchar('name', { length: 100 }).notNull(),
  documentType: varchar('document_type', { length: 50 }).notNull(),
  letterHeadId: uuid('letter_head_id').references(() => letterHeads.id),
  paperSize: varchar('paper_size', { length: 20 }).notNull().default('a4'),
  orientation: varchar('orientation', { length: 10 }).notNull().default('portrait'),
  margins: jsonb('margins').$type<{ top: number; right: number; bottom: number; left: number }>(),
  showLogo: boolean('show_logo').notNull().default(true),
  showHeader: boolean('show_header').notNull().default(true),
  showFooter: boolean('show_footer').notNull().default(true),
  customCss: text('custom_css'),
  headerFields: jsonb('header_fields').$type<string[]>(),
  bodyFields: jsonb('body_fields').$type<string[]>(),
  footerFields: jsonb('footer_fields').$type<string[]>(),
  isDefault: boolean('is_default').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_print_templates_document_type').on(table.tenantId, table.documentType),
  index('idx_print_templates_is_active').on(table.tenantId, table.isActive).where(sql`${table.isActive} = true`),
  index('idx_print_templates_is_default').on(table.tenantId, table.isDefault).where(sql`${table.isDefault} = true`),
  index('idx_print_templates_letter_head').on(table.letterHeadId),
  index('idx_print_templates_tenant').on(table.tenantId),
])

export const printTemplatesRelations = relations(printTemplates, ({ one }) => ({
  tenant: one(tenants, { fields: [printTemplates.tenantId], references: [tenants.id] }),
  letterHead: one(letterHeads, { fields: [printTemplates.letterHeadId], references: [letterHeads.id] }),
}))

// ==================== LABEL TEMPLATES ====================

export const labelTemplates = pgTable('label_templates', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  name: varchar('name', { length: 100 }).notNull(),
  description: text('description'),
  widthMm: decimal('width_mm', { precision: 6, scale: 2 }).notNull(),
  heightMm: decimal('height_mm', { precision: 6, scale: 2 }).notNull(),
  labelShape: varchar('label_shape', { length: 30 }).default('rectangle').notNull(),
  cornerRadius: real('corner_radius'),
  elements: jsonb('elements').$type<import('@/lib/labels/types').LabelElement[]>().notNull().default([]),
  isDefault: boolean('is_default').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  createdBy: uuid('created_by').references(() => users.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  index('idx_label_templates_tenant').on(table.tenantId),
  index('idx_label_templates_tenant_active').on(table.tenantId, table.isActive),
  index('idx_label_templates_tenant_default').on(table.tenantId, table.isDefault),
])

export const labelTemplatesRelations = relations(labelTemplates, ({ one }) => ({
  tenant: one(tenants, { fields: [labelTemplates.tenantId], references: [tenants.id] }),
  creator: one(users, { fields: [labelTemplates.createdBy], references: [users.id] }),
}))

// ==================== SAVED REPORTS ====================

export const savedReports = pgTable('saved_reports', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  name: varchar('name', { length: 100 }).notNull(),
  reportType: varchar('report_type', { length: 50 }).notNull(),
  filters: jsonb('filters').notNull(),
  columns: jsonb('columns').$type<string[]>(),
  createdBy: uuid('created_by').references(() => users.id),
  isPublic: boolean('is_public').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})

export const savedReportsRelations = relations(savedReports, ({ one }) => ({
  tenant: one(tenants, { fields: [savedReports.tenantId], references: [tenants.id] }),
  creator: one(users, { fields: [savedReports.createdBy], references: [users.id] }),
}))

// ==================== SETUP PROGRESS ====================

export const setupProgress = pgTable('setup_progress', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  stepIndex: integer('step_index').notNull().default(0),
  data: jsonb('data').notNull().default('{}'),
  completedAt: timestamp('completed_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => [
  unique('setup_progress_tenant_id_step_index_key').on(table.tenantId, table.stepIndex),
  index('idx_setup_progress_step_index').on(table.stepIndex),
  index('idx_setup_progress_tenant_id').on(table.tenantId),
])

export const setupProgressRelations = relations(setupProgress, ({ one }) => ({
  tenant: one(tenants, { fields: [setupProgress.tenantId], references: [tenants.id] }),
}))

// ==================== HR & PAYROLL RELATIONS ====================

export const employeeProfilesRelations = relations(employeeProfiles, ({ one, many }) => ({
  tenant: one(tenants, { fields: [employeeProfiles.tenantId], references: [tenants.id] }),
  user: one(users, { fields: [employeeProfiles.userId], references: [users.id] }),
  salaryStructure: one(salaryStructures, { fields: [employeeProfiles.salaryStructureId], references: [salaryStructures.id] }),
  salarySlips: many(salarySlips),
  advances: many(employeeAdvances),
}))

export const salaryComponentsRelations = relations(salaryComponents, ({ one }) => ({
  tenant: one(tenants, { fields: [salaryComponents.tenantId], references: [tenants.id] }),
  expenseAccount: one(chartOfAccounts, { fields: [salaryComponents.expenseAccountId], references: [chartOfAccounts.id], relationName: 'salaryComponentExpense' }),
  payableAccount: one(chartOfAccounts, { fields: [salaryComponents.payableAccountId], references: [chartOfAccounts.id], relationName: 'salaryComponentPayable' }),
}))

export const salaryStructuresRelations = relations(salaryStructures, ({ one, many }) => ({
  tenant: one(tenants, { fields: [salaryStructures.tenantId], references: [tenants.id] }),
  components: many(salaryStructureComponents),
  employees: many(employeeProfiles),
}))

export const salaryStructureComponentsRelations = relations(salaryStructureComponents, ({ one }) => ({
  tenant: one(tenants, { fields: [salaryStructureComponents.tenantId], references: [tenants.id] }),
  structure: one(salaryStructures, { fields: [salaryStructureComponents.structureId], references: [salaryStructures.id] }),
  component: one(salaryComponents, { fields: [salaryStructureComponents.componentId], references: [salaryComponents.id] }),
}))

export const salarySlipsRelations = relations(salarySlips, ({ one, many }) => ({
  tenant: one(tenants, { fields: [salarySlips.tenantId], references: [tenants.id] }),
  employeeProfile: one(employeeProfiles, { fields: [salarySlips.employeeProfileId], references: [employeeProfiles.id] }),
  user: one(users, { fields: [salarySlips.userId], references: [users.id] }),
  components: many(salarySlipComponents),
  recoveryRecords: many(advanceRecoveryRecords),
}))

export const salarySlipComponentsRelations = relations(salarySlipComponents, ({ one }) => ({
  tenant: one(tenants, { fields: [salarySlipComponents.tenantId], references: [tenants.id] }),
  salarySlip: one(salarySlips, { fields: [salarySlipComponents.salarySlipId], references: [salarySlips.id] }),
  component: one(salaryComponents, { fields: [salarySlipComponents.componentId], references: [salaryComponents.id] }),
}))

export const payrollRunsRelations = relations(payrollRuns, ({ one }) => ({
  tenant: one(tenants, { fields: [payrollRuns.tenantId], references: [tenants.id] }),
}))

export const employeeAdvancesRelations = relations(employeeAdvances, ({ one, many }) => ({
  tenant: one(tenants, { fields: [employeeAdvances.tenantId], references: [tenants.id] }),
  employeeProfile: one(employeeProfiles, { fields: [employeeAdvances.employeeProfileId], references: [employeeProfiles.id] }),
  user: one(users, { fields: [employeeAdvances.userId], references: [users.id] }),
  recoveryRecords: many(advanceRecoveryRecords),
}))

export const advanceRecoveryRecordsRelations = relations(advanceRecoveryRecords, ({ one }) => ({
  tenant: one(tenants, { fields: [advanceRecoveryRecords.tenantId], references: [tenants.id] }),
  advance: one(employeeAdvances, { fields: [advanceRecoveryRecords.advanceId], references: [employeeAdvances.id] }),
  salarySlip: one(salarySlips, { fields: [advanceRecoveryRecords.salarySlipId], references: [salarySlips.id] }),
}))

export const moduleAccessRelations = relations(moduleAccess, ({ one }) => ({
  tenant: one(tenants, { fields: [moduleAccess.tenantId], references: [tenants.id] }),
}))

export const purchaseRequisitionsRelations = relations(purchaseRequisitions, ({ one, many }) => ({
  tenant: one(tenants, { fields: [purchaseRequisitions.tenantId], references: [tenants.id] }),
  requestedByUser: one(users, { fields: [purchaseRequisitions.requestedBy], references: [users.id], relationName: 'requisitionRequester' }),
  approvedByUser: one(users, { fields: [purchaseRequisitions.approvedBy], references: [users.id], relationName: 'requisitionApprover' }),
  rejectedByUser: one(users, { fields: [purchaseRequisitions.rejectedBy], references: [users.id], relationName: 'requisitionRejecter' }),
  costCenter: one(costCenters, { fields: [purchaseRequisitions.costCenterId], references: [costCenters.id] }),
  items: many(purchaseRequisitionItems),
}))

export const purchaseRequisitionItemsRelations = relations(purchaseRequisitionItems, ({ one }) => ({
  tenant: one(tenants, { fields: [purchaseRequisitionItems.tenantId], references: [tenants.id] }),
  requisition: one(purchaseRequisitions, { fields: [purchaseRequisitionItems.requisitionId], references: [purchaseRequisitions.id] }),
  item: one(items, { fields: [purchaseRequisitionItems.itemId], references: [items.id] }),
  preferredSupplier: one(suppliers, { fields: [purchaseRequisitionItems.preferredSupplierId], references: [suppliers.id] }),
  warehouse: one(warehouses, { fields: [purchaseRequisitionItems.warehouseId], references: [warehouses.id] }),
}))

export const supplierQuotationsRelations = relations(supplierQuotations, ({ one, many }) => ({
  tenant: one(tenants, { fields: [supplierQuotations.tenantId], references: [tenants.id] }),
  supplier: one(suppliers, { fields: [supplierQuotations.supplierId], references: [suppliers.id] }),
  requisition: one(purchaseRequisitions, { fields: [supplierQuotations.requisitionId], references: [purchaseRequisitions.id] }),
  convertedToPO: one(purchaseOrders, { fields: [supplierQuotations.convertedToPOId], references: [purchaseOrders.id] }),
  createdByUser: one(users, { fields: [supplierQuotations.createdBy], references: [users.id] }),
  items: many(supplierQuotationItems),
}))

export const supplierQuotationItemsRelations = relations(supplierQuotationItems, ({ one }) => ({
  tenant: one(tenants, { fields: [supplierQuotationItems.tenantId], references: [tenants.id] }),
  quotation: one(supplierQuotations, { fields: [supplierQuotationItems.quotationId], references: [supplierQuotations.id] }),
  item: one(items, { fields: [supplierQuotationItems.itemId], references: [items.id] }),
}))

// ==================== DEALERSHIP RELATIONS ====================

// Vehicle Inventory relations
export const vehicleInventoryRelations = relations(vehicleInventory, ({ one, many }) => ({
  tenant: one(tenants, { fields: [vehicleInventory.tenantId], references: [tenants.id] }),
  make: one(vehicleMakes, { fields: [vehicleInventory.makeId], references: [vehicleMakes.id] }),
  model: one(vehicleModels, { fields: [vehicleInventory.modelId], references: [vehicleModels.id] }),
  warehouse: one(warehouses, { fields: [vehicleInventory.warehouseId], references: [warehouses.id] }),
  sale: one(sales, { fields: [vehicleInventory.saleId], references: [sales.id] }),
  createdByUser: one(users, { fields: [vehicleInventory.createdBy], references: [users.id] }),
  testDrives: many(testDrives),
  vehicleSaleDetails: many(vehicleSaleDetails),
  vehicleWarranties: many(vehicleWarranties),
  vehicleImports: many(vehicleImports),
  dealerAllocations: many(dealerAllocations),
  expenses: many(vehicleExpenses),
  dealershipInspections: many(dealershipInspections),
  documents: many(vehicleDocuments),
  dealerPayments: many(dealerPayments),
}))

// Test Drive relations
export const testDrivesRelations = relations(testDrives, ({ one }) => ({
  tenant: one(tenants, { fields: [testDrives.tenantId], references: [tenants.id] }),
  vehicleInventory: one(vehicleInventory, { fields: [testDrives.vehicleInventoryId], references: [vehicleInventory.id] }),
  customer: one(customers, { fields: [testDrives.customerId], references: [customers.id] }),
  salesperson: one(users, { fields: [testDrives.salespersonId], references: [users.id] }),
}))

// Trade-In Vehicle relations
export const tradeInVehiclesRelations = relations(tradeInVehicles, ({ one }) => ({
  tenant: one(tenants, { fields: [tradeInVehicles.tenantId], references: [tenants.id] }),
  sale: one(sales, { fields: [tradeInVehicles.saleId], references: [sales.id] }),
  addedToInventory: one(vehicleInventory, { fields: [tradeInVehicles.addedToInventoryId, tradeInVehicles.tenantId], references: [vehicleInventory.id, vehicleInventory.tenantId] }),
  appraisedByUser: one(users, { fields: [tradeInVehicles.appraisedBy], references: [users.id] }),
}))

// Financing Option relations
export const financingOptionsRelations = relations(financingOptions, ({ one, many }) => ({
  tenant: one(tenants, { fields: [financingOptions.tenantId], references: [tenants.id] }),
  vehicleSaleDetails: many(vehicleSaleDetails),
}))

// Vehicle Sale Details relations
export const vehicleSaleDetailsRelations = relations(vehicleSaleDetails, ({ one }) => ({
  tenant: one(tenants, { fields: [vehicleSaleDetails.tenantId], references: [tenants.id] }),
  sale: one(sales, { fields: [vehicleSaleDetails.saleId], references: [sales.id] }),
  vehicleInventory: one(vehicleInventory, { fields: [vehicleSaleDetails.vehicleInventoryId], references: [vehicleInventory.id] }),
  tradeInVehicle: one(tradeInVehicles, { fields: [vehicleSaleDetails.tradeInVehicleId], references: [tradeInVehicles.id] }),
  financingOption: one(financingOptions, { fields: [vehicleSaleDetails.financingOptionId], references: [financingOptions.id] }),
  salesperson: one(users, { fields: [vehicleSaleDetails.salespersonId], references: [users.id] }),
}))

// Vehicle Warranty relations
export const vehicleWarrantiesRelations = relations(vehicleWarranties, ({ one }) => ({
  tenant: one(tenants, { fields: [vehicleWarranties.tenantId], references: [tenants.id] }),
  sale: one(sales, { fields: [vehicleWarranties.saleId], references: [sales.id] }),
  vehicleInventory: one(vehicleInventory, { fields: [vehicleWarranties.vehicleInventoryId], references: [vehicleInventory.id] }),
}))

// Dealer relations
export const dealersRelations = relations(dealers, ({ one, many }) => ({
  tenant: one(tenants, { fields: [dealers.tenantId], references: [tenants.id] }),
  warehouse: one(warehouses, { fields: [dealers.warehouseId], references: [warehouses.id] }),
  users: many(users),
  allocations: many(dealerAllocations),
  payments: many(dealerPayments),
  documents: many(vehicleDocuments),
}))

// Vehicle Import relations
export const vehicleImportsRelations = relations(vehicleImports, ({ one, many }) => ({
  tenant: one(tenants, { fields: [vehicleImports.tenantId], references: [tenants.id] }),
  vehicleInventory: one(vehicleInventory, { fields: [vehicleImports.vehicleInventoryId], references: [vehicleInventory.id] }),
  supplier: one(suppliers, { fields: [vehicleImports.supplierId], references: [suppliers.id] }),
  purchaseOrder: one(purchaseOrders, { fields: [vehicleImports.purchaseOrderId], references: [purchaseOrders.id] }),
  createdByUser: one(users, { fields: [vehicleImports.createdBy], references: [users.id] }),
  documents: many(vehicleDocuments),
}))

// Dealer Allocation relations
export const dealerAllocationsRelations = relations(dealerAllocations, ({ one }) => ({
  tenant: one(tenants, { fields: [dealerAllocations.tenantId], references: [tenants.id] }),
  dealer: one(dealers, { fields: [dealerAllocations.dealerId], references: [dealers.id] }),
  vehicleInventory: one(vehicleInventory, { fields: [dealerAllocations.vehicleInventoryId, dealerAllocations.tenantId], references: [vehicleInventory.id, vehicleInventory.tenantId] }),
  allocatedByUser: one(users, { fields: [dealerAllocations.allocatedBy], references: [users.id] }),
  returnedByUser: one(users, { fields: [dealerAllocations.returnedBy], references: [users.id] }),
  stockTransfer: one(stockTransfers, { fields: [dealerAllocations.stockTransferId], references: [stockTransfers.id] }),
}))

// Vehicle Expense relations
export const vehicleExpensesRelations = relations(vehicleExpenses, ({ one }) => ({
  tenant: one(tenants, { fields: [vehicleExpenses.tenantId], references: [tenants.id] }),
  vehicleInventory: one(vehicleInventory, { fields: [vehicleExpenses.vehicleInventoryId], references: [vehicleInventory.id] }),
  supplier: one(suppliers, { fields: [vehicleExpenses.supplierId], references: [suppliers.id] }),
  journalEntry: one(journalEntries, { fields: [vehicleExpenses.journalEntryId], references: [journalEntries.id] }),
  createdByUser: one(users, { fields: [vehicleExpenses.createdBy], references: [users.id] }),
}))

// Dealership Inspection relations
export const dealershipInspectionsRelations = relations(dealershipInspections, ({ one }) => ({
  tenant: one(tenants, { fields: [dealershipInspections.tenantId], references: [tenants.id] }),
  vehicleInventory: one(vehicleInventory, { fields: [dealershipInspections.vehicleInventoryId], references: [vehicleInventory.id] }),
  inspectedByUser: one(users, { fields: [dealershipInspections.inspectedBy], references: [users.id] }),
}))

// Dealer Payment relations
export const dealerPaymentsRelations = relations(dealerPayments, ({ one }) => ({
  tenant: one(tenants, { fields: [dealerPayments.tenantId], references: [tenants.id] }),
  dealer: one(dealers, { fields: [dealerPayments.dealerId], references: [dealers.id] }),
  vehicleInventory: one(vehicleInventory, { fields: [dealerPayments.vehicleInventoryId, dealerPayments.tenantId], references: [vehicleInventory.id, vehicleInventory.tenantId] }),
  dealerAllocation: one(dealerAllocations, { fields: [dealerPayments.dealerAllocationId], references: [dealerAllocations.id] }),
  sale: one(sales, { fields: [dealerPayments.saleId], references: [sales.id] }),
  journalEntry: one(journalEntries, { fields: [dealerPayments.journalEntryId], references: [journalEntries.id] }),
  createdByUser: one(users, { fields: [dealerPayments.createdBy], references: [users.id] }),
  confirmedByUser: one(users, { fields: [dealerPayments.confirmedBy], references: [users.id] }),
}))

// Vehicle Document relations
export const vehicleDocumentsRelations = relations(vehicleDocuments, ({ one }) => ({
  tenant: one(tenants, { fields: [vehicleDocuments.tenantId], references: [tenants.id] }),
  vehicleInventory: one(vehicleInventory, { fields: [vehicleDocuments.vehicleInventoryId], references: [vehicleInventory.id] }),
  vehicleImport: one(vehicleImports, { fields: [vehicleDocuments.vehicleImportId], references: [vehicleImports.id] }),
  dealer: one(dealers, { fields: [vehicleDocuments.dealerId], references: [dealers.id] }),
  uploadedByUser: one(users, { fields: [vehicleDocuments.uploadedBy], references: [users.id] }),
}))

// ==================== CUSTOM ROLES & PERMISSION OVERRIDES RELATIONS ====================

export const customRolesRelations = relations(customRoles, ({ one, many }) => ({
  tenant: one(tenants, { fields: [customRoles.tenantId], references: [tenants.id] }),
  permissionOverrides: many(rolePermissionOverrides),
}))

export const rolePermissionOverridesRelations = relations(rolePermissionOverrides, ({ one }) => ({
  tenant: one(tenants, { fields: [rolePermissionOverrides.tenantId], references: [tenants.id] }),
  customRole: one(customRoles, { fields: [rolePermissionOverrides.customRoleId], references: [customRoles.id] }),
}))

// Commission plan relations (station 4.4)
export const commissionPlansRelations = relations(commissionPlans, ({ one, many }) => ({
  tenant: one(tenants, { fields: [commissionPlans.tenantId], references: [tenants.id] }),
  versions: many(commissionPlanVersions),
}))

export const commissionPlanVersionsRelations = relations(commissionPlanVersions, ({ one }) => ({
  tenant: one(tenants, { fields: [commissionPlanVersions.tenantId], references: [tenants.id] }),
  plan: one(commissionPlans, {
    fields: [commissionPlanVersions.tenantId, commissionPlanVersions.planId],
    references: [commissionPlans.tenantId, commissionPlans.id],
  }),
  // The name of the staff member comes from the join to the user, so a renamed
  // person shows the new name on the plan screen.
  user: one(users, {
    fields: [commissionPlanVersions.tenantId, commissionPlanVersions.userId],
    references: [users.tenantId, users.id],
  }),
}))

export const commissionServiceOverridesRelations = relations(commissionServiceOverrides, ({ one }) => ({
  tenant: one(tenants, { fields: [commissionServiceOverrides.tenantId], references: [tenants.id] }),
  user: one(users, {
    fields: [commissionServiceOverrides.tenantId, commissionServiceOverrides.userId],
    references: [users.tenantId, users.id],
  }),
  service: one(items, {
    fields: [commissionServiceOverrides.tenantId, commissionServiceOverrides.serviceId],
    references: [items.tenantId, items.id],
  }),
}))

// ==================== RATE LIMITING ====================

export const rateLimitAttempts = pgTable('rate_limit_attempts', {
  id: uuid('id').primaryKey().defaultRandom(),
  key: text('key').notNull(),
  category: text('category').notNull(),
  attempts: integer('attempts').notNull().default(1),
  firstAttemptAt: timestamp('first_attempt_at', { withTimezone: true }).notNull().defaultNow(),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('idx_rate_limit_key_category').on(table.key, table.category),
  index('idx_rate_limit_first_attempt').on(table.firstAttemptAt),
])

// ==================== IDEMPOTENCY KEYS (station 1.10) ====================

/**
 * One row per (tenant, scope, key): the replay store of the idempotent writes.
 * A row in `in_progress` marks a reservation that is still running; a row in `done`
 * carries the stored response, so the replay returns it instead of writing again.
 */
export const idempotencyKeys = pgTable('idempotency_keys', {
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  scope: text('scope').notNull(),
  key: uuid('key').notNull(),
  membershipId: uuid('membership_id'),
  userId: uuid('user_id').notNull(),
  routeResources: jsonb('route_resources').notNull().default('{}'),
  branchId: uuid('branch_id'),
  requestHash: text('request_hash').notNull(),
  status: text('status').notNull(),
  responseStatus: integer('response_status'),
  responseBody: jsonb('response_body'),
  resourceId: uuid('resource_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  primaryKey({ columns: [table.tenantId, table.scope, table.key], name: 'idempotency_keys_pkey' }),
  check('idempotency_keys_request_hash_check', sql`${table.requestHash} ~ '^[0-9a-f]{64}$'`),
  check('idempotency_keys_status_check', sql`${table.status} IN ('in_progress','done')`),
  check(
    'idempotency_keys_status_response_check',
    sql`(${table.status} = 'in_progress' AND ${table.responseStatus} IS NULL AND ${table.responseBody} IS NULL) OR (${table.status} = 'done' AND ${table.responseStatus} IS NOT NULL AND ${table.responseStatus} BETWEEN 200 AND 299 AND ${table.responseBody} IS NOT NULL)`
  ),
  index('idempotency_keys_created_at_idx').on(table.createdAt),
])

// ==================== DOCUMENT COUNTERS (station 1.10) ====================

/**
 * The per-tenant invoice counter. `last_value` is the last number handed out for the
 * series, so the next one is `last_value + 1`.
 */
export const documentCounters = pgTable('document_counters', {
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  series: text('series').notNull(),
  lastValue: bigint('last_value', { mode: 'bigint' }).notNull(),
}, (table) => [
  primaryKey({ columns: [table.tenantId, table.series], name: 'document_counters_pkey' }),
  check('document_counters_last_value_non_negative', sql`${table.lastValue} >= 0`),
])

// ==================== SALON STAFF FILE (station 4.13) ====================

/**
 * The types of document the staff file of a salon carries (station 4.13).
 *
 * The set is fixed by the owner (decision of 2026-12-13): a residence permit
 * and a health certificate. It is the same set in PostgreSQL, in Drizzle, in the
 * validation of the upload and in the interface.
 */
export const staffDocumentTypeEnum = pgEnum('staff_document_type', [
  'residence_permit',
  'health_certificate',
])

export type StaffDocumentType = 'residence_permit' | 'health_certificate'

/**
 * The current revision of one document of one member of the staff of a company.
 *
 * The row carries the confidential content of the document only as a private
 * object key: the bytes live in the private attachments storage, and the
 * application serves them through an authenticated route (data-model.md
 * section 3).
 *
 * One row per company, member of the staff and type: the unique key below is
 * the current slot of the file, and the revision is immutable.
 */
export const staffDocuments = pgTable('staff_documents', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  userId: uuid('user_id').notNull(),
  documentType: staffDocumentTypeEnum('document_type').notNull(),
  expiresOn: date('expires_on').notNull(),
  objectKey: text('object_key').notNull(),
  mimeType: varchar('mime_type', { length: 32 }).notNull(),
  extension: varchar('extension', { length: 4 }).notNull(),
  fileSize: integer('file_size').notNull(),
  uploadedBy: uuid('uploaded_by').notNull(),
  uploadedAt: timestamp('uploaded_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  // The composite key every tenant-qualified reference of the station points at.
  unique('staff_documents_tenant_id_id_key').on(table.tenantId, table.id),
  // One current revision per company, member of the staff and type.
  unique('staff_documents_current_key').on(table.tenantId, table.userId, table.documentType),
  // Every revision owns its object: two revisions never share a key.
  unique('staff_documents_object_key_key').on(table.objectKey),
  foreignKey({
    name: 'staff_documents_tenant_id_fkey',
    columns: [table.tenantId],
    foreignColumns: [tenants.id],
  }).onDelete('no action'),
  // The member of the staff and the person who filed the document are members
  // of the same company as the document (same-tenant integrity).
  foreignKey({
    name: 'staff_documents_user_fk',
    columns: [table.tenantId, table.userId],
    foreignColumns: [users.tenantId, users.id],
  }).onDelete('no action'),
  foreignKey({
    name: 'staff_documents_uploader_fk',
    columns: [table.tenantId, table.uploadedBy],
    foreignColumns: [users.tenantId, users.id],
  }).onDelete('no action'),
  index('idx_staff_documents_expiry').on(table.tenantId, table.expiresOn, table.id),
  index('idx_staff_documents_uploader').on(table.tenantId, table.uploadedBy),
  check('staff_documents_size_check', sql`${table.fileSize} BETWEEN 1 AND 10485760`),
  check(
    'staff_documents_content_check',
    sql`(${table.mimeType} = 'application/pdf' AND ${table.extension} = 'pdf')
      OR (${table.mimeType} = 'image/jpeg' AND ${table.extension} = 'jpg')
      OR (${table.mimeType} = 'image/png' AND ${table.extension} = 'png')`,
  ),
  // The key is generated by the server: the tenant, the revision and the
  // extension of the row are the segments of it.
  check(
    'staff_documents_object_check',
    sql`${table.objectKey} = 'private/staff-documents/' || ${table.tenantId}::text || '/' || ${table.id}::text || '.' || ${table.extension}`,
  ),
  check(
    'staff_documents_date_check',
    sql`isfinite(${table.expiresOn}) AND ${table.expiresOn} >= DATE '0001-01-01' AND ${table.expiresOn} <= DATE '9999-12-31'`,
  ),
])

/**
 * The evidence that one recipient was told about one threshold of one
 * revision (station 4.13).
 *
 * The row survives the reading and the dismissal of the inbox record it
 * published: the delivery is proved by the row, not by the notification
 * (data-model.md section 4).
 */
export const staffDocumentReminders = pgTable('staff_document_reminders', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  documentId: uuid('document_id').notNull(),
  recipientUserId: uuid('recipient_user_id').notNull(),
  recipientAccountId: uuid('recipient_account_id').notNull(),
  thresholdDays: smallint('threshold_days').notNull(),
  notificationId: uuid('notification_id').notNull().defaultRandom(),
  messageKey: varchar('message_key', { length: 100 }).notNull(),
  messageParams: jsonb('message_params').notNull(),
  deliveredAt: timestamp('delivered_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  foreignKey({
    name: 'staff_document_reminders_tenant_fk',
    columns: [table.tenantId],
    foreignColumns: [tenants.id],
  }).onDelete('no action'),
  // The claim names the revision it belongs to; the revision takes its claims
  // with it.
  foreignKey({
    name: 'staff_document_reminders_document_fk',
    columns: [table.tenantId, table.documentId],
    foreignColumns: [staffDocuments.tenantId, staffDocuments.id],
  }).onDelete('cascade'),
  foreignKey({
    name: 'staff_document_reminders_user_fk',
    columns: [table.tenantId, table.recipientUserId],
    foreignColumns: [users.tenantId, users.id],
  }).onDelete('no action'),
  foreignKey({
    name: 'staff_document_reminders_account_fk',
    columns: [table.recipientAccountId],
    foreignColumns: [accounts.id],
  }).onDelete('no action'),
  // One delivery per company, revision, account and threshold.
  unique('staff_document_reminders_delivery_key').on(
    table.tenantId,
    table.documentId,
    table.recipientAccountId,
    table.thresholdDays,
  ),
  unique('staff_document_reminders_notification_key').on(table.notificationId),
  index('idx_staff_document_reminders_recipient').on(table.tenantId, table.recipientAccountId),
  index('idx_staff_document_reminders_user').on(table.tenantId, table.recipientUserId),
  check('staff_document_reminders_threshold_check', sql`${table.thresholdDays} IN (30, 7)`),
  check(
    'staff_document_reminders_message_key_check',
    sql`${table.messageKey} = 'staff.documents.expiryReminder'`,
  ),
  // The descriptor is the exact object the server derives from the threshold:
  // one property, a string, at most 500 characters, and the threshold itself.
  check(
    'staff_document_reminders_message_params_check',
    sql`jsonb_typeof(${table.messageParams}) = 'object'
      AND (${table.messageParams} -> 'thresholdDays') IS NOT NULL
      AND jsonb_typeof(${table.messageParams} -> 'thresholdDays') = 'string'
      AND char_length(${table.messageParams} ->> 'thresholdDays') BETWEEN 1 AND 500
      AND ${table.messageParams} = jsonb_build_object('thresholdDays', ${table.thresholdDays}::text)`,
  ),
])

// Offline register history. Composite, deferred ownership constraints live in 0169.
const credentialBytes = customType<{data: Buffer}>({dataType: () => 'bytea'})

export const posOfflineDevices = pgTable('pos_offline_devices', {
  activeGenerationId: uuid('active_generation_id'),
  activeDeviceCap: decimal('active_device_cap', { precision: 14, scale: 3 }),
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  installationId: uuid('installation_id').notNull().defaultRandom(),
  activityId: uuid('activity_id').notNull(),
  posProfileId: uuid('pos_profile_id').notNull(),
  label: varchar('label', { length: 100 }).notNull(),
  receiptPrefix: varchar('receipt_prefix', { length: 8 }).notNull(),
  publicKey: jsonb('public_key').notNull(),
  keyThumbprint: varchar('key_thumbprint', { length: 64 }).notNull(),
  grantVersion: integer('grant_version').notNull().default(1),
  lastReceivedSequence: bigint('last_received_sequence', { mode: 'bigint' }).notNull().default(sql`0`),
  lastReceiptSequence: bigint('last_receipt_sequence', { mode: 'bigint' }).notNull().default(sql`0`),
  lastSyncAt: timestamp('last_sync_at', { withTimezone: true }),
  storageGap: jsonb('storage_gap'),
  enrolledBy: uuid('enrolled_by').notNull(),
  enrolledAt: timestamp('enrolled_at', { withTimezone: true }).notNull().defaultNow(),
  revokedBy: uuid('revoked_by'),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  revocationReason: text('revocation_reason'),
}, table => [
  check('offline_generation_pair', sql`(active_generation_id IS NULL) = (active_device_cap IS NULL) AND active_device_cap > 0 AND active_device_cap < 'NaN'::numeric`),
  uniqueIndex('offline_generation_owner').on(table.tenantId, table.activeGenerationId),
  check('pos_offline_devices_rule_6', sql`(revoked_at IS NULL AND revoked_by IS NULL AND revocation_reason IS NULL) OR (revoked_at IS NOT NULL AND revoked_by IS NOT NULL AND nullif(btrim(revocation_reason),'') IS NOT NULL)`),
  check('pos_offline_devices_rule_5', sql`last_receipt_sequence>=0`),
  check('pos_offline_devices_rule_4', sql`last_received_sequence>=0`),
  check('pos_offline_devices_rule_3', sql`grant_version>0`),
  check('pos_offline_devices_rule_2', sql`key_thumbprint ~ '^[a-f0-9]{64}$'`),
  check('pos_offline_devices_rule_1', sql`receipt_prefix ~ '^[0-9A-F]{8}$'`),
  check('pos_offline_devices_rule_0', sql`btrim(label)<>''`),
  uniqueIndex('offline_active_installation').on(table.tenantId, table.installationId).where(sql`${table.revokedAt} IS NULL`),
  uniqueIndex('offline_active_key').on(table.tenantId, table.keyThumbprint).where(sql`${table.revokedAt} IS NULL`),
  foreignKey({
    name: 'pos_offline_devices_tenant_id_fkey',
    columns: [table.tenantId],
    foreignColumns: [tenants.id],
  }).onDelete('cascade'),
  foreignKey({
    name: 'pos_offline_devices_tenant_id_activity_id_fkey',
    columns: [table.tenantId, table.activityId],
    foreignColumns: [activities.tenantId, activities.id],
  }),
  foreignKey({
    name: 'pos_offline_devices_tenant_id_activity_id_branch_id_fkey',
    columns: [table.tenantId, table.activityId, table.branchId],
    foreignColumns: [branches.tenantId, branches.activityId, branches.id],
  }),
  foreignKey({
    name: 'pos_offline_devices_tenant_id_branch_id_pos_profile_id_fkey',
    columns: [table.tenantId, table.branchId, table.posProfileId],
    foreignColumns: [posProfiles.tenantId, posProfiles.branchId, posProfiles.id],
  }),
  foreignKey({
    name: 'pos_offline_devices_tenant_id_enrolled_by_fkey',
    columns: [table.tenantId, table.enrolledBy],
    foreignColumns: [users.tenantId, users.id],
  }),
  foreignKey({
    name: 'pos_offline_devices_tenant_id_revoked_by_fkey',
    columns: [table.tenantId, table.revokedBy],
    foreignColumns: [users.tenantId, users.id],
  }),
  unique('pos_offline_devices_tenant_id_id_key').on(table.tenantId, table.id),
  unique('pos_offline_devices_tenant_id_branch_id_id_key').on(table.tenantId, table.branchId, table.id),
  unique('pos_offline_devices_tenant_id_receipt_prefix_key').on(table.tenantId, table.receiptPrefix),
])

export const posOfflineCredentials = pgTable('pos_offline_credentials', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  deviceId: uuid('device_id').notNull(),
  userId: uuid('user_id').notNull(),
  credentialId: text('credential_id').notNull(),
  publicKey: credentialBytes('public_key').notNull(),
  algorithm: integer('algorithm').notNull(),
  userHandle: text('user_handle').notNull(),
  rpId: text('rp_id').notNull(),
  origin: text('origin').notNull(),
  signCount: bigint('sign_count', { mode: 'bigint' }).notNull().default(sql`0`),
  version: integer('version').notNull().default(1),
  registeredAt: timestamp('registered_at', { withTimezone: true }).notNull().defaultNow(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
}, table => [
  check('pos_offline_credentials_rule_2', sql`version>0`),
  check('pos_offline_credentials_rule_1', sql`sign_count>=0`),
  check('pos_offline_credentials_rule_0', sql`algorithm=-7`),
  uniqueIndex('offline_personal_binding').on(table.tenantId, table.deviceId, table.userId).where(sql`${table.revokedAt} IS NULL`),
  uniqueIndex('offline_active_credential').on(table.rpId, table.credentialId).where(sql`${table.revokedAt} IS NULL`),
  foreignKey({
    name: 'pos_offline_credentials_tenant_id_fkey',
    columns: [table.tenantId],
    foreignColumns: [tenants.id],
  }).onDelete('cascade'),
  foreignKey({
    name: 'pos_offline_credentials_tenant_id_branch_id_device_id_fkey',
    columns: [table.tenantId, table.branchId, table.deviceId],
    foreignColumns: [posOfflineDevices.tenantId, posOfflineDevices.branchId, posOfflineDevices.id],
  }).onDelete('cascade'),
  foreignKey({
    name: 'pos_offline_credentials_tenant_id_user_id_fkey',
    columns: [table.tenantId, table.userId],
    foreignColumns: [users.tenantId, users.id],
  }),
  unique('pos_offline_credentials_tenant_id_id_key').on(table.tenantId, table.id),
  unique('pos_offline_credentials_tenant_id_branch_id_id_key').on(table.tenantId, table.branchId, table.id),
  unique('pos_offline_credentials_tenant_id_branch_id_device_id_user__key').on(table.tenantId, table.branchId, table.deviceId, table.userId, table.id),
])

export const posOfflineGrants = pgTable('pos_offline_grants', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  deviceId: uuid('device_id').notNull(),
  userId: uuid('user_id').notNull(),
  membershipId: uuid('membership_id'),
  credentialId: uuid('credential_id').notNull(),
  credentialVersion: integer('credential_version').notNull(),
  grantVersion: integer('grant_version').notNull(),
  signingKeyId: varchar('signing_key_id', { length: 64 }).notNull(),
  grantDigest: varchar('grant_digest', { length: 64 }).notNull(),
  permissions: jsonb('permissions').notNull(),
  idleMinutes: integer('idle_minutes').notNull(),
  issuedAt: timestamp('issued_at', { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  revocationReason: text('revocation_reason'),
  revokedBy: uuid('revoked_by'),
}, table => [
  uniqueIndex('offline_grant_device_owner').on(table.tenantId, table.branchId, table.deviceId, table.id),
  check('offline_grant_revocation_pair', sql`(revoked_at IS NULL) = (revoked_by IS NULL)`),
  foreignKey({ name: 'offline_grant_revoker_fk', columns: [table.tenantId, table.revokedBy], foreignColumns: [users.tenantId, users.id] }),
  check('pos_offline_grants_rule_5', sql`(revoked_at IS NULL AND revocation_reason IS NULL) OR (revoked_at IS NOT NULL AND nullif(btrim(revocation_reason),'') IS NOT NULL)`),
  check('pos_offline_grants_rule_4', sql`expires_at>issued_at AND expires_at<=issued_at+interval '24 hours'`),
  check('pos_offline_grants_rule_3', sql`idle_minutes>0`),
  check('pos_offline_grants_rule_2', sql`grant_digest ~ '^[a-f0-9]{64}$'`),
  check('pos_offline_grants_rule_1', sql`grant_version>0`),
  check('pos_offline_grants_rule_0', sql`credential_version>0`),
  foreignKey({
    name: 'pos_offline_grants_tenant_id_fkey',
    columns: [table.tenantId],
    foreignColumns: [tenants.id],
  }).onDelete('cascade'),
  foreignKey({
    name: 'pos_offline_grants_tenant_id_branch_id_device_id_fkey',
    columns: [table.tenantId, table.branchId, table.deviceId],
    foreignColumns: [posOfflineDevices.tenantId, posOfflineDevices.branchId, posOfflineDevices.id],
  }).onDelete('cascade'),
  foreignKey({
    name: 'pos_offline_grants_tenant_id_user_id_fkey',
    columns: [table.tenantId, table.userId],
    foreignColumns: [users.tenantId, users.id],
  }),
  foreignKey({
    name: 'pos_offline_grants_tenant_id_membership_id_fkey',
    columns: [table.tenantId, table.membershipId],
    foreignColumns: [accountTenants.tenantId, accountTenants.id],
  }),
  foreignKey({
    name: 'pos_offline_grants_tenant_id_branch_id_device_id_user_id_c_fkey',
    columns: [table.tenantId, table.branchId, table.deviceId, table.userId, table.credentialId],
    foreignColumns: [posOfflineCredentials.tenantId, posOfflineCredentials.branchId, posOfflineCredentials.deviceId, posOfflineCredentials.userId, posOfflineCredentials.id],
  }).onDelete('cascade'),
  unique('pos_offline_grants_tenant_id_id_key').on(table.tenantId, table.id),
  unique('pos_offline_grants_tenant_id_branch_id_id_key').on(table.tenantId, table.branchId, table.id),
])

export const posOfflineChallenges = pgTable('pos_offline_challenges', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  userId: uuid('user_id').notNull(),
  deviceId: uuid('device_id'),
  purpose: varchar('purpose', { length: 32 }).notNull(),
  challengeDigest: varchar('challenge_digest', { length: 64 }).notNull(),
  sessionDigest: varchar('session_digest', { length: 64 }),
  binding: jsonb('binding').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  consumedAt: timestamp('consumed_at', { withTimezone: true }),
}, table => [
  check('pos_offline_challenges_rule_3', sql`(purpose IN ('enroll','credential_register','credential_assert','grant_issue','prepare','sync') AND session_digest IS NOT NULL) OR (purpose IN ('quarantine_upload','quarantine_ack') AND session_digest IS NULL AND binding ?& ARRAY['grantDigest','installationId','keyThumbprint','requestDigest'])`),
  check('pos_offline_challenges_rule_2', sql`(device_id IS NULL)=(purpose='enroll')`),
  check('pos_offline_challenges_rule_1', sql`session_digest ~ '^[a-f0-9]{64}$'`),
  check('pos_offline_challenges_rule_0', sql`challenge_digest ~ '^[a-f0-9]{64}$'`),
  index('offline_challenge_expiry').on(table.expiresAt),
  foreignKey({
    name: 'pos_offline_challenges_tenant_id_fkey',
    columns: [table.tenantId],
    foreignColumns: [tenants.id],
  }).onDelete('cascade'),
  foreignKey({
    name: 'pos_offline_challenges_tenant_id_branch_id_device_id_fkey',
    columns: [table.tenantId, table.branchId, table.deviceId],
    foreignColumns: [posOfflineDevices.tenantId, posOfflineDevices.branchId, posOfflineDevices.id],
  }).onDelete('cascade'),
  foreignKey({
    name: 'pos_offline_challenges_tenant_id_user_id_fkey',
    columns: [table.tenantId, table.userId],
    foreignColumns: [users.tenantId, users.id],
  }).onDelete('cascade'),
  foreignKey({
    name: 'pos_offline_challenges_tenant_id_branch_id_fkey',
    columns: [table.tenantId, table.branchId],
    foreignColumns: [branches.tenantId, branches.id],
  }).onDelete('cascade'),
  unique('pos_offline_challenges_tenant_id_id_key').on(table.tenantId, table.id),
  unique('pos_offline_challenges_tenant_id_branch_id_id_key').on(table.tenantId, table.branchId, table.id),
])

export const posOfflineCreditAllocations = pgTable('pos_offline_credit_allocations', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  deviceId: uuid('device_id').notNull(),
  generationId: uuid('generation_id').notNull(),
  grantId: uuid('grant_id').notNull(),
  state: varchar('state', { length: 10 }).notNull().default('active'),
  archivedAt: timestamp('archived_at', { withTimezone: true }),
  archivedBy: uuid('archived_by'),
  settingsRevision: bigint('settings_revision', { mode: 'bigint' }).notNull(),
  customerId: uuid('customer_id').notNull(),
  currency: varchar('currency', { length: 3 }).notNull(),
  customerCap: decimal('customer_cap', { precision: 14, scale: 3 }).notNull(),
  deviceCap: decimal('device_cap', { precision: 14, scale: 3 }).notNull(),
  assignedAmount: decimal('assigned_amount', { precision: 14, scale: 3 }).notNull(),
  consumedAmount: decimal('consumed_amount', { precision: 14, scale: 3 }).notNull().default('0'),
  releasedAmount: decimal('released_amount', { precision: 14, scale: 3 }).notNull().default('0'),
  assignedBy: uuid('assigned_by').notNull(),
  assignedAt: timestamp('assigned_at', { withTimezone: true }).notNull().defaultNow(),
  reconciledAt: timestamp('reconciled_at', { withTimezone: true }),
}, table => [
  check('offline_credit_bounds', sql`settings_revision >= 0 AND currency IN ('KWD','BHD','OMR','SAR','AED','QAR')
    AND assigned_amount > 0 AND assigned_amount <= customer_cap AND assigned_amount <= device_cap
    AND customer_cap < 'NaN'::numeric AND device_cap < 'NaN'::numeric
    AND consumed_amount >= 0 AND released_amount >= 0 AND consumed_amount + released_amount <= assigned_amount
    AND ((state='active' AND reconciled_at IS NULL AND released_amount=0 AND archived_at IS NULL AND archived_by IS NULL)
      OR (state='released' AND reconciled_at IS NOT NULL AND reconciled_at>=assigned_at AND archived_at IS NOT NULL
          AND archived_at>=reconciled_at AND archived_by IS NOT NULL AND consumed_amount+released_amount=assigned_amount))`),
  uniqueIndex('offline_credit_active').on(table.tenantId, table.customerId, table.deviceId).where(sql`reconciled_at IS NULL`),
  uniqueIndex('offline_credit_owner').on(table.tenantId, table.branchId, table.deviceId, table.id),
  index('offline_credit_generation').on(table.tenantId, table.deviceId, table.generationId),
  index('offline_credit_grant').on(table.tenantId, table.branchId, table.deviceId, table.grantId),
  index('offline_credit_customer').on(table.tenantId, table.customerId, table.deviceId),
  uniqueIndex('policy_grant_key').on(table.tenantId, table.branchId, table.deviceId, table.generationId, table.customerId, table.grantId),
  foreignKey({ name: 'offline_credit_archiver_fk', columns: [table.tenantId, table.archivedBy], foreignColumns: [users.tenantId, users.id] }).onDelete('restrict'),
  foreignKey({ name: 'offline_credit_grant_fk', columns: [table.tenantId, table.branchId, table.deviceId, table.grantId], foreignColumns: [posOfflineGrants.tenantId, posOfflineGrants.branchId, posOfflineGrants.deviceId, posOfflineGrants.id] }).onDelete('restrict'),
  foreignKey({ name: 'offline_credit_tenant_fk', columns: [table.tenantId], foreignColumns: [tenants.id] }).onDelete('restrict'),
  foreignKey({ name: 'offline_credit_device_fk', columns: [table.tenantId, table.branchId, table.deviceId], foreignColumns: [posOfflineDevices.tenantId, posOfflineDevices.branchId, posOfflineDevices.id] }).onDelete('restrict'),
  foreignKey({ name: 'offline_credit_customer_fk', columns: [table.tenantId, table.customerId], foreignColumns: [customers.tenantId, customers.id] }).onDelete('restrict'),
  foreignKey({ name: 'offline_credit_user_fk', columns: [table.tenantId, table.assignedBy], foreignColumns: [users.tenantId, users.id] }).onDelete('restrict'),
])

export const posOfflineCreditDecisions = pgTable('pos_offline_credit_decisions', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  deviceId: uuid('device_id').notNull(),
  allocationId: uuid('allocation_id').notNull(),
  decisionId: text('decision_id').notNull(),
  outcome: text('outcome').notNull(),
  amount: decimal('amount', { precision: 14, scale: 3 }).notNull(),
  actorId: uuid('actor_id').notNull(),
  reason: text('reason').notNull(),
  decidedAt: timestamp('decided_at', { withTimezone: true }).notNull().defaultNow(),
}, table => [
  uniqueIndex('offline_credit_decision_identity').on(table.tenantId, table.decisionId),
  index('offline_credit_decision_owner').on(table.tenantId, table.branchId, table.deviceId, table.allocationId),
  check('offline_credit_decision_shape', sql`outcome IN ('assigned','consumed','released') AND amount >= 0 AND amount < 'NaN'::numeric AND length(trim(decision_id)) > 0`),
  foreignKey({ name: 'offline_credit_decision_actor_fk', columns: [table.tenantId, table.actorId], foreignColumns: [users.tenantId, users.id] }).onDelete('restrict'),
  foreignKey({ name: 'offline_credit_decision_allocation_fk', columns: [table.tenantId, table.branchId, table.deviceId, table.allocationId], foreignColumns: [posOfflineCreditAllocations.tenantId, posOfflineCreditAllocations.branchId, posOfflineCreditAllocations.deviceId, posOfflineCreditAllocations.id] }).onDelete('restrict'),
])

export const posOfflineActions = pgTable('pos_offline_actions', {
  allocationId: uuid('allocation_id'),
  terminalId: varchar('terminal_id', { length: 100 }),
  terminalBusinessDate: date('terminal_business_date'),
  terminalReference: varchar('terminal_reference', { length: 255 }),
  terminalReferenceNormalized: varchar('terminal_reference_normalized', { length: 255 }),
  terminalMethod: varchar('terminal_method', { length: 8 }),
  terminalMatchState: varchar('terminal_match_state', { length: 32 }),
  terminalReportEventId: uuid('terminal_report_event_id'),
  terminalMatchedBy: uuid('terminal_matched_by'),
  terminalMatchedAt: timestamp('terminal_matched_at', { withTimezone: true }),
  offlineReceiptNo: varchar('offline_receipt_no', { length: 64 }),
  saleId: uuid('sale_id'),
  currency: varchar('currency', { length: 3 }),
  amount: decimal('amount', { precision: 14, scale: 3 }),
  cashRetained: decimal('cash_retained', { precision: 14, scale: 3 }),
  kitchenOrderId: uuid('kitchen_order_id'),
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  deviceId: uuid('device_id').notNull(),
  grantId: uuid('grant_id').notNull(),
  userId: uuid('user_id').notNull(),
  membershipId: uuid('membership_id'),
  posProfileId: uuid('pos_profile_id').notNull(),
  posOpeningEntryId: uuid('pos_opening_entry_id').notNull(),
  warehouseId: uuid('warehouse_id').notNull(),
  clientOrderId: uuid('client_order_id').notNull(),
  restaurantOrderId: uuid('restaurant_order_id'),
  deviceSequence: bigint('device_sequence', { mode: 'number' }).notNull(),
  idempotencyKey: uuid('idempotency_key').notNull(),
  operation: varchar('operation', { length: 50 }).notNull(),
  origin: varchar('origin', { length: 12 }).notNull(),
  commandDigest: varchar('command_digest', { length: 64 }).notNull(),
  requestHash: varchar('request_hash', { length: 64 }),
  requestBody: jsonb('request_body').notNull(),
  dependsOn: jsonb('depends_on').notNull(),
  snapshotId: uuid('snapshot_id').notNull(),
  baseVersion: timestamp('base_version', { withTimezone: true }),
  capturedAt: timestamp('captured_at', { withTimezone: true }).notNull(),
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
  state: varchar('state', { length: 32 }).notNull(),
  reasonCode: varchar('reason_code', { length: 80 }),
  result: jsonb('result'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table): import('drizzle-orm/pg-core').PgTableExtraConfigValue[] => [
  foreignKey({ name: 'offline_allocation_fk', columns: [table.tenantId, table.branchId, table.deviceId, table.allocationId], foreignColumns: [posOfflineCreditAllocations.tenantId, posOfflineCreditAllocations.branchId, posOfflineCreditAllocations.deviceId, posOfflineCreditAllocations.id] }).onDelete('restrict'),
  foreignKey({ name: 'offline_match_user_fk', columns: [table.tenantId, table.terminalMatchedBy], foreignColumns: [users.tenantId, users.id] }),
  foreignKey({ name: 'offline_match_report_fk', columns: [table.tenantId, table.branchId, table.terminalId, table.terminalBusinessDate, table.terminalReportEventId], foreignColumns: [posOfflineActionEvents.tenantId, posOfflineActionEvents.branchId, posOfflineActionEvents.reportTerminalId, posOfflineActionEvents.reportBusinessDate, posOfflineActionEvents.id] }),
  uniqueIndex('offline_approved_once').on(table.tenantId, table.terminalId, table.terminalBusinessDate, table.terminalReferenceNormalized).where(sql`terminal_match_state = 'matched_approved'`),
  check('offline_credit_action', sql`allocation_id IS NULL OR (operation='sale.create' AND cash_retained=0 AND amount>0)`),
  check('offline_terminal_fields', sql`(operation<>'payment.verify' AND num_nonnulls(terminal_id,terminal_business_date,terminal_reference,terminal_reference_normalized,terminal_method,terminal_match_state,terminal_report_event_id,terminal_matched_by,terminal_matched_at)=0)
    OR (operation='payment.verify' AND amount>0 AND cash_retained=0 AND num_nonnulls(terminal_id,terminal_business_date,terminal_method,terminal_match_state)=4
      AND btrim(terminal_id)<>'' AND terminal_method IN ('card','knet')
      AND (terminal_reference IS NULL)=(terminal_reference_normalized IS NULL)
      AND (terminal_reference IS NULL OR (btrim(terminal_reference)<>'' AND btrim(terminal_reference_normalized)<>''))
      AND ((terminal_match_state='awaiting_report' AND num_nonnulls(terminal_report_event_id,terminal_matched_by,terminal_matched_at)=0)
        OR (terminal_match_state IN ('unmatched','inconsistent','matched_approved','matched_declined') AND terminal_report_event_id IS NOT NULL
          AND ((terminal_match_state IN ('unmatched','inconsistent') AND num_nonnulls(terminal_matched_by,terminal_matched_at)=0)
            OR (terminal_match_state IN ('matched_approved','matched_declined') AND terminal_reference IS NOT NULL AND terminal_matched_by IS NOT NULL AND terminal_matched_at IS NOT NULL))))
      AND (sale_id IS NULL OR terminal_match_state='matched_approved'))`),
  check('offline_action_format', sql`offline_receipt_no IS NULL OR offline_receipt_no ~ '^OFF-[A-F0-9]{8}-[0-9]{8,}$'`),
  check('offline_action_money', sql`(operation NOT IN ('sale.create','payment.verify') AND amount IS NULL AND currency IS NULL AND cash_retained IS NULL AND offline_receipt_no IS NULL) OR (operation IN ('sale.create','payment.verify') AND currency IS NOT NULL AND currency ~ '^[A-Z]{3}$' AND amount IS NOT NULL AND amount >= 0 AND cash_retained IS NOT NULL AND cash_retained BETWEEN 0 AND amount)`),
  check('offline_action_invoice', sql`sale_id IS NULL OR (restaurant_order_id IS NOT NULL AND operation IN ('sale.create','order.complete','payment.verify'))`),
  uniqueIndex('offline_cash_parent').on(table.tenantId, table.branchId, table.restaurantOrderId, table.id),
  uniqueIndex('offline_action_receipt').on(table.tenantId, table.offlineReceiptNo).where(sql`offline_receipt_no IS NOT NULL`),
  uniqueIndex('offline_cash_source').on(table.tenantId, table.branchId, table.id, table.posOpeningEntryId, table.saleId),
  foreignKey({ name: 'offline_cash_sale_fk', columns: [table.tenantId, table.branchId, table.restaurantOrderId, table.saleId], foreignColumns: [sales.tenantId, sales.branchId, sales.restaurantOrderId, sales.id] }),
  foreignKey({ name: 'offline_cash_receipt_fk', columns: [table.tenantId, table.saleId, table.offlineReceiptNo], foreignColumns: [sales.tenantId, sales.id, sales.offlineReceiptNo] }),
  check('offline_batch_parent', sql`kitchen_order_id IS NULL OR restaurant_order_id IS NOT NULL`),
  foreignKey({name:'offline_action_batch',columns:[table.tenantId,table.restaurantOrderId,table.kitchenOrderId],foreignColumns:[kitchenOrders.tenantId,kitchenOrders.restaurantOrderId,kitchenOrders.id]}),
  foreignKey({ name: 'pos_offline_actions_tenant_fk', columns: [table.tenantId], foreignColumns: [tenants.id] }).onDelete('cascade'),
  foreignKey({ name: 'pos_offline_actions_device_fk', columns: [table.tenantId, table.branchId, table.deviceId], foreignColumns: [posOfflineDevices.tenantId, posOfflineDevices.branchId, posOfflineDevices.id] }).onDelete('cascade'),
  foreignKey({ name: 'pos_offline_actions_grant_fk', columns: [table.tenantId, table.branchId, table.grantId], foreignColumns: [posOfflineGrants.tenantId, posOfflineGrants.branchId, posOfflineGrants.id] }).onDelete('cascade'),
  foreignKey({ name: 'pos_offline_actions_user_fk', columns: [table.tenantId, table.userId], foreignColumns: [users.tenantId, users.id] }),
  foreignKey({ name: 'pos_offline_actions_membership_fk', columns: [table.tenantId, table.membershipId], foreignColumns: [accountTenants.tenantId, accountTenants.id] }),
  foreignKey({ name: 'pos_offline_actions_profile_fk', columns: [table.tenantId, table.branchId, table.posProfileId], foreignColumns: [posProfiles.tenantId, posProfiles.branchId, posProfiles.id] }),
  foreignKey({ name: 'pos_offline_actions_opening_fk', columns: [table.tenantId, table.branchId, table.posOpeningEntryId], foreignColumns: [posOpeningEntries.tenantId, posOpeningEntries.branchId, posOpeningEntries.id] }),
  foreignKey({ name: 'pos_offline_actions_warehouse_fk', columns: [table.tenantId, table.branchId, table.warehouseId], foreignColumns: [warehouses.tenantId, warehouses.branchId, warehouses.id] }),
  foreignKey({ name: 'pos_offline_actions_order_fk', columns: [table.tenantId, table.branchId, table.restaurantOrderId], foreignColumns: [restaurantOrders.tenantId, restaurantOrders.branchId, restaurantOrders.id] }),
  check('pos_offline_actions_rule_0', sql`device_sequence > 0`),
  check('pos_offline_actions_rule_1', sql`operation IN ('order.create','order.update','line.add','line.update','line.remove','kitchen.send','kitchen.handoff','sale.create','order.complete','payment.verify','service.remove')`),
  check('pos_offline_actions_rule_2', sql`origin IN ('online','offline')`),
  check('pos_offline_actions_rule_3', sql`command_digest ~ '^[0-9a-f]{64}$' AND (request_hash IS NULL OR request_hash ~ '^[0-9a-f]{64}$')`),
  check('pos_offline_actions_rule_4', sql`jsonb_typeof(depends_on)='array' AND jsonb_typeof(request_body)='object'`),
  check('pos_offline_actions_rule_5', sql`state IN ('queued','uploading','unknown','blocked','conflict','rejected','quarantined','confirmed','resolved','prepared_uncertain')`),
  uniqueIndex('offline_action_tenant').on(table.tenantId, table.id),
  uniqueIndex('offline_action_parent').on(table.tenantId, table.branchId, table.id),
  uniqueIndex('offline_command_key').on(table.tenantId, table.idempotencyKey),
  uniqueIndex('offline_sequence').on(table.tenantId, table.deviceId, table.deviceSequence),
  uniqueIndex('offline_create_once').on(table.tenantId, table.clientOrderId).where(sql`operation = 'order.create' AND state = 'confirmed'`),
  index('offline_by_state').on(table.tenantId, table.branchId, table.state, table.receivedAt, table.id),
  index('offline_by_pos_opening_entry_id').on(table.tenantId, table.branchId, table.posOpeningEntryId, table.receivedAt, table.id),
  index('offline_by_user_id').on(table.tenantId, table.branchId, table.userId, table.receivedAt, table.id),
  index('offline_by_client_order_id').on(table.tenantId, table.branchId, table.clientOrderId, table.receivedAt, table.id),
])

export const posOfflineReviews = pgTable('pos_offline_reviews', {
  flaggedAt: timestamp('flagged_at', { withTimezone: true }),
  originalAmount: decimal('original_amount', { precision: 14, scale: 3 }),
  unresolvedAmount: decimal('unresolved_amount', { precision: 14, scale: 3 }),
  currency: varchar('currency', { length: 3 }),
  resultSaleId: uuid('result_sale_id'),
  reconciliationReference: varchar('reconciliation_reference', { length: 255 }),
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  actionId: uuid('action_id').notNull(),
  category: varchar('category', { length: 32 }).notNull(),
  reasonCode: varchar('reason_code', { length: 80 }).notNull(),
  state: varchar('state', { length: 40 }).notNull(),
  revision: bigint('revision', { mode: 'number' }).notNull().default(1),
  chainDigest: varchar('chain_digest', { length: 64 }),
  openedAt: timestamp('opened_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  confirmedSnapshot: jsonb('confirmed_snapshot'),
  resolvedBy: uuid('resolved_by'),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  resolution: varchar('resolution', { length: 40 }),
  resolutionReason: text('resolution_reason'),
}, table => [
  check('offline_terminal_flag', sql`flagged_at IS NULL OR category='terminal'`),
  index('offline_terminal_flags').on(table.tenantId, table.branchId, table.flaggedAt).where(sql`flagged_at IS NOT NULL AND resolved_at IS NULL`),
  check('offline_exposure', sql`(original_amount IS NULL AND unresolved_amount IS NULL AND currency IS NULL) OR (original_amount IS NOT NULL AND unresolved_amount IS NOT NULL AND currency IS NOT NULL AND currency ~ '^[A-Z]{3}$' AND unresolved_amount BETWEEN 0 AND original_amount AND (resolved_at IS NULL OR unresolved_amount=0))`),
  foreignKey({ name: 'offline_cash_review_fk', columns: [table.tenantId, table.branchId, table.resultSaleId], foreignColumns: [sales.tenantId, sales.branchId, sales.id] }),
  foreignKey({ name: 'pos_offline_reviews_tenant_fk', columns: [table.tenantId], foreignColumns: [tenants.id] }).onDelete('cascade'),
  foreignKey({ name: 'pos_offline_reviews_action_fk', columns: [table.tenantId, table.branchId, table.actionId], foreignColumns: [posOfflineActions.tenantId, posOfflineActions.branchId, posOfflineActions.id] }).onDelete('cascade'),
  foreignKey({ name: 'pos_offline_reviews_user_fk', columns: [table.tenantId, table.resolvedBy], foreignColumns: [users.tenantId, users.id] }),
  check('pos_offline_reviews_rule_0', sql`category IN ('conflict','quarantine','stock','delivery','late_sale','terminal')`),
  check('pos_offline_reviews_rule_1', sql`revision > 0`),
  check('pos_offline_reviews_rule_2', sql`chain_digest IS NULL OR chain_digest ~ '^[0-9a-f]{64}$'`),
  check('pos_offline_reviews_rule_3', sql`(resolved_at IS NULL AND resolved_by IS NULL AND resolution IS NULL AND resolution_reason IS NULL) OR (resolved_at IS NOT NULL AND resolved_by IS NOT NULL AND resolution IS NOT NULL AND nullif(btrim(resolution_reason),'') IS NOT NULL)`),
  uniqueIndex('offline_case_action').on(table.tenantId, table.actionId),
  uniqueIndex('offline_case_parent').on(table.tenantId, table.branchId, table.id),
  uniqueIndex('offline_case_owner').on(table.tenantId, table.branchId, table.id, table.actionId),
  index('offline_open_cases').on(table.tenantId, table.branchId, table.state, table.openedAt, table.id),
])

export const posOfflineActionEvents = pgTable('pos_offline_action_events', {
  reportReference: varchar('report_reference', { length: 255 }),
  reportTerminalId: varchar('report_terminal_id', { length: 100 }),
  reportBusinessDate: date('report_business_date'),
  coverageFrom: timestamp('coverage_from', { withTimezone: true }),
  coverageTo: timestamp('coverage_to', { withTimezone: true }),
  reportDigest: varchar('report_digest', { length: 64 }),
  openingEntryId: uuid('opening_entry_id'),
  closingEntryId: uuid('closing_entry_id'),
  saleId: uuid('sale_id'),
  currency: varchar('currency', { length: 3 }),
  saleAmount: decimal('sale_amount', { precision: 14, scale: 3 }),
  cashRetained: decimal('cash_retained', { precision: 14, scale: 3 }),
  cashAlreadyCounted: decimal('cash_already_counted', { precision: 14, scale: 3 }),
  cashReceivedSeparately: decimal('cash_received_separately', { precision: 14, scale: 3 }),
  autoPostSales: boolean('auto_post_sales'),
  adjustmentVoucherId: uuid('adjustment_voucher_id'),
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  actionId: uuid('action_id'),
  reviewId: uuid('review_id'),
  eventType: varchar('event_type', { length: 50 }).notNull(),
  actorUserId: uuid('actor_user_id'),
  decisionId: uuid('decision_id'),
  decisionHash: varchar('decision_hash', { length: 64 }),
  decisionResult: jsonb('decision_result'),
  reviewRevision: bigint('review_revision', { mode: 'number' }),
  recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
  details: jsonb('details').notNull(),
}, table => [
  foreignKey({ name: 'offline_report_branch_fk', columns: [table.tenantId, table.branchId], foreignColumns: [branches.tenantId, branches.id] }),
  uniqueIndex('offline_report_identity').on(table.tenantId, table.reportTerminalId, table.reportBusinessDate, table.reportReference),
  uniqueIndex('offline_report_owner').on(table.tenantId, table.branchId, table.reportTerminalId, table.reportBusinessDate, table.id),
  check('offline_report_fields', sql`(event_type='terminal_report' AND action_id IS NULL AND review_id IS NULL AND actor_user_id IS NOT NULL AND decision_id IS NOT NULL
    AND num_nonnulls(report_reference,report_terminal_id,report_business_date,coverage_from,coverage_to,report_digest)=6
    AND btrim(report_reference)<>'' AND btrim(report_terminal_id)<>'' AND coverage_from < coverage_to AND report_digest ~ '^[a-f0-9]{64}$')
    OR (event_type<>'terminal_report' AND action_id IS NOT NULL AND num_nonnulls(report_reference,report_terminal_id,report_business_date,coverage_from,coverage_to,report_digest)=0)`),
  check('offline_late_evidence', sql`(event_type <> 'late_sale_reconciled' AND opening_entry_id IS NULL AND closing_entry_id IS NULL AND sale_id IS NULL AND currency IS NULL AND sale_amount IS NULL AND cash_retained IS NULL AND cash_already_counted IS NULL AND cash_received_separately IS NULL AND auto_post_sales IS NULL AND adjustment_voucher_id IS NULL) OR (event_type = 'late_sale_reconciled' AND opening_entry_id IS NOT NULL AND closing_entry_id IS NOT NULL AND sale_id IS NOT NULL AND currency IS NOT NULL AND sale_amount IS NOT NULL AND cash_retained IS NOT NULL AND cash_already_counted IS NOT NULL AND cash_received_separately IS NOT NULL AND auto_post_sales IS NOT NULL AND actor_user_id IS NOT NULL AND decision_id IS NOT NULL AND action_id IS NOT NULL AND review_id IS NOT NULL AND review_revision IS NOT NULL AND currency ~ '^[A-Z]{3}$' AND cash_already_counted>=0 AND cash_received_separately>=0 AND cash_retained=cash_already_counted+cash_received_separately AND cash_retained<=sale_amount AND (adjustment_voucher_id IS NOT NULL)=(auto_post_sales AND cash_already_counted>0))`),
  uniqueIndex('offline_late_once').on(table.tenantId, table.saleId).where(sql`event_type = 'late_sale_reconciled'`),
  uniqueIndex('customer_alert_once').on(table.tenantId, table.actionId).where(sql`event_type = 'customer_block_sale_honored'`),
  uniqueIndex('offline_adjustment_once').on(table.tenantId, table.adjustmentVoucherId).where(sql`adjustment_voucher_id IS NOT NULL`),
  foreignKey({ name: 'offline_cash_close_fk', columns: [table.tenantId, table.branchId, table.openingEntryId, table.closingEntryId], foreignColumns: [posClosingEntries.tenantId, posClosingEntries.branchId, posClosingEntries.openingEntryId, posClosingEntries.id] }),
  foreignKey({ name: 'offline_cash_event_fk', columns: [table.tenantId, table.branchId, table.actionId, table.openingEntryId, table.saleId], foreignColumns: [posOfflineActions.tenantId, posOfflineActions.branchId, posOfflineActions.id, posOfflineActions.posOpeningEntryId, posOfflineActions.saleId] }),
  foreignKey({ name: 'pos_offline_action_events_tenant_fk', columns: [table.tenantId], foreignColumns: [tenants.id] }).onDelete('cascade'),
  foreignKey({ name: 'pos_offline_action_events_action_fk', columns: [table.tenantId, table.branchId, table.actionId], foreignColumns: [posOfflineActions.tenantId, posOfflineActions.branchId, posOfflineActions.id] }).onDelete('cascade'),
  foreignKey({ name: 'pos_offline_action_events_review_fk', columns: [table.tenantId, table.branchId, table.reviewId, table.actionId], foreignColumns: [posOfflineReviews.tenantId, posOfflineReviews.branchId, posOfflineReviews.id, posOfflineReviews.actionId] }).onDelete('cascade'),
  foreignKey({ name: 'pos_offline_action_events_user_fk', columns: [table.tenantId, table.actorUserId], foreignColumns: [users.tenantId, users.id] }),
  check('pos_offline_action_events_rule_0', sql`review_revision IS NULL OR review_revision > 0`),
  check('pos_offline_action_events_rule_1', sql`(decision_id IS NULL AND decision_hash IS NULL AND decision_result IS NULL) OR (decision_id IS NOT NULL AND decision_hash IS NOT NULL AND decision_hash ~ '^[0-9a-f]{64}$' AND decision_result IS NOT NULL)`),
  uniqueIndex('offline_decision_once').on(table.tenantId, table.decisionId).where(sql`decision_id IS NOT NULL`),
  index('offline_history').on(table.tenantId, table.branchId, table.actionId, table.recordedAt, table.id),
])

// ==================== SALON ATTENDANCE ====================

export const attendanceRecords = pgTable('attendance_records', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  clockInAt: timestamp('clock_in_at', { withTimezone: true }).notNull(),
  clockInTimezone: text('clock_in_timezone').notNull(),
  clockInLocalDate: date('clock_in_local_date').notNull(),
  clockInLocalTime: time('clock_in_local_time').notNull(),
  clockInOffsetMinutes: smallint('clock_in_offset_minutes').notNull(),
  clockOutAt: timestamp('clock_out_at', { withTimezone: true }),
  clockOutTimezone: text('clock_out_timezone'),
  clockOutLocalDate: date('clock_out_local_date'),
  clockOutLocalTime: time('clock_out_local_time'),
  clockOutOffsetMinutes: smallint('clock_out_offset_minutes'),
}, t => [
  unique('attendance_records_tenant_id_key').on(t.tenantId, t.id),
  unique('attendance_records_identity').on(t.tenantId, t.id, t.userId, t.branchId),
  foreignKey({ name: 'attendance_records_user_id_fk', columns: [t.tenantId, t.userId], foreignColumns: [users.tenantId, users.id] }),
  foreignKey({ name: 'attendance_records_branch_id_fk', columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }),
  check('attendance_records_chronology', sql`clock_out_at IS NULL OR clock_out_at >= clock_in_at`),
  check('attendance_records_closure', sql`num_nonnulls(clock_out_at, clock_out_timezone,
    clock_out_local_date, clock_out_local_time, clock_out_offset_minutes) IN (0, 5)`),
  check('attendance_records_zones', sql`clock_in_timezone ~ '[^[:space:]]'
    AND (clock_out_timezone IS NULL OR clock_out_timezone ~ '[^[:space:]]')`),
  check('attendance_records_offsets', sql`clock_in_offset_minutes BETWEEN -720 AND 840
    AND (clock_out_offset_minutes IS NULL OR clock_out_offset_minutes BETWEEN -720 AND 840)`),
  uniqueIndex('attendance_records_one_open').on(t.tenantId, t.userId).where(sql`clock_out_at IS NULL`),
  index('attendance_records_person_history').on(t.tenantId, t.userId, t.clockInAt.desc(), t.id.desc()),
  index('attendance_records_branch').on(t.tenantId, t.branchId, t.clockInAt.desc()),
])

export const attendanceWindowConsumptions = pgTable('attendance_window_consumptions', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  attendanceId: uuid('attendance_id').notNull(),
  action: text('action').$type<'clock_in' | 'clock_out'>().notNull(),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
  recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull(),
  source: text('source').$type<'qr' | 'manual'>().notNull(),
  recordedBy: uuid('recorded_by').notNull(),
  reason: text('reason'),
  windowStart: timestamp('window_start', { withTimezone: true }).notNull(),
  windowEnd: timestamp('window_end', { withTimezone: true }).notNull(),
  windowSeconds: smallint('window_seconds').notNull(),
  signingKeyId: varchar('signing_key_id', { length: 64 }),
  tokenVersion: smallint('token_version'),
  areaVersion: integer('area_version'),
}, t => [
  check('attendance_consumptions_area', sql`area_version IS NULL OR (source = 'qr' AND area_version > 0)`),
  foreignKey({ name: 'attendance_consumptions_user_id_fk', columns: [t.tenantId, t.userId], foreignColumns: [users.tenantId, users.id] }),
  foreignKey({ name: 'attendance_consumptions_branch_id_fk', columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }),
  foreignKey({ name: 'attendance_consumptions_recorded_by_fk', columns: [t.tenantId, t.recordedBy], foreignColumns: [users.tenantId, users.id] }),
  foreignKey({
    name: 'attendance_consumptions_interval_fk',
    columns: [t.tenantId, t.attendanceId, t.userId, t.branchId],
    foreignColumns: [attendanceRecords.tenantId, attendanceRecords.id, attendanceRecords.userId, attendanceRecords.branchId],
  }),
  check('attendance_consumptions_action', sql`action IN ('clock_in', 'clock_out')`),
  check('attendance_consumptions_source', sql`source IN ('qr', 'manual')`),
  check('attendance_consumptions_duration', sql`window_seconds IN (30, 45, 60)`),
  check('attendance_consumptions_end', sql`window_end = window_start + window_seconds * interval '1 second'`),
  check('attendance_consumptions_recording', sql`window_start <= recorded_at AND recorded_at < window_end`),
  check('attendance_consumptions_start_second', sql`window_start = date_trunc('second', window_start)`),
  check('attendance_consumptions_end_second', sql`window_end = date_trunc('second', window_end)`),
  check('attendance_consumptions_effective', sql`occurred_at <= recorded_at`),
  // SQL UNKNOWN passes CHECK. Require signing and manual evidence explicitly and trim ECMAScript whitespace.
  check('attendance_consumptions_evidence', sql`(
    source = 'qr' AND recorded_by = user_id AND reason IS NULL AND occurred_at = recorded_at
    AND signing_key_id IS NOT NULL AND char_length(signing_key_id) BETWEEN 1 AND 64
    AND char_length(btrim(signing_key_id)) > 0 AND token_version IS NOT NULL AND token_version = 1
  ) OR (
    source = 'manual' AND recorded_by <> user_id AND reason IS NOT NULL
    AND char_length(reason) BETWEEN 1 AND 500
    AND reason = btrim(reason, U&'\\0009\\000A\\000B\\000C\\000D\\0020\\00A0\\1680\\2000\\2001\\2002\\2003\\2004\\2005\\2006\\2007\\2008\\2009\\200A\\2028\\2029\\202F\\205F\\3000\\FEFF')
    AND signing_key_id IS NULL AND token_version IS NULL
  )`),
  uniqueIndex('attendance_consumptions_once').on(t.tenantId, t.userId, t.branchId, t.windowStart),
  uniqueIndex('attendance_consumptions_endpoint').on(t.tenantId, t.attendanceId, t.action),
  index('attendance_consumptions_latest').on(t.tenantId, t.userId, t.occurredAt.desc(), t.recordedAt.desc(), t.id.desc()),
  index('attendance_consumptions_branch').on(t.tenantId, t.branchId, t.windowStart.desc()),
  index('attendance_consumptions_recorder').on(t.tenantId, t.recordedBy, t.recordedAt.desc()),
])

export const attendanceQrSettings = pgTable('attendance_qr_settings', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  branchId: uuid('branch_id'),
  rotationSeconds: smallint('rotation_seconds'),
  currentWindowStart: timestamp('current_window_start', { withTimezone: true }),
  currentWindowSeconds: smallint('current_window_seconds'),
  updatedBy: uuid('updated_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  foreignKey({ name: 'attendance_settings_branch_id_fk', columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }),
  foreignKey({ name: 'attendance_settings_updated_by_fk', columns: [t.tenantId, t.updatedBy], foreignColumns: [users.tenantId, users.id] }),
  check('attendance_settings_rotation', sql`rotation_seconds IS NULL OR rotation_seconds IN (30, 45, 60)`),
  check('attendance_settings_default', sql`branch_id IS NOT NULL OR rotation_seconds IS NOT NULL`),
  check('attendance_settings_duration', sql`current_window_seconds IS NULL OR current_window_seconds IN (30, 45, 60)`),
  check('attendance_settings_pair', sql`(current_window_start IS NULL) = (current_window_seconds IS NULL)`),
  check('attendance_settings_branch_window', sql`branch_id IS NOT NULL OR current_window_start IS NULL`),
  check('attendance_settings_whole_second', sql`current_window_start IS NULL OR current_window_start = date_trunc('second', current_window_start)`),
  uniqueIndex('attendance_qr_settings_tenant').on(t.tenantId).where(sql`branch_id IS NULL`),
  uniqueIndex('attendance_qr_settings_branch').on(t.tenantId, t.branchId).where(sql`branch_id IS NOT NULL`),
  index('attendance_qr_settings_actor').on(t.tenantId, t.updatedBy),
])

export const attendanceRateLimits = pgTable('attendance_rate_limits', {
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull(),
  category: text('category').notNull(),
  windowStartedAt: timestamp('window_started_at', { withTimezone: true }).notNull(),
  attempts: integer('attempts').notNull().default(1),
}, t => [
  primaryKey({ name: 'attendance_rate_limits_pkey', columns: [t.tenantId, t.userId, t.category] }),
  foreignKey({ name: 'attendance_limits_user_id_fk', columns: [t.tenantId, t.userId], foreignColumns: [users.tenantId, users.id] }),
  check('attendance_limits_attempts', sql`attempts >= 1`),
  check('attendance_limits_category', sql`category IN ('attendance-issue', 'attendance-scan', 'attendance-settings', 'attendance-correction')`),

])

// Attendance controls (station 4.8)

export const attendancePolicies = pgTable('attendance_policies', {
  tenantId: uuid('tenant_id').primaryKey().references(() => tenants.id, { onDelete: 'cascade' }),
  graceMinutes: integer('grace_minutes'),
  lookbackDays: integer('lookback_days'),
  version: integer('version').notNull(),
  updatedBy: uuid('updated_by').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  foreignKey({ name: 'attendance_policies_updated_by_fk', columns: [t.tenantId, t.updatedBy], foreignColumns: [users.tenantId, users.id] }),
  check('attendance_policies_version', sql`version > 0`),
  check('attendance_policies_configured', sql`grace_minutes IS NOT NULL OR lookback_days IS NOT NULL`),
  check('attendance_policies_grace', sql`grace_minutes >= 0`),
  check('attendance_policies_lookback', sql`lookback_days >= 0`),
])

export const attendanceAreas = pgTable('attendance_areas', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  branchId: uuid('branch_id').notNull(),
  latitude: doublePrecision('latitude').notNull(),
  longitude: doublePrecision('longitude').notNull(),
  radiusM: doublePrecision('radius_m').notNull().default(100),
  version: integer('version').notNull(),
  updatedBy: uuid('updated_by').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  unique('attendance_areas_identity').on(t.tenantId, t.id),
  foreignKey({ name: 'attendance_areas_branch_id_fk', columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }),
  foreignKey({ name: 'attendance_areas_updated_by_fk', columns: [t.tenantId, t.updatedBy], foreignColumns: [users.tenantId, users.id] }),
  check('attendance_areas_version', sql`version > 0`),
  check('attendance_areas_latitude', sql`latitude BETWEEN -90 AND 90`),
  check('attendance_areas_longitude', sql`longitude BETWEEN -180 AND 180`),
  check('attendance_areas_radius', sql`radius_m BETWEEN 25 AND 500`),
  unique('attendance_areas_branch').on(t.tenantId, t.branchId),
])

export const attendancePastGrants = pgTable('attendance_past_grants', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull(),
  enabled: boolean('enabled').notNull(),
  version: integer('version').notNull(),
  updatedBy: uuid('updated_by').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  unique('attendance_grants_identity').on(t.tenantId, t.id),
  foreignKey({ name: 'attendance_grants_user_id_fk', columns: [t.tenantId, t.userId], foreignColumns: [users.tenantId, users.id] }),
  foreignKey({ name: 'attendance_grants_updated_by_fk', columns: [t.tenantId, t.updatedBy], foreignColumns: [users.tenantId, users.id] }),
  check('attendance_grants_version', sql`version > 0`),
  unique('attendance_grants_user').on(t.tenantId, t.userId),
])

export const attendanceShiftDefinitions = pgTable('attendance_shift_definitions', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  branchId: uuid('branch_id').notNull(),
  name: text('name').notNull(),
  startTime: time('start_time').notNull(),
  endTime: time('end_time').notNull(),
  retired: boolean('retired').notNull(),
  version: integer('version').notNull(),
  updatedBy: uuid('updated_by').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  unique('attendance_definitions_identity').on(t.tenantId, t.id),
  foreignKey({ name: 'attendance_definitions_branch_id_fk', columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }),
  foreignKey({ name: 'attendance_definitions_updated_by_fk', columns: [t.tenantId, t.updatedBy], foreignColumns: [users.tenantId, users.id] }),
  check('attendance_definitions_version', sql`version > 0`),
  check('attendance_definitions_name', sql`name <> '' AND name = btrim(name, U&'\\0009\\000A\\000B\\000C\\000D\\0020\\00A0\\1680\\2000\\2001\\2002\\2003\\2004\\2005\\2006\\2007\\2008\\2009\\200A\\2028\\2029\\202F\\205F\\3000\\FEFF')`),
  check('attendance_definitions_hours', sql`start_time < time '24:00' AND end_time < time '24:00' AND start_time <> end_time`),
  unique('attendance_definitions_branch').on(t.tenantId, t.id, t.branchId),
  index('attendance_definitions_list').on(t.tenantId, t.branchId, t.retired, t.name, t.id),
])

export const attendanceOccurrences = pgTable('attendance_occurrences', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  definitionId: uuid('definition_id').notNull(),
  definitionVersion: integer('definition_version').notNull(),
  branchId: uuid('branch_id').notNull(),
  userId: uuid('user_id').notNull(),
  name: text('name').notNull(),
  workingDate: date('working_date').notNull(),
  endDate: date('end_date').notNull(),
  timeZone: text('time_zone').notNull(),
  startTime: time('start_time').notNull(),
  endTime: time('end_time').notNull(),
  startOffsetMinutes: integer('start_offset_minutes').notNull(),
  endOffsetMinutes: integer('end_offset_minutes').notNull(),
  startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
  endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
  graceMinutes: integer('grace_minutes').notNull(),
  policyVersion: integer('policy_version').notNull(),
  publishedBy: uuid('published_by').notNull(),
  publishedAt: timestamp('published_at', { withTimezone: true }).notNull(),
  cancelledBy: uuid('cancelled_by'),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
}, t => [
  unique('attendance_occurrences_identity').on(t.tenantId, t.id),
  foreignKey({ name: 'attendance_occurrences_branch_id_fk', columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }),
  foreignKey({ name: 'attendance_occurrences_user_id_fk', columns: [t.tenantId, t.userId], foreignColumns: [users.tenantId, users.id] }),
  foreignKey({ name: 'attendance_occurrences_published_by_fk', columns: [t.tenantId, t.publishedBy], foreignColumns: [users.tenantId, users.id] }),
  foreignKey({ name: 'attendance_occurrences_cancelled_by_fk', columns: [t.tenantId, t.cancelledBy], foreignColumns: [users.tenantId, users.id] }),
  check('attendance_occurrences_name', sql`name <> '' AND name = btrim(name, U&'\\0009\\000A\\000B\\000C\\000D\\0020\\00A0\\1680\\2000\\2001\\2002\\2003\\2004\\2005\\2006\\2007\\2008\\2009\\200A\\2028\\2029\\202F\\205F\\3000\\FEFF')`),
  check('attendance_occurrences_hours', sql`start_time < time '24:00' AND end_time < time '24:00' AND start_time <> end_time`),
  check('attendance_occurrences_zone', sql`btrim(time_zone, U&'\\0009\\000A\\000B\\000C\\000D\\0020\\00A0\\1680\\2000\\2001\\2002\\2003\\2004\\2005\\2006\\2007\\2008\\2009\\200A\\2028\\2029\\202F\\205F\\3000\\FEFF') <> ''`),
  check('attendance_occurrences_versions', sql`definition_version > 0 AND policy_version > 0`),
  check('attendance_occurrences_grace', sql`grace_minutes >= 0`),
  check('attendance_occurrences_offsets', sql`start_offset_minutes BETWEEN -720 AND 840 AND end_offset_minutes BETWEEN -720 AND 840`),
  check('attendance_occurrences_dates', sql`end_date = working_date + CASE WHEN end_time < start_time THEN 1 ELSE 0 END`),
  check('attendance_occurrences_interval', sql`ends_at > starts_at`),
  check('attendance_occurrences_cancellation', sql`(cancelled_at IS NULL AND cancelled_by IS NULL)
    OR (cancelled_by IS NOT NULL AND cancelled_at IS NOT NULL AND cancelled_at >= published_at)`),
  foreignKey({ name: 'attendance_occurrences_definition_fk', columns: [t.tenantId, t.definitionId, t.branchId],
    foreignColumns: [attendanceShiftDefinitions.tenantId, attendanceShiftDefinitions.id, attendanceShiftDefinitions.branchId] }),
  unique('attendance_occurrences_subject').on(t.tenantId, t.id, t.userId, t.branchId),
  uniqueIndex('attendance_occurrences_day').on(t.tenantId, t.userId, t.workingDate).where(sql`cancelled_at IS NULL`),
  index('attendance_occurrences_conflicts').on(t.tenantId, t.userId, t.startsAt, t.endsAt),
  index('attendance_occurrences_report').on(t.tenantId, t.branchId, t.workingDate, t.userId, t.id),
])

export const attendancePastCorrections = pgTable('attendance_past_corrections', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  recordedBy: uuid('recorded_by').notNull(),
  recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull(),
  reason: text('reason').notNull(),
  kind: text('kind').$type<'clock_in' | 'clock_out' | 'visit'>().notNull(),
  beforeResults: jsonb('before_results').notNull(),
  afterResults: jsonb('after_results').notNull(),
  attendanceId: uuid('attendance_id'),
  startAt: timestamp('start_at', { withTimezone: true }),
  startTimezone: text('start_timezone'),
  startLocalDate: date('start_local_date'),
  startLocalTime: time('start_local_time'),
  startOffsetMinutes: integer('start_offset_minutes'),
  endAt: timestamp('end_at', { withTimezone: true }),
  endTimezone: text('end_timezone'),
  endLocalDate: date('end_local_date'),
  endLocalTime: time('end_local_time'),
  endOffsetMinutes: integer('end_offset_minutes'),
}, t => [
  unique('attendance_corrections_identity').on(t.tenantId, t.id),
  foreignKey({ name: 'attendance_corrections_user_id_fk', columns: [t.tenantId, t.userId], foreignColumns: [users.tenantId, users.id] }),
  foreignKey({ name: 'attendance_corrections_branch_id_fk', columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }),
  foreignKey({ name: 'attendance_corrections_recorded_by_fk', columns: [t.tenantId, t.recordedBy], foreignColumns: [users.tenantId, users.id] }),
  check('attendance_corrections_kind', sql`kind IN ('clock_in', 'clock_out', 'visit')`),
  check('attendance_corrections_recorder', sql`recorded_by <> user_id`),
  check('attendance_corrections_reason', sql`char_length(reason) BETWEEN 1 AND 500 AND reason = btrim(reason, U&'\\0009\\000A\\000B\\000C\\000D\\0020\\00A0\\1680\\2000\\2001\\2002\\2003\\2004\\2005\\2006\\2007\\2008\\2009\\200A\\2028\\2029\\202F\\205F\\3000\\FEFF')`),
  check('attendance_corrections_results', sql`jsonb_typeof(before_results) = 'array' AND jsonb_typeof(after_results) = 'array'`),
  check('attendance_corrections_variant', sql`(
    kind IN ('clock_in', 'clock_out') AND attendance_id IS NOT NULL AND
      start_at IS NULL AND
      start_timezone IS NULL AND
      start_local_date IS NULL AND
      start_local_time IS NULL AND
      start_offset_minutes IS NULL AND
      end_at IS NULL AND
      end_timezone IS NULL AND
      end_local_date IS NULL AND
      end_local_time IS NULL AND
      end_offset_minutes IS NULL
  ) OR (
    kind = 'visit' AND attendance_id IS NULL AND
      start_at IS NOT NULL AND
      start_timezone IS NOT NULL AND
      start_local_date IS NOT NULL AND
      start_local_time IS NOT NULL AND
      start_offset_minutes IS NOT NULL AND
      end_at IS NOT NULL AND
      end_timezone IS NOT NULL AND
      end_local_date IS NOT NULL AND
      end_local_time IS NOT NULL AND
      end_offset_minutes IS NOT NULL AND
      btrim(start_timezone, U&'\\0009\\000A\\000B\\000C\\000D\\0020\\00A0\\1680\\2000\\2001\\2002\\2003\\2004\\2005\\2006\\2007\\2008\\2009\\200A\\2028\\2029\\202F\\205F\\3000\\FEFF') <> '' AND
      btrim(end_timezone, U&'\\0009\\000A\\000B\\000C\\000D\\0020\\00A0\\1680\\2000\\2001\\2002\\2003\\2004\\2005\\2006\\2007\\2008\\2009\\200A\\2028\\2029\\202F\\205F\\3000\\FEFF') <> '' AND
      start_offset_minutes BETWEEN -720 AND 840 AND end_offset_minutes BETWEEN -720 AND 840 AND
      start_at < end_at AND end_at <= recorded_at
  )`),
  foreignKey({ name: 'attendance_corrections_endpoint_fk', columns: [t.tenantId, t.attendanceId, t.kind],
    foreignColumns: [attendanceWindowConsumptions.tenantId, attendanceWindowConsumptions.attendanceId, attendanceWindowConsumptions.action] }),
  foreignKey({ name: 'attendance_corrections_interval_fk', columns: [t.tenantId, t.attendanceId, t.userId, t.branchId],
    foreignColumns: [attendanceRecords.tenantId, attendanceRecords.id, attendanceRecords.userId, attendanceRecords.branchId] }),
  uniqueIndex('attendance_corrections_endpoint').on(t.tenantId, t.attendanceId, t.kind).where(sql`kind <> 'visit'`),
  uniqueIndex('attendance_corrections_visit').on(t.tenantId, t.userId, t.startAt, t.endAt).where(sql`kind = 'visit'`),
  index('attendance_corrections_review').on(t.tenantId, t.branchId, t.recordedAt, t.id),
  index('attendance_corrections_gaps').on(t.tenantId, t.userId, t.startAt, t.endAt),
])

// Station 4.9. Composite references preserve tenant and recorded subject together.
export const leaveApprovalGrants = pgTable('leave_approval_grants', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull(),
  enabled: boolean('enabled').notNull(),
  version: integer('version').notNull(),
  updatedBy: uuid('updated_by').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  unique('leave_approval_grants_identity').on(t.tenantId, t.id),
  foreignKey({ name: 'leave_approval_grants_user_id_fk', columns: [t.tenantId, t.userId],
    foreignColumns: [users.tenantId, users.id] }),
  foreignKey({ name: 'leave_approval_grants_updated_by_fk', columns: [t.tenantId, t.updatedBy],
    foreignColumns: [users.tenantId, users.id] }),
  check('leave_approval_grants_version', sql`version > 0`),
  unique('leave_approval_grants_user').on(t.tenantId, t.userId),
])

export const leaveTypes = pgTable('leave_types', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  paid: boolean('paid').notNull(),
  retired: boolean('retired').notNull().default(false),
  createdBy: uuid('created_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  unique('leave_types_identity').on(t.tenantId, t.id),
  foreignKey({ name: 'leave_types_created_by_fk', columns: [t.tenantId, t.createdBy],
    foreignColumns: [users.tenantId, users.id] }),
  check('leave_types_name', sql`name <> '' AND name = btrim(name) AND name = btrim(name, U&'\\0009\\000A\\000B\\000C\\000D\\0020\\00A0\\1680\\2000\\2001\\2002\\2003\\2004\\2005\\2006\\2007\\2008\\2009\\200A\\2028\\2029\\202F\\205F\\3000\\FEFF')`),
  unique('leave_types_name_key').on(t.tenantId, t.name),
])

export const leaveAllowances = pgTable('leave_allowances', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull(),
  typeId: uuid('type_id').notNull(),
  calendarYear: integer('calendar_year').notNull(),
  openingDays: integer('opening_days').notNull(),
  createdBy: uuid('created_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  unique('leave_allowances_identity').on(t.tenantId, t.id),
  foreignKey({ name: 'leave_allowances_type_id_fk', columns: [t.tenantId, t.typeId],
    foreignColumns: [leaveTypes.tenantId, leaveTypes.id] }),
  foreignKey({ name: 'leave_allowances_user_id_fk', columns: [t.tenantId, t.userId],
    foreignColumns: [users.tenantId, users.id] }),
  foreignKey({ name: 'leave_allowances_created_by_fk', columns: [t.tenantId, t.createdBy],
    foreignColumns: [users.tenantId, users.id] }),
  check('leave_allowances_year', sql`calendar_year BETWEEN 1 AND 9999`),
  check('leave_allowances_opening', sql`opening_days >= 0`),
  unique('leave_allowances_annual').on(t.tenantId, t.userId, t.typeId, t.calendarYear),
  unique('leave_allowances_subject').on(t.tenantId, t.id, t.userId, t.typeId, t.calendarYear),
])

export const leaveRequests = pgTable('leave_requests', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  typeId: uuid('type_id').notNull(),
  typeName: text('type_name').notNull(),
  paid: boolean('paid').notNull(),
  startDate: date('start_date').notNull(),
  endDate: date('end_date').notNull(),
  timeZone: text('time_zone').notNull(),
  submittedAt: timestamp('submitted_at', { withTimezone: true }).notNull().defaultNow(),
  requestReason: text('request_reason'),
  state: text('state').notNull(),
  version: integer('version').notNull(),
}, t => [
  unique('leave_requests_identity').on(t.tenantId, t.id),
  foreignKey({ name: 'leave_requests_type_id_fk', columns: [t.tenantId, t.typeId],
    foreignColumns: [leaveTypes.tenantId, leaveTypes.id] }),
  foreignKey({ name: 'leave_requests_user_id_fk', columns: [t.tenantId, t.userId],
    foreignColumns: [users.tenantId, users.id] }),
  foreignKey({ name: 'leave_requests_branch_id_fk', columns: [t.tenantId, t.branchId],
    foreignColumns: [branches.tenantId, branches.id] }),
  check('leave_requests_name', sql`btrim(type_name, U&'\\0009\\000A\\000B\\000C\\000D\\0020\\00A0\\1680\\2000\\2001\\2002\\2003\\2004\\2005\\2006\\2007\\2008\\2009\\200A\\2028\\2029\\202F\\205F\\3000\\FEFF') <> ''`),
  check('leave_requests_zone', sql`btrim(time_zone, U&'\\0009\\000A\\000B\\000C\\000D\\0020\\00A0\\1680\\2000\\2001\\2002\\2003\\2004\\2005\\2006\\2007\\2008\\2009\\200A\\2028\\2029\\202F\\205F\\3000\\FEFF') <> ''`),
  check('leave_requests_dates', sql`end_date - start_date BETWEEN 0 AND 365`),
  check('leave_requests_reason', sql`request_reason IS NULL OR (request_reason IS NOT NULL AND char_length(request_reason) BETWEEN 1 AND 500 AND request_reason = btrim(request_reason, U&'\\0009\\000A\\000B\\000C\\000D\\0020\\00A0\\1680\\2000\\2001\\2002\\2003\\2004\\2005\\2006\\2007\\2008\\2009\\200A\\2028\\2029\\202F\\205F\\3000\\FEFF'))`),
  check('leave_requests_state', sql`(state = 'pending' AND version = 1)
    OR (state IN ('approved','rejected','withdrawn') AND version = 2)
    OR (state = 'cancelled' AND version = 3)`),
  unique('leave_requests_subject').on(t.tenantId, t.id, t.userId, t.typeId),
  unique('leave_requests_coverage').on(t.tenantId, t.id, t.userId, t.branchId),
  index('leave_requests_queue').on(t.tenantId, t.branchId, t.state, t.startDate, t.id),
  index('leave_requests_history').on(t.tenantId, t.userId, t.submittedAt, t.id),
  index('leave_requests_pending').on(t.tenantId, t.userId, t.state, t.startDate, t.id),
])

export const leaveMovements = pgTable('leave_movements', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  allowanceId: uuid('allowance_id').notNull(),
  userId: uuid('user_id').notNull(),
  typeId: uuid('type_id').notNull(),
  calendarYear: integer('calendar_year').notNull(),
  actorId: uuid('actor_id').notNull(),
  recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
  kind: text('kind').notNull(),
  deltaDays: integer('delta_days').notNull(),
  requestId: uuid('request_id'),
  reason: text('reason'),
}, t => [
  unique('leave_movements_identity').on(t.tenantId, t.id),
  foreignKey({ name: 'leave_movements_allowance_id_fk', columns: [t.tenantId, t.allowanceId, t.userId, t.typeId, t.calendarYear],
    foreignColumns: [leaveAllowances.tenantId, leaveAllowances.id, leaveAllowances.userId, leaveAllowances.typeId, leaveAllowances.calendarYear] }),
  foreignKey({ name: 'leave_movements_request_id_fk', columns: [t.tenantId, t.requestId, t.userId, t.typeId],
    foreignColumns: [leaveRequests.tenantId, leaveRequests.id, leaveRequests.userId, leaveRequests.typeId] }),
  foreignKey({ name: 'leave_movements_user_id_fk', columns: [t.tenantId, t.userId],
    foreignColumns: [users.tenantId, users.id] }),
  foreignKey({ name: 'leave_movements_actor_id_fk', columns: [t.tenantId, t.actorId],
    foreignColumns: [users.tenantId, users.id] }),
  check('leave_movements_actor', sql`actor_id <> user_id`),
  check('leave_movements_kind', sql`(kind = 'adjust' AND delta_days <> 0 AND request_id IS NULL AND reason IS NOT NULL AND char_length(reason) BETWEEN 1 AND 500 AND reason = btrim(reason, U&'\\0009\\000A\\000B\\000C\\000D\\0020\\00A0\\1680\\2000\\2001\\2002\\2003\\2004\\2005\\2006\\2007\\2008\\2009\\200A\\2028\\2029\\202F\\205F\\3000\\FEFF'))
    OR (kind = 'debit' AND delta_days < 0 AND request_id IS NOT NULL AND reason IS NULL)
    OR (kind = 'credit' AND delta_days > 0 AND request_id IS NOT NULL AND reason IS NULL)`),
  uniqueIndex('leave_movements_once').on(t.tenantId, t.allowanceId, t.requestId, t.kind).where(sql`request_id IS NOT NULL`),
  index('leave_movements_history').on(t.tenantId, t.allowanceId, t.recordedAt, t.id),
])

export const leaveDates = pgTable('leave_dates', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  requestId: uuid('request_id').notNull(),
  userId: uuid('user_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  day: date('day').notNull(),
  occurrenceId: uuid('occurrence_id'),
  bindingRevision: text('binding_revision').notNull(),
  active: boolean('active').notNull(),
}, t => [
  unique('leave_dates_identity').on(t.tenantId, t.id),
  foreignKey({ name: 'leave_dates_request_id_fk', columns: [t.tenantId, t.requestId, t.userId, t.branchId],
    foreignColumns: [leaveRequests.tenantId, leaveRequests.id, leaveRequests.userId, leaveRequests.branchId] }),
  foreignKey({ name: 'leave_dates_occurrence_id_fk', columns: [t.tenantId, t.occurrenceId, t.userId, t.branchId],
    foreignColumns: [attendanceOccurrences.tenantId, attendanceOccurrences.id, attendanceOccurrences.userId, attendanceOccurrences.branchId] }),
  foreignKey({ name: 'leave_dates_user_id_fk', columns: [t.tenantId, t.userId],
    foreignColumns: [users.tenantId, users.id] }),
  foreignKey({ name: 'leave_dates_branch_id_fk', columns: [t.tenantId, t.branchId],
    foreignColumns: [branches.tenantId, branches.id] }),
  check('leave_dates_binding', sql`btrim(binding_revision, U&'\\0009\\000A\\000B\\000C\\000D\\0020\\00A0\\1680\\2000\\2001\\2002\\2003\\2004\\2005\\2006\\2007\\2008\\2009\\200A\\2028\\2029\\202F\\205F\\3000\\FEFF') <> ''`),
  unique('leave_dates_day').on(t.tenantId, t.requestId, t.day),
  uniqueIndex('leave_dates_active').on(t.tenantId, t.userId, t.day).where(sql`active`),
  index('leave_dates_branch').on(t.tenantId, t.branchId, t.day, t.userId),
  index('leave_dates_occurrence').on(t.tenantId, t.occurrenceId),
])

export const leaveEvents = pgTable('leave_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  requestId: uuid('request_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  userId: uuid('user_id').notNull(),
  actorId: uuid('actor_id').notNull(),
  state: text('state').notNull(),
  requestVersion: integer('request_version').notNull(),
  recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
  reason: text('reason'),
}, t => [
  unique('leave_events_identity').on(t.tenantId, t.id),
  foreignKey({ name: 'leave_events_request_id_fk', columns: [t.tenantId, t.requestId, t.userId, t.branchId],
    foreignColumns: [leaveRequests.tenantId, leaveRequests.id, leaveRequests.userId, leaveRequests.branchId] }),
  foreignKey({ name: 'leave_events_branch_id_fk', columns: [t.tenantId, t.branchId],
    foreignColumns: [branches.tenantId, branches.id] }),
  foreignKey({ name: 'leave_events_user_id_fk', columns: [t.tenantId, t.userId],
    foreignColumns: [users.tenantId, users.id] }),
  foreignKey({ name: 'leave_events_actor_id_fk', columns: [t.tenantId, t.actorId],
    foreignColumns: [users.tenantId, users.id] }),
  check('leave_events_state', sql`(state = 'pending' AND request_version = 1)
    OR (state IN ('approved','rejected','withdrawn') AND request_version = 2)
    OR (state = 'cancelled' AND request_version = 3)`),
  check('leave_events_actor', sql`(state IN ('pending','withdrawn')) = (actor_id = user_id)`),
  check('leave_events_reason', sql`(state IN ('rejected','cancelled') AND reason IS NOT NULL AND char_length(reason) BETWEEN 1 AND 500 AND reason = btrim(reason, U&'\\0009\\000A\\000B\\000C\\000D\\0020\\00A0\\1680\\2000\\2001\\2002\\2003\\2004\\2005\\2006\\2007\\2008\\2009\\200A\\2028\\2029\\202F\\205F\\3000\\FEFF'))
    OR (state NOT IN ('rejected','cancelled') AND reason IS NULL)`),
  unique('leave_events_version').on(t.tenantId, t.requestId, t.requestVersion),
  unique('leave_events_subject').on(t.tenantId, t.id, t.userId),
  index('leave_events_history').on(t.tenantId, t.userId, t.recordedAt, t.id),
])

export const leaveDecisionNotices = pgTable('leave_decision_notices', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  eventId: uuid('event_id').notNull(),
  userId: uuid('user_id').notNull(),
  recipientAccountId: uuid('recipient_account_id').notNull(),
  notificationId: uuid('notification_id').notNull().defaultRandom(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  unique('leave_decision_notices_identity').on(t.tenantId, t.id),
  foreignKey({ name: 'leave_decision_notices_event_id_fk', columns: [t.tenantId, t.eventId, t.userId],
    foreignColumns: [leaveEvents.tenantId, leaveEvents.id, leaveEvents.userId] }),
  foreignKey({ name: 'leave_decision_notices_user_id_fk', columns: [t.tenantId, t.userId],
    foreignColumns: [users.tenantId, users.id] }),
  unique('leave_decision_notices_event').on(t.tenantId, t.eventId),
  unique('leave_decision_notices_inbox').on(t.notificationId),
])

export const overtimeDecisions = pgTable('overtime_decisions', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  occurrenceId: uuid('occurrence_id').notNull(),
  userId: uuid('user_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  sourceRevision: text('source_revision').notNull(),
  proposedMinutes: integer('proposed_minutes').notNull(),
  approvedMinutes: integer('approved_minutes').notNull(),
  decision: text('decision').notNull(),
  reason: text('reason'),
  decidedBy: uuid('decided_by').notNull(),
  decidedAt: timestamp('decided_at', { withTimezone: true }).notNull().defaultNow(),
  supersedesId: uuid('supersedes_id'),
  replacementReason: text('replacement_reason'),
}, t => [
  unique('overtime_decisions_identity').on(t.tenantId, t.id),
  foreignKey({ name: 'overtime_decisions_occurrence_id_fk', columns: [t.tenantId, t.occurrenceId, t.userId, t.branchId],
    foreignColumns: [attendanceOccurrences.tenantId, attendanceOccurrences.id, attendanceOccurrences.userId, attendanceOccurrences.branchId] }),
  foreignKey({ name: 'overtime_decisions_supersedes_id_fk', columns: [t.tenantId, t.supersedesId, t.occurrenceId, t.sourceRevision],
    foreignColumns: [t.tenantId, t.id, t.occurrenceId, t.sourceRevision] }),
  foreignKey({ name: 'overtime_decisions_user_id_fk', columns: [t.tenantId, t.userId],
    foreignColumns: [users.tenantId, users.id] }),
  foreignKey({ name: 'overtime_decisions_branch_id_fk', columns: [t.tenantId, t.branchId],
    foreignColumns: [branches.tenantId, branches.id] }),
  foreignKey({ name: 'overtime_decisions_decided_by_fk', columns: [t.tenantId, t.decidedBy],
    foreignColumns: [users.tenantId, users.id] }),
  check('overtime_decisions_actor', sql`decided_by <> user_id`),
  check('overtime_decisions_digest', sql`source_revision ~ '^ot:v1:[0-9a-f]{64}$'`),
  check('overtime_decisions_minutes', sql`proposed_minutes > 0 AND approved_minutes BETWEEN 0 AND proposed_minutes`),
  check('overtime_decisions_decision', sql`(decision = 'approved' AND approved_minutes = proposed_minutes AND reason IS NULL)
    OR (((decision = 'partial' AND approved_minutes > 0 AND approved_minutes < proposed_minutes)
      OR (decision = 'rejected' AND approved_minutes = 0)) AND reason IS NOT NULL AND char_length(reason) BETWEEN 1 AND 500 AND reason = btrim(reason, U&'\\0009\\000A\\000B\\000C\\000D\\0020\\00A0\\1680\\2000\\2001\\2002\\2003\\2004\\2005\\2006\\2007\\2008\\2009\\200A\\2028\\2029\\202F\\205F\\3000\\FEFF'))`),
  check('overtime_decisions_replacement', sql`(supersedes_id IS NULL AND replacement_reason IS NULL)
    OR (supersedes_id IS NOT NULL AND supersedes_id <> id AND replacement_reason IS NOT NULL AND char_length(replacement_reason) BETWEEN 1 AND 500 AND replacement_reason = btrim(replacement_reason, U&'\\0009\\000A\\000B\\000C\\000D\\0020\\00A0\\1680\\2000\\2001\\2002\\2003\\2004\\2005\\2006\\2007\\2008\\2009\\200A\\2028\\2029\\202F\\205F\\3000\\FEFF'))`),
  unique('overtime_decisions_source').on(t.tenantId, t.id, t.occurrenceId, t.sourceRevision),
  uniqueIndex('overtime_decisions_initial').on(t.tenantId, t.occurrenceId, t.sourceRevision).where(sql`supersedes_id IS NULL`),
  uniqueIndex('overtime_decisions_successor').on(t.tenantId, t.supersedesId).where(sql`supersedes_id IS NOT NULL`),
  index('overtime_decisions_history').on(t.tenantId, t.branchId, t.userId, t.decidedAt, t.id),
])

export const serviceBookingBuffers = pgTable('service_booking_buffers', {
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  itemId: uuid('item_id').notNull(),
  updatedBy: uuid('updated_by').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  version: integer('version').default(1).notNull(),
  bufferMinutes: integer('buffer_minutes').default(0).notNull(),
}, (table) => [
  primaryKey({ columns: [table.tenantId, table.itemId] }),
  foreignKey({ name: 'service_booking_buffers_item_fk', columns: [table.tenantId, table.itemId],
    foreignColumns: [items.tenantId, items.id] }),
  foreignKey({ name: 'service_booking_buffers_actor_fk', columns: [table.tenantId, table.updatedBy],
    foreignColumns: [users.tenantId, users.id] }),
  check('service_booking_buffers_version', sql`version > 0`),
  check('service_booking_buffers_minutes', sql`buffer_minutes BETWEEN 0 AND 1440`),
])

// Migration 0178 installs service_appointments_staff_excl over the half-open
// staff reservation through cleanup. Its implicit GiST index and the new
// tables' RLS and ACLs are owned by the migration.

export const serviceAppointments = pgTable('service_appointments', {
  ...sourcePolicy(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  id: uuid('id').primaryKey().defaultRandom(),
  branchId: uuid('branch_id').notNull(),
  staffUserId: uuid('staff_user_id').notNull(),
  customerId: uuid('customer_id').notNull(),
  createdBy: uuid('created_by').notNull(),
  version: integer('version').default(1).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  status: appointmentStatusEnum('status').default('scheduled').notNull(),
  scheduledDate: date('scheduled_date').notNull(),
  scheduledTime: time('scheduled_time').notNull(),
  timeZone: text('time_zone').notNull(),
  offsetMinutes: integer('offset_minutes').notNull(),
  startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
  durationMinutes: integer('duration_minutes').notNull(),
  bufferMinutes: integer('buffer_minutes').notNull(),
  blockedUntil: timestamp('blocked_until', { withTimezone: true }).notNull(),
}, (table) => [
  unique('service_appointments_tenant_id_id_key').on(table.tenantId, table.id),
  foreignKey({ name: 'service_appointments_branch_fk', columns: [table.tenantId, table.branchId],
    foreignColumns: [branches.tenantId, branches.id] }),
  foreignKey({ name: 'service_appointments_staff_fk', columns: [table.tenantId, table.staffUserId],
    foreignColumns: [users.tenantId, users.id] }),
  foreignKey({ name: 'service_appointments_customer_fk', columns: [table.tenantId, table.customerId],
    foreignColumns: [customers.tenantId, customers.id] }),
  foreignKey({ name: 'service_appointments_actor_fk', columns: [table.tenantId, table.createdBy],
    foreignColumns: [users.tenantId, users.id] }),
  index('service_appointments_agenda_idx').on(table.tenantId, table.branchId, table.startsAt, table.id),
  index('service_appointments_staff_idx').on(table.tenantId, table.staffUserId, table.startsAt, table.id),
  check('service_appointments_version', sql`version > 0`),
  check('service_appointments_clock', sql`isfinite(scheduled_date) AND scheduled_time < time '24:00' AND extract(second FROM scheduled_time) = 0`),
  check('service_appointments_zone', sql`btrim(time_zone, U&'\\0009\\000A\\000B\\000C\\000D\\0020\\00A0\\1680\\2000\\2001\\2002\\2003\\2004\\2005\\2006\\2007\\2008\\2009\\200A\\2028\\2029\\202F\\205F\\3000\\FEFF') <> ''`),
  check('service_appointments_offset', sql`offset_minutes BETWEEN -720 AND 840`),
  check('service_appointments_wall', sql`CASE WHEN isfinite(scheduled_date) AND isfinite(starts_at)
    THEN (starts_at AT TIME ZONE 'UTC') = scheduled_date + scheduled_time - offset_minutes * interval '1 minute'
    ELSE false END`),
  check('service_appointments_minutes', sql`duration_minutes > 0 AND buffer_minutes >= 0`),
  check('service_appointments_interval', sql`CASE WHEN isfinite(starts_at) AND isfinite(blocked_until)
    THEN blocked_until > starts_at
      AND blocked_until - starts_at = (duration_minutes::bigint + buffer_minutes) * interval '1 minute'
    ELSE false END`),
  uniqueIndex('policy_owner_service_appointments').on(table.tenantId, table.id),
  check('service_appointments_policy_cursor_valid', sql`policy_cursor >= 0`),
  check('service_appointments_policy_revision_valid', sql`policy_revision >= 0`),
])

export const serviceAppointmentLines = pgTable('service_appointment_lines', {
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  appointmentId: uuid('appointment_id').notNull(),
  itemId: uuid('item_id').notNull(),
  position: integer('position').notNull(),
  serviceName: text('service_name').notNull(),
  durationMinutes: integer('duration_minutes').notNull(),
  bufferMinutes: integer('buffer_minutes').notNull(),
}, (table) => [
  primaryKey({ columns: [table.tenantId, table.appointmentId, table.position] }),
  foreignKey({ name: 'service_appointment_lines_appointment_fk', columns: [table.tenantId, table.appointmentId],
    foreignColumns: [serviceAppointments.tenantId, serviceAppointments.id] }),
  foreignKey({ name: 'service_appointment_lines_item_fk', columns: [table.tenantId, table.itemId],
    foreignColumns: [items.tenantId, items.id] }),
  check('service_appointment_lines_position', sql`position > 0`),
  check('service_appointment_lines_duration', sql`duration_minutes > 0`),
  check('service_appointment_lines_buffer', sql`buffer_minutes BETWEEN 0 AND 1440`),
])

export const serviceAppointmentEvents = pgTable('service_appointment_events', {
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  appointmentId: uuid('appointment_id').notNull(),
  version: integer('version').notNull(),
  actorId: uuid('actor_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  staffUserId: uuid('staff_user_id').notNull(),
  status: appointmentStatusEnum('status').notNull(),
  startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
  blockedUntil: timestamp('blocked_until', { withTimezone: true }).notNull(),
  recordedAt: timestamp('recorded_at', { withTimezone: true }).defaultNow().notNull(),
  kind: text('kind').notNull(),
  reason: text('reason'),
}, (table) => [
  primaryKey({ columns: [table.tenantId, table.appointmentId, table.version] }),
  foreignKey({ name: 'service_appointment_events_appointment_fk', columns: [table.tenantId, table.appointmentId],
    foreignColumns: [serviceAppointments.tenantId, serviceAppointments.id] }),
  foreignKey({ name: 'service_appointment_events_actor_fk', columns: [table.tenantId, table.actorId],
    foreignColumns: [users.tenantId, users.id] }),
  foreignKey({ name: 'service_appointment_events_branch_fk', columns: [table.tenantId, table.branchId],
    foreignColumns: [branches.tenantId, branches.id] }),
  foreignKey({ name: 'service_appointment_events_staff_fk', columns: [table.tenantId, table.staffUserId],
    foreignColumns: [users.tenantId, users.id] }),
  check('service_appointment_events_version', sql`version > 0`),
  check('service_appointment_events_interval', sql`isfinite(starts_at) AND isfinite(blocked_until) AND blocked_until > starts_at`),
  check('service_appointment_events_kind', sql`(kind = 'created' AND status = 'scheduled')
    OR (kind = 'moved' AND status IN ('scheduled', 'confirmed'))
    OR (kind IN ('confirmed', 'arrived', 'completed', 'cancelled', 'no_show') AND kind = status::text)`),
  check('service_appointment_events_reason', sql`(kind = 'cancelled' AND reason IS NOT NULL
    AND char_length(reason) BETWEEN 1 AND 500 AND reason = btrim(reason, U&'\\0009\\000A\\000B\\000C\\000D\\0020\\00A0\\1680\\2000\\2001\\2002\\2003\\2004\\2005\\2006\\2007\\2008\\2009\\200A\\2028\\2029\\202F\\205F\\3000\\FEFF'))
    OR (kind <> 'cancelled' AND reason IS NULL)`),
])

export const serviceWaitlistEntries = pgTable('service_waitlist_entries', {
  ...sourcePolicy(),
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  version: integer('version').notNull().default(1),
  branchId: uuid('branch_id').notNull(),
  itemId: uuid('item_id').notNull(),
  customerId: uuid('customer_id'),
  createdBy: uuid('created_by').notNull(),
  appointmentId: uuid('appointment_id'),
  contactName: text('contact_name'),
  phone: text('phone'),
  email: text('email'),
  identityKey: text('identity_key').notNull(),
  state: text('state').notNull(),
  preferredDate: date('preferred_date').notNull(),
  joinedAt: timestamp('joined_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique('service_waitlist_entries_tenant_id_id_key').on(table.tenantId, table.id),
  check('service_waitlist_entries_timestamps', sql`isfinite(created_at) AND isfinite(updated_at) AND version > 0`),
  foreignKey({ name: 'deposit_waitlist_branch_id_fk', columns: [table.tenantId, table.branchId],
    foreignColumns: [branches.tenantId, branches.id] }),
  foreignKey({ name: 'deposit_waitlist_item_id_fk', columns: [table.tenantId, table.itemId],
    foreignColumns: [items.tenantId, items.id] }),
  foreignKey({ name: 'deposit_waitlist_customer_id_fk', columns: [table.tenantId, table.customerId],
    foreignColumns: [customers.tenantId, customers.id] }),
  foreignKey({ name: 'deposit_waitlist_created_by_fk', columns: [table.tenantId, table.createdBy],
    foreignColumns: [users.tenantId, users.id] }),
  foreignKey({ name: 'deposit_waitlist_appointment_id_fk', columns: [table.tenantId, table.appointmentId],
    foreignColumns: [serviceAppointments.tenantId, serviceAppointments.id] }),
  check('service_waitlist_identity', sql`btrim(identity_key) <> '' AND (customer_id IS NOT NULL
    OR COALESCE(btrim(phone), '') <> '' OR COALESCE(btrim(email), '') <> '')`),
  check('service_waitlist_state', sql`state IN ('waiting', 'booked', 'withdrawn') AND ((state = 'booked') = (appointment_id IS NOT NULL))`),
  check('service_waitlist_schedule', sql`isfinite(joined_at) AND isfinite(preferred_date)`),
  uniqueIndex('service_waitlist_active_key').on(table.tenantId, table.identityKey, table.itemId, table.preferredDate).where(sql`state = 'waiting'`),
  uniqueIndex('service_waitlist_appointment_key').on(table.tenantId, table.appointmentId).where(sql`appointment_id IS NOT NULL`),
  index('service_waitlist_waiting_idx').on(table.tenantId, table.branchId, table.preferredDate, table.joinedAt, table.id).where(sql`state = 'waiting'`),
  uniqueIndex('policy_owner_service_waitlist_entries').on(table.tenantId, table.id),
  check('service_waitlist_entries_policy_cursor_valid', sql`policy_cursor >= 0`),
  check('service_waitlist_entries_policy_revision_valid', sql`policy_revision >= 0`),
])

export const serviceDeposits = pgTable('service_deposits', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  version: integer('version').notNull().default(1),
  appointmentId: uuid('appointment_id').notNull(),
  customerId: uuid('customer_id').notNull(),
  collectingBranchId: uuid('collecting_branch_id'),
  earnedBranchId: uuid('earned_branch_id'),
  saleId: uuid('sale_id'),
  createdBy: uuid('created_by').notNull(),
  quoteLines: jsonb('quote_lines').notNull(),
  quotedTotal: decimal('quoted_total', { precision: 14, scale: 3 }).notNull(),
  agreedAmount: decimal('agreed_amount', { precision: 14, scale: 3 }).notNull(),
  currency: varchar('currency', { length: 3 }).notNull(),
  state: text('state').notNull(),
  collected: decimal('collected', { precision: 14, scale: 3 }).notNull().default('0'),
  applied: decimal('applied', { precision: 14, scale: 3 }).notNull().default('0'),
  refunded: decimal('refunded', { precision: 14, scale: 3 }).notNull().default('0'),
  credited: decimal('credited', { precision: 14, scale: 3 }).notNull().default('0'),
  refundReserved: decimal('refund_reserved', { precision: 14, scale: 3 }).notNull().default('0'),
}, (table) => [
  unique('service_deposits_tenant_id_id_key').on(table.tenantId, table.id),
  check('service_deposits_timestamps', sql`isfinite(created_at) AND isfinite(updated_at) AND version > 0`),
  foreignKey({ name: 'service_deposits_appointment_id_fk', columns: [table.tenantId, table.appointmentId],
    foreignColumns: [serviceAppointments.tenantId, serviceAppointments.id] }),
  foreignKey({ name: 'service_deposits_customer_id_fk', columns: [table.tenantId, table.customerId],
    foreignColumns: [customers.tenantId, customers.id] }),
  foreignKey({ name: 'service_deposits_collecting_branch_id_fk', columns: [table.tenantId, table.collectingBranchId],
    foreignColumns: [branches.tenantId, branches.id] }),
  foreignKey({ name: 'service_deposits_earned_branch_id_fk', columns: [table.tenantId, table.earnedBranchId],
    foreignColumns: [branches.tenantId, branches.id] }),
  foreignKey({ name: 'service_deposits_sale_id_fk', columns: [table.tenantId, table.saleId],
    foreignColumns: [sales.tenantId, sales.id] }),
  foreignKey({ name: 'service_deposits_created_by_fk', columns: [table.tenantId, table.createdBy],
    foreignColumns: [users.tenantId, users.id] }),
  uniqueIndex('service_deposits_appointment_key').on(table.tenantId, table.appointmentId),
  uniqueIndex('service_deposits_sale_key').on(table.tenantId, table.saleId).where(sql`sale_id IS NOT NULL`),
  index('service_deposits_customer_idx').on(table.tenantId, table.customerId),
  check('service_deposits_quote', sql`jsonb_typeof(quote_lines) = 'array' AND agreed_amount BETWEEN 0 AND quoted_total
    AND quoted_total < 'Infinity'::numeric AND currency IN ('KWD', 'BHD', 'OMR', 'SAR', 'AED', 'QAR')`),
  check('service_deposits_totals', sql`(collected >= 0 AND collected < 'Infinity'::numeric)
    AND (applied >= 0 AND applied < 'Infinity'::numeric)
    AND (refunded >= 0 AND refunded < 'Infinity'::numeric)
    AND (credited >= 0 AND credited < 'Infinity'::numeric)
    AND (refund_reserved >= 0 AND refund_reserved < 'Infinity'::numeric)`),
  check('service_deposits_liability_cap', sql`applied + refunded + credited + refund_reserved <= collected`),
  check('service_deposits_application', sql`(sale_id IS NULL) = (earned_branch_id IS NULL) AND (applied = 0 OR sale_id IS NOT NULL)`),
  check('service_deposits_state', sql`
    (state = 'zero' AND collected = 0 AND collecting_branch_id IS NULL)
    OR (state IN ('awaiting', 'link_pending', 'unpaid_closed') AND agreed_amount > 0 AND collected = 0 AND collecting_branch_id IS NULL)
    OR (collected > 0 AND collecting_branch_id IS NOT NULL AND (
      (state IN ('held', 'decision_due') AND collected > applied + refunded + credited + refund_reserved)
      OR state = 'refund_due'
      OR (state = 'settled' AND refund_reserved = 0)
    ))`),
])

export const serviceDepositEvents = pgTable('service_deposit_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  insertedXact: text('inserted_xact').notNull().default(sql`pg_current_xact_id()::text`),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  depositId: uuid('deposit_id').notNull(),
  operationId: uuid('operation_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  actorId: uuid('actor_id'),
  approverId: uuid('approver_id'),
  posOpeningEntryId: uuid('pos_opening_entry_id'),
  gatewayTransactionId: uuid('gateway_transaction_id'),
  refundId: uuid('refund_id'),
  sourceEventId: uuid('source_event_id'),
  saleId: uuid('sale_id'),
  creditTransactionId: uuid('credit_transaction_id'),
  advanceAccountId: uuid('advance_account_id'),
  tenderAccountId: uuid('tender_account_id'),
  fromBranchId: uuid('from_branch_id'),
  toBranchId: uuid('to_branch_id'),
  kind: text('kind').notNull(),
  actorKind: text('actor_kind').notNull(),
  reason: text('reason'),
  method: text('method'),
  postingState: text('posting_state').notNull(),
  reference: text('reference'),
  transferReference: text('transfer_reference'),
  sequence: integer('sequence').notNull(),
  amount: decimal('amount', { precision: 14, scale: 3 }).notNull(),
  currency: varchar('currency', { length: 3 }).notNull(),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
  salonWamdMobileSnapshot: varchar('salon_wamd_mobile_snapshot', { length: 16 }),
  approvalEvidence: jsonb('approval_evidence'),
}, (table) => [
  unique('service_deposit_events_tenant_id_id_key').on(table.tenantId, table.id),
  check('service_deposit_events_timestamps', sql`isfinite(created_at)`),
  unique('service_deposit_events_source_key').on(table.tenantId, table.depositId, table.id),
  unique('service_deposit_events_operation_key')
    .on(table.tenantId, table.depositId, table.operationId, table.kind, table.sourceEventId).nullsNotDistinct(),
  foreignKey({ name: 'deposit_events_deposit_id_fk', columns: [table.tenantId, table.depositId],
    foreignColumns: [serviceDeposits.tenantId, serviceDeposits.id] }),
  foreignKey({ name: 'deposit_events_branch_id_fk', columns: [table.tenantId, table.branchId],
    foreignColumns: [branches.tenantId, branches.id] }),
  foreignKey({ name: 'deposit_events_actor_id_fk', columns: [table.tenantId, table.actorId],
    foreignColumns: [users.tenantId, users.id] }),
  foreignKey({ name: 'deposit_events_approver_id_fk', columns: [table.tenantId, table.approverId],
    foreignColumns: [users.tenantId, users.id] }),
  foreignKey({ name: 'deposit_events_sale_id_fk', columns: [table.tenantId, table.saleId],
    foreignColumns: [sales.tenantId, sales.id] }),
  foreignKey({ name: 'deposit_events_credit_transaction_id_fk', columns: [table.tenantId, table.creditTransactionId],
    foreignColumns: [customerCreditTransactions.tenantId, customerCreditTransactions.id] }),
  foreignKey({ name: 'deposit_events_advance_account_id_fk', columns: [table.tenantId, table.advanceAccountId],
    foreignColumns: [chartOfAccounts.tenantId, chartOfAccounts.id] }),
  foreignKey({ name: 'deposit_events_tender_account_id_fk', columns: [table.tenantId, table.tenderAccountId],
    foreignColumns: [chartOfAccounts.tenantId, chartOfAccounts.id] }),
  foreignKey({ name: 'deposit_events_from_branch_id_fk', columns: [table.tenantId, table.fromBranchId],
    foreignColumns: [branches.tenantId, branches.id] }),
  foreignKey({ name: 'deposit_events_to_branch_id_fk', columns: [table.tenantId, table.toBranchId],
    foreignColumns: [branches.tenantId, branches.id] }),
  foreignKey({ name: 'deposit_events_shift_fk', columns: [table.tenantId, table.branchId, table.posOpeningEntryId],
    foreignColumns: [posOpeningEntries.tenantId, posOpeningEntries.branchId, posOpeningEntries.id] }),
  foreignKey({ name: 'deposit_events_gateway_fk', columns: [table.tenantId, table.depositId, table.gatewayTransactionId],
    foreignColumns: [gatewayTransactions.tenantId, gatewayTransactions.depositId, gatewayTransactions.id] }),
  foreignKey({ name: 'deposit_events_refund_fk', columns: [table.tenantId, table.depositId, table.refundId],
    foreignColumns: [serviceDepositRefunds.tenantId, serviceDepositRefunds.depositId, serviceDepositRefunds.id] }),
  foreignKey({ name: 'deposit_events_source_fk', columns: [table.tenantId, table.depositId, table.sourceEventId],
    foreignColumns: [table.tenantId, table.depositId, table.id] }),
  uniqueIndex('service_deposit_event_sequence_key').on(table.tenantId, table.depositId, table.sequence),
  uniqueIndex('service_deposit_event_initial_key').on(table.tenantId, table.depositId).where(sql`kind = 'collect'`),
  uniqueIndex('service_deposit_event_gateway_key').on(table.tenantId, table.gatewayTransactionId).where(sql`gateway_transaction_id IS NOT NULL`),
  // Station 4.11 (Carbon round 5, finding 2): a payout that is funded by
  // more than one receipt is written as ONE event per receipt, and every
  // event names the receipt it came from: the key carries the receipt, so
  // the events of one payout never collide with each other.
  uniqueIndex('service_deposit_event_refund_key').on(table.tenantId, table.refundId, table.sourceEventId).where(sql`kind = 'refund' AND source_event_id IS NOT NULL`),
  uniqueIndex('service_deposit_event_refund_null_source_key').on(table.tenantId, table.refundId).where(sql`kind = 'refund' AND source_event_id IS NULL`),
  uniqueIndex('service_deposit_event_cash_voucher_key').on(table.tenantId, table.branchId, table.reference, table.sourceEventId)
    .where(sql`kind = 'refund' AND method = 'cash' AND source_event_id IS NOT NULL`),
  uniqueIndex('service_deposit_event_cash_voucher_null_source_key').on(table.tenantId, table.branchId, table.reference).where(sql`kind = 'refund' AND method = 'cash' AND source_event_id IS NULL`),
  uniqueIndex('service_deposit_event_credit_key').on(table.tenantId, table.creditTransactionId, table.sourceEventId).where(sql`credit_transaction_id IS NOT NULL AND source_event_id IS NOT NULL`),
  uniqueIndex('service_deposit_event_credit_null_source_key').on(table.tenantId, table.creditTransactionId).where(sql`credit_transaction_id IS NOT NULL AND source_event_id IS NULL`),
  uniqueIndex('service_deposit_event_apply_key').on(table.tenantId, table.saleId, table.sourceEventId).where(sql`kind = 'apply'`),
  // The database prints the list of the kinds as an ANY over an array, so
  // the predicate is written the way the catalog reads it back.
  uniqueIndex('service_deposit_event_approval_key').on(table.tenantId, table.sourceEventId).where(sql`(kind = ANY (ARRAY['adjust_in', 'waive']) OR (kind = 'decision' AND approver_id IS NOT NULL))`),
  uniqueIndex('service_deposit_event_transfer_key').on(table.tenantId, table.tenderAccountId,
    sql`(CASE WHEN kind = 'refund' THEN 'out' ELSE 'in' END)`, sql`lower(btrim(transfer_reference))`)
    .where(sql`transfer_reference IS NOT NULL AND kind <> 'refund'`),
  // Station 4.11 (Carbon round 6, finding 1): a payout that is funded by more than one receipt
  // writes one event per receipt with the same reference, so the outbound key names the
  // receipt it came from; the instruction of the request keeps ONE reference per payout.
  uniqueIndex('service_deposit_event_refund_transfer_key').on(table.tenantId, table.tenderAccountId,
    sql`lower(btrim(transfer_reference))`, table.sourceEventId)
    .where(sql`kind = 'refund' AND transfer_reference IS NOT NULL`),
  index('service_deposit_event_branch_idx').on(table.tenantId, table.branchId, table.occurredAt),
  index('service_deposit_event_shift_idx').on(table.tenantId, table.posOpeningEntryId, table.method).where(sql`pos_opening_entry_id IS NOT NULL`),
  check('service_deposit_event_amount', sql`sequence > 0 AND isfinite(occurred_at) AND currency IN ('KWD', 'BHD', 'OMR', 'SAR', 'AED', 'QAR')
    AND ((kind IN ('collect', 'adjust_in', 'apply', 'unapply', 'refund', 'credit') AND amount > 0 AND amount < 'Infinity'::numeric)
      OR (kind IN ('move', 'waive', 'decision', 'approve') AND amount = 0))`),
  check('service_deposit_event_actor', sql`(actor_kind = 'staff' AND actor_id IS NOT NULL) OR
    (actor_kind = 'gateway' AND method IS NOT DISTINCT FROM 'online')`),
  check('service_deposit_event_move', sql`(kind = 'move' AND from_branch_id IS NOT NULL AND to_branch_id IS NOT NULL
    AND from_branch_id <> to_branch_id) OR (kind <> 'move' AND from_branch_id IS NULL AND to_branch_id IS NULL)`),
  check('service_deposit_event_approval', sql`
    (kind NOT IN ('waive', 'approve', 'adjust_in') OR
      (approver_id IS NOT NULL AND COALESCE(btrim(reason), '') <> ''))
    AND (kind <> 'adjust_in' OR source_event_id IS NOT NULL)
    AND ((kind IN ('approve', 'waive') AND approval_evidence IS NOT NULL AND jsonb_typeof(approval_evidence) = 'object')
      OR (kind NOT IN ('approve', 'waive') AND approval_evidence IS NULL))`),
  check('service_deposit_event_posting', sql`posting_state IN ('posted', 'disabled', 'not_applicable')
    AND (posting_state <> 'posted' OR advance_account_id IS NOT NULL)
    AND ((kind IN ('apply', 'unapply', 'refund', 'credit')) = (source_event_id IS NOT NULL) OR (kind IN ('adjust_in', 'waive') OR (kind = 'decision' AND approver_id IS NOT NULL)))
    AND ((kind = 'apply') = (sale_id IS NOT NULL))
    AND ((kind = 'refund') = (refund_id IS NOT NULL))
    AND ((kind = 'credit') = (credit_transaction_id IS NOT NULL))`),
  check('service_deposit_event_method', sql`
    ((kind IN ('collect', 'adjust_in') AND COALESCE(method, '') IN ('cash', 'card', 'knet', 'online', 'wamd', 'bank_transfer'))
      OR (kind = 'refund' AND COALESCE(method, '') IN ('cash', 'wamd', 'bank_transfer'))
      OR (kind NOT IN ('collect', 'adjust_in', 'refund') AND method IS NULL))
    AND (COALESCE(method IN ('cash', 'card', 'knet'), false) = (pos_opening_entry_id IS NOT NULL))
    AND ((method IS NOT DISTINCT FROM 'online') = (gateway_transaction_id IS NOT NULL))
    AND (method IS NULL OR method NOT IN ('wamd', 'bank_transfer') OR tender_account_id IS NOT NULL)`),
  check('service_deposit_transfer_evidence', sql`
    (method IS DISTINCT FROM 'wamd' OR currency = 'KWD')
    AND ((method IS NOT DISTINCT FROM 'wamd' AND kind IN ('collect', 'adjust_in')
        AND COALESCE(salon_wamd_mobile_snapshot, '') ~ '^[+]965[0-9]{8}$')
      OR ((method IS DISTINCT FROM 'wamd' OR kind NOT IN ('collect', 'adjust_in')) AND salon_wamd_mobile_snapshot IS NULL))
    AND ((COALESCE(method IN ('wamd', 'bank_transfer'), false) AND transfer_reference IS NOT NULL
        AND transfer_reference = btrim(transfer_reference) AND transfer_reference <> '')
      OR ((method IS NULL OR method NOT IN ('wamd', 'bank_transfer')) AND transfer_reference IS NULL))`),
])

export const serviceDepositRefunds = pgTable('service_deposit_refunds', {
  id: uuid('id').primaryKey().defaultRandom(),
  // The transaction that wrote the row: the guard of the refusal of a
  // payout reads it to know that the request that replaces the refused one
  // was written by the transaction that refused it (station 4.11, Carbon
  // round 5, finding 5).
  insertedXact: text('inserted_xact').notNull().default(sql`pg_current_xact_id()::text`),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  version: integer('version').notNull().default(1),
  depositId: uuid('deposit_id').notNull(),
  operationId: uuid('operation_id').notNull(),
  // The request this one replaces: a refused payout is never dropped, the
  // request that replaces it names it, and it is written by the same
  // transaction (station 4.11, Carbon round 5, finding 5).
  replacesRefundId: uuid('replaces_refund_id'),
  branchId: uuid('branch_id').notNull(),
  requestedBy: uuid('requested_by').notNull(),
  selectedBy: uuid('selected_by'),
  bankAccountId: uuid('bank_account_id'),
  approvedBy: uuid('approved_by'),
  confirmedBy: uuid('confirmed_by'),
  purpose: text('purpose').notNull(),
  state: text('state').notNull(),
  checkoutMethod: text('checkout_method'),
  requestedMethod: text('requested_method'),
  actualMethod: text('actual_method'),
  reason: text('reason'),
  payoutReference: text('payout_reference'),
  destinationMobileRef: text('destination_mobile_ref'),
  destinationIbanRef: text('destination_iban_ref'),
  transferReference: text('transfer_reference'),
  selectedAt: timestamp('selected_at', { withTimezone: true }),
  confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
  amount: decimal('amount', { precision: 14, scale: 3 }).notNull(),
  currency: varchar('currency', { length: 3 }).notNull(),
}, (table) => [
  unique('service_deposit_refunds_tenant_id_id_key').on(table.tenantId, table.id),
  check('service_deposit_refunds_timestamps', sql`isfinite(created_at) AND isfinite(updated_at) AND version > 0`),
  unique('service_deposit_refunds_target_key').on(table.tenantId, table.depositId, table.id),
  foreignKey({ name: 'deposit_refunds_deposit_id_fk', columns: [table.tenantId, table.depositId],
    foreignColumns: [serviceDeposits.tenantId, serviceDeposits.id] }),
  foreignKey({ name: 'deposit_refunds_branch_id_fk', columns: [table.tenantId, table.branchId],
    foreignColumns: [branches.tenantId, branches.id] }),
  foreignKey({ name: 'deposit_refunds_requested_by_fk', columns: [table.tenantId, table.requestedBy],
    foreignColumns: [users.tenantId, users.id] }),
  foreignKey({ name: 'deposit_refunds_selected_by_fk', columns: [table.tenantId, table.selectedBy],
    foreignColumns: [users.tenantId, users.id] }),
  foreignKey({ name: 'deposit_refunds_bank_account_id_fk', columns: [table.tenantId, table.bankAccountId],
    foreignColumns: [chartOfAccounts.tenantId, chartOfAccounts.id] }),
  foreignKey({ name: 'deposit_refunds_approved_by_fk', columns: [table.tenantId, table.approvedBy],
    foreignColumns: [users.tenantId, users.id] }),
  foreignKey({ name: 'deposit_refunds_confirmed_by_fk', columns: [table.tenantId, table.confirmedBy],
    foreignColumns: [users.tenantId, users.id] }),
  uniqueIndex('service_deposit_refund_operation_key').on(table.tenantId, table.depositId, table.operationId),
  // Station 4.11 (Carbon round 5, finding 5): ONE request replaces ONE
  // refused request: a writer that refuses two payouts with a single
  // replacement is refused by the database.
  uniqueIndex('service_deposit_refund_replacement_key').on(table.tenantId, table.replacesRefundId)
    .where(sql`replaces_refund_id IS NOT NULL`),
  uniqueIndex('service_deposit_refund_cash_voucher_key').on(table.tenantId, table.branchId, table.payoutReference).where(sql`actual_method = 'cash'`),
  check('service_deposit_refund_state', sql`
    purpose IN ('cancel', 'no_show', 'excess', 'adjustment', 'return') AND amount > 0 AND amount < 'Infinity'::numeric AND currency IN ('KWD', 'BHD', 'OMR', 'SAR', 'AED', 'QAR')
    AND (purpose <> 'adjustment' OR (approved_by IS NOT NULL AND COALESCE(btrim(reason), '') <> ''))
    AND ((state = 'due' AND selected_by IS NULL AND selected_at IS NULL AND requested_method IS NULL)
      OR (state IN ('selected', 'uncertain', 'confirmed', 'rejected') AND selected_by IS NOT NULL
        AND selected_at IS NOT NULL AND isfinite(selected_at) AND requested_method IS NOT NULL))
    AND ((state = 'confirmed' AND actual_method IS NOT NULL AND actual_method = requested_method
        AND confirmed_by IS NOT NULL AND confirmed_at IS NOT NULL AND isfinite(confirmed_at)
        AND COALESCE(btrim(payout_reference), '') <> '' AND payout_reference = btrim(payout_reference))
      OR (state <> 'confirmed' AND actual_method IS NULL AND confirmed_by IS NULL AND confirmed_at IS NULL
        AND payout_reference IS NULL))
    AND (state <> 'rejected' OR COALESCE(btrim(reason), '') <> '')`),
  check('service_deposit_refund_method', sql`
    (requested_method IS NULL OR requested_method IN ('cash', 'wamd', 'bank_transfer', 'credit'))
    AND (actual_method IS NULL OR actual_method IN ('cash', 'wamd', 'bank_transfer', 'credit'))
    AND ((purpose = 'excess' AND COALESCE(checkout_method, '') IN ('cash', 'wamd', 'bank_transfer')
        AND (requested_method IS NULL OR requested_method = checkout_method))
      OR (purpose <> 'excess' AND checkout_method IS NULL))
    AND (currency = 'KWD' OR (requested_method IS DISTINCT FROM 'wamd' AND checkout_method IS DISTINCT FROM 'wamd'))
    AND (COALESCE(requested_method IN ('wamd', 'bank_transfer'), false) = (bank_account_id IS NOT NULL))`),
  check('service_deposit_refund_evidence', sql`
    ((requested_method IS NOT DISTINCT FROM 'wamd' AND COALESCE(btrim(destination_mobile_ref), '') <> ''
        AND destination_iban_ref IS NULL)
      OR (requested_method IS NOT DISTINCT FROM 'bank_transfer' AND COALESCE(btrim(destination_iban_ref), '') <> ''
        AND destination_mobile_ref IS NULL)
      OR ((requested_method IS NULL OR requested_method IN ('cash', 'credit')) AND destination_mobile_ref IS NULL
        AND destination_iban_ref IS NULL))
    AND ((state = 'confirmed' AND actual_method IN ('wamd', 'bank_transfer')
        AND COALESCE(btrim(transfer_reference), '') <> '' AND transfer_reference = btrim(transfer_reference))
      OR ((state <> 'confirmed' OR actual_method IN ('cash', 'credit')) AND transfer_reference IS NULL))`),
])

export const serviceDepositRefundInstructions = pgTable('service_deposit_refund_instructions', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  depositId: uuid('deposit_id').notNull(),
  refundId: uuid('refund_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  selectedBy: uuid('selected_by').notNull(),
  bankAccountId: uuid('bank_account_id'),
  method: text('method').notNull(),
  destination: text('destination'),
  state: text('state').notNull().default('selected'),
  evidence: text('evidence'),
  version: integer('version').notNull().default(2),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  unique('service_deposit_instruction_tenant_id_key').on(table.tenantId, table.id),
  unique('service_deposit_instruction_refund_key').on(table.tenantId, table.refundId),
  // The database prints the list of the states as an ANY over an array, so
  // the predicate is written the way the catalog reads it back.
  uniqueIndex('service_deposit_refund_open_key').on(table.tenantId, table.depositId).where(sql`state = ANY (ARRAY['selected', 'uncertain'])`),
  uniqueIndex('service_deposit_instruction_cash_voucher_key').on(table.tenantId, table.branchId, table.evidence)
    .where(sql`state = 'confirmed' AND method = 'cash'`),
  uniqueIndex('service_deposit_instruction_transfer_key').on(table.tenantId, table.bankAccountId,
    sql`lower(btrim(evidence))`).where(sql`state = 'confirmed' AND method = ANY (ARRAY['wamd', 'bank_transfer'])`),
  foreignKey({ name: 'deposit_instruction_refund_fk', columns: [table.tenantId, table.depositId, table.refundId],
    foreignColumns: [serviceDepositRefunds.tenantId, serviceDepositRefunds.depositId, serviceDepositRefunds.id] }),
  foreignKey({ name: 'deposit_instruction_select_actor_fk', columns: [table.tenantId, table.selectedBy],
    foreignColumns: [users.tenantId, users.id] }),
  foreignKey({ name: 'deposit_instruction_account_fk', columns: [table.tenantId, table.bankAccountId],
    foreignColumns: [chartOfAccounts.tenantId, chartOfAccounts.id] }),
  foreignKey({ name: 'deposit_instruction_branch_fk', columns: [table.tenantId, table.branchId],
    foreignColumns: [branches.tenantId, branches.id] }),
  check('deposit_instruction_method', sql`
    (method = 'cash' AND destination IS NULL AND bank_account_id IS NULL)
    OR (method = 'credit' AND destination IS NULL AND bank_account_id IS NULL)
    OR (method IN ('wamd', 'bank_transfer') AND COALESCE(btrim(destination), '') <> '' AND bank_account_id IS NOT NULL)`),
  check('deposit_instruction_state', sql`
    state IN ('selected', 'uncertain', 'confirmed', 'rejected') AND version >= 2
    AND isfinite(created_at) AND isfinite(updated_at)
    AND (state = 'selected' OR COALESCE(btrim(evidence), '') <> '')`),
])

export const serviceDepositWork = pgTable('service_deposit_work', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull().references(() => tenants.id),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  version: integer('version').notNull().default(1),
  operationId: uuid('operation_id').notNull(),
  branchId: uuid('branch_id').notNull(),
  requestedBy: uuid('requested_by').notNull(),
  waitlistId: uuid('waitlist_id'),
  gatewayTransactionId: uuid('gateway_transaction_id'),
  kind: text('kind').notNull(),
  recipientKey: text('recipient_key'),
  locale: text('locale'),
  state: text('state').notNull(),
  providerMessageId: text('provider_message_id'),
  resultCode: text('result_code'),
  availableAt: timestamp('available_at', { withTimezone: true }).notNull(),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
  attempts: integer('attempts').default(0).notNull(),
}, (table) => [
  unique('service_deposit_work_tenant_id_id_key').on(table.tenantId, table.id),
  check('service_deposit_work_timestamps', sql`isfinite(created_at) AND isfinite(updated_at) AND version > 0`),
  foreignKey({ name: 'deposit_work_branch_id_fk', columns: [table.tenantId, table.branchId],
    foreignColumns: [branches.tenantId, branches.id] }),
  foreignKey({ name: 'deposit_work_requested_by_fk', columns: [table.tenantId, table.requestedBy],
    foreignColumns: [users.tenantId, users.id] }),
  foreignKey({ name: 'deposit_work_waitlist_id_fk', columns: [table.tenantId, table.waitlistId],
    foreignColumns: [serviceWaitlistEntries.tenantId, serviceWaitlistEntries.id] }),
  foreignKey({ name: 'deposit_work_gateway_transaction_id_fk', columns: [table.tenantId, table.gatewayTransactionId],
    foreignColumns: [gatewayTransactions.tenantId, gatewayTransactions.id] }),
  unique('service_deposit_work_operation_key').on(table.tenantId, table.operationId, table.kind, table.recipientKey).nullsNotDistinct(),
  index('service_deposit_work_due_idx').on(table.tenantId, table.state, table.availableAt),
  check('service_deposit_work_target', sql`
    ((kind = 'link_create' AND gateway_transaction_id IS NOT NULL AND waitlist_id IS NULL
        AND recipient_key IS NULL AND locale IS NULL)
      OR (kind IN ('sms', 'email') AND ((gateway_transaction_id IS NULL) <> (waitlist_id IS NULL))
        AND COALESCE(btrim(recipient_key), '') <> '' AND COALESCE(locale, '') IN ('ar', 'en')))`),
  check('service_deposit_work_state', sql`attempts >= 0 AND isfinite(available_at)
    AND ((state = 'processing' AND locked_until IS NOT NULL AND isfinite(locked_until))
      OR (state IN ('pending', 'sent', 'failed', 'unknown', 'cancelled') AND locked_until IS NULL))`),
])

const tenantKey = () => uuid('tenant_id').notNull()
const operationKey = () => ({
  tenantId: tenantKey(), actorId: uuid('actor_id').notNull(), requestKey: uuid('request_key').notNull(),
})
const decisionFields = () => ({
  ...operationKey(), customerId: uuid('customer_id').notNull(), reason: text('reason').notNull(),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
  response: jsonb('response').notNull(),
})

// Composite ownership, generated per-source references and append-only grants are enforced in 0188.
export const customerPolicyEvents = pgTable('customer_policy_events', {
  ...decisionFields(), version: versionText('version').notNull(),
  before: jsonb('before').notNull(), after: jsonb('after').notNull(),
}, t => [
  primaryKey({ columns: [t.tenantId, t.customerId, t.version] }),
  unique('customer_policy_events_actor_request_key').on(t.tenantId, t.actorId, t.requestKey),
  foreignKey({ name: 'customer_policy_events_tenant_id_tenants_id_fk', columns: [t.tenantId], foreignColumns: [tenants.id] }),
  foreignKey({ name: 'customer_policy_events_customer_fk', columns: [t.tenantId, t.customerId], foreignColumns: [customers.tenantId, customers.id] }),
  foreignKey({ name: 'customer_policy_events_actor_fk', columns: [t.tenantId, t.actorId], foreignColumns: [users.tenantId, users.id] }),
  check('customer_policy_events_version_positive', sql`version > 0`),
  check('customer_policy_events_reason_length', sql`length(reason) BETWEEN 1 AND 500 AND reason !~ '^[[:space:]]|[[:space:]]$'`),
  check('customer_policy_events_valid_transition', sql`customer_policy_valid("before", version - 1) AND customer_policy_valid("after", version) AND "before" - 'policyVersion' <> "after" - 'policyVersion'`),
  check('customer_policy_events_response_matches', sql`response = "after" OR response = ("after" || '{"warning":"CREDIT_EXPOSURE_ABOVE_LIMIT"}'::jsonb)`),
])

export const customerTags = pgTable('customer_tags', {
  tenantId: tenantKey(), id: uuid('id').defaultRandom().notNull(),
  name: text('name').notNull(), nameKey: text('name_key').notNull(),
}, t => [
  primaryKey({ columns: [t.tenantId, t.id] }),
  unique('customer_tags_tenant_id_name_key_key').on(t.tenantId, t.nameKey),
  foreignKey({ name: 'customer_tags_tenant_id_tenants_id_fk', columns: [t.tenantId], foreignColumns: [tenants.id] }),
  check('customer_tags_name_valid', sql`length(name) BETWEEN 1 AND 64 AND name IS NFC NORMALIZED AND name = btrim(name) AND name !~ '[[:cntrl:]]|^[[:space:]]|[[:space:]]$'`),
  check('customer_tags_name_key_matches', sql`name_key = normalize(casefold(name COLLATE "pg_unicode_fast"), NFC)`),
])

export const customerTagLinks = pgTable('customer_tag_links', {
  tenantId: tenantKey(), customerId: uuid('customer_id').notNull(), tagId: uuid('tag_id').notNull(),
}, t => [
  primaryKey({ columns: [t.tenantId, t.customerId, t.tagId] }),
  foreignKey({ name: 'customer_tag_links_tenant_id_tenants_id_fk', columns: [t.tenantId], foreignColumns: [tenants.id] }),
  foreignKey({ name: 'customer_tag_links_customer_fk', columns: [t.tenantId, t.customerId], foreignColumns: [customers.tenantId, customers.id] }),
  foreignKey({ name: 'customer_tag_links_tag_fk', columns: [t.tenantId, t.tagId], foreignColumns: [customerTags.tenantId, customerTags.id] }),
  index('customer_tag_search').on(t.tenantId, t.tagId, t.customerId),
])

export const customerOrderOperations = pgTable('customer_order_operations', {
  ...operationKey(), branchId: uuid('branch_id').notNull(), customerId: uuid('customer_id'),
  kind: text('kind').notNull(), sourceId: uuid('source_id').notNull(), revision: versionText('revision').notNull(),
  binding: jsonb('binding').notNull(), result: jsonb('result').notNull(),
  invoiceId: uuid('invoice_id'), inverseOf: uuid('inverse_of'),
  salesOrdersId: uuid('sales_orders_id').generatedAlwaysAs((): SQL => sql`CASE WHEN kind = 'sales-orders' THEN source_id END`),
  workOrdersId: uuid('work_orders_id').generatedAlwaysAs((): SQL => sql`CASE WHEN kind = 'work-orders' THEN source_id END`),
}, t => [
  primaryKey({ columns: [t.tenantId, t.actorId, t.requestKey] }),
  unique('customer_order_operations_source_revision_key').on(t.tenantId, t.kind, t.sourceId, t.revision),
  unique('customer_order_operations_invoice_key').on(t.tenantId, t.invoiceId),
  unique('customer_order_operations_inverse_key').on(t.tenantId, t.inverseOf),
  unique('customer_order_operations_source_invoice_key').on(t.tenantId, t.kind, t.sourceId, t.invoiceId),
  foreignKey({ name: 'customer_order_operations_tenant_id_tenants_id_fk', columns: [t.tenantId], foreignColumns: [tenants.id] }),
  foreignKey({ name: 'customer_order_operations_inverse_fk', columns: [t.tenantId, t.kind, t.sourceId, t.inverseOf], foreignColumns: [t.tenantId, t.kind, t.sourceId, t.invoiceId] }),
  foreignKey({ name: 'customer_order_operations_invoice_fk', columns: [t.tenantId, t.branchId, t.invoiceId], foreignColumns: [sales.tenantId, sales.branchId, sales.id] }),
  foreignKey({ name: 'customer_order_operations_customer_fk', columns: [t.tenantId, t.customerId], foreignColumns: [customers.tenantId, customers.id] }),
  foreignKey({ name: 'customer_order_operations_actor_fk', columns: [t.tenantId, t.actorId], foreignColumns: [users.tenantId, users.id] }),
  foreignKey({ name: 'customer_order_operations_branch_fk', columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }),
  foreignKey({ name: 'customer_order_operations_sales_orders_fk', columns: [t.tenantId, t.salesOrdersId], foreignColumns: [salesOrders.tenantId, salesOrders.id] }),
  foreignKey({ name: 'customer_order_operations_work_orders_fk', columns: [t.tenantId, t.workOrdersId], foreignColumns: [workOrders.tenantId, workOrders.id] }),
  check('customer_order_operations_kind_valid', sql`kind IN ('sales-orders', 'work-orders')`),
  check('customer_order_operations_revision_positive', sql`revision > 0`),
  check('customer_order_operations_link_exclusive', sql`num_nonnulls(invoice_id, inverse_of) <= 1`),
  check('customer_order_operations_binding_shape', sql`jsonb_typeof(binding) = 'object' AND binding ?& ARRAY['operation', 'expectedRevision', 'fingerprint'] AND binding @> jsonb_build_object('expectedRevision', (revision - 1)::text)`),
  check('customer_order_operations_result_shape', sql`jsonb_typeof(result) = 'object' AND result ?& ARRAY['status', 'body', 'intervals', 'before', 'after', 'currency', 'deferred', 'stock'] AND result @> jsonb_build_object('revision', revision::text)`),
])

export const customerSourceReviews = pgTable('customer_source_reviews', {
  ...decisionFields(), branchId: uuid('branch_id'), kind: text('kind').notNull(), sourceId: uuid('source_id').notNull(),
  eventVersion: versionText('event_version').notNull(), expectedRevision: versionText('expected_revision').notNull(),
  revision: versionText('revision').notNull(), decision: text('decision').notNull(), payload: jsonb('payload').notNull(),
  salesOrdersId: uuid('sales_orders_id').generatedAlwaysAs((): SQL => sql`CASE WHEN kind = 'sales-orders' THEN source_id END`),
  workOrdersId: uuid('work_orders_id').generatedAlwaysAs((): SQL => sql`CASE WHEN kind = 'work-orders' THEN source_id END`),
  heldSalesId: uuid('held_sales_id').generatedAlwaysAs((): SQL => sql`CASE WHEN kind = 'held-sales' THEN source_id END`),
  restaurantOrdersId: uuid('restaurant_orders_id').generatedAlwaysAs((): SQL => sql`CASE WHEN kind = 'restaurant-orders' THEN source_id END`),
  appointmentsId: uuid('appointments_id').generatedAlwaysAs((): SQL => sql`CASE WHEN kind = 'appointments' THEN source_id END`),
  serviceAppointmentsId: uuid('service_appointments_id').generatedAlwaysAs((): SQL => sql`CASE WHEN kind = 'service-appointments' THEN source_id END`),
  serviceWaitlistEntriesId: uuid('service_waitlist_entries_id').generatedAlwaysAs((): SQL => sql`CASE WHEN kind = 'waitlist' THEN source_id END`),
  layawaysId: uuid('layaways_id').generatedAlwaysAs((): SQL => sql`CASE WHEN kind = 'layaways' THEN source_id END`),
  reservationsId: uuid('reservations_id').generatedAlwaysAs((): SQL => sql`CASE WHEN kind = 'reservations' THEN source_id END`),
}, t => [
  primaryKey({ columns: [t.tenantId, t.actorId, t.requestKey] }),
  unique('customer_source_reviews_source_event_key').on(t.tenantId, t.kind, t.sourceId, t.customerId, t.eventVersion),
  foreignKey({ name: 'customer_source_reviews_tenant_id_tenants_id_fk', columns: [t.tenantId], foreignColumns: [tenants.id] }),
  foreignKey({ name: 'customer_source_reviews_actor_fk', columns: [t.tenantId, t.actorId], foreignColumns: [users.tenantId, users.id] }),
  foreignKey({ name: 'customer_source_reviews_branch_fk', columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }),
  foreignKey({ name: 'customer_source_reviews_policy_event_fk', columns: [t.tenantId, t.customerId, t.eventVersion], foreignColumns: [customerPolicyEvents.tenantId, customerPolicyEvents.customerId, customerPolicyEvents.version] }),
  foreignKey({ name: 'customer_source_reviews_sales_orders_fk', columns: [t.tenantId, t.salesOrdersId], foreignColumns: [salesOrders.tenantId, salesOrders.id] }),
  foreignKey({ name: 'customer_source_reviews_work_orders_fk', columns: [t.tenantId, t.workOrdersId], foreignColumns: [workOrders.tenantId, workOrders.id] }),
  foreignKey({ name: 'customer_source_reviews_held_sales_fk', columns: [t.tenantId, t.heldSalesId], foreignColumns: [heldSales.tenantId, heldSales.id] }),
  foreignKey({ name: 'customer_source_reviews_restaurant_orders_fk', columns: [t.tenantId, t.restaurantOrdersId], foreignColumns: [restaurantOrders.tenantId, restaurantOrders.id] }),
  foreignKey({ name: 'customer_source_reviews_appointments_fk', columns: [t.tenantId, t.appointmentsId], foreignColumns: [appointments.tenantId, appointments.id] }),
  foreignKey({ name: 'customer_source_reviews_service_appointments_fk', columns: [t.tenantId, t.serviceAppointmentsId], foreignColumns: [serviceAppointments.tenantId, serviceAppointments.id] }),
  foreignKey({ name: 'customer_source_reviews_service_waitlist_entries_fk', columns: [t.tenantId, t.serviceWaitlistEntriesId], foreignColumns: [serviceWaitlistEntries.tenantId, serviceWaitlistEntries.id] }),
  foreignKey({ name: 'customer_source_reviews_layaways_fk', columns: [t.tenantId, t.layawaysId], foreignColumns: [layaways.tenantId, layaways.id] }),
  foreignKey({ name: 'customer_source_reviews_reservations_fk', columns: [t.tenantId, t.reservationsId], foreignColumns: [reservations.tenantId, reservations.id] }),
  check('customer_source_reviews_kind_valid', sql`kind IN ('sales-orders', 'work-orders', 'held-sales', 'restaurant-orders', 'appointments', 'service-appointments', 'waitlist', 'layaways', 'reservations')`),
  check('customer_source_reviews_reason_length', sql`length(reason) BETWEEN 1 AND 500 AND reason !~ '^[[:space:]]|[[:space:]]$'`),
  check('customer_source_reviews_decision_valid', sql`decision IN ('resume', 'cancel')`),
  check('customer_source_reviews_expected_revision_valid', sql`expected_revision >= 0`),
  check('customer_source_reviews_revision_step', sql`revision = expected_revision + 1`),
  check('customer_source_reviews_payload_object', sql`jsonb_typeof(payload) = 'object'`),
  check('customer_source_reviews_response_object', sql`jsonb_typeof(response) = 'object'`),
])

export const posOfflinePolicyReceipts = pgTable('pos_offline_policy_receipts', {
  tenantId: tenantKey(), branchId: uuid('branch_id').notNull(), deviceId: uuid('device_id').notNull(),
  generationId: uuid('generation_id').notNull(), customerId: uuid('customer_id').notNull(), grantId: uuid('grant_id').notNull(),
  policyVersion: versionText('policy_version').notNull(), highWater: versionText('high_water').notNull(),
  receipt: jsonb('receipt').notNull(),
}, t => [
  primaryKey({ name: 'pos_offline_policy_receipts_owner_pk', columns: [t.tenantId, t.deviceId, t.generationId, t.customerId, t.policyVersion] }),
  foreignKey({ name: 'pos_offline_policy_receipts_tenant_id_tenants_id_fk', columns: [t.tenantId], foreignColumns: [tenants.id] }),
  foreignKey({ name: 'pos_offline_policy_receipts_allocation_fk', columns: [t.tenantId, t.branchId, t.deviceId, t.generationId, t.customerId, t.grantId], foreignColumns: [posOfflineCreditAllocations.tenantId, posOfflineCreditAllocations.branchId, posOfflineCreditAllocations.deviceId, posOfflineCreditAllocations.generationId, posOfflineCreditAllocations.customerId, posOfflineCreditAllocations.grantId] }),
  check('pos_offline_policy_receipts_policy_version_valid', sql`policy_version >= 0`),
  check('pos_offline_policy_receipts_high_water_valid', sql`high_water >= 0`),
  check('pos_offline_policy_receipts_receipt_shape', sql`jsonb_typeof(receipt) = 'object' AND receipt ?& ARRAY['snapshot', 'prefixDigest', 'previous', 'acknowledgment']`),
])

const displayTime = (name: string) => timestamp(name, { withTimezone: true })
const displayCounter = (name: string) => bigint(name, { mode: 'number' }).notNull().default(1)
const displayKeys = () => ({ tenantId: uuid('tenant_id').notNull(), branchId: uuid('branch_id').notNull() })

export const restaurantCustomerDisplayPolicies = pgTable('restaurant_customer_display_policies', {
  ...displayKeys(),
  enabled: boolean('enabled').notNull().default(false),
  orderTypes: text('order_types').array().$type<(typeof RESTAURANT_ORDER_TYPES)[number][]>().notNull().default(sql`ARRAY['takeaway']::text[]`),
  revision: displayCounter('revision'),
  authorizationGeneration: displayCounter('authorization_generation'),
  updatedBy: uuid('updated_by').notNull(),
  updatedAt: displayTime('updated_at').notNull().defaultNow(),
}, t => [
  primaryKey({ name: 'cd_policy_pk', columns: [t.tenantId, t.branchId] }),
  foreignKey({ name: 'cd_policy_branch', columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }),
  foreignKey({ name: 'cd_policy_actor', columns: [t.tenantId, t.updatedBy], foreignColumns: [users.tenantId, users.id] }),
  check('cd_policy_versions', sql`revision > 0 AND authorization_generation > 0`),
  check('cd_types', sql`CASE WHEN cardinality(order_types) = 0 THEN NOT enabled WHEN array_ndims(order_types) <> 1 THEN false ELSE cardinality(order_types) = num_nonnulls(array_position(order_types,'dine_in'),array_position(order_types,'takeaway'),array_position(order_types,'delivery'),array_position(order_types,'drive_through')) END`),
]).enableRLS()

export const restaurantCustomerDisplays = pgTable('restaurant_customer_displays', {
  ...displayKeys(),
  id: uuid('id').primaryKey().defaultRandom(),
  label: varchar('label', { length: 80 }).notNull(),
  authorizationGeneration: bigint('authorization_generation', { mode: 'number' }).notNull(),
  deviceRevision: displayCounter('device_revision'),
  credentialDigest: text('credential_digest'),
  pairingDigest: text('pairing_digest'),
  pairingExpiresAt: displayTime('pairing_expires_at'),
  pairedAt: displayTime('paired_at'),
  expiresAt: displayTime('expires_at'),
  revokedAt: displayTime('revoked_at'),
  createdBy: uuid('created_by').notNull(),
  revokedBy: uuid('revoked_by'),
  createdAt: displayTime('created_at').notNull().defaultNow(),
  updatedAt: displayTime('updated_at').notNull().defaultNow(),
}, t => [
  foreignKey({ name: 'cd_device_policy', columns: [t.tenantId, t.branchId], foreignColumns: [restaurantCustomerDisplayPolicies.tenantId, restaurantCustomerDisplayPolicies.branchId] }),
  foreignKey({ name: 'cd_creator', columns: [t.tenantId, t.createdBy], foreignColumns: [users.tenantId, users.id] }),
  foreignKey({ name: 'cd_revoker', columns: [t.tenantId, t.revokedBy], foreignColumns: [users.tenantId, users.id] }),
  index('cd_devices').on(t.tenantId, t.branchId, t.revokedAt, t.id),
  uniqueIndex('cd_credential').on(t.credentialDigest).where(sql`credential_digest IS NOT NULL`),
  uniqueIndex('cd_pairing').on(t.pairingDigest).where(sql`pairing_digest IS NOT NULL`),
  check('cd_device', sql`label = btrim(label) AND label <> '' AND label !~ '[[:cntrl:]]' AND authorization_generation > 0 AND device_revision > 0`),
  check('cd_state', sql`num_nonnulls(credential_digest,pairing_digest,revoked_at) = 1 AND (revoked_at IS NULL) = (revoked_by IS NULL) AND (revoked_at IS NULL OR isfinite(revoked_at))`),
  check('cd_pending', sql`(pairing_digest IS NULL) = (pairing_expires_at IS NULL) AND (pairing_digest IS NULL OR (pairing_digest ~ '^[0-9a-f]{64}$' AND isfinite(pairing_expires_at) AND pairing_expires_at > created_at))`),
  check('cd_active', sql`(credential_digest IS NULL AND paired_at IS NULL AND expires_at IS NULL) OR (credential_digest IS NOT NULL AND credential_digest ~ '^[0-9a-f]{64}$' AND paired_at IS NOT NULL AND expires_at IS NOT NULL AND isfinite(paired_at) AND isfinite(expires_at) AND expires_at > paired_at)`),
]).enableRLS()

export const restaurantCustomerDisplayReadiness = pgTable('restaurant_customer_display_readiness', {
  ...displayKeys(),
  orderId: uuid('order_id').notNull(),
  preparationRevision: displayCounter('preparation_revision'),
  readyCycle: bigint('ready_cycle', { mode: 'number' }).notNull().default(0),
  readySince: displayTime('ready_since'),
  evaluatedAt: displayTime('evaluated_at').notNull().defaultNow(),
  coverageDigest: text('coverage_digest').notNull(),
}, t => [
  primaryKey({ name: 'cd_ready_pk', columns: [t.tenantId, t.branchId, t.orderId] }),
  foreignKey({ name: 'cd_ready_order', columns: [t.tenantId, t.branchId, t.orderId],
    foreignColumns: [restaurantOrders.tenantId, restaurantOrders.branchId, restaurantOrders.id] }),
  check('cd_ready', sql`preparation_revision > 0 AND ready_cycle >= 0 AND (ready_since IS NULL OR (ready_cycle > 0 AND isfinite(ready_since))) AND coverage_digest ~ '^[0-9a-f]{64}$'`),
]).enableRLS()

export const restaurantCustomerCollections = pgTable('restaurant_customer_collections', {
  ...displayKeys(),
  id: uuid('id').primaryKey().defaultRandom(),
  orderId: uuid('order_id').notNull(),
  handedBy: uuid('handed_by').notNull(),
  handedAt: displayTime('handed_at').notNull().defaultNow(),
  source: text('source').$type<'cashier' | 'kds'>().notNull(),
  coverageDigest: text('coverage_digest').notNull(),
  preparationRevision: bigint('preparation_revision', { mode: 'number' }).notNull(),
  paymentChecked: boolean('payment_checked'),
  createdAt: displayTime('created_at').notNull().defaultNow(),
  insertedXact: text('inserted_xact').notNull().default(sql`pg_current_xact_id()::text`),
}, t => [
  foreignKey({ name: 'cd_collection_order', columns: [t.tenantId, t.branchId, t.orderId],
    foreignColumns: [restaurantOrders.tenantId, restaurantOrders.branchId, restaurantOrders.id] }),
  foreignKey({ name: 'cd_actor', columns: [t.tenantId, t.handedBy], foreignColumns: [users.tenantId, users.id] }),
  unique('cd_header').on(t.tenantId, t.branchId, t.orderId, t.id),
  unique('cd_once').on(t.tenantId, t.branchId, t.orderId, t.coverageDigest),
  index('cd_order_time').on(t.tenantId, t.branchId, t.orderId, t.handedAt),
  index('cd_actor_time').on(t.tenantId, t.branchId, t.handedBy, t.handedAt),
  check('cd_collection', sql`preparation_revision > 0 AND coverage_digest ~ '^[0-9a-f]{64}$' AND isfinite(handed_at) AND (source = 'kds' OR (source = 'cashier' AND payment_checked IS TRUE))`),
]).enableRLS()

export const restaurantCustomerCollectionItems = pgTable('restaurant_customer_collection_items', {
  ...displayKeys(),
  orderId: uuid('order_id').notNull(),
  collectionId: uuid('collection_id').notNull(),
  kitchenOrderId: uuid('kitchen_order_id').notNull(),
  kitchenOrderItemId: uuid('kitchen_order_item_id').notNull(),
  restaurantOrderItemId: uuid('restaurant_order_item_id').notNull(),
  coveredQuantity: integer('covered_quantity').notNull(),
}, t => [
  primaryKey({ name: 'cd_allocation_pk', columns: [t.tenantId, t.kitchenOrderItemId] }),
  index('cd_by_header').on(t.tenantId, t.branchId, t.orderId, t.collectionId),
  foreignKey({ name: 'cd_parent', columns: [t.tenantId, t.branchId, t.orderId, t.collectionId],
    foreignColumns: [restaurantCustomerCollections.tenantId, restaurantCustomerCollections.branchId,
      restaurantCustomerCollections.orderId, restaurantCustomerCollections.id] }),
  foreignKey({ name: 'cd_batch', columns: [t.tenantId, t.orderId, t.kitchenOrderId],
    foreignColumns: [kitchenOrders.tenantId, kitchenOrders.restaurantOrderId, kitchenOrders.id] }),
  foreignKey({ name: 'cd_line', columns: [t.tenantId, t.orderId, t.restaurantOrderItemId],
    foreignColumns: [restaurantOrderItems.tenantId, restaurantOrderItems.orderId, restaurantOrderItems.id] }),
  foreignKey({ name: 'cd_allocation', columns: [t.tenantId, t.kitchenOrderId, t.restaurantOrderItemId, t.kitchenOrderItemId],
    foreignColumns: [kitchenOrderItems.tenantId, kitchenOrderItems.kitchenOrderId, kitchenOrderItems.restaurantOrderItemId, kitchenOrderItems.id] }),
  check('cd_quantity', sql`covered_quantity > 0`),
]).enableRLS()
