'use client'
import { PLATFORM_BILLING_CURRENCY } from '@/lib/money/currencies'
import { adminError, adminLabel } from '@/app/sys-control/translations'
import { useFormatting } from '@/hooks/useFormatting'

import { useTranslations } from 'next-intl'
import { useState, useEffect, useCallback } from 'react'
import {
  Loader2, Save, CreditCard, Bell, Settings, Zap, Lock, Percent,
  Phone, Sparkles, Plus, Trash2, Tag, Copy, ToggleLeft, X, Check
} from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { Switch, SwitchThumb } from '@ui-sdk/react/switch'
import { Radio, RadioGroup, RadioIndicator } from '@ui-sdk/react/radio'
import { Textarea } from '@ui-sdk/react/textarea'
import { Badge } from '@/components/pospay/Badge'
import { Card, CardBody, CardHeader } from '@/components/pospay/Card'
import { PageTabs, type PageTabItem } from '@/components/pospay/PageTabs'
import { cn } from '@/lib/utils'

// ==================== TYPES ====================

interface BankDetails {
  bankName: string
  accountNumber: string
  accountName: string
  branchName: string
  swiftCode?: string
  notes?: string
}

interface SystemAnnouncement {
  enabled: boolean
  message: string
  type: 'info' | 'warning' | 'error'
}

interface BillingConfig {
  lockoutGraceDays: number
  autoDeletionDays: number
  storageWarningPercent: number
  storageCriticalPercent: number
}

/** Status of a single environment variable for a provider. Never carries values. */
interface GatewayEnvVarStatus {
  name: string
  configured: boolean
  statusLabel?: string
  note?: string
}

/** The status of a payment gateway. It never carries a secret. */
interface GatewayProviderStatus {
  provider: string
  configured: boolean
  mode: 'sandbox' | 'live' | null
  envVars?: GatewayEnvVarStatus[]
}

/** The state of one environment of a connector. */
interface GatewayModeState {
  mode: 'sandbox' | 'live'
  /** Whether the secrets of that environment are there. */
  configured: boolean
}

/**
 * The state of a payment connector: whether the customers may see it, the
 * environment it talks to, and how many companies have a connector of their
 * own.
 */
interface PaymentConnectorState {
  provider: string
  visible: boolean
  /** null when the server could not count them. */
  connectedTenants: number | null
  /** Whether the connector is set up for the environment it is in. */
  configured?: boolean
  /** The environment the connector talks to. */
  mode?: 'sandbox' | 'live' | null
  /** The state of every environment of the connector. */
  modes?: GatewayModeState[]
  /** Whether the platform may take real money with this connector. */
  liveAllowed?: boolean
}

interface VolumeTier {
  min: number
  max: number | null
  percent: number
}

interface ContactInfo {
  email: string
  phone: string
  whatsapp: string
  address: string
  companyName: string
  businessHours: string
}

interface SeasonalOffer {
  enabled: boolean
  title: string
  description: string
  discountPercent: number
  validUntil: string
  badgeText: string
  applicableTiers: string[]
  showOnLanding: boolean
  showOnPricing: boolean
}

interface Coupon {
  id: string
  code: string
  description: string | null
  discountType: string
  discountValue: string
  maxUses: number | null
  usedCount: number
  maxUsesPerAccount: number
  validFrom: string | null
  validUntil: string | null
  isActive: boolean
  createdAt: string
  updatedAt: string
}

interface CouponFormData {
  code: string
  description: string
  discountType: 'percentage' | 'fixed_amount'
  discountValue: string
  maxUses: string
  maxUsesPerAccount: string
  validFrom: string
  validUntil: string
}

type TabId = 'general' | 'billing' | 'discounts' | 'contact' | 'promotions'

const FIELD_CLASS = 'w-full min-h-[44px] text-[16px] md:text-pp-sm'
const NATIVE_FIELD_CLASS =
  'w-full min-h-[44px] rounded-pp-md border border-pp-border-strong bg-pp-surface px-2 py-1'
const NATIVE_SELECT_CLASS =
  'w-full min-h-[44px] rounded-pp-md border border-pp-border bg-pp-surface px-2 py-1 text-pp-fg'
const CHECKBOX_CLASS = 'h-4 w-4 accent-pp-accent'
const BUTTON_CLASS = 'min-h-[44px]'

const emptyCouponForm: CouponFormData = {
  code: '',
  description: '',
  discountType: 'percentage',
  discountValue: '',
  maxUses: '',
  maxUsesPerAccount: '1',
  validFrom: '',
  validUntil: '',
}

