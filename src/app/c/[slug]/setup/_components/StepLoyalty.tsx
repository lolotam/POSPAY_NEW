'use client'

import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { Gift, Star, ChevronDown, ChevronUp } from 'lucide-react'
import type { SetupWizardData } from '@/lib/setup/create-seed-data'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

interface StepLoyaltyProps {
  data: SetupWizardData
  companyName: string
  currency: string
  onChange: (updates: Partial<SetupWizardData>) => void
  onNext: () => void
  onBack: () => void
}

const DEFAULT_TIERS = [
  { name: 'Bronze', label: 'stepLoyalty.bronze' as const, minPoints: 0, earnRate: 1.0, redeemRate: 1.0 },
  { name: 'Silver', label: 'stepLoyalty.silver' as const, minPoints: 500, earnRate: 1.25, redeemRate: 1.1 },
  { name: 'Gold', label: 'stepLoyalty.gold' as const, minPoints: 2000, earnRate: 1.5, redeemRate: 1.25 },
  { name: 'Platinum', label: 'stepLoyalty.platinum' as const, minPoints: 5000, earnRate: 2.0, redeemRate: 1.5 },
]

const TIER_COLORS: Record<string, string> = {
  Bronze: 'text-pp-warning bg-pp-warning-soft border-pp-warning',
  Silver: 'text-pp-fg-soft bg-pp-surface-2 border-pp-border',
  Gold: 'text-pp-accent-soft-fg bg-pp-accent-soft border-pp-accent',
  Platinum: 'text-pp-info bg-pp-info-soft border-pp-info',
}

