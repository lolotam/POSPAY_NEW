'use client'

import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'

interface StepChartOfAccountsProps {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onChange: (data: any) => void
  onNext: () => void
  onBack: () => void
}

export function StepChartOfAccounts({ data, onChange, onNext, onBack }: StepChartOfAccountsProps) {
  const t = useTranslations('onboarding')
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    onNext()
  }

  const coaTemplates = [
    { id: 'standard', name: t('stepChartOfAccounts.standard'), description: t('stepChartOfAccounts.standardDescription') },
    { id: 'manufacturing', name: t('stepChartOfAccounts.manufacturing'), description: t('stepChartOfAccounts.manufacturingDescription') },
    { id: 'retail', name: t('stepChartOfAccounts.retail'), description: t('stepChartOfAccounts.retailDescription') },
    { id: 'service', name: t('stepChartOfAccounts.service'), description: t('stepChartOfAccounts.serviceDescription') },
  ]

  return (
    <div>
      <div className="mb-8">
        <h2 className="text-2xl font-bold text-pp-fg mb-2">{t('stepChartOfAccounts.title')}</h2>
        <p className="text-pp-fg-soft">
          {t('stepChartOfAccounts.description')}
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {coaTemplates.map((template) => (
            <label
              key={template.id}
              className={`relative min-h-[44px] xl:min-h-0 flex cursor-pointer rounded border p-4 focus:outline-none ${
                data.coaTemplate === template.id
                  ? 'border-pp-primary bg-pp-info-soft ring-2 ring-pp-ring'
                  : 'border-pp-border bg-pp-surface hover:bg-pp-surface-2'
              }`}
            >
              <input
                type="radio"
                name="coaTemplate"
                value={template.id}
                checked={data.coaTemplate === template.id}
                onChange={(e) => onChange({ ...data, coaTemplate: e.target.value })}
                className="sr-only"
              />
              <div className="flex w-full items-start">
                <div className="flex items-center h-5">
                  <input
                    type="radio"
                    checked={data.coaTemplate === template.id}
                    onChange={() => {}}
                    className="h-4 w-4 text-pp-primary focus:ring-pp-ring border-pp-border"
                  />
                </div>
                <div className="ms-3 text-sm">
                  <span className="font-medium text-pp-fg">{template.name}</span>
                  <p className="text-pp-fg-muted mt-1">{template.description}</p>
                </div>
              </div>
            </label>
          ))}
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