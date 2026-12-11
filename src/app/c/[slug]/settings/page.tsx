'use client'

import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { useSession, signOut } from 'next-auth/react'
import { useTranslations } from 'next-intl'
import { toast } from '@/components/ui/toast'
import {
  Printer, Search,
  ChevronDown, ChevronUp, ChevronRight, Users, Car, ClipboardList,
  Bell, FolderTree, Home, User, CreditCard, Warehouse, Monitor, Gift,
  Loader2, LogOut, DollarSign, ArrowLeftRight, Sparkles,
  FileText, Bookmark, ShieldCheck, Image, Bot, Layers, Building2, Wallet,
} from 'lucide-react'
import Link from 'next/link'
import { DocumentType, PaperSize, PrintSettings, DocumentPrintSettings, DEFAULT_PRINT_SETTINGS, PAPER_SIZES } from '@/lib/print/types'
import { useDebounce } from '@/hooks/useDebounce'
import { hasPermission } from '@/lib/auth/roles'
import { broadcastAuthEvent } from '@/lib/auth/events'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { useMyScope } from '@/hooks/useMyScope'
import { COMPANY_ONLY_SCREENS } from '@/lib/navigation/company-only'
import { AIConsentModal } from '@/components/modals'
import { SectionCard, Field, FieldGrid } from '@/components/ui/section-card'
import { LogoUpload } from '@/components/ui/logo-upload'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { FormInput, FormField, FormSelect, FormCheckbox } from '@/components/ui/form-elements'

const documentTypes: { key: DocumentType; label: string; description: string }[] = [
  { key: 'receipt', label: 'Receipt', description: 'POS sales receipts' },
  { key: 'work_order', label: 'Work Order', description: 'Service work orders' },
  { key: 'estimate', label: 'Estimate', description: 'Insurance/direct estimates' },
  { key: 'invoice', label: 'Invoice', description: 'Customer invoices' },
]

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

