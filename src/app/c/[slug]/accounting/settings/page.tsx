'use client'
import { useFormatting } from '@/hooks/useFormatting'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState, useCallback } from 'react'
import { useTranslations } from 'next-intl'
import { Check, Save, Loader2 } from 'lucide-react'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { useRealtimeData, useUnsavedChangesWarning } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { PageLoading } from '@/components/ui/loading-spinner'
import { touchCheckboxSmall, touchCheckboxMarkSmall } from '@/components/ui/touch-target'

interface Account {
  id: string
  accountNumber: string
  name: string
  rootType: string
  accountType: string
  isGroup: boolean
  isActive: boolean
}

interface CostCenter {
  id: string
  name: string
  parentId: string | null
  isGroup: boolean
  isActive: boolean
}

interface FiscalYear {
  id: string
  name: string
  startDate: string
  endDate: string
  isClosed: boolean
}

interface TaxTemplate {
  id: string
  name: string
  isActive: boolean
}

interface AccountingSettings {
  id?: string
  defaultReceivableAccountId: string | null
  defaultPayableAccountId: string | null
  defaultIncomeAccountId: string | null
  deliveryRevenueAccountId: string | null
  defaultExpenseAccountId: string | null
  defaultCashAccountId: string | null
  defaultBankAccountId: string | null
  defaultTaxAccountId: string | null
  defaultCOGSAccountId: string | null
  defaultRoundOffAccountId: string | null
  defaultStockAccountId: string | null
  defaultWriteOffAccountId: string | null
  defaultAdvanceReceivedAccountId: string | null
  defaultAdvancePaidAccountId: string | null
  defaultSalaryPayableAccountId: string | null
  defaultStatutoryPayableAccountId: string | null
  defaultSalaryExpenseAccountId: string | null
  defaultEmployerContributionAccountId: string | null
  defaultEmployeeAdvanceAccountId: string | null
  defaultGiftCardLiabilityAccountId: string | null
  defaultCashOverShortAccountId: string | null
  defaultTaxTemplateId: string | null
  defaultPurchaseTaxTemplateId: string | null
  defaultCostCenterId: string | null
  defaultStockAdjustmentAccountId: string | null
  currentFiscalYearId: string | null
  autoPostSales: boolean
  autoPostPurchases: boolean
}

const defaultSettings: AccountingSettings = {
  defaultReceivableAccountId: null,
  defaultPayableAccountId: null,
  defaultIncomeAccountId: null,
  deliveryRevenueAccountId: null,
  defaultExpenseAccountId: null,
  defaultCashAccountId: null,
  defaultBankAccountId: null,
  defaultTaxAccountId: null,
  defaultCOGSAccountId: null,
  defaultRoundOffAccountId: null,
  defaultStockAccountId: null,
  defaultWriteOffAccountId: null,
  defaultAdvanceReceivedAccountId: null,
  defaultAdvancePaidAccountId: null,
  defaultSalaryPayableAccountId: null,
  defaultStatutoryPayableAccountId: null,
  defaultSalaryExpenseAccountId: null,
  defaultEmployerContributionAccountId: null,
  defaultEmployeeAdvanceAccountId: null,
  defaultGiftCardLiabilityAccountId: null,
  defaultCashOverShortAccountId: null,
  defaultTaxTemplateId: null,
  defaultPurchaseTaxTemplateId: null,
  defaultCostCenterId: null,
  defaultStockAdjustmentAccountId: null,
  currentFiscalYearId: null,
  autoPostSales: false,
  autoPostPurchases: false,
}

