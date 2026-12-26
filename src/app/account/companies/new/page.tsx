'use client'

import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { useState, useEffect, useRef, Suspense } from 'react'
import { useTranslations } from 'next-intl'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import {
  ArrowLeft,
  Check,
  Loader2,
  CreditCard,
  Sparkles,
  Globe,
  ChevronDown,
} from 'lucide-react'
import { AIConsentModal } from '@/components/modals'
import { PLATFORM_BILLING_CURRENCY } from '@/lib/money/currencies'
import { gccCountries, dateFormats, timeFormats, getCountryDefaults, DEFAULT_GCC_COUNTRY } from '@/lib/utils/countries'
import { useGeoCountryPreselect, type GeoCountryTouched } from './useGeoCountryPreselect'
import { formatCurrencyWithSymbol } from '@/lib/utils/currency'
import { Button } from '@ui-sdk/react/button'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import { Label } from '@ui-sdk/react/label'
import { Radio, RadioGroup, RadioIndicator } from '@ui-sdk/react/radio'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select'
import { BUSINESS_TYPES } from '@/lib/constants/business-types'

interface Plan {
  priceYearly: string
  currency: string
  fileStorageCapBytes: number
}

function generateParticles() {
  const particles: { angle: number; r: number; size: number; color: string; delay: number; transitionDuration: number }[] = []
  const colors = ['#8b5cf6', '#a78bfa', '#c4b5fd', '#7c3aed', '#6d28d9', '#ddd6fe']
  for (let i = 0; i < 28; i++) {
    const angle = (i / 28) * Math.PI * 2 + (Math.random() - 0.5) * 0.3
    particles.push({
      angle,
      r: 180 + Math.random() * 280,
      size: 4 + Math.random() * 7,
      color: colors[i % colors.length],
      delay: i * 60,
      transitionDuration: 1.6 + Math.random() * 0.8,
    })
  }
  return particles
}

const PARTICLES = generateParticles()

function AIEnabledOverlay({ onComplete }: { onComplete: () => void }) {
  const t = useTranslations('account')
  const [phase, setPhase] = useState<'enter' | 'visible' | 'exit'>('enter')
  const [particleStyles, setParticleStyles] = useState<React.CSSProperties[]>([])

  useEffect(() => {
    // Start particles after a tick so initial position renders first
    const t0 = setTimeout(() => {
      setParticleStyles(PARTICLES.map(p => ({
        transform: `translate(${Math.cos(p.angle) * p.r}px, ${Math.sin(p.angle) * p.r}px) scale(0)`,
        opacity: 0,
      })))
    }, 100)
    const t1 = setTimeout(() => setPhase('visible'), 50)
    const t2 = setTimeout(() => setPhase('exit'), 2800)
    const t3 = setTimeout(onComplete, 3500)
    return () => { clearTimeout(t0); clearTimeout(t1); clearTimeout(t2); clearTimeout(t3) }
  }, [onComplete])

  // Generate keyframes for rings
  const ringKeyframes = `
    @keyframes ai-ring-expand {
      0% { transform: translate(-50%, -50%) scale(0.2); opacity: 0.5; }
      100% { transform: translate(-50%, -50%) scale(3); opacity: 0; }
    }
    @keyframes ai-text-in {
      0% { transform: translate(-50%, -50%) scale(0.7); opacity: 0; }
      100% { transform: translate(-50%, -50%) scale(1); opacity: 1; }
    }
    @keyframes ai-text-out {
      0% { transform: translate(-50%, -50%) scale(1); opacity: 1; }
      100% { transform: translate(-50%, -50%) scale(0.95); opacity: 0; }
    }
  `

  return (
    <div
      className="fixed inset-0 z-[100] pointer-events-none overflow-hidden"
      style={{
        background: phase === 'exit' ? 'transparent' : 'rgba(139, 92, 246, 0.08)',
        backdropFilter: phase === 'exit' ? 'none' : 'blur(1px)',
        transition: 'background 600ms ease, backdrop-filter 600ms ease',
      }}
    >
      <style>{ringKeyframes}</style>

      {/* Expanding rings */}
      {[0, 0.3, 0.6, 0.9].map((delay, i) => (
        <div
          key={`ring-${i}`}
          className="absolute left-1/2 top-1/2 rounded-full"
          style={{
            width: 100,
            height: 100,
            border: `2px solid rgba(139, 92, 246, ${0.35 - i * 0.06})`,
            animation: `ai-ring-expand ${1.8 + i * 0.2}s cubic-bezier(0.25, 0.46, 0.45, 0.94) ${delay}s forwards`,
            transform: 'translate(-50%, -50%) scale(0.2)',
            opacity: 0,
          }}
        />
      ))}

      {/* Sparkle particles */}
      {PARTICLES.map((p, i) => (
        <div
          key={`p-${i}`}
          style={{
            position: 'absolute',
            left: '50%',
            top: '50%',
            width: p.size,
            height: p.size,
            borderRadius: '50%',
            background: p.color,
            boxShadow: `0 0 ${p.size * 3}px ${p.color}, 0 0 ${p.size * 6}px ${p.color}40`,
            transform: 'translate(0, 0) scale(1)',
            opacity: 1,
            transition: `transform ${p.transitionDuration}s cubic-bezier(0.25, 0.46, 0.45, 0.94) ${p.delay}ms, opacity ${1.8}s ease ${p.delay + 800}ms`,
            ...(particleStyles[i] || {}),
          }}
        />
      ))}

      {/* Center content */}
      <div
        className="absolute left-1/2 top-1/2 text-center"
        style={{
          animation: phase === 'exit'
            ? 'ai-text-out 500ms ease-in forwards'
            : 'ai-text-in 600ms cubic-bezier(0.16, 1, 0.3, 1) forwards',
          opacity: 0,
        }}
      >
        <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-pp-accent-soft backdrop-blur-md border border-pp-accent flex items-center justify-center shadow-lg">
          <Sparkles className="w-8 h-8 text-pp-accent animate-pulse" aria-hidden="true" />
        </div>
        <h2 className="mb-1 text-pp-lg font-semibold text-pp-fg">{t('newCompany.aiEnabledTitle')}</h2>
        <p className="text-pp-sm text-pp-fg-muted">{t('newCompany.aiPoweredBy')}</p>
      </div>
    </div>
  )
}

