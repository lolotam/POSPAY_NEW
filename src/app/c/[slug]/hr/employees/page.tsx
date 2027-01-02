'use client'

import { useState, useCallback, useRef } from 'react'
import { useSession } from 'next-auth/react'
import { useTranslations } from 'next-intl'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import { useEffectivePermissions } from '@/hooks/useEffectivePermissions'
import { hasResolvedPermission } from '@/hooks/usePermission'
import { moneyInputStep } from '@/lib/money'
import { usePaginatedData } from '@/hooks'
import { useCurrency } from '@/hooks/useCurrency'
import { displayMoney, moneyText } from '@/lib/utils/money-values'
import { useRealtimeData } from '@/hooks/useRealtimeData'
import { toast } from '@/components/ui/toast'
import { Pagination } from '@/components/ui/pagination'
import { Modal, ModalFooter } from '@/components/ui/modal'
import { FormField, FormInput, FormSelect, FormTextarea, FormSection } from '@/components/ui/form-elements'
import { Breadcrumb } from '@/components/ui/page-header'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Users, Plus, Edit2, Loader2, Search, Filter, ShieldX } from 'lucide-react'

// ============================================
// TYPES
// ============================================

interface EmployeeProfile {
  id: string
  tenantId: string
  userId: string
  employeeCode: string | null
  employmentType: string
  employmentStatus: string
  department: string | null
  designation: string | null
  hireDate: string | null
  baseSalary: string
  salaryFrequency: string
  fullName: string | null
  email: string | null
  role: string | null
  createdAt: string
  updatedAt: string | null
}

interface UserOption {
  id: string
  fullName: string
}

interface EmployeeFormData {
  userId: string
  employeeCode: string
  employmentType: string
  employmentStatus: string
  department: string
  designation: string
  hireDate: string
  baseSalary: string
  salaryFrequency: string
  bankName: string
  bankBranch: string
  bankAccountNumber: string
  bankAccountName: string
  taxId: string
  taxIdType: string
  socialSecurityId: string
  socialSecurityIdType: string
  employerContributionId: string
  employerContributionIdType: string
  dateOfBirth: string
  gender: string
  emergencyContactName: string
  emergencyContactPhone: string
  address: string
  notes: string
}

// ============================================
// CONSTANTS
// ============================================

const statusColors: Record<string, string> = {
  active: 'bg-pp-success-soft text-pp-success',
  on_leave: 'bg-pp-warning-soft text-pp-warning',
  suspended: 'bg-pp-danger-soft text-pp-danger',
  terminated: 'bg-pp-surface-2 text-pp-fg',
  resigned: 'border border-pp-border-strong text-pp-fg-soft',
}

const emptyFormData: EmployeeFormData = {
  userId: '',
  employeeCode: '',
  employmentType: 'full_time',
  employmentStatus: 'active',
  department: '',
  designation: '',
  hireDate: '',
  baseSalary: '',
  salaryFrequency: 'monthly',
  bankName: '',
  bankBranch: '',
  bankAccountNumber: '',
  bankAccountName: '',
  taxId: '',
  taxIdType: '',
  socialSecurityId: '',
  socialSecurityIdType: '',
  employerContributionId: '',
  employerContributionIdType: '',
  dateOfBirth: '',
  gender: '',
  emergencyContactName: '',
  emergencyContactPhone: '',
  address: '',
  notes: '',
}

function formatAmount(value: string | number, currency: string): string {
  return displayMoney(value, currency)
}

// ============================================
// PAGE COMPONENT
// ============================================

