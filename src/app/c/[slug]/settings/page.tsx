'use client'

import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { useSession, signOut } from 'next-auth/react'
import { OfflineDeviceSettings } from '@/components/pos/OfflineDeviceSettings'
import { useLocale, useTranslations } from 'next-intl'
import { toast } from '@/components/ui/toast'
import {
  Printer, Search,
  ChevronDown, ChevronUp, ChevronRight, Users, Car, ClipboardList,
  Bell, FolderTree, Home, User, CreditCard, Warehouse, Monitor, Gift,
  Loader2, LogOut, DollarSign, ArrowLeftRight, Sparkles,
  FileText, Bookmark, ShieldCheck, Image, Bot, Layers, Building2, Wallet, Check,
  Truck,
} from 'lucide-react'
import Link from 'next/link'
import { OfflineIdleSettings } from '@/components/pos/OfflineIdleSettings'
import { ServiceChargeSettings } from '@/components/settings/ServiceChargeSettings'
import { DeliveryPlatformSettings } from '@/components/restaurant/DeliveryPlatformSettings'
import { useDeliveryPlatformAccess } from '@/hooks/usePermission'
import { hasResolvedPermission, usePermissionsPending, useResolvedPermission } from '@/hooks/usePermission'
import { useEffectivePermissions } from '@/hooks/useEffectivePermissions'
import { Button } from '@ui-sdk/react/button'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select'
import { DocumentType, PaperSize, PrintSettings, DocumentPrintSettings, DEFAULT_PRINT_SETTINGS, PAPER_SIZES } from '@/lib/print/types'
import { useDebounce } from '@/hooks/useDebounce'
import { hasPermission } from '@/lib/auth/roles'
import { broadcastAuthEvent } from '@/lib/auth/events'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { useMyScope } from '@/hooks/useMyScope'
import { COMPANY_ONLY_SCREENS } from '@/lib/navigation/company-only'
import { AIConsentModal } from '@/components/modals'
import { SectionCard, Field as InfoField, FieldGrid } from '@/components/ui/section-card'
import { LogoUpload } from '@/components/ui/logo-upload'
import { hierarchyStyles } from '@/components/settings/hierarchy-shared'
import { touchCheckbox, touchCheckboxMark } from '@/components/ui/touch-target'
import { useErrorDisplay } from '@/lib/errors/adapter'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'

/**
 * The words of every paper size of the print module. The sizes themselves come
 * from the print module, so the settings screen never names a size that the
 * module does not know.
 */
const PAPER_SIZE_LABEL_KEYS = {
  thermal_58mm: 'index.print.paperSizes.thermal58mm',
  thermal_80mm: 'index.print.paperSizes.thermal80mm',
  a4: 'index.print.paperSizes.a4',
  a5: 'index.print.paperSizes.a5',
  letter: 'index.print.paperSizes.letter',
  legal: 'index.print.paperSizes.legal',
} as const satisfies Record<PaperSize, string>

/** The screens a branch-limited person may not open (generated, R-C2). */
const COMPANY_ONLY_PATHS = new Set(COMPANY_ONLY_SCREENS)

interface NavCardProps {
  href: string
  icon: React.ReactNode
  iconBg: string
  title: string
  description: string
}

function SettingsNavCard({ href, icon, iconBg, title, description }: NavCardProps) {
  return (
    <Link href={href}>
      <div className="bg-pp-surface border border-pp-border rounded p-4 hover:border-pp-accent transition-colors group flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className={`p-2 ${iconBg} rounded shrink-0`}>{icon}</div>
          <div className="min-w-0">
            <h3 className="font-medium text-pp-fg">{title}</h3>
            <p className="text-sm text-pp-fg-muted">{description}</p>
          </div>
        </div>
        <ChevronRight size={18} className="text-pp-fg-muted group-hover:text-pp-accent transition-colors flex-shrink-0 rtl:-scale-x-100" />
      </div>
    </Link>
  )
}

/**
 * True only while the fail-closed read of the effective grants is current
 * and carries manageUsers (T02/S121).
 *
 * The read of `useEffectivePermissions(true)` marks itself stale the moment
 * a change of the settings asks for it again, so this reads false for the
 * whole refresh: the Staff card leaves the grid and the search at once, and
 * it comes back only when the fresh answer of the server carries the literal
 * true. Only the Staff card reads this: the other cards keep their own reads.
 */
function useCurrentStaffGrant(): boolean {
  const { permissions, loading, stale, failed } = useEffectivePermissions(true)
  if (loading || stale || failed || !permissions) return false
  return hasResolvedPermission(permissions, 'manageUsers')
}

