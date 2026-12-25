import { NextResponse } from 'next/server'
import type { Session } from 'next-auth'
import type { CompanySession } from '@/lib/auth'
// Permission cache functions — registered at runtime by authWithCompany() via
// dynamic import('./permission-cache'). This avoids bundling pg/db in client code.
let _getPermissionOverride: ((tenantId: string, role: string, permission: string) => boolean | undefined) | null = null
let _getCustomRolePermission: ((tenantId: string, customRoleId: string, permission: string) => boolean | undefined) | null = null
let _getCustomRoleBaseRole: ((tenantId: string, customRoleId: string) => string | undefined) | null = null

/**
 * Called once from authWithCompany() after dynamic-importing permission-cache.
 * Wires the cache lookup functions into hasPermission without a static import.
 */
export function registerPermissionOverrides(fns: {
  getPermissionOverride: typeof _getPermissionOverride
  getCustomRolePermission: typeof _getCustomRolePermission
  getCustomRoleBaseRole: typeof _getCustomRoleBaseRole
  arePermissionOverridesUnknown?: (tenantId: string) => boolean
}) {
  _getPermissionOverride = fns.getPermissionOverride
  _getCustomRolePermission = fns.getCustomRolePermission
  _getCustomRoleBaseRole = fns.getCustomRoleBaseRole
  _arePermissionOverridesUnknown = fns.arePermissionOverridesUnknown ?? null
}

// SEC-PERM-2: answers whether the overrides of a company are unknown (attempted
// and not loaded now). Registered with the cache lookups; per company.
let _arePermissionOverridesUnknown: ((tenantId: string) => boolean) | null = null

/** True when the overrides of the company are unknown: its permissions fail closed. */
export function arePermissionOverridesUnavailable(tenantId: string | undefined): boolean {
  return !!tenantId && !!_arePermissionOverridesUnknown && _arePermissionOverridesUnknown(tenantId)
}

/**
 * Forgets the permission overrides.
 *
 * The overrides live in the module, so a test that registers one has to
 * forget it: the override of one test would answer the permission of the
 * next one.
 */
export function resetPermissionOverrides(): void {
  _getPermissionOverride = null
  _getCustomRolePermission = null
  _getCustomRoleBaseRole = null
  _arePermissionOverridesUnknown = null
}

// Role hierarchy: owner > manager > cashier/technician/chef/waiter > specialized managers
export type UserRole = 'owner' | 'manager' | 'cashier' | 'technician' | 'chef' | 'waiter' | 'system_manager' | 'accounts_manager' | 'sales_manager' | 'purchase_manager' | 'hr_manager' | 'stock_manager' | 'pos_user' | 'report_user' | 'dealer_sales'

