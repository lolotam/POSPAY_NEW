'use client'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState, useCallback, useMemo } from 'react'
import { useSession } from 'next-auth/react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { Check, Loader2, Save, Shield, ShieldX } from 'lucide-react'
import { useRealtimeData } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { PermissionGuard } from '@/components/auth/PermissionGuard'
import { Breadcrumb } from '@/components/ui/page-header'
import { hierarchyStyles } from '@/components/settings/hierarchy-shared'
import { getRolesForBusinessType, ROLE_HIERARCHY, type UserRole } from '@/lib/auth/roles'
import { errorContractHeaders } from '@/lib/errors/contract'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'
import { useErrorDisplay } from '@/lib/errors/adapter'
import { cn } from '@/lib/utils'

interface ModuleAccessRow {
  moduleKey: string
  role: string
  isEnabled: boolean
}

/**
 * The modules of the matrix. The key is the data that is sent to the server
 * and that is stored, so only the label of the module is translated.
 */
const MODULE_LABEL_KEYS = {
  dashboard: 'moduleAccess.modules.dashboard',
  stock: 'moduleAccess.modules.stock',
  selling: 'moduleAccess.modules.selling',
  buying: 'moduleAccess.modules.buying',
  'auto-service': 'moduleAccess.modules.auto-service',
  restaurant: 'moduleAccess.modules.restaurant',
  hr: 'moduleAccess.modules.hr',
  accounting: 'moduleAccess.modules.accounting',
  reports: 'moduleAccess.modules.reports',
  my: 'moduleAccess.modules.my',
  settings: 'moduleAccess.modules.settings',
} as const

/** The roles of the matrix. The role id is the value that is sent to the server. */
const ROLE_LABEL_KEYS = {
  owner: 'moduleAccess.roles.owner',
  manager: 'moduleAccess.roles.manager',
  system_manager: 'moduleAccess.roles.system_manager',
  accounts_manager: 'moduleAccess.roles.accounts_manager',
  sales_manager: 'moduleAccess.roles.sales_manager',
  purchase_manager: 'moduleAccess.roles.purchase_manager',
  hr_manager: 'moduleAccess.roles.hr_manager',
  stock_manager: 'moduleAccess.roles.stock_manager',
  cashier: 'moduleAccess.roles.cashier',
  technician: 'moduleAccess.roles.technician',
  chef: 'moduleAccess.roles.chef',
  waiter: 'moduleAccess.roles.waiter',
  pos_user: 'moduleAccess.roles.pos_user',
  report_user: 'moduleAccess.roles.report_user',
  dealer_sales: 'moduleAccess.roles.dealer_sales',
} as const

// Modules specific to certain business types
const BUSINESS_TYPE_MODULES: Record<string, string[]> = {
  auto_service: ['auto-service'],
  dealership: ['auto-service'],
  restaurant: ['restaurant'],
}

