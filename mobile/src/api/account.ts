import { boundedText, hasFields, invoke, isRecord, type BridgeResult } from './bridge'
import { hasNativePlugin, PosPayAccount } from './plugins'
import { normalizeUuid } from './protocol'
import { isLocale, type Locale } from '../i18n/locale'

export const BUSINESS_TYPES = ['retail', 'restaurant', 'supermarket', 'auto_service', 'dealership', 'salon'] as const
const LANDINGS = ['account', 'pos', 'summary', 'workspace'] as const
const COMPANY_FLOWS = ['trial', 'credit', 'paid'] as const
const ROLES = [
  'owner', 'manager', 'cashier', 'technician', 'chef', 'waiter', 'system_manager', 'accounts_manager',
  'sales_manager', 'purchase_manager', 'hr_manager', 'stock_manager', 'pos_user', 'report_user', 'dealer_sales',
] as const

export type BusinessType = typeof BUSINESS_TYPES[number]
export type Landing = typeof LANDINGS[number]
export type Role = typeof ROLES[number]
export type LinkKind = 'none' | 'invite' | 'reset'
export type CompanyFlow = typeof COMPANY_FLOWS[number]
export type Branch = { id: string; name: string }
export type Company = { id: string; name: string; role: Role; branches: Branch[] }
export type Selection = { tenantId: string; branchId?: string }
export type AccountContext = {
  language: Locale | null
  companies: Company[]
  tenantId: string | null
  branchId: string | null
  landing: Landing
  canManageUsers: boolean
}

export type RolePreview = { role: Role; permissions: string[]; customRoleId?: string }
export type StaffMember = { id: string; fullName: string; phone: string | null }
export type Team = { roles: RolePreview[]; staff: StaffMember[] }
export type Eligibility = { canCreateCompany: boolean; reason: string | null; nextCompanyFlow: CompanyFlow | null }
export type CreateCompany = {
  name: string
  slug: string
  businessType: BusinessType
  country: string
  dateFormat: string
  timeFormat: string
  email?: string
  phone?: string
  address?: string
  currency?: 'KWD' | 'BHD' | 'OMR' | 'SAR' | 'AED' | 'QAR'
  aiEnabled?: boolean
}

type AccountInputs = {
  register: { fullName: string; email: string; password: string; country: string; tosAcceptedAt: string; phone?: string }
  'forgot-password': { email: string; locale: Locale; tenantSlug?: string }
  'reset-password': { newPassword: string }
  eligibility: Record<string, never>
  'create-company': CreateCompany
  roles: { tenantId: string }
  invite: { tenantId: string; email: string; role: Role; branchIds: string[]; customRoleId?: string }
  contact: { tenantId: string; userId: string; phone: string | null }
  'accept-invite': { password: string; fullName?: string; confirmPassword?: string }
  preferences: { language: Locale }
}

export type AccountAction = keyof AccountInputs
export type AccountRequest<A extends AccountAction = AccountAction> = {
  [K in A]: { action: K; input: AccountInputs[K] }
}[A]

type Success = { success: true }
type AccountResults = {
  [K in AccountAction]: K extends 'eligibility' ? Eligibility
    : K extends 'roles' ? Team
      : K extends 'create-company' ? Success & { pending: boolean }
        : K extends 'invite' ? Success & { inviteUrl: string }
          : Success
}

function oneOf<T extends string>(value: unknown, choices: readonly T[]): value is T {
  return typeof value === 'string' && choices.some((choice) => choice === value)
}

function id(value: unknown): value is string {
  return typeof value === 'string' && normalizeUuid(value) === value.toLowerCase()
}

function branch(value: unknown): value is Branch {
  return hasFields(value, 'id', 'name') && id(value.id) && boundedText(value, 'name', 200) !== undefined
}

function company(value: unknown): value is Company {
  return hasFields(value, 'id', 'name', 'role', 'branches') && id(value.id) &&
    boundedText(value, 'name', 255) !== undefined && oneOf(value.role, ROLES) &&
    Array.isArray(value.branches) && value.branches.length <= 500 && value.branches.every(branch) &&
    new Set(value.branches.map(({ id }) => id)).size === value.branches.length
}