// Define which roles can perform which actions
export const ROLE_PERMISSIONS = {
  // Settings and configuration
  manageSettings: ['owner', 'system_manager'],
  manageTenant: ['owner'],

  // User management
  manageUsers: ['owner', 'manager', 'system_manager'],

  // Inventory management
  manageItems: ['owner', 'manager', 'stock_manager'],
  manageCategories: ['owner', 'manager', 'stock_manager'],
  manageInventory: ['owner', 'manager', 'stock_manager'], // Stock transfers, warehouse stock adjustments

  // Service configuration (auto_service)
  manageServiceTypes: ['owner', 'manager'],
  manageVehicleTypes: ['owner', 'manager'],
  manageInspectionTemplates: ['owner', 'manager'],
  manageVehicles: ['owner', 'manager', 'technician'],

  // Work orders
  manageWorkOrders: ['owner', 'manager', 'technician'],
  deleteWorkOrders: ['owner', 'manager'],
  invoiceWorkOrders: ['owner', 'manager', 'cashier'],

  // Sales
  createSales: ['owner', 'manager', 'cashier', 'waiter', 'sales_manager', 'dealer_sales', 'pos_user'],
  manageServiceAppointments: ['owner', 'manager'],
  collectServiceDeposits: ['owner', 'manager', 'cashier', 'pos_user'],
  payServiceDepositRefunds: ['owner', 'manager', 'cashier'],
  approveServiceDepositExceptions: ['owner', 'manager'],
  voidSales: ['owner', 'manager', 'sales_manager'],
  processReturns: ['owner', 'manager', 'sales_manager'],
  manageSales: ['owner', 'manager', 'sales_manager'],

  // Purchases & Suppliers
  managePurchases: ['owner', 'manager', 'purchase_manager'],
  createRequisitions: ['owner', 'manager', 'cashier', 'technician', 'purchase_manager'],
  approveRequisitions: ['owner', 'manager', 'purchase_manager'],

  // Customers
  manageCustomers: ['owner', 'manager', 'cashier', 'waiter', 'sales_manager', 'dealer_sales'],
  manageCustomerCredit: ['owner', 'manager', 'sales_manager'],

  // Appointments
  manageAppointments: ['owner', 'manager', 'technician', 'cashier', 'waiter'],

  // Restaurant
  manageKitchenStations: ['owner', 'manager'],
  // Kitchen-station actions (bump/ready, print, retractions).
  manageRestaurantOrders: ['owner', 'manager', 'chef', 'waiter'],
  // Taking and reading restaurant orders at the point of sale. Cashiers need
  // this but must not drive the kitchen station.
  takeRestaurantOrders: ['owner', 'manager', 'chef', 'waiter', 'cashier'],
  manageTables: ['owner', 'manager', 'chef', 'waiter'],
  // Full removal of the automatic service charge of one bill (station 5.2).
  removeServiceCharge: ['owner', 'manager', 'cashier'],
  // Single-order delivery exceptions (out of zone, cutoff, closing, fee change,
  // minimum waiver). Owner and manager hold it by default; the permission stays
  // grantable to eligible roles and is never owner-only.
  overrideDeliveryRules: ['owner', 'manager'],

  // Insurance (auto_service)
  manageInsuranceEstimates: ['owner', 'manager'],
  manageInsuranceCompanies: ['owner', 'manager'],

  // Files
  manageFiles: ['owner', 'manager', 'system_manager'],
  uploadFiles: ['owner', 'manager', 'cashier', 'technician', 'chef', 'waiter', 'system_manager'],
  deleteFiles: ['owner', 'manager', 'system_manager'],

  // Reports
  viewReports: ['owner', 'manager', 'sales_manager', 'purchase_manager', 'hr_manager', 'stock_manager', 'report_user'],

  // Commissions
  manageCommissions: ['owner', 'manager', 'sales_manager'],

  // Dealers
  manageDealers: ['owner', 'manager', 'dealer_sales'],

  // POS operations
  managePOS: ['owner', 'manager', 'pos_user', 'cashier', 'sales_manager'],

  // Print templates & letterheads
  managePrintTemplates: ['owner', 'manager', 'system_manager'],

  // Reports & activity
  viewActivityLogs: ['owner', 'manager', 'system_manager'],
  manageSavedReports: ['owner', 'manager', 'report_user'],

  // Accounting
  viewAccounting: ['owner', 'manager', 'accounts_manager'],
  manageAccounting: ['owner', 'manager', 'accounts_manager'],

  // HR & Payroll
  manageEmployees: ['owner', 'manager', 'hr_manager'],
  correctPastAttendance: ['owner'],
  approveLeaveOvertime: ['owner'],
  manageLeaveBalances: [],
  displayAttendanceQr: ['owner', 'manager', 'hr_manager'],
  // Station 4.13: the staff file of a salon. The owner and the manager of the
  // staff hold it by default; a company may grant it to any other role.
  manageStaffDocuments: ['owner', 'hr_manager'],
  manageSalaryComponents: ['owner', 'hr_manager'],
  processPayroll: ['owner', 'hr_manager'],
  viewPayroll: ['owner', 'manager', 'hr_manager'],
  viewOwnPaySlips: ['owner', 'manager', 'cashier', 'technician', 'chef', 'waiter', 'hr_manager', 'sales_manager', 'purchase_manager', 'stock_manager', 'dealer_sales', 'system_manager', 'accounts_manager', 'pos_user', 'report_user'],
  viewOwnCommissions: ['owner', 'manager', 'cashier', 'technician', 'chef', 'waiter', 'sales_manager', 'dealer_sales', 'accounts_manager', 'pos_user'],
  requestAdvance: ['owner', 'manager', 'cashier', 'technician', 'chef', 'waiter', 'hr_manager', 'sales_manager', 'purchase_manager', 'stock_manager', 'dealer_sales', 'system_manager', 'accounts_manager', 'pos_user', 'report_user'],
  approveAdvances: ['owner', 'manager', 'hr_manager'],
  disburseAdvances: ['owner', 'hr_manager'],
  manageModuleAccess: ['owner'],
  // The credentials of the payment provider of the company are the money of the
  // company: only its owner may hand them over or change them.
  managePaymentConnectors: ['owner'],
} as const

