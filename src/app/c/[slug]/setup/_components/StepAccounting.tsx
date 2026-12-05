'use client'

import { useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Landmark, Plus, X, Star, Building2, Info, CreditCard } from 'lucide-react'
import type { SetupWizardData, BankAccountInput } from '@/lib/setup/create-seed-data'
import { useStepSuggestions } from './useStepSuggestions'
import { AISuggestionBanner } from './AISuggestionChip'
import { FormInput } from '@/components/ui/form-elements'
import { Button } from '@/components/ui/button'

interface StepAccountingProps {
  data: SetupWizardData
  companySlug: string
  businessType: string
  country: string
  countryName: string
  currency: string
  companyName: string
  aiEnabled?: boolean
  onChange: (updates: Partial<SetupWizardData>) => void
}

const TABS = [
  { id: 'cost-centers', label: 'Cost Centers', icon: Landmark },
  { id: 'bank-accounts', label: 'Bank Accounts', icon: Building2 },
] as const

type TabId = typeof TABS[number]['id']

export function StepAccounting({ data, companySlug, businessType, country, countryName, currency, companyName, aiEnabled, onChange }: StepAccountingProps) {
  const [activeTab, setActiveTab] = useState<TabId>('cost-centers')
  const [visitedTabs, setVisitedTabs] = useState<Set<TabId>>(new Set(['cost-centers']))

  const handleTabClick = (tabId: TabId) => {
    setActiveTab(tabId)
    setVisitedTabs(prev => {
      const next = new Set(prev)
      next.add(tabId)
      return next
    })
  }

  const costCenters = data.costCenters || ['Main']
  const defaultCostCenter = data.defaultCostCenter || costCenters[0] || ''
  const bankAccounts: BankAccountInput[] = data.bankAccounts || []

  const { suggestions, loading, dismissed, dismiss } = useStepSuggestions<{ suggestedCenters: string[] }>({
    step: 'cost_centers',
    context: { businessType, country, countryName, currency, companyName },
    companySlug,
    enabled: aiEnabled,
  })

  // Cost Center Handlers
  const updateCostCenter = (index: number, value: string) => {
    const updated = [...costCenters]
    const oldName = updated[index]
    updated[index] = value
    const updates: Partial<SetupWizardData> = { costCenters: updated }
    if (defaultCostCenter === oldName) {
      updates.defaultCostCenter = value
    }
    onChange(updates)
  }

  const addCostCenter = () => {
    if (costCenters.length >= 10) return
    onChange({ costCenters: [...costCenters, ''] })
  }

  const removeCostCenter = (index: number) => {
    if (costCenters.length <= 1) return
    const removedName = costCenters[index]
    const updated = costCenters.filter((_, i) => i !== index)
    const updates: Partial<SetupWizardData> = { costCenters: updated }
    if (defaultCostCenter === removedName) {
      updates.defaultCostCenter = updated[0] || ''
    }
    onChange(updates)
  }

  const setDefaultCostCenter = (name: string) => {
    onChange({ defaultCostCenter: name })
  }

  // Bank Account Handlers
  const addBankAccount = () => {
    if (bankAccounts.length >= 5) return
    const newAccount: BankAccountInput = {
      accountName: '',
      bankName: '',
      accountNumber: '',
      isDefault: bankAccounts.length === 0,
    }
    onChange({ bankAccounts: [...bankAccounts, newAccount] })
  }

  const updateBankAccount = (index: number, updates: Partial<BankAccountInput>) => {
    const updated = [...bankAccounts]
    updated[index] = { ...updated[index], ...updates }
    onChange({ bankAccounts: updated })
  }

  const removeBankAccount = (index: number) => {
    const wasDefault = bankAccounts[index].isDefault
    const updated = bankAccounts.filter((_, i) => i !== index)
    if (wasDefault && updated.length > 0) {
      updated[0] = { ...updated[0], isDefault: true }
    }
    onChange({ bankAccounts: updated })
  }

  const setBankAccountDefault = (index: number) => {
    const updated = bankAccounts.map((acc, i) => ({
      ...acc,
      isDefault: i === index,
    }))
    onChange({ bankAccounts: updated })
  }

  const tabBadges: Record<TabId, number> = {
    'cost-centers': costCenters.length,
    'bank-accounts': bankAccounts.length,
  }

  return (
    <div className="space-y-5">
      {/* Step Header */}
      <div>
        <h2 className="text-lg font-bold text-pp-fg tracking-tight">
          Accounting Setup
        </h2>
        <p className="text-sm text-pp-fg-muted mt-0.5">
          Configure cost centers and bank accounts for your business.
        </p>
      </div>

      {/* Tab Bar — Pill Style */}
      <div className="inline-flex flex-wrap max-w-full p-1 bg-pp-surface-2/80 rounded-xl gap-1">
        {TABS.map((tab) => {
          const Icon = tab.icon
          const isActive = activeTab === tab.id
          const isUnvisited = !visitedTabs.has(tab.id)
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => handleTabClick(tab.id)}
              className={`min-h-[44px] xl:min-h-0 flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg transition-all duration-200 relative ${
                isActive
                  ? 'bg-pp-surface text-pp-fg shadow-pp-sm'
                  : 'text-pp-fg-muted hover:text-pp-fg-soft'
              }`}
            >
              <Icon size={15} />
              <span>{tab.label}</span>
              {tabBadges[tab.id] > 0 && (
                <span className={`inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-md text-[10px] font-bold ${
                  isActive
                    ? 'bg-pp-info-soft text-pp-primary'
                    : 'bg-pp-surface-3/80 text-pp-fg-muted'
                }`}>
                  {tabBadges[tab.id]}
                </span>
              )}
              {isUnvisited && !isActive && (
                <span className="absolute -top-0.5 -end-0.5 w-2 h-2 rounded-full bg-pp-primary animate-pulse" />
              )}
            </button>
          )
        })}
      </div>

      {/* Tab Content */}
      <AnimatePresence mode="wait">
        <motion.div
          key={activeTab}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
          transition={{ duration: 0.2 }}
        >
          {activeTab === 'cost-centers' && (
            <div className="rounded-xl border border-pp-border bg-pp-surface p-5">
              <div className="flex items-center gap-3 mb-4">
                <div className="flex items-center justify-center w-8 h-8 rounded-lg bg-pp-info-soft">
                  <Landmark size={16} className="text-pp-primary" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-pp-fg">Cost Centers</h3>
                  <p className="text-[11px] text-pp-fg-muted">Organize expenses by department or location</p>
                </div>
              </div>

              {/* AI suggestion banner */}
              {!dismissed.has('costCenters') && (
                <AISuggestionBanner
                  items={suggestions?.suggestedCenters || []}
                  loading={loading}
                  itemLabel="cost centers"
                  onApplyAll={() => {
                    if (suggestions?.suggestedCenters) {
                      onChange({
                        costCenters: suggestions.suggestedCenters,
                        defaultCostCenter: suggestions.suggestedCenters[0] || '',
                      })
                    }
                  }}
                  onDismiss={() => dismiss('costCenters')}
                />
              )}

              <div className="space-y-2">
                {costCenters.map((name, index) => (
                  <div key={index} className="flex items-center gap-2 group">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => setDefaultCostCenter(name)}
                      aria-label={defaultCostCenter === name ? 'Default cost center' : 'Set as default cost center'}
                      className={`h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 rounded-lg ${
                        defaultCostCenter === name && name.trim()
                          ? 'text-pp-primary hover:text-pp-primary'
                          : 'text-pp-fg-muted hover:text-pp-primary'
                      }`}
                      title={defaultCostCenter === name ? 'Default' : 'Set as default'}
                    >
                      <Star size={14} fill={defaultCostCenter === name && name.trim() ? 'currentColor' : 'none'} />
                    </Button>
                    <FormInput
                      value={name}
                      onChange={(e) => updateCostCenter(index, e.target.value)}
                      className="flex-1"
                      placeholder="Cost center name"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => removeCostCenter(index)}
                      disabled={costCenters.length <= 1}
                      aria-label="Remove cost center"
                      className="h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 rounded-lg text-pp-fg-muted hover:text-pp-danger hover:bg-pp-danger-soft"
                      title="Remove"
                    >
                      <X size={15} />
                    </Button>
                  </div>
                ))}
                <Button
                  type="button"
                  variant="outline"
                  onClick={addCostCenter}
                  disabled={costCenters.length >= 10}
                  className="w-full h-auto min-h-[44px] xl:min-h-0 py-2.5 border-2 border-dashed border-pp-border rounded-xl text-sm text-pp-fg-muted hover:border-pp-primary hover:text-pp-primary gap-2"
                >
                  <Plus size={14} />
                  Add Cost Center
                </Button>
              </div>

              {/* Reminder to check other tab */}
              {!visitedTabs.has('bank-accounts') && (
                <div className="mt-4 p-3 bg-pp-info-soft/60 border border-pp-primary rounded-lg text-sm text-pp-primary flex items-center gap-2.5">
                  <Info size={15} className="flex-shrink-0" />
                  <span>
                    Remember to configure your <strong>Bank Accounts</strong> in the tab above.
                  </span>
                </div>
              )}
            </div>
          )}

          {activeTab === 'bank-accounts' && (
            <div className="rounded-xl border border-pp-border bg-pp-surface p-5">
              <div className="flex items-center gap-3 mb-4">
                <div className="flex items-center justify-center w-8 h-8 rounded-lg bg-pp-info-soft">
                  <Building2 size={16} className="text-pp-info" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-pp-fg">Bank Accounts</h3>
                  <p className="text-[11px] text-pp-fg-muted">Connect your business bank accounts</p>
                </div>
              </div>

              <div className="space-y-3">
                {bankAccounts.map((account, index) => (
                  <div
                    key={index}
                    className={`rounded-xl border p-4 transition-all duration-200 ${
                      account.isDefault
                        ? 'border-pp-primary bg-gradient-to-r from-pp-info-soft to-transparent'
                        : 'border-pp-border bg-pp-surface-2/40'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start gap-3">
                      <div className="flex-1 space-y-2.5">
                        <FormInput
                          value={account.accountName}
                          onChange={(e) => updateBankAccount(index, { accountName: e.target.value })}
                          placeholder="Account name *"
                        />
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          <FormInput
                            value={account.bankName || ''}
                            onChange={(e) => updateBankAccount(index, { bankName: e.target.value })}
                            placeholder="Bank name"
                          />
                          <FormInput
                            value={account.accountNumber || ''}
                            onChange={(e) => updateBankAccount(index, { accountNumber: e.target.value })}
                            placeholder="Account number"
                          />
                          <FormInput
                            value={account.branchCode || ''}
                            onChange={(e) => updateBankAccount(index, { branchCode: e.target.value })}
                            placeholder="Branch code"
                          />
                        </div>
                      </div>
                      <div className="flex items-center gap-1 pt-1">
                        {account.isDefault ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-pp-info-soft text-pp-primary">
                            <Star size={10} fill="currentColor" />
                            Default
                          </span>
                        ) : (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            onClick={() => setBankAccountDefault(index)}
                            aria-label="Set as default bank account"
                            className="h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 rounded-lg text-pp-fg-muted hover:text-pp-primary hover:bg-pp-info-soft"
                            title="Set as default"
                          >
                            <Star size={12} />
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={() => removeBankAccount(index)}
                          aria-label="Remove bank account"
                          className="h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 rounded-lg text-pp-fg-muted hover:text-pp-danger hover:bg-pp-danger-soft"
                          title="Remove"
                        >
                          <X size={15} />
                        </Button>
                      </div>
                    </div>
                  </div>
                ))}
                <Button
                  type="button"
                  variant="outline"
                  onClick={addBankAccount}
                  disabled={bankAccounts.length >= 5}
                  className="w-full h-auto min-h-[44px] xl:min-h-0 py-2.5 border-2 border-dashed border-pp-border rounded-xl text-sm text-pp-fg-muted hover:border-pp-primary hover:text-pp-primary gap-2"
                >
                  <Plus size={14} />
                  Add Bank Account
                </Button>
              </div>
            </div>
          )}
        </motion.div>
      </AnimatePresence>

      {/* Modes of Payment info */}
      <div className="flex items-start gap-3 px-4 py-3 bg-pp-info-soft/60 border border-pp-primary rounded-xl">
        <div className="flex items-center justify-center w-8 h-8 rounded-lg bg-pp-info-soft flex-shrink-0">
          <CreditCard size={14} className="text-pp-primary" />
        </div>
        <div>
          <p className="text-sm font-medium text-pp-info">Modes of Payment</p>
          <p className="text-xs text-pp-primary mt-0.5 leading-relaxed">
            4 standard modes (Cash, Bank Transfer, Credit Card, Cheque) will be created automatically during setup, linked to your Chart of Accounts.
          </p>
        </div>
      </div>
    </div>
  )
}
