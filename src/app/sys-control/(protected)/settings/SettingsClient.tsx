'use client'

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

/** The name of a payment provider as the admin sees it. */
function gatewayProviderName(provider: string): string {
  if (provider === 'myfatoorah') return 'MyFatoorah'
  if (provider === 'tap') return 'Tap'
  if (provider === 'upayments') return 'UPayments'
  return provider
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

const TABS: PageTabItem[] = [
  { value: 'general', label: 'General', icon: Settings },
  { value: 'billing', label: 'Billing', icon: Lock },
  { value: 'discounts', label: 'Discounts', icon: Percent },
  { value: 'contact', label: 'Contact & Branding', icon: Phone },
  { value: 'promotions', label: 'Promotions', icon: Sparkles },
]

const FIELD_CLASS = 'w-full min-h-[44px] text-[16px] md:text-pp-sm xl:min-h-0'
const NATIVE_FIELD_CLASS =
  'w-full min-h-[44px] rounded-pp-md border border-pp-border-strong bg-pp-surface px-2 py-1 xl:min-h-0'
const NATIVE_SELECT_CLASS =
  'w-full min-h-[44px] rounded-pp-md border border-pp-border bg-pp-surface px-2 py-1 text-pp-fg xl:min-h-0'
const CHECKBOX_CLASS = 'h-4 w-4 accent-pp-accent'
const BUTTON_CLASS = 'min-h-[44px] xl:min-h-0'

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
    try {
      const res = await fetch('/api/sys-control/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, value, description }),
      })

      if (!res.ok) {
        throw new Error('Failed to save')
      }

      setToast({ type: 'success', message: 'Settings saved successfully!' })
    } catch (error) {
      console.error('Failed to save setting:', error)
      setToast({ type: 'error', message: 'Failed to save settings' })
    } finally {
      setSaving(null)
    }
  }

  // ==================== CONNECTOR HANDLERS ====================

  // The badge of an environment. When the state of the connectors could not
  // be loaded, the environment is unknown, not missing.
  const modeLabel = (configured: boolean) =>
    connectorsLoadError ? 'Status unavailable' : configured ? 'Configured' : 'Missing'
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

    try {
      const res = await fetch('/api/sys-control/payment-connectors', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, visible }),
      })

      if (!res.ok) {
        throw new Error('Failed to save')
      }

      setToast({
        type: 'success',
        message: visible
          ? `${gatewayProviderName(provider)} is shown to the customers now.`
          : `${gatewayProviderName(provider)} is hidden from the customers now.`,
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
      setToast({ type: 'error', message: 'Failed to save the payment connector' })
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

    try {
      const res = await fetch('/api/sys-control/payment-connectors/mode', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, mode }),
      })

      if (!res.ok) {
        throw new Error('Failed to save')
      }

      setToast({
        type: 'success',
        message:
          gatewayProviderName(provider) +
          ' now uses the ' +
          (mode === 'live' ? 'live' : 'sandbox') +
          ' environment.',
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
      setToast({ type: 'error', message: 'Failed to save the payment connector environment' })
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

    try {
      const res = await fetch('/api/sys-control/payment-connectors/primary', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider }),
      })

      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: unknown } | null
        throw new Error(
          typeof body?.error === 'string' ? body.error : 'Failed to save the primary payment connector',
        )
      }

      setToast({
        type: 'success',
        message:
          provider === null
            ? 'No connector is the primary one now: card payment is off.'
            : gatewayProviderName(provider) + ' is the primary connector now.',
      })
    } catch (error) {
      console.error('Failed to update the primary payment connector:', error)
      setToast({
        type: 'error',
        message:
          error instanceof Error && error.message !== ''
            ? error.message
            : 'Failed to save the primary payment connector',
      })
      // When the server cannot be read either, the refused choice is never
      // left on the screen: the value the page held before comes back.
      if (!(await fetchConnectorState())) setPrimary(previous)
    }
  }

  // ==================== COUPON HANDLERS ====================

  const handleCreateCoupon = async () => {
    if (!couponForm.code.trim()) {
      setToast({ type: 'error', message: 'Coupon code is required' })
      return
    }
    if (!couponForm.discountValue || Number(couponForm.discountValue) <= 0) {
      setToast({ type: 'error', message: 'Discount value must be greater than 0' })
      return
    }

    setCouponSaving(true)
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
        const err = await res.json()
        throw new Error(err.error || 'Failed to create coupon')
      }

      setToast({ type: 'success', message: 'Coupon created successfully!' })
      setCouponForm(emptyCouponForm)
      setShowCouponForm(false)
      fetchCoupons()
    } catch (error) {
      setToast({ type: 'error', message: error instanceof Error ? error.message : 'Failed to create coupon' })
    } finally {
      setCouponSaving(false)
    }
  }

  const handleToggleCoupon = async (coupon: Coupon) => {
    try {
      const res = await fetch(`/api/sys-control/coupons/${coupon.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: !coupon.isActive }),
      })

      if (!res.ok) throw new Error('Failed to update coupon')

      setToast({ type: 'success', message: `Coupon ${coupon.isActive ? 'deactivated' : 'activated'}` })
      fetchCoupons()
    } catch (error) {
      console.error('Failed to toggle coupon:', error)
      setToast({ type: 'error', message: 'Failed to update coupon' })
    }
  }

  const handleDeleteCoupon = async (id: string) => {
    if (!confirm('Are you sure you want to delete this coupon? This cannot be undone.')) return

    setDeletingCouponId(id)
    try {
      const res = await fetch(`/api/sys-control/coupons/${id}`, { method: 'DELETE' })
      if (!res.ok) throw new Error('Failed to delete coupon')

      setToast({ type: 'success', message: 'Coupon deleted' })
      fetchCoupons()
    } catch (error) {
      console.error('Failed to delete coupon:', error)
      setToast({ type: 'error', message: 'Failed to delete coupon' })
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
              System Announcement
            </h2>
            <p className="mt-[4px] text-pp-sm text-pp-fg-muted">
              Display a banner message to all users
            </p>
          </div>
        </CardHeader>
        <CardBody className="space-y-[16px] p-[16px]">
          <label
            htmlFor="announcement-enabled"
            className="flex min-h-[44px] items-center gap-[8px] text-pp-sm font-medium text-pp-fg xl:min-h-0"
          >
            <input
              type="checkbox"
              id="announcement-enabled"
              checked={announcement.enabled}
              onChange={(e) => setAnnouncement({ ...announcement, enabled: e.target.checked })}
              className={CHECKBOX_CLASS}
            />
            Enable announcement
          </label>
          <div>
            <label htmlFor="announcement-type" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
              Announcement Type
            </label>
            <select
              id="announcement-type"
              value={announcement.type}
              onChange={(e) => setAnnouncement({ ...announcement, type: e.target.value as 'info' | 'warning' | 'error' })}
              className={NATIVE_SELECT_CLASS}
            >
              <option value="info">Info (Blue)</option>
              <option value="warning">Warning (Yellow)</option>
              <option value="error">Critical (Red)</option>
            </select>
          </div>
          <div>
            <label htmlFor="announcement-message" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
              Message
            </label>
            <Textarea
              id="announcement-message"
              value={announcement.message}
              onChange={(e) => setAnnouncement({ ...announcement, message: e.target.value })}
              rows={3}
              placeholder="Enter the announcement message..."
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
              Bank Details for Payments
            </h2>
            <p className="mt-[4px] text-pp-sm text-pp-fg-muted">
              These details will be shown to users when they submit bank deposits
            </p>
          </div>
        </CardHeader>
        <CardBody className="space-y-[16px] p-[16px]">
          <div className="grid gap-[16px] md:grid-cols-2">
            <div>
              <label htmlFor="bank-name" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                Bank Name
              </label>
              <Input
                id="bank-name"
                type="text"
                value={bankDetails.bankName}
                onChange={(e) => setBankDetails({ ...bankDetails, bankName: e.target.value })}
                placeholder="e.g., Kuwait Commercial Bank"
                className={FIELD_CLASS}
              />
            </div>
            <div>
              <label htmlFor="bank-account-number" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                Account Number
              </label>
              <Input
                id="bank-account-number"
                type="text"
                value={bankDetails.accountNumber}
                onChange={(e) => setBankDetails({ ...bankDetails, accountNumber: e.target.value })}
                placeholder="e.g., 8012345678"
                className={FIELD_CLASS}
              />
            </div>
            <div>
              <label htmlFor="bank-account-name" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                Account Name
              </label>
              <Input
                id="bank-account-name"
                type="text"
                value={bankDetails.accountName}
                onChange={(e) => setBankDetails({ ...bankDetails, accountName: e.target.value })}
                placeholder="e.g., Smart POS Solutions W.L.L."
                className={FIELD_CLASS}
              />
            </div>
            <div>
              <label htmlFor="bank-branch-name" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                Branch Name
              </label>
              <Input
                id="bank-branch-name"
                type="text"
                value={bankDetails.branchName}
                onChange={(e) => setBankDetails({ ...bankDetails, branchName: e.target.value })}
                placeholder="e.g., Kuwait City Main Branch"
                className={FIELD_CLASS}
              />
            </div>
            <div>
              <label htmlFor="bank-swift-code" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                SWIFT Code (Optional)
              </label>
              <Input
                id="bank-swift-code"
                type="text"
                value={bankDetails.swiftCode || ''}
                onChange={(e) => setBankDetails({ ...bankDetails, swiftCode: e.target.value })}
                placeholder="e.g., NBKOKWKW"
                className={FIELD_CLASS}
              />
            </div>
          </div>
          <div>
            <label htmlFor="bank-notes" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
              Additional Notes (Optional)
            </label>
            <Textarea
              id="bank-notes"
              value={bankDetails.notes || ''}
              onChange={(e) => setBankDetails({ ...bankDetails, notes: e.target.value })}
              rows={2}
              placeholder="e.g., Please include your company name as reference"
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
              Payment Gateways
            </h2>
            <p className="mt-[4px] text-pp-sm text-pp-fg-muted">
              Status of the card payment providers. The keys come from the environment; nothing
              is stored here.
            </p>
          </div>
        </CardHeader>
        <CardBody className="p-[16px]">
          {gatewayProviders.length === 0 ? (
            <p className="text-pp-sm text-pp-fg-muted">No payment gateway is configured.</p>
          ) : (
            <div className="space-y-[12px]">
              {connectorsLoadError && (
                <p role="alert" className="text-pp-sm text-pp-danger">
                  Could not load the state of the payment connectors. Reload the page to try
                  again.
                </p>
              )}
              {gatewayProviders.map((provider) => {
                const state = connectorStates[provider.provider]
                const providerLabel = gatewayProviderName(provider.provider)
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
                      {provider.configured ? 'is configured and active' : 'is not configured'}
                    </span>
                    {provider.configured && provider.mode && (
                      <span className="text-pp-sm text-pp-fg-muted">
                        Mode: {provider.mode === 'sandbox' ? 'Sandbox' : 'Live (production)'}
                      </span>
                    )}
                    {isPrimary && (
                      <Badge tone="accent" dot>
                        Primary connector
                      </Badge>
                    )}
                  </div>
                  {isPrimary && !visible && (
                    <p
                      role="status"
                      className="rounded-pp-md border border-pp-warning bg-pp-warning-soft px-[12px] py-[10px] text-pp-sm text-pp-warning"
                    >
                      {providerLabel} is the primary connector but it is hidden from the
                      customers, so card payment is not available until it is shown again.
                    </p>
                  )}
                  {/* The switch of the connector: a ui-sdk switch, so the touch
                      target and the keyboard behaviour are the ones of the
                      design system. */}
                  <div className="flex flex-wrap items-center justify-between gap-[12px] rounded-pp-md border border-pp-border bg-pp-surface-2 px-[12px] py-[10px]">
                    <div className="min-w-0 flex-1">
                      <p className="text-pp-sm font-medium text-pp-fg">
                        Show to customers
                      </p>
                      <p className="text-pp-xs text-pp-fg-muted">
                        Connected tenants:{' '}
                        {connectorsLoadError || state?.connectedTenants === null
                          ? 'unknown'
                          : (state?.connectedTenants ?? 0)}
                        .
                      </p>
                    </div>
                    <Switch
                      checked={visible}
                      onCheckedChange={(next) => {
                        void setConnectorVisible(provider.provider, next)
                      }}
                      aria-label={`Show ${providerLabel} to customers`}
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
                        Live environment
                      </p>
                      <p className="text-pp-xs text-pp-fg-muted">
                        The environment this connector talks to. A payment of the sandbox keeps
                        being verified after the platform moves to the live environment.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-[8px]">
                      <Badge tone={modeTone(sandboxConfigured)} dot>
                        Sandbox: {modeLabel(sandboxConfigured)}
                      </Badge>
                      <Badge tone={modeTone(liveConfigured)} dot>
                        Live: {modeLabel(liveConfigured)}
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
                        aria-label={`Use the live environment of ${providerLabel}`}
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
                            {envVar.statusLabel ?? (envVar.configured ? 'Configured' : 'Missing')}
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
                    Primary connector
                  </p>
                  <p className="text-pp-xs text-pp-fg-muted">
                    The connector the checkout uses. There is no fallback: without a primary
                    connector no card payment is offered.
                  </p>
                </div>
                <RadioGroup
                  value={primary ?? 'none'}
                  onValueChange={(next) => {
                    void setPrimaryConnector(next === 'none' ? null : next)
                  }}
                  aria-label="Primary connector"
                >
                  <label
                    data-slot="label"
                    className="flex min-h-[44px] items-center gap-[8px]"
                  >
                    <Radio value="none">
                      <RadioIndicator />
                    </Radio>
                    <span className="text-pp-sm text-pp-fg">
                      No connector (card payment is off)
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
                    const providerLabel = gatewayProviderName(provider.provider)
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
                          Use {providerLabel} for card payments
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
          onClick={() => { void saveSetting('system_announcement', announcement, 'System-wide announcement banner') }}
          disabled={saving === 'system_announcement'}
          data-variant="primary"
          className={BUTTON_CLASS}
        >
          {saving === 'system_announcement' ? (
            <Loader2 aria-hidden="true" className="size-4 animate-spin" />
          ) : (
            <Save aria-hidden="true" className="size-4" />
          )}
          Save Announcement
        </Button>
        <Button
          onClick={() => { void saveSetting('bank_details', bankDetails, 'Bank details for payment deposits') }}
          disabled={saving === 'bank_details'}
          data-variant="primary"
          className={BUTTON_CLASS}
        >
          {saving === 'bank_details' ? (
            <Loader2 aria-hidden="true" className="size-4 animate-spin" />
          ) : (
            <Save aria-hidden="true" className="size-4" />
          )}
          Save Bank Details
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
              Billing & Lockout Configuration
            </h2>
            <p className="mt-[4px] text-pp-sm text-pp-fg-muted">
              Control lockout grace periods and storage thresholds
            </p>
          </div>
        </CardHeader>
        <CardBody className="space-y-[16px] p-[16px]">
          <div className="grid gap-[16px] md:grid-cols-2">
            <div className="min-w-0">
              <label htmlFor="lockout-grace-days" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                Lockout Grace Period (days)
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
              <p className="mt-[4px] text-pp-xs text-pp-fg-muted">Days after subscription expires before locking</p>
            </div>
            <div className="min-w-0">
              <label htmlFor="auto-deletion-days" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                Auto-Deletion (days after lock)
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
              <p className="mt-[4px] text-pp-xs text-pp-fg-muted">Days after lockout before data is permanently deleted</p>
            </div>
          </div>
          <div className="grid gap-[16px] md:grid-cols-2">
            <div className="min-w-0">
              <label htmlFor="storage-warning-percent" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                Storage Warning Threshold (%)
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
              <p className="mt-[4px] text-pp-xs text-pp-fg-muted">Send warning when storage usage reaches this %</p>
            </div>
            <div className="min-w-0">
              <label htmlFor="storage-critical-percent" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                Storage Critical Threshold (%)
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
              <p className="mt-[4px] text-pp-xs text-pp-fg-muted">Send critical alert when storage reaches this %</p>
            </div>
          </div>
          <div className="pt-[16px]">
            <Button
              onClick={() => { void saveSetting('billing_config', billingConfig, 'Billing and lockout configuration') }}
              disabled={saving === 'billing_config'}
              data-variant="primary"
              className={BUTTON_CLASS}
            >
              {saving === 'billing_config' ? (
                <Loader2 aria-hidden="true" className="size-4 animate-spin" />
              ) : (
                <Save aria-hidden="true" className="size-4" />
              )}
              Save Billing Config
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
              Volume Discount Tiers
            </h2>
            <p className="mt-[4px] text-pp-sm text-pp-fg-muted">
              Discounts applied when an account has multiple active companies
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
                    aria-label={`Minimum companies for tier ${index + 1}`}
                    className={cn(FIELD_CLASS, 'w-20 text-center')}
                  />
                  <span className="text-pp-sm text-pp-fg-muted">to</span>
                  <Input
                    type="number"
                    min="1"
                    value={tier.max === null ? '' : String(tier.max)}
                    onChange={(e) => {
                      const updated = [...volumeTiers]
                      updated[index] = { ...tier, max: e.target.value ? parseInt(e.target.value) : null }
                      setVolumeTiers(updated)
                    }}
                    placeholder="No limit"
                    aria-label={`Maximum companies for tier ${index + 1}`}
                    className={cn(FIELD_CLASS, 'w-20 text-center')}
                  />
                  <span className="text-pp-sm text-pp-fg-muted">companies</span>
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
                    aria-label={`Discount percent for tier ${index + 1}`}
                    className={cn(FIELD_CLASS, 'w-20 text-center')}
                  />
                  <span className="text-pp-sm text-pp-fg-muted">% off</span>
                </div>
                <Button
                  onClick={() => setVolumeTiers(volumeTiers.filter((_, i) => i !== index))}
                  title="Delete tier"
                  aria-label="Delete tier"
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
            Add tier
          </Button>
          <div className="pt-[16px]">
            <Button
              onClick={() => { void saveSetting('volume_discounts', { tiers: volumeTiers }, 'Volume discount tiers') }}
              disabled={saving === 'volume_discounts'}
              data-variant="primary"
              className={BUTTON_CLASS}
            >
              {saving === 'volume_discounts' ? (
                <Loader2 aria-hidden="true" className="size-4 animate-spin" />
              ) : (
                <Save aria-hidden="true" className="size-4" />
              )}
              Save Volume Discounts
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
              Coupon Codes
            </h2>
            <p className="mt-[4px] text-pp-sm text-pp-fg-muted">
              Manage discount coupon codes for subscriptions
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
            {showCouponForm ? 'Cancel' : 'Create Coupon'}
          </Button>
        </CardHeader>

        {/* Create coupon form */}
        {showCouponForm && (
          <div className="space-y-[16px] border-b border-pp-border bg-pp-surface-2 p-[16px]">
            <h3 className="text-pp-sm font-semibold text-pp-fg">New Coupon</h3>
            <div className="grid gap-[16px] md:grid-cols-2">
              <div className="min-w-0">
                <label htmlFor="coupon-code" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                  Code *
                </label>
                <Input
                  id="coupon-code"
                  type="text"
                  value={couponForm.code}
                  onChange={(e) => setCouponForm({ ...couponForm, code: e.target.value.toUpperCase() })}
                  placeholder="e.g., WELCOME20"
                  className={FIELD_CLASS}
                />
              </div>
              <div className="min-w-0">
                <label htmlFor="coupon-description" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                  Description
                </label>
                <Input
                  id="coupon-description"
                  type="text"
                  value={couponForm.description}
                  onChange={(e) => setCouponForm({ ...couponForm, description: e.target.value })}
                  placeholder="e.g., Welcome discount for new users"
                  className={FIELD_CLASS}
                />
              </div>
              <div className="min-w-0">
                <label htmlFor="coupon-discount-type" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                  Discount Type
                </label>
                <select
                  id="coupon-discount-type"
                  value={couponForm.discountType}
                  onChange={(e) => setCouponForm({ ...couponForm, discountType: e.target.value as 'percentage' | 'fixed_amount' })}
                  className={NATIVE_SELECT_CLASS}
                >
                  <option value="percentage">Percentage (%)</option>
                  <option value="fixed_amount">Fixed Amount</option>
                </select>
              </div>
              <div className="min-w-0">
                <label htmlFor="coupon-discount-value" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                  Discount Value *
                </label>
                <Input
                  id="coupon-discount-value"
                  type="number"
                  min="0"
                  step="0.01"
                  value={couponForm.discountValue}
                  onChange={(e) => setCouponForm({ ...couponForm, discountValue: e.target.value })}
                  placeholder={couponForm.discountType === 'percentage' ? 'e.g., 20' : 'e.g., 500'}
                  className={FIELD_CLASS}
                />
              </div>
              <div className="min-w-0">
                <label htmlFor="coupon-max-uses" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                  Max Uses (total)
                </label>
                <Input
                  id="coupon-max-uses"
                  type="number"
                  min="1"
                  value={couponForm.maxUses}
                  onChange={(e) => setCouponForm({ ...couponForm, maxUses: e.target.value })}
                  placeholder="Unlimited"
                  className={FIELD_CLASS}
                />
              </div>
              <div className="min-w-0">
                <label htmlFor="coupon-max-uses-per-account" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                  Max Uses Per Account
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
                  Valid From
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
                  Valid Until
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
                Create Coupon
              </Button>
              <Button
                onClick={() => setShowCouponForm(false)}
                data-variant="secondary"
                className={BUTTON_CLASS}
              >
                Cancel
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
            <p className="text-pp-sm">No coupon codes yet. Create one to get started.</p>
          </div>
        ) : (
          <div role="region" aria-label="Coupon codes" tabIndex={0} className="relative overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-pp-accent">
          <table className="w-full border-collapse text-pp-xs md:text-pp-sm">
            <thead>
              <tr className="bg-pp-surface-2">
                <th scope="col" className="px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase text-pp-fg-muted md:text-pp-xs">Code</th>
                <th scope="col" className="px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase text-pp-fg-muted md:text-pp-xs">Type</th>
                <th scope="col" className="px-[16px] py-[8px] text-end text-pp-2xs font-semibold uppercase text-pp-fg-muted md:text-pp-xs">Value</th>
                <th scope="col" className="px-[16px] py-[8px] text-end text-pp-2xs font-semibold uppercase text-pp-fg-muted md:text-pp-xs">Max Uses</th>
                <th scope="col" className="px-[16px] py-[8px] text-end text-pp-2xs font-semibold uppercase text-pp-fg-muted md:text-pp-xs">Used</th>
                <th scope="col" className="px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase text-pp-fg-muted md:text-pp-xs">Valid Until</th>
                <th scope="col" className="px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase text-pp-fg-muted md:text-pp-xs">Active</th>
                <th scope="col" className="px-[16px] py-[8px] text-end text-pp-2xs font-semibold uppercase text-pp-fg-muted md:text-pp-xs">Actions</th>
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
                    {coupon.discountType === 'fixed_amount' ? 'Fixed' : 'Percentage'}
                  </td>
                  <td className="px-[16px] py-[8px] text-end text-pp-xs font-medium tabular-nums text-pp-fg md:text-pp-sm">
                    {coupon.discountType === 'percentage'
                      ? `${coupon.discountValue}%`
                      : `$${coupon.discountValue}`
                    }
                  </td>
                  <td className="px-[16px] py-[8px] text-end text-pp-xs tabular-nums text-pp-fg-soft md:text-pp-sm">
                    {coupon.maxUses ?? 'Unlimited'}
                  </td>
                  <td className="px-[16px] py-[8px] text-end text-pp-xs tabular-nums text-pp-fg-soft md:text-pp-sm">
                    {coupon.usedCount}
                  </td>
                  <td className="px-[16px] py-[8px] text-pp-xs whitespace-nowrap text-pp-fg-soft md:text-pp-sm">
                    <bdi dir="ltr">
                      {coupon.validUntil
                        ? new Date(coupon.validUntil).toLocaleDateString()
                        : 'No expiry'
                      }
                    </bdi>
                  </td>
                  <td className="px-[16px] py-[8px]">
                    <Badge tone={coupon.isActive ? 'success' : 'neutral'}>
                      {coupon.isActive ? 'Active' : 'Inactive'}
                    </Badge>
                  </td>
                  <td className="px-[16px] py-[8px]">
                    <div className="flex items-center justify-end gap-[8px]">
                      <Button
                        onClick={() => handleCopyCode(coupon.code)}
                        title="Copy code"
                        aria-label="Copy code"
                        data-variant="ghost"
                        data-size="sm"
                        className={cn(BUTTON_CLASS, 'min-w-[44px] text-pp-fg-muted xl:min-w-0')}
                      >
                        {copiedCode === coupon.code ? (
                          <Check aria-hidden="true" className="size-4 text-pp-success" />
                        ) : (
                          <Copy aria-hidden="true" className="size-4" />
                        )}
                      </Button>
                      <Button
                        onClick={() => { void handleToggleCoupon(coupon) }}
                        title={coupon.isActive ? 'Deactivate' : 'Activate'}
                        aria-label={coupon.isActive ? 'Deactivate' : 'Activate'}
                        data-variant="ghost"
                        data-size="sm"
                        className={cn(
                          BUTTON_CLASS,
                          'min-w-[44px] xl:min-w-0',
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
                        title="Delete"
                        aria-label="Delete"
                        data-variant="ghost"
                        data-size="sm"
                        className={cn(
                          BUTTON_CLASS,
                          'min-w-[44px] text-pp-fg-muted hover:bg-pp-danger-soft hover:text-pp-danger xl:min-w-0',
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
              Contact Information
            </h2>
            <p className="mt-[4px] text-pp-sm text-pp-fg-muted">
              Shown on landing page, support page, and footer
            </p>
          </div>
        </CardHeader>
        <CardBody className="space-y-[16px] p-[16px]">
          <div className="grid gap-[16px] md:grid-cols-2">
            <div className="min-w-0">
              <label htmlFor="contact-company-name" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                Company Name
              </label>
              <Input
                id="contact-company-name"
                type="text"
                value={contactInfo.companyName}
                onChange={(e) => setContactInfo({ ...contactInfo, companyName: e.target.value })}
                placeholder="PosPay System"
                className={FIELD_CLASS}
              />
            </div>
            <div className="min-w-0">
              <label htmlFor="contact-email" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                Email
              </label>
              <Input
                id="contact-email"
                type="email"
                value={contactInfo.email}
                onChange={(e) => setContactInfo({ ...contactInfo, email: e.target.value })}
                placeholder="support@example.com"
                className={FIELD_CLASS}
              />
            </div>
            <div className="min-w-0">
              <label htmlFor="contact-phone" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                Phone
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
                WhatsApp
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
                Address
              </label>
              <Input
                id="contact-address"
                type="text"
                value={contactInfo.address}
                onChange={(e) => setContactInfo({ ...contactInfo, address: e.target.value })}
                placeholder="Kuwait City, Kuwait"
                className={FIELD_CLASS}
              />
            </div>
            <div className="min-w-0">
              <label htmlFor="contact-business-hours" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                Business Hours
              </label>
              <Input
                id="contact-business-hours"
                type="text"
                value={contactInfo.businessHours}
                onChange={(e) => setContactInfo({ ...contactInfo, businessHours: e.target.value })}
                placeholder="Sun-Thu 9:00 AM - 6:00 PM (AST)"
                className={FIELD_CLASS}
              />
            </div>
          </div>
          <div className="pt-[16px]">
            <Button
              onClick={() => { void saveSetting('contact_info', contactInfo, 'Public contact information') }}
              disabled={saving === 'contact_info'}
              data-variant="primary"
              className={BUTTON_CLASS}
            >
              {saving === 'contact_info' ? (
                <Loader2 aria-hidden="true" className="size-4 animate-spin" />
              ) : (
                <Save aria-hidden="true" className="size-4" />
              )}
              Save Contact Info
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
              Seasonal Offer / Promotion
            </h2>
            <p className="mt-[4px] text-pp-sm text-pp-fg-muted">
              Display a promotional banner on landing and pricing pages
            </p>
          </div>
        </CardHeader>
        <CardBody className="space-y-[16px] p-[16px]">
          <label
            htmlFor="seasonal-enabled"
            className="flex min-h-[44px] items-center gap-[8px] text-pp-sm font-medium text-pp-fg xl:min-h-0"
          >
            <input
              type="checkbox"
              id="seasonal-enabled"
              checked={seasonalOffer.enabled}
              onChange={(e) => setSeasonalOffer({ ...seasonalOffer, enabled: e.target.checked })}
              className={CHECKBOX_CLASS}
            />
            Enable seasonal offer
          </label>
          {seasonalOffer.enabled && (
            <>
              <div className="grid gap-[16px] md:grid-cols-2">
                <div className="min-w-0">
                  <label htmlFor="seasonal-title" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                    Title
                  </label>
                  <Input
                    id="seasonal-title"
                    type="text"
                    value={seasonalOffer.title}
                    onChange={(e) => setSeasonalOffer({ ...seasonalOffer, title: e.target.value })}
                    placeholder="New Year Special!"
                    className={FIELD_CLASS}
                  />
                </div>
                <div className="min-w-0">
                  <label htmlFor="seasonal-badge-text" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                    Badge Text
                  </label>
                  <Input
                    id="seasonal-badge-text"
                    type="text"
                    value={seasonalOffer.badgeText}
                    onChange={(e) => setSeasonalOffer({ ...seasonalOffer, badgeText: e.target.value })}
                    placeholder="LIMITED TIME"
                    className={FIELD_CLASS}
                  />
                </div>
                <div className="min-w-0">
                  <label htmlFor="seasonal-discount-percent" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                    Discount %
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
                    Valid Until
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
                  Description
                </label>
                <Textarea
                  id="seasonal-description"
                  value={seasonalOffer.description}
                  onChange={(e) => setSeasonalOffer({ ...seasonalOffer, description: e.target.value })}
                  rows={2}
                  placeholder="Get started with our special pricing..."
                  className={FIELD_CLASS}
                />
              </div>
              <div className="flex flex-wrap items-center gap-[24px]">
                <label
                  htmlFor="seasonal-show-on-landing"
                  className="flex min-h-[44px] items-center gap-[8px] text-pp-sm text-pp-fg xl:min-h-0"
                >
                  <input
                    id="seasonal-show-on-landing"
                    type="checkbox"
                    checked={seasonalOffer.showOnLanding}
                    onChange={(e) => setSeasonalOffer({ ...seasonalOffer, showOnLanding: e.target.checked })}
                    className={CHECKBOX_CLASS}
                  />
                  Show on landing page
                </label>
                <label
                  htmlFor="seasonal-show-on-pricing"
                  className="flex min-h-[44px] items-center gap-[8px] text-pp-sm text-pp-fg xl:min-h-0"
                >
                  <input
                    id="seasonal-show-on-pricing"
                    type="checkbox"
                    checked={seasonalOffer.showOnPricing}
                    onChange={(e) => setSeasonalOffer({ ...seasonalOffer, showOnPricing: e.target.checked })}
                    className={CHECKBOX_CLASS}
                  />
                  Show on pricing page
                </label>
              </div>
            </>
          )}
          <div className="pt-[16px]">
            <Button
              onClick={() => { void saveSetting('seasonal_offer', seasonalOffer, 'Seasonal promotional offer') }}
              disabled={saving === 'seasonal_offer'}
              data-variant="primary"
              className={BUTTON_CLASS}
            >
              {saving === 'seasonal_offer' ? (
                <Loader2 aria-hidden="true" className="size-4 animate-spin" />
              ) : (
                <Save aria-hidden="true" className="size-4" />
              )}
              Save Seasonal Offer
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
            aria-label="Close notification"
            data-variant="ghost"
            data-size="sm"
            className={cn('size-[44px] xl:size-[28px]', 'ms-2 opacity-60 hover:opacity-100')}
          >
            <X aria-hidden="true" className="size-3.5" />
          </Button>
        </div>
      )}

      {/* Page header */}
      <div>
        <h1 className="flex items-center gap-[8px] text-pp-2xl font-semibold text-pp-fg">
          <Settings aria-hidden="true" className="size-6" />
          System Settings
        </h1>
        <p className="mt-[4px] text-pp-sm text-pp-fg-muted">Configure global system settings</p>
      </div>

      {/* Tab bar */}
      <PageTabs
        ariaLabel="Settings sections"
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
