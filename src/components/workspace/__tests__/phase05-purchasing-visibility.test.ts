import type { WorkspaceBlock } from '@/lib/workspace/types'
import { filterSupplierBlocks } from '../supplier-visibility'

it('hides purchase-order summaries and purchase links without hiding requisitions', () => {
  const blocks: WorkspaceBlock[] = [
    { id: 'po-number', type: 'number_card', data: { label: 'PO', metricKey: 'pending_purchase_orders', color: 'blue', href: '/purchase-orders', icon: 'Truck' } },
    { id: 'po-chart', type: 'chart', data: { title: 'PO graph', chartKey: 'purchase_orders_by_status', chartType: 'doughnut' } },
    { id: 'po-list', type: 'quick_list', data: { title: 'PO list', listKey: 'recent_purchase_orders', href: '/purchase-orders' } },
    { id: 'shortcuts', type: 'shortcut', data: { shortcuts: [
      { label: 'Orders', href: '/purchase-orders', icon: 'Truck' },
      { label: 'Bills', href: '/purchases', icon: 'Truck' },
      { label: 'Request', href: '/purchase-requisitions', icon: 'Truck' },
    ] } },
  ]
  expect(filterSupplierBlocks(blocks, false)).toEqual([
    { ...blocks[3], data: { shortcuts: [{ label: 'Request', href: '/purchase-requisitions', icon: 'Truck' }] } },
  ])
})

it('hides customized supplier quotation links without removing purchase requisitions', () => {
  const blocks: WorkspaceBlock[] = [
    { id: 'links', type: 'card', data: { title: 'Buying', links: [
      { label: 'Supplier quotations', href: '/c/salon/supplier-quotations?status=draft' },
      { label: 'Requisitions', href: '/c/salon/purchase-requisitions' },
    ] } },
  ]
  expect(filterSupplierBlocks(blocks, false)).toEqual([
    { ...blocks[0], data: { title: 'Buying', links: [{ label: 'Requisitions', href: '/c/salon/purchase-requisitions' }] } },
  ])
  expect(filterSupplierBlocks(blocks, true)).toEqual(blocks)
})
