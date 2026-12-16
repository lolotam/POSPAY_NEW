'use client'

import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { Banknote, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

interface StepBankAccountsProps {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onChange: (data: any) => void
  onNext: () => void
  onBack: () => void
}

export function StepBankAccounts({ data, onChange, onNext, onBack }: StepBankAccountsProps) {
  const t = useTranslations('onboarding')
  const [errors, setErrors] = useState<Record<string, string>>({})

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    
    // Validate at least one bank account
    if (!data.bankAccounts || data.bankAccounts.length === 0) {
      setErrors({ general: t('stepBankAccounts.accountRequired') })
      return
    }
    
    // Validate each account has a name
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const invalidAccounts = data.bankAccounts.filter((account: any) => !account.accountName?.trim())
    if (invalidAccounts.length > 0) {
      setErrors({ general: t('stepBankAccounts.nameRequired') })
      return
    }
    
    onNext()
  }

  const addBankAccount = () => {
    const newAccount = {
      accountName: '',
      bankName: '',
      accountNumber: '',
      branchCode: '',
      isDefault: !data.bankAccounts || data.bankAccounts.length === 0
    }
    
    const updatedAccounts = [...(data.bankAccounts || []), newAccount]
    onChange({ ...data, bankAccounts: updatedAccounts })
    setErrors({})
  }

  const updateAccount = (index: number, field: string, value: string | boolean) => {
    const updatedAccounts = [...(data.bankAccounts || [])]
    updatedAccounts[index] = { ...updatedAccounts[index], [field]: value }
    
    // If setting as default, ensure only one is default
    if (field === 'isDefault' && value === true) {
      updatedAccounts.forEach((account, i) => {
        if (i !== index) account.isDefault = false
      })
    }
    
    onChange({ ...data, bankAccounts: updatedAccounts })
    setErrors({})
  }

  const removeAccount = (index: number) => {
    const updatedAccounts = [...(data.bankAccounts || [])]
    const wasDefault = updatedAccounts[index].isDefault
    updatedAccounts.splice(index, 1)
    
    // If we removed the default account and there are other accounts, set the first one as default
    if (wasDefault && updatedAccounts.length > 0) {
      updatedAccounts[0].isDefault = true
    }
    
    onChange({ ...data, bankAccounts: updatedAccounts })
  }

  return (
    <div>
      <div className="mb-8">
        <h2 className="text-2xl font-bold text-pp-fg mb-2">{t('stepBankAccounts.title')}</h2>
        <p className="text-pp-fg-soft">
          {t('stepBankAccounts.description')}
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Error message */}
        {errors.general && (
          <div className="p-4 bg-pp-danger-soft border border-pp-danger rounded">
            <p className="text-sm text-pp-danger">{errors.general}</p>
          </div>
        )}

        {/* Add account button */}
        <div className="flex justify-end">
          <Button
            type="button"
            variant="outline"
            onClick={addBankAccount}
            className="h-auto min-h-[44px] xl:min-h-0 gap-2"
          >
            <Plus size={16} />
            {t('stepBankAccounts.add')}
          </Button>
        </div>

        {/* Bank accounts list */}
        {(!data.bankAccounts || data.bankAccounts.length === 0) ? (
          <div className="text-center py-12 border-2 border-dashed border-pp-border rounded">
            <Banknote size={48} className="mx-auto text-pp-fg-muted mb-4" />
            <h3 className="text-lg font-medium text-pp-fg mb-2">{t('stepBankAccounts.empty')}</h3>
            <p className="text-pp-fg-muted mb-4">
              {t('stepBankAccounts.emptyHint')}
            </p>
            <Button
              type="button"
              onClick={addBankAccount}
              className="h-auto min-h-[44px] xl:min-h-0 gap-2"
            >
              <Plus size={16} />
              {t('stepBankAccounts.addFirst')}
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            {data.bankAccounts.map((account: any, index: number) => (
              <div key={index} className="border border-pp-border rounded p-4 bg-pp-surface">
                <div className="flex justify-between items-start mb-4">
                  <div className="flex items-center space-x-2">
                    {account.isDefault && (
                      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-pp-success-soft text-pp-success">
                        {t('stepBankAccounts.default')}
                      </span>
                    )}
                    <h4 className="text-lg font-medium text-pp-fg">
                      {account.accountName || t('stepBankAccounts.numberedAccount', { index: index + 1 })}
                    </h4>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => removeAccount(index)}
                    aria-label={t('stepBankAccounts.remove')}
                    className="h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 text-pp-danger hover:text-pp-danger"
                    disabled={data.bankAccounts.length === 1}
                  >
                    <Trash2 size={18} />
                  </Button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                      {t('stepBankAccounts.name')}
                    </label>
                    <Input
                      type="text"
                      value={account.accountName || ''}
                      onChange={(e) => updateAccount(index, 'accountName', e.target.value)}
                      placeholder={t('stepBankAccounts.nameExample')}
                      required
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                      {t('stepBankAccounts.bankName')}
                    </label>
                    <Input
                      type="text"
                      value={account.bankName || ''}
                      onChange={(e) => updateAccount(index, 'bankName', e.target.value)}
                      placeholder="Bank of America"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                      {t('stepBankAccounts.number')}
                    </label>
                    <Input
                      type="text"
                      value={account.accountNumber || ''}
                      onChange={(e) => updateAccount(index, 'accountNumber', e.target.value)}
                      placeholder="1234567890"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                      {t('stepBankAccounts.branchCode')}
                    </label>
                    <Input
                      type="text"
                      value={account.branchCode || ''}
                      onChange={(e) => updateAccount(index, 'branchCode', e.target.value)}
                      placeholder="1234"
                    />
                  </div>
                </div>

                <div className="mt-4 flex items-center min-h-[44px] xl:min-h-0">
                  <input
                    type="checkbox"
                    id={`default-${index}`}
                    checked={account.isDefault || false}
                    onChange={(e) => updateAccount(index, 'isDefault', e.target.checked)}
                    className="h-4 w-4 text-pp-primary focus:ring-pp-ring border-pp-border rounded"
                  />
                  <label htmlFor={`default-${index}`} className="ms-2 flex items-center min-h-[44px] xl:min-h-0 text-sm text-pp-fg-soft cursor-pointer">
                    {t('stepBankAccounts.setDefault')}
                  </label>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Information box */}
        <div className="bg-pp-info-soft border border-pp-primary rounded-md p-4">
          <h3 className="text-sm font-medium text-pp-info mb-2">{t('stepBankAccounts.information')}</h3>
          <p className="text-sm text-pp-primary">
            {t('stepBankAccounts.informationBody')}
          </p>
        </div>

        {/* Actions */}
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