export default function SettingsPage() {
  const t = useTranslations('sysControl')
  const formatting = useFormatting()

  const TABS: PageTabItem[] = [
    { value: 'general', label: t('general'), icon: Settings },
    { value: 'billing', label: t('billing'), icon: Lock },
    { value: 'discounts', label: t('discounts'), icon: Percent },
    { value: 'contact', label: t('contactBranding'), icon: Phone },
    { value: 'promotions', label: t('promotions'), icon: Sparkles },
  ]
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState<TabId>('general')
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null)

  // Auto-dismiss toast after 3s
  useEffect(() => {
    if (toast) {
      const t = setTimeout(() => setToast(null), 3000)
      return () => clearTimeout(t)
    }
  }, [toast])

  // Bank details
  const [bankDetails, setBankDetails] = useState<BankDetails>({
    bankName: '',
    accountNumber: '',
    accountName: '',
    branchName: '',
    swiftCode: '',
    notes: '',
  })

  // System announcement
  const [announcement, setAnnouncement] = useState<SystemAnnouncement>({
    enabled: false,
    message: '',
    type: 'info',
  })

  // Billing config
  const [billingConfig, setBillingConfig] = useState<BillingConfig>({
    lockoutGraceDays: 3,
    autoDeletionDays: 7,
    storageWarningPercent: 80,
    storageCriticalPercent: 95,
  })

  // Payment gateway status (read-only: the keys come from the environment)
  const [gatewayProviders, setGatewayProviders] = useState<GatewayProviderStatus[]>([])

  // The state of the payment connectors: who may see them, which environment
  // they talk to, and how many companies have a connector of their own.
  const [connectorStates, setConnectorStates] = useState<Record<string, PaymentConnectorState>>({})

  // The connector the platform pays with. The checkout uses this one only.
  const [primary, setPrimary] = useState<string | null>(null)
  // The state of the connectors could not be loaded: the cards say so instead
  // of reading as connectors that are not set up.
  const [connectorsLoadError, setConnectorsLoadError] = useState(false)

  // Volume discounts
  const [volumeTiers, setVolumeTiers] = useState<VolumeTier[]>([
    { min: 2, max: 5, percent: 15 },
    { min: 6, max: 10, percent: 25 },
    { min: 11, max: null, percent: 30 },
  ])

  // Coupons
  const [coupons, setCoupons] = useState<Coupon[]>([])
  const [couponsLoading, setCouponsLoading] = useState(false)
  const [showCouponForm, setShowCouponForm] = useState(false)
  const [couponForm, setCouponForm] = useState<CouponFormData>(emptyCouponForm)
  const [couponSaving, setCouponSaving] = useState(false)
  const [deletingCouponId, setDeletingCouponId] = useState<string | null>(null)
  const [copiedCode, setCopiedCode] = useState<string | null>(null)

  // Contact info
  const [contactInfo, setContactInfo] = useState<ContactInfo>({
    email: '',
    phone: '',
    whatsapp: '',
    address: '',
    companyName: '',
    businessHours: '',
  })

  // Seasonal offer
  const [seasonalOffer, setSeasonalOffer] = useState<SeasonalOffer>({
    enabled: false,
    title: '',
    description: '',
    discountPercent: 0,
    validUntil: '',
    badgeText: '',
    applicableTiers: [],
    showOnLanding: false,
    showOnPricing: false,
  })

  /**
   * Reads the state of the payment connectors.
   *
   * The status of every provider and the state of every connector are one
   * reading: the card is read again after a change of the environment of a
   * connector, because the readiness of a connector depends on the
   * environment it is in.
   */
  const fetchConnectorState = useCallback(async (): Promise<boolean> => {
    // Fetch the payment gateway status. A failed read leaves the last status
    // on the card and must not stop the read of the connectors below.
    try {
      const gwRes = await fetch('/api/sys-control/settings?key=payment_gateways_status')
      if (gwRes.ok) {
        const data = await gwRes.json()
        if (data.value?.providers) setGatewayProviders(data.value.providers)
      }
    } catch (error) {
      console.error('Failed to load the payment gateway status:', error)
    }

    // Fetch the state of the connectors: whether the customers may see them.
    // A failed read is shown, never mistaken for connectors that are not set up.
    try {
      const connRes = await fetch('/api/sys-control/payment-connectors')
      if (!connRes.ok) {
        throw new Error('The state of the payment connectors answered ' + connRes.status)
      }
      const data = await connRes.json()
      if (Array.isArray(data.providers)) {
        const states: Record<string, PaymentConnectorState> = {}
        for (const entry of data.providers as PaymentConnectorState[]) {
          states[entry.provider] = entry
        }
        setConnectorStates(states)
      }
      setPrimary(typeof data.primary === 'string' ? data.primary : null)
      setConnectorsLoadError(false)
      return true
    } catch (error) {
      console.error('Failed to load the payment connectors:', error)
      setConnectorsLoadError(true)
      return false
    }
  }, [])

  const fetchSettings = useCallback(async () => {
    try {
      // Fetch bank details
      const bankRes = await fetch('/api/sys-control/settings?key=bank_details')
      if (bankRes.ok) {
        const data = await bankRes.json()
        if (data.value) setBankDetails(data.value)
      }

      // Fetch announcement
      const annRes = await fetch('/api/sys-control/settings?key=system_announcement')
      if (annRes.ok) {
        const data = await annRes.json()
        if (data.value) setAnnouncement(data.value)
      }

      // Fetch billing config
      const billingRes = await fetch('/api/sys-control/settings?key=billing_config')
      if (billingRes.ok) {
        const data = await billingRes.json()
        if (data.value) setBillingConfig(data.value)
      }

      // The state of the payment connectors
      await fetchConnectorState()

      // Fetch volume discounts
      const volRes = await fetch('/api/sys-control/settings?key=volume_discounts')
      if (volRes.ok) {
        const data = await volRes.json()
        if (data.value?.tiers) setVolumeTiers(data.value.tiers)
      }

      // Fetch contact info
      const contactRes = await fetch('/api/sys-control/settings?key=contact_info')
      if (contactRes.ok) {
        const data = await contactRes.json()
        if (data.value) setContactInfo(data.value)
      }

      // Fetch seasonal offer
      const seasonRes = await fetch('/api/sys-control/settings?key=seasonal_offer')
      if (seasonRes.ok) {
        const data = await seasonRes.json()
        if (data.value) setSeasonalOffer(data.value)
      }
    } catch (error) {
      console.error('Failed to fetch settings:', error)
    } finally {
      setLoading(false)
    }
  }, [fetchConnectorState])

  const fetchCoupons = useCallback(async () => {
    setCouponsLoading(true)
    try {
      const res = await fetch('/api/sys-control/coupons')
      if (res.ok) {
        const data = await res.json()
        setCoupons(data)
      }
    } catch (error) {
      console.error('Failed to fetch coupons:', error)
    } finally {
      setCouponsLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchSettings()
  }, [fetchSettings])

  // Fetch coupons when Discounts tab is active
  useEffect(() => {
    if (activeTab === 'discounts') {
      fetchCoupons()
    }
  }, [activeTab, fetchCoupons])

  const saveSetting = async (key: string, value: unknown, description: string) => {
    setSaving(key)
    let failureMessage = t('failedToSaveSettings')
    try {
      const res = await fetch('/api/sys-control/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, value, description }),
      })

      if (!res.ok) {
        const body = await res.json().catch(() => null)
        failureMessage = adminError(t, body, 'failedToSaveSettings')
        throw new Error(failureMessage)
      }

      setToast({ type: 'success', message: t('settingsSavedSuccessfully') })
    } catch (error) {
      console.error('Failed to save setting:', error)
      setToast({ type: 'error', message: failureMessage })
    } finally {
      setSaving(null)
    }
  }

  // ==================== CONNECTOR HANDLERS ====================

  // The badge of an environment. When the state of the connectors could not
  // be loaded, the environment is unknown, not missing.
  const modeLabel = (configured: boolean) =>
    connectorsLoadError ? t('statusUnavailable') : configured ? t('configured') : t('missing')
  const modeTone = (configured: boolean): 'neutral' | 'success' | 'danger' =>
    connectorsLoadError ? 'neutral' : configured ? 'success' : 'danger'

  /**
   * Shows a connector to the customers, or hides it.
   *
   * The switch moves right away and goes back when the server refuses: the
   * admin sees the state of the platform, not a hope.
   */
  const setConnectorVisible = async (provider: string, visible: boolean) => {
    const previous = connectorStates[provider]?.visible ?? true
    setConnectorStates((prev) => ({
      ...prev,
      [provider]: {
        ...(prev[provider] ?? { provider, connectedTenants: 0 }),
        provider,
        visible,
      },
    }))

    let failureMessage = t('failedToSaveThePaymentConnector')
    try {
      const res = await fetch('/api/sys-control/payment-connectors', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, visible }),
      })

      if (!res.ok) {
        const body = await res.json().catch(() => null)
        failureMessage = adminError(t, body, 'failedToSaveThePaymentConnector')
        throw new Error(failureMessage)
      }

      setToast({
        type: 'success',
        message: visible
          ? t('connectorShown', { provider: adminLabel(t, provider) })
          : t('connectorHidden', { provider: adminLabel(t, provider) }),
      })
    } catch (error) {
      console.error('Failed to update the payment connector:', error)
      setConnectorStates((prev) => ({
        ...prev,
        [provider]: {
          ...(prev[provider] ?? { provider, connectedTenants: 0 }),
          provider,
          visible: previous,
        },
      }))
      setToast({ type: 'error', message: failureMessage })
    }
  }

  /**
   * Moves a connector to the live environment, or back to the sandbox.
   *
   * The switch moves right away and goes back when the server refuses: the
   * admin sees the state of the platform, not a hope. The live environment is
   * refused when the provider is not set up for it.
   */
  const setConnectorMode = async (provider: string, mode: 'sandbox' | 'live') => {
    const previous = connectorStates[provider]?.mode ?? 'sandbox'
    setConnectorStates((prev) => ({
      ...prev,
      [provider]: {
        ...(prev[provider] ?? { provider, connectedTenants: 0 }),
        provider,
        mode,
      },
    }))

    let failureMessage = t('failedToSaveThePaymentConnectorEnvironment')
    try {
      const res = await fetch('/api/sys-control/payment-connectors/mode', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, mode }),
      })

      if (!res.ok) {
        const body = await res.json().catch(() => null)
        failureMessage = adminError(t, body, 'failedToSaveThePaymentConnectorEnvironment')
        throw new Error(failureMessage)
      }

      setToast({
        type: 'success',
        message:
          t(mode === 'live' ? 'connectorLive' : 'connectorSandbox', { provider: adminLabel(t, provider) }),
      })

      // The readiness of a connector depends on the environment it is in:
      // the state of the connectors is read again.
      await fetchConnectorState()
    } catch (error) {
      console.error('Failed to update the payment connector environment:', error)
      setConnectorStates((prev) => ({
        ...prev,
        [provider]: {
          ...(prev[provider] ?? { provider, connectedTenants: 0 }),
          provider,
          mode: previous,
        },
      }))
      setToast({ type: 'error', message: failureMessage })
    }
  }

  /**
   * Makes a connector the one the platform pays with.
   *
   * The checkout uses the primary connector only: there is no fallback. When
   * the server refuses, the primary is read again from the server: the value
   * the page held before may itself be stale.
   */
  const setPrimaryConnector = async (provider: string | null) => {
    const previous = primary
    setPrimary(provider)

    let failureMessage = t('failedToSaveThePrimaryPaymentConnector')
    try {
      const res = await fetch('/api/sys-control/payment-connectors/primary', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider }),
      })

      if (!res.ok) {
        const body = await res.json().catch(() => null)
        failureMessage = adminError(t, body, 'failedToSaveThePrimaryPaymentConnector')
        throw new Error(failureMessage)
      }

      setToast({
        type: 'success',
        message:
          provider === null
            ? t('noConnectorIsThePrimaryOneNowCardPayment')
            : t('connectorPrimary', { provider: adminLabel(t, provider) }),
      })
    } catch (error) {
      console.error('Failed to update the primary payment connector:', error)
      setToast({
        type: 'error',
        message: failureMessage,
      })
      // When the server cannot be read either, the refused choice is never
      // left on the screen: the value the page held before comes back.
      if (!(await fetchConnectorState())) setPrimary(previous)
    }
  }

  // ==================== COUPON HANDLERS ====================

  const handleCreateCoupon = async () => {
    if (!couponForm.code.trim()) {
      setToast({ type: 'error', message: t('couponCodeIsRequired') })
      return
    }
    if (!couponForm.discountValue || Number(couponForm.discountValue) <= 0) {
      setToast({ type: 'error', message: t('discountValueMustBeGreaterThan0') })
      return
    }

    setCouponSaving(true)
    let failureMessage = t('failedToCreateCoupon')
    try {
      const res = await fetch('/api/sys-control/coupons', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: couponForm.code,
          description: couponForm.description || null,
          discountType: couponForm.discountType,
          discountValue: couponForm.discountValue,
          maxUses: couponForm.maxUses ? parseInt(couponForm.maxUses) : null,
          maxUsesPerAccount: couponForm.maxUsesPerAccount ? parseInt(couponForm.maxUsesPerAccount) : 1,
          validFrom: couponForm.validFrom || null,
          validUntil: couponForm.validUntil || null,
        }),
      })

      if (!res.ok) {
        const body = await res.json().catch(() => null)
        failureMessage = adminError(t, body, 'failedToCreateCoupon')
        throw new Error(failureMessage)
      }

      setToast({ type: 'success', message: t('couponCreatedSuccessfully') })
      setCouponForm(emptyCouponForm)
      setShowCouponForm(false)
      fetchCoupons()
    } catch (error) {
      console.error('Failed to create coupon:', error)
      setToast({ type: 'error', message: failureMessage })
    } finally {
      setCouponSaving(false)
    }
  }

  const handleToggleCoupon = async (coupon: Coupon) => {
    let failureMessage = t('failedToUpdateCoupon')
    try {
      const res = await fetch(`/api/sys-control/coupons/${coupon.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: !coupon.isActive }),
      })

      if (!res.ok) {
        const body = await res.json().catch(() => null)
        failureMessage = adminError(t, body, 'failedToUpdateCoupon')
        throw new Error(failureMessage)
      }

      setToast({ type: 'success', message: t(coupon.isActive ? 'couponDeactivated' : 'couponActivated') })
      fetchCoupons()
    } catch (error) {
      console.error('Failed to toggle coupon:', error)
      setToast({ type: 'error', message: failureMessage })
    }
  }

  const handleDeleteCoupon = async (id: string) => {
    if (!confirm(t('areYouSureYouWantToDeleteThisCoupon'))) return

    setDeletingCouponId(id)
    let failureMessage = t('failedToDeleteCoupon')
    try {
      const res = await fetch(`/api/sys-control/coupons/${id}`, { method: 'DELETE' })
      if (!res.ok) {
        const body = await res.json().catch(() => null)
        failureMessage = adminError(t, body, 'failedToDeleteCoupon')
        throw new Error(failureMessage)
      }

      setToast({ type: 'success', message: t('couponDeleted') })
      fetchCoupons()
    } catch (error) {
      console.error('Failed to delete coupon:', error)
      setToast({ type: 'error', message: failureMessage })
    } finally {
      setDeletingCouponId(null)
    }
  }

  const handleCopyCode = (code: string) => {
    navigator.clipboard.writeText(code)
    setCopiedCode(code)
    setTimeout(() => setCopiedCode(null), 2000)
  }

  // ==================== LOADING STATE ====================

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="size-8 animate-spin text-pp-fg-muted" />
      </div>
    )
  }

  // ==================== RENDER ====================

  // ==================== TAB 1: GENERAL ====================
  const generalPanel = (
    <div className="mt-3 space-y-8">
      {/* System Announcement */}
      <Card className="p-0">
        <CardHeader className="m-0 border-b border-pp-border px-[16px] py-[12px]">
          <div className="min-w-0">
            <h2 className="text-pp-lg font-semibold text-pp-fg flex items-center gap-[8px]">
              <Bell aria-hidden="true" className="size-5" />
              {t('systemAnnouncement')}
            </h2>
            <p className="mt-[4px] text-pp-sm text-pp-fg-muted">
              {t('displayABannerMessageToAllUsers')}
            </p>
          </div>
        </CardHeader>
        <CardBody className="space-y-[16px] p-[16px]">
          <label
            htmlFor="announcement-enabled"
            className="flex min-h-[44px] items-center gap-[8px] text-pp-sm font-medium text-pp-fg"
          >
            <input
              type="checkbox"
              id="announcement-enabled"
              checked={announcement.enabled}
              onChange={(e) => setAnnouncement({ ...announcement, enabled: e.target.checked })}
              className={CHECKBOX_CLASS}
            />
            {t('enableAnnouncement')}
          </label>
          <div>
            <label htmlFor="announcement-type" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
              {t('announcementType')}
            </label>
            <select
              id="announcement-type"
              value={announcement.type}
              onChange={(e) => setAnnouncement({ ...announcement, type: e.target.value as 'info' | 'warning' | 'error' })}
              className={NATIVE_SELECT_CLASS}
            >
              <option value="info">{t('infoBlue')}</option>
              <option value="warning">{t('warningYellow')}</option>
              <option value="error">{t('criticalRed')}</option>
            </select>
          </div>
          <div>
            <label htmlFor="announcement-message" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
              {t('message')}
            </label>
            <Textarea
              id="announcement-message"
              value={announcement.message}
              onChange={(e) => setAnnouncement({ ...announcement, message: e.target.value })}
              rows={3}
              placeholder={t('enterTheAnnouncementMessage')}
              className={FIELD_CLASS}
            />
          </div>
        </CardBody>
      </Card>

      {/* Bank Details */}
      <Card className="p-0">
        <CardHeader className="m-0 border-b border-pp-border px-[16px] py-[12px]">
          <div className="min-w-0">
            <h2 className="text-pp-lg font-semibold text-pp-fg flex items-center gap-[8px]">
              <CreditCard aria-hidden="true" className="size-5" />
              {t('bankDetailsForPayments')}
            </h2>
            <p className="mt-[4px] text-pp-sm text-pp-fg-muted">
              {t('theseDetailsWillBeShownToUsersWhenThey')}
            </p>
          </div>
        </CardHeader>
        <CardBody className="space-y-[16px] p-[16px]">
          <div className="grid gap-[16px] md:grid-cols-2">
            <div>
              <label htmlFor="bank-name" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                {t('bankName')}
              </label>
              <Input
                id="bank-name"
                type="text"
                value={bankDetails.bankName}
                onChange={(e) => setBankDetails({ ...bankDetails, bankName: e.target.value })}
                placeholder={t('eGKuwaitCommercialBank')}
                className={FIELD_CLASS}
              />
            </div>
            <div>
              <label htmlFor="bank-account-number" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                {t('accountNumber')}
              </label>
              <Input
                id="bank-account-number"
                type="text"
                value={bankDetails.accountNumber}
                onChange={(e) => setBankDetails({ ...bankDetails, accountNumber: e.target.value })}
                placeholder={t('accountNumberExample')}
                className={FIELD_CLASS}
              />
            </div>
            <div>
              <label htmlFor="bank-account-name" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                {t('accountName')}
              </label>
              <Input
                id="bank-account-name"
                type="text"
                value={bankDetails.accountName}
                onChange={(e) => setBankDetails({ ...bankDetails, accountName: e.target.value })}
                placeholder={t('eGSmartPosSolutionsWLL')}
                className={FIELD_CLASS}
              />
            </div>
            <div>
              <label htmlFor="bank-branch-name" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                {t('branchName')}
              </label>
              <Input
                id="bank-branch-name"
                type="text"
                value={bankDetails.branchName}
                onChange={(e) => setBankDetails({ ...bankDetails, branchName: e.target.value })}
                placeholder={t('eGKuwaitCityMainBranch')}
                className={FIELD_CLASS}
              />
            </div>
            <div>
              <label htmlFor="bank-swift-code" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                {t('swiftCodeOptional')}
              </label>
              <Input
                id="bank-swift-code"
                type="text"
                value={bankDetails.swiftCode || ''}
                onChange={(e) => setBankDetails({ ...bankDetails, swiftCode: e.target.value })}
                placeholder={t('eGNbkokwkw')}
                className={FIELD_CLASS}
              />
            </div>
          </div>
          <div>
            <label htmlFor="bank-notes" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
              {t('additionalNotesOptional')}
            </label>
            <Textarea
              id="bank-notes"
              value={bankDetails.notes || ''}
              onChange={(e) => setBankDetails({ ...bankDetails, notes: e.target.value })}
              rows={2}
              placeholder={t('eGPleaseIncludeYourCompanyNameAsReference')}
              className={FIELD_CLASS}
            />
          </div>
        </CardBody>
      </Card>

      {/* Payment Gateways */}
      <Card className="p-0">
        <CardHeader className="m-0 border-b border-pp-border px-[16px] py-[12px]">
          <div className="min-w-0">
            <h2 className="text-pp-lg font-semibold text-pp-fg flex items-center gap-[8px]">
              <Zap aria-hidden="true" className="size-5" />
              {t('paymentGateways')}
            </h2>
            <p className="mt-[4px] text-pp-sm text-pp-fg-muted">
              {t('statusOfTheCardPaymentProvidersTheKeysCome')}
            </p>
          </div>
        </CardHeader>
        <CardBody className="p-[16px]">
          {gatewayProviders.length === 0 ? (
            <p className="text-pp-sm text-pp-fg-muted">{t('noPaymentGatewayIsConfigured')}</p>
          ) : (
            <div className="space-y-[12px]">
              {connectorsLoadError && (
                <p role="alert" className="text-pp-sm text-pp-danger">
                  {t('couldNotLoadTheStateOfThePaymentConnectors')}
                </p>
              )}
              {gatewayProviders.map((provider) => {
                const state = connectorStates[provider.provider]
                const providerLabel = adminLabel(t, provider.provider)
                const visible = state?.visible ?? true
                const mode = state?.mode ?? 'sandbox'
                const live = mode === 'live'
                const liveAllowed = state?.liveAllowed ?? false
                const sandboxConfigured =
                  state?.modes?.find((entry) => entry.mode === 'sandbox')?.configured ?? false
                const liveConfigured =
                  state?.modes?.find((entry) => entry.mode === 'live')?.configured ?? false
                const isPrimary = primary === provider.provider
                return (
                <div key={provider.provider} className="space-y-[10px]">
                  <div className="flex flex-wrap items-center gap-[12px]">
                    <div
                      aria-hidden="true"
                      className={cn(
                        'size-3 rounded-full',
                        provider.configured ? 'bg-pp-success' : 'bg-pp-danger',
                      )}
                    />
                    <span className="font-medium text-pp-fg">
                      {providerLabel}{' '}
                      {provider.configured ? t('isConfiguredAndActive') : t('isNotConfigured')}
                    </span>
                    {provider.configured && provider.mode && (
                      <span className="text-pp-sm text-pp-fg-muted">
                        {t('mode')} {provider.mode === 'sandbox' ? t('sandbox') : t('liveProduction')}
                      </span>
                    )}
                    {isPrimary && (
                      <Badge tone="accent" dot>
                        {t('primaryConnector')}
                      </Badge>
                    )}
                  </div>
                  {isPrimary && !visible && (
                    <p
                      role="status"
                      className="rounded-pp-md border border-pp-warning bg-pp-warning-soft px-[12px] py-[10px] text-pp-sm text-pp-warning"
                    >
                      {t('hiddenPrimaryConnector', { provider: providerLabel })}
                    </p>
                  )}
                  {/* The switch of the connector: a ui-sdk switch, so the touch
                      target and the keyboard behaviour are the ones of the
                      design system. */}
                  <div className="flex flex-wrap items-center justify-between gap-[12px] rounded-pp-md border border-pp-border bg-pp-surface-2 px-[12px] py-[10px]">
                    <div className="min-w-0 flex-1">
                      <p className="text-pp-sm font-medium text-pp-fg">
                        {t('showToCustomers')}
                      </p>
                      <p className="text-pp-xs text-pp-fg-muted">
                        {t('connectedTenants')}{' '}
                        {connectorsLoadError || state?.connectedTenants === null
                          ? t('connectedTenantsUnknown')
                          : formatting.formatCount(state?.connectedTenants ?? 0)}
                        .
                      </p>
                    </div>
                    <Switch
                      checked={visible}
                      onCheckedChange={(next) => {
                        void setConnectorVisible(provider.provider, next)
                      }}
                      aria-label={t('connectorShow', { provider: providerLabel })}
                      className="min-h-[44px] min-w-[44px] shrink-0"
                    >
                      <SwitchThumb />
                    </Switch>
                  </div>
                  {/* The environment of the connector. The badges say which
                      environment is set up, and the switch moves to the live
                      environment only when the provider is set up for it: the
                      server refuses it otherwise. */}
                  <div className="flex flex-wrap items-center justify-between gap-[12px] rounded-pp-md border border-pp-border bg-pp-surface-2 px-[12px] py-[10px]">
                    <div className="min-w-0 flex-1">
                      <p className="text-pp-sm font-medium text-pp-fg">
                        {t('liveEnvironment')}
                      </p>
                      <p className="text-pp-xs text-pp-fg-muted">
                        {t('theEnvironmentThisConnectorTalksToAPaymentOf')}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-[8px]">
                      <Badge tone={modeTone(sandboxConfigured)} dot>
                        {t('sandboxLabel')} {modeLabel(sandboxConfigured)}
                      </Badge>
                      <Badge tone={modeTone(liveConfigured)} dot>
                        {t('live')} {modeLabel(liveConfigured)}
                      </Badge>
                      <Switch
                        checked={live}
                        onCheckedChange={(next) => {
                          void setConnectorMode(provider.provider, next ? 'live' : 'sandbox')
                        }}
                        // The live environment is only refused when the provider
                        // is not set up for it. A connector that is already in
                        // the live environment may always be moved back to the
                        // sandbox, even when the keys of the live environment
                        // are gone.
                        disabled={!live && !liveAllowed}
                        aria-label={t('connectorUseLive', { provider: providerLabel })}
                        className="min-h-[44px] min-w-[44px] shrink-0"
                      >
                        <SwitchThumb />
                      </Switch>
                    </div>
                  </div>

                  {provider.envVars && provider.envVars.length > 0 && (
                    <ul className="divide-y divide-pp-border rounded-pp-md border border-pp-border bg-pp-surface-2">
                      {provider.envVars.map((envVar) => (
                        <li
                          key={envVar.name}
                          className="flex flex-wrap items-center justify-between gap-[8px] px-[12px] py-[8px]"
                        >
                          <div className="flex flex-wrap items-center gap-[8px]">
                            <code className="font-mono text-pp-xs text-pp-fg">{envVar.name}</code>
                            {envVar.note && (
                              <span className="text-pp-xs text-pp-fg-muted">({envVar.note})</span>
                            )}
                          </div>
                          <Badge
                            tone={envVar.statusLabel ? 'neutral' : envVar.configured ? 'success' : 'danger'}
                            dot
                          >
                            {envVar.statusLabel ?? (envVar.configured ? t('configured') : t('missing'))}
                          </Badge>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                )
              })}

              {/* The primary connector: the checkout uses this one only. The
                  radios of every connector live in one group, so the keyboard
                  moves between them and the admin sees one primary connector
                  and not one per card. */}
              <div className="flex flex-wrap items-start justify-between gap-[12px] rounded-pp-md border border-pp-border bg-pp-surface-2 px-[12px] py-[10px]">
                <div className="min-w-0 flex-1">
                  <p className="text-pp-sm font-medium text-pp-fg">
                    {t('primaryConnector')}
                  </p>
                  <p className="text-pp-xs text-pp-fg-muted">
                    {t('theConnectorTheCheckoutUsesThereIsNoFallback')}
                  </p>
                </div>
                <RadioGroup
                  value={primary ?? 'none'}
                  onValueChange={(next) => {
                    void setPrimaryConnector(next === 'none' ? null : next)
                  }}
                  aria-label={t('primaryConnector')}
                >
                  <label
                    data-slot="label"
                    className="flex min-h-[44px] items-center gap-[8px]"
                  >
                    <Radio value="none">
                      <RadioIndicator />
                    </Radio>
                    <span className="text-pp-sm text-pp-fg">
                      {t('noConnectorCardPaymentIsOff')}
                    </span>
                  </label>
                  {gatewayProviders.map((provider) => {
                    const state = connectorStates[provider.provider]
                    const visible = state?.visible ?? true
                    // The server refuses a primary connector that is hidden
                    // or that is not ready for its environment, so the radio
                    // is disabled then. The server stays the authority.
                    const canBePrimary =
                      visible && Boolean(state?.configured ?? provider.configured)
                    const providerLabel = adminLabel(t, provider.provider)
                    return (
                      <label
                        key={provider.provider}
                        data-slot="label"
                        className="flex min-h-[44px] items-center gap-[8px]"
                      >
                        <Radio value={provider.provider} disabled={!canBePrimary}>
                          <RadioIndicator />
                        </Radio>
                        <span className="text-pp-sm text-pp-fg">
                          {t('connectorUseForCardPayments', { provider: providerLabel })}
                        </span>
                      </label>
                    )
                  })}
                </RadioGroup>
              </div>
            </div>
          )}
        </CardBody>
      </Card>

      {/* Save button for General tab */}
      <div className="flex flex-wrap gap-[12px]">
        <Button
          onClick={() => { void saveSetting('system_announcement', announcement, t('systemWideAnnouncementBanner')) }}
          disabled={saving === 'system_announcement'}
          data-variant="primary"
          className={BUTTON_CLASS}
        >
          {saving === 'system_announcement' ? (
            <Loader2 aria-hidden="true" className="size-4 animate-spin" />
          ) : (
            <Save aria-hidden="true" className="size-4" />
          )}
          {t('saveAnnouncement')}
        </Button>
        <Button
          onClick={() => { void saveSetting('bank_details', bankDetails, t('bankDetailsForPaymentDeposits')) }}
          disabled={saving === 'bank_details'}
          data-variant="primary"
          className={BUTTON_CLASS}
        >
          {saving === 'bank_details' ? (
            <Loader2 aria-hidden="true" className="size-4 animate-spin" />
          ) : (
            <Save aria-hidden="true" className="size-4" />
          )}
          {t('saveBankDetails')}
        </Button>
      </div>
    </div>
  )

  // ==================== TAB 2: BILLING ====================
  const billingPanel = (
    <div className="mt-3 space-y-8">
      <Card className="p-0">
        <CardHeader className="m-0 border-b border-pp-border px-[16px] py-[12px]">
          <div className="min-w-0">
            <h2 className="text-pp-lg font-semibold text-pp-fg flex items-center gap-[8px]">
              <Lock aria-hidden="true" className="size-5" />
              {t('billingLockoutConfiguration')}
            </h2>
            <p className="mt-[4px] text-pp-sm text-pp-fg-muted">
              {t('controlLockoutGracePeriodsAndStorageThresholds')}
            </p>
          </div>
        </CardHeader>
        <CardBody className="space-y-[16px] p-[16px]">
          <div className="grid gap-[16px] md:grid-cols-2">
            <div className="min-w-0">
              <label htmlFor="lockout-grace-days" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                {t('lockoutGracePeriodDays')}
              </label>
              <Input
                id="lockout-grace-days"
                type="number"
                min="0"
                max="14"
                value={String(billingConfig.lockoutGraceDays)}
                onChange={(e) => setBillingConfig({ ...billingConfig, lockoutGraceDays: parseInt(e.target.value) || 3 })}
                className={FIELD_CLASS}
              />
              <p className="mt-[4px] text-pp-xs text-pp-fg-muted">{t('daysAfterSubscriptionExpiresBeforeLocking')}</p>
            </div>
            <div className="min-w-0">
              <label htmlFor="auto-deletion-days" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                {t('autoDeletionDaysAfterLock')}
              </label>
              <Input
                id="auto-deletion-days"
                type="number"
                min="3"
                max="30"
                value={String(billingConfig.autoDeletionDays)}
                onChange={(e) => setBillingConfig({ ...billingConfig, autoDeletionDays: parseInt(e.target.value) || 7 })}
                className={FIELD_CLASS}
              />
              <p className="mt-[4px] text-pp-xs text-pp-fg-muted">{t('daysAfterLockoutBeforeDataIsPermanentlyDeleted')}</p>
            </div>
          </div>
          <div className="grid gap-[16px] md:grid-cols-2">
            <div className="min-w-0">
              <label htmlFor="storage-warning-percent" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                {t('storageWarningThreshold')}
              </label>
              <Input
                id="storage-warning-percent"
                type="number"
                min="50"
                max="99"
                value={String(billingConfig.storageWarningPercent)}
                onChange={(e) => setBillingConfig({ ...billingConfig, storageWarningPercent: parseInt(e.target.value) || 80 })}
                className={FIELD_CLASS}
              />
              <p className="mt-[4px] text-pp-xs text-pp-fg-muted">{t('sendWarningWhenStorageUsageReachesThis')}</p>
            </div>
            <div className="min-w-0">
              <label htmlFor="storage-critical-percent" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                {t('storageCriticalThreshold')}
              </label>
              <Input
                id="storage-critical-percent"
                type="number"
                min="80"
                max="100"
                value={String(billingConfig.storageCriticalPercent)}
                onChange={(e) => setBillingConfig({ ...billingConfig, storageCriticalPercent: parseInt(e.target.value) || 95 })}
                className={FIELD_CLASS}
              />
              <p className="mt-[4px] text-pp-xs text-pp-fg-muted">{t('sendCriticalAlertWhenStorageReachesThis')}</p>
            </div>
          </div>
          <div className="pt-[16px]">
            <Button
              onClick={() => { void saveSetting('billing_config', billingConfig, t('billingAndLockoutConfiguration')) }}
              disabled={saving === 'billing_config'}
              data-variant="primary"
              className={BUTTON_CLASS}
            >
              {saving === 'billing_config' ? (
                <Loader2 aria-hidden="true" className="size-4 animate-spin" />
              ) : (
                <Save aria-hidden="true" className="size-4" />
              )}
              {t('saveBillingConfig')}
            </Button>
          </div>
        </CardBody>
      </Card>
    </div>
  )

  // ==================== TAB 3: DISCOUNTS ====================
  const discountsPanel = (
    <div className="mt-3 space-y-8">
      {/* Volume Discount Tiers */}
      <Card className="p-0">
        <CardHeader className="m-0 border-b border-pp-border px-[16px] py-[12px]">
          <div className="min-w-0">
            <h2 className="text-pp-lg font-semibold text-pp-fg flex items-center gap-[8px]">
              <Percent aria-hidden="true" className="size-5" />
              {t('volumeDiscountTiers')}
            </h2>
            <p className="mt-[4px] text-pp-sm text-pp-fg-muted">
              {t('discountsAppliedWhenAnAccountHasMultipleActiveCompanies')}
            </p>
          </div>
        </CardHeader>
        <CardBody className="space-y-[16px] p-[16px]">
          <div className="space-y-[12px]">
            {volumeTiers.map((tier, index) => (
              <div key={index} className="flex flex-wrap items-center gap-[12px]">
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-[8px]">
                  <Input
                    type="number"
                    min="1"
                    value={String(tier.min)}
                    onChange={(e) => {
                      const updated = [...volumeTiers]
                      updated[index] = { ...tier, min: parseInt(e.target.value) || 1 }
                      setVolumeTiers(updated)
                    }}
                    aria-label={t('tierMin', { number: formatting.formatCount(index + 1) })}
                    className={cn(FIELD_CLASS, 'w-20 text-center')}
                  />
                  <span className="text-pp-sm text-pp-fg-muted">{t('toLabelLabel')}</span>
                  <Input
                    type="number"
                    min="1"
                    value={tier.max === null ? '' : String(tier.max)}
                    onChange={(e) => {
                      const updated = [...volumeTiers]
                      updated[index] = { ...tier, max: e.target.value ? parseInt(e.target.value) : null }
                      setVolumeTiers(updated)
                    }}
                    placeholder={t('noLimit')}
                    aria-label={t('tierMax', { number: formatting.formatCount(index + 1) })}
                    className={cn(FIELD_CLASS, 'w-20 text-center')}
                  />
                  <span className="text-pp-sm text-pp-fg-muted">{t('companiesLabel')}</span>
                  <span className="mx-[4px] text-pp-sm text-pp-fg-muted">=</span>
                  <Input
                    type="number"
                    min="0"
                    max="100"
                    value={String(tier.percent)}
                    onChange={(e) => {
                      const updated = [...volumeTiers]
                      updated[index] = { ...tier, percent: parseInt(e.target.value) || 0 }
                      setVolumeTiers(updated)
                    }}
                    aria-label={t('tierDiscount', { number: formatting.formatCount(index + 1) })}
                    className={cn(FIELD_CLASS, 'w-20 text-center')}
                  />
                  <span className="text-pp-sm text-pp-fg-muted">{t('offLabel')}</span>
                </div>
                <Button
                  onClick={() => setVolumeTiers(volumeTiers.filter((_, i) => i !== index))}
                  title={t('deleteTier')}
                  aria-label={t('deleteTier')}
                  data-variant="ghost"
                  className={cn(BUTTON_CLASS, 'text-pp-danger hover:bg-pp-danger-soft')}
                >
                  <Trash2 aria-hidden="true" className="size-4" />
                </Button>
              </div>
            ))}
          </div>
          <Button
            onClick={() => setVolumeTiers([...volumeTiers, { min: 1, max: null, percent: 0 }])}
            data-variant="ghost"
            className={cn(BUTTON_CLASS, 'text-pp-fg')}
          >
            <Plus aria-hidden="true" className="size-4" />
            {t('addTier')}
          </Button>
          <div className="pt-[16px]">
            <Button
              onClick={() => { void saveSetting('volume_discounts', { tiers: volumeTiers }, t('volumeDiscountTiersLabel')) }}
              disabled={saving === 'volume_discounts'}
              data-variant="primary"
              className={BUTTON_CLASS}
            >
              {saving === 'volume_discounts' ? (
                <Loader2 aria-hidden="true" className="size-4 animate-spin" />
              ) : (
                <Save aria-hidden="true" className="size-4" />
              )}
              {t('saveVolumeDiscounts')}
            </Button>
          </div>
        </CardBody>
      </Card>

      {/* Coupon Codes */}
      <Card className="p-0">
        <CardHeader className="m-0 border-b border-pp-border px-[16px] py-[12px]">
          <div className="min-w-0">
            <h2 className="text-pp-lg font-semibold text-pp-fg flex items-center gap-[8px]">
              <Tag aria-hidden="true" className="size-5" />
              {t('couponCodes')}
            </h2>
            <p className="mt-[4px] text-pp-sm text-pp-fg-muted">
              {t('manageDiscountCouponCodesForSubscriptions')}
            </p>
          </div>
          <Button
            onClick={() => {
              setCouponForm(emptyCouponForm)
              setShowCouponForm(!showCouponForm)
            }}
            data-variant={showCouponForm ? 'secondary' : 'accent'}
            className={cn(BUTTON_CLASS, 'shrink-0')}
          >
            {showCouponForm ? (
              <X aria-hidden="true" className="size-4" />
            ) : (
              <Plus aria-hidden="true" className="size-4" />
            )}
            {showCouponForm ? t('cancel') : t('createCoupon')}
          </Button>
        </CardHeader>

        {/* Create coupon form */}
        {showCouponForm && (
          <div className="space-y-[16px] border-b border-pp-border bg-pp-surface-2 p-[16px]">
            <h3 className="text-pp-sm font-semibold text-pp-fg">{t('newCoupon')}</h3>
            <div className="grid gap-[16px] md:grid-cols-2">
              <div className="min-w-0">
                <label htmlFor="coupon-code" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                  {t('code')}
                </label>
                <Input
                  id="coupon-code"
                  type="text"
                  value={couponForm.code}
                  onChange={(e) => setCouponForm({ ...couponForm, code: e.target.value.toUpperCase() })}
                  placeholder={t('eGWelcome20')}
                  className={FIELD_CLASS}
                />
              </div>
              <div className="min-w-0">
                <label htmlFor="coupon-description" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                  {t('description')}
                </label>
                <Input
                  id="coupon-description"
                  type="text"
                  value={couponForm.description}
                  onChange={(e) => setCouponForm({ ...couponForm, description: e.target.value })}
                  placeholder={t('eGWelcomeDiscountForNewUsers')}
                  className={FIELD_CLASS}
                />
              </div>
              <div className="min-w-0">
                <label htmlFor="coupon-discount-type" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                  {t('discountType')}
                </label>
                <select
                  id="coupon-discount-type"
                  value={couponForm.discountType}
                  onChange={(e) => setCouponForm({ ...couponForm, discountType: e.target.value as 'percentage' | 'fixed_amount' })}
                  className={NATIVE_SELECT_CLASS}
                >
                  <option value="percentage">{t('percentage')}</option>
                  <option value="fixed_amount">{t('fixedAmount')}</option>
                </select>
              </div>
              <div className="min-w-0">
                <label htmlFor="coupon-discount-value" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                  {t('discountValue')}
                </label>
                <Input
                  id="coupon-discount-value"
                  type="number"
                  min="0"
                  step="0.01"
                  value={couponForm.discountValue}
                  onChange={(e) => setCouponForm({ ...couponForm, discountValue: e.target.value })}
                  placeholder={t('exampleAmount', { amount: formatting.formatCount(couponForm.discountType === 'percentage' ? 20 : 500) })}
                  className={FIELD_CLASS}
                />
              </div>
              <div className="min-w-0">
                <label htmlFor="coupon-max-uses" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                  {t('maxUsesTotal')}
                </label>
                <Input
                  id="coupon-max-uses"
                  type="number"
                  min="1"
                  value={couponForm.maxUses}
                  onChange={(e) => setCouponForm({ ...couponForm, maxUses: e.target.value })}
                  placeholder={t('unlimited')}
                  className={FIELD_CLASS}
                />
              </div>
              <div className="min-w-0">
                <label htmlFor="coupon-max-uses-per-account" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                  {t('maxUsesPerAccount')}
                </label>
                <Input
                  id="coupon-max-uses-per-account"
                  type="number"
                  min="1"
                  value={couponForm.maxUsesPerAccount}
                  onChange={(e) => setCouponForm({ ...couponForm, maxUsesPerAccount: e.target.value })}
                  className={FIELD_CLASS}
                />
              </div>
              <div className="min-w-0">
                <label htmlFor="coupon-valid-from" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                  {t('validFrom')}
                </label>
                <input
                  id="coupon-valid-from"
                  type="date"
                  value={couponForm.validFrom}
                  onChange={(e) => setCouponForm({ ...couponForm, validFrom: e.target.value })}
                  className={NATIVE_FIELD_CLASS}
                />
              </div>
              <div className="min-w-0">
                <label htmlFor="coupon-valid-until" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                  {t('validUntil')}
                </label>
                <input
                  id="coupon-valid-until"
                  type="date"
                  value={couponForm.validUntil}
                  onChange={(e) => setCouponForm({ ...couponForm, validUntil: e.target.value })}
                  className={NATIVE_FIELD_CLASS}
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-[12px]">
              <Button
                onClick={() => { void handleCreateCoupon() }}
                disabled={couponSaving}
                data-variant="primary"
                className={BUTTON_CLASS}
              >
                {couponSaving ? (
                  <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                ) : (
                  <Plus aria-hidden="true" className="size-4" />
                )}
                {t('createCoupon')}
              </Button>
              <Button
                onClick={() => setShowCouponForm(false)}
                data-variant="secondary"
                className={BUTTON_CLASS}
              >
                {t('cancel')}
              </Button>
            </div>
          </div>
        )}

        {/* Coupons table */}
        {couponsLoading ? (
          <div className="flex items-center justify-center px-[16px] py-8">
            <Loader2 className="size-6 animate-spin text-pp-fg-muted" />
          </div>
        ) : coupons.length === 0 ? (
          <div className="px-[16px] py-8 text-center text-pp-fg-muted">
            <Tag aria-hidden="true" className="mx-auto mb-2 size-8 opacity-50" />
            <p className="text-pp-sm">{t('noCouponCodesYetCreateOneToGetStarted')}</p>
          </div>
        ) : (
          <div role="region" aria-label={t('couponCodesLabel')} tabIndex={0} className="relative overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-pp-accent">
          <table className="w-full border-collapse text-pp-xs md:text-pp-sm">
            <thead>
              <tr className="bg-pp-surface-2">
                <th scope="col" className="px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase text-pp-fg-muted md:text-pp-xs">{t('codeLabel')}</th>
                <th scope="col" className="px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase text-pp-fg-muted md:text-pp-xs">{t('type')}</th>
                <th scope="col" className="px-[16px] py-[8px] text-end text-pp-2xs font-semibold uppercase text-pp-fg-muted md:text-pp-xs">{t('value')}</th>
                <th scope="col" className="px-[16px] py-[8px] text-end text-pp-2xs font-semibold uppercase text-pp-fg-muted md:text-pp-xs">{t('maxUses')}</th>
                <th scope="col" className="px-[16px] py-[8px] text-end text-pp-2xs font-semibold uppercase text-pp-fg-muted md:text-pp-xs">{t('used')}</th>
                <th scope="col" className="px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase text-pp-fg-muted md:text-pp-xs">{t('validUntil')}</th>
                <th scope="col" className="px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase text-pp-fg-muted md:text-pp-xs">{t('active')}</th>
                <th scope="col" className="px-[16px] py-[8px] text-end text-pp-2xs font-semibold uppercase text-pp-fg-muted md:text-pp-xs">{t('actions')}</th>
              </tr>
            </thead>
            <tbody>
              {coupons.map(coupon => (
                <tr
                  key={coupon.id}
                  className="h-[40px] border-b border-pp-border transition-colors last:border-b-0 hover:bg-pp-surface-2"
                >
                  <td className="px-[16px] py-[8px] whitespace-nowrap">
                    <code className="rounded-pp-sm bg-pp-surface-2 px-[8px] py-[4px] font-mono text-pp-xs text-pp-fg">
                      <bdi dir="ltr">{coupon.code}</bdi>
                    </code>
                  </td>
                  <td className="px-[16px] py-[8px] text-pp-xs capitalize text-pp-fg-soft md:text-pp-sm">
                    {coupon.discountType === 'fixed_amount' ? t('fixed') : t('percentageLabel')}
                  </td>
                  <td className="px-[16px] py-[8px] text-end text-pp-xs font-medium tabular-nums text-pp-fg md:text-pp-sm">
                    {coupon.discountType === 'percentage'
                      ? formatting.formatPercent(coupon.discountValue)
                      : formatting.formatMoney(coupon.discountValue, { currency: PLATFORM_BILLING_CURRENCY, symbol: true })
                    }
                  </td>
                  <td className="px-[16px] py-[8px] text-end text-pp-xs tabular-nums text-pp-fg-soft md:text-pp-sm">
                    {coupon.maxUses === null ? t('unlimited') : formatting.formatCount(coupon.maxUses)}
                  </td>
                  <td className="px-[16px] py-[8px] text-end text-pp-xs tabular-nums text-pp-fg-soft md:text-pp-sm">
                    {formatting.formatCount(coupon.usedCount)}
                  </td>
                  <td className="px-[16px] py-[8px] text-pp-xs whitespace-nowrap text-pp-fg-soft md:text-pp-sm">
                    <bdi dir="ltr">
                      {coupon.validUntil
                        ? formatting.formatCivilDate(coupon.validUntil)
                        : t('noExpiry')
                      }
                    </bdi>
                  </td>
                  <td className="px-[16px] py-[8px]">
                    <Badge tone={coupon.isActive ? 'success' : 'neutral'}>
                      {coupon.isActive ? t('active') : t('inactive')}
                    </Badge>
                  </td>
                  <td className="px-[16px] py-[8px]">
                    <div className="flex items-center justify-end gap-[8px]">
                      <Button
                        onClick={() => handleCopyCode(coupon.code)}
                        title={t('copyCode')}
                        aria-label={t('copyCode')}
                        data-variant="ghost"
                        data-size="sm"
                        className={cn(BUTTON_CLASS, 'min-w-[44px] text-pp-fg-muted')}
                      >
                        {copiedCode === coupon.code ? (
                          <Check aria-hidden="true" className="size-4 text-pp-success" />
                        ) : (
                          <Copy aria-hidden="true" className="size-4" />
                        )}
                      </Button>
                      <Button
                        onClick={() => { void handleToggleCoupon(coupon) }}
                        title={coupon.isActive ? t('deactivate') : t('activate')}
                        aria-label={coupon.isActive ? t('deactivate') : t('activate')}
                        data-variant="ghost"
                        data-size="sm"
                        className={cn(
                          BUTTON_CLASS,
                          'min-w-[44px]',
                          coupon.isActive
                            ? 'text-pp-success hover:text-pp-warning'
                            : 'text-pp-fg-muted hover:text-pp-success',
                        )}
                      >
                        <ToggleLeft aria-hidden="true" className="size-4" />
                      </Button>
                      <Button
                        onClick={() => { void handleDeleteCoupon(coupon.id) }}
                        disabled={deletingCouponId === coupon.id}
                        title={t('delete')}
                        aria-label={t('delete')}
                        data-variant="ghost"
                        data-size="sm"
                        className={cn(
                          BUTTON_CLASS,
                          'min-w-[44px] text-pp-fg-muted hover:bg-pp-danger-soft hover:text-pp-danger',
                        )}
                      >
                        {deletingCouponId === coupon.id ? (
                          <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                        ) : (
                          <Trash2 aria-hidden="true" className="size-4" />
                        )}
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
      </Card>
    </div>
  )

  // ==================== TAB 4: CONTACT & BRANDING ====================
  const contactPanel = (
    <div className="mt-3 space-y-8">
      <Card className="p-0">
        <CardHeader className="m-0 border-b border-pp-border px-[16px] py-[12px]">
          <div className="min-w-0">
            <h2 className="text-pp-lg font-semibold text-pp-fg flex items-center gap-[8px]">
              <Phone aria-hidden="true" className="size-5" />
              {t('contactInformation')}
            </h2>
            <p className="mt-[4px] text-pp-sm text-pp-fg-muted">
              {t('shownOnLandingPageSupportPageAndFooter')}
            </p>
          </div>
        </CardHeader>
        <CardBody className="space-y-[16px] p-[16px]">
          <div className="grid gap-[16px] md:grid-cols-2">
            <div className="min-w-0">
              <label htmlFor="contact-company-name" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                {t('companyName')}
              </label>
              <Input
                id="contact-company-name"
                type="text"
                value={contactInfo.companyName}
                onChange={(e) => setContactInfo({ ...contactInfo, companyName: e.target.value })}
                placeholder={t('pospaySystem')}
                className={FIELD_CLASS}
              />
            </div>
            <div className="min-w-0">
              <label htmlFor="contact-email" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                {t('email')}
              </label>
              <Input
                id="contact-email"
                type="email"
                value={contactInfo.email}
                onChange={(e) => setContactInfo({ ...contactInfo, email: e.target.value })}
                placeholder={t('supportExampleCom')}
                className={FIELD_CLASS}
              />
            </div>
            <div className="min-w-0">
              <label htmlFor="contact-phone" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                {t('phone')}
              </label>
              <Input
                id="contact-phone"
                type="text"
                value={contactInfo.phone}
                onChange={(e) => setContactInfo({ ...contactInfo, phone: e.target.value })}
                placeholder="+965 2222 3333"
                className={FIELD_CLASS}
              />
            </div>
            <div className="min-w-0">
              <label htmlFor="contact-whatsapp" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                {t('whatsapp')}
              </label>
              <Input
                id="contact-whatsapp"
                type="text"
                value={contactInfo.whatsapp}
                onChange={(e) => setContactInfo({ ...contactInfo, whatsapp: e.target.value })}
                placeholder="+965 5000 0000"
                className={FIELD_CLASS}
              />
            </div>
            <div className="min-w-0">
              <label htmlFor="contact-address" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                {t('address')}
              </label>
              <Input
                id="contact-address"
                type="text"
                value={contactInfo.address}
                onChange={(e) => setContactInfo({ ...contactInfo, address: e.target.value })}
                placeholder={t('kuwaitCityKuwait')}
                className={FIELD_CLASS}
              />
            </div>
            <div className="min-w-0">
              <label htmlFor="contact-business-hours" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                {t('businessHours')}
              </label>
              <Input
                id="contact-business-hours"
                type="text"
                value={contactInfo.businessHours}
                onChange={(e) => setContactInfo({ ...contactInfo, businessHours: e.target.value })}
                placeholder={t('sunThu900Am600PmAst')}
                className={FIELD_CLASS}
              />
            </div>
          </div>
          <div className="pt-[16px]">
            <Button
              onClick={() => { void saveSetting('contact_info', contactInfo, t('publicContactInformation')) }}
              disabled={saving === 'contact_info'}
              data-variant="primary"
              className={BUTTON_CLASS}
            >
              {saving === 'contact_info' ? (
                <Loader2 aria-hidden="true" className="size-4 animate-spin" />
              ) : (
                <Save aria-hidden="true" className="size-4" />
              )}
              {t('saveContactInfo')}
            </Button>
          </div>
        </CardBody>
      </Card>
    </div>
  )

  // ==================== TAB 5: PROMOTIONS ====================
  const promotionsPanel = (
    <div className="mt-3 space-y-8">
      <Card className="p-0">
        <CardHeader className="m-0 border-b border-pp-border px-[16px] py-[12px]">
          <div className="min-w-0">
            <h2 className="text-pp-lg font-semibold text-pp-fg flex items-center gap-[8px]">
              <Sparkles aria-hidden="true" className="size-5" />
              {t('seasonalOfferPromotion')}
            </h2>
            <p className="mt-[4px] text-pp-sm text-pp-fg-muted">
              {t('displayAPromotionalBannerOnLandingAndPricingPages')}
            </p>
          </div>
        </CardHeader>
        <CardBody className="space-y-[16px] p-[16px]">
          <label
            htmlFor="seasonal-enabled"
            className="flex min-h-[44px] items-center gap-[8px] text-pp-sm font-medium text-pp-fg"
          >
            <input
              type="checkbox"
              id="seasonal-enabled"
              checked={seasonalOffer.enabled}
              onChange={(e) => setSeasonalOffer({ ...seasonalOffer, enabled: e.target.checked })}
              className={CHECKBOX_CLASS}
            />
            {t('enableSeasonalOffer')}
          </label>
          {seasonalOffer.enabled && (
            <>
              <div className="grid gap-[16px] md:grid-cols-2">
                <div className="min-w-0">
                  <label htmlFor="seasonal-title" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                    {t('title')}
                  </label>
                  <Input
                    id="seasonal-title"
                    type="text"
                    value={seasonalOffer.title}
                    onChange={(e) => setSeasonalOffer({ ...seasonalOffer, title: e.target.value })}
                    placeholder={t('newYearSpecial')}
                    className={FIELD_CLASS}
                  />
                </div>
                <div className="min-w-0">
                  <label htmlFor="seasonal-badge-text" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                    {t('badgeText')}
                  </label>
                  <Input
                    id="seasonal-badge-text"
                    type="text"
                    value={seasonalOffer.badgeText}
                    onChange={(e) => setSeasonalOffer({ ...seasonalOffer, badgeText: e.target.value })}
                    placeholder={t('limitedTime')}
                    className={FIELD_CLASS}
                  />
                </div>
                <div className="min-w-0">
                  <label htmlFor="seasonal-discount-percent" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                    {t('discount')}
                  </label>
                  <Input
                    id="seasonal-discount-percent"
                    type="number"
                    min="0"
                    max="100"
                    value={String(seasonalOffer.discountPercent)}
                    onChange={(e) => setSeasonalOffer({ ...seasonalOffer, discountPercent: parseInt(e.target.value) || 0 })}
                    className={FIELD_CLASS}
                  />
                </div>
                <div className="min-w-0">
                  <label htmlFor="seasonal-valid-until" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                    {t('validUntil')}
                  </label>
                  <input
                    id="seasonal-valid-until"
                    type="date"
                    value={seasonalOffer.validUntil}
                    onChange={(e) => setSeasonalOffer({ ...seasonalOffer, validUntil: e.target.value })}
                    className={NATIVE_FIELD_CLASS}
                  />
                </div>
              </div>
              <div>
                <label htmlFor="seasonal-description" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                  {t('description')}
                </label>
                <Textarea
                  id="seasonal-description"
                  value={seasonalOffer.description}
                  onChange={(e) => setSeasonalOffer({ ...seasonalOffer, description: e.target.value })}
                  rows={2}
                  placeholder={t('getStartedWithOurSpecialPricing')}
                  className={FIELD_CLASS}
                />
              </div>
              <div className="flex flex-wrap items-center gap-[24px]">
                <label
                  htmlFor="seasonal-show-on-landing"
                  className="flex min-h-[44px] items-center gap-[8px] text-pp-sm text-pp-fg"
                >
                  <input
                    id="seasonal-show-on-landing"
                    type="checkbox"
                    checked={seasonalOffer.showOnLanding}
                    onChange={(e) => setSeasonalOffer({ ...seasonalOffer, showOnLanding: e.target.checked })}
                    className={CHECKBOX_CLASS}
                  />
                  {t('showOnLandingPage')}
                </label>
                <label
                  htmlFor="seasonal-show-on-pricing"
                  className="flex min-h-[44px] items-center gap-[8px] text-pp-sm text-pp-fg"
                >
                  <input
                    id="seasonal-show-on-pricing"
                    type="checkbox"
                    checked={seasonalOffer.showOnPricing}
                    onChange={(e) => setSeasonalOffer({ ...seasonalOffer, showOnPricing: e.target.checked })}
                    className={CHECKBOX_CLASS}
                  />
                  {t('showOnPricingPage')}
                </label>
              </div>
            </>
          )}
          <div className="pt-[16px]">
            <Button
              onClick={() => { void saveSetting('seasonal_offer', seasonalOffer, t('seasonalPromotionalOffer')) }}
              disabled={saving === 'seasonal_offer'}
              data-variant="primary"
              className={BUTTON_CLASS}
            >
              {saving === 'seasonal_offer' ? (
                <Loader2 aria-hidden="true" className="size-4 animate-spin" />
              ) : (
                <Save aria-hidden="true" className="size-4" />
              )}
              {t('saveSeasonalOffer')}
            </Button>
          </div>
        </CardBody>
      </Card>
    </div>
  )

  return (
    <div className="space-y-6">
      {/* Toast notification */}
      {toast && (
        <div
          className={cn(
            'fixed top-4 end-4 z-50 flex max-w-[calc(100%_-_2rem)] items-center gap-2 rounded-pp-md border px-4 py-3 text-pp-sm font-medium shadow-pp-md transition-all animate-in fade-in slide-in-from-top-2',
            toast.type === 'success'
              ? 'border-pp-success bg-pp-success-soft text-pp-success'
              : 'border-pp-danger bg-pp-danger-soft text-pp-danger',
          )}
        >
          {toast.type === 'success' ? (
            <Check aria-hidden="true" className="size-4" />
          ) : (
            <X aria-hidden="true" className="size-4" />
          )}
          {toast.message}
          <Button
            onClick={() => setToast(null)}
            aria-label={t('closeNotification')}
            data-variant="ghost"
            data-size="sm"
            className={cn('size-[44px]', 'ms-2 opacity-60 hover:opacity-100')}
          >
            <X aria-hidden="true" className="size-3.5" />
          </Button>
        </div>
      )}

      {/* Page header */}
      <div>
        <h1 className="flex items-center gap-[8px] text-pp-2xl font-semibold text-pp-fg">
          <Settings aria-hidden="true" className="size-6" />
          {t('systemSettings')}
        </h1>
        <p className="mt-[4px] text-pp-sm text-pp-fg-muted">{t('configureGlobalSystemSettings')}</p>
      </div>

      {/* Tab bar */}
      <PageTabs
        ariaLabel={t('settingsSections')}
        tabs={TABS}
        value={activeTab}
        onValueChange={(value) => setActiveTab(value as TabId)}
        className="mb-6 overflow-x-auto"
        panels={{
          general: generalPanel,
          billing: billingPanel,
          discounts: discountsPanel,
          contact: contactPanel,
          promotions: promotionsPanel,
        }}
      />
    </div>
  )
}
