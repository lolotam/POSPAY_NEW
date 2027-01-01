import { printLabels } from '../label-print'
import type { LabelItemData, LabelTemplate } from '../types'
import { executePrint } from '@/lib/print/print-executor'
import { renderBarcodeDataUrl } from '../barcode-renderer'

jest.mock('@/lib/print/print-executor', () => ({ executePrint: jest.fn(async () => true) }))
jest.mock('../barcode-renderer', () => ({
  renderBarcodeDataUrl: jest.fn(async () => 'data:image/svg+xml;base64,PHASE03'),
  getBarcodeFallbackData: jest.fn(),
  validateBarcodeData: () => null,
}))

const base = { x: 1, y: 1, width: 42, height: 7, rotation: 0, zIndex: 1 }
const template: LabelTemplate = {
  id: 'label-03-04', tenantId: 'company-03-04', name: 'ملصق 03-04', description: null, widthMm: 50, heightMm: 28,
  labelShape: 'rectangle', isDefault: false, isActive: true, createdBy: null, createdAt: '', updatedAt: '',
  elements: [
    { ...base, id: 'name', type: 'text', dataField: 'item.name', fontSize: 10, fontWeight: 'normal', textAlign: 'right', maxLines: 2 },
    { ...base, id: 'price', y: 10, type: 'text', dataField: 'item.sellingPrice', fontSize: 9, fontWeight: 'normal', textAlign: 'left', maxLines: 1 },
    { ...base, id: 'code', y: 18, type: 'barcode', dataField: 'item.barcode', format: 'code128', showText: true, barWidth: 1 },
  ],
}
const item: LabelItemData = {
  id: 'item-03-04-a', name: 'اسم عربي طويل لصنف تجريبي', sku: 'QA-A', barcode: '00003104', sellingPrice: '6.250',
  costPrice: '0.000', brand: null, oemPartNumber: null, pluCode: null, category: null, unit: 'pcs', weight: null, dimensions: null, imageUrl: null,
}

it('composes two labels for the selected item and one control with the chosen dimensions and spacing', async () => {
  const control = { ...item, id: 'item-03-04-b', name: 'Control item', sku: 'QA-B', barcode: '00003105', sellingPrice: '4.125' }
  expect(await printLabels(template, [{ item, quantity: 2 }, { item: control, quantity: 1 }],
    { pageSize: 'A4', labelsPerRow: 3, gapMm: 4 }, undefined, 'QA Salon', undefined, 'KWD', 'Preview QA', 'ar')).toBe(true)
  expect(executePrint).toHaveBeenCalledTimes(1)
  const [title, css, html, locale] = jest.mocked(executePrint).mock.calls[0]
  expect([title, locale]).toEqual(['Preview QA', 'ar'])
  expect(css).toEqual(expect.stringContaining('width: 50mm'))
  expect(css).toEqual(expect.stringContaining('height: 28mm'))
  expect(css).toEqual(expect.stringContaining('gap: 4mm'))
  expect(html.match(/class="label-cell"/g)).toHaveLength(3)
  expect(html.split(item.name)).toHaveLength(3)
  expect(html.split(control.name)).toHaveLength(2)
  expect(html.split('6.250')).toHaveLength(3)
  expect(html.split('4.125')).toHaveLength(2)
  expect(jest.mocked(renderBarcodeDataUrl).mock.calls.map(([format, value]) => [format, value])).toEqual([
    ['code128', '00003104'], ['code128', '00003105'],
  ])
})
