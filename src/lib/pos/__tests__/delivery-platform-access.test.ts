/** @jest-environment node */
import {
  deliveryPlatformAccess,
  type DeliveryPlatformAccess,
} from '../delivery-platform-access'
import {
  registerPermissionOverrides,
  resetPermissionOverrides,
} from '@/lib/auth/roles'

type PlatformSession = Parameters<typeof deliveryPlatformAccess>[0]

const ALLOWED: DeliveryPlatformAccess = {
  configure: true,
  takeOrders: true,
  settle: true,
  prepare: true,
  cancelSubmitted: true,
  refund: true,
  void: true,
  viewCommercialReports: true,
}

const DENIED: DeliveryPlatformAccess = {
  configure: false,
  takeOrders: false,
  settle: false,
  prepare: false,
  cancelSubmitted: false,
  refund: false,
  void: false,
  viewCommercialReports: false,
}

const overrideState = new Map<string, boolean>()
const customPermissionState = new Map<string, boolean>()
const customBaseState = new Map<string, string>()
let overridesUnavailable = false

function key(role: string, permission: string): string {
  return `${role}:${permission}`
}

function customKey(customRoleId: string, permission: string): string {
  return `${customRoleId}:${permission}`
}

function setOverride(role: string, permission: string, granted: boolean): void {
  overrideState.set(key(role, permission), granted)
}

function setCustomRole(
  customRoleId: string,
  baseRole: string,
  permissions: Record<string, boolean> = {},
): void {
  customBaseState.set(customRoleId, baseRole)
  for (const [permission, granted] of Object.entries(permissions)) {
    customPermissionState.set(customKey(customRoleId, permission), granted)
  }
}

function session(input: {
  role?: string
  tenantId?: string
  userId?: string
  customRoleId?: string | null
  businessType?: string
  isOwner?: boolean
} = {}): PlatformSession {
  const role = input.role ?? 'owner'
  const hasUserId = Object.prototype.hasOwnProperty.call(input, 'userId')
  const hasTenantId = Object.prototype.hasOwnProperty.call(input, 'tenantId')
  const user: Record<string, unknown> = {
    id: hasUserId ? input.userId : 'user-1',
    tenantId: hasTenantId ? input.tenantId : 'tenant-1',
    role,
    customRoleId: input.customRoleId ?? null,
    businessType: input.businessType ?? 'restaurant',
    mode: 'company',
    isOwner: input.isOwner ?? (role === 'owner' && !input.customRoleId),
  }
  return { user } as unknown as PlatformSession
}

function accessFor(
  role: string,
  options: Omit<Parameters<typeof session>[0], 'role'> = {},
): DeliveryPlatformAccess {
  return deliveryPlatformAccess(session({ ...options, role }))
}

beforeEach(() => {
  overrideState.clear()
  customPermissionState.clear()
  customBaseState.clear()
  overridesUnavailable = false
  registerPermissionOverrides({
    getPermissionOverride: (_tenantId, role, permission) =>
      overrideState.get(key(role, permission)),
    getCustomRolePermission: (_tenantId, customRoleId, permission) =>
      customPermissionState.get(customKey(customRoleId, permission)),
    getCustomRoleBaseRole: (_tenantId, customRoleId) =>
      customBaseState.get(customRoleId),
    arePermissionOverridesUnknown: () => overridesUnavailable,
  })
})

afterEach(() => {
  resetPermissionOverrides()
})