function context(value: unknown): AccountContext | undefined {
  if (!hasFields(value, 'language', 'companies', 'tenantId', 'branchId', 'landing', 'canManageUsers') ||
    !(value.language === null || isLocale(value.language)) || !Array.isArray(value.companies) ||
    value.companies.length > 200 || !value.companies.every(company) ||
    new Set(value.companies.map(({ id }) => id)).size !== value.companies.length ||
    !(value.tenantId === null || id(value.tenantId)) || !(value.branchId === null || id(value.branchId)) ||
    !oneOf(value.landing, LANDINGS) || typeof value.canManageUsers !== 'boolean') return undefined
  const selected = value.companies.find((company) => company.id === value.tenantId)
  if ((value.tenantId !== null && selected === undefined) ||
    (value.branchId !== null && !selected?.branches.some((item) => item.id === value.branchId)) ||
    (value.branchId === null && value.landing !== 'account') || (value.tenantId === null && value.canManageUsers)) return undefined
  return {
    language: value.language, companies: value.companies, tenantId: value.tenantId, branchId: value.branchId,
    landing: value.landing, canManageUsers: value.canManageUsers,
  }
}

function preview(value: unknown): value is RolePreview {
  if (!isRecord(value) || !hasFields(value, 'role', 'permissions', ...(Object.hasOwn(value, 'customRoleId') ? ['customRoleId'] : []))) return false
  return oneOf(value.role, ROLES) && (!Object.hasOwn(value, 'customRoleId') || id(value.customRoleId)) &&
    Array.isArray(value.permissions) && value.permissions.length <= 400 && value.permissions.every((permission) =>
      typeof permission === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,99}$/.test(permission),
    )
}

function staff(value: unknown): value is StaffMember {
  return hasFields(value, 'id', 'fullName', 'phone') && id(value.id) && boundedText(value, 'fullName', 255) !== undefined &&
    (value.phone === null || (typeof value.phone === 'string' && value.phone.length <= 20))
}

function success(value: unknown): Success | undefined {
  return hasFields(value, 'success') && value.success === true ? { success: true } : undefined
}

const validators: { [K in AccountAction]: (value: unknown) => AccountResults[K] | undefined } = {
  register: success,
  'forgot-password': success,
  'reset-password': success,
  'accept-invite': success,
  invite: (value) => hasFields(value, 'success', 'inviteUrl') && value.success === true &&
    typeof value.inviteUrl === 'string' && /^https:\/\/api\.pospay\.(systems|test)\/invite\/[A-Za-z0-9_-]{43}(?![\s\S])/.test(value.inviteUrl)
    ? { success: true, inviteUrl: value.inviteUrl } : undefined,
  preferences: success,
  eligibility: (value) => hasFields(value, 'canCreateCompany', 'reason', 'nextCompanyFlow') &&
    typeof value.canCreateCompany === 'boolean' && (value.reason === null || typeof value.reason === 'string' && value.reason.length <= 120) &&
    (value.nextCompanyFlow === null || oneOf(value.nextCompanyFlow, COMPANY_FLOWS))
    ? { canCreateCompany: value.canCreateCompany, reason: value.reason, nextCompanyFlow: value.nextCompanyFlow } : undefined,
  'create-company': (value) => hasFields(value, 'success', 'pending') && value.success === true && typeof value.pending === 'boolean'
    ? { success: true, pending: value.pending } : undefined,
  roles: (value) => hasFields(value, 'roles', 'staff') && Array.isArray(value.roles) && value.roles.length <= 300 &&
    value.roles.every(preview) && Array.isArray(value.staff) && value.staff.length <= 500 && value.staff.every(staff)
    ? { roles: value.roles, staff: value.staff } : undefined,
  contact: success,
}

export function supportsAccount(): boolean {
  return hasNativePlugin('PosPayAccount')
}

function unavailable<T>(): Promise<BridgeResult<T>> {
  return Promise.resolve({ ok: false, failure: 'bridge-unavailable' })
}

export const accountBridge = {
  context(): Promise<BridgeResult<AccountContext>> {
    return supportsAccount() ? invoke((version) => PosPayAccount.context(version), context) : unavailable()
  },
  selectContext(input: Selection): Promise<BridgeResult<AccountContext>> {
    return supportsAccount() ? invoke((version) => PosPayAccount.selectContext({ ...version, ...input }), (value) => {
      const checked = context(value)
      return checked && checked.tenantId === input.tenantId && (!input.branchId || checked.branchId === input.branchId) ? checked : undefined
    }) : unavailable()
  },
  pendingLink(): Promise<BridgeResult<LinkKind>> {
    return supportsAccount() ? invoke((version) => PosPayAccount.pendingLink(version), (value) =>
      hasFields(value, 'kind') && oneOf(value.kind, ['none', 'invite', 'reset']) ? value.kind : undefined,
    ) : unavailable()
  },
  run<A extends AccountAction>(request: AccountRequest<A>): Promise<BridgeResult<AccountResults[A]>> {
    if (!supportsAccount()) return unavailable()
    return invoke(
      (version) => PosPayAccount.account({ ...version, ...request }),
      validators[request.action],
      request.action === 'accept-invite' ? 'invalid-credentials' : 'session-ended',
    )
  },
}
