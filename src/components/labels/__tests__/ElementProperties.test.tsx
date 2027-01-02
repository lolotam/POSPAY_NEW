import { fireEvent, screen } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'
import { ElementProperties } from '@/components/labels/ElementProperties'
import type { BarcodeElement, ImageElement, ShapeElement, TextElement } from '@/lib/labels/types'

const TEXT_ELEMENT: TextElement = {
  id: 'el-text-1',
  type: 'text',
  x: 2,
  y: 4,
  width: 30,
  height: 6,
  rotation: 0,
  zIndex: 10,
  dataField: 'item.name',
  fontSize: 10,
  fontWeight: 'bold',
  textAlign: 'center',
  maxLines: 2,
}

const BARCODE_ELEMENT: BarcodeElement = {
  id: 'el-bc-1',
  type: 'barcode',
  x: 5,
  y: 10,
  width: 40,
  height: 12,
  rotation: 0,
  zIndex: 10,
  format: 'code128',
  dataField: 'item.barcode',
  showText: true,
  barWidth: 2,
}

const SHAPE_ELEMENT: ShapeElement = {
  id: 'el-shape-1',
  type: 'shape',
  x: 1,
  y: 1,
  width: 20,
  height: 10,
  rotation: 0,
  zIndex: 2,
  shape: 'rounded-rectangle',
  borderWidth: 1,
  borderColor: '#000000',
  borderStyle: 'solid',
  cornerRadius: 2,
}

const IMAGE_ELEMENT: ImageElement = {
  id: 'el-img-1',
  type: 'image',
  x: 2,
  y: 2,
  width: 10,
  height: 10,
  rotation: 0,
  zIndex: 5,
  source: 'logo',
}

