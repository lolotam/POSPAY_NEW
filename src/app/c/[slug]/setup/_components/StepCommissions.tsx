'use client'

import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { Percent, TrendingUp, Calculator, Target } from 'lucide-react'
import type { SetupWizardData } from '@/lib/setup/create-seed-data'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

interface StepCommissionsProps {
  data: SetupWizardData
  companySlug: string
  businessType: string
  country: string
  countryName: string
  currency: string
  companyName: string
  onChange: (updates: Partial<SetupWizardData>) => void
  onNext: () => void
  onBack: () => void
}

export function StepCommissions({
  data,
  companySlug: _companySlug,
  businessType,
  country: _country,
  countryName: _countryName,
  currency,
  companyName: _companyName,
  onChange,
  onNext,
  onBack,
}: StepCommissionsProps) {
  const t = useTranslations('onboarding')
  const [enabled, setEnabled] = useState(data.commissionEnabled || false)
  const [structure, setStructure] = useState(data.commissionStructure || 'percentage')
  const [rate, setRate] = useState(data.defaultCommissionRate || 10)
  const [calculation, setCalculation] = useState(data.commissionCalculation || 'revenue')

  const handleEnabledChange = (checked: boolean) => {
    setEnabled(checked)
    // When enabling commissions, reset fields to defaults if they're undefined
    if (checked) {
      if (!structure) setStructure('percentage')
      if (!rate) setRate(10)
      if (!calculation) setCalculation('revenue')
    }
  }

  const handleNext = () => {
    if (enabled) {
      onChange({
        commissionEnabled: true,
        commissionStructure: structure,
        defaultCommissionRate: rate,
        commissionCalculation: calculation,
      })
    } else {
      // Clear all commission fields when disabled
      onChange({ 
        commissionEnabled: false,
        commissionStructure: undefined,
        defaultCommissionRate: undefined,
        commissionCalculation: undefined,
      })
    }
    onNext()
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold text-pp-fg">{t('stepCommissions.title')}</h2>
        <p className="text-pp-fg-soft mt-2">
          {t('stepCommissions.description')}
        </p>
      </div>

      <div className="space-y-4">
        <div className="bg-pp-surface-2 p-4 rounded border">
          <label className="flex items-center gap-3 min-h-[44px] xl:min-h-0 cursor-pointer">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => handleEnabledChange(e.target.checked)}
              className="h-4 w-4 text-pp-primary"
            />
            <div>
              <div className="font-medium">{t('stepCommissions.enable')}</div>
              <div className="text-sm text-pp-fg-muted">
                {t('stepCommissions.enableHint')}
              </div>
            </div>
          </label>
        </div>

        {enabled && (
          <>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="space-y-4">
                <div className="bg-pp-surface-2 p-4 rounded border">
                  <div className="flex items-center gap-3 mb-3">
                    <Percent className="h-5 w-5 text-pp-primary" />
                    <h3 className="font-semibold text-pp-fg">{t('stepCommissions.structure')}</h3>
                  </div>
                  <div className="space-y-3">
                    <label className="flex items-center gap-3 min-h-[44px] xl:min-h-0 cursor-pointer">
                      <input
                        type="radio"
                        name="structure"
                        value="percentage"
                        checked={structure === 'percentage'}
                        // eslint-disable-next-line @typescript-eslint/no-explicit-any
                        onChange={(e) => setStructure(e.target.value as any)}
                        className="h-4 w-4 text-pp-primary"
                      />
                      <div>
                        <div className="font-medium">{t('stepCommissions.percentageBased')}</div>
                        <div className="text-sm text-pp-fg-muted">
                          {t('stepCommissions.percentageHint')}
                        </div>
                      </div>
                    </label>
                    <label className="flex items-center gap-3 min-h-[44px] xl:min-h-0 cursor-pointer">
                      <input
                        type="radio"
                        name="structure"
                        value="fixed"
                        checked={structure === 'fixed'}
                        // eslint-disable-next-line @typescript-eslint/no-explicit-any
                        onChange={(e) => setStructure(e.target.value as any)}
                        className="h-4 w-4 text-pp-primary"
                      />
                      <div>
                        <div className="font-medium">{t('stepCommissions.fixed')}</div>
                        <div className="text-sm text-pp-fg-muted">
                          {t('stepCommissions.fixedHint')}
                        </div>
                      </div>
                    </label>
                    <label className="flex items-center gap-3 min-h-[44px] xl:min-h-0 cursor-pointer">
                      <input
                        type="radio"
                        name="structure"
                        value="tiered"
                        checked={structure === 'tiered'}
                        // eslint-disable-next-line @typescript-eslint/no-explicit-any
                        onChange={(e) => setStructure(e.target.value as any)}
                        className="h-4 w-4 text-pp-primary"
                      />
                      <div>
                        <div className="font-medium">{t('stepCommissions.tiered')}</div>
                        <div className="text-sm text-pp-fg-muted">
                          {t('stepCommissions.tieredHint')}
                        </div>
                      </div>
                    </label>
                  </div>
                </div>

                <div className="bg-pp-surface-2 p-4 rounded border">
                  <div className="flex items-center gap-3 mb-3">
                    <Calculator className="h-5 w-5 text-pp-success" />
                    <h3 className="font-semibold text-pp-fg">{t('stepCommissions.calculation')}</h3>
                  </div>
                  <select
                    value={calculation}
                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                    onChange={(e) => setCalculation(e.target.value as any)}
                    className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 text-[16px] md:text-sm text-pp-fg border border-pp-border-strong rounded bg-pp-surface focus:outline-none focus:ring-1 focus:ring-pp-ring"
                  >
                    <option value="revenue">{t('stepCommissions.basedOnRevenue')}</option>
                    <option value="profit">{t('stepCommissions.basedOnProfit')}</option>
                    <option value="quantity">{t('stepCommissions.basedOnQuantity')}</option>
                  </select>
                </div>
              </div>

              <div className="space-y-4">
                <div className="bg-pp-surface-2 p-4 rounded border">
                  <div className="flex items-center gap-3 mb-3">
                    <TrendingUp className="h-5 w-5 text-pp-success" />
                    <h3 className="font-semibold text-pp-fg">{t('stepCommissions.defaultRate')}</h3>
                  </div>
                  <div className="space-y-4">
                    <div>
                      <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                        {structure === 'percentage' ? t('stepCommissions.percent') : t('stepCommissions.fixed')}
                      </label>
                      <Input
                        type="number"
                        min="0"
                        max={structure === 'percentage' ? '100' : undefined}
                        step="0.1"
                        value={rate}
                        onChange={(e) => setRate(parseFloat(e.target.value) || 0)}
                        placeholder={structure === 'percentage' ? t('stepCommissions.percentExample') : t('stepCommissions.fixedExample', { currency })}
                      />
                    </div>
                    {structure === 'percentage' && (
                      <div className="text-sm text-pp-fg-muted">
                        {t('stepCommissions.example', { rate, basis: calculation === 'revenue' ? t('stepCommissions.revenue') : calculation === 'profit' ? t('stepCommissions.profit') : t('stepCommissions.quantity') })}
                      </div>
                    )}
                  </div>
                </div>

                <div className="bg-pp-surface-2 p-4 rounded border">
                  <div className="flex items-center gap-3 mb-3">
                    <Target className="h-5 w-5 text-pp-danger" />
                    <h3 className="font-semibold text-pp-fg">{t('stepCommissions.notes')}</h3>
                  </div>
                  <div className="text-sm text-pp-fg-soft space-y-2">
                    <p>{t('stepCommissions.automatic')}</p>
                    <p>{t('stepCommissions.customRates')}</p>
                    <p>{t('stepCommissions.reports')}</p>
                  </div>
                </div>
              </div>
            </div>
          </>
        )}

        {!enabled && (
          <div className="bg-pp-surface-2 p-6 rounded border text-center">
            <Percent className="h-12 w-12 text-pp-fg-muted mx-auto mb-3" />
            <h3 className="font-medium text-pp-fg mb-2">{t('stepCommissions.disabled')}</h3>
            <p className="text-pp-fg-muted">
              {t('stepCommissions.disabledHint')}
            </p>
          </div>
        )}
      </div>

      <div className="flex flex-wrap justify-between gap-3 pt-6 border-t border-pp-border">
        <Button
          type="button"
          variant="outline"
          onClick={onBack}
          className="h-auto min-h-[44px] xl:min-h-0 px-6 py-2.5"
        >
          {t('wizard.back')}
        </Button>
        <Button
          type="button"
          onClick={handleNext}
          className="h-auto min-h-[44px] xl:min-h-0 px-6 py-2.5"
        >
          {['retail', 'restaurant', 'supermarket', 'dealership'].includes(businessType)
            ? t('stepCommissions.nextLoyalty')
            : t('stepCommissions.nextNotifications')}
        </Button>
      </div>
    </div>
  )
}
