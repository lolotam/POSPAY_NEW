'use client'

import { useEffect } from 'react'
import { CreditCard, Receipt, Target } from 'lucide-react'
import { defaultPaymentMethods } from '@/lib/setup/seed-data'
import type { SetupWizardData } from '@/lib/setup/create-seed-data'
import { useStepSuggestions } from './useStepSuggestions'
import { AISuggestionChip } from './AISuggestionChip'
import { FormInput, FormField, FormSelect } from '@/components/ui/form-elements'

interface StepPOSProps {
  data: SetupWizardData
  companySlug: string
  businessType: string
  country: string
  countryName: string
  currency: string
  aiEnabled?: boolean
  onChange: (updates: Partial<SetupWizardData>) => void
}

interface POSSuggestion {
  receiptFormat?: string
  receiptNote?: string
  paymentMethods?: string[]
  paymentNote?: string
}

const receiptFormats = [
  { value: '58mm', label: '58mm (Thermal)' },
  { value: '80mm', label: '80mm (Thermal)' },
  { value: 'A4', label: 'A4 (Full page)' },
]

export function StepPOS({ data, companySlug, businessType, country, countryName, currency, aiEnabled, onChange }: StepPOSProps) {
  const { suggestions, loading, dismissed, dismiss } = useStepSuggestions<POSSuggestion>({
    step: 'pos',
    context: { businessType, country, countryName, currency },
    companySlug,
    enabled: aiEnabled,
  })

  // Auto-set warehouse/cost center when data is available but values are undefined
  // This fixes the bug where the dropdown shows a pre-selected value but the
  // underlying data stays undefined unless the user interacts with the dropdown
  useEffect(() => {
    const updates: Partial<SetupWizardData> = {}
    if (!data.posWarehouseName && data.warehouses?.length) {
      updates.posWarehouseName = data.warehouses.find(w => w.isDefault)?.name || data.warehouses[0]?.name
    }
    if (!data.posCostCenter && data.costCenters?.length) {
      updates.posCostCenter = data.defaultCostCenter || data.costCenters.filter(Boolean)[0]
    }
    if (Object.keys(updates).length > 0) onChange(updates)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.warehouses, data.costCenters])

  const togglePaymentMethod = (method: string) => {
    const current = data.paymentMethods
    if (current.includes(method)) {
      if (current.length > 1) {
        onChange({ paymentMethods: current.filter(m => m !== method) })
      }
    } else {
      onChange({ paymentMethods: [...current, method] })
    }
  }

  // Helper to get receipt format label
  const getFormatLabel = (value: string) => {
    return receiptFormats.find(f => f.value === value)?.label || value
  }

  // Check if payment methods match suggestions
  const paymentMethodsMatch = suggestions?.paymentMethods
    && data.paymentMethods.length === suggestions.paymentMethods.length
    && data.paymentMethods.every(m => suggestions.paymentMethods!.includes(m))

  return (
    <div className="space-y-5">
      {/* Step Header */}
      <div>
        <h2 className="text-lg font-bold text-pp-fg tracking-tight">
          POS & Payments
        </h2>
        <p className="text-sm text-pp-fg-muted mt-0.5">
          Configure your point of sale and accepted payment methods.
        </p>
      </div>

      {/* Payment Methods Section */}
      <div className="rounded-xl border border-pp-border bg-pp-surface p-5">
        <div className="flex items-center gap-3 mb-4">
          <div className="flex items-center justify-center w-8 h-8 rounded-lg bg-pp-success-soft">
            <CreditCard size={16} className="text-pp-success" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-pp-fg">Payment Methods</h3>
            <p className="text-[11px] text-pp-fg-muted">Select which payment methods to accept</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {defaultPaymentMethods.map((pm) => (
            <label
              key={pm.method}
              className={`min-h-[44px] xl:min-h-0 flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border cursor-pointer transition-all duration-200 text-sm ${
                data.paymentMethods.includes(pm.method)
                  ? 'border-pp-primary bg-pp-info-soft/80 text-pp-primary shadow-pp-sm'
                  : 'border-pp-border hover:border-pp-border-strong text-pp-fg-soft'
              }`}
            >
              <input
                type="checkbox"
                checked={data.paymentMethods.includes(pm.method)}
                onChange={() => togglePaymentMethod(pm.method)}
                className="rounded border-pp-border text-pp-primary focus:ring-pp-ring"
              />
              <span className="font-medium">{pm.label}</span>
            </label>
          ))}
        </div>
        {!dismissed.has('paymentMethods') && (
          <AISuggestionChip
            label={suggestions?.paymentMethods ? suggestions.paymentMethods.map(m => defaultPaymentMethods.find(p => p.method === m)?.label || m).join(', ') : ''}
            reason={suggestions?.paymentNote}
            loading={loading}
            onApply={() => {
              if (suggestions?.paymentMethods) {
                onChange({ paymentMethods: suggestions.paymentMethods })
              }
            }}
            onDismiss={() => dismiss('paymentMethods')}
            alreadyApplied={!!paymentMethodsMatch}
          />
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Receipt Format Section */}
        <div className="rounded-xl border border-pp-border bg-pp-surface p-5">
          <div className="flex items-center gap-3 mb-4">
            <div className="flex items-center justify-center w-8 h-8 rounded-lg bg-pp-accent-soft">
              <Receipt size={16} className="text-pp-accent" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-pp-fg">Receipt Format</h3>
              <p className="text-[11px] text-pp-fg-muted">Printer paper size</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {receiptFormats.map((fmt) => (
              <label
                key={fmt.value}
                className={`min-h-[44px] xl:min-h-0 flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border cursor-pointer transition-all duration-200 text-sm ${
                  data.receiptFormat === fmt.value
                    ? 'border-pp-primary bg-pp-info-soft/80 text-pp-primary shadow-pp-sm'
                    : 'border-pp-border hover:border-pp-border-strong text-pp-fg-soft'
                }`}
              >
                <input
                  type="radio"
                  name="receiptFormat"
                  checked={data.receiptFormat === fmt.value}
                  onChange={() => onChange({ receiptFormat: fmt.value })}
                  className="text-pp-primary focus:ring-pp-ring"
                />
                <span className="font-medium">{fmt.label}</span>
              </label>
            ))}
          </div>
          {!dismissed.has('receiptFormat') && (
            <AISuggestionChip
              label={suggestions?.receiptFormat ? getFormatLabel(suggestions.receiptFormat) : ''}
              reason={suggestions?.receiptNote}
              loading={loading}
              onApply={() => {
                if (suggestions?.receiptFormat) {
                  onChange({ receiptFormat: suggestions.receiptFormat })
                }
              }}
              onDismiss={() => dismiss('receiptFormat')}
              alreadyApplied={suggestions?.receiptFormat === data.receiptFormat}
            />
          )}
        </div>

        {/* POS Profile Section */}
        <div className="rounded-xl border border-pp-border bg-pp-surface p-5">
          <div className="flex items-center gap-3 mb-4">
            <div className="flex items-center justify-center w-8 h-8 rounded-lg bg-pp-warning-soft">
              <Target size={16} className="text-pp-warning" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-pp-fg">POS Profile</h3>
              <p className="text-[11px] text-pp-fg-muted">Default profile configuration</p>
            </div>
          </div>
          <div className="space-y-3">
            <FormField label="Profile Name">
              <FormInput
                value={data.posProfileName}
                onChange={(e) => onChange({ posProfileName: e.target.value })}
                placeholder="Default POS"
              />
            </FormField>

            {data.warehouses && data.warehouses.length > 0 && (
              <FormField label="Warehouse">
                <FormSelect
                  value={data.posWarehouseName || data.warehouses.find(w => w.isDefault)?.name || data.warehouses[0]?.name || ''}
                  onChange={(e) => onChange({ posWarehouseName: e.target.value })}
                >
                  {data.warehouses.map((wh) => (
                    <option key={wh.name} value={wh.name}>
                      {wh.name}{wh.isDefault ? ' (Default)' : ''}
                    </option>
                  ))}
                </FormSelect>
              </FormField>
            )}

            {data.costCenters && data.costCenters.length > 0 && (
              <FormField label="Cost Center">
                <FormSelect
                  value={data.posCostCenter || data.defaultCostCenter || data.costCenters[0] || ''}
                  onChange={(e) => onChange({ posCostCenter: e.target.value })}
                >
                  {data.costCenters.filter(Boolean).map((cc) => (
                    <option key={cc} value={cc}>
                      {cc}{cc === data.defaultCostCenter ? ' (Default)' : ''}
                    </option>
                  ))}
                </FormSelect>
              </FormField>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
