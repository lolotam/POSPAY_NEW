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

// The fields of the register steps read like the fields of the login card:
// translucent surfaces, amber focus, and a 44px touch target below xl.
const inputTriggerClass =
  'w-full min-w-0 h-auto min-h-[44px] xl:min-h-0 ps-11 pe-4 py-3 rounded-xl! border! border-white/35! bg-white/10! text-[16px]! lg:text-sm! text-white! focus:shadow-none! focus:border-amber-300/80! focus-visible:outline-2! focus-visible:outline-offset-0! focus-visible:outline-amber-400! focus-visible:border-amber-300/80! focus-visible:bg-white/15! transition-colors'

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
        <p className="text-slate-200/80 mt-1">{t('register.country.subtitle')}</p>
      </div>

      <div className="space-y-5">
        <div>
          <Label htmlFor="country" className="block text-sm font-medium text-slate-200 mb-1.5">
            {t('register.country.label')}
          </Label>
          <div className="relative">
            <Globe className="absolute start-3.5 top-1/2 -translate-y-1/2 text-slate-200/85 pointer-events-none z-10" size={18} />
            <Select
              value={country || null}
              onValueChange={(value) => onCountryChange((value as string | null) ?? '')}
            >
              <SelectTrigger
                id="country"
                className={inputTriggerClass}
              >
                <SelectValue placeholder={t('register.country.placeholder')} />
                <ChevronDown className="w-4 h-4 shrink-0 text-slate-200/85" aria-hidden="true" />
              </SelectTrigger>
              <SelectContent className="bg-slate-900 border border-white/20 text-slate-200 rounded-xl shadow-2xl">
                {gccCountries.map((c) => (
                  <SelectItem
                    key={c.code}
                    value={c.code}
                    label={c.name}
                    className="text-sm text-slate-200 data-highlighted:bg-white/10 data-selected:text-amber-300"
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
          {/* The shared touch checkbox: the hit area is exactly 44px below xl
              and the small square is drawn inside it, so the visible box stays
              small while the finger lands on the whole control. */}
          <Checkbox
            id="tos-checkbox"
            checked={tosAccepted}
            onCheckedChange={(checked) => onTosChange(checked === true)}
            className={`relative mt-1 ${touchCheckboxDark} before:border-white/35! before:bg-white/10! data-checked:before:border-amber-300! data-checked:before:bg-amber-400! data-checked:text-slate-950! focus-visible:outline-amber-400!`}
          >
            <CheckboxIndicator className={touchCheckboxMarkDark}>
              <Check className="size-3.5" aria-hidden="true" />
            </CheckboxIndicator>
          </Checkbox>
          <Label htmlFor="tos-checkbox" className="text-sm text-slate-200/90 cursor-pointer select-none">
            {t('register.country.consentPrefix')}{' '}
            <span
              role="button"
              tabIndex={0}
              onClick={(e) => { e.preventDefault(); openLegal('terms') }}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openLegal('terms') } }}
              className="inline-flex items-center min-h-[44px] xl:min-h-0 text-amber-300 hover:text-amber-200 font-medium cursor-pointer"
            >
              {t('register.country.termsLink')}
            </span>
            {' '}{t('register.country.consentMiddle')}{' '}
            <span
              role="button"
              tabIndex={0}
              onClick={(e) => { e.preventDefault(); openLegal('privacy') }}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openLegal('privacy') } }}
              className="inline-flex items-center min-h-[44px] xl:min-h-0 text-amber-300 hover:text-amber-200 font-medium cursor-pointer"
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
        className="w-full h-auto min-h-[44px] xl:min-h-0 rounded-xl border-0 bg-gradient-to-r from-amber-500 to-amber-400 hover:from-amber-400 hover:to-amber-300 px-4 py-3 text-base! font-bold text-slate-950 shadow-lg shadow-amber-500/25 focus-visible:outline-2! focus-visible:outline-offset-2! focus-visible:outline-amber-300! flex items-center justify-center gap-2 transition-all disabled:opacity-60 disabled:cursor-not-allowed"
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