function ModuleAccessPageInner() {
  const { data: session } = useSession()
  const t = useTranslations('settings')
  const { describe, describeStatus, describeNetwork } = useErrorDisplay()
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
    return Object.keys(MODULE_LABEL_KEYS).filter(
      key => !allSpecificModules.has(key) || allowedSpecific.has(key)
    )
  }, [businessType])

  /** The failure of a request is read through the error contract. */
  const describeFailure = useCallback(
    async (res: Response): Promise<string> => {
      const body = await res.json().catch(() => null)
      const descriptor = resolveErrorDescriptor(body)
      return descriptor ? describe(descriptor) : describeStatus(res.status)
    },
    [describe, describeStatus]
  )

  /** The translated label of a module key. */
  const moduleLabel = useCallback(
    (moduleKey: string): string => {
      const labelKey = MODULE_LABEL_KEYS[moduleKey as keyof typeof MODULE_LABEL_KEYS]
      return labelKey ? t(labelKey) : moduleKey
    },
    [t]
  )

  /** The translated label of a role id. */
  const roleLabel = useCallback(
    (role: string): string => {
      const labelKey = ROLE_LABEL_KEYS[role as keyof typeof ROLE_LABEL_KEYS]
      return labelKey ? t(labelKey) : role
    },
    [t]
  )

  const fetchAccess = useCallback(async () => {
    try {
      const res = await fetch('/api/module-access', { headers: errorContractHeaders() })
      if (res.ok) {
        const data = await res.json()
        setRows(Array.isArray(data) ? data : data.data || [])
      }
    } catch {
      toast.error(describeNetwork())
    } finally {
      setLoading(false)
    }
  }, [describeNetwork])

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
        headers: { 'Content-Type': 'application/json', ...errorContractHeaders() },
        body: JSON.stringify({ entries: rows }),
      })
      if (res.ok) {
        toast.success(t('moduleAccess.toasts.updated'))
        setDirty(false)
      } else {
        toast.error(await describeFailure(res))
      }
    } catch {
      toast.error(describeNetwork())
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <div
        className="flex items-center justify-center py-24"
        role="status"
        aria-label={t('moduleAccess.loading')}
      >
        <Loader2 className="w-8 h-8 animate-spin text-pp-fg-muted" aria-hidden="true" />
      </div>
    )
  }

  return (
    <PermissionGuard
      permission="manageModuleAccess"
      fallback={
        <div className="flex flex-col items-center justify-center min-h-[400px] gap-4 px-4">
          <ShieldX size={48} className="text-pp-fg-muted" aria-hidden="true" />
          <h2 className="text-xl font-semibold text-pp-fg-soft">{t('common.accessDeniedTitle')}</h2>
          <p className="text-pp-fg-muted text-center max-w-md">{t('moduleAccess.accessDenied')}</p>
        </div>
      }
    >
      <div className="p-4 sm:p-6 space-y-6">
        <Breadcrumb
          items={[
            { label: t('nav.settings') },
            { label: t('moduleAccess.breadcrumb') },
          ]}
        />

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-pp-fg">{t('moduleAccess.title')}</h2>
            <p className="text-sm text-pp-fg-muted mt-1">
              {t('moduleAccess.description')}
            </p>
          </div>
          <Button
            type="button"
            data-variant="primary"
            pendingAnnouncement=""
            onClick={() => {
              void handleSave()
            }}
            disabled={saving || !dirty}
            aria-busy={saving || undefined}
            className={hierarchyStyles.primaryButton}
          >
            {saving ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <Save className="w-4 h-4" aria-hidden="true" />
            )}
            <span>{t('moduleAccess.save')}</span>
          </Button>
        </div>

        <div
          role="region"
          aria-label={t('moduleAccess.tableCaption')}
          tabIndex={0}
          className={cn(hierarchyStyles.tableContainer, 'border-0 shadow-none rounded-none')}
        >
          <table className="w-full min-w-[720px] text-pp-xs sm:text-pp-sm">
            <caption className="sr-only">{t('moduleAccess.tableCaption')}</caption>
            <thead className="bg-pp-surface-2 table-sticky-header">
              <tr className="border-b border-pp-border text-start text-pp-2xs sm:text-pp-sm font-medium text-pp-fg-muted uppercase tracking-wider">
                <th scope="col" className="px-4 py-3 min-w-[160px] whitespace-nowrap">
                  {t('moduleAccess.columns.module')}
                </th>
                {visibleRoles.map((role) => (
                  <th key={role} scope="col" className="px-4 py-3 text-center whitespace-nowrap">
                    <div className="text-[11px] leading-tight">{roleLabel(role)}</div>
                    <div className="text-[9px] text-pp-fg-muted font-normal">
                      <bdi dir="ltr">L{ROLE_HIERARCHY[role as UserRole] || 0}</bdi>
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-pp-border">
              {visibleModuleKeys.map((moduleKey) => (
                <tr key={moduleKey} className="hover:bg-pp-surface-2">
                  <td className="px-4 py-3 text-pp-xs sm:text-pp-sm font-medium text-pp-fg whitespace-nowrap">
                    <span className="flex items-center gap-2">
                      <Shield className="w-4 h-4 text-pp-fg-muted shrink-0" aria-hidden="true" />
                      {moduleLabel(moduleKey)}
                    </span>
                  </td>
                  {visibleRoles.map((role) => (
                    <td key={role} className="px-4 py-3 text-center">
                      <label className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 cursor-pointer">
                        <Checkbox
                          checked={isEnabled(moduleKey, role)}
                          onCheckedChange={() => toggle(moduleKey, role)}
                          className={hierarchyStyles.checkbox}
                        >
                          <CheckboxIndicator>
                            <Check className="size-3.5" aria-hidden="true" />
                          </CheckboxIndicator>
                        </Checkbox>
                      </label>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="text-sm text-pp-warning bg-pp-warning-soft border border-pp-warning/30 rounded p-3">
          <strong>{t('moduleAccess.note.label')}</strong> {t('moduleAccess.note.text')}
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