export type Permission = keyof typeof ROLE_PERMISSIONS

// Permissions grouped by category for the settings UI
export const PERMISSION_CATEGORIES: Record<string, Permission[]> = {
  'Settings & System': ['manageSettings', 'manageTenant', 'manageModuleAccess', 'managePaymentConnectors'],
  'User Management': ['manageUsers'],
  'Inventory': ['manageItems', 'manageCategories', 'manageInventory'],
  'Sales': ['createSales', 'manageServiceAppointments', 'collectServiceDeposits', 'payServiceDepositRefunds',
    'approveServiceDepositExceptions', 'voidSales', 'processReturns', 'manageSales', 'managePOS'],
  'Purchases': ['managePurchases', 'createRequisitions', 'approveRequisitions'],
  'Customers': ['manageCustomers', 'manageCustomerCredit'],
  'Auto Service': [
    'manageServiceTypes', 'manageVehicleTypes', 'manageVehicles',
    'manageWorkOrders', 'deleteWorkOrders', 'invoiceWorkOrders',
    'manageInspectionTemplates', 'manageInsuranceEstimates', 'manageInsuranceCompanies',
  ],
  'Restaurant': ['manageKitchenStations', 'manageRestaurantOrders', 'takeRestaurantOrders', 'manageTables', 'manageAppointments', 'removeServiceCharge', 'overrideDeliveryRules'],
  'Accounting': ['viewAccounting', 'manageAccounting'],
  'HR & Payroll': [
    'manageEmployees', 'displayAttendanceQr', 'correctPastAttendance', 'approveLeaveOvertime', 'manageLeaveBalances', 'manageStaffDocuments', 'manageSalaryComponents', 'processPayroll',
    'viewPayroll', 'viewOwnPaySlips', 'requestAdvance', 'approveAdvances', 'disburseAdvances',
  ],
  'Files & Reports': [
    'manageFiles', 'uploadFiles', 'deleteFiles', 'viewReports',
    'viewActivityLogs', 'manageSavedReports', 'managePrintTemplates',
  ],
  'Commissions & Dealers': ['manageCommissions', 'manageDealers', 'viewOwnCommissions'],
}

// Human-readable labels for permissions
export const PERMISSION_LABELS: Record<Permission, string> = {
  manageSettings: 'Manage Settings',
  manageTenant: 'Manage Tenant',
  manageModuleAccess: 'Manage Module Access',
  manageUsers: 'Manage Users',
  manageItems: 'Manage Items',
  manageCategories: 'Manage Categories',
  manageInventory: 'Manage Inventory',
  manageServiceTypes: 'Manage Service Types',
  manageVehicleTypes: 'Manage Vehicle Types',
  manageInspectionTemplates: 'Manage Inspection Templates',
  manageVehicles: 'Manage Vehicles',
  manageWorkOrders: 'Manage Work Orders',
  deleteWorkOrders: 'Delete Work Orders',
  invoiceWorkOrders: 'Invoice Work Orders',
  createSales: 'Create Sales',
  manageServiceAppointments: 'Manage Service Appointments',
  collectServiceDeposits: 'Collect Service Deposits',
  payServiceDepositRefunds: 'Pay Service Deposit Refunds',
  approveServiceDepositExceptions: 'Approve Service Deposit Exceptions',
  voidSales: 'Void Sales',
  processReturns: 'Process Returns',
  manageSales: 'Manage Sales',
  managePurchases: 'Manage Purchases',
  createRequisitions: 'Create Requisitions',
  approveRequisitions: 'Approve Requisitions',
  manageCustomers: 'Manage Customers',
  manageCustomerCredit: 'Manage Customer Credit',
  manageAppointments: 'Manage Appointments',
  manageKitchenStations: 'Manage Kitchen Stations',
  manageRestaurantOrders: 'Manage Restaurant Orders',
  takeRestaurantOrders: 'Take Restaurant Orders',
  manageTables: 'Manage Tables',
  removeServiceCharge: 'Remove Service Charge',
  overrideDeliveryRules: 'Override Delivery Rules',
  manageInsuranceEstimates: 'Manage Insurance Estimates',
  manageInsuranceCompanies: 'Manage Insurance Companies',
  manageFiles: 'Manage Files',
  uploadFiles: 'Upload Files',
  deleteFiles: 'Delete Files',
  viewReports: 'View Reports',
  manageCommissions: 'Manage Commissions',
  manageDealers: 'Manage Dealers',
  managePOS: 'Manage POS',
  managePrintTemplates: 'Manage Print Templates',
  viewActivityLogs: 'View Activity Logs',
  manageSavedReports: 'Manage Saved Reports',
  viewAccounting: 'View Accounting',
  manageAccounting: 'Manage Accounting',
  manageEmployees: 'Manage Employees',
  correctPastAttendance: 'Correct past attendance',
  approveLeaveOvertime: 'Approve leave and overtime',
  manageLeaveBalances: 'Manage leave balances',
  displayAttendanceQr: 'Display Attendance QR Code',
  manageStaffDocuments: 'Manage Staff Documents',
  manageSalaryComponents: 'Manage Salary Components',
  processPayroll: 'Process Payroll',
  viewPayroll: 'View Payroll',
  viewOwnPaySlips: 'View Own Pay Slips',
  viewOwnCommissions: 'View Own Commissions',
  requestAdvance: 'Request Advance',
  approveAdvances: 'Approve Advances',
  disburseAdvances: 'Disburse Advances',
  managePaymentConnectors: 'Manage Payment Connectors',
}