describe('ElementProperties', () => {
  it('renders empty prompt when no element is selected', () => {
    render(
      <ElementProperties
        element={null}
        onChange={jest.fn()}
        onDelete={jest.fn()}
        onDuplicate={jest.fn()}
      />,
    )

    expect(screen.getByText('Select an element to edit its properties')).toBeInTheDocument()
  })

  it('calls onDuplicate and onDelete from header action buttons', async () => {
    const user = userEvent.setup({ delay: null })
    const onDuplicate = jest.fn()
    const onDelete = jest.fn()

    render(
      <ElementProperties
        element={TEXT_ELEMENT}
        onChange={jest.fn()}
        onDelete={onDelete}
        onDuplicate={onDuplicate}
      />,
    )

    expect(screen.getByRole('heading', { name: 'Text', level: 3 })).toBeInTheDocument()

    await user.click(screen.getByTitle('Duplicate'))
    expect(onDuplicate).toHaveBeenCalledTimes(1)

    await user.click(screen.getByTitle('Delete'))
    expect(onDelete).toHaveBeenCalledTimes(1)
  })

  it('updates text element properties and displays price code warning or confirmation', async () => {
    const user = userEvent.setup({ delay: null })
    const onChange = jest.fn()

    const { rerender } = render(
      <ElementProperties
        element={TEXT_ELEMENT}
        onChange={onChange}
        onDelete={jest.fn()}
        onDuplicate={jest.fn()}
      />,
    )

    const spinbuttons = screen.getAllByRole('spinbutton')
    // Position fields: X, Y, W, H, Rotation, Z-Index, Font Size, Max Lines
    const xInput = spinbuttons[0]
    fireEvent.change(xInput, { target: { value: '8' } })
    expect(onChange).toHaveBeenLastCalledWith({ ...TEXT_ELEMENT, x: 8 })

    await user.click(screen.getByRole('checkbox', { name: 'Auto-fit text' }))
    expect(onChange).toHaveBeenLastCalledWith({ ...TEXT_ELEMENT, autoFit: true })

    await user.click(screen.getByRole('checkbox', { name: 'Format as currency' }))
    expect(onChange).toHaveBeenLastCalledWith({ ...TEXT_ELEMENT, isCurrency: true })

    const dataFieldSelect = screen.getByRole('combobox', { name: 'Data Field' })
    const weightSelect = screen.getByRole('combobox', { name: 'Weight' })
    const alignSelect = screen.getByRole('combobox', { name: 'Align' })
    await user.selectOptions(weightSelect, 'normal')
    expect(onChange).toHaveBeenLastCalledWith({ ...TEXT_ELEMENT, fontWeight: 'normal' })

    await user.selectOptions(alignSelect, 'right')
    expect(onChange).toHaveBeenLastCalledWith({ ...TEXT_ELEMENT, textAlign: 'right' })

    await user.selectOptions(dataFieldSelect, 'custom')
    expect(onChange).toHaveBeenLastCalledWith({ ...TEXT_ELEMENT, dataField: 'custom' })

    rerender(
      <ElementProperties
        element={{ ...TEXT_ELEMENT, dataField: 'item.priceCode' }}
        onChange={onChange}
        onDelete={jest.fn()}
        onDuplicate={jest.fn()}
        codeWord="SHORT"
      />,
    )
    expect(screen.getByText(/Code Word not configured/)).toBeInTheDocument()

    rerender(
      <ElementProperties
        element={{ ...TEXT_ELEMENT, dataField: 'item.priceCode' }}
        onChange={onChange}
        onDelete={jest.fn()}
        onDuplicate={jest.fn()}
        codeWord="MAKEPROFIT"
      />,
    )
    expect(screen.getByText('Code Word configured in Settings')).toBeInTheDocument()
  })

  it('updates barcode format, showText, and shows custom value input when dataField is custom', async () => {
    const user = userEvent.setup({ delay: null })
    const onChange = jest.fn()

    const { rerender } = render(
      <ElementProperties
        element={BARCODE_ELEMENT}
        onChange={onChange}
        onDelete={jest.fn()}
        onDuplicate={jest.fn()}
      />,
    )

    expect(screen.getByRole('heading', { name: 'Barcode', level: 3 })).toBeInTheDocument()

    const formatSelect = screen.getByRole('combobox', { name: 'Format' })
    await user.selectOptions(formatSelect, 'ean13')
    expect(onChange).toHaveBeenLastCalledWith({ ...BARCODE_ELEMENT, format: 'ean13' })

    await user.click(screen.getByRole('checkbox', { name: 'Show text below' }))
    expect(onChange).toHaveBeenLastCalledWith({ ...BARCODE_ELEMENT, showText: false })

    rerender(
      <ElementProperties
        element={{ ...BARCODE_ELEMENT, dataField: 'custom', customValue: 'ABC' }}
        onChange={onChange}
        onDelete={jest.fn()}
        onDuplicate={jest.fn()}
      />,
    )

    expect(screen.getByRole('combobox', { name: 'Data Field' })).toHaveValue('custom')
    const customInput = screen.getByDisplayValue('ABC')
    fireEvent.change(customInput, { target: { value: 'XYZ-99' } })
    expect(onChange).toHaveBeenLastCalledWith({
      ...BARCODE_ELEMENT,
      dataField: 'custom',
      customValue: 'XYZ-99',
    })
  })

  it('names the barcode property selectors in Arabic', () => {
    render(
      <ElementProperties
        element={BARCODE_ELEMENT}
        onChange={jest.fn()}
        onDelete={jest.fn()}
        onDuplicate={jest.fn()}
      />,
      { locale: 'ar' },
    )

    expect(screen.getByRole('combobox', { name: 'التنسيق' })).toHaveValue('code128')
    expect(screen.getByRole('combobox', { name: 'حقل البيانات' })).toHaveValue('item.barcode')
  })

  it('updates shape and image properties conditionally', async () => {
    const user = userEvent.setup({ delay: null })
    const onChange = jest.fn()

    const { rerender } = render(
      <ElementProperties
        element={SHAPE_ELEMENT}
        onChange={onChange}
        onDelete={jest.fn()}
        onDuplicate={jest.fn()}
      />,
    )

    expect(screen.getByRole('heading', { name: 'Shape', level: 3 })).toBeInTheDocument()
    const shapeSelect = screen.getByRole('combobox', { name: 'Shape' })
    const borderStyleSelect = screen.getByRole('combobox', { name: 'Border Style' })

    await user.selectOptions(borderStyleSelect, 'dashed')
    expect(onChange).toHaveBeenLastCalledWith({ ...SHAPE_ELEMENT, borderStyle: 'dashed' })

    await user.selectOptions(shapeSelect, 'line')
    expect(onChange).toHaveBeenLastCalledWith({ ...SHAPE_ELEMENT, shape: 'line' })

    // Line hides Fill Color and Corner Radius inputs
    rerender(
      <ElementProperties
        element={{ ...SHAPE_ELEMENT, shape: 'line' }}
        onChange={onChange}
        onDelete={jest.fn()}
        onDuplicate={jest.fn()}
      />,
    )
    expect(screen.queryByText('Fill Color')).not.toBeInTheDocument()
    expect(screen.queryByText('Corner Radius (mm)')).not.toBeInTheDocument()

    // Image element custom URL field
    rerender(
      <ElementProperties
        element={{ ...IMAGE_ELEMENT, source: 'custom', customUrl: '' }}
        onChange={onChange}
        onDelete={jest.fn()}
        onDuplicate={jest.fn()}
      />,
    )
    expect(screen.getByRole('combobox', { name: 'Source' })).toHaveValue('custom')
    const urlInput = screen.getByPlaceholderText('https://...')
    fireEvent.change(urlInput, { target: { value: 'https://example.com/logo.png' } })
    expect(onChange).toHaveBeenLastCalledWith({
      ...IMAGE_ELEMENT,
      source: 'custom',
      customUrl: 'https://example.com/logo.png',
    })
  })
})