function NewCompanyForm() {
  const moneyLocale = useMoneyLocale()
  const t = useTranslations('account')
  const tUi = useTranslations('ui')
  const tSettings = useTranslations('settings')
  const router = useRouter()
  const searchParams = useSearchParams()
  const typeFromUrl = searchParams.get('type')

  const [hasExistingCompanies, setHasExistingCompanies] = useState<boolean | null>(null)
  const [checkingCompanies, setCheckingCompanies] = useState(true)

  const [plan, setPlan] = useState<Plan | null>(null)

  const [step, setStep] = useState(0)
  const [selectedType, setSelectedType] = useState(typeFromUrl || '')
  const [formData, setFormData] = useState({
    name: '',
    slug: '',
    email: '',
    phone: '',
    address: '',
    country: DEFAULT_GCC_COUNTRY as string,
    dateFormat: getCountryDefaults(DEFAULT_GCC_COUNTRY).dateFormat,
    timeFormat: getCountryDefaults(DEFAULT_GCC_COUNTRY).timeFormat,
  })
  const [aiEnabled, setAiEnabled] = useState(false)
  const [showAIConsent, setShowAIConsent] = useState(false)
  const [showAIAnimation, setShowAIAnimation] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [slugTouched, setSlugTouched] = useState(false)
  const geoTouched = useRef<GeoCountryTouched>({ country: false, dateFormat: false, timeFormat: false })
  const [slugStatus, setSlugStatus] = useState<{ available?: boolean; reason?: string; checking?: boolean } | null>(null)

  useEffect(() => {
    async function checkCompanies() {
      try {
        const [res, prefsRes] = await Promise.all([
          fetch('/api/account/companies'),
          fetch('/api/account/preferences'),
        ])
        if (res.ok) {
          const companies = await res.json()
          const prefs = prefsRes.ok ? await prefsRes.json() : null
          // An account that already used its free trial needs a paid plan, as an additional company does
          const needsPaidPlan =
            companies.length > 0 || (prefs?.trialUsed === true && prefs?.hasUsableCredit !== true)
          setHasExistingCompanies(needsPaidPlan)
          if (!needsPaidPlan) {
            setStep(typeFromUrl ? 2 : 1)
          } else {
            setStep(0)
          }
        }
      } catch (error) {
        console.error('Failed to check companies:', error)
        setHasExistingCompanies(false)
        setStep(typeFromUrl ? 2 : 1)
      } finally {
        setCheckingCompanies(false)
      }
    }
    checkCompanies()
  }, [typeFromUrl])

  // Debounced slug availability check
  useEffect(() => {
    const slug = formData.slug
    if (!slug || slug.length < 3) {
      setSlugStatus(slug ? { available: false, reason: t('newCompany.slugTooShort') } : null)
      return
    }
    if (slug.length > 25) {
      setSlugStatus({ available: false, reason: t('newCompany.slugTooLong') })
      return
    }
    if (slug.startsWith('-') || slug.endsWith('-')) {
      setSlugStatus({ available: false, reason: t('newCompany.slugEdges') })
      return
    }

    setSlugStatus({ checking: true })
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/account/companies/check-slug?slug=${encodeURIComponent(slug)}`)
        if (res.ok) {
          const data = await res.json()
          setSlugStatus(data)
        }
      } catch {
        setSlugStatus(null)
      }
    }, 400)
    return () => clearTimeout(timer)
  }, [formData.slug, t])

  useEffect(() => {
    if (hasExistingCompanies) {
      async function fetchPlan() {
        try {
          const res = await fetch('/api/plan')
          if (res.ok) {
            setPlan(await res.json())
          }
        } catch (error) {
          console.error('Failed to fetch plan:', error)
        }
      }
      fetchPlan()
    }
  }, [hasExistingCompanies])

  useEffect(() => {
    if (typeFromUrl && BUSINESS_TYPES.some((type) => type.value === typeFromUrl)) {
      setSelectedType(typeFromUrl)
      if (!hasExistingCompanies && !checkingCompanies) {
        setStep(2)
      }
    }
  }, [typeFromUrl, hasExistingCompanies, checkingCompanies])

  // Preselect the country from the visitor's location. Only the six GCC countries are
  // offered, so a location outside them keeps the Kuwait default. The answer arrives
  // late, so it applies only while the visitor has touched neither the country nor
  // the date and time formats.
  useGeoCountryPreselect(setFormData, geoTouched)

  const generateSlug = (name: string) => {
    return name
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 25)
  }

  const handleNameChange = (value: string) => {
    setFormData((prev) => ({
      ...prev,
      name: value,
      slug: slugTouched ? prev.slug : generateSlug(value),
    }))
  }

  const handleSlugChange = (value: string) => {
    setSlugTouched(true)
    setFormData((prev) => ({
      ...prev,
      slug: value.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 25),
    }))
  }

  const handleCountryChange = (countryCode: string) => {
    geoTouched.current.country = true
    const defaults = getCountryDefaults(countryCode)
    setFormData((prev) => ({
      ...prev,
      country: countryCode,
      dateFormat: defaults.dateFormat,
      timeFormat: defaults.timeFormat,
    }))
  }

  const handleSubmit = async () => {
    setError('')
    setLoading(true)

    try {
      const payload: Record<string, unknown> = {
        ...formData,
        businessType: selectedType,
        aiEnabled,
      }

      const res = await fetch('/api/account/companies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })

      const data = await res.json()

      if (!res.ok) {
        setError(data.error || t('newCompany.failedToCreate'))
        setLoading(false)
        return
      }

      if (data.isPending) {
        router.push(`/account/payments?pendingCompany=${data.id}`)
        return
      }

      // Redirect to company login page — it will auto-detect the account
      // session and seamlessly transfer the user into the company dashboard.
      // The layout then redirects to setup if setup isn't completed yet.
      if (data.slug) {
        const baseDomain = process.env.NEXT_PUBLIC_BASE_DOMAIN
        // Local dev serves tenant subdomains over plain HTTP on :3000 (same rule as src/app/account/page.tsx).
        const isDev = baseDomain === 'localhost'
        const protocol = isDev ? 'http' : 'https'
        const port = isDev ? ':3000' : ''
        window.location.href = baseDomain
          ? `${protocol}://${data.slug}.${baseDomain}${port}/login`
          : `/c/${data.slug}/login`
      } else {
        router.push('/account')
      }
    } catch {
      setError(t('newCompany.failedToCreateRetry'))
      setLoading(false)
    }
  }

  const selectedTypeInfo = BUSINESS_TYPES.find((type) => type.value === selectedType)

  // Display captions for the API codes. An unknown code keeps its raw value.
  const businessTypeLabels: Record<string, string> = {
    retail: tSettings('businessTypes.retail'),
    restaurant: tSettings('businessTypes.restaurant'),
    supermarket: tSettings('businessTypes.supermarket'),
    auto_service: tSettings('businessTypes.auto_service'),
    dealership: tSettings('businessTypes.dealership'),
    salon: tSettings('businessTypes.salon'),
  }
  const businessTypeDescriptions: Record<string, string> = {
    retail: t('common.businessTypeDescriptions.retail'),
    restaurant: t('common.businessTypeDescriptions.restaurant'),
    supermarket: t('common.businessTypeDescriptions.supermarket'),
    auto_service: t('common.businessTypeDescriptions.auto_service'),
    dealership: t('common.businessTypeDescriptions.dealership'),
    salon: t('common.businessTypeDescriptions.salon'),
  }
  const businessTypeFeatures: Record<string, string[]> = {
    retail: [
      t('common.businessTypeFeatures.posAndSales'),
      t('common.businessTypeFeatures.inventory'),
      t('common.businessTypeFeatures.loyalty'),
      t('common.businessTypeFeatures.purchaseOrders'),
    ],
    restaurant: [
      t('common.businessTypeFeatures.tableManagement'),
      t('common.businessTypeFeatures.kitchenDisplay'),
      t('common.businessTypeFeatures.recipes'),
      t('common.businessTypeFeatures.reservations'),
    ],
    supermarket: [
      t('common.businessTypeFeatures.multiDeptPos'),
      t('common.businessTypeFeatures.barcodeScanning'),
      t('common.businessTypeFeatures.wasteTracking'),
      t('common.businessTypeFeatures.bulkPricing'),
    ],
    auto_service: [
      t('common.businessTypeFeatures.workOrders'),
      t('common.businessTypeFeatures.inspections'),
      t('common.businessTypeFeatures.partsInventory'),
      t('common.businessTypeFeatures.insuranceClaims'),
    ],
    dealership: [
      t('common.businessTypeFeatures.vehicleInventory'),
      t('common.businessTypeFeatures.salesOrders'),
      t('common.businessTypeFeatures.tradeIns'),
      t('common.businessTypeFeatures.financing'),
    ],
    salon: [
      t('common.businessTypeFeatures.serviceCatalog'),
      t('common.businessTypeFeatures.clientRecords'),
      t('common.businessTypeFeatures.posAndVisits'),
      t('common.businessTypeFeatures.staffAndAccounting'),
    ],
  }
  const countryLabels: Record<string, string> = {
    KW: t('newCompany.countries.KW'),
    SA: t('newCompany.countries.SA'),
    AE: t('newCompany.countries.AE'),
    QA: t('newCompany.countries.QA'),
    BH: t('newCompany.countries.BH'),
    OM: t('newCompany.countries.OM'),
  }
  const timeFormatLabels: Record<string, string> = {
    '12h': t('newCompany.timeFormat12h'),
    '24h': t('newCompany.timeFormat24h'),
  }

  if (checkingCompanies) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="w-8 h-8 animate-spin text-pp-fg-muted" aria-hidden="true" />
      </div>
    )
  }

  const stepCircle = (active: boolean) =>
    `w-9 h-9 rounded-md flex items-center justify-center font-semibold text-sm transition-all ${
      active ? 'bg-pp-primary text-pp-primary-fg shadow-sm' : 'bg-pp-surface-2 text-pp-fg-muted'
    }`
  const stepLabel = (active: boolean) =>
    `text-xs sm:text-sm ${active ? 'text-pp-fg font-medium' : 'text-pp-fg-muted'}`
  const stepLine = (done: boolean) =>
    `w-6 sm:w-12 h-0.5 mx-1 sm:mx-3 ${done ? 'bg-pp-primary' : 'bg-pp-border'}`
  const choiceCard = (selected: boolean) =>
    `relative block w-full p-5 min-h-[44px] rounded-md border-2 text-start cursor-pointer transition-all duration-200 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-pp-ring ${
      selected
        ? 'border-pp-primary bg-pp-surface-2'
        : 'border-pp-border bg-pp-surface hover:border-pp-border-strong hover:shadow-md'
    }`

  return (
    <div className="max-w-2xl mx-auto">
      <div className="mb-8">
        <Link
          href="/account"
          className="inline-flex items-center gap-1 min-h-[44px] xl:min-h-0 text-sm text-pp-fg-soft hover:text-pp-fg transition-colors"
        >
          <ArrowLeft className="w-4 h-4 rtl:rotate-180" aria-hidden="true" />
          {t('newCompany.backToDashboard')}
        </Link>
      </div>

      <div className="rounded-pp-lg border border-pp-border bg-pp-surface shadow-pp-xs">
        <div className="border-b border-pp-border px-4 py-4 sm:px-6">
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4">
            <div className="account-icon-box account-icon-box-accent">
              <Sparkles className="size-5" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-pp-2xl font-semibold tracking-tight text-pp-fg">
                {hasExistingCompanies ? t('newCompany.addNewBusiness') : t('newCompany.createNewBusiness')}
              </h1>
              <p className="mt-1 text-pp-sm text-pp-fg-muted">
                {hasExistingCompanies
                  ? t('newCompany.addNewBusinessSubtitle')
                  : t('newCompany.createNewBusinessSubtitle')
                }
              </p>
            </div>
          </div>
        </div>

        <div className="p-4 sm:p-6">
          {/* Progress steps */}
          <nav aria-label={t('newCompany.setupProgress')} className="mb-6 flex flex-wrap items-center justify-center gap-y-2">
            {hasExistingCompanies && (
              <>
                <div className="flex items-center gap-2">
                  <div className={stepCircle(step >= 0)} aria-current={step === 0 ? 'step' : undefined}>
                    {step > 0 ? <Check className="w-4 h-4" aria-hidden="true" /> : '1'}
                  </div>
                  <span className={stepLabel(step >= 0)}>{t('newCompany.steps.plan')}</span>
                </div>
                <div className={stepLine(step > 0)} />
              </>
            )}
            <div className="flex items-center gap-2">
              <div className={stepCircle(step >= 1)} aria-current={step === 1 ? 'step' : undefined}>
                {step > 1 ? <Check className="w-4 h-4" aria-hidden="true" /> : (hasExistingCompanies ? '2' : '1')}
              </div>
              <span className={stepLabel(step >= 1)}>{t('newCompany.steps.type')}</span>
            </div>
            <div className={stepLine(step > 1)} />
            <div className="flex items-center gap-2">
              <div className={stepCircle(step >= 2)} aria-current={step === 2 ? 'step' : undefined}>
                {hasExistingCompanies ? '3' : '2'}
              </div>
              <span className={stepLabel(step >= 2)}>{t('newCompany.steps.details')}</span>
            </div>
          </nav>

          {/* Step 0: The plan */}
          {step === 0 && hasExistingCompanies && (
            <div className="space-y-6" role="region" aria-label={t('newCompany.yourPlanRegion')}>
              <h3 className="font-semibold text-pp-fg text-center text-lg">
                {t('newCompany.yourPlanForNewBusiness')}
              </h3>

              <div className="rounded-pp-md border border-pp-border bg-pp-surface-2 p-4 text-center sm:p-6">
                <div className="text-lg font-semibold text-pp-fg">{t('common.standardPlan')}</div>
                <div className="mt-2 text-pp-3xl font-semibold text-pp-fg account-ledger-num wrap-anywhere">
                  {plan
                    ? formatCurrencyWithSymbol(Number(plan.priceYearly), plan.currency || PLATFORM_BILLING_CURRENCY, moneyLocale)
                    : ''}
                </div>
                <div className="text-sm text-pp-fg-muted">{t('common.perYear')}</div>
                <div className="mt-3 text-sm text-pp-fg-muted">
                  {t('newCompany.planUnlimitedNote')}
                </div>
              </div>

              {!plan && (
                <div className="text-center py-8 text-pp-fg-muted">
                  <Loader2 className="w-6 h-6 animate-spin mx-auto mb-2" aria-hidden="true" />
                  {t('newCompany.loadingPlan')}
                </div>
              )}

              <div className="flex justify-end pt-4">
                <Button data-variant="primary" className="min-h-[44px] xl:min-h-0" onClick={() => setStep(1)}>
                  {t('newCompany.continue')}
                </Button>
              </div>
            </div>
          )}

          {/* Step 1: Select business type */}
          {step === 1 && (
            <div className="space-y-6" role="region" aria-label={t('newCompany.selectBusinessTypeRegion')}>
              {hasExistingCompanies && plan && (
                <div className="flex flex-wrap items-center gap-3 rounded-pp-md border border-pp-border bg-pp-info-soft p-3">
                  <CreditCard className="size-5 shrink-0 text-pp-info" aria-hidden="true" />
                  <span className="text-sm font-medium text-pp-fg">
                    {t('newCompany.standardPlanWithPrice', {
                      price: formatCurrencyWithSymbol(
                        Number(plan.priceYearly),
                        plan.currency || PLATFORM_BILLING_CURRENCY,
                        moneyLocale,
                      ),
                    })}
                  </span>
                  <Button data-variant="ghost" className="ms-auto min-h-[44px] xl:min-h-0" onClick={() => setStep(0)}>
                    {t('newCompany.change')}
                  </Button>
                </div>
              )}

              <h3 className="font-semibold text-pp-fg text-center text-lg">
                {t('newCompany.whatBusinessType')}
              </h3>
              <RadioGroup
                className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4"
                aria-label={t('newCompany.businessTypeGroup')}
                value={selectedType || null}
                onValueChange={(value) => { if (value) setSelectedType(value as typeof selectedType) }}
              >
                {BUSINESS_TYPES.map((type) => {
                  const isSelected = selectedType === type.value
                  return (
                    <Label key={type.value} className={choiceCard(isSelected)}>
                      <Radio value={type.value} className="absolute top-3 end-3">
                        <RadioIndicator />
                      </Radio>
                      <div className={`w-12 h-12 rounded-md flex items-center justify-center mb-3 ${type.color}`}>
                        <type.icon className="w-6 h-6" aria-hidden="true" />
                      </div>
                      <div className={`font-semibold ${isSelected ? 'text-pp-fg' : 'text-pp-fg-soft'}`}>
                        {businessTypeLabels[type.value] ?? type.label}
                      </div>
                      <div className="text-sm text-pp-fg-muted mt-1">
                        {businessTypeDescriptions[type.value] ?? type.description}
                      </div>
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {(businessTypeFeatures[type.value] ?? type.features).map((feature) => (
                          <span key={feature} className="text-xs px-2 py-0.5 bg-pp-surface-3 text-pp-fg-soft rounded-full">
                            {feature}
                          </span>
                        ))}
                      </div>
                    </Label>
                  )
                })}
              </RadioGroup>
              <div className="flex justify-between gap-3 pt-4">
                {hasExistingCompanies && (
                  <Button data-variant="secondary" className="min-h-[44px] xl:min-h-0" onClick={() => setStep(0)}>
                    {tUi('pageHeader.back')}
                  </Button>
                )}
                <Button
                  data-variant="primary"
                  className={`min-h-[44px] xl:min-h-0 ${!hasExistingCompanies ? 'ms-auto' : ''}`}
                  onClick={() => setStep(2)}
                  disabled={!selectedType}
                >
                  {t('newCompany.continue')}
                </Button>
              </div>
            </div>
          )}

          {/* Step 2: Enter details */}
          {step === 2 && (
            <div className="space-y-5" role="region" aria-label={t('newCompany.businessDetailsRegion')}>
              {selectedTypeInfo && (
                <div className="flex flex-wrap items-center gap-3 rounded-pp-md border border-pp-border bg-pp-surface-2 p-3">
                  <div className={`w-10 h-10 rounded-md flex items-center justify-center ${selectedTypeInfo.color}`}>
                    <selectedTypeInfo.icon className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <span className="text-sm font-medium text-pp-fg-soft">
                    {businessTypeLabels[selectedTypeInfo.value] ?? selectedTypeInfo.label}
                  </span>
                  <Button data-variant="ghost" className="ms-auto min-h-[44px] xl:min-h-0" onClick={() => setStep(1)}>
                    {t('newCompany.change')}
                  </Button>
                </div>
              )}

              <h3 className="font-semibold text-pp-fg text-lg">
                {t('newCompany.enterBusinessDetails')}
              </h3>

              {error && (
                <div role="alert" className="p-4 bg-pp-danger-soft border border-pp-danger text-pp-danger rounded-md text-sm">
                  {error}
                </div>
              )}

              <div className="space-y-5">
                <Field name="name">
                  <FieldLabel>{t('newCompany.businessName')} <span className="text-pp-danger" aria-hidden="true">*</span></FieldLabel>
                  <Input
                    id="name"
                    value={formData.name}
                    onChange={(e) => handleNameChange(e.target.value)}
                    placeholder={t('newCompany.businessNamePlaceholder')}
                    className="min-h-[44px] xl:min-h-0"
                    required
                  />
                </Field>

                <Field name="slug" invalid={!!formData.slug && !slugStatus?.checking && slugStatus?.available === false}>
                  <FieldLabel>{t('newCompany.businessCode')} <span className="text-pp-danger" aria-hidden="true">*</span></FieldLabel>
                  <Input
                    id="slug"
                    value={formData.slug}
                    onChange={(e) => handleSlugChange(e.target.value)}
                    placeholder={t('newCompany.businessCodePlaceholder')}
                    className="font-mono min-h-[44px] xl:min-h-0"
                    maxLength={25}
                    dir="ltr"
                    required
                    aria-describedby="slug-status slug-preview"
                  />
                  <FieldDescription>{t('newCompany.businessCodeHint')}</FieldDescription>
                  {formData.slug && (
                    <>
                      <div id="slug-status" className="mt-1.5 flex items-center gap-1.5 text-xs" aria-live="polite">
                        {slugStatus?.checking ? (
                          <span className="text-pp-fg-muted flex items-center gap-1">
                            <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                            {t('newCompany.checkingAvailability')}
                          </span>
                        ) : slugStatus?.available ? (
                          <span className="text-pp-success flex items-center gap-1">
                            <Check className="w-3 h-3" aria-hidden="true" />
                            {t('newCompany.available')}
                          </span>
                        ) : slugStatus?.reason ? (
                          <span className="text-pp-danger">{slugStatus.reason}</span>
                        ) : null}
                        <span className="text-pp-fg-muted ms-auto">{formData.slug.length}/25</span>
                      </div>
                      <div id="slug-preview" className="mt-1 flex items-center gap-1.5 text-xs text-pp-fg-muted">
                        <Globe className="w-3 h-3" aria-hidden="true" />
                        <span className="font-mono" dir="ltr">{formData.slug}.pospay.systems</span>
                      </div>
                    </>
                  )}
                </Field>

                <Field name="email">
                  <FieldLabel>{t('newCompany.businessEmail')} <span className="text-pp-fg-muted font-normal">{tUi('form.optional')}</span></FieldLabel>
                  <Input
                    id="email"
                    type="email"
                    value={formData.email}
                    onChange={(e) => setFormData((prev) => ({ ...prev, email: e.target.value }))}
                    placeholder="contact@mybusiness.com"
                    className="min-h-[44px] xl:min-h-0"
                    dir="ltr"
                  />
                </Field>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Field name="phone">
                    <FieldLabel>{t('newCompany.phone')}</FieldLabel>
                    <Input
                      id="phone"
                      type="tel"
                      value={formData.phone}
                      onChange={(e) => setFormData((prev) => ({ ...prev, phone: e.target.value }))}
                      placeholder="+1 234 567 8900"
                      className="min-h-[44px] xl:min-h-0"
                      dir="ltr"
                    />
                  </Field>
                  <Field name="address">
                    <FieldLabel>{t('newCompany.address')}</FieldLabel>
                    <Input
                      id="address"
                      value={formData.address}
                      onChange={(e) => setFormData((prev) => ({ ...prev, address: e.target.value }))}
                      placeholder={t('newCompany.addressPlaceholder')}
                      className="min-h-[44px] xl:min-h-0"
                    />
                  </Field>
                </div>

                <Field name="country">
                  <FieldLabel>{t('newCompany.country')} <span className="text-pp-danger" aria-hidden="true">*</span></FieldLabel>
                  <Select
                    value={formData.country || null}
                    onValueChange={(value) => handleCountryChange((value as string | null) ?? '')}
                  >
                    <SelectTrigger id="country" aria-required="true" className="min-h-[44px] xl:min-h-0">
                      <SelectValue placeholder={t('newCompany.selectCountry')} />
                      <ChevronDown className="w-4 h-4" aria-hidden="true" />
                    </SelectTrigger>
                    <SelectContent>
                      {gccCountries.map((country) => (
                        <SelectItem key={country.code} value={country.code} label={countryLabels[country.code] ?? country.name}>
                          {countryLabels[country.code] ?? country.name} ({country.currency})
                          <SelectItemIndicator><Check className="w-4 h-4" aria-hidden="true" /></SelectItemIndicator>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Field name="dateFormat">
                    <FieldLabel>{t('newCompany.dateFormat')} <span className="text-pp-danger" aria-hidden="true">*</span></FieldLabel>
                    <Select
                      value={formData.dateFormat || null}
                      onValueChange={(value) => {
                        geoTouched.current.dateFormat = true
                        setFormData((prev) => ({ ...prev, dateFormat: (value as string | null) ?? '' }))
                      }}
                    >
                      <SelectTrigger id="dateFormat" aria-required="true" className="min-h-[44px] xl:min-h-0">
                        <SelectValue placeholder={t('newCompany.selectFormat')} />
                        <ChevronDown className="w-4 h-4" aria-hidden="true" />
                      </SelectTrigger>
                      <SelectContent>
                        {dateFormats.map((format) => (
                          <SelectItem key={format.value} value={format.value} label={format.label}>
                            {format.label}
                            <SelectItemIndicator><Check className="w-4 h-4" aria-hidden="true" /></SelectItemIndicator>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                  <Field name="timeFormat">
                    <FieldLabel>{t('newCompany.timeFormat')} <span className="text-pp-danger" aria-hidden="true">*</span></FieldLabel>
                    <Select
                      value={formData.timeFormat || null}
                      onValueChange={(value) => {
                        geoTouched.current.timeFormat = true
                        setFormData((prev) => ({ ...prev, timeFormat: (value as string | null) ?? '' }))
                      }}
                    >
                      <SelectTrigger id="timeFormat" aria-required="true" className="min-h-[44px] xl:min-h-0">
                        <SelectValue placeholder={t('newCompany.selectFormat')} />
                        <ChevronDown className="w-4 h-4" aria-hidden="true" />
                      </SelectTrigger>
                      <SelectContent>
                        {timeFormats.map((format) => (
                          <SelectItem key={format.value} value={format.value} label={timeFormatLabels[format.value] ?? format.label}>
                            {timeFormatLabels[format.value] ?? format.label}
                            <SelectItemIndicator><Check className="w-4 h-4" aria-hidden="true" /></SelectItemIndicator>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                </div>
              </div>

              {/* AI Features Toggle */}
              <div className={`p-4 rounded-md border transition-all duration-500 ${
                aiEnabled ? 'border-pp-accent bg-pp-accent-soft' : 'border-pp-border bg-pp-surface-2'
              }`}>
                <Field>
                  <div className="flex items-start gap-3">
                    <Checkbox
                      checked={aiEnabled}
                      onCheckedChange={() => {
                        if (!aiEnabled) {
                          setShowAIConsent(true)
                        } else {
                          setAiEnabled(false)
                        }
                      }}
                    >
                      <CheckboxIndicator>
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                      </CheckboxIndicator>
                    </Checkbox>
                    <div>
                      <FieldLabel>{t('newCompany.enableAiFeatures')}</FieldLabel>
                      <FieldDescription>{t('newCompany.enableAiFeaturesDescription')}</FieldDescription>
                    </div>
                  </div>
                </Field>
                {aiEnabled && (
                  <p className="mt-2 ms-7 text-xs text-pp-accent-soft-fg animate-in fade-in slide-in-from-bottom-1 duration-300">
                    {t('newCompany.aiEnabledNote')}
                  </p>
                )}
              </div>

              <AIConsentModal
                isOpen={showAIConsent}
                onClose={() => setShowAIConsent(false)}
                onAgree={() => {
                  setShowAIConsent(false)
                  setAiEnabled(true)
                  setShowAIAnimation(true)
                }}
              />

              <div className="flex flex-col-reverse sm:flex-row sm:justify-between gap-3 pt-4 sm:pt-6">
                <Button data-variant="secondary" className="min-h-[44px] xl:min-h-0" onClick={() => setStep(1)}>
                  {tUi('pageHeader.back')}
                </Button>
                <Button
                  data-variant="primary"
                  className="min-h-[44px] xl:min-h-0 gap-2"
                  onClick={handleSubmit}
                  disabled={loading || !formData.name || !formData.slug || !formData.country || !formData.dateFormat || !formData.timeFormat || !slugStatus?.available}
                >
                  {loading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      {hasExistingCompanies ? t('newCompany.saving') : t('newCompany.creating')}
                    </>
                  ) : (
                    hasExistingCompanies ? t('newCompany.continueToPayment') : t('newCompany.createBusiness')
                  )}
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Info text */}
      <div className="mt-6 text-center text-sm text-pp-fg-muted">
        {hasExistingCompanies ? (
          t('newCompany.redirectNotice')
        ) : (
          <span className="flex items-center justify-center gap-2">
            <Sparkles className="w-4 h-4 text-pp-success" aria-hidden="true" />
            {t('newCompany.firstBusinessFree')}
          </span>
        )}
      </div>

      {/* Fullscreen AI Enabled Animation */}
      {showAIAnimation && <AIEnabledOverlay onComplete={() => setShowAIAnimation(false)} />}
    </div>
  )
}

export default function NewCompanyPage() {
  return (
    <Suspense fallback={
      <div className="flex items-center justify-center py-24">
        <Loader2 className="w-8 h-8 animate-spin text-pp-fg-muted" aria-hidden="true" />
      </div>
    }>
      <NewCompanyForm />
    </Suspense>
  )
}
