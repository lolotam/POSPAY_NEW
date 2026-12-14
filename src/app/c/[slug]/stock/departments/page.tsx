'use client'

import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { useState, useCallback, useEffect } from 'react'
import { useTranslations } from 'next-intl'
import { displayMoney } from '@/lib/utils/money-values'
import { useParams, useRouter } from 'next/navigation'
import { LayoutGrid, Package, TrendingDown } from 'lucide-react'
import { useRealtimeData, useCurrency } from '@/hooks'
import { PageLoading } from '@/components/ui/loading-spinner'
import { ListPageLayout } from '@/components/layout/ListPageLayout'

interface DeptItem {
  id: string
  name: string
  currentStock: string
  costPrice: string
  sellingPrice: string
  minStock: string
  categoryId: string | null
  category: { id: string; name: string } | null
}

interface Department {
  name: string
  categoryId: string | null
  itemCount: number
  totalStockValue: number
  lowStockCount: number
}

export default function DepartmentsPage() {
  const moneyLocale = useMoneyLocale()
  const t = useTranslations('inventory')
  const { currency } = useCurrency()
  const params = useParams()
  const router = useRouter()
  const slug = params.slug as string

  const [items, setItems] = useState<DeptItem[]>([])
  const [loading, setLoading] = useState(true)

  const fetchItems = useCallback(async () => {
    try {
      const res = await fetch('/api/items?all=true')
      if (res.ok) {
        const data = await res.json()
        setItems(data)
      }
    } catch (error) {
      console.error('Error fetching items:', error)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchItems()
  }, [fetchItems])

  useRealtimeData(fetchItems, { entityType: 'item', refreshOnMount: false })

  if (loading) {
    return <PageLoading text={t('stock.departments.loading')} />
  }

  // Group items by category (department)
  const departments: Department[] = []
  const grouped = new Map<string, DeptItem[]>()

  items.forEach(item => {
    const key = item.categoryId || '__uncategorized'
    if (!grouped.has(key)) grouped.set(key, [])
    grouped.get(key)!.push(item)
  })

  grouped.forEach((deptItems, key) => {
    const totalStockValue = Math.round(deptItems.reduce((sum, i) =>
      sum + Math.round(parseFloat(i.costPrice) * parseFloat(i.currentStock) * 100) / 100, 0) * 100) / 100
    const lowStockCount = deptItems.filter(i =>
      parseFloat(i.currentStock) <= parseFloat(i.minStock) && parseFloat(i.minStock) > 0).length

    departments.push({
      name: key === '__uncategorized' ? t('stock.departments.uncategorized') : (deptItems[0].category?.name || t('stock.departments.unknown')),
      categoryId: key === '__uncategorized' ? null : key,
      itemCount: deptItems.length,
      totalStockValue,
      lowStockCount,
    })
  })

  departments.sort((a, b) => a.name.localeCompare(b.name))

  const totalItems = items.length
  const totalValue = departments.reduce((sum, d) => sum + d.totalStockValue, 0)
  const _totalLowStock = departments.reduce((sum, d) => sum + d.lowStockCount, 0)

  return (
    <ListPageLayout
      module={t('common.stock')}
      moduleHref="/stock"
      title={t('stock.departments.title')}
      onRefresh={fetchItems}
    >
      {/* Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
        <div className="bg-pp-surface border rounded p-4 text-center">
          <div className="text-2xl font-bold text-pp-fg">{departments.length}</div>
          <div className="text-sm text-pp-fg-muted">{t('stock.departments.title')}</div>
        </div>
        <div className="bg-pp-surface border rounded p-4 text-center">
          <div className="text-2xl font-bold text-pp-fg">{totalItems}</div>
          <div className="text-sm text-pp-fg-muted">{t('stock.departments.totalItems')}</div>
        </div>
        <div className="bg-pp-surface border rounded p-4 text-center">
          <div className="text-2xl font-bold text-pp-primary"><bdi>{displayMoney(totalValue, currency, { symbol: true, locale: moneyLocale })}</bdi></div>
          <div className="text-sm text-pp-fg-muted">{t('stock.departments.totalStockValue')}</div>
        </div>
      </div>

      {/* Department Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {departments.map(dept => (
          <button
            key={dept.categoryId || 'uncategorized'}
            onClick={() => {
              if (dept.categoryId) {
                router.push(`/c/${slug}/items?categoryId=${dept.categoryId}`)
              } else {
                router.push(`/c/${slug}/items`)
              }
            }}
            className="min-h-[44px] bg-pp-surface border rounded p-5 text-start hover:border-pp-primary transition-colors hover:shadow-pp-sm"
          >
            <div className="flex items-center gap-3 mb-3">
              <div className="p-2 bg-pp-info-soft rounded">
                <LayoutGrid size={20} className="text-pp-primary" />
              </div>
              <h3 className="font-semibold text-pp-fg">{dept.name}</h3>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <div className="flex items-center gap-1 text-pp-fg-muted">
                  <Package size={14} />
                  <span className="text-xs">{t('common.items')}</span>
                </div>
                <div className="text-lg font-bold text-pp-fg">{dept.itemCount}</div>
              </div>
              <div>
                <div className="text-xs text-pp-fg-muted">{t('common.value')}</div>
                <div className="text-lg font-bold text-pp-primary"><bdi>{displayMoney(dept.totalStockValue, currency, { symbol: true, locale: moneyLocale })}</bdi></div>
              </div>
              <div>
                {dept.lowStockCount > 0 ? (
                  <>
                    <div className="flex items-center gap-1 text-pp-danger">
                      <TrendingDown size={14} />
                      <span className="text-xs">{t('common.lowStock')}</span>
                    </div>
                    <div className="text-lg font-bold text-pp-danger">{dept.lowStockCount}</div>
                  </>
                ) : (
                  <>
                    <div className="text-xs text-pp-fg-muted">{t('common.lowStock')}</div>
                    <div className="text-lg font-bold text-pp-success">0</div>
                  </>
                )}
              </div>
            </div>
          </button>
        ))}
      </div>

      {departments.length === 0 && (
        <div className="text-center py-12">
          <LayoutGrid size={48} className="mx-auto text-pp-fg-muted mb-4" />
          <h3 className="text-lg font-medium text-pp-fg-muted">{t('stock.departments.empty')}</h3>
          <p className="text-sm text-pp-fg-muted mt-1">{t('stock.departments.emptyHint')}</p>
        </div>
      )}
    </ListPageLayout>
  )
}
