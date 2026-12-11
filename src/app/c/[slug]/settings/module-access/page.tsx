'use client'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState, useCallback, useMemo } from 'react'
import { useSession } from 'next-auth/react'
import { useRealtimeData } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { PermissionGuard } from '@/components/auth/PermissionGuard'
import { Breadcrumb } from '@/components/ui/page-header'
import { Button } from '@/components/ui/button'
import { Loader2, Shield, Save } from 'lucide-react'
import { getRolesForBusinessType, ROLE_HIERARCHY, type UserRole } from '@/lib/auth/roles'

interface ModuleAccessRow {
  moduleKey: string
  role: string
  isEnabled: boolean
}

const MODULE_LABELS: Record<string, string> = {
  dashboard: 'Dashboard',
  stock: 'Stock',
  selling: 'Selling',
  buying: 'Buying',
  'auto-service': 'Auto Service',
  restaurant: 'Restaurant',
  hr: 'HR',
  accounting: 'Accounting',
  reports: 'Reports',
  my: 'My Portal',
  settings: 'Settings',
}

const ROLE_LABELS: Record<string, string> = {
  owner: 'Owner',
  manager: 'Manager',
  system_manager: 'Sys Manager',
  accounts_manager: 'Accounts Mgr',
  sales_manager: 'Sales Mgr',
  purchase_manager: 'Purchase Mgr',
  hr_manager: 'HR Manager',
  stock_manager: 'Stock Mgr',
  cashier: 'Cashier',
  technician: 'Technician',
  chef: 'Chef',
  waiter: 'Waiter',
  pos_user: 'POS User',
  report_user: 'Report User',
  dealer_sales: 'Dealer Sales',
}

// Modules specific to certain business types
const BUSINESS_TYPE_MODULES: Record<string, string[]> = {
  auto_service: ['auto-service'],
  dealership: ['auto-service'],
  restaurant: ['restaurant'],
}

function ModuleAccessPageInner() {
  const { data: session } = useSession()
  const businessType = session?.user?.businessType || 'retail'
  const [rows, setRows] = useState<ModuleAccessRow[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)

  // Filter roles and modules by business type
  const visibleRoles = useMemo(() => getRolesForBusinessType(businessType), [businessType])
  const visibleModuleKeys = useMemo(() => {
    const allSpecificModules = new Set<string>()
    for (const mods of Object.values(BUSINESS_TYPE_MODULES)) {
      for (const m of mods) allSpecificModules.add(m)
    }
    const allowedSpecific = new Set(BUSINESS_TYPE_MODULES[businessType] || [])
    return Object.keys(MODULE_LABELS).filter(
      key => !allSpecificModules.has(key) || allowedSpecific.has(key)
    )
  }, [businessType])

  const fetchAccess = useCallback(async () => {
    try {
      const res = await fetch('/api/module-access')
      if (res.ok) {
        const data = await res.json()
        setRows(Array.isArray(data) ? data : data.data || [])
      }
    } catch {
      toast.error('Failed to load module access')
    } finally {
      setLoading(false)
    }
  }, [])

  useRealtimeData(fetchAccess, { entityType: 'module-access' })

  function isEnabled(moduleKey: string, role: string): boolean {
    const row = rows.find((r) => r.moduleKey === moduleKey && r.role === role)
    return row ? row.isEnabled : true // default enabled
  }

  function toggle(moduleKey: string, role: string) {
    setDirty(true)
    setRows((prev) => {
      const idx = prev.findIndex((r) => r.moduleKey === moduleKey && r.role === role)
      if (idx >= 0) {
        const updated = [...prev]
        updated[idx] = { ...updated[idx], isEnabled: !updated[idx].isEnabled }
        return updated
      }
      return [...prev, { moduleKey, role, isEnabled: false }]
    })
  }

  async function handleSave() {
    setSaving(true)
    try {
      const res = await fetch('/api/module-access', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entries: rows }),
      })
      if (res.ok) {
        toast.success('Module access updated')
        setDirty(false)
      } else {
        const err = await res.json()
        toast.error(err.error || 'Failed to save')
      }
    } catch {
      toast.error('Failed to save module access')
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="w-8 h-8 animate-spin text-pp-fg-muted" />
      </div>
    )
  }

  return (
    <PermissionGuard permission="manageModuleAccess">
      <div className="p-4 sm:p-6 space-y-6">
        <Breadcrumb items={[{ label: 'Settings' }, { label: 'Module Access' }]} />

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-pp-fg">Module Access Control</h2>
            <p className="text-sm text-pp-fg-muted mt-1">
              Control which modules each role can access. Unchecked modules will be hidden from the sidebar.
            </p>
          </div>
          <Button
            type="button"
            onClick={handleSave}
            disabled={saving || !dirty}
            className="h-auto min-h-[44px] xl:min-h-0 flex items-center gap-2 px-4 py-2 bg-pp-primary text-pp-primary-fg rounded text-sm font-medium hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            Save Changes
          </Button>
        </div>

        <div className="bg-pp-surface rounded border border-pp-border overflow-x-auto">
          <table className="w-full text-xs sm:text-sm">
            <thead className="bg-pp-surface-2 table-sticky-header">
              <tr className="border-b border-pp-border text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                <th className="px-4 py-3 min-w-[160px]">Module</th>
                {visibleRoles.map((role) => (
                  <th key={role} className="px-4 py-3 text-center">
                    <div className="text-[11px] leading-tight">{ROLE_LABELS[role] || role}</div>
                    <div className="text-[9px] text-pp-fg-muted font-normal">L{ROLE_HIERARCHY[role as UserRole] || 0}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-pp-border">
              {visibleModuleKeys.map((moduleKey) => (
                <tr key={moduleKey} className="hover:bg-pp-surface-2">
                  <td className="px-4 py-3 text-sm font-medium text-pp-fg flex items-center gap-2 whitespace-nowrap">
                    <Shield className="w-4 h-4 text-pp-fg-muted shrink-0" aria-hidden="true" />
                    {MODULE_LABELS[moduleKey]}
                  </td>
                  {visibleRoles.map((role) => (
                    <td key={role} className="px-4 py-3 text-center">
                      <label className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={isEnabled(moduleKey, role)}
                          onChange={() => toggle(moduleKey, role)}
                          className="w-4 h-4 accent-pp-accent rounded border-pp-border-strong focus:ring-pp-ring"
                        />
                      </label>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="text-sm text-pp-warning bg-pp-warning-soft border border-pp-warning/30 rounded p-3">
          <strong>Note:</strong> Module access controls visibility only. Permission checks still apply at the API level.
          Modules with no row default to enabled for all roles.
        </div>
      </div>
    </PermissionGuard>
  )
}

export default function ModuleAccessPage() {
  return (
    <CompanyScopeGuard>
      <ModuleAccessPageInner />
    </CompanyScopeGuard>
  )
}