// Permissions that cannot be granted to non-owner roles (protected)
export const OWNER_ONLY_PERMISSIONS: Permission[] = [
  'manageTenant',
  'manageModuleAccess',
  'managePaymentConnectors',
]

// Roles that are specific to certain business types
// Roles NOT listed here are shown for ALL business types
export const BUSINESS_TYPE_ROLES: Record<string, UserRole[]> = {
  restaurant: ['chef', 'waiter'],
  auto_service: ['technician'],
  dealership: ['technician', 'dealer_sales'],
}

// Permission categories specific to certain business types
// Categories NOT listed here are shown for ALL business types
export const BUSINESS_TYPE_CATEGORIES: Record<string, string[]> = {
  restaurant: ['Restaurant'],
  auto_service: ['Auto Service'],
  dealership: ['Auto Service', 'Commissions & Dealers'],
}

/**
 * Get built-in roles relevant to a business type.
 * Universal roles are always included; business-specific roles are added per type.
 */
export function getRolesForBusinessType(businessType: string): UserRole[] {
  // Collect all business-specific roles
  const allSpecificRoles = new Set<UserRole>()
  for (const roles of Object.values(BUSINESS_TYPE_ROLES)) {
    for (const r of roles) allSpecificRoles.add(r)
  }

  // Start with universal roles (those not specific to any business type)
  const result: UserRole[] = []
  const allRoles: UserRole[] = [
    'owner', 'manager', 'system_manager',
    'accounts_manager', 'sales_manager', 'purchase_manager', 'hr_manager', 'stock_manager',
    'cashier', 'technician', 'chef', 'waiter',
    'pos_user', 'report_user', 'dealer_sales',
  ]

  // Roles allowed for this business type
  const allowedSpecific = new Set(BUSINESS_TYPE_ROLES[businessType] || [])

  for (const role of allRoles) {
    if (!allSpecificRoles.has(role) || allowedSpecific.has(role)) {
      result.push(role)
    }
  }

  return result
}

/**
 * Get permission categories relevant to a business type.
 * Universal categories are always included; business-specific categories are added per type.
 */
export function getCategoriesForBusinessType(businessType: string): Record<string, Permission[]> {
  // Collect all business-specific categories
  const allSpecificCategories = new Set<string>()
  for (const cats of Object.values(BUSINESS_TYPE_CATEGORIES)) {
    for (const c of cats) allSpecificCategories.add(c)
  }

  const allowedSpecific = new Set(BUSINESS_TYPE_CATEGORIES[businessType] || [])

  const result: Record<string, Permission[]> = {}
  for (const [category, perms] of Object.entries(PERMISSION_CATEGORIES)) {
    if (!allSpecificCategories.has(category) || allowedSpecific.has(category)) {
      result[category] = perms
    }
  }
  return result
}

/**
 * Role hierarchy levels (higher = more privileged).
 * Used to enforce that users can only modify users at a lower rank.
 */