function AccountingSettingsPageInner() {
  const t = useTranslations('accounting')
  const formatting = useFormatting()
  const [settings, setSettings] = useState<AccountingSettings>(defaultSettings)
  const [savedSettings, setSavedSettings] = useState<AccountingSettings>(defaultSettings)
  const [accounts, setAccounts] = useState<Account[]>([])
  const [costCenters, setCostCenters] = useState<CostCenter[]>([])
  const [fiscalYears, setFiscalYears] = useState<FiscalYear[]>([])
  const [taxTemplates, setTaxTemplates] = useState<TaxTemplate[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  const hasUnsavedChanges = JSON.stringify(settings) !== JSON.stringify(savedSettings)
  useUnsavedChangesWarning(hasUnsavedChanges, t('settings.unsavedChangesWarning'))

  const fetchData = useCallback(async () => {
    try {
      const [settingsRes, accountsRes, fyRes, ccRes, ttRes] = await Promise.all([
        fetch('/api/accounting/settings'),
        fetch('/api/accounting/accounts?all=true'),
        fetch('/api/accounting/fiscal-years?all=true'),
        fetch('/api/accounting/cost-centers?all=true'),
        fetch('/api/accounting/tax-templates?all=true'),
      ])

      if (settingsRes.ok) {
        const data = await settingsRes.json()
        if (data && data.id) {
          setSettings(data)
          setSavedSettings(data)
        }
      }

      if (accountsRes.ok) {
        const data = await accountsRes.json()
        const list = Array.isArray(data) ? data : data.data || []
        setAccounts(list.filter((a: Account) => !a.isGroup))
      }

      if (fyRes.ok) {
        const data = await fyRes.json()
        setFiscalYears(Array.isArray(data) ? data : data.data || [])
      }

      if (ccRes.ok) {
        const data = await ccRes.json()
        const list = Array.isArray(data) ? data : data.data || []
        setCostCenters(list.filter((cc: CostCenter) => !cc.isGroup && cc.isActive))
      }

      if (ttRes.ok) {
        const data = await ttRes.json()
        const list = Array.isArray(data) ? data : data.data || []
        setTaxTemplates(list.filter((tt: TaxTemplate) => tt.isActive))
      }
    } catch {
      toast.error(t('settings.loadFailed'))
    } finally {
      setLoading(false)
    }
  }, [t])

  const { refresh } = useRealtimeData(fetchData, {
    entityType: ['account', 'fiscal-year', 'cost-center', 'tax-template'],
  })

  async function handleSave() {
    setSaving(true)
    try {
      const res = await fetch('/api/accounting/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...settings,
          deliveryRevenueAccountId: settings.deliveryRevenueAccountId === savedSettings.deliveryRevenueAccountId
            ? undefined : settings.deliveryRevenueAccountId,
        }),
      })

      if (res.ok) {
        const data = await res.json()
        setSettings(data)
        setSavedSettings(data)
        toast.success(t('settings.saved'))
      } else {
        const data = await res.json()
        toast.error(data.code === 'INVALID_DELIVERY_REVENUE_ACCOUNT'
          ? t('settings.invalidDeliveryRevenueAccount')
          : data.error || t('settings.saveFailed'))
      }
    } catch {
      toast.error(t('settings.saveError'))
    } finally {
      setSaving(false)
    }
  }

  function updateSetting(key: keyof AccountingSettings, value: string | boolean | null) {
    setSettings((prev) => ({ ...prev, [key]: value }))
  }

  function accountsByType(rootType?: string, accountType?: string) {
    return accounts.filter((a) => {
      if (rootType && a.rootType !== rootType) return false
      if (accountType && a.accountType !== accountType) return false
      return true
    })
  }

  if (loading) {
    return <PageLoading text={t('settings.loading')} />
  }

  const selectClass =
    'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg'

  const accountSelect = (
    label: string,
    key: keyof AccountingSettings,
    filterFn?: () => Account[]
  ) => {
    const options = filterFn ? filterFn() : accounts
    return (
      <div>
        <label htmlFor={key} className="block text-sm font-medium text-pp-fg-soft mb-1">
          {label}
        </label>
        <select
          id={key}
          value={(settings[key] as string) || ''}
          onChange={(e) => updateSetting(key, e.target.value || null)}
          className={selectClass}
        >
          <option value="">{t('settings.notSet')}</option>
          {key === 'deliveryRevenueAccountId' && settings.deliveryRevenueAccountId &&
            !options.some(account => account.id === settings.deliveryRevenueAccountId) &&
            <option value={settings.deliveryRevenueAccountId} disabled>
              {t('settings.deliveryRevenueAccountUnavailable')}
            </option>}
          {options.map((a) => {
            const unavailable = key === 'deliveryRevenueAccountId' && (!a.isActive || a.rootType !== 'income')
            return (
              <option key={a.id} value={a.id} disabled={unavailable}>
                {a.accountNumber} - {a.name}{unavailable ? ` (${t('settings.deliveryRevenueAccountUnavailable')})` : ''}
              </option>
            )
          })}
        </select>
      </div>
    )
  }

  return (
    <ListPageLayout
      module={t('common.module')}
      moduleHref="/accounting"
      title={t('settings.title')}
      onRefresh={refresh}
      actionContent={
        <div className="flex items-center gap-2">
          {hasUnsavedChanges && (
            <span className="text-xs text-pp-warning">{t('settings.unsavedChanges')}</span>
          )}
          <button
            onClick={handleSave}
            disabled={saving}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
            {t('settings.saveSettings')}
          </button>
        </div>
      }
    >
      <div className="p-4 space-y-6 overflow-y-auto" style={{ maxHeight: 'calc(100dvh - 12rem)' }}>
        {/* Fiscal Year Section */}
        <div className="bg-pp-surface rounded border border-pp-border p-5">
          <h3 className="text-sm font-semibold text-pp-fg uppercase tracking-wider mb-1">
            {t('settings.fiscalYearSection')}
          </h3>
          <p className="text-xs text-pp-fg-muted mb-4">
            {t('settings.fiscalYearSectionHint')}
          </p>
          <div className="max-w-md">
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">
              {t('settings.currentFiscalYearLabel')}
            </label>
            <select
              value={settings.currentFiscalYearId || ''}
              onChange={(e) => updateSetting('currentFiscalYearId', e.target.value || null)}
              className={selectClass}
            >
              <option value="">{t('settings.notSet')}</option>
              {fiscalYears
                .filter((fy) => !fy.isClosed)
                .map((fy) => (
                  <option key={fy.id} value={fy.id}>
                    {fy.name} (<bdi dir="ltr">{formatting.formatCivilDate(fy.startDate)} - {formatting.formatCivilDate(fy.endDate)}</bdi>)
                  </option>
                ))}
            </select>
          </div>
        </div>

        {/* Default Accounts Section */}
        <div className="bg-pp-surface rounded border border-pp-border p-5">
          <h3 className="text-sm font-semibold text-pp-fg uppercase tracking-wider mb-1">
            {t('settings.defaultAccountsSection')}
          </h3>
          <p className="text-xs text-pp-fg-muted mb-4">
            {t('settings.defaultAccountsSectionHint')}
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {accountSelect(t('settings.defaultReceivableAccount'), 'defaultReceivableAccountId', () =>
              accountsByType('asset', 'receivable')
            )}
            {accountSelect(t('settings.defaultPayableAccount'), 'defaultPayableAccountId', () =>
              accountsByType('liability', 'payable')
            )}
            {accountSelect(t('settings.defaultIncomeAccount'), 'defaultIncomeAccountId', () =>
              accountsByType('income')
            )}
            {accountSelect(t('settings.deliveryRevenueAccount'), 'deliveryRevenueAccountId', () =>
              accounts.filter(account => (account.rootType === 'income' && account.isActive) ||
                account.id === settings.deliveryRevenueAccountId)
            )}
            {accountSelect(t('settings.defaultExpenseAccount'), 'defaultExpenseAccountId', () =>
              accountsByType('expense')
            )}
            {accountSelect(t('settings.defaultCashAccount'), 'defaultCashAccountId', () =>
              accountsByType('asset', 'cash')
            )}
            {accountSelect(t('settings.defaultBankAccount'), 'defaultBankAccountId', () =>
              accountsByType('asset', 'bank')
            )}
            {accountSelect(t('settings.defaultTaxAccount'), 'defaultTaxAccountId', () =>
              accountsByType('liability', 'tax')
            )}
            {accountSelect(t('settings.defaultCogsAccount'), 'defaultCOGSAccountId', () =>
              accountsByType('expense', 'cost_of_goods_sold')
            )}
            {accountSelect(t('settings.defaultRoundOffAccount'), 'defaultRoundOffAccountId', () =>
              accountsByType(undefined, 'round_off')
            )}
            {accountSelect(t('settings.defaultStockAccount'), 'defaultStockAccountId', () =>
              accountsByType('asset', 'stock')
            )}
            {accountSelect(t('settings.defaultWriteOffAccount'), 'defaultWriteOffAccountId', () =>
              accountsByType('expense')
            )}
            {accountSelect(t('settings.defaultAdvanceReceivedAccount'), 'defaultAdvanceReceivedAccountId', () =>
              accountsByType('liability')
            )}
            {accountSelect(t('settings.defaultAdvancePaidAccount'), 'defaultAdvancePaidAccountId', () =>
              accountsByType('asset')
            )}
            {accountSelect(t('settings.giftCardLiabilityAccount'), 'defaultGiftCardLiabilityAccountId', () =>
              accountsByType('liability', 'current_liability')
            )}
          </div>
        </div>

        {/* Default Tax Template Section */}
        <div className="bg-pp-surface rounded border border-pp-border p-5">
          <h3 className="text-sm font-semibold text-pp-fg uppercase tracking-wider mb-1">
            {t('settings.taxTemplateSection')}
          </h3>
          <p className="text-xs text-pp-fg-muted mb-4">
            {t('settings.taxTemplateSectionHint')}
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 max-w-2xl">
            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                {t('settings.defaultSalesTaxTemplate')}
              </label>
              <select
                value={settings.defaultTaxTemplateId || ''}
                onChange={(e) => updateSetting('defaultTaxTemplateId', e.target.value || null)}
                className={selectClass}
              >
                <option value="">{t('settings.noDefault')}</option>
                {taxTemplates.map((tt) => (
                  <option key={tt.id} value={tt.id}>
                    {tt.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                {t('settings.defaultPurchaseTaxTemplate')}
              </label>
              <select
                value={settings.defaultPurchaseTaxTemplateId || ''}
                onChange={(e) => updateSetting('defaultPurchaseTaxTemplateId', e.target.value || null)}
                className={selectClass}
              >
                <option value="">{t('settings.noDefault')}</option>
                {taxTemplates.map((tt) => (
                  <option key={tt.id} value={tt.id}>
                    {tt.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* Cost Center & Stock Adjustment Section */}
        <div className="bg-pp-surface rounded border border-pp-border p-5">
          <h3 className="text-sm font-semibold text-pp-fg uppercase tracking-wider mb-1">
            {t('settings.costCenterSection')}
          </h3>
          <p className="text-xs text-pp-fg-muted mb-4">
            {t('settings.costCenterSectionHint')}
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                {t('settings.defaultCostCenter')}
              </label>
              <select
                value={settings.defaultCostCenterId || ''}
                onChange={(e) => updateSetting('defaultCostCenterId', e.target.value || null)}
                className={selectClass}
              >
                <option value="">{t('settings.none')}</option>
                {costCenters.map((cc) => (
                  <option key={cc.id} value={cc.id}>
                    {cc.name}
                  </option>
                ))}
              </select>
            </div>
            {accountSelect(t('settings.stockAdjustmentAccount'), 'defaultStockAdjustmentAccountId', () =>
              accountsByType('expense')
            )}
            {accountSelect(t('settings.cashOverShortAccount'), 'defaultCashOverShortAccountId', () =>
              accountsByType('expense')
            )}
          </div>
        </div>

        {/* Payroll Accounts Section */}
        <div className="bg-pp-surface rounded border border-pp-border p-5">
          <h3 className="text-sm font-semibold text-pp-fg uppercase tracking-wider mb-1">
            {t('settings.payrollSection')}
          </h3>
          <p className="text-xs text-pp-fg-muted mb-4">
            {t('settings.payrollSectionHint')}
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {accountSelect(t('settings.salaryExpenseAccount'), 'defaultSalaryExpenseAccountId', () =>
              accountsByType('expense')
            )}
            {accountSelect(t('settings.salaryPayableAccount'), 'defaultSalaryPayableAccountId', () =>
              accountsByType('liability')
            )}
            {accountSelect(t('settings.statutoryPayableAccount'), 'defaultStatutoryPayableAccountId', () =>
              accountsByType('liability')
            )}
            {accountSelect(t('settings.employerContributionAccount'), 'defaultEmployerContributionAccountId', () =>
              accountsByType('expense')
            )}
            {accountSelect(t('settings.employeeAdvanceAccount'), 'defaultEmployeeAdvanceAccountId', () =>
              accountsByType('asset')
            )}
          </div>
        </div>

        {/* Auto-Posting Section */}
        <div className="bg-pp-surface rounded border border-pp-border p-5">
          <h3 className="text-sm font-semibold text-pp-fg uppercase tracking-wider mb-1">
            {t('settings.autoPostingSection')}
          </h3>
          <p className="text-xs text-pp-fg-muted mb-4">
            {t('settings.autoPostingSectionHint')}
          </p>
          <div className="space-y-3">
            <label className="flex items-center gap-3 cursor-pointer">
              <Checkbox
                aria-labelledby="auto-post-sales-label"
                checked={settings.autoPostSales}
                onCheckedChange={(checked) => updateSetting('autoPostSales', checked === true)}
                className={`${touchCheckboxSmall} min-h-[44px] min-w-[44px]`}
              >
                <CheckboxIndicator className={touchCheckboxMarkSmall}><Check size={12} aria-hidden="true" /></CheckboxIndicator>
              </Checkbox>
              <div>
                <span id="auto-post-sales-label" className="text-sm font-medium text-pp-fg">
                  {t('settings.autoPostSales')}
                </span>
                <p className="text-xs text-pp-fg-muted">
                  {t('settings.autoPostSalesHint')}
                </p>
              </div>
            </label>
            <label className="flex items-center gap-3 cursor-pointer">
              <Checkbox
                aria-labelledby="auto-post-purchases-label"
                checked={settings.autoPostPurchases}
                onCheckedChange={(checked) => updateSetting('autoPostPurchases', checked === true)}
                className={`${touchCheckboxSmall} min-h-[44px] min-w-[44px]`}
              >
                <CheckboxIndicator className={touchCheckboxMarkSmall}><Check size={12} aria-hidden="true" /></CheckboxIndicator>
              </Checkbox>
              <div>
                <span id="auto-post-purchases-label" className="text-sm font-medium text-pp-fg">
                  {t('settings.autoPostPurchases')}
                </span>
                <p className="text-xs text-pp-fg-muted">
                  {t('settings.autoPostPurchasesHint')}
                </p>
              </div>
            </label>
          </div>
        </div>
      </div>
    </ListPageLayout>
  )
}

export default function AccountingSettingsPage() {
  return (
    <CompanyScopeGuard>
      <AccountingSettingsPageInner />
    </CompanyScopeGuard>
  )
}
