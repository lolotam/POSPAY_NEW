'use client'

import { useState, useEffect, useCallback } from 'react'
import {
  Loader2, Save, CreditCard, Bell, Settings, Zap, Lock, Percent,
  Phone, Sparkles, Plus, Trash2, Tag, Copy, ToggleLeft, X, Check
} from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { Textarea } from '@ui-sdk/react/textarea'
import { Badge } from '@/components/pospay/Badge'
import { Card, CardBody, CardHeader, CardTitle } from '@/components/pospay/Card'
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
  applicableTiers: string[] | null
  minBillingCycle: string | null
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
  applicableTiers: string[]
  minBillingCycle: string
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
  applicableTiers: [],
  minBillingCycle: '',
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

  // PayHere config status
  const [payhereConfigured, setPayhereConfigured] = useState(false)
  const [payhereSandbox, setPayhereSandbox] = useState(false)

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
  const [pricingTiers, setPricingTiers] = useState<{ id: string; name: string }[]>([])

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

      // Fetch PayHere status
      const phRes = await fetch('/api/sys-control/settings?key=payhere_status')
      if (phRes.ok) {
        const data = await phRes.json()
        if (data.value) {
          setPayhereConfigured(data.value.configured)
          setPayhereSandbox(data.value.sandbox)
        }
      }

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
  }, [])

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

  const fetchPricingTiers = useCallback(async () => {
    try {
      const res = await fetch('/api/sys-control/pricing-tiers')
      if (res.ok) {
        const data = await res.json()
        setPricingTiers(data.map((t: { id: string; name: string }) => ({ id: t.id, name: t.name })))
      }
    } catch (error) {
      console.error('Failed to fetch pricing tiers:', error)
    }
  }, [])

  useEffect(() => {
    fetchSettings()
  }, [fetchSettings])

  // Fetch coupons & tiers when Discounts tab is active
  useEffect(() => {
    if (activeTab === 'discounts') {
      fetchCoupons()
      fetchPricingTiers()
    }
  }, [activeTab, fetchCoupons, fetchPricingTiers])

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
          applicableTiers: couponForm.applicableTiers.length > 0 ? couponForm.applicableTiers : null,
          minBillingCycle: couponForm.minBillingCycle || null,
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

  const handleTierCheckbox = (tierId: string, checked: boolean) => {
    setCouponForm(prev => ({
      ...prev,
      applicableTiers: checked
        ? [...prev.applicableTiers, tierId]
        : prev.applicableTiers.filter(id => id !== tierId),
    }))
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
            className={cn(BUTTON_CLASS, 'ms-2 opacity-60 hover:opacity-100')}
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
      />

      {/* ==================== TAB 1: GENERAL ==================== */}
      {activeTab === 'general' && (
        <div className="space-y-8">
          {/* System Announcement */}
          <Card className="p-0">
            <CardHeader className="m-0 border-b border-pp-border px-[16px] py-[12px]">
              <div className="min-w-0">
                <CardTitle className="flex items-center gap-[8px]">
                  <Bell aria-hidden="true" className="size-5" />
                  System Announcement
                </CardTitle>
                <p className="mt-[4px] text-pp-sm text-pp-fg-muted">
                  Display a banner message to all users
                </p>
              </div>
            </CardHeader>
            <CardBody className="space-y-[16px] p-[16px]">
              <div className="flex items-center gap-[12px]">
                <input
                  type="checkbox"
                  id="announcement-enabled"
                  checked={announcement.enabled}
                  onChange={(e) => setAnnouncement({ ...announcement, enabled: e.target.checked })}
                  className={CHECKBOX_CLASS}
                />
                <label htmlFor="announcement-enabled" className="text-pp-sm font-medium text-pp-fg">
                  Enable announcement
                </label>
              </div>
              <div>
                <label htmlFor="announcement-type" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                  Announcement Type
                </label>
                <select
                  id="announcement-type"
                  value={announcement.type}
                  onChange={(e) => setAnnouncement({ ...announcement, type: e.target.value as 'info' | 'warning' | 'error' })}
                  className={NATIVE_FIELD_CLASS}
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
                <CardTitle className="flex items-center gap-[8px]">
                  <CreditCard aria-hidden="true" className="size-5" />
                  Bank Details for Payments
                </CardTitle>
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
                    placeholder="e.g., Commercial Bank of Ceylon"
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
                    placeholder="e.g., Smart POS Solutions (Pvt) Ltd"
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
                    placeholder="e.g., Colombo Main Branch"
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
                    placeholder="e.g., CABORLX"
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

          {/* PayHere Configuration Status */}
          <Card className="p-0">
            <CardHeader className="m-0 border-b border-pp-border px-[16px] py-[12px]">
              <div className="min-w-0">
                <CardTitle className="flex items-center gap-[8px]">
                  <Zap aria-hidden="true" className="size-5" />
                  PayHere Payment Gateway
                </CardTitle>
                <p className="mt-[4px] text-pp-sm text-pp-fg-muted">
                  Status of PayHere payment integration
                </p>
              </div>
            </CardHeader>
            <CardBody className="p-[16px]">
              <div className="flex items-center gap-[12px]">
                <div
                  aria-hidden="true"
                  className={cn(
                    'size-3 rounded-full',
                    payhereConfigured ? 'bg-pp-success' : 'bg-pp-danger',
                  )}
                />
                <span className="font-medium text-pp-fg">
                  {payhereConfigured ? 'PayHere is configured and active' : 'PayHere is not configured'}
                </span>
              </div>
              {!payhereConfigured && (
                <p className="mt-[12px] text-pp-sm text-pp-fg-muted">
                  Set the following environment variables to enable PayHere payments:
                  <code className="mt-[8px] block rounded-pp-md bg-pp-surface-2 p-[12px] font-mono text-pp-xs">
                    PAYHERE_MERCHANT_ID=&quot;...&quot;<br />
                    PAYHERE_MERCHANT_SECRET=&quot;...&quot;<br />
                    PAYHERE_SANDBOX=&quot;true&quot; (for testing)<br />
                    NEXT_PUBLIC_APP_URL=&quot;https://your-app.com&quot;
                  </code>
                </p>
              )}
              {payhereConfigured && (
                <div className="mt-[12px] grid grid-cols-2 gap-[16px] text-pp-sm">
                  <div className="min-w-0">
                    <p className="text-pp-fg-muted">Mode</p>
                    <p className="font-medium text-pp-fg">
                      {payhereSandbox ? 'Sandbox (Testing)' : 'Live (Production)'}
                    </p>
                  </div>
                  <div className="min-w-0">
                    <p className="text-pp-fg-muted">Merchant ID</p>
                    <p className="font-mono font-medium text-pp-fg">***configured***</p>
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
      )}

      {/* ==================== TAB 2: BILLING ==================== */}
      {activeTab === 'billing' && (
        <div className="space-y-8">
          <Card className="p-0">
            <CardHeader className="m-0 border-b border-pp-border px-[16px] py-[12px]">
              <div className="min-w-0">
                <CardTitle className="flex items-center gap-[8px]">
                  <Lock aria-hidden="true" className="size-5" />
                  Billing & Lockout Configuration
                </CardTitle>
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
      )}

      {/* ==================== TAB 3: DISCOUNTS ==================== */}
      {activeTab === 'discounts' && (
        <div className="space-y-8">
          {/* Volume Discount Tiers */}
          <Card className="p-0">
            <CardHeader className="m-0 border-b border-pp-border px-[16px] py-[12px]">
              <div className="min-w-0">
                <CardTitle className="flex items-center gap-[8px]">
                  <Percent aria-hidden="true" className="size-5" />
                  Volume Discount Tiers
                </CardTitle>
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
          <Card className="overflow-x-auto p-0">
            <CardHeader className="m-0 border-b border-pp-border px-[16px] py-[12px]">
              <div className="min-w-0">
                <CardTitle className="flex items-center gap-[8px]">
                  <Tag aria-hidden="true" className="size-5" />
                  Coupon Codes
                </CardTitle>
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
                      className={NATIVE_FIELD_CLASS}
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
                  <div className="min-w-0">
                    <label htmlFor="coupon-min-billing-cycle" className="mb-[4px] block text-pp-sm font-medium text-pp-fg">
                      Min Billing Cycle
                    </label>
                    <select
                      id="coupon-min-billing-cycle"
                      value={couponForm.minBillingCycle}
                      onChange={(e) => setCouponForm({ ...couponForm, minBillingCycle: e.target.value })}
                      className={NATIVE_FIELD_CLASS}
                    >
                      <option value="">Any</option>
                      <option value="monthly">Monthly</option>
                      <option value="annual">Annual</option>
                    </select>
                  </div>
                </div>

                {/* Applicable Tiers checkboxes */}
                {pricingTiers.length > 0 && (
                  <div>
                    <p className="mb-[8px] text-pp-sm font-medium text-pp-fg">
                      Applicable Tiers (leave empty for all)
                    </p>
                    <div className="flex flex-wrap gap-[12px]">
                      {pricingTiers.map(tier => (
                        <label
                          key={tier.id}
                          htmlFor={`coupon-tier-${tier.id}`}
                          className="flex min-h-[44px] items-center gap-[8px] text-pp-sm text-pp-fg xl:min-h-0"
                        >
                          <input
                            id={`coupon-tier-${tier.id}`}
                            type="checkbox"
                            checked={couponForm.applicableTiers.includes(tier.id)}
                            onChange={(e) => handleTierCheckbox(tier.id, e.target.checked)}
                            className={CHECKBOX_CLASS}
                          />
                          {tier.name}
                        </label>
                      ))}
                    </div>
                  </div>
                )}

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
              <table className="w-full border-collapse text-pp-sm">
                <thead>
                  <tr className="bg-pp-surface-2">
                    <th scope="col" className="px-[16px] py-[8px] text-start text-pp-xs font-semibold uppercase text-pp-fg-muted">Code</th>
                    <th scope="col" className="px-[16px] py-[8px] text-start text-pp-xs font-semibold uppercase text-pp-fg-muted">Type</th>
                    <th scope="col" className="px-[16px] py-[8px] text-end text-pp-xs font-semibold uppercase text-pp-fg-muted">Value</th>
                    <th scope="col" className="px-[16px] py-[8px] text-end text-pp-xs font-semibold uppercase text-pp-fg-muted">Max Uses</th>
                    <th scope="col" className="px-[16px] py-[8px] text-end text-pp-xs font-semibold uppercase text-pp-fg-muted">Used</th>
                    <th scope="col" className="px-[16px] py-[8px] text-start text-pp-xs font-semibold uppercase text-pp-fg-muted">Valid Until</th>
                    <th scope="col" className="px-[16px] py-[8px] text-start text-pp-xs font-semibold uppercase text-pp-fg-muted">Active</th>
                    <th scope="col" className="px-[16px] py-[8px] text-end text-pp-xs font-semibold uppercase text-pp-fg-muted">Actions</th>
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
                      <td className="px-[16px] py-[8px] text-pp-sm capitalize text-pp-fg-soft">
                        {coupon.discountType === 'fixed_amount' ? 'Fixed' : 'Percentage'}
                      </td>
                      <td className="px-[16px] py-[8px] text-end text-pp-sm font-medium tabular-nums text-pp-fg">
                        {coupon.discountType === 'percentage'
                          ? `${coupon.discountValue}%`
                          : `$${coupon.discountValue}`
                        }
                      </td>
                      <td className="px-[16px] py-[8px] text-end text-pp-sm tabular-nums text-pp-fg-soft">
                        {coupon.maxUses ?? 'Unlimited'}
                      </td>
                      <td className="px-[16px] py-[8px] text-end text-pp-sm tabular-nums text-pp-fg-soft">
                        {coupon.usedCount}
                      </td>
                      <td className="px-[16px] py-[8px] text-pp-sm whitespace-nowrap text-pp-fg-soft">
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
                        <div className="flex items-center justify-end gap-[4px]">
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
            )}
          </Card>
        </div>
      )}

      {/* ==================== TAB 4: CONTACT & BRANDING ==================== */}
      {activeTab === 'contact' && (
        <div className="space-y-8">
          <Card className="p-0">
            <CardHeader className="m-0 border-b border-pp-border px-[16px] py-[12px]">
              <div className="min-w-0">
                <CardTitle className="flex items-center gap-[8px]">
                  <Phone aria-hidden="true" className="size-5" />
                  Contact Information
                </CardTitle>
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
                    placeholder="Retail Smart ERP"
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
                    placeholder="+94 11 234 5678"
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
                    placeholder="+94 77 123 4567"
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
                    placeholder="Colombo, Sri Lanka"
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
                    placeholder="Mon-Fri 9:00 AM - 6:00 PM (IST)"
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
      )}

      {/* ==================== TAB 5: PROMOTIONS ==================== */}
      {activeTab === 'promotions' && (
        <div className="space-y-8">
          <Card className="p-0">
            <CardHeader className="m-0 border-b border-pp-border px-[16px] py-[12px]">
              <div className="min-w-0">
                <CardTitle className="flex items-center gap-[8px]">
                  <Sparkles aria-hidden="true" className="size-5" />
                  Seasonal Offer / Promotion
                </CardTitle>
                <p className="mt-[4px] text-pp-sm text-pp-fg-muted">
                  Display a promotional banner on landing and pricing pages
                </p>
              </div>
            </CardHeader>
            <CardBody className="space-y-[16px] p-[16px]">
              <div className="flex items-center gap-[12px]">
                <input
                  type="checkbox"
                  id="seasonal-enabled"
                  checked={seasonalOffer.enabled}
                  onChange={(e) => setSeasonalOffer({ ...seasonalOffer, enabled: e.target.checked })}
                  className={CHECKBOX_CLASS}
                />
                <label htmlFor="seasonal-enabled" className="text-pp-sm font-medium text-pp-fg">
                  Enable seasonal offer
                </label>
              </div>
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
      )}
    </div>
  )
}