export const ROLE_HIERARCHY: Record<UserRole, number> = {
  owner: 100,
  manager: 80,
  system_manager: 70,
  accounts_manager: 60,
  sales_manager: 60,
  purchase_manager: 60,
  hr_manager: 60,
  stock_manager: 60,
  cashier: 40,
  technician: 40,
  chef: 40,
  waiter: 40,
  pos_user: 30,
  report_user: 30,
  dealer_sales: 40,
}

export function getRoleLevel(role: string): number {
  return ROLE_HIERARCHY[role as UserRole] || 0
}

/**
 * Check if the acting user can modify the target user.
 * Rules:
 * - Owner can modify anyone
 * - Non-owners can NEVER modify an owner (owner protection)
 * - Users can modify users at same level or below
 * - Cannot promote someone to 'owner' (only via account dashboard)
 * - Cannot promote someone above your own level
 */
export function canModifyUser(
  actorRole: string,
  targetCurrentRole: string,
  targetNewRole?: string
): boolean {
  // Owner can do anything
  if (actorRole === 'owner') return true

  // Non-owners can NEVER modify an owner
  if (targetCurrentRole === 'owner') return false

  const actorLevel = getRoleLevel(actorRole)
  const targetLevel = getRoleLevel(targetCurrentRole)

  // Can only modify users at same level or below
  if (targetLevel > actorLevel) return false

  // Cannot promote someone to owner or above your level
  if (targetNewRole) {
    if (targetNewRole === 'owner') return false
    if (getRoleLevel(targetNewRole) > actorLevel) return false
  }

  return true
}

/**
 * The stable code of a refusal to hand out more than the actor holds (QA-021).
 *
 * Every route that creates, invites, promotes or defines a role answers 403
 * with this code, so a client can tell a privilege refusal from a rank refusal.
 */
export const ROLE_ESCALATION_DENIED = 'ROLE_ESCALATION_DENIED'

/** The person who hands out a role. */
export interface RoleGrantActor {
  role: string
  tenantId?: string
  customRoleId?: string | null
}

/**
 * The role that is handed out: a built-in role, or a custom role with the
 * permission overrides it carries (`permissions`) on top of its base role.
 */
export interface RoleGrantTarget {
  role: string
  customRoleId?: string | null
  permissions?: Record<string, boolean> | null
}

export type RoleGrantCheck =
  | { allowed: true }
  | { allowed: false; code: typeof ROLE_ESCALATION_DENIED; message: string }

/**
 * The reader a grant check asks: "does this role hold this permission in this
 * company?".
 *
 * The default is `hasPermission`, which answers from the permission cache of
 * the application (five minutes). A write that decides inside a lock on the
 * rows of the persons passes a reader of the rows of its own transaction
 * instead (src/lib/auth/fresh-role-grant.ts), so a permission the company
 * changed a minute ago is not invisible to it.
 */
export type RoleGrantHolds = (
  role: string,
  permission: Permission,
  tenantId: string | undefined,
  customRoleId: string | null,
) => boolean

const ALL_PERMISSIONS = Object.keys(ROLE_PERMISSIONS) as Permission[]

function escalationDenied(message: string): RoleGrantCheck {
  return { allowed: false, code: ROLE_ESCALATION_DENIED, message }
}

/** The actor of a session, as the grant check reads it. */
export function sessionRoleActor(session: Session | CompanySession | null): RoleGrantActor {
  const user = (session?.user ?? {}) as Record<string, unknown>
  return {
    role: (user.role as string) || '',
    tenantId: user.tenantId as string | undefined,
    customRoleId: (user.customRoleId as string | null | undefined) ?? null,
  }
}

/**
 * Check that a person may hand out a role (QA-021).
 *
 * The rules, in order:
 * - the owner role is never handed out from the company;
 * - the owner may hand out anything;
 * - `system_manager` carries the settings of the company, so only the owner or
 *   a person who ALREADY HOLDS that role may hand it out. This is a gate on the
 *   identity of the actor, not on their permission set: a manager who was given
 *   every permission of the system manager one by one still may not assign it;
 * - any role, the system manager included, must be a subset of the permissions
 *   of the actor: a permission the target would end up with and the actor does
 *   not hold is refused. The permissions of the target are the ones of the role
 *   it would end up with, so the custom role it keeps and the overrides it
 *   carries are read with the effective permissions of the company.
 *
 * Both sides are read with the effective permissions of the company (tenant
 * overrides and custom roles included), never with the bare role name.
 */
