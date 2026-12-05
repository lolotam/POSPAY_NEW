'use client'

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
        <h2 className="text-2xl font-bold text-pp-fg">Sales Commissions</h2>
        <p className="text-pp-fg-soft mt-2">
          Configure commission structures for your sales team.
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
              <div className="font-medium">Enable sales commissions</div>
              <div className="text-sm text-pp-fg-muted">
                Allow commission tracking and payments for sales staff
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
                    <h3 className="font-semibold text-pp-fg">Commission Structure</h3>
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
                        <div className="font-medium">Percentage Based</div>
                        <div className="text-sm text-pp-fg-muted">
                          Commission as % of sale value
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
                        <div className="font-medium">Fixed Amount</div>
                        <div className="text-sm text-pp-fg-muted">
                          Fixed commission per sale/unit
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
                        <div className="font-medium">Tiered Structure</div>
                        <div className="text-sm text-pp-fg-muted">
                          Higher rates for higher sales volumes
                        </div>
                      </div>
                    </label>
                  </div>
                </div>

                <div className="bg-pp-surface-2 p-4 rounded border">
                  <div className="flex items-center gap-3 mb-3">
                    <Calculator className="h-5 w-5 text-pp-success" />
                    <h3 className="font-semibold text-pp-fg">Commission Calculation</h3>
                  </div>
                  <select
                    value={calculation}
                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                    onChange={(e) => setCalculation(e.target.value as any)}
                    className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 text-[16px] md:text-sm text-pp-fg border border-pp-border-strong rounded bg-pp-surface focus:outline-none focus:ring-1 focus:ring-pp-ring"
                  >
                    <option value="revenue">Based on Revenue (Gross Sales)</option>
                    <option value="profit">Based on Profit (Margin)</option>
                    <option value="quantity">Based on Quantity Sold</option>
                  </select>
                </div>
              </div>

              <div className="space-y-4">
                <div className="bg-pp-surface-2 p-4 rounded border">
                  <div className="flex items-center gap-3 mb-3">
                    <TrendingUp className="h-5 w-5 text-pp-success" />
                    <h3 className="font-semibold text-pp-fg">Default Commission Rate</h3>
                  </div>
                  <div className="space-y-4">
                    <div>
                      <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                        {structure === 'percentage' ? 'Percentage (%)' : 'Fixed Amount'}
                      </label>
                      <Input
                        type="number"
                        min="0"
                        max={structure === 'percentage' ? '100' : undefined}
                        step="0.1"
                        value={rate}
                        onChange={(e) => setRate(parseFloat(e.target.value) || 0)}
                        placeholder={structure === 'percentage' ? 'e.g., 10' : `e.g., 50 ${currency}`}
                      />
                    </div>
                    {structure === 'percentage' && (
                      <div className="text-sm text-pp-fg-muted">
                        Example: {rate}% of {calculation === 'revenue' ? 'revenue' : calculation === 'profit' ? 'profit' : 'quantity sold'}
                      </div>
                    )}
                  </div>
                </div>

                <div className="bg-pp-surface-2 p-4 rounded border">
                  <div className="flex items-center gap-3 mb-3">
                    <Target className="h-5 w-5 text-pp-danger" />
                    <h3 className="font-semibold text-pp-fg">Commission Notes</h3>
                  </div>
                  <div className="text-sm text-pp-fg-soft space-y-2">
                    <p>• Commissions will be calculated automatically based on sales</p>
                    <p>• You can set different rates for different products or employees</p>
                    <p>• Commission reports will be available in the dashboard</p>
                  </div>
                </div>
              </div>
            </div>
          </>
        )}

        {!enabled && (
          <div className="bg-pp-surface-2 p-6 rounded border text-center">
            <Percent className="h-12 w-12 text-pp-fg-muted mx-auto mb-3" />
            <h3 className="font-medium text-pp-fg mb-2">Commissions Disabled</h3>
            <p className="text-pp-fg-muted">
              You can enable commissions later from the settings page if needed.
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
          Back
        </Button>
        <Button
          type="button"
          onClick={handleNext}
          className="h-auto min-h-[44px] xl:min-h-0 px-6 py-2.5"
        >
          {['retail', 'restaurant', 'supermarket', 'dealership'].includes(businessType)
            ? 'Next: Loyalty Program'
            : 'Next: Notifications'}
        </Button>
      </div>
    </div>
  )
}
