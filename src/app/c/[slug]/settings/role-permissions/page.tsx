'use client'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSession } from 'next-auth/react'
import { useTranslations } from 'next-intl'
import { button, primary, touchTarget } from '@/components/attendance/presentation'
import { submission, type Submission } from '@/components/attendance/submission'
import { Button } from '@ui-sdk/react/button'
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@ui-sdk/react/dialog'
import { Field, FieldDescription, FieldError, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select'
import { Switch, SwitchThumb } from '@ui-sdk/react/switch'
import {
  Check,
  ChevronDown,
  ChevronRight,
  Loader2,
  Plus,
  RotateCcw,
  Save,
  Search,
  Shield,
  Trash2,
  X,
} from 'lucide-react'
import { useRealtimeData } from '@/hooks'
import { PermissionGuard } from '@/components/auth/PermissionGuard'
import { Breadcrumb } from '@/components/ui/page-header'
import { toast } from '@/components/ui/toast'
import {
  HierarchyAccessDenied,
  hierarchyStyles,
  type SettingsTranslator,
} from '@/components/settings/hierarchy-shared'
import { useErrorDisplay } from '@/lib/errors/adapter'
import { resolveErrorDescriptor, type ErrorDescriptor } from '@/lib/errors/resolve'
import {
  OWNER_ONLY_PERMISSIONS,
  PERMISSION_LABELS,
  ROLE_HIERARCHY,
  ROLE_PERMISSIONS,
  getCategoriesForBusinessType,
  getRolesForBusinessType,
  type Permission,
  type UserRole,
} from '@/lib/auth/roles'
import { cn } from '@/lib/utils'

interface CustomRole {
  id: string
  name: string
  slug: string
  baseRole: string
  description: string | null
  color: string | null
  isActive: boolean
  permissions: Record<string, boolean>
}

interface OverrideData {
  builtinOverrides: Record<string, Record<string, boolean>>
  customRoles: CustomRole[]
  systemDefaults: typeof ROLE_PERMISSIONS
}

/**
 * The label of a built-in role in the language of the screen. The key of the
 * role is data that goes to the server, so it never changes.
 */
const ROLE_LABEL_KEYS = {
  owner: 'rolePermissions.roles.owner',
  manager: 'rolePermissions.roles.manager',
  system_manager: 'rolePermissions.roles.system_manager',
  accounts_manager: 'rolePermissions.roles.accounts_manager',
  sales_manager: 'rolePermissions.roles.sales_manager',
  purchase_manager: 'rolePermissions.roles.purchase_manager',
  hr_manager: 'rolePermissions.roles.hr_manager',
  stock_manager: 'rolePermissions.roles.stock_manager',
  cashier: 'rolePermissions.roles.cashier',
  technician: 'rolePermissions.roles.technician',
  chef: 'rolePermissions.roles.chef',
  waiter: 'rolePermissions.roles.waiter',
  pos_user: 'rolePermissions.roles.pos_user',
  report_user: 'rolePermissions.roles.report_user',
  dealer_sales: 'rolePermissions.roles.dealer_sales',
} as const

/**
 * The label of a group of permissions in the language of the screen. The name
 * of the group is the key of the category of the server.
 */
const CATEGORY_LABEL_KEYS = {
  'Settings & System': 'rolePermissions.categories.settingsSystem',
  'User Management': 'rolePermissions.categories.userManagement',
  Inventory: 'rolePermissions.categories.inventory',
  Sales: 'rolePermissions.categories.sales',
  Purchases: 'rolePermissions.categories.purchases',
  Customers: 'rolePermissions.categories.customers',
  'Auto Service': 'rolePermissions.categories.autoService',
  Restaurant: 'rolePermissions.categories.restaurant',
  Accounting: 'rolePermissions.categories.accounting',
  'HR & Payroll': 'rolePermissions.categories.hrPayroll',
  'Files & Reports': 'rolePermissions.categories.filesReports',
  'Commissions & Dealers': 'rolePermissions.categories.commissionsDealers',
} as const

/**
 * The label of a permission in the language of the screen. The key of the
 * permission is data that goes to the server, so it never changes.
 */
const PERMISSION_LABEL_KEYS = {
  manageSettings: 'rolePermissions.permissions.manageSettings',
  manageTenant: 'rolePermissions.permissions.manageTenant',
  manageModuleAccess: 'rolePermissions.permissions.manageModuleAccess',
  manageUsers: 'rolePermissions.permissions.manageUsers',
  manageItems: 'rolePermissions.permissions.manageItems',
  manageCategories: 'rolePermissions.permissions.manageCategories',
  manageInventory: 'rolePermissions.permissions.manageInventory',
  manageServiceTypes: 'rolePermissions.permissions.manageServiceTypes',
  manageVehicleTypes: 'rolePermissions.permissions.manageVehicleTypes',
  manageInspectionTemplates: 'rolePermissions.permissions.manageInspectionTemplates',
  manageVehicles: 'rolePermissions.permissions.manageVehicles',
  manageWorkOrders: 'rolePermissions.permissions.manageWorkOrders',
  deleteWorkOrders: 'rolePermissions.permissions.deleteWorkOrders',
  invoiceWorkOrders: 'rolePermissions.permissions.invoiceWorkOrders',
  createSales: 'rolePermissions.permissions.createSales',
  voidSales: 'rolePermissions.permissions.voidSales',
  processReturns: 'rolePermissions.permissions.processReturns',
  manageSales: 'rolePermissions.permissions.manageSales',
  managePurchases: 'rolePermissions.permissions.managePurchases',
  createRequisitions: 'rolePermissions.permissions.createRequisitions',
  approveRequisitions: 'rolePermissions.permissions.approveRequisitions',
  manageCustomers: 'rolePermissions.permissions.manageCustomers',
  manageCustomerCredit: 'rolePermissions.permissions.manageCustomerCredit',
  manageAppointments: 'rolePermissions.permissions.manageAppointments',
  manageServiceAppointments: 'rolePermissions.permissions.manageServiceAppointments',
  collectServiceDeposits: 'rolePermissions.permissions.collectServiceDeposits',
  payServiceDepositRefunds: 'rolePermissions.permissions.payServiceDepositRefunds',
  approveServiceDepositExceptions: 'rolePermissions.permissions.approveServiceDepositExceptions',
  manageKitchenStations: 'rolePermissions.permissions.manageKitchenStations',
  manageRestaurantOrders: 'rolePermissions.permissions.manageRestaurantOrders',
  takeRestaurantOrders: 'rolePermissions.permissions.takeRestaurantOrders',
  manageTables: 'rolePermissions.permissions.manageTables',
  removeServiceCharge: 'rolePermissions.permissions.removeServiceCharge',
  overrideDeliveryRules: 'rolePermissions.permissions.overrideDeliveryRules',
  manageInsuranceEstimates: 'rolePermissions.permissions.manageInsuranceEstimates',
  manageInsuranceCompanies: 'rolePermissions.permissions.manageInsuranceCompanies',
  manageFiles: 'rolePermissions.permissions.manageFiles',
  uploadFiles: 'rolePermissions.permissions.uploadFiles',
  deleteFiles: 'rolePermissions.permissions.deleteFiles',
  viewReports: 'rolePermissions.permissions.viewReports',
  manageCommissions: 'rolePermissions.permissions.manageCommissions',
  manageDealers: 'rolePermissions.permissions.manageDealers',
  managePOS: 'rolePermissions.permissions.managePOS',
  managePrintTemplates: 'rolePermissions.permissions.managePrintTemplates',
  viewActivityLogs: 'rolePermissions.permissions.viewActivityLogs',
  manageSavedReports: 'rolePermissions.permissions.manageSavedReports',
  viewAccounting: 'rolePermissions.permissions.viewAccounting',
  manageAccounting: 'rolePermissions.permissions.manageAccounting',
  manageEmployees: 'rolePermissions.permissions.manageEmployees',
  correctPastAttendance: 'rolePermissions.permissions.correctPastAttendance',
  approveLeaveOvertime: 'rolePermissions.permissions.approveLeaveOvertime',
  manageLeaveBalances: 'rolePermissions.permissions.manageLeaveBalances',
  displayAttendanceQr: 'rolePermissions.permissions.displayAttendanceQr',
  manageStaffDocuments: 'rolePermissions.permissions.manageStaffDocuments',
  manageSalaryComponents: 'rolePermissions.permissions.manageSalaryComponents',
  processPayroll: 'rolePermissions.permissions.processPayroll',
  viewPayroll: 'rolePermissions.permissions.viewPayroll',
  viewOwnPaySlips: 'rolePermissions.permissions.viewOwnPaySlips',
  viewOwnCommissions: 'rolePermissions.permissions.viewOwnCommissions',
  requestAdvance: 'rolePermissions.permissions.requestAdvance',
  approveAdvances: 'rolePermissions.permissions.approveAdvances',
  disburseAdvances: 'rolePermissions.permissions.disburseAdvances',
  managePaymentConnectors: 'rolePermissions.permissions.managePaymentConnectors',
} as const

/**
 * The name of a role in the language of the screen. A role the company made
 * itself keeps the name its owner gave it.
 */
function translateRole(t: SettingsTranslator, role: string): string {
  const key = ROLE_LABEL_KEYS[role as keyof typeof ROLE_LABEL_KEYS]
  return key ? t(key) : role
}

/** The name of a group of permissions in the language of the screen. */
function translateCategory(t: SettingsTranslator, category: string): string {
  const key = CATEGORY_LABEL_KEYS[category as keyof typeof CATEGORY_LABEL_KEYS]
  return key ? t(key) : category
}

/** The name of a permission in the language of the screen. */
function translatePermission(t: SettingsTranslator, permission: Permission): string {
  const key = PERMISSION_LABEL_KEYS[permission]
  return key ? t(key) : PERMISSION_LABELS[permission]
}

const HIERARCHY_COLORS: Record<number, string> = {
  100: 'bg-pp-danger-soft text-pp-danger',
  80: 'bg-pp-warning-soft text-pp-warning border border-pp-warning/40',
  70: 'bg-pp-warning-soft text-pp-warning',
  60: 'bg-pp-info-soft text-pp-info',
  40: 'bg-pp-success-soft text-pp-success',
  30: 'bg-pp-surface-2 text-pp-fg-soft',
}

function getHierarchyBadge(level: number): string {
  return HIERARCHY_COLORS[level] || HIERARCHY_COLORS[30]
}

const controlled = ['correctPastAttendance', 'approveLeaveOvertime', 'manageLeaveBalances']
type PersonalGrant = { userId: string; enabled: boolean; roleGranted: boolean; effective: boolean; version: number }
const grantUrl = '/api/leave/approval-grants'

function ApprovalGrants({ roles }: { roles: OverrideData | null }) {
  const t = useTranslations('settings.rolePermissions.approval')
  const [people, setPeople] = useState<{ value: string; label: string }[]>([])
  const [userId, setUserId] = useState('')
  const [grant, setGrant] = useState<PersonalGrant>()
  const [pending, setPending] = useState<Submission>()
  const [busy, setBusy] = useState(false)
  const [revision, refresh] = useState(0)
  const [message, setMessage] = useState<'failed' | 'stale' | 'saved' | 'unknown'>()

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    async function load() {
      const res = await fetch(userId ? grantUrl + '?userId=' + encodeURIComponent(userId) : '/api/attendance/policy',
        { cache: 'no-store', signal })
      if (!res.ok) throw new Error('GRANT_UNAVAILABLE')
      const data = await res.json()
      if (signal.aborted) return
      if (userId) setGrant(data)
      else if (data.owner) setPeople(data.people.map((p: { id: string; name: string }) => ({ value: p.id, label: p.name })))
    }
    load().catch(() => { if (!signal.aborted) setMessage('failed') })
    return () => controller.abort()
  }, [userId, revision, roles])

  async function save(intent: Submission) {
    setBusy(true)
    try {
      const res = await fetch(grantUrl, { method: 'PUT', body: intent.body, cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': intent.key } })
      if (res.status >= 500) throw new Error('UNCONFIRMED')
      setPending(undefined)
      setMessage(res.ok ? 'saved' : res.status === 409 ? 'stale' : 'failed')
    } catch {
      setPending(intent)
      setMessage('unknown')
    } finally {
      setGrant(undefined)
      refresh(n => n + 1)
      setBusy(false)
    }
  }

  return <section className="space-y-3 rounded-lg border border-pp-border p-4">
    <h2 className="font-semibold">{t('title')}</h2>
    <p className="text-sm">{t('help')}</p>
    <Select items={people} value={userId || null} disabled={busy || !!pending} onValueChange={value => {
      setGrant(undefined)
      setMessage(undefined)
      setUserId(value ?? '')
    }}>
      <SelectTrigger aria-label={t('person')} className={touchTarget + ' ' + hierarchyStyles.selectTrigger}>
        <SelectValue placeholder={t('person')} /><ChevronDown size={16} />
      </SelectTrigger>
      <SelectContent className={hierarchyStyles.selectContent}>
        {people.map(p => <SelectItem key={p.value} value={p.value} label={p.label}
          className={touchTarget + ' ' + hierarchyStyles.selectItem}>{p.label}</SelectItem>)}
      </SelectContent>
    </Select>
    {grant && grant.userId === userId && <div className="flex flex-wrap items-center gap-3">
      <span>{grant.roleGranted ? t('byRole') : t('noRole')}</span>
      <span>{grant.effective ? t('effective') : t('inactive')}</span>
      <Button className={grant.enabled ? button : primary} disabled={busy || !!pending}
        onClick={() => save(submission({ userId, enabled: !grant.enabled, expectedVersion: grant.version }))}>
        {grant.enabled ? t('revoke') : t('grant')}
      </Button>
    </div>}
    <p role="status">{message && t(message)}</p>
    {pending && <Button className={button} disabled={busy} onClick={() => save(pending)}>{t('retry')}</Button>}
  </section>
}

function RolePermissionsPageInner() {
  const { data: session } = useSession()
  const t = useTranslations('settings')
  const { describe, describeStatus, describeNetwork } = useErrorDisplay()

  const [data, setData] = useState<OverrideData | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [selectedRole, setSelectedRole] = useState<string>('manager')
  const [isCustomRole, setIsCustomRole] = useState(false)
  const [localOverrides, setLocalOverrides] = useState<Record<string, boolean>>({})
  const [staffChanges, setStaffChanges] = useState<Record<string, boolean | null>>({})
  const [dirty, setDirty] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [showCreateModal, setShowCreateModal] = useState(false)

  // The outcome of a refused operation is kept as a descriptor, so a language
  // switch renders it again in the new language.
  const [error, setError] = useState<ErrorDescriptor | null>(null)
  const [errorStatus, setErrorStatus] = useState<number | null>(null)

  const tenantSlug = session?.user?.tenantSlug || ''
  const businessType = session?.user?.businessType || 'retail'

  // Filter roles and permission categories by business type
  const builtinRoles = useMemo(() => getRolesForBusinessType(businessType), [businessType])
  const businessCategories = useMemo(() => getCategoriesForBusinessType(businessType), [businessType])

  const roleLabel = useCallback((role: string) => translateRole(t, role), [t])

  const categoryLabel = useCallback((category: string) => translateCategory(t, category), [t])

  // The waiter takes the orders of the tables and of the cars. Whether he
  // may take the money of them at all is the decision of the owner of the
  // company (owner decision D1), so the switch of the waiter says what it
  // decides and not the name of the permission of the code.
  //
  // The role the decisions are taken on: a person with a custom role is
  // judged on the base role of that custom role, the same way the server
  // judges the permissions of the company.
  const effectiveSelectedRole = isCustomRole
    ? data?.customRoles.find(r => r.id === selectedRole)?.baseRole ?? ''
    : selectedRole

  const permissionLabel = useCallback(
    (permission: Permission) =>
      permission === 'createSales' && effectiveSelectedRole === 'waiter'
        ? t('rolePermissions.permissions.createSalesCollect')
        : translatePermission(t, permission),
    [effectiveSelectedRole, t],
  )

  const fetchData = useCallback(async () => {
    try {
      const res = await fetch('/api/role-permissions')
      if (res.ok) {
        const result: OverrideData = await res.json()
        setData(result)
        setError(null)
        setErrorStatus(null)
      } else {
        const body = await res.json().catch(() => null)
        const descriptor = resolveErrorDescriptor(body)
        setError(descriptor)
        setErrorStatus(res.status)
        toast.error(descriptor ? describe(descriptor) : describeStatus(res.status))
      }
    } catch {
      toast.error(describeNetwork())
    } finally {
      setLoading(false)
    }
  }, [describe, describeStatus, describeNetwork])

  useRealtimeData(fetchData, { entityType: 'settings' })

  // When selected role changes, load its current state into local overrides
  useEffect(() => {
    if (!data) return
    const allPerms = Object.keys(ROLE_PERMISSIONS) as Permission[]

    if (isCustomRole) {
      const customRole = data.customRoles.find(r => r.id === selectedRole)
      if (customRole) {
        const perms: Record<string, boolean> = {}
        for (const p of allPerms) {
          // Custom role: explicit permission or base role system default
          const explicit = customRole.permissions[p]
          if (explicit !== undefined) {
            perms[p] = explicit
          } else {
            const defaults = ROLE_PERMISSIONS[p] as readonly string[]
            perms[p] = controlled.includes(p)
              ? data.builtinOverrides[customRole.baseRole]?.[p] ?? false
              : defaults.includes(customRole.baseRole)
          }
        }
        setLocalOverrides(perms)
      }
    } else {
      const overrides = data.builtinOverrides[selectedRole] || {}
      const perms: Record<string, boolean> = {}
      for (const p of allPerms) {
        const systemDefault = (ROLE_PERMISSIONS[p] as readonly string[]).includes(selectedRole)
        perms[p] = overrides[p] !== undefined ? overrides[p] : systemDefault
      }
      setLocalOverrides(perms)
    }
    setStaffChanges({})
    setDirty(false)
  }, [data, selectedRole, isCustomRole])

  const setPermission = useCallback(
    (permKey: string, granted: boolean) => {
      if (selectedRole === 'owner' && !isCustomRole) return // Owner is immutable
      if (OWNER_ONLY_PERMISSIONS.includes(permKey as Permission)) return // Protected permissions
      if (controlled.includes(permKey)) setStaffChanges(prev => ({ ...prev, [permKey]: granted }))
      setLocalOverrides(prev => ({ ...prev, [permKey]: granted }))
      setDirty(true)
    },
    [selectedRole, isCustomRole],
  )

  const handleSave = useCallback(async () => {
    setSaving(true)
    // An absent override lets personal grants apply. A deliberate false is a denial.
    const overrides = { ...localOverrides }
    for (const key of controlled) {
      const explicit = isCustomRole
        ? data?.customRoles.find(r => r.id === selectedRole)?.permissions[key]
        : data?.builtinOverrides[selectedRole]?.[key]
      if (staffChanges[key] === null || (staffChanges[key] === undefined && explicit === undefined)) delete overrides[key]
    }
    try {
      if (isCustomRole) {
        // Save custom role permissions
        const res = await fetch(`/api/custom-roles/${selectedRole}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ permissions: overrides }),
        })
        if (!res.ok) {
          const body = await res.json().catch(() => null)
          const descriptor = resolveErrorDescriptor(body)
          setError(descriptor)
          setErrorStatus(res.status)
          toast.error(descriptor ? describe(descriptor) : describeStatus(res.status))
          return
        }
      } else {
        // Save built-in role overrides
        const res = await fetch('/api/role-permissions', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ role: selectedRole, overrides }),
        })
        if (!res.ok) {
          const body = await res.json().catch(() => null)
          const descriptor = resolveErrorDescriptor(body)
          setError(descriptor)
          setErrorStatus(res.status)
          toast.error(descriptor ? describe(descriptor) : describeStatus(res.status))
          return
        }
      }
      toast.success(t('rolePermissions.toasts.saved'))
      setDirty(false)
      fetchData()
    } catch {
      toast.error(describeNetwork())
    } finally {
      setSaving(false)
    }
  }, [data, staffChanges, isCustomRole, selectedRole, localOverrides, fetchData, describe, describeStatus, describeNetwork, t])

  const handleReset = useCallback(async () => {
    if (isCustomRole) return // Custom roles don't have "system defaults"
    if (!confirm(t('rolePermissions.confirmReset.message', { role: roleLabel(selectedRole) }))) return
    setSaving(true)
    try {
      const res = await fetch('/api/role-permissions/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: selectedRole }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => null)
        const descriptor = resolveErrorDescriptor(body)
        setError(descriptor)
        setErrorStatus(res.status)
        toast.error(descriptor ? describe(descriptor) : describeStatus(res.status))
        return
      }
      toast.success(t('rolePermissions.toasts.resetDone'))
      setDirty(false)
      fetchData()
    } catch {
      toast.error(describeNetwork())
    } finally {
      setSaving(false)
    }
  }, [isCustomRole, selectedRole, roleLabel, fetchData, describe, describeStatus, describeNetwork, t])

  const handleDeleteCustomRole = useCallback(
    async (roleId: string) => {
      if (!confirm(t('rolePermissions.confirmDelete.message'))) return
      try {
        const res = await fetch(`/api/custom-roles/${roleId}`, { method: 'DELETE' })
        if (!res.ok) {
          const body = await res.json().catch(() => null)
          const descriptor = resolveErrorDescriptor(body)
          setError(descriptor)
          setErrorStatus(res.status)
          toast.error(descriptor ? describe(descriptor) : describeStatus(res.status))
          return
        }
        toast.success(t('rolePermissions.toasts.deleted'))
        setSelectedRole('manager')
        setIsCustomRole(false)
        fetchData()
      } catch {
        toast.error(describeNetwork())
      }
    },
    [fetchData, describe, describeStatus, describeNetwork, t],
  )

  // Count overrides for each role
  const overrideCounts = useMemo(() => {
    if (!data) return {}
    const counts: Record<string, number> = {}
    for (const [role, overrides] of Object.entries(data.builtinOverrides)) {
      counts[role] = Object.keys(overrides).length
    }
    return counts
  }, [data])

  // Filter permissions by search + business type
  const filteredCategories = useMemo(() => {
    const q = searchQuery.toLowerCase()
    const result: Record<string, Permission[]> = {}
    for (const [category, perms] of Object.entries(businessCategories)) {
      const filtered = perms.filter(p => {
        if (!q) return true
        return (
          permissionLabel(p).toLowerCase().includes(q) ||
          PERMISSION_LABELS[p].toLowerCase().includes(q) ||
          p.toLowerCase().includes(q) ||
          categoryLabel(category).toLowerCase().includes(q) ||
          category.toLowerCase().includes(q)
        )
      })
      if (filtered.length > 0) result[category] = filtered
    }
    return result
  }, [businessCategories, searchQuery, permissionLabel, categoryLabel])

  // Check if a permission differs from system default
  const isOverridden = useCallback(
    (permKey: string): boolean => {
      if (isCustomRole) return true // All custom role permissions are "custom"
      const systemDefault = (ROLE_PERMISSIONS[permKey as Permission] as readonly string[]).includes(
        selectedRole,
      )
      return localOverrides[permKey] !== systemDefault
    },
    [isCustomRole, selectedRole, localOverrides],
  )

  const isOwnerSelected = selectedRole === 'owner' && !isCustomRole

  return (
    <PermissionGuard
      permission="manageTenant"
      fallback={
        <HierarchyAccessDenied tenantSlug={tenantSlug} message={t('common.forbiddenError')} t={t} />
      }
    >
      <div className="space-y-4">
        <Breadcrumb
          items={[
            { label: t('nav.settings'), href: `/c/${tenantSlug}/settings` },
            { label: t('rolePermissions.title') },
          ]}
        />

        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-pp-fg flex items-center gap-2">
              <Shield size={24} aria-hidden="true" />
              {t('rolePermissions.title')}
            </h1>
            <p className="text-sm text-pp-fg-muted mt-1">{t('rolePermissions.subtitle')}</p>
          </div>
        </div>

        {session?.user?.role === 'owner' && <ApprovalGrants key={tenantSlug} roles={data} />}

        {error || errorStatus ? (
          <div
            role="alert"
            className="rounded-[var(--pp-radius-md)] border border-pp-danger/40 bg-pp-danger-soft px-3 py-2 text-pp-sm text-pp-danger"
          >
            {error ? describe(error) : errorStatus ? describeStatus(errorStatus) : null}
          </div>
        ) : null}

        {loading ? (
          <div className="flex items-center justify-center py-20">
            <Loader2 size={24} className="animate-spin text-pp-fg-muted" aria-hidden="true" />
            <span className="sr-only">{t('rolePermissions.loading')}</span>
          </div>
        ) : (
          <div className="flex flex-col lg:flex-row gap-4 min-h-[600px]">
            {/* Left Panel - Role List */}
            <div className="w-full lg:w-72 flex-shrink-0 bg-pp-surface border border-pp-border rounded-lg overflow-hidden">
              <div className="p-3 border-b border-pp-border">
                <h3 className="text-sm font-semibold text-pp-fg-soft">
                  {t('rolePermissions.builtinRoles')}
                </h3>
              </div>
              <div className="max-h-[380px] overflow-y-auto">
                {builtinRoles.map(role => {
                  const level = ROLE_HIERARCHY[role] || 0
                  const isSelected = selectedRole === role && !isCustomRole
                  const overrideCount = overrideCounts[role] || 0
                  return (
                    <Button
                      type="button"
                      key={role}
                      onClick={() => {
                        setSelectedRole(role)
                        setIsCustomRole(false)
                        setDirty(false)
                      }}
                      className={`${touchTarget} w-full px-3 py-2.5 text-start flex items-center gap-2 transition-colors ${
                        isSelected
                          ? 'bg-pp-accent-soft border-e-2 border-pp-accent'
                          : 'hover:bg-pp-surface-2'
                      }`}
                    >
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <span
                            className={`text-sm font-medium truncate ${
                              isSelected ? 'text-pp-accent-soft-fg' : 'text-pp-fg'
                            }`}
                          >
                            {roleLabel(role)}
                          </span>
                          <span
                            className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium ${getHierarchyBadge(
                              level,
                            )}`}
                          >
                            <bdi dir="ltr">L{level}</bdi>
                          </span>
                        </div>
                        {overrideCount > 0 && (
                          <span className="text-[11px] text-pp-warning">
                            {t('rolePermissions.overrideCount', {
                              count: overrideCount,
                              countText: String(overrideCount),
                            })}
                          </span>
                        )}
                      </div>
                      {isSelected && (
                        <ChevronRight size={14} className="text-pp-accent flex-shrink-0 rtl:-scale-x-100" />
                      )}
                    </Button>
                  )
                })}
              </div>

              {/* Custom Roles Section */}
              <div className="border-t border-pp-border">
                <div className="p-3 flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-pp-fg-soft">
                    {t('rolePermissions.customRoles')}
                  </h3>
                  <Button
                    type="button"
                    pendingAnnouncement=""
                    onClick={() => setShowCreateModal(true)}
                    title={t('rolePermissions.createCustomRole')}
                    aria-label={t('rolePermissions.createCustomRole')}
                    className={touchTarget + ' ' + hierarchyStyles.rowActionButton}
                  >
                    <Plus size={16} aria-hidden="true" />
                  </Button>
                </div>
                <div className="max-h-[200px] overflow-y-auto">
                  {data?.customRoles.length === 0 && (
                    <p className="px-3 pb-3 text-xs text-pp-fg-muted">
                      {t('rolePermissions.noCustomRoles')}
                    </p>
                  )}
                  {data?.customRoles.map(cr => {
                    const isSelected = selectedRole === cr.id && isCustomRole
                    const baseLevel = ROLE_HIERARCHY[cr.baseRole as UserRole] || 0
                    return (
                      <Button
                        type="button"
                        key={cr.id}
                        onClick={() => {
                          setSelectedRole(cr.id)
                          setIsCustomRole(true)
                          setDirty(false)
                        }}
                        className={`${touchTarget} w-full px-3 py-2.5 text-start flex items-center gap-2 transition-colors ${
                          isSelected
                            ? 'bg-pp-accent-soft border-e-2 border-pp-accent'
                            : 'hover:bg-pp-surface-2'
                        }`}
                      >
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2">
                            {cr.color && (
                              <span
                                className="w-2.5 h-2.5 rounded-full flex-shrink-0"
                                style={{ backgroundColor: cr.color }}
                              />
                            )}
                            <span
                              className={`text-sm font-medium truncate ${
                                isSelected ? 'text-pp-accent-soft-fg' : 'text-pp-fg'
                              }`}
                            >
                              {cr.name}
                            </span>
                          </div>
                          <span className="text-[11px] text-pp-fg-muted">
                            {t('rolePermissions.basedOn', { role: roleLabel(cr.baseRole) })}{' '}
                            (<bdi dir="ltr">L{baseLevel}</bdi>)
                          </span>
                        </div>
                        {isSelected && (
                          <ChevronRight size={14} className="text-pp-accent flex-shrink-0 rtl:-scale-x-100" />
                        )}
                      </Button>
                    )
                  })}
                </div>
              </div>
            </div>

            {/* Right Panel - Permission Grid */}
            <div className="flex-1 min-w-0 bg-pp-surface border border-pp-border rounded-lg overflow-hidden flex flex-col">
              {/* Header */}
              <div className="p-4 border-b border-pp-border flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-3 flex-wrap">
                  <h2 className="text-lg font-semibold text-pp-fg">
                    {isCustomRole
                      ? data?.customRoles.find(r => r.id === selectedRole)?.name ||
                        t('rolePermissions.customRoleName')
                      : roleLabel(selectedRole)}
                  </h2>
                  {isOwnerSelected && (
                    <span className="text-xs bg-pp-danger-soft text-pp-danger px-2 py-0.5 rounded-full">
                      {t('rolePermissions.ownerImmutable')}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                  {/* Search */}
                  <div className="relative flex-1 sm:flex-initial">
                    <Search
                      size={14}
                      className="absolute start-2.5 top-1/2 -translate-y-1/2 text-pp-fg-muted"
                      aria-hidden="true"
                    />
                    <Input
                      type="text"
                      placeholder={t('rolePermissions.searchPlaceholder')}
                      aria-label={t('rolePermissions.searchPlaceholder')}
                      value={searchQuery}
                      onValueChange={setSearchQuery}
                      className={cn(touchTarget, hierarchyStyles.input, 'ps-8 pe-3 sm:w-48')}
                    />
                  </div>
                  {/* Reset to defaults */}
                  {!isCustomRole && !isOwnerSelected && (
                    <Button
                      type="button"
                      data-variant="secondary"
                      pendingAnnouncement=""
                      disabled={saving}
                      onClick={() => {
                        void handleReset()
                      }}
                      className={touchTarget + ' ' + hierarchyStyles.secondaryButton}
                    >
                      <RotateCcw size={14} aria-hidden="true" />
                      <span>{t('rolePermissions.actions.reset')}</span>
                    </Button>
                  )}
                  {/* Delete custom role */}
                  {isCustomRole && (
                    <Button
                      type="button"
                      pendingAnnouncement=""
                      onClick={() => {
                        void handleDeleteCustomRole(selectedRole)
                      }}
                      className={touchTarget + ' ' + hierarchyStyles.rowDangerButton}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                      <span>{t('rolePermissions.actions.delete')}</span>
                    </Button>
                  )}
                  {/* Save */}
                  <Button
                    type="button"
                    data-variant="primary"
                    pendingAnnouncement=""
                    onClick={() => {
                      void handleSave()
                    }}
                    disabled={saving || !dirty || isOwnerSelected}
                    aria-busy={saving || undefined}
                    className={touchTarget + ' ' + hierarchyStyles.primaryButton}
                  >
                    {saving ? (
                      <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                    ) : (
                      <Save size={14} aria-hidden="true" />
                    )}
                    <span>
                      {saving ? t('common.saving') : t('rolePermissions.actions.save')}
                    </span>
                  </Button>
                </div>
              </div>

              {/* Permission Categories */}
              <div className="flex-1 overflow-y-auto p-4 space-y-6">
                {Object.entries(filteredCategories).map(([category, perms]) => (
                  <div key={category}>
                    <h3 className="text-xs font-semibold text-pp-fg-muted uppercase tracking-wider mb-2">
                      {categoryLabel(category)}
                    </h3>
                    <div className="space-y-0.5">
                      {perms.map(perm => {
                        const granted = isOwnerSelected ? true : localOverrides[perm] ?? false
                        const isProtected = OWNER_ONLY_PERMISSIONS.includes(perm)
                        const overridden = !isOwnerSelected && isOverridden(perm)
                        const systemDefault = (ROLE_PERMISSIONS[perm] as readonly string[]).includes(
                          isCustomRole
                            ? data?.customRoles.find(r => r.id === selectedRole)?.baseRole || ''
                            : selectedRole,
                        )

                        return (
                          <div
                            key={perm}
                            className={`flex items-center justify-between gap-3 px-3 py-2 rounded transition-colors ${
                              overridden ? 'bg-pp-warning-soft' : 'hover:bg-pp-surface-2'
                            }`}
                          >
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-sm text-pp-fg">{permissionLabel(perm)}</span>
                                {overridden && (
                                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-pp-surface border border-pp-warning/40 text-pp-warning">
                                    {granted !== systemDefault
                                      ? granted
                                        ? t('rolePermissions.badges.granted')
                                        : t('rolePermissions.badges.revoked')
                                      : t('rolePermissions.badges.custom')}
                                  </span>
                                )}
                                {isProtected && (
                                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-pp-danger-soft text-pp-danger">
                                    {t('rolePermissions.badges.ownerOnly')}
                                  </span>
                                )}
                              </div>
                              <span className="text-[11px] text-pp-fg-muted font-mono">
                                <bdi dir="ltr">{perm}</bdi>
                              </span>
                            </div>
                            {controlled.includes(perm) && !isOwnerSelected && <Button className={button} onClick={() => {
                              const base = data?.customRoles.find(r => r.id === selectedRole)?.baseRole
                              const inherited = base ? data?.builtinOverrides[base]?.[perm] ?? false : false
                              setStaffChanges(prev => ({ ...prev, [perm]: null }))
                              setLocalOverrides(prev => ({ ...prev, [perm]: inherited }))
                              setDirty(true)
                            }}>{t('rolePermissions.approval.inherit')}</Button>}
                            <Switch
                              checked={granted}
                              onCheckedChange={(next) => setPermission(perm, next)}
                              disabled={isOwnerSelected || isProtected}
                              aria-label={permissionLabel(perm)}
                              className={touchTarget + ' shrink-0'}
                            >
                              <SwitchThumb />
                            </Switch>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                ))}

                {Object.keys(filteredCategories).length === 0 && (
                  <div className="text-center py-8 text-pp-fg-muted">
                    <Search size={20} className="mx-auto mb-2 opacity-50" aria-hidden="true" />
                    <p className="text-sm">{t('rolePermissions.emptySearch')}</p>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Create Custom Role Modal */}
        {showCreateModal && (
          <CreateCustomRoleModal
            onClose={() => setShowCreateModal(false)}
            onCreated={(roleId) => {
              setShowCreateModal(false)
              setSelectedRole(roleId)
              setIsCustomRole(true)
              fetchData()
            }}
            availableRoles={builtinRoles}
          />
        )}
      </div>
    </PermissionGuard>
  )
}

// =========== Create Custom Role Modal ===========

function CreateCustomRoleModal({
  onClose,
  onCreated,
  availableRoles,
}: {
  onClose: () => void
  onCreated: (roleId: string) => void
  availableRoles: UserRole[]
}) {
  const t = useTranslations('settings')
  const { describe, describeStatus, describeNetwork } = useErrorDisplay()

  const [name, setName] = useState('')
  const [baseRole, setBaseRole] = useState('cashier')
  const [description, setDescription] = useState('')
  const [color, setColor] = useState('#6366f1')
  const [saving, setSaving] = useState(false)
  const [nameInvalid, setNameInvalid] = useState(false)
  const [error, setError] = useState<ErrorDescriptor | null>(null)
  const [errorStatus, setErrorStatus] = useState<number | null>(null)

  const nameFieldRef = useRef<HTMLInputElement>(null)

  const baseRoleOptions = useMemo(
    () =>
      availableRoles
        .filter(r => r !== 'owner')
        .map(r => ({
          value: r,
          label: t('rolePermissions.createDialog.baseRoleOption', {
            role: translateRole(t, r),
            levelText: String(ROLE_HIERARCHY[r]),
          }),
        })),
    [availableRoles, t],
  )

  async function handleCreate() {
    if (!name.trim()) {
      toast.error(t('rolePermissions.createDialog.nameRequired'))
      setNameInvalid(true)
      return
    }
    setSaving(true)
    setError(null)
    setErrorStatus(null)
    try {
      const res = await fetch('/api/custom-roles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          baseRole,
          description: description.trim() || undefined,
          color,
        }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => null)
        const descriptor = resolveErrorDescriptor(body)
        setError(descriptor)
        setErrorStatus(res.status)
        toast.error(descriptor ? describe(descriptor) : describeStatus(res.status))
        return
      }
      const created = await res.json()
      toast.success(t('rolePermissions.createDialog.created', { name: name.trim() }))
      onCreated(created.id)
    } catch {
      toast.error(describeNetwork())
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open
      modal
      dismissible={!saving}
      closeOnOutsidePress={!saving}
      onOpenChange={(nextOpen, details) => {
        if (!nextOpen) {
          if (saving) {
            details.cancel()
            return
          }
          onClose()
        }
      }}
    >
      <DialogBackdrop className={hierarchyStyles.dialogBackdrop} />
      <DialogContent
        className={cn(hierarchyStyles.dialogContent, 'max-w-[480px]')}
        initialFocus={() => nameFieldRef.current}
      >
        <div className="flex items-center justify-between gap-3 border-b border-pp-border pb-3">
          <DialogTitle className="m-0 text-start text-pp-lg font-semibold text-pp-fg">
            {t('rolePermissions.createDialog.title')}
          </DialogTitle>
          <DialogClose
            disabled={saving}
            aria-label={t('common.closeDialog')}
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[var(--pp-radius-md)] text-pp-fg-muted transition-colors hover:bg-pp-surface-2 hover:text-pp-fg disabled:opacity-50"
          >
            <X className="size-4" aria-hidden="true" />
          </DialogClose>
        </div>

        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            void handleCreate()
          }}
        >
          <DialogDescription className="m-0 text-start text-pp-sm text-pp-fg-muted">
            {t('rolePermissions.createDialog.description')}
          </DialogDescription>

          {error || errorStatus ? (
            <div
              role="alert"
              className="rounded-[var(--pp-radius-md)] border border-pp-danger/40 bg-pp-danger-soft px-3 py-2 text-pp-sm text-pp-danger"
            >
              {error ? describe(error) : errorStatus ? describeStatus(errorStatus) : null}
            </div>
          ) : null}

          <Field name="name" invalid={nameInvalid || undefined} className={hierarchyStyles.field}>
            <FieldLabel className={hierarchyStyles.fieldLabel}>
              {t('rolePermissions.createDialog.nameLabel')}{' '}
              <span className="text-pp-danger" aria-hidden="true">
                *
              </span>
            </FieldLabel>
            <Input
              ref={nameFieldRef}
              value={name}
              onValueChange={(value) => {
                setName(value)
                if (nameInvalid && value.trim()) setNameInvalid(false)
              }}
              placeholder={t('rolePermissions.createDialog.namePlaceholder')}
              maxLength={255}
              required
              className={touchTarget + ' ' + hierarchyStyles.input}
            />
            {nameInvalid && (
              <FieldError match className={hierarchyStyles.fieldError}>
                {t('rolePermissions.createDialog.nameRequired')}
              </FieldError>
            )}
          </Field>

          <Field name="baseRole" className={hierarchyStyles.field}>
            <FieldLabel className={hierarchyStyles.fieldLabel}>
              {t('rolePermissions.createDialog.baseRoleLabel')}{' '}
              <span className="text-pp-danger" aria-hidden="true">
                *
              </span>
            </FieldLabel>
            <Select
              items={baseRoleOptions}
              value={baseRole}
              onValueChange={(nextValue) => {
                if (nextValue) setBaseRole(nextValue)
              }}
            >
              <SelectTrigger className={touchTarget + ' ' + hierarchyStyles.selectTrigger} aria-required="true">
                <SelectValue placeholder={t('rolePermissions.createDialog.baseRoleLabel')} />
                <ChevronDown className="size-4 shrink-0 text-pp-fg-muted" aria-hidden="true" />
              </SelectTrigger>
              <SelectContent className={hierarchyStyles.selectContent}>
                {baseRoleOptions.map(item => (
                  <SelectItem
                    key={item.value}
                    value={item.value}
                    label={item.label}
                    className={touchTarget + ' ' + hierarchyStyles.selectItem}
                  >
                    <span className="flex-1 truncate">{item.label}</span>
                    <SelectItemIndicator className="text-pp-accent">
                      <Check className="size-4" aria-hidden="true" />
                    </SelectItemIndicator>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldDescription className={hierarchyStyles.fieldDescription}>
              {t('rolePermissions.createDialog.baseRoleHint')}
            </FieldDescription>
          </Field>

          <Field name="description" className={hierarchyStyles.field}>
            <FieldLabel className={hierarchyStyles.fieldLabel}>
              {t('rolePermissions.createDialog.descriptionLabel')}
            </FieldLabel>
            <Input
              value={description}
              onValueChange={setDescription}
              placeholder={t('rolePermissions.createDialog.descriptionPlaceholder')}
              maxLength={255}
              className={touchTarget + ' ' + hierarchyStyles.input}
            />
          </Field>

          <div className="flex flex-col gap-1.5">
            <span className={hierarchyStyles.fieldLabel} id="role-permissions-color-label">
              {t('rolePermissions.createDialog.colorLabel')}
            </span>
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                aria-labelledby="role-permissions-color-label"
                className="h-11 w-11 cursor-pointer rounded border border-pp-border-strong bg-pp-surface xl:h-8 xl:w-8"
              />
              <span className="text-sm text-pp-fg-muted">
                <bdi dir="ltr">{color}</bdi>
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-pp-border pt-4">
            <DialogClose
              disabled={saving}
              render={
                <Button
                  type="button"
                  data-variant="secondary"
                  pendingAnnouncement=""
                  disabled={saving}
                  className={touchTarget + ' ' + hierarchyStyles.secondaryButton}
                />
              }
            >
              {t('rolePermissions.createDialog.cancel')}
            </DialogClose>
            <Button
              type="submit"
              data-variant="primary"
              pendingAnnouncement=""
              disabled={saving || !name.trim()}
              aria-busy={saving || undefined}
              className={touchTarget + ' ' + hierarchyStyles.primaryButton}
            >
              {saving ? (
                <Loader2 size={14} className="animate-spin" aria-hidden="true" />
              ) : (
                <Plus size={14} aria-hidden="true" />
              )}
              <span>
                {saving ? t('common.creating') : t('rolePermissions.createDialog.create')}
              </span>
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export default function RolePermissionsPage() {
  return (
    <CompanyScopeGuard>
      <RolePermissionsPageInner />
    </CompanyScopeGuard>
  )
}
