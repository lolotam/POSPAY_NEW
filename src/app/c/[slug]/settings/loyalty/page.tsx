'use client'
import { useFormatting } from '@/hooks/useFormatting'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState, useEffect, useCallback } from 'react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { touchBox } from '@/components/ui/touch-target'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import { Check, ChevronLeft, Loader2, Save, Star } from 'lucide-react'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { hierarchyStyles } from '@/components/settings/hierarchy-shared'
import { toast } from '@/components/ui/toast'
import { useRealtimeData } from '@/hooks/useRealtimeData'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'
import { useErrorDisplay } from '@/lib/errors/adapter'
import { cn } from '@/lib/utils'

interface LoyaltyTier {
  name: string
  tier: string
  minPoints: number
  earnRate: number
  redeemRate: number
  isActive: boolean
}

const DEFAULT_TIERS: LoyaltyTier[] = [
  { name: 'Bronze', tier: 'bronze', minPoints: 0, earnRate: 1, redeemRate: 1, isActive: true },
  { name: 'Silver', tier: 'silver', minPoints: 500, earnRate: 1.25, redeemRate: 1.1, isActive: true },
  { name: 'Gold', tier: 'gold', minPoints: 2000, earnRate: 1.5, redeemRate: 1.25, isActive: true },
  { name: 'Platinum', tier: 'platinum', minPoints: 5000, earnRate: 2, redeemRate: 1.5, isActive: true },
]

/**
 * The sentence of a failed request. The routes of this screen keep their
 * legacy bodies, so the adapter reads the outcome of the body and the page
 * never shows the English sentence of the server.
 */
function useApiError() {
  const { describe, describeStatus, describeNetwork } = useErrorDisplay()

  const messageFor = useCallback(
    (body: unknown, status: number): string => {
      const descriptor = resolveErrorDescriptor(body)
      return descriptor ? describe(descriptor) : describeStatus(status)
    },
    [describe, describeStatus],
  )

  return { messageFor, describeNetwork }
}

