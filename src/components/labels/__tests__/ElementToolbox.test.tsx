import { fireEvent, screen } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'
import { ElementToolbox } from '@/components/labels/ElementToolbox'
import type { AppLocale } from '@/i18n/config'
import type { LabelShape } from '@/lib/labels/types'

function renderToolbox(overrides?: Partial<{
  widthMm: number
  heightMm: number
  labelShape: LabelShape
  cornerRadius: number | null
}>, locale: AppLocale = 'en') {
  const onWidthChange = jest.fn()
  const onHeightChange = jest.fn()
  const onShapeChange = jest.fn()
  const onCornerRadiusChange = jest.fn()
  const onAddElement = jest.fn()

  render(
    <ElementToolbox
      widthMm={overrides?.widthMm ?? 50}
      heightMm={overrides?.heightMm ?? 30}
      labelShape={overrides?.labelShape ?? 'rectangle'}
      cornerRadius={overrides?.cornerRadius ?? null}
      onWidthChange={onWidthChange}
      onHeightChange={onHeightChange}
      onShapeChange={onShapeChange}
      onCornerRadiusChange={onCornerRadiusChange}
      onAddElement={onAddElement}
    />,
    { locale },
  )

  return {
    onWidthChange,
    onHeightChange,
    onShapeChange,
    onCornerRadiusChange,
    onAddElement,
  }
}

describe('ElementToolbox', () => {
  it('adds barcode, QR code, text, and image elements with expected defaults', async () => {
    const user = userEvent.setup({ delay: null })
    const { onAddElement } = renderToolbox({ widthMm: 50, heightMm: 30 })

    await user.click(screen.getByRole('button', { name: 'Barcode' }))
    expect(onAddElement).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: 'barcode',
        format: 'code128',
        dataField: 'item.barcode',
        showText: true,
        barWidth: 2,
      }),
    )

    await user.click(screen.getByRole('button', { name: 'QR Code' }))
    expect(onAddElement).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: 'barcode',
        format: 'qrcode',
        dataField: 'item.barcode',
        showText: false,
        barWidth: 2,
      }),
    )

    await user.click(screen.getByRole('button', { name: 'Text' }))
    expect(onAddElement).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: 'text',
        dataField: 'item.name',
        fontSize: 8,
        fontWeight: 'bold',
        textAlign: 'center',
        maxLines: 2,
      }),
    )

    await user.click(screen.getByRole('button', { name: 'Image' }))
    expect(onAddElement).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: 'image',
        source: 'logo',
      }),
    )

    expect(onAddElement).toHaveBeenCalledTimes(4)
  })

  it('adds all four shape element variants with expected shape properties', async () => {
    const user = userEvent.setup({ delay: null })
    const { onAddElement } = renderToolbox()

    await user.click(screen.getByRole('button', { name: 'Line' }))
    expect(onAddElement).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: 'shape',
        shape: 'line',
        borderStyle: 'solid',
        borderColor: '#000000',
      }),
    )

    await user.click(screen.getByRole('button', { name: 'Rectangle' }))
    expect(onAddElement).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: 'shape',
        shape: 'rectangle',
      }),
    )

    await user.click(screen.getByRole('button', { name: 'Rounded Rect' }))
    expect(onAddElement).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: 'shape',
        shape: 'rounded-rectangle',
        cornerRadius: 2,
      }),
    )

    await user.click(screen.getByRole('button', { name: 'Ellipse' }))
    expect(onAddElement).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: 'shape',
        shape: 'ellipse',
      }),
    )
  })

  it.each([
    { locale: 'en', widthName: 'W (mm)', heightName: 'H (mm)' },
    { locale: 'ar', widthName: 'العرض (مم)', heightName: 'الارتفاع (مم)' },
  ] as const)('names the dimension inputs and keeps their limits in $locale', async ({ locale, widthName, heightName }) => {
    const user = userEvent.setup({ delay: null })
    const { onWidthChange, onHeightChange } = renderToolbox(undefined, locale)

    const width = screen.getByRole('spinbutton', { name: widthName })
    const height = screen.getByRole('spinbutton', { name: heightName })
    expect(width).toHaveValue(50)
    expect(height).toHaveValue(30)

    await user.click(screen.getByText(widthName, { exact: true }))
    expect(width).toHaveFocus()
    fireEvent.change(width, { target: { value: '9' } })
    expect(onWidthChange).toHaveBeenLastCalledWith(10)

    await user.click(screen.getByText(heightName, { exact: true }))
    expect(height).toHaveFocus()
    fireEvent.change(height, { target: { value: '301' } })
    expect(onHeightChange).toHaveBeenLastCalledWith(300)
  })

  it('updates dimensions and shape when choosing a preset label size', async () => {
    const user = userEvent.setup({ delay: null })
    const { onWidthChange, onHeightChange, onShapeChange, onCornerRadiusChange } = renderToolbox()

    const [sizeSelect] = screen.getAllByRole('combobox') as HTMLSelectElement[]
    expect(sizeSelect.value).toBe('50 x 30 mm')

    await user.selectOptions(sizeSelect, '50 x 30 mm Rounded')
    expect(onWidthChange).toHaveBeenCalledWith(50)
    expect(onHeightChange).toHaveBeenCalledWith(30)
    expect(onShapeChange).toHaveBeenCalledWith('rounded-rectangle')
    expect(onCornerRadiusChange).toHaveBeenCalledWith(5)

    await user.selectOptions(sizeSelect, '38 x 25 mm')
    expect(onWidthChange).toHaveBeenCalledWith(38)
    expect(onHeightChange).toHaveBeenCalledWith(25)
    expect(onShapeChange).toHaveBeenCalledWith('rectangle')
    expect(onCornerRadiusChange).toHaveBeenCalledWith(null)
  })

  it('enforces square dimensions when selecting circle shape and shows corner radius for rounded-rectangle', async () => {
    const user = userEvent.setup({ delay: null })
    const { onWidthChange, onHeightChange, onShapeChange } = renderToolbox({
      widthMm: 60,
      heightMm: 40,
      labelShape: 'rectangle',
    })

    const [, shapeSelect] = screen.getAllByRole('combobox') as HTMLSelectElement[]
    await user.selectOptions(shapeSelect, 'circle')

    expect(onShapeChange).toHaveBeenCalledWith('circle')
    expect(onWidthChange).toHaveBeenCalledWith(40)
    expect(onHeightChange).toHaveBeenCalledWith(40)

    const { onCornerRadiusChange } = renderToolbox({
      labelShape: 'rounded-rectangle',
      cornerRadius: 5,
    })

    const spinbuttons = screen.getAllByRole('spinbutton')
    const cornerRadiusInput = spinbuttons[spinbuttons.length - 1]
    expect(cornerRadiusInput).toHaveValue(5)

    fireEvent.change(cornerRadiusInput, { target: { value: '12' } })
    expect(onCornerRadiusChange).toHaveBeenLastCalledWith(12)
  })
})