export default function SettingsPage() {
  const { data: session, update } = useSession()
  const { tenantSlug } = useCompany()
  const tSettings = useTranslations('settings')
  // The branch scope of the person: a card that leads to a company-only
  // screen is offered only to a person known to be at company level, so
  // nothing company-only shows while the scope is being read or when the read
  // failed (station 1.9c, part C, R-C3).
  const { scope } = useMyScope()
  const isCompanyScope = scope?.mode === 'company'
  const [settingsSearch, setSettingsSearch] = useState('')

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
          toast.error(data.error || 'Print settings were changed by someone else. Reload to see the latest settings.')
          const reloaded = await loadPrintSettings()
          if (!reloaded) {
            toast.error('Could not reload print settings')
          }
          return
        } else if (res.ok) {
          const nextUpdatedAt = res.headers?.get('X-Settings-Updated-At') || null
          if (nextUpdatedAt) {
            printUpdatedAtRef.current = nextUpdatedAt
          }
          if (!pendingSettingsRef.current) {
            toast.success('Print settings saved')
          }
        } else {
          toast.error('Failed to save print settings')
        }
      }
    } catch {
      toast.error('Error saving print settings')
    } finally {
      printSaveInFlightRef.current = false
      setSavingPrintSettings(false)
    }
  }, [loadPrintSettings])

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
        toast.success(enable ? 'AI features enabled' : 'AI features disabled')
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to update AI settings')
      }
    } catch {
      toast.error('Error updating AI settings')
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
        toast.success('AI features enabled')
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to enable AI')
      }
    } catch {
      toast.error('Error enabling AI features')
    } finally {
      setTogglingAI(false)
    }
  }

  const isAutoService = session?.user?.businessType === 'auto_service'
  const isDealership = session?.user?.businessType === 'dealership'
  const isVehicleBusiness = isAutoService || isDealership

  // Build nav cards data for filtering
  const allNavCards = useMemo(() => {
    const role = session?.user?.role || ''
    const cards: (NavCardProps & { visible: boolean })[] = [
      { href: `/c/${tenantSlug}/settings/staff`, icon: <Users size={20} className="text-pp-info" />, iconBg: 'bg-pp-info-soft', title: 'Staff', description: 'Manage users and roles', visible: hasPermission(role, 'manageUsers') },
      { href: `/c/${tenantSlug}/settings/role-permissions`, icon: <ShieldCheck size={20} className="text-pp-danger" />, iconBg: 'bg-pp-danger-soft', title: 'Role Permissions', description: 'Customize permissions per role', visible: role === 'owner' },
      { href: `/c/${tenantSlug}/settings/commissions`, icon: <DollarSign size={20} className="text-pp-success" />, iconBg: 'bg-pp-success-soft', title: 'Commissions', description: 'Rates, payouts and tracking', visible: hasPermission(role, 'manageCommissions') },
      { href: `/c/${tenantSlug}/settings/notifications`, icon: <Bell size={20} className="text-pp-info" />, iconBg: 'bg-pp-info-soft', title: 'Notifications', description: 'Email, SMS and alerts', visible: true },
      { href: `/c/${tenantSlug}/settings/files`, icon: <FolderTree size={20} className="text-pp-warning" />, iconBg: 'bg-pp-warning-soft', title: 'File Manager', description: 'Upload and manage files', visible: true },
      { href: `/c/${tenantSlug}/settings/import-export`, icon: <ArrowLeftRight size={20} className="text-pp-info" />, iconBg: 'bg-pp-info-soft', title: 'Import / Export', description: 'Bulk data import and export', visible: true },
      { href: `/c/${tenantSlug}/settings/activities`, icon: <Layers size={20} className="text-pp-info" />, iconBg: 'bg-pp-info-soft', title: tSettings('nav.activities'), description: tSettings('nav.activitiesDescription'), visible: hasPermission(role, 'manageTenant') },
      { href: `/c/${tenantSlug}/settings/branches`, icon: <Building2 size={20} className="text-pp-accent-soft-fg" />, iconBg: 'bg-pp-accent-soft', title: tSettings('nav.branches'), description: tSettings('nav.branchesDescription'), visible: hasPermission(role, 'manageTenant') },
      { href: `/c/${tenantSlug}/settings/payment-connectors`, icon: <Wallet size={20} className="text-pp-success" />, iconBg: 'bg-pp-success-soft', title: tSettings('nav.paymentConnectors'), description: tSettings('nav.paymentConnectorsDescription'), visible: role === 'owner' && hasPermission(role, 'managePaymentConnectors', session?.user?.tenantId, session?.user?.customRoleId) },
      { href: `/c/${tenantSlug}/settings/warehouses`, icon: <Warehouse size={20} className="text-pp-success" />, iconBg: 'bg-pp-success-soft', title: 'Warehouses', description: 'Manage inventory locations', visible: true },
      { href: `/c/${tenantSlug}/settings/pos-profiles`, icon: <Monitor size={20} className="text-pp-accent-soft-fg" />, iconBg: 'bg-pp-accent-soft', title: 'POS Profiles', description: 'Configure POS terminals', visible: true },
      { href: `/c/${tenantSlug}/settings/loyalty`, icon: <Gift size={20} className="text-pp-accent-soft-fg" />, iconBg: 'bg-pp-accent-soft', title: 'Loyalty Program', description: 'Points and rewards tiers', visible: true },
      { href: `/c/${tenantSlug}/settings/gift-cards`, icon: <CreditCard size={20} className="text-pp-danger" />, iconBg: 'bg-pp-danger-soft', title: 'Gift Cards', description: 'Manage gift cards and balances', visible: true },
      { href: `/c/${tenantSlug}/settings/vehicle-types`, icon: <Car size={20} className="text-pp-info" />, iconBg: 'bg-pp-info-soft', title: 'Vehicle Types', description: 'Body types and diagrams', visible: isVehicleBusiness },
      { href: `/c/${tenantSlug}/settings/inspection-templates`, icon: <ClipboardList size={20} className="text-pp-success" />, iconBg: 'bg-pp-success-soft', title: 'Inspections', description: 'Vehicle inspection checklists', visible: isVehicleBusiness },
      { href: `/c/${tenantSlug}/settings/ai-logs`, icon: <Sparkles size={20} className="text-pp-info" />, iconBg: 'bg-pp-info-soft', title: 'AI Intelligence', description: 'Error logs and AI analysis', visible: hasPermission(role, 'manageUsers') },
      { href: `/c/${tenantSlug}/settings/letter-heads`, icon: <FileText size={20} className="text-pp-warning" />, iconBg: 'bg-pp-warning-soft', title: 'Letter Heads', description: 'Company branding for prints', visible: true },
      { href: `/c/${tenantSlug}/settings/print-templates`, icon: <Bookmark size={20} className="text-pp-info" />, iconBg: 'bg-pp-info-soft', title: 'Print Templates', description: 'Configure print layouts', visible: true },
      { href: `/c/${tenantSlug}/settings/system-audit`, icon: <ShieldCheck size={20} className="text-pp-info" />, iconBg: 'bg-pp-info-soft', title: 'System Audit', description: 'Integrity checks and diagnostics', visible: hasPermission(role, 'manageSettings') },
    ]
    return cards.filter((card) => {
      if (!card.visible) return false
      const screen = card.href.slice(`/c/${tenantSlug}`.length)
      return isCompanyScope || !COMPANY_ONLY_PATHS.has(screen)
    })
  }, [tenantSlug, session?.user?.role, session?.user?.tenantId, session?.user?.customRoleId, isVehicleBusiness, tSettings, isCompanyScope])

  const filteredNavCards = useMemo(() => {
    if (!settingsSearch.trim()) return allNavCards
    const q = settingsSearch.toLowerCase()
    return allNavCards.filter(c => c.title.toLowerCase().includes(q) || c.description.toLowerCase().includes(q))
  }, [allNavCards, settingsSearch])

  return (
    <div className="space-y-6">
      {/* Breadcrumb */}
      <nav className="flex items-center gap-1.5 text-sm text-pp-fg-muted">
        <Link href={`/c/${tenantSlug}`} className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 hover:text-pp-fg-soft transition-colors" aria-label="Home">
          <Home size={14} />
        </Link>
        <ChevronRight size={14} className="rtl:-scale-x-100" />
        <span className="text-pp-fg font-medium">Settings</span>
      </nav>

      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-pp-fg">Settings</h1>
          <p className="text-sm text-pp-fg-muted mt-1">Configure your business settings and preferences</p>
        </div>
        <div className="relative w-full sm:w-64">
          <Search size={16} className="absolute start-3 top-1/2 -translate-y-1/2 text-pp-fg-muted pointer-events-none" />
          <Input
            type="text"
            placeholder="Search settings..."
            value={settingsSearch}
            onChange={(e) => setSettingsSearch(e.target.value)}
            className="h-auto min-h-[44px] xl:min-h-0 w-full ps-9 pe-3 py-2 text-sm border-pp-border-strong rounded bg-pp-surface dark:bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:border-pp-accent transition-all"
          />
        </div>
      </div>

      {/* Navigation Cards Grid */}
      <nav aria-label="Settings sections" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {filteredNavCards.map((card) => (
          <SettingsNavCard key={card.href} {...card} />
        ))}
        {filteredNavCards.length === 0 && (
          <div className="col-span-full py-8 text-center text-pp-fg-muted">
            <Search size={24} className="mx-auto mb-2 opacity-50" />
            <p className="text-sm">No settings match &quot;{settingsSearch}&quot;</p>
          </div>
        )}
      </nav>

      {/* Settings Sections - Two Column */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Left: Account Info */}
        <SectionCard title="Account Information" icon={<User size={16} />}>
          <FieldGrid columns={1}>
            <Field label="Business Name" value={session?.user?.tenantName || '-'} />
            <Field label="Business Code" value={session?.user?.tenantSlug || '-'} copyable />
            <Field label="Your Name" value={session?.user?.name || '-'} />
            <Field label="Email" value={session?.user?.email ? <bdi dir="ltr">{session.user.email}</bdi> : '-'} />
            <Field
              label="Role"
              value={
                <span className="capitalize bg-pp-info-soft text-pp-info px-2 py-0.5 rounded text-sm">
                  {session?.user?.role}
                </span>
              }
            />
          </FieldGrid>
        </SectionCard>

        {/* Right column: AI Features + Subscription */}
        <div className="space-y-6">
          {/* AI Features Toggle */}
          {hasPermission(session?.user?.role || '', 'manageSettings') && (
            <SectionCard title="AI Features" icon={<Bot size={16} />}>
              <div className="space-y-3">
                <p className="text-sm text-pp-fg-soft">
                  Enable AI-powered chat assistant, business insights, smart suggestions, and error analysis.
                </p>
                <FormCheckbox
                  label="Enable AI Features"
                  description={
                    aiEnabled
                      ? 'AI features are active for this company'
                      : aiConsentAcceptedAt
                      ? 'Previously enabled — no new consent required to re-enable'
                      : 'You will need to accept the AI data processing terms'
                  }
                  checked={aiEnabled}
                  onChange={() => handleAIToggle(!aiEnabled)}
                  disabled={togglingAI}
                />
                {togglingAI && (
                  <p className="text-xs text-pp-fg-muted flex items-center gap-1.5">
                    <Loader2 size={12} className="animate-spin" />
                    Updating...
                  </p>
                )}
              </div>
            </SectionCard>
          )}

          <SectionCard title="Subscription" icon={<CreditCard size={16} />}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <span className="px-3 py-1 bg-pp-success-soft text-pp-success rounded-full text-sm font-medium">
                  Free
                </span>
                <p className="text-sm text-pp-fg-muted mt-2">
                  first month free, then subscribe
                </p>
              </div>
              <Button
                variant="default"
                size="sm"
                className="h-auto min-h-[44px] xl:min-h-0 px-3 py-1.5 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
              >
                Upgrade
              </Button>
            </div>
          </SectionCard>
        </div>
      </div>

      {/* Print Settings - Full Width, Collapsible */}
      <SectionCard
        title="Print Settings"
        icon={<Printer size={16} />}
        collapsible
        defaultCollapsed
        actions={
          savingPrintSettings ? (
            <span className="flex items-center gap-1.5 text-xs text-pp-fg-muted">
              <Loader2 size={12} className="animate-spin" />
              Saving...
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
                    className="w-full min-h-[44px] flex items-center justify-between gap-3 p-4 hover:bg-pp-surface-2 transition-colors"
                  >
                    <div className="text-start min-w-0">
                      <p className="font-medium text-pp-fg">{doc.label}</p>
                      <p className="text-sm text-pp-fg-muted">{doc.description}</p>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className="text-sm text-pp-fg-muted">
                        {PAPER_SIZES[settings.paperSize].label}
                      </span>
                      {isExpanded ? <ChevronUp size={20} className="text-pp-fg-muted" /> : <ChevronDown size={20} className="text-pp-fg-muted" />}
                    </div>
                  </button>

                  {isExpanded && (
                    <div className="p-4 pt-3 border-t border-pp-border bg-pp-surface-2 space-y-4">
                      <FormField label="Paper Size">
                        <FormSelect
                          value={settings.paperSize}
                          onChange={(e) => updateDocumentSettings(doc.key, { paperSize: e.target.value as PaperSize })}
                          disabled={savingPrintSettings}
                        >
                          {Object.entries(PAPER_SIZES).map(([key, { label }]) => (
                            <option key={key} value={key}>{label}</option>
                          ))}
                        </FormSelect>
                      </FormField>

                      <div>
                        <FormField label="Orientation">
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
                              Portrait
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
                              Landscape
                            </button>
                          </div>
                        </FormField>
                      </div>

                      <FormField label="Default Copies">
                        <FormInput
                          type="number"
                          value={settings.copies}
                          onChange={(e) => updateDocumentSettings(doc.key, { copies: Math.max(1, parseInt(e.target.value) || 1) })}
                          disabled={savingPrintSettings}
                          min={1}
                          inputSize="sm"
                          className="w-24"
                        />
                      </FormField>

                      <FormField label="Margins (mm)">
                        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2">
                          {(['top', 'right', 'bottom', 'left'] as const).map((side) => (
                            <FormField key={side} label={side} labelClassName="text-xs capitalize">
                              <FormInput
                                type="number"
                                value={settings.margins[side]}
                                onChange={(e) => updateMargin(doc.key, side, parseInt(e.target.value) || 0)}
                                disabled={savingPrintSettings}
                                min={0}
                                inputSize="sm"
                              />
                            </FormField>
                          ))}
                        </div>
                      </FormField>

                      <FormField label="Display Options">
                        <div className="space-y-2">
                          <FormCheckbox
                            label="Show Header"
                            checked={settings.showHeader}
                            onChange={(e) => updateDocumentSettings(doc.key, { showHeader: e.target.checked })}
                            disabled={savingPrintSettings}
                          />
                          <FormCheckbox
                            label="Show Footer"
                            checked={settings.showFooter}
                            onChange={(e) => updateDocumentSettings(doc.key, { showFooter: e.target.checked })}
                            disabled={savingPrintSettings}
                          />
                          <FormCheckbox
                            label="Show Logo"
                            checked={settings.showLogo}
                            onChange={(e) => updateDocumentSettings(doc.key, { showLogo: e.target.checked })}
                            disabled={savingPrintSettings}
                          />
                        </div>
                      </FormField>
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
      <SectionCard title="Company Logo" icon={<Image size={16} />}>
        <LogoUpload
          currentLogoUrl={session?.user?.logoUrl}
          onLogoUploaded={() => {
            toast.success('Logo uploaded successfully!')
            // Refresh session to update logo URL
            update()
          }}
          onLogoRemoved={() => {
            toast.success('Logo removed successfully!')
            // Refresh session to update logo URL
            update()
          }}
          maxSizeMB={2}
        />
        <p className="text-xs text-pp-fg-muted mt-3">
          Your logo will appear on invoices, receipts, reports, and other printed documents.
          Recommended: Square image, transparent background, at least 200×200 pixels.
        </p>
      </SectionCard>

      {/* Danger Zone - Session */}
      <div className="border border-pp-danger/30 rounded p-6 bg-pp-surface">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h3 className="font-medium text-pp-fg">Session</h3>
            <p className="text-sm text-pp-fg-muted mt-1">Log out of your current session on this device</p>
          </div>
          <Button
            variant="destructive"
            size="sm"
            leftIcon={<LogOut size={16} className="rtl:-scale-x-100" />}
            className="h-auto min-h-[44px] xl:min-h-0 px-3 py-1.5 bg-pp-danger text-pp-primary-fg hover:bg-pp-danger/90 active:bg-pp-danger/90 self-start sm:self-auto"
            onClick={async () => {
              broadcastAuthEvent('logout', 'company')
              await signOut({ redirect: false })
              window.location.href = `/c/${tenantSlug}/login?logout=true`
            }}
          >
            Logout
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