function LoyaltySettingsPageInner() {
  const formatting = useFormatting()
  const t = useTranslations('settings')
  const { messageFor, describeNetwork } = useApiError()

  const { tenantSlug } = useCompany()
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [, setProgramId] = useState<string | null>(null)

  // Program settings
  const [name, setName] = useState('Loyalty Rewards')
  const [collectionFactor, setCollectionFactor] = useState('1')
  const [conversionFactor, setConversionFactor] = useState('0.01')
  const [minRedemptionPoints, setMinRedemptionPoints] = useState('100')
  const [pointsExpire, setPointsExpire] = useState(false)
  const [expiryDays, setExpiryDays] = useState('365')

  // Tiers
  const [tiers, setTiers] = useState<LoyaltyTier[]>(DEFAULT_TIERS)

  const fetchProgram = useCallback(async () => {
    try {
      const res = await fetch('/api/loyalty-programs')
      if (res.ok) {
        const data = await res.json()
        if (data && data.id) {
          setProgramId(data.id)
          setName(data.name || 'Loyalty Rewards')
          setCollectionFactor(data.collectionFactor || '1')
          setConversionFactor(data.conversionFactor || '0.01')
          setMinRedemptionPoints(String(data.minRedemptionPoints || 100))
          setPointsExpire(data.pointsExpire || false)
          setExpiryDays(String(data.expiryDays || 365))
          if (data.tiers && data.tiers.length > 0) {
            setTiers(data.tiers.map((t: LoyaltyTier & { id?: string }) => ({
              name: t.name,
              tier: t.tier,
              minPoints: t.minPoints,
              earnRate: parseFloat(String(t.earnRate)),
              redeemRate: parseFloat(String(t.redeemRate)),
              isActive: t.isActive,
            })))
          }
        }
      }
    } catch (error) {
      console.error('Error fetching loyalty program:', error)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchProgram()
  }, [fetchProgram])

  useRealtimeData(fetchProgram, { entityType: 'loyalty-program', refreshOnMount: false })

  async function handleSave() {
    if (!name.trim()) {
      toast.error(t('loyalty.validation.nameRequired'))
      return
    }

    setSaving(true)
    try {
      const res = await fetch('/api/loyalty-programs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          collectionFactor: parseFloat(collectionFactor) || 1,
          conversionFactor: parseFloat(conversionFactor) || 0.01,
          minRedemptionPoints: parseInt(minRedemptionPoints) || 100,
          pointsExpire,
          expiryDays: parseInt(expiryDays) || 365,
          tiers,
        }),
      })

      if (res.ok) {
        const data = await res.json()
        setProgramId(data.id)
        toast.success(t('loyalty.toasts.saved'))
      } else {
        const body = await res.json().catch(() => null)
        toast.error(messageFor(body, res.status))
      }
    } catch (error) {
      console.error('Error saving loyalty program:', error)
      toast.error(describeNetwork())
    } finally {
      setSaving(false)
    }
  }

  function updateTier(index: number, field: keyof LoyaltyTier, value: string | number | boolean) {
    setTiers(tiers.map((t, i) => i === index ? { ...t, [field]: value } : t))
  }

  if (loading) {
    return (
      <div
        className="flex items-center justify-center py-20"
        role="status"
        aria-label={t('loyalty.loading')}
      >
        <Loader2 className="animate-spin text-pp-accent" size={32} aria-hidden="true" />
      </div>
    )
  }

  const exampleTier = tiers[0]
  const exampleRate = exampleTier ? exampleTier.earnRate : 1
  const examplePoints = Math.floor(1000 * (parseFloat(collectionFactor) || 1) * exampleRate)

  return (
    <div className="w-full min-w-0 max-w-4xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <Link
            href={`/c/${tenantSlug}/selling`}
            aria-label={t('loyalty.backToSelling')}
            className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 hover:bg-pp-surface-2 rounded text-pp-fg-soft"
          >
            <ChevronLeft size={20} className="rtl:-scale-x-100" aria-hidden="true" />
          </Link>
          <div className="w-10 h-10 shrink-0 bg-pp-accent-soft rounded-md flex items-center justify-center">
            <Star className="text-pp-accent" size={20} aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h1 className="text-2xl font-bold text-pp-fg">{t('loyalty.title')}</h1>
            <p className="text-pp-fg-muted text-sm">{t('loyalty.subtitle')}</p>
          </div>
        </div>
        <Button
          type="button"
          data-variant="primary"
          pendingAnnouncement=""
          onClick={handleSave}
          disabled={saving}
          className={cn(hierarchyStyles.primaryButton, 'h-auto min-h-[44px] xl:min-h-0 self-end sm:self-auto')}
        >
          {saving ? (
            <Loader2 className="animate-spin" size={18} aria-hidden="true" />
          ) : (
            <Save size={18} aria-hidden="true" />
          )}
          {t('common.save')}
        </Button>
      </div>

      {/* Program Settings */}
      <div className="bg-pp-surface rounded border border-pp-border p-4 sm:p-6 space-y-4">
        <h2 className="text-lg font-semibold text-pp-fg">{t('loyalty.programSettings')}</h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field name="programName" className={hierarchyStyles.field}>
            <FieldLabel className={hierarchyStyles.fieldLabel}>
              {t('loyalty.fields.programName')}
            </FieldLabel>
            <Input
              type="text"
              value={name}
              onValueChange={(value) => setName(value)}
              className={cn(hierarchyStyles.input, 'h-auto min-h-[44px] xl:min-h-0')}
            />
          </Field>
          <Field name="collectionFactor" className={hierarchyStyles.field}>
            <FieldLabel className={hierarchyStyles.fieldLabel}>
              {t('loyalty.fields.collectionFactor')}
              <span className="text-pp-xs text-pp-fg-muted ms-1">
                {t('loyalty.fields.collectionFactorHint')}
              </span>
            </FieldLabel>
            <Input
              type="number"
              step="0.01"
              min="0"
              value={collectionFactor}
              onValueChange={(value) => setCollectionFactor(value)}
              className={cn(hierarchyStyles.input, 'h-auto min-h-[44px] xl:min-h-0')}
            />
          </Field>
          <Field name="conversionFactor" className={hierarchyStyles.field}>
            <FieldLabel className={hierarchyStyles.fieldLabel}>
              {t('loyalty.fields.conversionFactor')}
              <span className="text-pp-xs text-pp-fg-muted ms-1">
                {t('loyalty.fields.conversionFactorHint')}
              </span>
            </FieldLabel>
            <Input
              type="number"
              step="0.001"
              min="0"
              value={conversionFactor}
              onValueChange={(value) => setConversionFactor(value)}
              className={cn(hierarchyStyles.input, 'h-auto min-h-[44px] xl:min-h-0')}
            />
          </Field>
          <Field name="minRedemptionPoints" className={hierarchyStyles.field}>
            <FieldLabel className={hierarchyStyles.fieldLabel}>
              {t('loyalty.fields.minRedemptionPoints')}
            </FieldLabel>
            <Input
              type="number"
              min="1"
              value={minRedemptionPoints}
              onValueChange={(value) => setMinRedemptionPoints(value)}
              className={cn(hierarchyStyles.input, 'h-auto min-h-[44px] xl:min-h-0')}
            />
          </Field>
        </div>

        <div className="flex flex-wrap items-center gap-4 sm:gap-6 pt-2">
          <label className="min-h-[44px] xl:min-h-0 flex items-center gap-2 cursor-pointer">
            <Checkbox
              checked={pointsExpire}
              onCheckedChange={(checked) => setPointsExpire(checked === true)}
              className={hierarchyStyles.checkbox}
            >
              <CheckboxIndicator>
                <Check className="size-3.5" aria-hidden="true" />
              </CheckboxIndicator>
            </Checkbox>
            <span className="text-sm text-pp-fg-soft">{t('loyalty.expiry.pointsExpire')}</span>
          </label>
          {pointsExpire && (
            <div className="flex items-center gap-2">
              <span className="text-sm text-pp-fg-soft">{t('loyalty.expiry.after')}</span>
              <Input
                type="number"
                min="1"
                value={expiryDays}
                onValueChange={(value) => setExpiryDays(value)}
                className={cn(hierarchyStyles.input, 'h-auto min-h-[44px] xl:min-h-0 w-20')}
              />
              <span className="text-sm text-pp-fg-soft">{t('loyalty.expiry.days')}</span>
            </div>
          )}
        </div>
      </div>

      {/* Tiers */}
      <div className="min-w-0 bg-pp-surface rounded border border-pp-border p-4 sm:p-6">
        <h2 className="text-lg font-semibold text-pp-fg mb-4">{t('loyalty.tiers.title')}</h2>
        <div
          role="region"
          aria-label={t('loyalty.tiers.tableCaption')}
          tabIndex={0}
          className={hierarchyStyles.tableContainer}
        >
          <table className="w-full min-w-[720px] border-collapse text-[11px] sm:text-pp-sm">
            <caption className="sr-only">{t('loyalty.tiers.tableCaption')}</caption>
            <thead>
              <tr className="border-b border-pp-border bg-pp-surface-2">
                <th
                  scope="col"
                  className="px-2.5 py-2.5 text-start font-semibold whitespace-nowrap text-pp-fg-muted text-pp-2xs md:text-pp-xs sm:px-4"
                >
                  {t('loyalty.tiers.columns.tier')}
                </th>
                <th
                  scope="col"
                  className="px-2.5 py-2.5 text-start font-semibold whitespace-nowrap text-pp-fg-muted text-pp-2xs md:text-pp-xs sm:px-4"
                >
                  {t('loyalty.tiers.columns.minPoints')}
                </th>
                <th
                  scope="col"
                  className="px-2.5 py-2.5 text-start font-semibold whitespace-nowrap text-pp-fg-muted text-pp-2xs md:text-pp-xs sm:px-4"
                >
                  {t('loyalty.tiers.columns.earnRate')}
                  <span className="text-pp-2xs text-pp-fg-muted block">
                    {t('loyalty.tiers.multiplier')}
                  </span>
                </th>
                <th
                  scope="col"
                  className="px-2.5 py-2.5 text-start font-semibold whitespace-nowrap text-pp-fg-muted text-pp-2xs md:text-pp-xs sm:px-4"
                >
                  {t('loyalty.tiers.columns.redeemRate')}
                  <span className="text-pp-2xs text-pp-fg-muted block">
                    {t('loyalty.tiers.multiplier')}
                  </span>
                </th>
                <th
                  scope="col"
                  className="px-2.5 py-2.5 text-center font-semibold whitespace-nowrap text-pp-fg-muted text-pp-2xs md:text-pp-xs sm:px-4"
                >
                  {t('loyalty.tiers.columns.active')}
                </th>
              </tr>
            </thead>
            <tbody>
              {tiers.map((tier, index) => (
                <tr key={tier.tier} className="border-b border-pp-border last:border-b-0 hover:bg-pp-surface-2">
                  <td className="px-2.5 py-2.5 whitespace-nowrap sm:px-4">
                    <div className="flex items-center gap-2">
                      <Star
                        size={16}
                        aria-hidden="true"
                        className={
                          tier.tier === 'platinum' ? 'text-pp-fg-soft' :
                          tier.tier === 'gold' ? 'text-pp-warning' :
                          tier.tier === 'silver' ? 'text-pp-fg-muted' :
                          'text-pp-accent'
                        }
                      />
                      <span className="font-medium capitalize text-pp-fg">{tier.name}</span>
                    </div>
                  </td>
                  <td className="px-2.5 py-2.5 sm:px-4">
                    <Input
                      type="number"
                      min="0"
                      value={String(tier.minPoints)}
                      onValueChange={(value) => updateTier(index, 'minPoints', parseInt(value) || 0)}
                      className={cn(hierarchyStyles.input, 'h-auto min-h-[44px] xl:min-h-0 w-24')}
                    />
                  </td>
                  <td className="px-2.5 py-2.5 sm:px-4">
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      value={String(tier.earnRate)}
                      onValueChange={(value) => updateTier(index, 'earnRate', parseFloat(value) || 0)}
                      className={cn(hierarchyStyles.input, 'h-auto min-h-[44px] xl:min-h-0 w-20')}
                    />
                  </td>
                  <td className="px-2.5 py-2.5 sm:px-4">
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      value={String(tier.redeemRate)}
                      onValueChange={(value) => updateTier(index, 'redeemRate', parseFloat(value) || 0)}
                      className={cn(hierarchyStyles.input, 'h-auto min-h-[44px] xl:min-h-0 w-20')}
                    />
                  </td>
                  <td className="px-2.5 py-2.5 text-center sm:px-4">
                    <label className={cn('inline-flex cursor-pointer items-center justify-center', touchBox)}>
                      <Checkbox
                        aria-label={`${tier.name} ${t('loyalty.tiers.columns.active')}`}
                        checked={tier.isActive}
                        onCheckedChange={(checked) => updateTier(index, 'isActive', checked === true)}
                        className={hierarchyStyles.checkbox}
                      >
                        <CheckboxIndicator>
                          <Check className="size-3.5" aria-hidden="true" />
                        </CheckboxIndicator>
                      </Checkbox>
                    </label>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="mt-4 p-4 bg-pp-info-soft rounded text-sm text-pp-info space-y-1">
          <p><strong>{t('loyalty.howItWorks.title')}</strong></p>
          <p>{t('loyalty.howItWorks.pointsEarned')}</p>
          <p>{t('loyalty.howItWorks.redemptionValue')}</p>
          <p>
            {t('loyalty.howItWorks.example', {
              rate: formatting.formatQuantity(exampleRate),
              tier: exampleTier ? exampleTier.name : '',
              points: formatting.formatCount(examplePoints),
            })}
          </p>
        </div>
      </div>
    </div>
  )
}

export default function LoyaltySettingsPage() {
  return (
    <CompanyScopeGuard>
      <LoyaltySettingsPageInner />
    </CompanyScopeGuard>
  )
}