export function StepLoyalty({ data, companyName, currency, onChange, onNext, onBack }: StepLoyaltyProps) {
  const t = useTranslations('onboarding')
  const enabled = data.enableLoyalty || false
  const [showTiers, setShowTiers] = useState(false)

  const programName = data.loyaltyProgramName || t('stepLoyalty.defaultName', { name: companyName || t('stepLoyalty.businessFallback') })
  const collectionFactor = data.loyaltyCollectionFactor ?? 1
  const conversionFactor = data.loyaltyConversionFactor ?? 0.01
  const minRedemption = data.loyaltyMinRedemption ?? 100
  const pointsExpire = data.loyaltyExpire || false
  const expiryDays = data.loyaltyExpiryDays ?? 365

  return (
    <div>
      {/* ==================== Enable Toggle ==================== */}
      <div className="mb-8">
        <div className="mb-6">
          <h2 className="text-xl font-bold text-pp-fg flex items-center gap-2">
            <Gift size={24} className="text-pp-primary" />
            {t('stepLoyalty.title')}
          </h2>
          <p className="text-pp-fg-muted mt-1">
            {t('stepLoyalty.description')}
          </p>
        </div>

        <label className="min-h-[44px] xl:min-h-0 flex items-center gap-3 p-4 border border-pp-border rounded cursor-pointer hover:bg-pp-surface-2 transition-colors">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => onChange({ enableLoyalty: e.target.checked })}
            className="w-5 h-5 rounded border-pp-border text-pp-primary focus:ring-pp-ring"
          />
          <div>
            <p className="font-medium text-pp-fg">{t('stepLoyalty.enable')}</p>
            <p className="text-sm text-pp-fg-muted">
              {t('stepLoyalty.enableHint')}
            </p>
          </div>
        </label>
      </div>

      {/* ==================== Configuration (shown when enabled) ==================== */}
      {enabled && (
        <>
          <div className="mb-8 space-y-4">
            {/* Program Name */}
            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                {t('stepLoyalty.programName')}
              </label>
              <Input
                type="text"
                value={programName}
                onChange={(e) => onChange({ loyaltyProgramName: e.target.value })}
                placeholder={t('stepLoyalty.nameExample')}
              />
            </div>

            {/* Points Configuration */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  {t('stepLoyalty.pointsPerAmount', { currency })}
                </label>
                <Input
                  type="number"
                  value={collectionFactor}
                  onChange={(e) => onChange({ loyaltyCollectionFactor: parseFloat(e.target.value) || 0 })}
                  min="0.01"
                  step="0.1"
                />
                <p className="text-xs text-pp-fg-muted mt-1">{t('stepLoyalty.earnExample', { currency })}</p>
              </div>

              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  {t('stepLoyalty.amountPerPoint', { currency })}
                </label>
                <Input
                  type="number"
                  value={conversionFactor}
                  onChange={(e) => onChange({ loyaltyConversionFactor: parseFloat(e.target.value) || 0 })}
                  min="0.001"
                  step="0.01"
                />
                <p className="text-xs text-pp-fg-muted mt-1">{t('stepLoyalty.redeemExample', { currency })}</p>
              </div>

              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  {t('stepLoyalty.minPoints')}
                </label>
                <Input
                  type="number"
                  value={minRedemption}
                  onChange={(e) => onChange({ loyaltyMinRedemption: parseInt(e.target.value) || 0 })}
                  min="1"
                  step="10"
                />
              </div>
            </div>

            {/* Points Expiry */}
            <div className="flex flex-wrap items-center gap-4 p-3 border border-pp-border rounded">
              <label className="min-h-[44px] xl:min-h-0 flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={pointsExpire}
                  onChange={(e) => onChange({ loyaltyExpire: e.target.checked })}
                  className="w-4 h-4 rounded border-pp-border text-pp-primary focus:ring-pp-ring"
                />
                <span className="text-sm font-medium text-pp-fg-soft">{t('stepLoyalty.expiration')}</span>
              </label>
              {pointsExpire && (
                <div className="flex items-center gap-2">
                  <Input
                    type="number"
                    value={expiryDays}
                    onChange={(e) => onChange({ loyaltyExpiryDays: parseInt(e.target.value) || 365 })}
                    min="30"
                    max="3650"
                    className="w-24"
                  />
                  <span className="text-sm text-pp-fg-muted">{t('stepLoyalty.days')}</span>
                </div>
              )}
            </div>
          </div>

          {/* ==================== Tier Preview ==================== */}
          <div className="mb-8 pt-6 border-t border-pp-border">
            <button
              type="button"
              onClick={() => setShowTiers(!showTiers)}
              className="min-h-[44px] xl:min-h-0 flex items-center gap-2 text-sm font-medium text-pp-fg-soft hover:text-pp-primary transition-colors mb-4"
            >
              <Star size={18} className="text-pp-primary" />
              {t('stepLoyalty.tiers')}
              {showTiers ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </button>

            {showTiers && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {DEFAULT_TIERS.map((tier) => (
                  <div
                    key={tier.name}
                    className={`p-3 rounded border ${TIER_COLORS[tier.name] || 'border-pp-border'}`}
                  >
                    <p className="font-semibold text-sm mb-2">{t(tier.label)}</p>
                    <div className="space-y-1 text-xs">
                      <p>{t('stepLoyalty.tierMinimum', { points: tier.minPoints })}</p>
                      <p>{t('stepLoyalty.tierEarnRate', { rate: tier.earnRate })}</p>
                      <p>{t('stepLoyalty.tierRedeemRate', { rate: tier.redeemRate })}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {!showTiers && (
              <p className="text-xs text-pp-fg-muted">
                {t('stepLoyalty.tiersHint')}
              </p>
            )}
          </div>
        </>
      )}

      {/* ==================== Navigation Buttons ==================== */}
      <div className="mt-8 flex flex-wrap justify-between gap-3">
        <Button
          type="button"
          variant="outline"
          onClick={onBack}
          className="h-auto min-h-[44px] xl:min-h-0 px-6 py-2.5 font-medium"
        >
          {t('wizard.back')}
        </Button>
        <Button
          type="button"
          onClick={onNext}
          className="h-auto min-h-[44px] xl:min-h-0 px-6 py-2.5 font-medium"
        >
          {t('wizard.continue')}
        </Button>
      </div>
    </div>
  )
}
