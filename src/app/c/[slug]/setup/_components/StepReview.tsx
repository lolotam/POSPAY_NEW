'use client'

import { useState } from 'react'
import { motion } from 'framer-motion'
import { useTranslations } from 'next-intl'
import { AlertCircle, FolderOpen, Users, Warehouse, Banknote, Calendar, FileText, Tag, Landmark, Info } from 'lucide-react'
import type { SetupWizardData } from '@/lib/setup/create-seed-data'
import { defaultCategoryKeys } from '@/lib/setup/display-labels'

interface StepReviewProps {
  data: SetupWizardData
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  companyInfo: any
}

/** The business types the setup knows a name for. */
const BUSINESS_TYPE_KEYS = ['retail', 'restaurant', 'supermarket', 'auto_service', 'dealership', 'salon'] as const

type BusinessTypeKey = (typeof BUSINESS_TYPE_KEYS)[number]

function businessTypeKeyOf(value: string): BusinessTypeKey | 'generic' {
  return (BUSINESS_TYPE_KEYS as readonly string[]).includes(value)
    ? (value as BusinessTypeKey)
    : 'generic'
}

export function StepReview({ data, companyInfo }: StepReviewProps) {
  const t = useTranslations('onboarding')
  const categoryLabel = (name: string): string => {
    const key = defaultCategoryKeys(name).find((candidate) => t.has(candidate as never))
    return key ? t(key as never) : name
  }
  const [showDetails, setShowDetails] = useState<Record<string, boolean>>({})

  /**
   * The label of a role is a display label: a role the setup does not know
   * keeps the value the server sent.
   */
  const roleLabel = (role: string): string => {
    switch (role) {
      case 'system_manager': return t('users.roles.system_manager')
      case 'accounts_manager': return t('users.roles.accounts_manager')
      case 'sales_manager': return t('users.roles.sales_manager')
      case 'purchase_manager': return t('users.roles.purchase_manager')
      case 'hr_manager': return t('users.roles.hr_manager')
      case 'stock_manager': return t('users.roles.stock_manager')
      case 'pos_user': return t('users.roles.pos_user')
      case 'report_user': return t('users.roles.report_user')
      default: return role
    }
  }

  /** The label of a payment method is a display label too. */
  const paymentMethodLabel = (method: string): string => {
    if (method === 'cash') return t('pos.paymentMethods.cash')
    if (method === 'card') return t('pos.paymentMethods.card')
    if (method === 'bank_transfer') return t('pos.paymentMethods.bank_transfer')
    return method
  }

  const toggleDetails = (section: string) => {
    setShowDetails(prev => ({ ...prev, [section]: !prev[section] }))
  }

  const businessType = companyInfo?.businessType || 'retail'
  const businessTypeLabel = t(`businessTypes.${businessTypeKeyOf(businessType)}`)
  const categoryCount = data.selectedCategories?.length || 0
  const costCenters = data.costCenters || []
  const defaultCostCenter = data.defaultCostCenter || costCenters[0] || ''
  const warehouseCount = data.warehouses?.length || 1
  const bankAccountCount = data.bankAccounts?.length || 0
  const userCount = (data.users?.length || 0) + 1
  const posMethodCount = data.paymentMethods?.length || 1

  // Build categories summary based on business type
  const categorySummary = (() => {
    const parts: string[] = [t('review.counts.categories', { count: categoryCount })]
    if (businessType === 'restaurant') {
      parts.push(t('review.counts.tables', { count: data.numberOfTables || 10 }))
      if (data.tableAreas?.length) parts.push(t('review.counts.areas', { count: data.tableAreas.length }))
    }
    if ((businessType === 'auto_service' || businessType === 'dealership') && data.selectedServiceGroups?.length) {
      parts.push(t('review.counts.serviceGroups', { count: data.selectedServiceGroups.length }))
    }
    return parts.join(' • ')
  })()

  // Format sections for review
  const sections = [
    {
      key: 'company',
      title: t('review.sections.company'),
      icon: <FolderOpen size={18} />,
      summary: `${companyInfo?.name || t('wizard.companyFallback')} • ${businessTypeLabel} • ${data.logoUrl ? t('review.company.logoUploaded') : t('review.company.noLogo')}`,
      details: (
        <div className="space-y-2 text-sm">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 sm:gap-2">
            <div className="text-pp-fg-muted">{t('review.company.name')}:</div>
            <div className="font-medium">{companyInfo?.name}</div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 sm:gap-2">
            <div className="text-pp-fg-muted">{t('review.company.businessType')}:</div>
            <div className="font-medium">{businessTypeLabel}</div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 sm:gap-2">
            <div className="text-pp-fg-muted">{t('review.company.coaTemplate')}:</div>
            <div className="font-medium">{t('businessProfile.accounting.coaTemplateNumbered')}</div>
          </div>
          {data.timezone && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 sm:gap-2">
              <div className="text-pp-fg-muted">{t('review.company.timezone')}:</div>
              <div className="font-medium"><bdi dir="ltr">{data.timezone}</bdi></div>
            </div>
          )}
        </div>
      )
    },
    {
      key: 'categories',
      title: t('review.sections.categories'),
      icon: <Tag size={18} />,
      summary: categorySummary,
      details: (
        <div className="space-y-3 text-sm">
          {/* Selected categories */}
          {categoryCount > 0 ? (
            <div>
              <div className="text-pp-fg-muted mb-2">{t('review.categories.selected')}:</div>
              <div className="flex flex-wrap gap-1.5">
                {data.selectedCategories.map((cat) => (
                  <span key={cat} className="px-2 py-1 bg-pp-info-soft text-pp-primary text-xs rounded border border-pp-primary">
                    {categoryLabel(cat)}
                  </span>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-pp-fg-muted">{t('review.categories.none')}</p>
          )}

          {/* Restaurant-specific */}
          {businessType === 'restaurant' && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 sm:gap-2">
                <div className="text-pp-fg-muted">{t('review.categories.tables')}:</div>
                <div className="font-medium">{data.numberOfTables || 10}</div>
              </div>
              {data.tableAreas && data.tableAreas.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 sm:gap-2">
                  <div className="text-pp-fg-muted">{t('review.categories.tableAreas')}:</div>
                  <div className="font-medium">{data.tableAreas.join(', ')}</div>
                </div>
              )}
            </>
          )}

          {/* Auto service / dealership */}
          {(businessType === 'auto_service' || businessType === 'dealership') && (
            <>
              {data.selectedServiceGroups && data.selectedServiceGroups.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 sm:gap-2">
                  <div className="text-pp-fg-muted">{t('review.categories.serviceGroups')}:</div>
                  <div className="font-medium">
                    <div className="flex flex-wrap gap-1.5">
                      {data.selectedServiceGroups.map((g) => (
                        <span key={g.name} className="px-2 py-1 bg-pp-surface-2 text-pp-fg-soft text-xs rounded">
                          {g.name} (<bdi dir="ltr">{g.services.length}</bdi>)
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              )}
              {data.defaultLaborRate !== undefined && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 sm:gap-2">
                  <div className="text-pp-fg-muted">{t('review.categories.laborRate')}:</div>
                  <div className="font-medium"><bdi dir="ltr">{data.defaultLaborRate}/hr</bdi></div>
                </div>
              )}
            </>
          )}
        </div>
      )
    },
    {
      key: 'fiscal',
      title: t('review.sections.fiscal'),
      icon: <Calendar size={18} />,
      summary: t('stepReview.fiscalSummary', { name: data.fiscalYearName || t('stepFiscalYear.title'), start: data.fiscalYearStart ? new Date(data.fiscalYearStart).toLocaleDateString() : t('review.company.notSet'), end: data.fiscalYearEnd ? new Date(data.fiscalYearEnd).toLocaleDateString() : t('review.company.notSet') }),
      details: data.fiscalYearStart && data.fiscalYearEnd ? (
        <div className="space-y-2 text-sm">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 sm:gap-2">
            <div className="text-pp-fg-muted">{t('review.fiscal.name')}:</div>
            <div className="font-medium">{data.fiscalYearName || t('stepReview.fiscalYearName', { year: new Date(data.fiscalYearStart).getFullYear() })}</div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 sm:gap-2">
            <div className="text-pp-fg-muted">{t('review.fiscal.startDate')}:</div>
            <div className="font-medium"><bdi dir="ltr">{new Date(data.fiscalYearStart).toLocaleDateString()}</bdi></div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 sm:gap-2">
            <div className="text-pp-fg-muted">{t('review.fiscal.endDate')}:</div>
            <div className="font-medium"><bdi dir="ltr">{new Date(data.fiscalYearEnd).toLocaleDateString()}</bdi></div>
          </div>
        </div>
      ) : (
        <p className="text-sm text-pp-fg-muted">{t('review.fiscal.notConfigured')}</p>
      )
    },
    {
      key: 'warehouses',
      title: t('review.sections.warehouses'),
      icon: <Warehouse size={18} />,
      summary: `${t('review.counts.warehouses', { count: warehouseCount })} • ${data.warehouses?.find(w => w.isDefault) ? t('review.warehouses.defaultSet') : t('review.warehouses.noDefault')}`,
      details: data.warehouses && data.warehouses.length > 0 ? (
        <div className="space-y-3">
          {data.warehouses.map((warehouse, index) => (
            <div key={index} className={`p-3 rounded border ${warehouse.isDefault ? 'border-pp-primary bg-pp-info-soft' : 'border-pp-border'}`}>
              <div className="flex justify-between items-start">
                <div>
                  <div className="font-medium">{warehouse.name}</div>
                  <div className="text-sm text-pp-fg-muted">
                    {t('review.warehouses.code')}: <bdi dir="ltr">{warehouse.code}</bdi>
                  </div>
                  {warehouse.address && <div className="text-sm text-pp-fg-muted mt-1">{warehouse.address}</div>}
                </div>
                {warehouse.isDefault && (
                  <span className="px-2 py-1 bg-pp-info-soft text-pp-primary text-xs rounded-full">
                    {t('warehouses.default')}
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="p-3 rounded border border-pp-border">
          <div className="font-medium">{t('defaults.warehouseName')}</div>
          <div className="text-sm text-pp-fg-muted">{t('review.warehouses.defaultCreated')}</div>
        </div>
      )
    },
    {
      key: 'cost-centers',
      title: t('review.sections.costCenters'),
      icon: <Landmark size={18} />,
      summary: `${t('review.counts.costCenters', { count: costCenters.length || 1 })} • ${t('review.costCenters.default')}: ${defaultCostCenter || t('defaults.costCenterName')}`,
      details: costCenters.length > 0 ? (
        <div className="space-y-1.5">
          {costCenters.filter(Boolean).map((cc) => (
            <div key={cc} className={`px-3 py-2 rounded border text-sm ${cc === defaultCostCenter ? 'border-pp-primary bg-pp-info-soft' : 'border-pp-border'}`}>
              <div className="flex justify-between items-center">
                <span className="font-medium">{cc}</span>
                {cc === defaultCostCenter && (
                  <span className="px-2 py-0.5 bg-pp-info-soft text-pp-primary text-xs rounded-full">
                    {t('review.costCenters.default')}
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="p-3 rounded border border-pp-border">
          <div className="font-medium">{t('defaults.costCenterName')}</div>
          <div className="text-sm text-pp-fg-muted">{t('review.costCenters.defaultCreated')}</div>
        </div>
      )
    },
    {
      key: 'bank',
      title: t('review.sections.bankAccounts'),
      icon: <Banknote size={18} />,
      summary: `${t('review.counts.accounts', { count: bankAccountCount })} • ${data.bankAccounts?.find(b => b.isDefault) ? t('review.warehouses.defaultSet') : t('review.warehouses.noDefault')}`,
      details: data.bankAccounts && data.bankAccounts.length > 0 ? (
        <div className="space-y-3">
          {data.bankAccounts.map((account, index) => (
            <div key={index} className={`p-3 rounded border ${account.isDefault ? 'border-pp-primary bg-pp-info-soft' : 'border-pp-border'}`}>
              <div className="flex justify-between items-start">
                <div>
                  <div className="font-medium">{account.accountName}</div>
                  {account.bankName && <div className="text-sm text-pp-fg-muted">{account.bankName}</div>}
                  {account.accountNumber && (
                    <div className="text-sm text-pp-fg-muted">
                      {t('review.bank.account')}: <bdi dir="ltr">{account.accountNumber}</bdi>
                    </div>
                  )}
                  {account.branchCode && (
                    <div className="text-sm text-pp-fg-muted">
                      {t('review.bank.branch')}: <bdi dir="ltr">{account.branchCode}</bdi>
                    </div>
                  )}
                </div>
                {account.isDefault && (
                  <span className="px-2 py-1 bg-pp-info-soft text-pp-primary text-xs rounded-full">
                    {t('accounting.bankAccounts.default')}
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-sm text-pp-fg-muted">{t('review.bank.none')}</p>
      )
    },
    {
      key: 'users',
      title: t('review.sections.users'),
      icon: <Users size={18} />,
      summary: `${t('review.counts.users', { count: userCount })} ${t('review.users.includingYou')}${data.users?.some(u => u.sendInvite) ? ` ${t('review.users.invitesToSend')}` : ''}`,
      details: (
        <div className="space-y-3">
          {/* Owner (always present) */}
          <div className="p-3 rounded border border-pp-success bg-pp-success-soft">
            <div className="flex justify-between items-center">
              <div>
                <div className="font-medium text-sm">{t('review.users.owner')}</div>
                <div className="text-sm text-pp-fg-muted">
                  {t('review.users.role')}: {t('users.owner.admin')}
                </div>
              </div>
            </div>
          </div>
          {data.users && data.users.length > 0 ? (
            data.users.map((user, index) => (
              <div key={index} className="p-3 rounded border border-pp-border">
                <div className="flex justify-between items-start">
                  <div>
                    <div className="font-medium text-sm"><bdi dir="ltr">{user.email}</bdi></div>
                    <div className="text-sm text-pp-fg-muted mt-0.5">
                      {t('review.users.role')}: {roleLabel(user.role)}
                    </div>
                  </div>
                  {user.sendInvite && (
                    <span className="px-2 py-1 bg-pp-success-soft text-pp-success text-xs rounded-full">
                      {t('review.users.invite')}
                    </span>
                  )}
                </div>
              </div>
            ))
          ) : null}
        </div>
      )
    },
    {
      key: 'pos',
      title: t('review.sections.pos'),
      icon: <FileText size={18} />,
      summary: `${t('review.counts.posMethods', { count: posMethodCount })} • ${data.posProfileName || t('defaults.posProfileName')}`,
      details: (
        <div className="space-y-3 text-sm">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 sm:gap-2">
            <div className="text-pp-fg-muted">{t('review.pos.profile')}:</div>
            <div className="font-medium">{data.posProfileName || t('defaults.posProfileName')}</div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 sm:gap-2">
            <div className="text-pp-fg-muted">{t('review.pos.receiptFormat')}:</div>
            <div className="font-medium"><bdi dir="ltr">{data.receiptFormat || '80mm'}</bdi></div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 sm:gap-2">
            <div className="text-pp-fg-muted">{t('review.pos.methods')}:</div>
            <div className="font-medium">
              {(data.paymentMethods || ['cash']).map(paymentMethodLabel).join(', ')}
            </div>
          </div>
          <div className="mt-2 p-2.5 bg-pp-info-soft border border-pp-primary rounded flex items-start gap-2">
            <Info size={14} className="text-pp-primary flex-shrink-0 mt-0.5" />
            <span className="text-xs text-pp-primary">
              {t('review.pos.modesNote')}
            </span>
          </div>
        </div>
      )
    }
  ]

  return (
    <div className="space-y-5">
      {/* Header */}
      <div>
        <h2 className="text-lg font-bold text-pp-fg tracking-tight">
          {t('review.title')}
        </h2>
        <p className="text-sm text-pp-fg-muted mt-0.5">
          {t('review.subtitle')}
        </p>
      </div>

      {/* Configuration Review */}
      <div className="space-y-2">
        {sections.map((section, index) => (
          <motion.div
            key={section.key}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, delay: index * 0.06 }}
            className="rounded-xl border border-pp-border bg-pp-surface overflow-hidden"
          >
            <button
              type="button"
              onClick={() => toggleDetails(section.key)}
              className="w-full px-4 py-3.5 text-start hover:bg-pp-surface-2/50 transition-colors flex items-center justify-between group"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-pp-surface-2/80 flex items-center justify-center flex-shrink-0 text-pp-fg-muted group-hover:text-pp-primary transition-colors">
                  {section.icon}
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-pp-fg">
                    {section.title}
                  </h3>
                  <p className="text-xs text-pp-fg-muted mt-0.5 truncate">
                    {section.summary}
                  </p>
                </div>
              </div>
              <div className={`text-pp-fg-muted transition-transform duration-200 flex-shrink-0 ms-2 ${showDetails[section.key] ? 'rotate-180' : ''}`}>
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>
              </div>
            </button>

            {showDetails[section.key] && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                className="px-4 pb-4 border-t border-pp-border pt-3"
              >
                {section.details}
              </motion.div>
            )}
          </motion.div>
        ))}
      </div>

      {/* Important Notes */}
      <div className="rounded-xl border border-pp-warning bg-pp-warning-soft/60 p-4">
        <div className="flex items-start gap-3">
          <div className="flex items-center justify-center w-8 h-8 rounded-lg bg-pp-warning-soft flex-shrink-0">
            <AlertCircle size={14} className="text-pp-warning" />
          </div>
          <div>
            <p className="text-sm font-medium text-pp-warning">{t('review.before.title')}</p>
            <ul className="text-xs text-pp-warning mt-1.5 space-y-1 leading-relaxed">
              <li>{t('review.before.item1')}</li>
              <li>{t('review.before.item2')}</li>
              <li>{t('review.before.item3')}</li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  )
}