export function checkRoleGrant(
  actor: RoleGrantActor,
  target: RoleGrantTarget,
  holds: RoleGrantHolds = hasPermission,
): RoleGrantCheck {
  if (!target.role) return escalationDenied('A role is required.')
  if (target.role === 'owner') {
    return escalationDenied('The owner role cannot be assigned from the company.')
  }

  // The owner holds every permission: nothing is above it.
  if (actor.role === 'owner' && !actor.customRoleId) return { allowed: true }

  // The identity gate of the system manager (PM rule): only the owner or a
  // person who already holds the role may hand it out. Holding every
  // permission the role carries is not enough.
  if (target.role === 'system_manager' && actor.role !== 'owner' && actor.role !== 'system_manager') {
    return escalationDenied(
      'Only the owner or an existing system manager may assign the system manager role.'
    )
  }

  const tenantId = actor.tenantId
  const actorHolds = (permission: Permission) =>
    holds(actor.role, permission, tenantId, actor.customRoleId ?? null)

  // SEC-PERM-2: with unknown overrides every permission of the target reads
  // false, which would let the subset check below pass with nothing checked.
  // Only the cache answers through hasPermission: a caller that passes its
  // own fresh reader (fresh-role-grant.ts) does not depend on the cache.
  if (holds === hasPermission && arePermissionOverridesUnavailable(tenantId)) {
    return escalationDenied('Permissions are temporarily unavailable.')
  }

  // Every non-owner, an existing system manager included, passes the whole
  // subset check on the role the target would end up with.
  for (const permission of ALL_PERMISSIONS) {
    const explicit =
      !!target.permissions && Object.prototype.hasOwnProperty.call(target.permissions, permission)
    const targetHolds = explicit
      ? target.permissions![permission] === true
      : holds(target.role, permission, tenantId, target.customRoleId ?? null)
    if (!targetHolds) continue

    if (!actorHolds(permission)) {
      return escalationDenied(
        `You cannot grant "${PERMISSION_LABELS[permission]}" because you do not hold it yourself.`
      )
    }
  }

  // An entry can cross the stale cap during the loop: the permissions read
  // after that point all read false and were skipped, so the check above
  // decided nothing for them. Look again before allowing (round 4).
  if (holds === hasPermission && arePermissionOverridesUnavailable(tenantId)) {
    return escalationDenied('Permissions are temporarily unavailable.')
  }

  return { allowed: true }
}

/**
 * The role the decisions of a session are taken on: the base role of the
 * custom role of the person when they carry one, their own role otherwise.
 *
 * The permissions are read the same way (see hasPermission): the custom role
 * of the person comes first, then its base role. The rules that read the role
 * of the person (the order types a waiter may take, for example) read this
 * role, so they follow the base role of the custom role too.
 *
 * A custom role that cannot be resolved fails closed: the answer is an empty
 * role, never the role of the membership.
 */
export function sessionEffectiveRole(session: Session | CompanySession | null): string {
  const user = (session?.user ?? {}) as Record<string, unknown>
  const role = typeof user.role === 'string' ? user.role : ''
  const customRoleId = (user.customRoleId as string | null | undefined) ?? null
  if (!customRoleId) return role
  // The person carries a custom role, so the role of the membership is not
  // the role the decisions are taken on. When the base role of the custom
  // role cannot be read, the decisions fail closed: an empty role takes no
  // order type, and the rules that read the role see nothing. Falling back
  // to the role of the membership would widen the decision of a person whose
  // custom role says something else.
  const tenantId = user.tenantId as string | undefined
  if (!tenantId) return ''
  if (arePermissionOverridesUnavailable(tenantId)) return ''
  if (typeof _getCustomRoleBaseRole !== 'function') return ''
  return _getCustomRoleBaseRole(tenantId, customRoleId) ?? ''
}

/**
 * Check if a user role has a specific permission.
 * When tenantId is provided, checks tenant-specific overrides first.
 * When customRoleId is provided, checks custom role permissions.
 */
