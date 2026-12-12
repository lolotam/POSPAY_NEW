'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Check, ChevronDown, Globe } from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { Label } from '@ui-sdk/react/label'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select'
import { gccCountries } from '@/lib/utils/countries'
import { touchCheckboxDark, touchCheckboxMarkDark } from '@/components/ui/touch-target'
import { LegalModal } from './LegalModal'

interface StepCountryProps {
  country: string
  tosAccepted: boolean
  onCountryChange: (country: string) => void
  onTosChange: (accepted: boolean) => void
  onNext: () => void
}

export function StepCountry({ country, tosAccepted, onCountryChange, onTosChange, onNext }: StepCountryProps) {
  const t = useTranslations('auth')
  const canContinue = country && tosAccepted
  // The dialog keeps the type it was opened with until it closes, so the title does
  // not flip back to the terms while the exit animation runs.
  const [legalModal, setLegalModal] = useState<'terms' | 'privacy' | null>(null)
  const [legalType, setLegalType] = useState<'terms' | 'privacy'>('terms')

  const openLegal = (type: 'terms' | 'privacy') => {
    setLegalType(type)
    setLegalModal(type)
  }

  return (
    <div>
      <div className="text-center mb-6">
        <h2 className="text-2xl font-extrabold text-white">{t('register.country.title')}</h2>
        <p className="text-zinc-500 mt-1">{t('register.country.subtitle')}</p>
      </div>

      <div className="space-y-5">
        <div>
          <Label htmlFor="country" className="block text-sm font-medium text-zinc-300 mb-1.5">
            {t('register.country.label')}
          </Label>
          <div className="relative">
            <Globe className="absolute start-3 top-1/2 -translate-y-1/2 text-zinc-500 pointer-events-none z-10" size={18} />
            <Select
              value={country || null}
              onValueChange={(value) => onCountryChange((value as string | null) ?? '')}
            >
              <SelectTrigger
                id="country"
                className="w-full min-w-0 h-auto min-h-[44px] xl:min-h-0 ps-10 pe-4 py-3 bg-white/5 border border-white/10 rounded-md text-sm text-white transition-all focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500"
              >
                <SelectValue placeholder={t('register.country.placeholder')} />
                <ChevronDown className="w-4 h-4 shrink-0 text-zinc-500" aria-hidden="true" />
              </SelectTrigger>
              <SelectContent className="bg-zinc-900 border border-white/10 text-zinc-200 rounded-md shadow-2xl">
                {gccCountries.map((c) => (
                  <SelectItem
                    key={c.code}
                    value={c.code}
                    label={c.name}
                    className="text-sm text-zinc-200 data-highlighted:bg-white/10 data-selected:text-emerald-400"
                  >
                    {c.name}
                    <SelectItemIndicator>
                      <Check className="w-4 h-4" aria-hidden="true" />
                    </SelectItemIndicator>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="flex items-start gap-3">
          <Checkbox
            id="tos-checkbox"
            checked={tosAccepted}
            onCheckedChange={(checked) => onTosChange(checked === true)}
            className={`relative mt-1 ${touchCheckboxDark}`}
          >
            <CheckboxIndicator className={touchCheckboxMarkDark}>
              <Check className="w-3 h-3" aria-hidden="true" />
            </CheckboxIndicator>
          </Checkbox>
          <Label htmlFor="tos-checkbox" className="text-sm text-zinc-400 cursor-pointer select-none">
            {t('register.country.consentPrefix')}{' '}
            <span
              role="button"
              tabIndex={0}
              onClick={(e) => { e.preventDefault(); openLegal('terms') }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); openLegal('terms') } }}
              className="inline-flex items-center min-h-[44px] xl:min-h-0 text-emerald-400 hover:underline font-medium cursor-pointer"
            >
              {t('register.country.termsLink')}
            </span>
            {' '}{t('register.country.consentMiddle')}{' '}
            <span
              role="button"
              tabIndex={0}
              onClick={(e) => { e.preventDefault(); openLegal('privacy') }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); openLegal('privacy') } }}
              className="inline-flex items-center min-h-[44px] xl:min-h-0 text-emerald-400 hover:underline font-medium cursor-pointer"
            >
              {t('register.country.privacyLink')}
            </span>
          </Label>
        </div>
      </div>

      <Button
        type="button"
        onClick={onNext}
        disabled={!canContinue}
        className="w-full h-auto min-h-[44px] xl:min-h-0 py-3 px-4 mt-6 border-0 bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-700 hover:to-emerald-600 text-white font-semibold rounded-md transition-all shadow-lg shadow-emerald-600/25 hover:shadow-emerald-600/40 flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
      >
        {t('register.country.continue')}
      </Button>

      <LegalModal
        isOpen={legalModal !== null}
        onClose={() => setLegalModal(null)}
        type={legalType}
      />
    </div>
  )
}
