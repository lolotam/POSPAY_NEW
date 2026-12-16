'use client'

import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { Plus, Pencil, Trash2, Building2, Phone, Mail, CheckCircle } from 'lucide-react'
import { usePaginatedData } from '@/hooks'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { DEFAULT_CURRENCY_CODE } from '@/lib/money/currencies'
import { defaultGccInsurers } from '@/lib/data/default-gcc-insurers'
import {
  Pagination,
  StatusBadge,
  EmptyState,
  Button,
  ConfirmModal,
} from '@/components/ui'
import { InsuranceCompanyFormModal } from '@/components/modals'
import { toast } from '@/components/ui/toast'
import { PageLoading } from '@/components/ui/loading-spinner'
import { ListPageLayout } from '@/components/layout/ListPageLayout'

interface InsuranceCompany {
  id: string
  name: string
  shortName: string | null
  phone: string | null
  email: string | null
  claimHotline: string | null
  isPartnerGarage: boolean
  estimateThreshold: string | null
  isActive: boolean
  createdAt: string
}


export default function InsuranceCompaniesPage() {
  const t = useTranslations('autoService')
  const company = useCompanyOptional()
  const currency = company?.currency ?? DEFAULT_CURRENCY_CODE
  const [showModal, setShowModal] = useState(false)
  const [editingCompany, setEditingCompany] = useState<InsuranceCompany | null>(null)
  const [seeding, setSeeding] = useState(false)
  const [deleteConfirm, setDeleteConfirm] = useState<{ open: boolean; id: string | null; name: string }>({ open: false, id: null, name: '' })

  const {
    data: companies,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh: fetchCompanies,
  } = usePaginatedData<InsuranceCompany>({
    endpoint: '/api/insurance-companies',
    entityType: ['insurance-company', 'insurance-assessor'],
    storageKey: 'insurance-companies-page-size',
  })

  async function seedDefaultGccInsurers() {
    setSeeding(true)
    try {
      const allRes = await fetch('/api/insurance-companies?all=true')
      if (!allRes.ok) {
        toast.error(t('insuranceCompaniesPage.checkFailed'))
        return
      }
      const allCompanies: InsuranceCompany[] = await allRes.json()
      const existingNames = allCompanies.map(c => c.name.toLowerCase())

      const toAdd = defaultGccInsurers.filter(
        insurer => !existingNames.includes(insurer.name.toLowerCase())
      )

      if (toAdd.length === 0) {
        toast.info(t('insuranceCompaniesPage.defaultsExist'))
        return
      }

      for (const insurer of toAdd) {
        await fetch('/api/insurance-companies', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(insurer),
        })
      }

      await fetchCompanies()
      toast.success(t('insuranceCompaniesPage.added', { count: toAdd.length }))
    } catch (error) {
      console.error('Error seeding insurers:', error)
      toast.error(t('insuranceCompaniesPage.addFailed'))
    } finally {
      setSeeding(false)
    }
  }

  async function handleDelete() {
    if (!deleteConfirm.id) return

    try {
      const res = await fetch(`/api/insurance-companies/${deleteConfirm.id}`, { method: 'DELETE' })
      if (res.ok) {
        fetchCompanies()
        toast.success(t('insuranceCompaniesPage.deleted'))
      } else {
        const data = await res.json()
        toast.error(data.error || t('insuranceCompaniesPage.deleteFailed'))
      }
    } catch (error) {
      console.error('Error deleting insurance company:', error)
      toast.error(t('insuranceCompaniesPage.deleteFailed'))
    } finally {
      setDeleteConfirm({ open: false, id: null, name: '' })
    }
  }

  function handleEdit(company: InsuranceCompany) {
    setEditingCompany(company)
    setShowModal(true)
  }

  function handleCloseModal() {
    setShowModal(false)
    setEditingCompany(null)
  }

  if (loading && companies.length === 0) {
    return <PageLoading text={t('insuranceCompaniesPage.loading')} />
  }

  return (
    <ListPageLayout
      module={t('shared.module')}
      moduleHref="/auto-service"
      title={t('insuranceCompaniesPage.title')}
      actionContent={
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            onClick={seedDefaultGccInsurers}
            disabled={seeding}
            className="h-auto min-h-[44px] xl:min-h-0 px-3 py-1.5 border border-pp-border-strong bg-pp-surface text-pp-fg shadow-none hover:bg-pp-surface-2 active:bg-pp-surface-3"
          >
            <Building2 size={18} className="me-1" />
            {seeding ? t('insuranceCompaniesPage.seeding') : t('insuranceCompaniesPage.seed')}
          </Button>
          <Button
            onClick={() => setShowModal(true)}
            className="h-auto min-h-[44px] xl:min-h-0 px-3 py-1.5 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
          >
            <Plus size={18} className="me-1" />
            {t('insuranceCompaniesPage.addCompany')}
          </Button>
        </div>
      }
      search={search}
      setSearch={setSearch}
      onRefresh={fetchCompanies}
      searchPlaceholder={t('insuranceCompaniesPage.search')}
    >
      <div className="bg-pp-surface rounded border border-pp-border overflow-x-auto list-container-xl">
        <table className="w-full text-xs sm:text-sm">
          <caption className="sr-only">{t('insuranceCompaniesPage.listCaption')}</caption>
          <thead className="bg-pp-surface-2 table-sticky-header">
            <tr>
              <th scope="col" className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('insuranceCompaniesPage.company')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('insuranceCompaniesPage.contact')}</th>
              <th scope="col" className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('insuranceCompaniesPage.hotline')}</th>
              <th scope="col" className="px-4 py-3 text-center text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('insuranceCompaniesPage.partner')}</th>
              <th scope="col" className="px-4 py-3 text-end text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('insuranceCompaniesPage.threshold')}</th>
              <th scope="col" className="px-4 py-3 text-center text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('insuranceCompaniesPage.status')}</th>
              <th scope="col" className="px-4 py-3 text-end text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('insuranceCompaniesPage.actions')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-pp-border">
            {companies.length === 0 ? (
              <tr>
                <td colSpan={7}>
                  <EmptyState
                    icon={<Building2 size={24} />}
                    title={search ? t('insuranceCompaniesPage.noResults') : t('insuranceCompaniesPage.empty')}
                    description={search ? t('insuranceCompaniesPage.searchHint') : t('insuranceCompaniesPage.emptyHint')}
                    action={
                      !search && (
                        <Button
                          onClick={() => setShowModal(true)}
                          size="sm"
                          className="h-auto min-h-[44px] xl:min-h-0 px-3 py-1.5 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
                        >
                          <Plus size={16} className="me-1" />
                          {t('insuranceCompaniesPage.addCompany')}
                        </Button>
                      )
                    }
                  />
                </td>
              </tr>
            ) : (
              companies.map((company) => (
                <tr key={company.id} className="hover:bg-pp-surface-2 transition-colors">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 bg-pp-info-soft rounded-full flex items-center justify-center flex-shrink-0">
                        <Building2 className="w-5 h-5 text-pp-info" />
                      </div>
                      <div>
                        <div className="font-medium text-pp-fg">{company.name}</div>
                        {company.shortName && (
                          <div className="text-xs text-pp-fg-muted">{company.shortName}</div>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="space-y-1">
                      {company.phone && (
                        <div className="flex items-center gap-1.5 text-sm text-pp-fg-soft">
                          <Phone size={14} className="text-pp-fg-muted" />
                          <span><bdi dir="ltr">{company.phone}</bdi></span>
                        </div>
                      )}
                      {company.email && (
                        <div className="flex items-center gap-1.5 text-sm text-pp-fg-soft">
                          <Mail size={14} className="text-pp-fg-muted" />
                          <span><bdi dir="ltr">{company.email}</bdi></span>
                        </div>
                      )}
                      {!company.phone && !company.email && (
                        <span className="text-sm text-pp-fg-muted">-</span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-sm text-pp-fg-soft">
                    {company.claimHotline ? <bdi dir="ltr">{company.claimHotline}</bdi> : '-'}
                  </td>
                  <td className="px-4 py-3 text-center">
                    {company.isPartnerGarage && (
                      <CheckCircle className="inline text-pp-success" size={18} />
                    )}
                  </td>
                  <td className="px-4 py-3 text-end text-sm text-pp-fg-soft tabular-nums">
                    {company.estimateThreshold
                      ? <>{currency} <bdi dir="ltr">{parseFloat(company.estimateThreshold).toLocaleString()}</bdi></>
                      : '-'}
                  </td>
                  <td className="px-4 py-3 text-center">
                    <StatusBadge status={company.isActive ? 'active' : 'inactive'} size="sm" />
                  </td>
                  <td className="px-4 py-3 text-end whitespace-nowrap">
                    <button
                      onClick={() => handleEdit(company)}
                      aria-label={t('insuranceCompaniesPage.editCompany', { name: company.name })}
                      className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 text-pp-fg-muted hover:text-pp-accent hover:bg-pp-accent-soft rounded transition-colors"
                    >
                      <Pencil size={16} />
                    </button>
                    <button
                      onClick={() => setDeleteConfirm({ open: true, id: company.id, name: company.name })}
                      aria-label={t('insuranceCompaniesPage.deleteCompany', { name: company.name })}
                      className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-1.5 text-pp-fg-muted hover:text-pp-danger hover:bg-pp-danger-soft rounded ms-1 transition-colors"
                    >
                      <Trash2 size={16} />
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
        <Pagination
          page={pagination.page}
          pageSize={pagination.pageSize}
          total={pagination.total}
          totalPages={pagination.totalPages}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          className="border-t border-pp-border px-4 pagination-sticky"
        />
      </div>

      <InsuranceCompanyFormModal
        isOpen={showModal}
        onClose={handleCloseModal}
        onSaved={() => {
          fetchCompanies()
          handleCloseModal()
        }}
        editCompany={editingCompany}
      />

      <ConfirmModal
        isOpen={deleteConfirm.open}
        onClose={() => setDeleteConfirm({ open: false, id: null, name: '' })}
        onConfirm={handleDelete}
        title={t('insuranceCompaniesPage.deleteTitle')}
        message={t('insuranceCompaniesPage.deleteMessage', { name: deleteConfirm.name })}
        confirmText={t('insuranceCompaniesPage.delete')}
        variant="danger"
      />
    </ListPageLayout>
  )
}
