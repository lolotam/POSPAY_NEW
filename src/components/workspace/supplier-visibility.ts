import type { WorkspaceBlock } from '@/lib/workspace/types'

function supplierHref(href: string): boolean {
  const path = href.split(/[?#]/, 1)[0].replace(/^\/c\/[^/]+(?=\/)/, '')
  return ['/suppliers', '/supplier-quotations', '/purchase-orders', '/purchases'].some(base => path === base || path.startsWith(`${base}/`))
}

export function filterSupplierBlocks(blocks: WorkspaceBlock[], canViewSuppliers: boolean): WorkspaceBlock[] {
  if (canViewSuppliers) return blocks
  return blocks.flatMap((block): WorkspaceBlock[] => {
    if (block.type === 'number_card' && (['total_suppliers', 'pending_purchase_orders'].includes(block.data.metricKey) || supplierHref(block.data.href))) return []
    if (block.type === 'chart' && block.data.chartKey === 'purchase_orders_by_status') return []
    if (block.type === 'quick_list' && (block.data.listKey === 'recent_purchase_orders' || supplierHref(block.data.href))) return []
    if (block.type === 'shortcut') {
      const shortcuts = block.data.shortcuts.filter(shortcut => !supplierHref(shortcut.href)).map(shortcut => {
        if (!['total_suppliers', 'pending_purchase_orders'].includes(shortcut.countMetricKey ?? '')) return shortcut
        const { countMetricKey: _countMetricKey, ...rest } = shortcut
        return rest
      })
      return [{ ...block, data: { ...block.data, shortcuts } }]
    }
    if (block.type === 'card') {
      return [{ ...block, data: { ...block.data, links: block.data.links.filter(link => !supplierHref(link.href)) } }]
    }
    return [block]
  })
}