export function hasPermission(
  role: string,
  permission: Permission,
  tenantId?: string,
  customRoleId?: string | null,
): boolean {
  if (!role) return false

  // Owner always has all permissions (cannot be overridden)
  if (role === 'owner' && !customRoleId) return true

  // SEC-PERM-2: the overrides of the company are unknown, so no default may
  // stand in for them.
  if (arePermissionOverridesUnavailable(tenantId)) return false

  let effectiveRole = role

  // 1. Custom role check: explicit permissions for the custom role
  if (tenantId && customRoleId && typeof _getCustomRolePermission === 'function') {
    const customPerm = _getCustomRolePermission(tenantId, customRoleId, permission)
    if (customPerm !== undefined) return customPerm
    // Fall through to base role defaults
    if (typeof _getCustomRoleBaseRole === 'function') {
      const baseRole = _getCustomRoleBaseRole(tenantId, customRoleId)
      if (baseRole) effectiveRole = baseRole
    }
  }

  // 2. Built-in role override check (tenant-specific)
  if (tenantId && typeof _getPermissionOverride === 'function') {
    const override = _getPermissionOverride(tenantId, effectiveRole, permission)
    if (override !== undefined) return override
  }

  // SEC-PERM-2 (round 3): the entry may have crossed the stale cap between
  // the check above and the lookups, which then answer "no override". The
  // default may only stand in for overrides that are still known.
  if (arePermissionOverridesUnavailable(tenantId)) return false

  // 3. System default
  const allowedRoles = ROLE_PERMISSIONS[permission] as readonly string[]
  return allowedRoles.includes(effectiveRole)
}

/**
 * Check if user has required role level
 * Returns true if user's role is in the allowed roles list
 */
export function hasRole(userRole: string, allowedRoles: UserRole[]): boolean {
  if (!userRole) return false
  return allowedRoles.includes(userRole as UserRole)
}

/**
 * API route helper - returns error response if user lacks permission.
 * Automatically uses tenant-specific overrides from the permission cache.
 */
export function requirePermission(session: Session | CompanySession | null, permission: Permission): NextResponse | null {
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const tenantId = (session.user as Record<string, unknown>)?.tenantId as string | undefined
  const customRoleId = (session.user as Record<string, unknown>)?.customRoleId as string | undefined

  const isOwner = session.user.role === 'owner' && !customRoleId
  if (!isOwner && arePermissionOverridesUnavailable(tenantId)) {
    return NextResponse.json({ error: 'Permissions are temporarily unavailable' }, { status: 503 })
  }

  if (!hasPermission(session.user.role, permission, tenantId, customRoleId)) {
    return NextResponse.json({ error: 'Insufficient permissions',
      ...(permission === 'managePurchases' && { code: 'UOM_PERMISSION_DENIED' }),
    }, { status: 403 })
  }

  return null // User has permission
}

/**
 * API route helper - returns an error response unless the session holds one of
 * the permissions.
 *
 * A read that two roles may do is asked with the list of them: the board of
 * the kitchen is read by the people who take the orders and by the people who
 * drive the station, so a role that holds one of the two keeps the read. The
 * overrides of the company decide it as they decide a single permission: the
 * owner holds every permission, and a company whose overrides cannot be read
 * fails closed.
 */
export function requireAnyPermission(
  session: Session | CompanySession | null,
  permissions: Permission[],
): NextResponse | null {
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const tenantId = (session.user as Record<string, unknown>)?.tenantId as string | undefined
  const customRoleId = (session.user as Record<string, unknown>)?.customRoleId as string | undefined

  const isOwner = session.user.role === 'owner' && !customRoleId
  if (!isOwner && arePermissionOverridesUnavailable(tenantId)) {
    return NextResponse.json({ error: 'Permissions are temporarily unavailable' }, { status: 503 })
  }

  const held = permissions.some(permission =>
    hasPermission(session.user.role, permission, tenantId, customRoleId),
  )
  if (!held) {
    return NextResponse.json({ error: 'Insufficient permissions' }, { status: 403 })
  }

  return null // User has one of the permissions
}

/**
 * Get all effective permissions for a user, accounting for overrides and custom roles.
 * Returns a complete map of permission → boolean.
 */
export function getEffectivePermissions(
  role: string,
  tenantId?: string,
  customRoleId?: string | null,
): Record<Permission, boolean> {
  const allPermissions = Object.keys(ROLE_PERMISSIONS) as Permission[]
  const result = {} as Record<Permission, boolean>
  for (const perm of allPermissions) {
    result[perm] = hasPermission(role, perm, tenantId, customRoleId)
  }
  return result
}

/**
 * API route helper - returns error response if user lacks required role
 */
export function requireRole(session: Session | CompanySession | null, allowedRoles: UserRole[]): NextResponse | null {
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  if (!hasRole(session.user.role, allowedRoles)) {
    return NextResponse.json({ error: 'Insufficient permissions' }, { status: 403 })
  }

  return null // User has required role
}
