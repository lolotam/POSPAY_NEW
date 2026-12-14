/**
 * Station 2.7e (T048, T053): the visible price of a label and the values a
 * label encodes.
 *
 * A label carries two kinds of value, and they must not be mixed. The price a
 * person reads is the text of the shared money formatter: grouped, in the
 * digits of the language, at the decimals of the currency. The price a scanner
 * reads is a code word over the plain decimals of the amount, and the barcode
 * carries the bytes of the identifier as they are stored.
 *
 * The tests below pin the encoded values byte for byte, so the visible price
 * can be formatted without touching the payload of a label.
 */

import { encodePriceCode, renderLabelHtml } from '../label-renderer'
import type {
  BarcodeElement,
  DynamicField,
  LabelItemData,
  TextElement,
} from '../types'

const mockBarcodeRender = jest.fn(
  async (
    _format: string,
    _data: string,
    _options?: { showText?: boolean },
  ) => 'data:image/svg+xml;base64,STUB',
)

jest.mock('@/lib/labels/barcode-renderer', () => ({
  renderBarcodeDataUrl: (
    format: string,
    data: string,
    options?: { showText?: boolean },
  ) => mockBarcodeRender(format, data, options),
  getBarcodeFallbackData: (format: string) => 'FALLBACK-' + format,
  validateBarcodeData: () => null,
}))

/** The code word of the shop: ten letters, one for every digit. */
const CODE_WORD = 'MAKEPROFIT'

/** The item of the fixtures. */
const ITEM: LabelItemData = {
  id: 'item-1',
  name: 'Brake Pad',
  sku: 'BP-01',
  barcode: '1234567890128',
  sellingPrice: '1234.500',
  costPrice: '5.500',
  brand: 'Brembo',
  oemPartNumber: null,
  pluCode: null,
  category: 'Brakes',
  unit: 'pcs',
  weight: null,
  dimensions: null,
  imageUrl: null,
}

/** The visible text of the one element of a rendered label. */
function visibleText(html: string): string {
  const match = /position:absolute[^>]*>([^<]*)<\/div>/.exec(html)
  if (!match) throw new Error('The label holds no element: ' + html)
  return match[1]
}

/** Renders one text field of a label and reads the text a person sees. */
async function renderText(
  field: DynamicField,
  item: LabelItemData,
  currency: string,
  options?: { isCurrency?: boolean; currencySymbol?: string },
): Promise<string> {
  const element: TextElement = {
    id: 'el-1',
    type: 'text',
    x: 0,
    y: 0,
    width: 50,
    height: 20,
    rotation: 0,
    zIndex: 1,
    dataField: field,
    fontSize: 10,
    fontWeight: 'normal',
    textAlign: 'left',
    maxLines: 1,
    isCurrency: options?.isCurrency,
  }

  const html = await renderLabelHtml(
    { widthMm: 50, heightMm: 30, elements: [element] },
    item,
    options?.currencySymbol ?? 'د.ك',
    'Test Shop',
    CODE_WORD,
    currency,
  )

  return visibleText(html)
}

/** Renders one barcode field of a label. */
async function renderBarcode(
  field: DynamicField,
  item: LabelItemData,
  customValue?: string,
): Promise<void> {
  const element: BarcodeElement = {
    id: 'el-1',
    type: 'barcode',
    x: 0,
    y: 0,
    width: 50,
    height: 20,
    rotation: 0,
    zIndex: 1,
    format: 'ean13',
    dataField: field,
    showText: true,
    barWidth: 1,
    customValue,
  }

  await renderLabelHtml(
    { widthMm: 50, heightMm: 30, elements: [element] },
    item,
    'د.ك',
    'Test Shop',
    CODE_WORD,
    'KWD',
  )
}

beforeEach(() => {
  mockBarcodeRender.mockClear()
})

describe('The visible price of a label (T048)', () => {
  it('groups the price a person reads', async () => {
    expect(await renderText('item.sellingPrice', ITEM, 'KWD')).toBe('1,234.500')
  })

  it('keeps the decimals of the currency of the label', async () => {
    expect(await renderText('item.costPrice', ITEM, 'KWD')).toBe('5.500')
    expect(
      await renderText('item.costPrice', { ...ITEM, costPrice: '5.50' }, 'SAR'),
    ).toBe('5.50')
  })

  it.each(['KWD', 'د.ك'])('separates the %s prefix from selling and cost prices', async (currencySymbol) => {
    const options = { isCurrency: true, currencySymbol }
    expect(await renderText('item.sellingPrice', ITEM, 'KWD', options)).toBe(`${currencySymbol} 1,234.500`)
    expect(await renderText('item.costPrice', ITEM, 'KWD', options)).toBe(`${currencySymbol} 5.500`)
  })

  it('keeps the price of a label free of the rounding of a float', async () => {
    const noisy: LabelItemData = { ...ITEM, sellingPrice: '0.145' }

    // The amount is read as the text it is stored as, and rounded once, at the
    // decimals of the currency: 0.145 is 0.145 and not 0.14.
    expect(await renderText('item.sellingPrice', noisy, 'KWD')).toBe('0.145')
  })
})

describe('The values a label encodes (T048)', () => {
  it('encodes the price code over the plain decimals of the amount', () => {
    expect(encodePriceCode(5.5, CODE_WORD, 'KWD')).toBe('P.PTT')
    expect(encodePriceCode(1234.5, CODE_WORD, 'KWD')).toBe('MAKE.PTT')
    expect(encodePriceCode(5.5, CODE_WORD, 'SAR')).toBe('P.PT')
  })

  it('writes the price code of the label without a grouping separator', async () => {
    const text = await renderText('item.priceCode', ITEM, 'KWD')

    expect(text).toBe('P.PTT')
    expect(text).not.toContain(',')
  })

  it('keeps the discount code of the label as it was', async () => {
    expect(await renderText('item.discountCode', ITEM, 'KWD')).toBe('MAKE.PTT')
  })

  it('encodes the stored price in a barcode, never the grouped text a person reads', async () => {
    await renderBarcode('item.sellingPrice', ITEM)

    expect(mockBarcodeRender).toHaveBeenCalledWith('ean13', '1234.500', expect.anything())
  })

  it('keeps the barcode payload of the item as it is stored', async () => {
    await renderBarcode('item.barcode', ITEM)

    expect(mockBarcodeRender).toHaveBeenCalledWith('ean13', '1234567890128', {
      showText: true,
    })
  })

  it('keeps the payload of a serial number as it is stored', async () => {
    await renderBarcode('custom', ITEM, 'SN-KWD-000123')

    expect(mockBarcodeRender).toHaveBeenCalledWith('ean13', 'SN-KWD-000123', {
      showText: true,
    })
  })
})
