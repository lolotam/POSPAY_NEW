'use client'

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { RetailConfig } from './RetailConfig'
import { RestaurantConfig } from './RestaurantConfig'
import { SupermarketConfig } from './SupermarketConfig'
import { AutoServiceConfig } from './AutoServiceConfig'
import { DealershipConfig } from './DealershipConfig'
import { SalonConfig } from './SalonConfig'
import { useStepSuggestions } from './useStepSuggestions'
import type { SetupWizardData } from '@/lib/setup/create-seed-data'

interface StepBusinessConfigProps {
  data: SetupWizardData
  businessType: string
  companySlug: string
  country: string
  countryName: string
  currency: string
  aiEnabled?: boolean
  onChange: (updates: Partial<SetupWizardData>) => void
}

interface BusinessConfigSuggestion {
  suggestedCategories?: string[]
  numberOfTables?: number
  tableNote?: string
  defaultLaborRate?: number
  laborRateNote?: string
}

/** The business types the setup knows a name for. */
const BUSINESS_TYPE_KEYS = ['retail', 'restaurant', 'supermarket', 'auto_service', 'dealership', 'salon'] as const

type BusinessTypeKey = (typeof BUSINESS_TYPE_KEYS)[number]

/** The key of the name of a business type, or the generic one. */
function businessTypeKeyOf(value: string): BusinessTypeKey | 'generic' {
  return (BUSINESS_TYPE_KEYS as readonly string[]).includes(value)
    ? (value as BusinessTypeKey)
    : 'generic'
}

export function StepBusinessConfig({
  data,
  businessType,
  companySlug,
  country,
  countryName,
  currency,
  aiEnabled,
  onChange,
}: StepBusinessConfigProps) {
  const t = useTranslations('onboarding')
  const { suggestions, loading, dismissed, dismiss } = useStepSuggestions<BusinessConfigSuggestion>({
    step: 'business_config',
    context: { businessType, country, countryName, currency },
    companySlug,
    enabled: aiEnabled,
  })

  const typeLabel = t(`businessTypes.${businessTypeKeyOf(businessType)}`)

  // The category lists offer their defaults in an effect when the step opens. The hint waits for
  // that, so a fresh step never flashes it before the defaults arrive.
  const [defaultsOffered, setDefaultsOffered] = useState(false)
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDefaultsOffered(true)
  }, [])

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-bold text-pp-fg tracking-tight">
          {t('categories.heading', { type: typeLabel })}
        </h2>
        <p className="text-sm text-pp-fg-muted mt-0.5">
          {t('categories.subtitle', { type: typeLabel })}
        </p>
      </div>

      {defaultsOffered && businessType !== 'salon' && (data.selectedCategories ?? []).length === 0 && (
        <p role="note" className="text-sm text-pp-fg-muted">
          {t('categories.emptyHint')}
        </p>
      )}

      {businessType === 'retail' && (
        <RetailConfig
          data={data}
          onChange={onChange}
          suggestions={suggestions}
          suggestionsLoading={loading}
          dismissed={dismissed}
          onDismiss={dismiss}
        />
      )}
      {businessType === 'restaurant' && (
        <RestaurantConfig
          data={data}
          onChange={onChange}
          currency={currency}
          suggestions={suggestions}
          suggestionsLoading={loading}
          dismissed={dismissed}
          onDismiss={dismiss}
        />
      )}
      {businessType === 'supermarket' && (
        <SupermarketConfig
          data={data}
          onChange={onChange}
          suggestions={suggestions}
          suggestionsLoading={loading}
          dismissed={dismissed}
          onDismiss={dismiss}
        />
      )}
      {businessType === 'auto_service' && (
        <AutoServiceConfig
          data={data}
          onChange={onChange}
          currency={currency}
          suggestions={suggestions}
          suggestionsLoading={loading}
          dismissed={dismissed}
          onDismiss={dismiss}
        />
      )}
      {businessType === 'dealership' && (
        <DealershipConfig
          data={data}
          onChange={onChange}
          currency={currency}
          suggestions={suggestions}
          suggestionsLoading={loading}
          dismissed={dismissed}
          onDismiss={dismiss}
        />
      )}
      {businessType === 'salon' && (
        <SalonConfig data={data} onChange={onChange} />
      )}
    </div>
  )
}
