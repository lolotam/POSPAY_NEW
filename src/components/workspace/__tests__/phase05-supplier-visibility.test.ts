import type { WorkspaceBlock } from '@/lib/workspace/types'
import { filterSupplierBlocks } from '../supplier-visibility'

const blocks: WorkspaceBlock[] = [
  { id: 'supplier-count', type: 'number_card', data: { label: 'Suppliers', metricKey: 'total_suppliers', color: 'amber', href: '/c/salon/suppliers', icon: 'Truck' } },
  { id: 'shortcuts', type: 'shortcut', data: { shortcuts: [
    { label: 'Suppliers', href: '/suppliers?active=1', icon: 'Truck' },
    { label: 'Orders', href: '/purchase-orders', icon: 'Truck' },
    { label: 'Requests', href: '/purchase-requisitions', icon: 'Truck' },
  ] } },
  { id: 'masters', type: 'card', data: { title: 'Masters', links: [
    { label: 'Supplier', href: '/c/salon/suppliers' },
    { label: 'Invoice', href: '/purchases' },
    { label: 'Items', href: '/items' },
  ] } },
]

test('S117 removes protected purchasing links and metrics while preserving requisitions and items', () => {
  const visible = filterSupplierBlocks(blocks, false)
  expect(visible).toEqual([
    { ...blocks[1], data: { shortcuts: [{ label: 'Requests', href: '/purchase-requisitions', icon: 'Truck' }] } },
    { ...blocks[2], data: { title: 'Masters', links: [{ label: 'Items', href: '/items' }] } },
  ])
  expect(blocks).toHaveLength(3)
})

test('S117 keeps the supplied buying configuration intact when the purchasing grant is present', () => {
  expect(filterSupplierBlocks(blocks, true)).toEqual(blocks)
})
