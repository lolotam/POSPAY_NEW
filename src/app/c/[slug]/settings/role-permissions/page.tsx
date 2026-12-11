'use client'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState, useCallback, useMemo, useEffect } from 'react'
import { useSession } from 'next-auth/react'
import { useRealtimeData } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { PermissionGuard } from '@/components/auth/PermissionGuard'
import { Breadcrumb } from '@/components/ui/page-header'
import {
  Shield, Save, RotateCcw, Plus, Trash2, Loader2,
  ChevronRight, Check, X, Search, Pencil,
} from 'lucide-react'
import {
  ROLE_PERMISSIONS,
  PERMISSION_LABELS,
  OWNER_ONLY_PERMISSIONS,
  ROLE_HIERARCHY,
  getRolesForBusinessType,
  getCategoriesForBusinessType,
  type Permission,
  type UserRole,
} from '@/lib/auth/roles'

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


const ROLE_LABELS: Record<string, string> = {
  owner: 'Owner',
  manager: 'Manager',
  system_manager: 'System Manager',
  accounts_manager: 'Accounts Manager',
  sales_manager: 'Sales Manager',
  purchase_manager: 'Purchase Manager',
  hr_manager: 'HR Manager',
  stock_manager: 'Stock Manager',
  cashier: 'Cashier',
  technician: 'Technician',
  chef: 'Chef',
  waiter: 'Waiter',
  pos_user: 'POS User',
  report_user: 'Report User',
  dealer_sales: 'Dealer Sales',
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

function RolePermissionsPageInner() {
  const { data: session } = useSession()
  const [data, setData] = useState<OverrideData | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [selectedRole, setSelectedRole] = useState<string>('manager')
  const [isCustomRole, setIsCustomRole] = useState(false)
  const [localOverrides, setLocalOverrides] = useState<Record<string, boolean>>({})
  const [dirty, setDirty] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [showCreateModal, setShowCreateModal] = useState(false)

  const tenantSlug = session?.user?.tenantSlug || ''
  const businessType = session?.user?.businessType || 'retail'

  // Filter roles and permission categories by business type
  const builtinRoles = useMemo(() => getRolesForBusinessType(businessType), [businessType])
  const businessCategories = useMemo(() => getCategoriesForBusinessType(businessType), [businessType])

  const fetchData = useCallback(async () => {
    try {
      const res = await fetch('/api/role-permissions')
      if (res.ok) {
        const result: OverrideData = await res.json()
        setData(result)
      }
    } catch {
      toast.error('Failed to load role permissions')
    } finally {
      setLoading(false)
    }
  }, [])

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
            perms[p] = defaults.includes(customRole.baseRole)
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
    setDirty(false)
  }, [data, selectedRole, isCustomRole])

  const togglePermission = useCallback((permKey: string) => {
    if (selectedRole === 'owner' && !isCustomRole) return // Owner is immutable
    if (OWNER_ONLY_PERMISSIONS.includes(permKey as Permission)) return // Protected permissions
    setLocalOverrides(prev => ({ ...prev, [permKey]: !prev[permKey] }))
    setDirty(true)
  }, [selectedRole, isCustomRole])

  const handleSave = useCallback(async () => {
    setSaving(true)
    try {
      if (isCustomRole) {
        // Save custom role permissions
        const res = await fetch(`/api/custom-roles/${selectedRole}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ permissions: localOverrides }),
        })
        if (!res.ok) {
          const err = await res.json()
          throw new Error(err.error || 'Failed to save')
        }
      } else {
        // Save built-in role overrides
        const res = await fetch('/api/role-permissions', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ role: selectedRole, overrides: localOverrides }),
        })
        if (!res.ok) {
          const err = await res.json()
          throw new Error(err.error || 'Failed to save')
        }
      }
      toast.success('Permissions saved')
      setDirty(false)
      fetchData()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to save permissions')
    } finally {
      setSaving(false)
    }
  }, [isCustomRole, selectedRole, localOverrides, fetchData])

  const handleReset = useCallback(async () => {
    if (isCustomRole) return // Custom roles don't have "system defaults"
    if (!confirm(`Reset ${ROLE_LABELS[selectedRole] || selectedRole} to system defaults? All overrides will be removed.`)) return
    setSaving(true)
    try {
      const res = await fetch('/api/role-permissions/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: selectedRole }),
      })
      if (!res.ok) throw new Error('Failed to reset')
      toast.success('Reset to system defaults')
      setDirty(false)
      fetchData()
    } catch {
      toast.error('Failed to reset permissions')
    } finally {
      setSaving(false)
    }
  }, [isCustomRole, selectedRole, fetchData])

  const handleDeleteCustomRole = useCallback(async (roleId: string) => {
    if (!confirm('Delete this custom role? This action cannot be undone.')) return
    try {
      const res = await fetch(`/api/custom-roles/${roleId}`, { method: 'DELETE' })
      if (!res.ok) {
        const err = await res.json()
        throw new Error(err.error || 'Failed to delete')
      }
      toast.success('Custom role deleted')
      setSelectedRole('manager')
      setIsCustomRole(false)
      fetchData()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to delete custom role')
    }
  }, [fetchData])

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
        return PERMISSION_LABELS[p].toLowerCase().includes(q) || p.toLowerCase().includes(q) || category.toLowerCase().includes(q)
      })
      if (filtered.length > 0) result[category] = filtered
    }
    return result
  }, [searchQuery])

  // Check if a permission differs from system default
  const isOverridden = useCallback((permKey: string): boolean => {
    if (isCustomRole) return true // All custom role permissions are "custom"
    const systemDefault = (ROLE_PERMISSIONS[permKey as Permission] as readonly string[]).includes(selectedRole)
    return localOverrides[permKey] !== systemDefault
  }, [isCustomRole, selectedRole, localOverrides])

  const isOwnerSelected = selectedRole === 'owner' && !isCustomRole

  return (
    <PermissionGuard permission="manageTenant">
      <div className="space-y-4">
        <Breadcrumb
          items={[
            { label: 'Settings', href: `/c/${tenantSlug}/settings` },
            { label: 'Role Permissions' },
          ]}
        />

        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-pp-fg flex items-center gap-2">
              <Shield size={24} />
              Role Permissions
            </h1>
            <p className="text-sm text-pp-fg-muted mt-1">
              Customize what each role can access across your business
            </p>
          </div>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-20">
            <Loader2 size={24} className="animate-spin text-pp-fg-muted" />
          </div>
        ) : (
          <div className="flex flex-col lg:flex-row gap-4 min-h-[600px]">
            {/* Left Panel - Role List */}
            <div className="w-full lg:w-72 flex-shrink-0 bg-pp-surface border border-pp-border rounded-lg overflow-hidden">
              <div className="p-3 border-b border-pp-border">
                <h3 className="text-sm font-semibold text-pp-fg-soft">Built-in Roles</h3>
              </div>
              <div className="max-h-[380px] overflow-y-auto">
                {builtinRoles.map(role => {
                  const level = ROLE_HIERARCHY[role] || 0
                  const isSelected = selectedRole === role && !isCustomRole
                  const overrideCount = overrideCounts[role] || 0
                  return (
                    <button
                      type="button"
                      key={role}
                      onClick={() => { setSelectedRole(role); setIsCustomRole(false); setDirty(false) }}
                      className={`min-h-[44px] xl:min-h-0 w-full px-3 py-2.5 text-start flex items-center gap-2 transition-colors ${
                        isSelected
                          ? 'bg-pp-accent-soft border-e-2 border-pp-accent'
                          : 'hover:bg-pp-surface-2'
                      }`}
                    >
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className={`text-sm font-medium truncate ${isSelected ? 'text-pp-accent-soft-fg' : 'text-pp-fg'}`}>
                            {ROLE_LABELS[role]}
                          </span>
                          <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium ${getHierarchyBadge(level)}`}>
                            L{level}
                          </span>
                        </div>
                        {overrideCount > 0 && (
                          <span className="text-[11px] text-pp-warning">
                            {overrideCount} override{overrideCount > 1 ? 's' : ''}
                          </span>
                        )}
                      </div>
                      {isSelected && <ChevronRight size={14} className="text-pp-accent flex-shrink-0 rtl:-scale-x-100" />}
                    </button>
                  )
                })}
              </div>

              {/* Custom Roles Section */}
              <div className="border-t border-pp-border">
                <div className="p-3 flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-pp-fg-soft">Custom Roles</h3>
                  <button
                    type="button"
                    onClick={() => setShowCreateModal(true)}
                    className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1 hover:bg-pp-surface-2 rounded transition-colors"
                    title="Create custom role"
                    aria-label="Create custom role"
                  >
                    <Plus size={16} className="text-pp-fg-muted" />
                  </button>
                </div>
                <div className="max-h-[200px] overflow-y-auto">
                  {data?.customRoles.length === 0 && (
                    <p className="px-3 pb-3 text-xs text-pp-fg-muted">No custom roles yet</p>
                  )}
                  {data?.customRoles.map(cr => {
                    const isSelected = selectedRole === cr.id && isCustomRole
                    const baseLevel = ROLE_HIERARCHY[cr.baseRole as UserRole] || 0
                    return (
                      <button
                        type="button"
                        key={cr.id}
                        onClick={() => { setSelectedRole(cr.id); setIsCustomRole(true); setDirty(false) }}
                        className={`min-h-[44px] xl:min-h-0 w-full px-3 py-2.5 text-start flex items-center gap-2 transition-colors ${
                          isSelected
                            ? 'bg-pp-accent-soft border-e-2 border-pp-accent'
                            : 'hover:bg-pp-surface-2'
                        }`}
                      >
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2">
                            {cr.color && (
                              <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: cr.color }} />
                            )}
                            <span className={`text-sm font-medium truncate ${isSelected ? 'text-pp-accent-soft-fg' : 'text-pp-fg'}`}>
                              {cr.name}
                            </span>
                          </div>
                          <span className="text-[11px] text-pp-fg-muted">
                            Based on {ROLE_LABELS[cr.baseRole] || cr.baseRole} (L{baseLevel})
                          </span>
                        </div>
                        {isSelected && <ChevronRight size={14} className="text-pp-accent flex-shrink-0 rtl:-scale-x-100" />}
                      </button>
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
                      ? data?.customRoles.find(r => r.id === selectedRole)?.name || 'Custom Role'
                      : ROLE_LABELS[selectedRole] || selectedRole}
                  </h2>
                  {isOwnerSelected && (
                    <span className="text-xs bg-pp-danger-soft text-pp-danger px-2 py-0.5 rounded-full">
                      All permissions (immutable)
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                  {/* Search */}
                  <div className="relative flex-1 sm:flex-initial">
                    <Search size={14} className="absolute start-2.5 top-1/2 -translate-y-1/2 text-pp-fg-muted" />
                    <Input
                      type="text"
                      placeholder="Search permissions..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="h-auto min-h-[44px] xl:min-h-0 ps-8 pe-3 py-1.5 text-sm border-pp-border-strong rounded bg-pp-surface dark:bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted w-full sm:w-48 focus-visible:ring-pp-ring focus-visible:border-pp-accent"
                    />
                  </div>
                  {/* Reset to defaults */}
                  {!isCustomRole && !isOwnerSelected && (
                    <button
                      type="button"
                      onClick={handleReset}
                      disabled={saving}
                      className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 text-sm text-pp-fg-soft hover:bg-pp-surface-2 rounded transition-colors"
                    >
                      <RotateCcw size={14} />
                      Reset
                    </button>
                  )}
                  {/* Delete custom role */}
                  {isCustomRole && (
                    <button
                      type="button"
                      onClick={() => handleDeleteCustomRole(selectedRole)}
                      className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 text-sm text-pp-danger hover:bg-pp-danger-soft rounded transition-colors"
                    >
                      <Trash2 size={14} />
                      Delete
                    </button>
                  )}
                  {/* Save */}
                  <Button
                    type="button"
                    onClick={handleSave}
                    disabled={saving || !dirty || isOwnerSelected}
                    className="h-auto min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-1.5 text-sm font-medium text-pp-primary-fg bg-pp-primary hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed rounded transition-colors"
                  >
                    {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                    Save
                  </Button>
                </div>
              </div>

              {/* Permission Categories */}
              <div className="flex-1 overflow-y-auto p-4 space-y-6">
                {Object.entries(filteredCategories).map(([category, perms]) => (
                  <div key={category}>
                    <h3 className="text-xs font-semibold text-pp-fg-muted uppercase tracking-wider mb-2">
                      {category}
                    </h3>
                    <div className="space-y-0.5">
                      {perms.map(perm => {
                        const granted = isOwnerSelected ? true : localOverrides[perm] ?? false
                        const isProtected = OWNER_ONLY_PERMISSIONS.includes(perm)
                        const overridden = !isOwnerSelected && isOverridden(perm)
                        const systemDefault = (ROLE_PERMISSIONS[perm] as readonly string[]).includes(
                          isCustomRole
                            ? data?.customRoles.find(r => r.id === selectedRole)?.baseRole || ''
                            : selectedRole
                        )

                        return (
                          <div
                            key={perm}
                            className={`flex items-center justify-between gap-3 px-3 py-2 rounded transition-colors ${
                              overridden
                                ? 'bg-pp-warning-soft'
                                : 'hover:bg-pp-surface-2'
                            }`}
                          >
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-sm text-pp-fg">
                                  {PERMISSION_LABELS[perm]}
                                </span>
                                {overridden && (
                                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-pp-surface border border-pp-warning/40 text-pp-warning">
                                    {granted !== systemDefault ? (granted ? 'granted' : 'revoked') : 'custom'}
                                  </span>
                                )}
                                {isProtected && (
                                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-pp-danger-soft text-pp-danger">
                                    owner only
                                  </span>
                                )}
                              </div>
                              <span className="text-[11px] text-pp-fg-muted font-mono">
                                <bdi dir="ltr">{perm}</bdi>
                              </span>
                            </div>
                            <button
                              type="button"
                              aria-label={PERMISSION_LABELS[perm]}
                              aria-pressed={granted}
                              onClick={() => togglePermission(perm)}
                              disabled={isOwnerSelected || isProtected}
                              className={`relative w-10 h-5 rounded-full transition-colors flex-shrink-0 ${
                                isOwnerSelected || isProtected ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'
                              } ${
                                granted
                                  ? 'bg-pp-success'
                                  : 'bg-pp-surface-3'
                              }`}
                            >
                              <span
                                className={`absolute top-0.5 w-4 h-4 rounded-full bg-pp-surface shadow-pp-xs transition-all ${
                                  granted ? 'start-[22px]' : 'start-0.5'
                                }`}
                              />
                            </button>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                ))}

                {Object.keys(filteredCategories).length === 0 && (
                  <div className="text-center py-8 text-pp-fg-muted">
                    <Search size={20} className="mx-auto mb-2 opacity-50" />
                    <p className="text-sm">No permissions match your search</p>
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
  const [name, setName] = useState('')
  const [baseRole, setBaseRole] = useState('cashier')
  const [description, setDescription] = useState('')
  const [color, setColor] = useState('#6366f1')
  const [saving, setSaving] = useState(false)

  const baseRoleOptions = availableRoles.filter(r => r !== 'owner')

  async function handleCreate() {
    if (!name.trim()) {
      toast.error('Name is required')
      return
    }
    setSaving(true)
    try {
      const res = await fetch('/api/custom-roles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), baseRole, description: description.trim() || undefined, color }),
      })
      if (!res.ok) {
        const err = await res.json()
        throw new Error(err.error || 'Failed to create')
      }
      const created = await res.json()
      toast.success(`Custom role "${name}" created`)
      onCreated(created.id)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to create custom role')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      isOpen
      onClose={() => { if (!saving) onClose() }}
      title="Create Custom Role"
      size="sm"
      closeOnBackdrop
      footer={
        <div className="flex justify-end gap-3">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={saving}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm border-pp-border-strong bg-pp-surface text-pp-fg hover:bg-pp-surface-2 shadow-none active:bg-pp-surface-3 dark:bg-pp-surface dark:text-pp-fg dark:border-pp-border-strong dark:hover:bg-pp-surface-2 rounded transition-colors"
          >
            Cancel
          </Button>
          <Button
            type="button"
            onClick={handleCreate}
            disabled={saving || !name.trim()}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-medium text-pp-primary-fg bg-pp-primary hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50 rounded transition-colors flex items-center gap-1.5"
          >
            {saving ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
            Create Role
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-pp-fg-muted">
          Custom roles inherit permissions from a base role.
        </p>

        <div>
          <label className="block text-sm font-medium text-pp-fg-soft mb-1">
            Role Name *
          </label>
          <Input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g., Senior Cashier"
            className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border-pp-border-strong rounded bg-pp-surface dark:bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-accent"
            autoFocus
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-pp-fg-soft mb-1">
            Base Role *
          </label>
          <select
            value={baseRole}
            onChange={(e) => setBaseRole(e.target.value)}
            className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
          >
            {baseRoleOptions.map(r => (
              <option key={r} value={r}>{ROLE_LABELS[r]} (Level {ROLE_HIERARCHY[r]})</option>
            ))}
          </select>
          <p className="text-xs text-pp-fg-muted mt-1">Determines hierarchy level and default permissions</p>
        </div>

        <div>
          <label className="block text-sm font-medium text-pp-fg-soft mb-1">
            Description
          </label>
          <Input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="What this role is for..."
            className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-sm border-pp-border-strong rounded bg-pp-surface dark:bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-accent"
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-pp-fg-soft mb-1">
            Color
          </label>
          <div className="flex items-center gap-2">
            <input
              type="color"
              value={color}
              onChange={(e) => setColor(e.target.value)}
              className="w-8 h-8 rounded border border-pp-border-strong cursor-pointer"
            />
            <span className="text-sm text-pp-fg-muted"><bdi dir="ltr">{color}</bdi></span>
          </div>
        </div>
      </div>
    </Modal>
  )
}

export default function RolePermissionsPage() {
  return (
    <CompanyScopeGuard>
      <RolePermissionsPageInner />
    </CompanyScopeGuard>
  )
}