export default function SettingsPage() {
  const { data: session, update } = useSession()
  const { tenantSlug, tenantId } = useCompany()
  const offlineLocale = useLocale()
  const registerText = useTranslations('pos.offlineRegister')
  const t = useTranslations('settings')
  const { describe, describeStatus, describeNetwork } = useErrorDisplay()
  // The branch scope of the person: a card that leads to a company-only
  // screen is offered only to a person known to be at company level, so
  // nothing company-only shows while the scope is being read or when the read
  // failed (station 1.9c, part C, R-C3).
  const { scope } = useMyScope()
  const isCompanyScope = scope?.mode === 'company'
  const staffGrant = useResolvedPermission('manageUsers')
  // The Staff card needs the grant of the authenticated person of the active
  // company (the guard that was already here) and the same grant still
  // current: a refresh retires the card at once, and only the fresh literal
  // true of the server brings it back.
  const staffGrantCurrent = useCurrentStaffGrant()
  const canManageUsers = staffGrant && staffGrantCurrent && session?.user?.tenantId === tenantId
  const canManageServiceCharge = useResolvedPermission('manageSettings')
  const permissionsPending = usePermissionsPending()
  // 023 T022/T017: the delivery platform card answers to the server
  // capability alone — it fails closed while pending, stale or failed, so no
  // denial placeholder is offered to a non-owner at all.
  const deliveryPlatformCard = useDeliveryPlatformAccess()
  const showDeliveryPlatforms = deliveryPlatformCard.configure === true
  const [settingsSearch, setSettingsSearch] = useState('')
  const [wamd, setWamd] = useState<{ eligible: boolean; mobile: string; changed: boolean }>()
  const mayEditWamd = isCompanyScope && (session?.user?.role === 'owner' || session?.user?.role === 'system_manager')

  async function saveWamd() {
    if (!wamd || !mayEditWamd) return
    try {
      const response = await fetch('/api/tenant', { method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ salonWamdMobile: wamd.mobile.trim() || null }) })
      if (!response.ok) { toast.error(describeStatus(response.status)); return }
      const result = await response.json()
      setWamd(value => value && ({ ...value, mobile: result.salonWamdMobile ?? '',
        changed: value.changed || result.salonWamdChanged }))
      toast.success(t('salonWamd.saved'))
    } catch {
      toast.error(describeNetwork())
    }
  }

  // AI toggle state
  const [aiEnabled, setAiEnabled] = useState(session?.user?.aiEnabled ?? false)
  const [aiConsentAcceptedAt, setAiConsentAcceptedAt] = useState<string | null>(null)
  const [showAIConsent, setShowAIConsent] = useState(false)
  const [togglingAI, setTogglingAI] = useState(false)

  // Print settings state
  const [printSettings, setPrintSettings] = useState<DocumentPrintSettings>(DEFAULT_PRINT_SETTINGS)
  const [loadingPrintSettings, setLoadingPrintSettings] = useState(true)
  const [savingPrintSettings, setSavingPrintSettings] = useState(false)
  const [expandedDoc, setExpandedDoc] = useState<DocumentType | null>(null)
  const printUpdatedAtRef = useRef<string | null>(null)

  // Fetch tenant settings (AI + Tax)
  useEffect(() => {
    async function fetchTenantSettings() {
      try {
        const res = await fetch('/api/tenant')
        if (res.ok) {
          const data = await res.json()
          setAiEnabled(data.aiEnabled ?? false)
          setAiConsentAcceptedAt(data.aiConsentAcceptedAt ?? null)
          setWamd({ eligible: data.country === 'KW' && data.currency === 'KWD',
            mobile: data.salonWamdMobile ?? '', changed: !!data.salonWamdChangedAt })
        }
      } catch { /* silent */ }
    }
    fetchTenantSettings()
  }, [])

  const loadPrintSettings = useCallback(async (): Promise<boolean> => {
    setLoadingPrintSettings(true)
    try {
      const res = await fetch('/api/print-settings')
      if (res.ok) {
        printUpdatedAtRef.current = res.headers?.get('X-Settings-Updated-At') || null
        const data = await res.json()
        setPrintSettings(data)
        return true
      }
      return false
    } catch (err) {
      console.error('Failed to load print settings:', err)
      return false
    } finally {
      setLoadingPrintSettings(false)
    }
  }, [])

  useEffect(() => {
    loadPrintSettings()
  }, [loadPrintSettings])

  const pendingSettingsRef = useRef<DocumentPrintSettings | null>(null)
  const printSaveInFlightRef = useRef(false)

  const savePrintSettingsToServer = useCallback(async () => {
    if (printSaveInFlightRef.current || !pendingSettingsRef.current) return

    printSaveInFlightRef.current = true
    setSavingPrintSettings(true)
    try {
      while (pendingSettingsRef.current) {
        const settings = pendingSettingsRef.current
        pendingSettingsRef.current = null

        const payload: Record<string, unknown> = { ...settings }
        if (printUpdatedAtRef.current) {
          payload.expectedUpdatedAt = printUpdatedAtRef.current
        }
        const res = await fetch('/api/print-settings', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })
        if (res.status === 409) {
          pendingSettingsRef.current = null
          const data = await res.json().catch(() => ({}))
          const descriptor = resolveErrorDescriptor(data)
          toast.error(descriptor ? describe(descriptor) : describeStatus(res.status))
          const reloaded = await loadPrintSettings()
          if (!reloaded) {
            toast.error(t('index.toasts.printReloadFailed'))
          }
          return
        } else if (res.ok) {
          const nextUpdatedAt = res.headers?.get('X-Settings-Updated-At') || null
          if (nextUpdatedAt) {
            printUpdatedAtRef.current = nextUpdatedAt
          }
          if (!pendingSettingsRef.current) {
            toast.success(t('index.toasts.printSaved'))
          }
        } else {
          const data = await res.json().catch(() => null)
          const descriptor = resolveErrorDescriptor(data)
          toast.error(descriptor ? describe(descriptor) : describeStatus(res.status))
        }
      }
    } catch {
      toast.error(describeNetwork())
    } finally {
      printSaveInFlightRef.current = false
      setSavingPrintSettings(false)
    }
  }, [describe, describeNetwork, describeStatus, loadPrintSettings, t])

  const debouncedSave = useDebounce(savePrintSettingsToServer, 800)

  function updateDocumentSettings(docType: DocumentType, updates: Partial<PrintSettings>) {
    const newSettings = {
      ...printSettings,
      [docType]: { ...printSettings[docType], ...updates },
    }
    setPrintSettings(newSettings)
    pendingSettingsRef.current = newSettings
    debouncedSave()
  }

  function updateMargin(docType: DocumentType, side: 'top' | 'right' | 'bottom' | 'left', value: number) {
    const newSettings = {
      ...printSettings,
      [docType]: {
        ...printSettings[docType],
        margins: { ...printSettings[docType].margins, [side]: Math.max(0, value) },
      },
    }
    setPrintSettings(newSettings)
    pendingSettingsRef.current = newSettings
    debouncedSave()
  }

  async function handleAIToggle(enable: boolean) {
    if (enable && !aiConsentAcceptedAt) {
      // First time enabling — show consent modal
      setShowAIConsent(true)
      return
    }

    setTogglingAI(true)
    try {
      const res = await fetch('/api/tenant', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ aiEnabled: enable }),
      })

      if (res.ok) {
        setAiEnabled(enable)
        await update({ aiEnabled: enable })
        toast.success(enable ? t('index.toasts.aiEnabled') : t('index.toasts.aiDisabled'))
      } else {
        const data = await res.json().catch(() => null)
        const descriptor = resolveErrorDescriptor(data)
        toast.error(descriptor ? describe(descriptor) : describeStatus(res.status))
      }
    } catch {
      toast.error(describeNetwork())
    } finally {
      setTogglingAI(false)
    }
  }

  async function handleAIConsent() {
    setTogglingAI(true)
    try {
      const res = await fetch('/api/tenant', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ aiEnabled: true }),
      })

      if (res.ok) {
        setAiEnabled(true)
        setAiConsentAcceptedAt(new Date().toISOString())
        setShowAIConsent(false)
        await update({ aiEnabled: true })
        toast.success(t('index.toasts.aiEnabled'))
      } else {
        const data = await res.json().catch(() => null)
        const descriptor = resolveErrorDescriptor(data)
        toast.error(descriptor ? describe(descriptor) : describeStatus(res.status))
      }
    } catch {
      toast.error(describeNetwork())
    } finally {
      setTogglingAI(false)
    }
  }

  const isAutoService = session?.user?.businessType === 'auto_service'
  const isDealership = session?.user?.businessType === 'dealership'
  const isVehicleBusiness = isAutoService || isDealership
  // The old rates of the workshop belong to the auto service and to the other
  // companies that do not run the engine of the salon: a salon runs the
  // engine of the plans, so it does not see the card of the legacy engine.
  // The condition is the one of the sidebar.
  const isSalon = session?.user?.businessType === 'salon'

  // The paper sizes of the print settings. The label of every size is read
  // here, so the paper sizes of the print module stay the source of the
  // values and the settings namespace carries the words of the labels.
  const paperSizeItems = useMemo(
    () =>
      (Object.keys(PAPER_SIZES) as PaperSize[]).map((value) => ({
        value,
        label: t(PAPER_SIZE_LABEL_KEYS[value]),
      })),
    [t],
  )

  // Build nav cards data for filtering
  const allNavCards = useMemo(() => {
    const role = session?.user?.role || ''
    const cards: (NavCardProps & { visible: boolean })[] = [
      { href: `/c/${tenantSlug}/settings/staff`, icon: <Users size={20} className="text-pp-info" />, iconBg: 'bg-pp-info-soft', title: t('index.nav.staff.title'), description: t('index.nav.staff.description'), visible: canManageUsers },
      { href: `/c/${tenantSlug}/settings/role-permissions`, icon: <ShieldCheck size={20} className="text-pp-danger" />, iconBg: 'bg-pp-danger-soft', title: t('index.nav.rolePermissions.title'), description: t('index.nav.rolePermissions.description'), visible: role === 'owner' },
      { href: `/c/${tenantSlug}/settings/commissions`, icon: <DollarSign size={20} className="text-pp-success" />, iconBg: 'bg-pp-success-soft', title: t('index.nav.commissions.title'), description: t('index.nav.commissions.description'), visible: hasPermission(role, 'manageCommissions') && !isSalon },
      { href: `/c/${tenantSlug}/settings/notifications`, icon: <Bell size={20} className="text-pp-info" />, iconBg: 'bg-pp-info-soft', title: t('index.nav.notifications.title'), description: t('index.nav.notifications.description'), visible: true },
      { href: `/c/${tenantSlug}/settings/files`, icon: <FolderTree size={20} className="text-pp-warning" />, iconBg: 'bg-pp-warning-soft', title: t('index.nav.files.title'), description: t('index.nav.files.description'), visible: true },
      { href: `/c/${tenantSlug}/settings/import-export`, icon: <ArrowLeftRight size={20} className="text-pp-info" />, iconBg: 'bg-pp-info-soft', title: t('index.nav.importExport.title'), description: t('index.nav.importExport.description'), visible: true },
      { href: `/c/${tenantSlug}/settings/activities`, icon: <Layers size={20} className="text-pp-info" />, iconBg: 'bg-pp-info-soft', title: t('nav.activities'), description: t('nav.activitiesDescription'), visible: hasPermission(role, 'manageTenant') },
      { href: `/c/${tenantSlug}/settings/branches`, icon: <Building2 size={20} className="text-pp-accent-soft-fg" />, iconBg: 'bg-pp-accent-soft', title: t('nav.branches'), description: t('nav.branchesDescription'), visible: hasPermission(role, 'manageTenant') },
      { href: `/c/${tenantSlug}/settings/payment-connectors`, icon: <Wallet size={20} className="text-pp-success" />, iconBg: 'bg-pp-success-soft', title: t('nav.paymentConnectors'), description: t('nav.paymentConnectorsDescription'), visible: role === 'owner' && hasPermission(role, 'managePaymentConnectors', session?.user?.tenantId, session?.user?.customRoleId) },
      { href: `/c/${tenantSlug}/settings/warehouses`, icon: <Warehouse size={20} className="text-pp-success" />, iconBg: 'bg-pp-success-soft', title: t('index.nav.warehouses.title'), description: t('index.nav.warehouses.description'), visible: true },
      { href: `/c/${tenantSlug}/settings/pos-profiles`, icon: <Monitor size={20} className="text-pp-accent-soft-fg" />, iconBg: 'bg-pp-accent-soft', title: t('index.nav.posProfiles.title'), description: t('index.nav.posProfiles.description'), visible: true },
      { href: `/c/${tenantSlug}/settings/loyalty`, icon: <Gift size={20} className="text-pp-accent-soft-fg" />, iconBg: 'bg-pp-accent-soft', title: t('index.nav.loyalty.title'), description: t('index.nav.loyalty.description'), visible: true },
      { href: `/c/${tenantSlug}/settings/gift-cards`, icon: <CreditCard size={20} className="text-pp-danger" />, iconBg: 'bg-pp-danger-soft', title: t('index.nav.giftCards.title'), description: t('index.nav.giftCards.description'), visible: true },
      { href: `/c/${tenantSlug}/settings/vehicle-types`, icon: <Car size={20} className="text-pp-info" />, iconBg: 'bg-pp-info-soft', title: t('index.nav.vehicleTypes.title'), description: t('index.nav.vehicleTypes.description'), visible: isVehicleBusiness },
      { href: `/c/${tenantSlug}/settings/inspection-templates`, icon: <ClipboardList size={20} className="text-pp-success" />, iconBg: 'bg-pp-success-soft', title: t('index.nav.inspections.title'), description: t('index.nav.inspections.description'), visible: isVehicleBusiness },
      { href: `/c/${tenantSlug}/settings/ai-logs`, icon: <Sparkles size={20} className="text-pp-info" />, iconBg: 'bg-pp-info-soft', title: t('index.nav.aiIntelligence.title'), description: t('index.nav.aiIntelligence.description'), visible: hasPermission(role, 'manageUsers') },
      { href: `/c/${tenantSlug}/settings/letter-heads`, icon: <FileText size={20} className="text-pp-warning" />, iconBg: 'bg-pp-warning-soft', title: t('index.nav.letterHeads.title'), description: t('index.nav.letterHeads.description'), visible: true },
      { href: `/c/${tenantSlug}/settings/print-templates`, icon: <Bookmark size={20} className="text-pp-info" />, iconBg: 'bg-pp-info-soft', title: t('index.nav.printTemplates.title'), description: t('index.nav.printTemplates.description'), visible: true },
      { href: `/c/${tenantSlug}/settings/system-audit`, icon: <ShieldCheck size={20} className="text-pp-info" />, iconBg: 'bg-pp-info-soft', title: t('index.nav.systemAudit.title'), description: t('index.nav.systemAudit.description'), visible: hasPermission(role, 'manageSettings') },
    ]
    return cards.filter((card) => {
      if (!card.visible) return false
      const screen = card.href.slice(`/c/${tenantSlug}`.length)
      return isCompanyScope || !COMPANY_ONLY_PATHS.has(screen)
    })
  }, [tenantSlug, session?.user?.role, session?.user?.tenantId, session?.user?.customRoleId, isVehicleBusiness, isSalon, t, isCompanyScope, canManageUsers])

  const filteredNavCards = useMemo(() => {
    if (!settingsSearch.trim()) return allNavCards
    const q = settingsSearch.toLowerCase()
    return allNavCards.filter(c => c.title.toLowerCase().includes(q) || c.description.toLowerCase().includes(q))
  }, [allNavCards, settingsSearch])

  const documentTypes = [
    { key: 'receipt' as DocumentType, label: t('index.print.documents.receipt.label'), description: t('index.print.documents.receipt.description') },
    { key: 'work_order' as DocumentType, label: t('index.print.documents.workOrder.label'), description: t('index.print.documents.workOrder.description') },
    { key: 'estimate' as DocumentType, label: t('index.print.documents.estimate.label'), description: t('index.print.documents.estimate.description') },
    { key: 'invoice' as DocumentType, label: t('index.print.documents.invoice.label'), description: t('index.print.documents.invoice.description') },
  ]

  return (
    <div className="space-y-6">
      {session?.user?.role === 'owner' && wamd?.changed && <p role="status"
        className="rounded border border-pp-border bg-pp-surface-2 p-3">{t('salonWamd.changed')}</p>}
      {wamd?.eligible && <section className="grid gap-2 rounded border border-pp-border p-4">
        <label className="grid gap-1">{t('salonWamd.title')}
          <Input className={hierarchyStyles.input} type="tel" value={wamd.mobile} readOnly={!mayEditWamd}
            onValueChange={mobile => setWamd(value => value && ({ ...value, mobile }))} />
        </label>
        {mayEditWamd && <Button onClick={saveWamd} className={hierarchyStyles.primaryButton}>{t('salonWamd.save')}</Button>}
      </section>}
      {/* Breadcrumb */}
      <nav className="flex items-center gap-1.5 text-sm text-pp-fg-muted">
        <Link href={`/c/${tenantSlug}`} className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 hover:text-pp-fg-soft transition-colors" aria-label={t('index.breadcrumb.home')}>
          <Home size={14} aria-hidden="true" />
        </Link>
        <ChevronRight size={14} className="rtl:-scale-x-100" aria-hidden="true" />
        <span className="text-pp-fg font-medium">{t('index.breadcrumb.settings')}</span>
      </nav>

      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-pp-fg">{t('index.title')}</h1>
          <p className="text-sm text-pp-fg-muted mt-1">{t('index.subtitle')}</p>
        </div>
        <div className="relative w-full sm:w-64">
          <Search size={16} className="absolute start-3 top-1/2 -translate-y-1/2 text-pp-fg-muted pointer-events-none" aria-hidden="true" />
          <Input
            type="text"
            aria-label={t('index.searchLabel')}
            placeholder={t('index.searchPlaceholder')}
            value={settingsSearch}
            onValueChange={(value) => setSettingsSearch(value)}
            className={hierarchyStyles.input + ' h-auto min-h-[44px] xl:min-h-0 ps-9 pe-3 text-sm'}
          />
        </div>
      </div>

      {/* Navigation Cards Grid */}
      <nav aria-label={t('index.navAriaLabel')} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {filteredNavCards.map((card) => (
          <SettingsNavCard key={card.href} {...card} />
        ))}
        {filteredNavCards.length === 0 && (
          <div className="col-span-full py-8 text-center text-pp-fg-muted">
            <Search size={24} className="mx-auto mb-2 opacity-50" aria-hidden="true" />
            <p className="text-sm">{t('index.noResults', { query: settingsSearch })}</p>
          </div>
        )}
      </nav>

      {/* Settings Sections - Two Column */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Left: Account Info */}
        <SectionCard title={t('index.account.title')} icon={<User size={16} />}>
          <FieldGrid columns={1}>
            <InfoField label={t('index.account.businessName')} value={session?.user?.tenantName || '-'} />
            <InfoField label={t('index.account.businessCode')} value={session?.user?.tenantSlug ? <bdi dir="ltr">{session.user.tenantSlug}</bdi> : '-'} copyable />
            <InfoField label={t('index.account.yourName')} value={session?.user?.name || '-'} />
            <InfoField label={t('index.account.email')} value={session?.user?.email ? <bdi dir="ltr">{session.user.email}</bdi> : '-'} />
            <InfoField
              label={t('index.account.role')}
              value={
                <span className="capitalize bg-pp-info-soft text-pp-info px-2 py-0.5 rounded text-sm">
                  <bdi dir="ltr">{session?.user?.role}</bdi>
                </span>
              }
            />
          </FieldGrid>
        </SectionCard>

        {/* Right column: AI Features + Subscription */}
        <div className="space-y-6">
          {isCompanyScope && session?.user && (hasPermission(session.user.role, 'manageSettings', session.user.tenantId, session.user.customRoleId) ||
            hasPermission(session.user.role, 'manageCustomerCredit', session.user.tenantId, session.user.customRoleId)) && (
            <SectionCard title={t('offlineIdle.policy')} icon={<ShieldCheck size={16} />}>
              <OfflineIdleSettings key={tenantSlug} />
            </SectionCard>
          )}
          {session?.user.businessType === 'restaurant' && isCompanyScope &&
            canManageServiceCharge && !permissionsPending && (
            <SectionCard title={t('serviceCharge.title')} icon={<DollarSign size={16} />}>
              <ServiceChargeSettings />
            </SectionCard>
          )}
          {session?.user.businessType === 'restaurant' && isCompanyScope
            && showDeliveryPlatforms && (
            <SectionCard title={t('deliveryPlatforms.title')} icon={<Truck size={16} />}>
              <DeliveryPlatformSettings />
            </SectionCard>
          )}
          {session?.user.businessType === 'restaurant' && ['owner','manager'].includes(session.user.role) &&
            hasPermission(session.user.role, 'managePOS', session.user.tenantId, session.user.customRoleId) && (
            <SectionCard title={registerText('devices')} icon={<Monitor size={16} />}>
              <OfflineDeviceSettings manageCredit={isCompanyScope && hasPermission(session.user.role, 'manageCustomerCredit', session.user.tenantId, session.user.customRoleId)} key={tenantSlug} tenantId={session.user.tenantId} slug={tenantSlug} locale={offlineLocale}
                manageSales={hasPermission(session.user.role, 'manageSales', session.user.tenantId, session.user.customRoleId)} />
            </SectionCard>
          )}
          {/* AI Features Toggle */}
          {hasPermission(session?.user?.role || '', 'manageSettings') && (
            <SectionCard title={t('index.ai.title')} icon={<Bot size={16} />}>
              <div className="space-y-3">
                <p className="text-sm text-pp-fg-soft">{t('index.ai.description')}</p>
                <div className="flex items-start gap-3">
                  <Checkbox
                    checked={aiEnabled}
                    onCheckedChange={() => handleAIToggle(!aiEnabled)}
                    disabled={togglingAI}
                    className={`mt-0.5 ${touchCheckbox}`}
                  >
                    <CheckboxIndicator className={touchCheckboxMark}>
                      <Check size={12} className="size-[12px]" aria-hidden="true" />
                    </CheckboxIndicator>
                  </Checkbox>
                  <div className="flex flex-col gap-0.5">
                    <span className="text-sm font-medium text-pp-fg-soft">{t('index.ai.enableLabel')}</span>
                    <span className="text-xs text-pp-fg-muted">
                      {aiEnabled
                        ? t('index.ai.enabledDescription')
                        : aiConsentAcceptedAt
                        ? t('index.ai.previouslyEnabled')
                        : t('index.ai.consentRequired')}
                    </span>
                  </div>
                </div>
                {togglingAI && (
                  <p className="text-xs text-pp-fg-muted flex items-center gap-1.5">
                    <Loader2 size={12} className="animate-spin" aria-hidden="true" />
                    {t('index.ai.updating')}
                  </p>
                )}
              </div>
            </SectionCard>
          )}

          <SectionCard title={t('index.subscription.title')} icon={<CreditCard size={16} />}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <span className="px-3 py-1 bg-pp-success-soft text-pp-success rounded-full text-sm font-medium">
                  {t('index.subscription.free')}
                </span>
                <p className="text-sm text-pp-fg-muted mt-2">
                  {t('index.subscription.freeDescription')}
                </p>
              </div>
              <Button
                type="button"
                data-variant="primary"
                className="h-auto min-h-[44px] xl:min-h-0 px-3 py-1.5"
              >
                {t('index.subscription.upgrade')}
              </Button>
            </div>
          </SectionCard>
        </div>
      </div>

      {/* Print Settings - Full Width, Collapsible */}
      <SectionCard
        title={t('index.print.title')}
        icon={<Printer size={16} />}
        collapsible
        defaultCollapsed
        actions={
          savingPrintSettings ? (
            <span className="flex items-center gap-1.5 text-xs text-pp-fg-muted">
              <Loader2 size={12} className="animate-spin" aria-hidden="true" />
              {t('index.print.saving')}
            </span>
          ) : null
        }
      >
        {loadingPrintSettings ? (
          <div className="py-4 space-y-3">
            {[1, 2, 3].map(i => (
              <div key={i} className="h-12 bg-pp-surface-2 rounded animate-pulse" />
            ))}
          </div>
        ) : (
          <div className="space-y-3">
            {documentTypes.map((doc) => {
              const settings = printSettings[doc.key]
              const isExpanded = expandedDoc === doc.key

              return (
                <div key={doc.key} className="border border-pp-border rounded">
                  <button
                    type="button"
                    onClick={() => setExpandedDoc(isExpanded ? null : doc.key)}
                    aria-expanded={isExpanded}
                    className="w-full min-h-[44px] flex items-center justify-between gap-3 p-4 hover:bg-pp-surface-2 transition-colors"
                  >
                    <div className="text-start min-w-0">
                      <p className="font-medium text-pp-fg">{doc.label}</p>
                      <p className="text-sm text-pp-fg-muted">{doc.description}</p>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className="text-sm text-pp-fg-muted">
                        {paperSizeItems.find((item) => item.value === settings.paperSize)?.label}
                      </span>
                      {isExpanded ? <ChevronUp size={20} className="text-pp-fg-muted" aria-hidden="true" /> : <ChevronDown size={20} className="text-pp-fg-muted" aria-hidden="true" />}
                    </div>
                  </button>

                  {isExpanded && (
                    <div className="p-4 pt-3 border-t border-pp-border bg-pp-surface-2 space-y-4">
                      <Field name={`print-${doc.key}-paper-size`} className={hierarchyStyles.field}>
                        <FieldLabel className={hierarchyStyles.fieldLabel}>
                          {t('index.print.paperSize')}
                        </FieldLabel>
                        <Select
                          items={paperSizeItems}
                          value={settings.paperSize}
                          onValueChange={(value) => {
                            if (value) updateDocumentSettings(doc.key, { paperSize: value as PaperSize })
                          }}
                          disabled={savingPrintSettings}
                        >
                          <SelectTrigger className={hierarchyStyles.selectTrigger}>
                            <SelectValue placeholder={t('index.print.paperSize')} />
                            <ChevronDown className="size-4 shrink-0 text-pp-fg-muted" aria-hidden="true" />
                          </SelectTrigger>
                          <SelectContent className={hierarchyStyles.selectContent}>
                            {paperSizeItems.map((item) => (
                              <SelectItem
                                key={item.value}
                                value={item.value}
                                label={item.label}
                                className={hierarchyStyles.selectItem}
                              >
                                <span className="flex-1 truncate">{item.label}</span>
                                <SelectItemIndicator className="text-pp-accent">
                                  <Check className="size-4" aria-hidden="true" />
                                </SelectItemIndicator>
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </Field>

                      <div>
                        <Field name={`print-${doc.key}-orientation`} className={hierarchyStyles.field}>
                          <FieldLabel className={hierarchyStyles.fieldLabel}>
                            {t('index.print.orientation')}
                          </FieldLabel>
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => updateDocumentSettings(doc.key, { orientation: 'portrait' })}
                              disabled={savingPrintSettings}
                              className={`min-h-[44px] xl:min-h-0 flex-1 px-3 py-2 border rounded text-sm font-medium transition-colors ${
                                settings.orientation === 'portrait'
                                  ? 'bg-pp-accent-soft border-pp-accent text-pp-accent-soft-fg'
                                  : 'border-pp-border-strong bg-pp-surface hover:bg-pp-surface-3 text-pp-fg-soft'
                              }`}
                            >
                              {t('index.print.portrait')}
                            </button>
                            <button
                              type="button"
                              onClick={() => updateDocumentSettings(doc.key, { orientation: 'landscape' })}
                              disabled={savingPrintSettings}
                              className={`min-h-[44px] xl:min-h-0 flex-1 px-3 py-2 border rounded text-sm font-medium transition-colors ${
                                settings.orientation === 'landscape'
                                  ? 'bg-pp-accent-soft border-pp-accent text-pp-accent-soft-fg'
                                  : 'border-pp-border-strong bg-pp-surface hover:bg-pp-surface-3 text-pp-fg-soft'
                              }`}
                            >
                              {t('index.print.landscape')}
                            </button>
                          </div>
                        </Field>
                      </div>

                      <Field name={`print-${doc.key}-copies`} className={hierarchyStyles.field}>
                        <FieldLabel className={hierarchyStyles.fieldLabel}>
                          {t('index.print.defaultCopies')}
                        </FieldLabel>
                        <Input
                          type="number"
                          value={String(settings.copies)}
                          onValueChange={(value) => updateDocumentSettings(doc.key, { copies: Math.max(1, parseInt(value) || 1) })}
                          disabled={savingPrintSettings}
                          min={1}
                          className={hierarchyStyles.input + ' w-24'}
                        />
                      </Field>

                      <Field name={`print-${doc.key}-margins`} className={hierarchyStyles.field}>
                        <FieldLabel className={hierarchyStyles.fieldLabel}>
                          {t('index.print.margins')}
                        </FieldLabel>
                        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2">
                          {(['top', 'right', 'bottom', 'left'] as const).map((side) => (
                            <Field key={side} name={`print-${doc.key}-margin-${side}`} className={hierarchyStyles.field}>
                              <FieldLabel className={hierarchyStyles.fieldDescription}>
                                {t(`index.print.marginSides.${side}` as 'index.print.marginSides.top')}
                              </FieldLabel>
                              <Input
                                type="number"
                                value={String(settings.margins[side])}
                                onValueChange={(value) => updateMargin(doc.key, side, parseInt(value) || 0)}
                                disabled={savingPrintSettings}
                                min={0}
                                className={hierarchyStyles.input}
                              />
                            </Field>
                          ))}
                        </div>
                      </Field>

                      <Field name={`print-${doc.key}-display`} className={hierarchyStyles.field}>
                        <FieldLabel className={hierarchyStyles.fieldLabel}>
                          {t('index.print.displayOptions')}
                        </FieldLabel>
                        <div className="space-y-2">
                          {([
                            { key: 'showHeader', label: t('index.print.showHeader') },
                            { key: 'showFooter', label: t('index.print.showFooter') },
                            { key: 'showLogo', label: t('index.print.showLogo') },
                          ] as const).map((option) => (
                            <div key={option.key} className="flex items-center gap-2">
                              <Checkbox
                                checked={settings[option.key]}
                                onCheckedChange={(checked) => updateDocumentSettings(doc.key, { [option.key]: checked === true })}
                                disabled={savingPrintSettings}
                                className={touchCheckbox}
                              >
                                <CheckboxIndicator className={touchCheckboxMark}>
                                  <Check size={12} className="size-[12px]" aria-hidden="true" />
                                </CheckboxIndicator>
                              </Checkbox>
                              <span className="text-sm text-pp-fg-soft">{option.label}</span>
                            </div>
                          ))}
                        </div>
                      </Field>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </SectionCard>

      {/* Company Logo */}
      {/* eslint-disable-next-line jsx-a11y/alt-text */}
      <SectionCard title={t('index.logo.title')} icon={<Image size={16} />}>
        <LogoUpload
          currentLogoUrl={session?.user?.logoUrl}
          onLogoUploaded={() => {
            toast.success(t('index.toasts.logoUploaded'))
            // Refresh session to update logo URL
            update()
          }}
          onLogoRemoved={() => {
            toast.success(t('index.toasts.logoRemoved'))
            // Refresh session to update logo URL
            update()
          }}
          maxSizeMB={2}
        />
        <p className="text-xs text-pp-fg-muted mt-3">
          {t('index.logo.help')}{' '}
          {t('index.logo.recommended')}
        </p>
      </SectionCard>

      {/* Danger Zone - Session */}
      <div className="border border-pp-danger/30 rounded p-6 bg-pp-surface">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h3 className="font-medium text-pp-fg">{t('index.session.title')}</h3>
            <p className="text-sm text-pp-fg-muted mt-1">{t('index.session.description')}</p>
          </div>
          <Button
            type="button"
            data-variant="danger"
            className="h-auto min-h-[44px] xl:min-h-0 px-3 py-1.5 self-start sm:self-auto gap-2"
            onClick={async () => {
              broadcastAuthEvent('logout', 'company')
              await signOut({ redirect: false })
              window.location.href = `/c/${tenantSlug}/login?logout=true`
            }}
          >
            <LogOut size={16} className="rtl:-scale-x-100" aria-hidden="true" />
            {t('index.session.logout')}
          </Button>
        </div>
      </div>

      {/* AI Consent Modal */}
      <AIConsentModal
        isOpen={showAIConsent}
        onClose={() => setShowAIConsent(false)}
        onAgree={handleAIConsent}
        processing={togglingAI}
      />
    </div>
  )
}