function EmployeesPageInner() {
  const t = useTranslations('staff')
  const { currency } = useCurrency()
  const [statusFilter, setStatusFilter] = useState<string>('all')
  const [showModal, setShowModal] = useState(false)
  const [editingEmployee, setEditingEmployee] = useState<EmployeeProfile | null>(null)
  const [formData, setFormData] = useState<EmployeeFormData>(emptyFormData)
  const [submitting, setSubmitting] = useState(false)
  const [userOptions, setUserOptions] = useState<UserOption[]>([])
  const [loadingUsers, setLoadingUsers] = useState(false)
  const editRequest = useRef(0)

  // The stored status codes stay the payload; only the caption is translated.
  const statusLabels: Record<string, string> = {
    active: t('common.status.active'),
    on_leave: t('common.status.onLeave'),
    suspended: t('common.status.suspended'),
    terminated: t('common.status.terminated'),
    resigned: t('common.status.resigned'),
  }

  // ============================================
  // DATA FETCHING
  // ============================================

  const {
    data: employees,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<EmployeeProfile>({
    endpoint: '/api/employee-profiles',
    entityType: 'employee-profile',
    storageKey: 'employees-page-size',
    additionalParams: statusFilter !== 'all' ? { status: statusFilter } : undefined,
  })

  // Fetch users list for the user dropdown
  const fetchUsers = useCallback(async () => {
    setLoadingUsers(true)
    try {
      // The staff directory answers the id, the name and the role of every
      // active colleague: it is enough to pick the user of an employee file,
      // and it asks no Manage Users of the person who creates it.
      const res = await fetch('/api/users/directory')
      if (res.ok) {
        const data = await res.json()
        const list = Array.isArray(data) ? data : data.data || []
        setUserOptions(list.map((u: { id: string; name?: string; fullName?: string }) => ({
          id: u.id,
          fullName: u.name || u.fullName || '',
        })))
      }
    } catch (error) {
      console.error('Error fetching users:', error)
    } finally {
      setLoadingUsers(false)
    }
  }, [])

  // Fetch full employee profile when editing (to get bank/statutory details)
  const fetchEmployeeDetail = useCallback(async (id: string) => {
    try {
      const res = await fetch(`/api/employee-profiles/${id}`)
      if (res.ok) {
        const data = await res.json()
        return data
      }
    } catch (error) {
      console.error('Error fetching employee detail:', error)
    }
    return null
  }, [])

  // Refresh on realtime for balance history etc.
  useRealtimeData(refresh, {
    entityType: 'employee-profile',
    refreshOnMount: false,
  })

  // ============================================
  // MODAL HANDLERS
  // ============================================

  function openCreateModal() {
    editRequest.current += 1
    setEditingEmployee(null)
    setFormData(emptyFormData)
    setShowModal(true)
    fetchUsers()
  }

  async function openEditModal(employee: EmployeeProfile) {
    const request = ++editRequest.current
    setShowModal(false)
    setEditingEmployee(employee)
    fetchUsers()

    // Fetch full detail (includes bank/statutory fields)
    const detail = await fetchEmployeeDetail(employee.id)
    if (request !== editRequest.current) return
    if (!detail || typeof detail !== 'object' || Array.isArray(detail)) {
      setEditingEmployee(null)
      toast.error(t('employees.messages.loadFailed'))
      return
    }

    setFormData({
      userId: employee.userId,
      employeeCode: employee.employeeCode || '',
      employmentType: employee.employmentType || 'full_time',
      employmentStatus: employee.employmentStatus || 'active',
      department: employee.department || '',
      designation: employee.designation || '',
      hireDate: employee.hireDate || '',
      baseSalary: employee.baseSalary || '',
      salaryFrequency: employee.salaryFrequency || 'monthly',
      bankName: detail?.bankName || '',
      bankBranch: detail?.bankBranch || '',
      bankAccountNumber: detail?.bankAccountNumber || '',
      bankAccountName: detail?.bankAccountName || '',
      taxId: detail?.taxId || '',
      taxIdType: detail?.taxIdType || '',
      socialSecurityId: detail?.socialSecurityId || '',
      socialSecurityIdType: detail?.socialSecurityIdType || '',
      employerContributionId: detail?.employerContributionId || '',
      employerContributionIdType: detail?.employerContributionIdType || '',
      dateOfBirth: detail?.dateOfBirth || '',
      gender: detail?.gender || '',
      emergencyContactName: detail?.emergencyContactName || '',
      emergencyContactPhone: detail?.emergencyContactPhone || '',
      address: detail?.address || '',
      notes: detail?.notes || '',
    })

    setShowModal(true)
  }

  function closeModal() {
    editRequest.current += 1
    setShowModal(false)
    setEditingEmployee(null)
    setFormData(emptyFormData)
  }

  // ============================================
  // FORM SUBMIT
  // ============================================

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()

    if (!editingEmployee && !formData.userId) {
      toast.error(t('employees.messages.selectUserRequired'))
      return
    }

    setSubmitting(true)

    try {
      const payload: Record<string, unknown> = {
        userId: formData.userId,
        employeeCode: formData.employeeCode || null,
        employmentType: formData.employmentType,
        employmentStatus: formData.employmentStatus,
        department: formData.department || null,
        designation: formData.designation || null,
        hireDate: formData.hireDate || null,
        baseSalary: formData.baseSalary || '0',
        salaryFrequency: formData.salaryFrequency,
        bankName: formData.bankName || null,
        bankBranch: formData.bankBranch || null,
        bankAccountNumber: formData.bankAccountNumber || null,
        bankAccountName: formData.bankAccountName || null,
        taxId: formData.taxId || null,
        taxIdType: formData.taxIdType || null,
        socialSecurityId: formData.socialSecurityId || null,
        socialSecurityIdType: formData.socialSecurityIdType || null,
        employerContributionId: formData.employerContributionId || null,
        employerContributionIdType: formData.employerContributionIdType || null,
        dateOfBirth: formData.dateOfBirth || null,
        gender: formData.gender || null,
        emergencyContactName: formData.emergencyContactName || null,
        emergencyContactPhone: formData.emergencyContactPhone || null,
        address: formData.address || null,
        notes: formData.notes || null,
      }

      if (editingEmployee) {
        payload.expectedUpdatedAt = editingEmployee.updatedAt
        const res = await fetch(`/api/employee-profiles/${editingEmployee.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })

        if (res.status === 409) {
          toast.error(t('employees.messages.conflict'))
          return
        }

        if (res.ok) {
          toast.success(t('employees.messages.updated'))
          closeModal()
          refresh()
        } else {
          const data = await res.json()
          toast.error(data.error || t('employees.messages.updateFailed'))
        }
      } else {
        const res = await fetch('/api/employee-profiles', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })

        if (res.ok) {
          toast.success(t('employees.messages.created'))
          closeModal()
          refresh()
        } else {
          const data = await res.json()
          toast.error(data.error || t('employees.messages.createFailed'))
        }
      }
    } catch {
      toast.error(t('employees.messages.saveFailed'))
    } finally {
      setSubmitting(false)
    }
  }

  // ============================================
  // HELPERS
  // ============================================

  function updateForm(field: keyof EmployeeFormData, value: string) {
    setFormData((prev) => ({ ...prev, [field]: value }))
  }

  // ============================================
  // RENDER
  // ============================================

  return (
    <>
      <div className="p-4 lg:p-6 space-y-4">
        {/* Breadcrumb */}
        <Breadcrumb
          items={[
            { label: t('common.breadcrumb.hr'), href: '/hr' },
            { label: t('employees.title') },
          ]}
        />

        {/* Page header */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 bg-pp-info-soft rounded flex items-center justify-center flex-shrink-0">
              <Users size={20} className="text-pp-primary" />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl font-semibold text-pp-fg">{t('employees.title')}</h1>
              <p className="text-sm text-pp-fg-muted">
                {t('employees.subtitle')}
              </p>
            </div>
          </div>
          <Button
            type="button"
            onClick={openCreateModal}
            className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 flex items-center gap-1.5 px-3 py-2 bg-pp-primary text-pp-primary-fg text-sm font-medium hover:bg-pp-primary-hover"
          >
            <Plus size={16} />
            {t('employees.addEmployee')}
          </Button>
        </div>

        {/* Toolbar: Search + Filter */}
        <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3">
          {/* Search */}
          <div className="relative flex-1 w-full sm:max-w-sm">
            <Search size={16} className="absolute start-3 top-1/2 -translate-y-1/2 text-pp-fg-muted pointer-events-none" />
            <Input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('employees.searchPlaceholder')}
              aria-label={t('employees.searchPlaceholder')}
              className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 w-full ps-9 pe-3 py-2 text-sm bg-pp-surface text-pp-fg border border-pp-border-strong placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
            />
          </div>

          {/* Status filter */}
          <div className="flex items-center gap-2">
            <Filter size={16} className="text-pp-fg-muted" />
            <select
              value={statusFilter}
              aria-label={t('employees.columns.status')}
              onChange={(e) => {
                setStatusFilter(e.target.value)
                setPage(1)
              }}
              className="min-h-[44px] xl:min-h-0 px-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-primary"
            >
              <option value="all">{t('employees.allStatuses')}</option>
              <option value="active">{t('common.status.active')}</option>
              <option value="on_leave">{t('common.status.onLeave')}</option>
              <option value="suspended">{t('common.status.suspended')}</option>
              <option value="terminated">{t('common.status.terminated')}</option>
              <option value="resigned">{t('common.status.resigned')}</option>
            </select>
          </div>
        </div>

        {/* Table */}
        <div className="bg-pp-surface rounded border border-pp-border">
          {loading && employees.length === 0 ? (
            <div className="p-8 text-center text-pp-fg-muted">
              <Loader2 size={24} className="animate-spin mx-auto mb-2" />
              {t('employees.loading')}
            </div>
          ) : employees.length === 0 ? (
            <div className="p-8 text-center text-pp-fg-muted">
              {search || statusFilter !== 'all'
                ? t('employees.emptyFiltered')
                : t('employees.emptyNone', { action: t('employees.addEmployee') })}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead className="table-sticky-header bg-pp-surface-2 border-b border-pp-border">
                  <tr>
                    <th className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                      {t('employees.columns.employeeCode')}
                    </th>
                    <th className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                      {t('employees.columns.name')}
                    </th>
                    <th className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                      {t('employees.columns.email')}
                    </th>
                    <th className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                      {t('employees.columns.department')}
                    </th>
                    <th className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                      {t('employees.columns.designation')}
                    </th>
                    <th className="px-4 py-3 text-center text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                      {t('employees.columns.status')}
                    </th>
                    <th className="px-4 py-3 text-end text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                      {t('employees.columns.baseSalary')}
                    </th>
                    <th className="px-4 py-3 text-end text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                      {t('employees.columns.actions')}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-pp-border">
                  {employees.map((emp) => (
                    <tr
                      key={emp.id}
                      className="hover:bg-pp-surface-2 transition-colors"
                    >
                      <td className="px-4 py-3 text-sm text-pp-fg font-mono">
                        <bdi dir="ltr">{emp.employeeCode || '-'}</bdi>
                      </td>
                      <td className="px-4 py-3">
                        <div className="text-sm font-medium text-pp-fg">
                          {emp.fullName || '-'}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-sm text-pp-fg-soft">
                        <bdi dir="ltr">{emp.email || '-'}</bdi>
                      </td>
                      <td className="px-4 py-3 text-sm text-pp-fg-soft">
                        {emp.department || '-'}
                      </td>
                      <td className="px-4 py-3 text-sm text-pp-fg-soft">
                        {emp.designation || '-'}
                      </td>
                      <td className="px-4 py-3 text-center">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${
                            statusColors[emp.employmentStatus] || 'bg-pp-surface-2 text-pp-fg'
                          }`}
                        >
                          {statusLabels[emp.employmentStatus] || emp.employmentStatus}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-sm text-end text-pp-fg font-medium">
                        {formatAmount(emp.baseSalary || '0', currency)}
                      </td>
                      <td className="px-4 py-3 text-end">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={() => openEditModal(emp)}
                          className="h-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 text-pp-fg-muted hover:text-pp-info hover:bg-pp-info-soft"
                          title={t('employees.editAction')}
                          aria-label={t('employees.editAction')}
                        >
                          <Edit2 size={16} />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pagination
            page={pagination.page}
            pageSize={pagination.pageSize}
            total={pagination.total}
            totalPages={pagination.totalPages}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
            className="border-t border-pp-border px-4"
          />
        </div>
      </div>

      {/* Create/Edit Modal */}
      <Modal
        isOpen={showModal}
        onClose={closeModal}
        title={editingEmployee ? t('employees.editEmployee') : t('employees.addEmployee')}
        size="xl"
        footer={
          <ModalFooter>
            <Button
              type="button"
              variant="outline"
              onClick={closeModal}
              className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-4 py-2 text-sm border border-pp-border rounded hover:bg-pp-surface-2 text-pp-fg-soft"
            >
              {t('common.actions.cancel')}
            </Button>
            <Button
              type="button"
              onClick={handleSubmit as unknown as () => void}
              disabled={submitting}
              className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-4 py-2 text-sm bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50 flex items-center gap-2"
            >
              {submitting && <Loader2 size={16} className="animate-spin" />}
              {editingEmployee ? t('employees.updateEmployee') : t('employees.createEmployee')}
            </Button>
          </ModalFooter>
        }
      >
        <form onSubmit={handleSubmit} id="employee-form" className="space-y-6">
          {/* Basic Information */}
          <FormSection title={t('employees.sections.basic')} columns={2}>
            <FormField label={t('employees.fields.user')} required>
              <FormSelect
                value={formData.userId}
                onChange={(e) => updateForm('userId', e.target.value)}
                disabled={!!editingEmployee || loadingUsers}
              >
                <option value="">
                  {loadingUsers ? t('employees.loadingUsers') : t('employees.selectUser')}
                </option>
                {userOptions.map((user) => (
                  <option key={user.id} value={user.id}>
                    {user.fullName}
                  </option>
                ))}
              </FormSelect>
            </FormField>

            <FormField label={t('employees.fields.employeeCode')}>
              <FormInput
                value={formData.employeeCode}
                onChange={(e) => updateForm('employeeCode', e.target.value)}
                placeholder={t('employees.placeholders.employeeCode')}
              />
            </FormField>

            <FormField label={t('employees.fields.employmentType')}>
              <FormSelect
                value={formData.employmentType}
                onChange={(e) => updateForm('employmentType', e.target.value)}
              >
                <option value="full_time">{t('employees.employmentTypes.fullTime')}</option>
                <option value="part_time">{t('employees.employmentTypes.partTime')}</option>
                <option value="contract">{t('employees.employmentTypes.contract')}</option>
                <option value="intern">{t('employees.employmentTypes.intern')}</option>
                <option value="probation">{t('employees.employmentTypes.probation')}</option>
              </FormSelect>
            </FormField>

            <FormField label={t('employees.fields.employmentStatus')}>
              <FormSelect
                value={formData.employmentStatus}
                onChange={(e) => updateForm('employmentStatus', e.target.value)}
              >
                <option value="active">{t('common.status.active')}</option>
                <option value="on_leave">{t('common.status.onLeave')}</option>
                <option value="suspended">{t('common.status.suspended')}</option>
                <option value="terminated">{t('common.status.terminated')}</option>
                <option value="resigned">{t('common.status.resigned')}</option>
              </FormSelect>
            </FormField>

            <FormField label={t('employees.fields.department')}>
              <FormInput
                value={formData.department}
                onChange={(e) => updateForm('department', e.target.value)}
                placeholder={t('employees.placeholders.department')}
              />
            </FormField>

            <FormField label={t('employees.fields.designation')}>
              <FormInput
                value={formData.designation}
                onChange={(e) => updateForm('designation', e.target.value)}
                placeholder={t('employees.placeholders.designation')}
              />
            </FormField>
          </FormSection>

          {/* Compensation */}
          <FormSection title={t('employees.sections.compensation')} columns={3}>
            <FormField label={t('employees.fields.hireDate')}>
              <FormInput
                type="date"
                value={formData.hireDate}
                onChange={(e) => updateForm('hireDate', e.target.value)}
              />
            </FormField>

            <FormField label={t('employees.fields.baseSalary')}>
              <FormInput
                type="number"
                step={moneyInputStep(currency)}
                min="0"
                value={formData.baseSalary}
                onChange={(e) => updateForm('baseSalary', e.target.value)}
                placeholder={moneyText(0, currency)}
              />
            </FormField>

            <FormField label={t('employees.fields.salaryFrequency')}>
              <FormSelect
                value={formData.salaryFrequency}
                onChange={(e) => updateForm('salaryFrequency', e.target.value)}
              >
                <option value="monthly">{t('employees.salaryFrequencies.monthly')}</option>
                <option value="biweekly">{t('employees.salaryFrequencies.biWeekly')}</option>
                <option value="weekly">{t('employees.salaryFrequencies.weekly')}</option>
                <option value="daily">{t('employees.salaryFrequencies.daily')}</option>
              </FormSelect>
            </FormField>
          </FormSection>

          {/* Bank Details */}
          <FormSection title={t('employees.sections.bank')} columns={2}>
            <FormField label={t('employees.fields.bankName')}>
              <FormInput
                value={formData.bankName}
                onChange={(e) => updateForm('bankName', e.target.value)}
                placeholder={t('employees.placeholders.bankName')}
              />
            </FormField>

            <FormField label={t('employees.fields.branch')}>
              <FormInput
                value={formData.bankBranch}
                onChange={(e) => updateForm('bankBranch', e.target.value)}
                placeholder={t('employees.placeholders.branch')}
              />
            </FormField>

            <FormField label={t('employees.fields.accountNumber')}>
              <FormInput
                value={formData.bankAccountNumber}
                onChange={(e) => updateForm('bankAccountNumber', e.target.value)}
                placeholder={t('employees.placeholders.accountNumber')}
              />
            </FormField>

            <FormField label={t('employees.fields.accountName')}>
              <FormInput
                value={formData.bankAccountName}
                onChange={(e) => updateForm('bankAccountName', e.target.value)}
                placeholder={t('employees.placeholders.accountName')}
              />
            </FormField>
          </FormSection>

          {/* Statutory IDs */}
          <FormSection title={t('employees.sections.statutory')} columns={2}>
            <FormField label={t('employees.fields.taxId')}>
              <FormInput
                value={formData.taxId}
                onChange={(e) => updateForm('taxId', e.target.value)}
                placeholder={t('employees.placeholders.taxId')}
              />
            </FormField>

            <FormField label={t('employees.fields.taxIdType')}>
              <FormInput
                value={formData.taxIdType}
                onChange={(e) => updateForm('taxIdType', e.target.value)}
                placeholder={t('employees.placeholders.taxIdType')}
              />
            </FormField>

            <FormField label={t('employees.fields.socialSecurityId')}>
              <FormInput
                value={formData.socialSecurityId}
                onChange={(e) => updateForm('socialSecurityId', e.target.value)}
                placeholder={t('employees.placeholders.socialSecurityId')}
              />
            </FormField>

            <FormField label={t('employees.fields.socialSecurityIdType')}>
              <FormInput
                value={formData.socialSecurityIdType}
                onChange={(e) => updateForm('socialSecurityIdType', e.target.value)}
                placeholder={t('employees.placeholders.socialSecurityIdType')}
              />
            </FormField>

            <FormField label={t('employees.fields.employerContributionId')}>
              <FormInput
                value={formData.employerContributionId}
                onChange={(e) => updateForm('employerContributionId', e.target.value)}
                placeholder={t('employees.placeholders.employerContributionId')}
              />
            </FormField>

            <FormField label={t('employees.fields.contributionIdType')}>
              <FormInput
                value={formData.employerContributionIdType}
                onChange={(e) => updateForm('employerContributionIdType', e.target.value)}
                placeholder={t('employees.placeholders.contributionIdType')}
              />
            </FormField>
          </FormSection>

          {/* Personal Information */}
          <FormSection title={t('employees.sections.personal')} columns={2}>
            <FormField label={t('employees.fields.dateOfBirth')}>
              <FormInput
                type="date"
                value={formData.dateOfBirth}
                onChange={(e) => updateForm('dateOfBirth', e.target.value)}
              />
            </FormField>

            <FormField label={t('employees.fields.gender')}>
              <FormSelect
                value={formData.gender}
                onChange={(e) => updateForm('gender', e.target.value)}
              >
                <option value="">{t('employees.genders.select')}</option>
                <option value="male">{t('employees.genders.male')}</option>
                <option value="female">{t('employees.genders.female')}</option>
                <option value="other">{t('employees.genders.other')}</option>
              </FormSelect>
            </FormField>

            <FormField label={t('employees.fields.emergencyContactName')}>
              <FormInput
                value={formData.emergencyContactName}
                onChange={(e) => updateForm('emergencyContactName', e.target.value)}
                placeholder={t('employees.placeholders.emergencyContactName')}
              />
            </FormField>

            <FormField label={t('employees.fields.emergencyContactPhone')}>
              <FormInput
                value={formData.emergencyContactPhone}
                onChange={(e) => updateForm('emergencyContactPhone', e.target.value)}
                placeholder={t('employees.placeholders.emergencyContactPhone')}
              />
            </FormField>

            <FormField label={t('employees.fields.address')} className="md:col-span-2">
              <FormTextarea
                value={formData.address}
                onChange={(e) => updateForm('address', e.target.value)}
                placeholder={t('employees.placeholders.address')}
                rows={2}
              />
            </FormField>

            <FormField label={t('employees.fields.notes')} className="md:col-span-2">
              <FormTextarea
                value={formData.notes}
                onChange={(e) => updateForm('notes', e.target.value)}
                placeholder={t('employees.placeholders.notes')}
                rows={2}
              />
            </FormField>
          </FormSection>
        </form>
      </Modal>
    </>
  )
}

function EmployeesAccessDenied() {
  const tAuth = useTranslations('auth')
  return (
    <div className="flex flex-col items-center justify-center min-h-[400px] gap-4 px-4">
      <ShieldX size={48} className="text-pp-fg-muted" />
      <h2 className="text-xl font-semibold text-pp-fg-soft">{tAuth('permissionGuard.denied')}</h2>
      <p className="text-pp-fg-muted text-center max-w-md">
        {tAuth('permissionGuard.description')}
      </p>
    </div>
  )
}

/**
 * T02/S121: the single gate of the employee files. The page below mounts
 * only for an authenticated person of this tenant whose current effective
 * map carries manageEmployees. Anything else renders nothing (a session
 * without an identity, or a map that is still loading, stale or failed) or
 * Access Denied (a map that answers false), so no employee read can start
 * from the default of a role or from a grant that is being read again.
 *
 * Hiding and guarding are UX only: the 403 of the API stays the guard.
 */
function EmployeesAccessGate() {
  const { data: session, status } = useSession()
  const { permissions, loading, stale, failed } = useEffectivePermissions(true)
  const userId = session?.user?.id
  const tenantId = session?.user?.tenantId

  if (status !== 'authenticated' || !userId || !tenantId) return null
  if (loading || stale || failed || !permissions) return null
  if (!hasResolvedPermission(permissions, 'manageEmployees')) return <EmployeesAccessDenied />

  return <EmployeesPageInner />
}

export default function EmployeesPage() {
  return (
    <CompanyScopeGuard>
      <EmployeesAccessGate />
    </CompanyScopeGuard>
  )
}
