'use client'

import { useState, useCallback } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Home, ChevronRight, Plus, ClipboardCheck, Loader2 } from 'lucide-react'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { usePaginatedData } from '@/hooks'
import { Pagination } from '@/components/ui/pagination'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/toast'
import { formatDate } from '@/lib/utils/date-format'

interface StockTake {
  id: string
  countNo: string
  warehouseId: string
  warehouseName: string | null
  status: string
  countType: string
  totalItems: number
  itemsCounted: number
  varianceCount: number
  totalVarianceValue: string
  createdByName: string | null
  createdAt: string
  completedAt: string | null
}

interface WarehouseOption {
  id: string
  name: string
}

const statusConfig: Record<string, { label: string; color: string; bg: string }> = {
  draft: { label: 'Draft', color: 'text-pp-danger', bg: 'bg-pp-danger-soft' },
  in_progress: { label: 'In Progress', color: 'text-pp-primary', bg: 'bg-pp-info-soft' },
  pending_review: { label: 'Pending Review', color: 'text-pp-warning', bg: 'bg-pp-warning-soft' },
  completed: { label: 'Completed', color: 'text-pp-success', bg: 'bg-pp-success-soft' },
  cancelled: { label: 'Cancelled', color: 'text-pp-fg-muted', bg: 'bg-pp-surface-2' },
}

