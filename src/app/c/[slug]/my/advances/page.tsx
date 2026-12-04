'use client'

import { useState } from 'react'
import { moneyInputStep } from '@/lib/money'
import { displayMoney, moneyText } from '@/lib/utils/money-values'
import { usePaginatedData } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { PermissionGuard } from '@/components/auth/PermissionGuard'
import { Pagination } from '@/components/ui/pagination'
import { Breadcrumb } from '@/components/ui/page-header'
import { Modal, ModalFooter } from '@/components/ui/modal'
import { FormField, FormInput, FormLabel } from '@/components/ui/form-elements'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { Loader2, Banknote, Plus } from 'lucide-react'

interface MyAdvance {
  id: string
  advanceNo: string
  requestedAmount: string
  approvedAmount: string | null
  recoveredAmount: string
  balanceAmount: string
  status: string
  createdAt: string
}

const statusColors: Record<string, string> = {
  draft: 'bg-pp-surface-2 text-pp-fg',
  pending_approval: 'bg-pp-warning-soft text-pp-warning',
  approved: 'bg-pp-info-soft text-pp-info',
  disbursed: 'border border-pp-info text-pp-info',
  partially_recovered: 'border border-pp-warning text-pp-warning',
  fully_recovered: 'bg-pp-success-soft text-pp-success',
  cancelled: 'bg-pp-danger-soft text-pp-danger',
}

function fmt(val: string | number | null, currency: string) {
  if (val == null) return '—'
  return displayMoney(val, currency)
}

function statusLabel(status: string) {
  return status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
}

export default function MyAdvancesPage() {
  const { tenantSlug: slug, currency } = useCompany()
  const [showRequestModal, setShowRequestModal] = useState(false)
  const [requesting, setRequesting] = useState(false)
  const [requestForm, setRequestForm] = useState({
    requestedAmount: '',
    purpose: '',
    reason: '',
  })

  const {
    data: advances,
    pagination,
    loading,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<MyAdvance>({
    endpoint: '/api/my/advances',
    entityType: 'employee-advance',
    storageKey: 'my-advances-page-size',
  })

  async function handleRequest() {
    if (!requestForm.requestedAmount) {
      toast.error('Amount is required')
      return
    }
    setRequesting(true)
    try {
      const res = await fetch('/api/my/advances', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requestedAmount: Number(requestForm.requestedAmount),
          purpose: requestForm.purpose || null,
          reason: requestForm.reason || null,
        }),
      })
      if (res.ok) {
        toast.success('Advance request submitted')
        setShowRequestModal(false)
        setRequestForm({ requestedAmount: '', purpose: '', reason: '' })
        refresh()
      } else {
        const err = await res.json()
        toast.error(err.error || 'Failed to submit request')
      }
    } catch {
      toast.error('Failed to submit request')
    } finally {
      setRequesting(false)
    }
  }

  return (
    <PermissionGuard permission="requestAdvance">
      <div className="p-6 space-y-6">
        <Breadcrumb items={[
          { label: 'My Portal', href: `/c/${slug}/my` },
          { label: 'Advances' },
        ]} />

        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">My Advances</h2>
          <button
            onClick={() => setShowRequestModal(true)}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-2 px-4 py-2 bg-pp-primary text-pp-primary-fg rounded text-sm font-medium hover:bg-pp-primary-hover"
          >
            <Plus className="w-4 h-4" />
            Request Advance
          </button>
        </div>

        <div className="bg-pp-surface rounded border border-pp-border">
          {loading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="w-6 h-6 animate-spin text-pp-fg-muted" />
            </div>
          ) : advances.length === 0 ? (
            <div className="text-center py-12 text-pp-fg-muted">
              <Banknote className="w-12 h-12 mx-auto mb-3 text-pp-fg-muted" />
              <p>No advances found</p>
              <p className="text-sm mt-1">Request an advance to get started</p>
            </div>
          ) : (
            <>
              <table className="w-full">
                <thead className="table-sticky-header">
                  <tr className="border-b border-pp-border text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                    <th className="px-4 py-3">Advance No</th>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3 text-end">Requested</th>
                    <th className="px-4 py-3 text-end">Balance</th>
                    <th className="px-4 py-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-pp-border">
                  {advances.map((adv) => (
                    <tr key={adv.id} className="hover:bg-pp-surface-2">
                      <td className="px-4 py-3 text-sm font-mono">{adv.advanceNo}</td>
                      <td className="px-4 py-3 text-sm">{new Date(adv.createdAt).toLocaleDateString()}</td>
                      <td className="px-4 py-3 text-sm text-end">{fmt(adv.requestedAmount, currency)}</td>
                      <td className="px-4 py-3 text-sm text-end font-medium">
                        {Number(adv.balanceAmount) > 0 ? fmt(adv.balanceAmount, currency) : '—'}
                      </td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex px-2 py-0.5 text-xs font-medium rounded-full ${statusColors[adv.status] || ''}`}>
                          {statusLabel(adv.status)}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <Pagination
                page={pagination.page}
                pageSize={pagination.pageSize}
                total={pagination.total}
                totalPages={pagination.totalPages}
                onPageChange={setPage}
                onPageSizeChange={setPageSize}
                className="border-t border-pp-border px-4"
              />
            </>
          )}
        </div>

        <Modal
          isOpen={showRequestModal}
          onClose={() => setShowRequestModal(false)}
          title="Request Advance"
        >
          <div className="space-y-4">
            <FormField>
              <FormLabel required>Amount</FormLabel>
              <FormInput
                type="number"
                step={moneyInputStep(currency)}
                value={requestForm.requestedAmount}
                onChange={(e) => setRequestForm((p) => ({ ...p, requestedAmount: e.target.value }))}
                placeholder={moneyText(0, currency)}
              />
            </FormField>
            <FormField>
              <FormLabel>Purpose</FormLabel>
              <FormInput
                value={requestForm.purpose}
                onChange={(e) => setRequestForm((p) => ({ ...p, purpose: e.target.value }))}
                placeholder="e.g. Medical, Housing, Education"
              />
            </FormField>
            <FormField>
              <FormLabel>Reason</FormLabel>
              <textarea
                value={requestForm.reason}
                onChange={(e) => setRequestForm((p) => ({ ...p, reason: e.target.value }))}
                className="w-full px-3 py-2 border border-pp-border-strong rounded text-sm"
                rows={3}
                placeholder="Reason for requesting the advance..."
              />
            </FormField>
            <p className="text-sm text-pp-fg-muted">
              Your request will be submitted for approval.
            </p>
          </div>
          <ModalFooter>
            <button
              onClick={() => setShowRequestModal(false)}
              className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center px-4 py-2 text-sm border border-pp-border rounded hover:bg-pp-surface-2"
            >
              Cancel
            </button>
            <button
              onClick={handleRequest}
              disabled={requesting}
              className="min-h-[44px] xl:min-h-0 px-4 py-2 text-sm bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50 flex items-center gap-2"
            >
              {requesting && <Loader2 className="w-4 h-4 animate-spin" />}
              Submit Request
            </button>
          </ModalFooter>
        </Modal>
      </div>
    </PermissionGuard>
  )
}
