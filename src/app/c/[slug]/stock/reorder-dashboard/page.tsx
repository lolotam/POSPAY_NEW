'use client'

import { useState, useEffect, useCallback } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Home, ChevronRight, AlertTriangle, Package, Truck, ShoppingCart, Loader2, ChevronDown, ChevronUp } from 'lucide-react'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { toast } from '@/components/ui/toast'
import { Button } from '@/components/ui/button'
import { useRealtimeData } from '@/hooks'

interface ReorderItem {
  itemId: string
  itemName: string
  itemSku: string
  categoryName: string
  supplierId: string | null
  supplierName: string
  currentStock: number
  minStock: number
  suggestedQty: number
  estimatedCost: number
  leadTimeDays: number | null
}

interface SupplierGroup {
  supplierId: string
  supplierName: string
  items: ReorderItem[]
  totalCost: number
}

interface ReorderData {
  data: ReorderItem[]
  supplierGroups: SupplierGroup[]
  summary: {
    totalItemsBelowReorder: number
    suppliersAffected: number
    estimatedReorderValue: number
  }
}

export default function ReorderDashboardPage() {
  const router = useRouter()
  const { tenantSlug, currency } = useCompany()
  const [data, setData] = useState<ReorderData | null>(null)
  const [loading, setLoading] = useState(true)
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set())
  const [creatingPO, setCreatingPO] = useState<string | null>(null)

  const fetchData = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/reports/reorder-suggestions')
      if (res.ok) {
        const result = await res.json()
        setData(result)
        // Auto-expand all groups
        setExpandedGroups(new Set(result.supplierGroups.map((g: SupplierGroup) => g.supplierId)))
      } else {
        toast.error('Failed to load reorder data')
      }
    } catch {
      toast.error('Error loading reorder data')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { fetchData() }, [fetchData])
  useRealtimeData(fetchData, { entityType: ['item', 'purchase', 'warehouse-stock'], refreshOnMount: false })

  function toggleGroup(supplierId: string) {
    setExpandedGroups(prev => {
      const next = new Set(prev)
      if (next.has(supplierId)) next.delete(supplierId)
      else next.add(supplierId)
      return next
    })
  }

  async function handleCreatePO(group: SupplierGroup) {
    if (group.supplierId === 'no-supplier') {
      toast.error('Cannot create PO for items without a supplier')
      return
    }

    setCreatingPO(group.supplierId)
    try {
      // Get first warehouse from the items (they all should be from the same or we pick the first)
      const warehouseRes = await fetch('/api/warehouses?all=true')
      const warehouses = await warehouseRes.json()
      const firstWarehouse = (Array.isArray(warehouses) ? warehouses : warehouses.data)?.[0]

      if (!firstWarehouse) {
        toast.error('No warehouse found')
        return
      }

      // Create PO
      const poRes = await fetch('/api/purchase-orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          supplierId: group.supplierId,
          warehouseId: firstWarehouse.id,
          notes: `Auto-generated from reorder dashboard`,
          items: group.items.map(item => ({
            itemId: item.itemId,
            itemName: item.itemName,
            quantity: item.suggestedQty,
            unitPrice: item.estimatedCost / (item.suggestedQty || 1),
          })),
        }),
      })

      if (poRes.ok) {
        const po = await poRes.json()
        toast.success(`Purchase Order ${po.orderNo} created`)
        router.push(`/c/${tenantSlug}/purchase-orders/${po.id}`)
      } else {
        const err = await poRes.json()
        toast.error(err.error || 'Failed to create purchase order')
      }
    } catch {
      toast.error('Error creating purchase order')
    } finally {
      setCreatingPO(null)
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
        <span>Reorder Dashboard</span>
      </div>

      {/* Header */}
      <div className="flex items-center gap-3">
        <div className="p-2 bg-pp-danger-soft rounded">
          <AlertTriangle size={20} className="text-pp-danger" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-pp-fg">Reorder Dashboard</h1>
          <p className="text-sm text-pp-fg-muted">Items below minimum stock level that need reordering</p>
        </div>
      </div>

      {loading ? (
        <div className="bg-pp-surface rounded border border-pp-border p-8 text-center">
          <Loader2 size={24} className="animate-spin mx-auto text-pp-fg-muted" />
          <p className="text-sm text-pp-fg-muted mt-2">Analyzing stock levels...</p>
        </div>
      ) : data && (
        <>
          {/* Summary Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="bg-pp-surface rounded border border-pp-border p-4">
              <div className="flex items-center gap-3">
                <Package size={20} className="text-pp-danger" />
                <div>
                  <div className="text-2xl font-bold text-pp-fg">{data.summary.totalItemsBelowReorder}</div>
                  <div className="text-xs text-pp-fg-muted">Items Below Reorder</div>
                </div>
              </div>
            </div>
            <div className="bg-pp-surface rounded border border-pp-border p-4">
              <div className="flex items-center gap-3">
                <Truck size={20} className="text-pp-warning" />
                <div>
                  <div className="text-2xl font-bold text-pp-fg">{data.summary.suppliersAffected}</div>
                  <div className="text-xs text-pp-fg-muted">Suppliers Affected</div>
                </div>
              </div>
            </div>
            <div className="bg-pp-surface rounded border border-pp-border p-4">
              <div className="flex items-center gap-3">
                <ShoppingCart size={20} className="text-pp-primary" />
                <div>
                  <div className="text-2xl font-bold text-pp-fg"><bdi>{displayMoney(data.summary.estimatedReorderValue, currency, { symbol: true })}</bdi></div>
                  <div className="text-xs text-pp-fg-muted">Estimated Reorder Value</div>
                </div>
              </div>
            </div>
          </div>

          {/* Supplier Groups */}
          {data.supplierGroups.length === 0 ? (
            <div className="bg-pp-surface rounded border border-pp-border p-8 text-center">
              <Package size={32} className="mx-auto text-pp-fg-muted" />
              <p className="text-pp-fg-muted mt-2">All items are above their minimum stock levels</p>
            </div>
          ) : (
            <div className="space-y-3">
              {data.supplierGroups.map((group) => (
                <div key={group.supplierId} className="bg-pp-surface rounded border border-pp-border">
                  <div className={`flex flex-wrap items-center gap-2 hover:bg-pp-surface-2 ${group.supplierId !== 'no-supplier' ? 'pe-4 pb-3 sm:pb-0' : ''}`}>
                    <button
                      type="button"
                      onClick={() => toggleGroup(group.supplierId)}
                      aria-expanded={expandedGroups.has(group.supplierId)}
                      className="flex-1 basis-60 min-w-0 min-h-[44px] px-4 py-3 flex items-center justify-between gap-2 text-start"
                    >
                      <div className="flex flex-wrap items-center gap-3">
                        <Truck size={16} className="text-pp-fg-muted" />
                        <span className="font-medium text-pp-fg wrap-anywhere min-w-0">{group.supplierName}</span>
                        <span className="text-xs bg-pp-surface-2 text-pp-fg-soft px-2 py-0.5 rounded-full">
                          {group.items.length} item{group.items.length !== 1 ? 's' : ''}
                        </span>
                        <span className="text-xs text-pp-fg-muted">Est: <bdi>{displayMoney(group.totalCost, currency, { symbol: true })}</bdi></span>
                      </div>
                      {expandedGroups.has(group.supplierId) ? <ChevronUp size={16} className="shrink-0 text-pp-fg-muted" /> : <ChevronDown size={16} className="shrink-0 text-pp-fg-muted" />}
                    </button>
                      {group.supplierId !== 'no-supplier' && (
                        <Button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); handleCreatePO(group) }}
                          disabled={creatingPO === group.supplierId}
                          className="ms-4 sm:ms-0 h-auto min-h-[44px] xl:min-h-0 px-3 py-1 bg-pp-primary text-pp-primary-fg rounded text-xs hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50 flex items-center gap-1"
                        >
                          {creatingPO === group.supplierId ? <Loader2 size={12} className="animate-spin" /> : <ShoppingCart size={12} />}
                          Create PO
                        </Button>
                      )}
                  </div>
                  {expandedGroups.has(group.supplierId) && (
                    <div className="border-t border-pp-border overflow-x-auto">
                      <table className="w-full text-xs md:text-sm">
                        <thead>
                          <tr className="bg-pp-surface-2 border-b border-pp-border">
                            <th className="text-start px-4 py-2 text-xs font-medium text-pp-fg-muted uppercase">Item</th>
                            <th className="text-start px-4 py-2 text-xs font-medium text-pp-fg-muted uppercase">SKU</th>
                            <th className="text-end px-4 py-2 text-xs font-medium text-pp-fg-muted uppercase">Current</th>
                            <th className="text-end px-4 py-2 text-xs font-medium text-pp-fg-muted uppercase">Min Level</th>
                            <th className="text-end px-4 py-2 text-xs font-medium text-pp-fg-muted uppercase">Suggested Qty</th>
                            <th className="text-end px-4 py-2 text-xs font-medium text-pp-fg-muted uppercase">Est. Cost</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-pp-border">
                          {group.items.map((item) => (
                            <tr key={item.itemId} className="hover:bg-pp-surface-2">
                              <td className="px-4 py-2 font-medium text-pp-fg">{item.itemName}</td>
                              <td className="px-4 py-2 text-pp-fg-muted"><bdi dir="ltr">{item.itemSku}</bdi></td>
                              <td className="px-4 py-2 text-end">
                                <span className={item.currentStock === 0 ? 'text-pp-danger font-bold' : 'text-pp-warning'}>
                                  {item.currentStock}
                                </span>
                              </td>
                              <td className="px-4 py-2 text-end text-pp-fg-soft">{item.minStock}</td>
                              <td className="px-4 py-2 text-end font-medium text-pp-primary">{item.suggestedQty}</td>
                              <td className="px-4 py-2 text-end text-pp-fg-soft"><bdi>{displayMoney(item.estimatedCost, currency, { symbol: true })}</bdi></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}