export default function StockTakesPage() {
  const router = useRouter()
  const { tenantSlug } = useCompany()
  const [statusFilter, setStatusFilter] = useState('')
  const [warehouses, setWarehouses] = useState<WarehouseOption[]>([])
  const [warehouseFilter, _setWarehouseFilter] = useState('')
  const [creating, setCreating] = useState(false)
  const [showCreateForm, setShowCreateForm] = useState(false)
  const [createWarehouseId, setCreateWarehouseId] = useState('')

  const {
    data: stockTakes,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh: _refresh,
  } = usePaginatedData<StockTake>({
    endpoint: '/api/stock-takes',
    entityType: 'stock-take',
    storageKey: 'stock-takes-page-size',
    additionalParams: {
      ...(statusFilter ? { status: statusFilter } : {}),
      ...(warehouseFilter ? { warehouseId: warehouseFilter } : {}),
    },
  })

  // Fetch warehouses for filter and create form
  const fetchWarehouses = useCallback(async () => {
    const res = await fetch('/api/warehouses?all=true')
    if (res.ok) {
      const data = await res.json()
      setWarehouses(Array.isArray(data) ? data : data.data || [])
    }
  }, [])

  useState(() => { fetchWarehouses() })

  async function handleCreate() {
    if (!createWarehouseId) {
      toast.error('Please select a warehouse')
      return
    }
    setCreating(true)
    try {
      const res = await fetch('/api/stock-takes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ warehouseId: createWarehouseId }),
      })
      if (res.ok) {
        const data = await res.json()
        toast.success(`Stock take ${data.countNo} created`)
        router.push(`/c/${tenantSlug}/stock-takes/${data.id}`)
      } else {
        const err = await res.json()
        toast.error(err.error || 'Failed to create stock take')
      }
    } catch {
      toast.error('Error creating stock take')
    } finally {
      setCreating(false)
    }
  }

  return (
    <div className="space-y-4 p-4 max-w-7xl mx-auto">
      {/* Breadcrumb */}
      <div className="text-sm text-pp-fg-muted flex items-center gap-2">
        <Link href={`/c/${tenantSlug}/dashboard`} aria-label="Dashboard" className="hover:text-pp-primary inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0"><Home size={14} /></Link>
        <ChevronRight size={14} className="rtl:-scale-x-100" />
        <Link href={`/c/${tenantSlug}/stock`} className="hover:text-pp-primary inline-flex items-center min-h-[44px] xl:min-h-0">Stock</Link>
        <ChevronRight size={14} className="rtl:-scale-x-100" />
        <span>Stock Takes</span>
      </div>

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-pp-info-soft rounded">
            <ClipboardCheck size={20} className="text-pp-info" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-pp-fg">Stock Takes</h1>
            <p className="text-sm text-pp-fg-muted">Physical inventory counts and reconciliation</p>
          </div>
        </div>
        <Button
          onClick={() => setShowCreateForm(!showCreateForm)}
          className="h-auto min-h-[44px] xl:min-h-0 flex items-center gap-2 px-4 py-2 bg-pp-primary text-pp-primary-fg rounded text-sm hover:bg-pp-primary-hover active:bg-pp-primary-hover"
        >
          <Plus size={16} />
          New Stock Take
        </Button>
      </div>

      {/* Create form */}
      {showCreateForm && (
        <div className="bg-pp-surface rounded border border-pp-border p-4">
          <h3 className="text-sm font-medium text-pp-fg mb-3">New Stock Take</h3>
          <div className="flex flex-col sm:flex-row sm:items-end gap-4">
            <div className="w-full sm:flex-1 sm:max-w-xs">
              <label className="block text-xs text-pp-fg-muted mb-1">Warehouse</label>
              <select
                value={createWarehouseId}
                onChange={(e) => setCreateWarehouseId(e.target.value)}
                className="w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg"
              >
                <option value="">Select warehouse...</option>
                {warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                onClick={handleCreate}
                disabled={creating || !createWarehouseId}
                className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-info text-pp-primary-fg rounded text-sm hover:bg-pp-info active:bg-pp-info disabled:opacity-50 flex items-center gap-2"
              >
                {creating ? <Loader2 size={16} className="animate-spin" /> : <ClipboardCheck size={16} />}
                Create
              </Button>
              <Button
                variant="outline"
                onClick={() => setShowCreateForm(false)}
                className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-surface border-pp-border text-pp-fg-soft rounded text-sm hover:bg-pp-surface-2 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
              >
                Cancel
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
        <Input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search by count number..."
          className="h-auto min-h-[44px] xl:min-h-0 w-full sm:flex-1 sm:max-w-xs border-pp-border rounded px-3 py-2 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary dark:bg-pp-surface"
        />
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="w-full sm:w-auto min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg"
        >
          <option value="">All Statuses</option>
          {Object.entries(statusConfig).map(([key, cfg]) => (
            <option key={key} value={key}>{cfg.label}</option>
          ))}
        </select>
      </div>

      {/* Table */}
      <div className="bg-pp-surface rounded border border-pp-border">
        <div className="overflow-x-auto">
          <table className="w-full text-xs md:text-sm">
            <thead>
              <tr className="border-b border-pp-border bg-pp-surface-2">
                <th className="text-start px-4 py-3 text-xs font-medium text-pp-fg-muted uppercase">Count No</th>
                <th className="text-start px-4 py-3 text-xs font-medium text-pp-fg-muted uppercase">Warehouse</th>
                <th className="text-start px-4 py-3 text-xs font-medium text-pp-fg-muted uppercase">Status</th>
                <th className="text-center px-4 py-3 text-xs font-medium text-pp-fg-muted uppercase">Progress</th>
                <th className="text-end px-4 py-3 text-xs font-medium text-pp-fg-muted uppercase">Variance</th>
                <th className="text-start px-4 py-3 text-xs font-medium text-pp-fg-muted uppercase">Created</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-pp-border">
              {loading && stockTakes.length === 0 ? (
                <tr><td colSpan={6} className="px-4 py-8 text-center text-pp-fg-muted"><Loader2 size={20} className="animate-spin mx-auto" /></td></tr>
              ) : stockTakes.length === 0 ? (
                <tr><td colSpan={6} className="px-4 py-8 text-center text-pp-fg-muted">No stock takes found</td></tr>
              ) : (
                stockTakes.map((st) => {
                  const status = statusConfig[st.status] || statusConfig.draft
                  const progress = st.totalItems > 0 ? Math.round((st.itemsCounted / st.totalItems) * 100) : 0
                  return (
                    <tr key={st.id} className="hover:bg-pp-surface-2 cursor-pointer" onClick={() => router.push(`/c/${tenantSlug}/stock-takes/${st.id}`)}>
                      <td className="px-4 py-3">
                        <span className="text-pp-primary font-medium"><bdi dir="ltr">{st.countNo}</bdi></span>
                      </td>
                      <td className="px-4 py-3 text-pp-fg">{st.warehouseName || '-'}</td>
                      <td className="px-4 py-3">
                        <span className={`text-xs px-2 py-0.5 rounded-full ${status.bg} ${status.color}`}>{status.label}</span>
                      </td>
                      <td className="px-4 py-3 text-center">
                        <div className="flex items-center gap-2 justify-center">
                          <div className="w-20 bg-pp-surface-3 rounded-full h-1.5">
                            <div className="bg-pp-info h-1.5 rounded-full" style={{ width: `${progress}%` }} />
                          </div>
                          <span className="text-xs text-pp-fg-muted">{st.itemsCounted}/{st.totalItems}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-end">
                        {st.varianceCount > 0 ? (
                          <span className="text-pp-warning text-xs">{st.varianceCount} items</span>
                        ) : (
                          <span className="text-pp-fg-muted text-xs">-</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-pp-fg-muted">
                        {formatDate(st.createdAt)}
                        {st.createdByName && <span className="block text-pp-fg-muted">{st.createdByName}</span>}
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
        <Pagination
          page={pagination.page}
          pageSize={pagination.pageSize}
          total={pagination.total}
          totalPages={pagination.totalPages}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          className="border-t px-4"
        />
      </div>
    </div>
  )
}