describe('delivery platform access matrix (§4 and plan §6.2)', () => {
  it('returns exactly the eight eligibility booleans and no commercial or catalogue value', () => {
    const access = accessFor('owner')
    expect(Object.keys(access).sort()).toEqual([
      'cancelSubmitted',
      'configure',
      'prepare',
      'refund',
      'settle',
      'takeOrders',
      'viewCommercialReports',
      'void',
    ])
    for (const value of Object.values(access)) expect(typeof value).toBe('boolean')
    const serialized = JSON.stringify(access)
    expect(serialized).not.toMatch(/commission|bps|rate|catalog|branch|price/i)
  })

  it('maps base roles to the Q1 authority boundary', () => {
    expect(accessFor('owner')).toEqual(ALLOWED)
    expect(accessFor('manager')).toEqual({
      ...ALLOWED,
      configure: false,
    })
    expect(accessFor('cashier')).toEqual({
      configure: false,
      takeOrders: true,
      settle: true,
      prepare: false,
      cancelSubmitted: false,
      refund: false,
      void: false,
      viewCommercialReports: false,
    })
    expect(accessFor('chef')).toEqual({
      configure: false,
      takeOrders: false,
      settle: false,
      prepare: true,
      cancelSubmitted: false,
      refund: false,
      void: false,
      viewCommercialReports: false,
    })
    expect(accessFor('waiter')).toEqual({
      configure: false,
      takeOrders: false,
      settle: false,
      prepare: true,
      cancelSubmitted: false,
      refund: false,
      void: false,
      viewCommercialReports: false,
    })
    for (const role of ['system_manager', 'accounts_manager', 'sales_manager', 'report_user', 'pos_user']) {
      expect(accessFor(role)).toEqual(DENIED)
    }
  })

  it('fails closed without a restaurant company or a current identity', () => {
    expect(deliveryPlatformAccess(null)).toEqual(DENIED)
    expect(deliveryPlatformAccess(session({ tenantId: '' }))).toEqual(DENIED)
    expect(deliveryPlatformAccess(session({ userId: '' }))).toEqual(DENIED)
    expect(deliveryPlatformAccess(session({ tenantId: undefined }))).toEqual(DENIED)
    expect(deliveryPlatformAccess(session({ businessType: 'retail' }))).toEqual(DENIED)
    expect(deliveryPlatformAccess(session({ businessType: 'salon' }))).toEqual(DENIED)
    expect(accessFor('manager', { businessType: 'retail' })).toEqual(DENIED)
    expect(accessFor('cashier', { businessType: 'auto_service' })).toEqual(DENIED)
  })

  it('honours explicit grants and denials without widening the role boundary', () => {
    setOverride('manager', 'takeRestaurantOrders', false)
    expect(accessFor('manager')).toEqual({
      configure: false,
      takeOrders: false,
      settle: false,
      prepare: true,
      cancelSubmitted: false,
      refund: true,
      void: true,
      viewCommercialReports: true,
    })

    setOverride('manager', 'viewReports', false)
    setOverride('manager', 'processReturns', false)
    setOverride('manager', 'voidSales', false)
    setOverride('manager', 'manageRestaurantOrders', false)
    expect(accessFor('manager')).toEqual(DENIED)

    setOverride('cashier', 'createSales', false)
    expect(accessFor('cashier')).toMatchObject({ takeOrders: true, settle: false })

    setOverride('cashier', 'takeRestaurantOrders', false)
    expect(accessFor('cashier')).toMatchObject({ takeOrders: false, settle: false })

    setOverride('cashier', 'takeRestaurantOrders', true)
    setOverride('cashier', 'createSales', true)
    setOverride('cashier', 'manageRestaurantOrders', true)
    setOverride('cashier', 'manageSettings', true)
    setOverride('cashier', 'processReturns', true)
    setOverride('cashier', 'voidSales', true)
    setOverride('cashier', 'viewReports', true)
    setOverride('cashier', 'manageAccounting', true)
    expect(accessFor('cashier')).toEqual({
      configure: false,
      takeOrders: true,
      settle: true,
      prepare: true,
      cancelSubmitted: true,
      refund: false,
      void: false,
      viewCommercialReports: false,
    })

    setOverride('chef', 'processReturns', true)
    setOverride('chef', 'voidSales', true)
    setOverride('chef', 'viewReports', true)
    setOverride('chef', 'takeRestaurantOrders', true)
    setOverride('chef', 'createSales', true)
    expect(accessFor('chef')).toEqual({
      configure: false,
      takeOrders: false,
      settle: false,
      prepare: true,
      cancelSubmitted: false,
      refund: false,
      void: false,
      viewCommercialReports: false,
    })

    setOverride('waiter', 'takeRestaurantOrders', true)
    setOverride('waiter', 'createSales', true)
    setOverride('waiter', 'manageRestaurantOrders', true)
    expect(accessFor('waiter')).toMatchObject({
      configure: false,
      takeOrders: false,
      settle: false,
      prepare: true,
      cancelSubmitted: false,
    })
  })

  it('resolves custom roles through their base role and custom overrides', () => {
    setCustomRole('manager-custom', 'manager')
    expect(accessFor('cashier', { customRoleId: 'manager-custom' })).toEqual({
      ...ALLOWED,
      configure: false,
    })

    setCustomRole('manager-custom-denied', 'manager', { viewReports: false })
    expect(accessFor('cashier', { customRoleId: 'manager-custom-denied' })).toEqual({
      ...ALLOWED,
      configure: false,
      viewCommercialReports: false,
    })

    setCustomRole('cashier-custom', 'cashier', {
      takeRestaurantOrders: true,
      createSales: true,
      manageRestaurantOrders: true,
      manageSettings: true,
      processReturns: true,
      voidSales: true,
      viewReports: true,
    })
    expect(accessFor('cashier', { customRoleId: 'cashier-custom' })).toEqual({
      configure: false,
      takeOrders: true,
      settle: true,
      prepare: true,
      cancelSubmitted: true,
      refund: false,
      void: false,
      viewCommercialReports: false,
    })

    setCustomRole('cashier-custom-denied-sales', 'cashier', {
      takeRestaurantOrders: true,
      createSales: false,
      manageRestaurantOrders: true,
    })
    expect(accessFor('cashier', { customRoleId: 'cashier-custom-denied-sales' })).toEqual({
      configure: false,
      takeOrders: true,
      settle: false,
      prepare: true,
      cancelSubmitted: true,
      refund: false,
      void: false,
      viewCommercialReports: false,
    })

    setCustomRole('owner-based', 'owner')
    expect(accessFor('owner', { customRoleId: 'owner-based' })).toEqual({
      ...ALLOWED,
      configure: false,
    })
    expect(accessFor('cashier', { customRoleId: 'owner-based' })).toEqual({
      ...ALLOWED,
      configure: false,
    })

    setCustomRole('manager-base-denied-take', 'manager', {
      takeRestaurantOrders: false,
      viewReports: false,
    })
    expect(accessFor('cashier', { customRoleId: 'manager-base-denied-take' })).toEqual({
      configure: false,
      takeOrders: false,
      settle: false,
      prepare: true,
      cancelSubmitted: false,
      refund: true,
      void: true,
      viewCommercialReports: false,
    })
  })

  it('fails closed for non-owners while permission overrides are unavailable', () => {
    overridesUnavailable = true
    for (const role of ['manager', 'cashier', 'chef', 'waiter', 'system_manager']) {
      expect(accessFor(role)).toEqual(DENIED)
    }
    expect(accessFor('owner')).toEqual(ALLOWED)
    expect(accessFor('owner', { customRoleId: 'owner-based' })).toEqual(DENIED)
    expect(accessFor('owner', { customRoleId: 'owner-based', isOwner: true })).toEqual(DENIED)
  })

  it('denies configure to an owner-based custom role even when the session asserts isOwner', () => {
    setCustomRole('owner-based', 'owner')
    expect(accessFor('owner', { customRoleId: 'owner-based', isOwner: true })).toEqual({
      ...ALLOWED,
      configure: false,
    })
    expect(accessFor('manager', { customRoleId: 'owner-based', isOwner: true })).toEqual({
      ...ALLOWED,
      configure: false,
    })
  })

  it('fails closed when a custom role is revoked or unknown, and re-resolves a changed base role', () => {
    expect(accessFor('owner', { customRoleId: 'revoked-custom-role', isOwner: true })).toEqual(DENIED)
    expect(accessFor('manager', { customRoleId: 'revoked-custom-role' })).toEqual(DENIED)

    setCustomRole('owner-based', 'cashier')
    expect(accessFor('owner', { customRoleId: 'owner-based', isOwner: true })).toEqual({
      configure: false,
      takeOrders: true,
      settle: true,
      prepare: false,
      cancelSubmitted: false,
      refund: false,
      void: false,
      viewCommercialReports: false,
    })
  })
})
