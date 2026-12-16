'use client'

import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

interface StepFiscalYearProps {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onChange: (data: any) => void
  onNext: () => void
  onBack: () => void
}

export function StepFiscalYear({ data, onChange, onNext, onBack }: StepFiscalYearProps) {
  const t = useTranslations('onboarding')
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    onNext()
  }

  // Get current date for defaults
  const today = new Date()
  const currentYear = today.getFullYear()
  const nextYear = currentYear + 1

  return (
    <div>
      <div className="mb-8">
        <h2 className="text-2xl font-bold text-pp-fg mb-2">{t('stepFiscalYear.title')}</h2>
        <p className="text-pp-fg-soft">
          {t('stepFiscalYear.description')}
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div>
            <label htmlFor="fiscalYearStart" className="block text-sm font-medium text-pp-fg-soft mb-1">
              {t('stepFiscalYear.start')}
            </label>
            <Input
              type="date"
              id="fiscalYearStart"
              value={data.fiscalYearStart || `${currentYear}-01-01`}
              onChange={(e) => onChange({ ...data, fiscalYearStart: e.target.value })}
              required
            />
            <p className="mt-1 text-xs text-pp-fg-muted">
              {t('stepFiscalYear.startHint')}
            </p>
          </div>

          <div>
            <label htmlFor="fiscalYearEnd" className="block text-sm font-medium text-pp-fg-soft mb-1">
              {t('stepFiscalYear.end')}
            </label>
            <Input
              type="date"
              id="fiscalYearEnd"
              value={data.fiscalYearEnd || `${currentYear}-12-31`}
              onChange={(e) => onChange({ ...data, fiscalYearEnd: e.target.value })}
              required
            />
            <p className="mt-1 text-xs text-pp-fg-muted">
              {t('stepFiscalYear.endHint')}
            </p>
          </div>
        </div>

        <div>
          <label htmlFor="fiscalYearName" className="block text-sm font-medium text-pp-fg-soft mb-1">
            {t('stepFiscalYear.name')}
          </label>
          <Input
            type="text"
            id="fiscalYearName"
            value={data.fiscalYearName || `${currentYear}-${nextYear}`}
            onChange={(e) => onChange({ ...data, fiscalYearName: e.target.value })}
            placeholder={t('stepFiscalYear.nameExample', { startYear: currentYear, endYear: nextYear })}
          />
          <p className="mt-1 text-xs text-pp-fg-muted">
            {t('stepFiscalYear.nameHint')}
          </p>
        </div>

        <div className="bg-pp-info-soft border border-pp-primary rounded-md p-4">
          <h3 className="text-sm font-medium text-pp-info mb-2">{t('stepFiscalYear.information')}</h3>
          <p className="text-sm text-pp-primary">
            {t('stepFiscalYear.informationBody')}
          </p>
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
            type="submit"
            className="h-auto min-h-[44px] xl:min-h-0 px-6 py-2.5"
          >
            {t('stepBankAccounts.saveAndContinue')}
          </Button>
        </div>
      </form>
    </div>
  )
}