import * as React from 'react'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'
import { EditableGrid, type ColumnDef } from '@/components/ui/editable-grid'
import type { LinkFieldOption } from '@/components/ui/link-field'

jest.mock('@/components/i18n/FormattingClockProvider', () => ({
  useFormattingClock: () => new Date('2024-01-15T12:00:00Z'),
}))

beforeAll(() => {
  Element.prototype.getAnimations = () => []
  Element.prototype.scrollIntoView = jest.fn()
  global.CSS = {
    ...(global.CSS || {}),
    supports: () => false,
  } as typeof CSS
  if (typeof global.ResizeObserver === 'undefined') {
    global.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
  if (typeof performance.getEntriesByType !== 'function') {
    Object.defineProperty(performance, 'getEntriesByType', {
      configurable: true,
      writable: true,
      value: () => [],
    })
  }
})

afterEach(() => {
  cleanup()
  jest.restoreAllMocks()
})

interface TestRow extends Record<string, unknown> {
  id: string
  name?: unknown
  qty?: unknown
  price?: unknown
  rate?: unknown
  active?: unknown
  category?: string
  itemId?: string
  itemName?: string
}

function ControlledGrid({
  initialData,
  columns,
  onDataChange,
  onRowChange,
  disabled,
  loading,
}: {
  initialData: TestRow[]
  columns: ColumnDef<TestRow>[]
  onDataChange?: jest.Mock
  onRowChange?: jest.Mock
  disabled?: boolean
  loading?: boolean
}) {
  const [data, setData] = React.useState(initialData)
  return (
    <EditableGrid<TestRow>
      columns={columns}
      data={data}
      onChange={(next) => {
        setData(next)
        onDataChange?.(next)
      }}
      onRowChange={onRowChange}
      disabled={disabled}
      loading={loading}
    />
  )
}

describe('EditableGrid — cell editors, parsing, precision and types', () => {
  describe('text and fallback editors', () => {
    it('displays stringified values, placeholders, "-" fallback, and numeric 0 as "0"', () => {
      const columns: ColumnDef<TestRow>[] = [
        { key: 'name', label: 'Name', type: 'text', placeholder: 'Enter name' },
        { key: 'category', label: 'Category', type: 'text' },
      ]
      const data: TestRow[] = [
        { id: '1', name: 'Widget', category: '' },
        { id: '2', name: '', category: undefined },
        { id: '3', name: 0, category: undefined },
      ]

      renderWithIntl(<EditableGrid columns={columns} data={data} onChange={jest.fn()} />)

      expect(screen.getByText('Widget')).toBeInTheDocument()
      expect(screen.getByText('Enter name')).toBeInTheDocument()
      expect(screen.getByText('0')).toBeInTheDocument()
      expect(screen.getAllByText('-')).toHaveLength(3)
    })

    it('retains raw whitespace on edit, emits once on changed blur/Enter, and nothing on unchanged blur', async () => {
      const user = userEvent.setup({ delay: null })
      const onDataChange = jest.fn()
      const onRowChange = jest.fn()
      const columns: ColumnDef<TestRow>[] = [
        { key: 'name', label: 'Name', type: 'text' },
      ]

      renderWithIntl(
        <>
          <ControlledGrid
            initialData={[{ id: '1', name: 'Alpha' }]}
            columns={columns}
            onDataChange={onDataChange}
            onRowChange={onRowChange}
          />
          <button type="button">Outside</button>
        </>,
      )

      // Unchanged blur emits nothing
      await user.click(screen.getByText('Alpha'))
      const input1 = screen.getByRole('textbox')
      expect(input1).toHaveFocus()
      await user.click(screen.getByRole('button', { name: 'Outside' }))
      expect(onDataChange).not.toHaveBeenCalled()
      expect(onRowChange).not.toHaveBeenCalled()

      // Changed Enter commits once with raw whitespace
      await user.click(screen.getByText('Alpha'))
      const input2 = screen.getByRole('textbox')
      await user.clear(input2)
      await user.type(input2, '  Beta  ')
      await user.keyboard('{Enter}')

      expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
      expect(onDataChange).toHaveBeenCalledTimes(1)
      expect(onRowChange).toHaveBeenCalledTimes(1)
      expect(onRowChange.mock.calls[0][3]).toBe('  Beta  ')

      // Changed blur emits once
      await user.click(screen.getByText('Beta'))
      const input3 = screen.getByRole('textbox')
      await user.clear(input3)
      await user.type(input3, 'Gamma')
      await user.click(screen.getByRole('button', { name: 'Outside' }))

      expect(onDataChange).toHaveBeenCalledTimes(2)
      expect(onRowChange).toHaveBeenCalledTimes(2)
      expect(onRowChange.mock.calls[1][3]).toBe('Gamma')
    })

    it('resyncs local state when external value changes', async () => {
      const user = userEvent.setup({ delay: null })
      const columns: ColumnDef<TestRow>[] = [{ key: 'name', label: 'Name', type: 'text' }]
      const onChange = jest.fn()

      const { rerender } = renderWithIntl(
        <EditableGrid columns={columns} data={[{ id: '1', name: 'Old' }]} onChange={onChange} />,
      )

      await user.click(screen.getByText('Old'))
      const input = screen.getByRole('textbox') as HTMLInputElement
      await user.clear(input)
      await user.type(input, 'Draft')
      expect(input.value).toBe('Draft')

      rerender(
        <EditableGrid columns={columns} data={[{ id: '1', name: 'External' }]} onChange={onChange} />,
      )
      expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('External')
    })

    it('falls back to text editor when select has no options or link has no fetchOptions', async () => {
      const user = userEvent.setup({ delay: null })
      const onDataChange = jest.fn()
      const columns: ColumnDef<TestRow>[] = [
        { key: 'category', label: 'Category', type: 'select' },
        { key: 'itemId', label: 'Item', type: 'link' },
      ]

      renderWithIntl(
        <ControlledGrid
          initialData={[{ id: '1', category: 'Cat1', itemId: 'Item1' }]}
          columns={columns}
          onDataChange={onDataChange}
        />,
      )

      await user.click(screen.getByText('Cat1'))
      const catInput = screen.getByRole('textbox')
      await user.clear(catInput)
      await user.type(catInput, 'Cat2{Enter}')
      expect(onDataChange).toHaveBeenLastCalledWith([{ id: '1', category: 'Cat2', itemId: 'Item1' }])

      await user.click(screen.getByText('Item1'))
      const linkFallbackInput = screen.getByRole('textbox')
      await user.clear(linkFallbackInput)
      await user.type(linkFallbackInput, 'Item2{Enter}')
      expect(onDataChange).toHaveBeenLastCalledWith([{ id: '1', category: 'Cat2', itemId: 'Item2' }])
    })
  })

  describe('number and currency parsing', () => {
    it('uses native type="number", forwards min/max/step, and preserves "", parseFloat, negatives, zero, and off-step values without rounding', async () => {
      const user = userEvent.setup({ delay: null })
      const onDataChange = jest.fn()
      const onRowChange = jest.fn()
      const columns: ColumnDef<TestRow>[] = [
        {
          key: 'price',
          label: 'Price',
          type: 'currency',
          precision: 3,
          min: -100,
          max: 5000,
          step: 0.01,
        },
        {
          key: 'qty',
          label: 'Qty',
          type: 'number',
        },
      ]

      renderWithIntl(
        <ControlledGrid
          initialData={[{ id: '1', price: 10, qty: 2 }]}
          columns={columns}
          onDataChange={onDataChange}
          onRowChange={onRowChange}
        />,
      )

      // Check attributes on currency input
      await user.click(screen.getByText('10.000'))
      const priceInput = screen.getByRole('spinbutton')
      expect(priceInput).toHaveAttribute('type', 'number')
      expect(priceInput).toHaveAttribute('min', '-100')
      expect(priceInput).toHaveAttribute('max', '5000')
      expect(priceInput).toHaveAttribute('step', '0.01')

      // Off-step fractional input commits unrounded 1234.5678 while displaying 1,234.568
      await user.clear(priceInput)
      await user.type(priceInput, '1234.5678')
      await user.keyboard('{Enter}')
      expect(onRowChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ price: 1234.5678 }),
        0,
        'price',
        1234.5678,
        undefined,
      )
      expect(screen.getByText('1,234.568')).toBeInTheDocument()

      // Negative value
      await user.click(screen.getByText('1,234.568'))
      const priceInputNeg = screen.getByRole('spinbutton')
      await user.clear(priceInputNeg)
      await user.type(priceInputNeg, '-42.5')
      await user.keyboard('{Enter}')
      expect(onRowChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ price: -42.5 }),
        0,
        'price',
        -42.5,
        undefined,
      )

      // Zero value (number 0, not '')
      await user.click(screen.getByText('-42.500'))
      const priceInputZero = screen.getByRole('spinbutton')
      await user.clear(priceInputZero)
      await user.type(priceInputZero, '0')
      await user.keyboard('{Enter}')
      expect(onRowChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ price: 0 }),
        0,
        'price',
        0,
        undefined,
      )
      expect(onRowChange.mock.calls[onRowChange.mock.calls.length - 1][3]).toBe(0)

      // Clearing commits '' (not 0)
      await user.click(screen.getByText('0.000'))
      const priceInputClear = screen.getByRole('spinbutton')
      await user.clear(priceInputClear)
      await user.keyboard('{Enter}')
      expect(onRowChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ price: '' }),
        0,
        'price',
        '',
        undefined,
      )
      expect(onRowChange.mock.calls[onRowChange.mock.calls.length - 1][3]).toBe('')

      // Omitted step defaults to 'any', and '12.5' commits 12.5 via parseFloat
      await user.click(screen.getByText('2'))
      const qtyInput = screen.getByRole('spinbutton')
      expect(qtyInput).toHaveAttribute('step', 'any')
      await user.clear(qtyInput)
      await user.type(qtyInput, '12.5')
      await user.keyboard('{Enter}')
      expect(onRowChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ qty: 12.5 }),
        0,
        'qty',
        12.5,
        undefined,
      )
    })
  })

  describe('precision and display', () => {
    it('formats currency with precision || 2 and ordinary numbers with 0..precision || 3, parsing non-numbers via parseFloat || 0', () => {
      const columns: ColumnDef<TestRow>[] = [
        { key: 'price', label: 'Currency3', type: 'currency', precision: 3 },
        { key: 'rate', label: 'CurrencyDefault', type: 'currency' },
        { key: 'name', label: 'CurrencyZeroPrec', type: 'currency', precision: 0 },
        { key: 'qty', label: 'Qty', type: 'number' },
        { key: 'active', label: 'Qty2', type: 'number', precision: 2 },
      ]

      const data: TestRow[] = [
        { id: '1', price: 1234.5678, rate: '12.3', name: 7, qty: 12.3456, active: 12.3456 },
        { id: '2', price: '45px', rate: 'abc', name: null, qty: '12.5', active: 'bad' },
      ]

      renderWithIntl(<EditableGrid columns={columns} data={data} onChange={jest.fn()} />)

      const rows = screen.getAllByRole('row')
      // Row 1 (index 1 after header)
      expect(within(rows[1]).getByText('1,234.568')).toBeInTheDocument()
      expect(within(rows[1]).getByText('12.30')).toBeInTheDocument()
      expect(within(rows[1]).getByText('7.00')).toBeInTheDocument()
      expect(within(rows[1]).getByText('12.346')).toBeInTheDocument()
      expect(within(rows[1]).getByText('12.35')).toBeInTheDocument()

      // Row 2
      expect(within(rows[2]).getByText('45.000')).toBeInTheDocument()
      expect(within(rows[2]).getAllByText('0.00')).toHaveLength(2)
      expect(within(rows[2]).getByText('12.5')).toBeInTheDocument()
      expect(within(rows[2]).getByText('0')).toBeInTheDocument()
    })

    it('treats number precision: 0 as fallback 3', () => {
      const columns: ColumnDef<TestRow>[] = [
        { key: 'qty', label: 'Qty0', type: 'number', precision: 0 },
      ]
      renderWithIntl(<EditableGrid columns={columns} data={[{ id: '1', qty: 1.2345 }]} onChange={jest.fn()} />)
      expect(screen.getByText('1.235')).toBeInTheDocument()
    })
  })

  describe('readonly, calculated and custom cells', () => {
    it('does not open editors for readonly or calculated cells and formats calculated currency', async () => {
      const user = userEvent.setup({ delay: null })
      const calcSpy = jest.fn((row: TestRow) => Number(row.qty) * Number(row.price))
      const renderSpy = jest.fn((val: unknown) => `Rendered:${String(val)}`)

      const columns: ColumnDef<TestRow>[] = [
        { key: 'qty', label: 'ReadonlyNum', type: 'readonly', precision: 3 },
        { key: 'name', label: 'ReadonlyStr', type: 'readonly' },
        { key: 'price', label: 'CalcCurrencyNoRender', type: 'currency', calculate: calcSpy },
        {
          key: 'rate',
          label: 'CalcWithRender',
          type: 'currency',
          calculate: () => 50,
          render: renderSpy,
        },
      ]

      const row: TestRow = { id: '1', qty: 1234.5, name: 'Locked', price: 2.5 }
      renderWithIntl(<EditableGrid columns={columns} data={[row]} onChange={jest.fn()} />)

      expect(screen.getByText('1,234.500')).toBeInTheDocument()
      expect(screen.getByText('Locked')).toBeInTheDocument()
      // The amount is grouped and keeps its own column precision.
      expect(screen.getByText('3,086.25')).toBeInTheDocument()
      expect(screen.getByText('Rendered:50')).toBeInTheDocument()
      expect(calcSpy).toHaveBeenCalledWith(row)
      expect(renderSpy).toHaveBeenCalledWith(50, row, 0)

      await user.click(screen.getByText('1,234.500'))
      await user.click(screen.getByText('Locked'))
      await user.click(screen.getByText('3,086.25'))
      await user.click(screen.getByText('Rendered:50'))

      expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
      expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument()
    })

    it('opens custom-rendered ordinary cell only when enabled and editable', async () => {
      const user = userEvent.setup({ delay: null })
      const columns: ColumnDef<TestRow>[] = [
        {
          key: 'name',
          label: 'EditableCustom',
          type: 'text',
          render: (val, _row, idx) => `Custom(${idx}):${String(val)}`,
        },
        {
          key: 'category',
          label: 'ReadonlyCustom',
          type: 'text',
          editable: false,
          render: (val) => `NoEdit:${String(val)}`,
        },
      ]

      const { rerender } = renderWithIntl(
        <ControlledGrid
          initialData={[{ id: '1', name: 'One', category: 'Two' }]}
          columns={columns}
        />,
      )

      await user.click(screen.getByText('NoEdit:Two'))
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument()

      await user.click(screen.getByText('Custom(0):One'))
      expect(screen.getByRole('textbox')).toBeInTheDocument()

      // Disabled grid prevents custom cell from opening
      rerender(
        <EditableGrid
          columns={columns}
          data={[{ id: '1', name: 'One', category: 'Two' }]}
          onChange={jest.fn()}
          disabled
        />,
      )
      await user.click(screen.getByText('Custom(0):One'))
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    })
  })

  describe('checkbox, select and link columns', () => {
    it('checkbox reflects Boolean(value), emits boolean immediately, and respects disabled/editable', async () => {
      const user = userEvent.setup({ delay: null })
      const onDataChange = jest.fn()
      const columns: ColumnDef<TestRow>[] = [
        { key: 'active', label: 'Active', type: 'checkbox' },
        { key: 'name', label: 'LockedCheck', type: 'checkbox', editable: false },
      ]

      renderWithIntl(
        <ControlledGrid
          initialData={[{ id: '1', active: '', name: 1 }]}
          columns={columns}
          onDataChange={onDataChange}
        />,
      )

      const checkboxes = screen.getAllByRole('checkbox')
      expect(checkboxes[0]).not.toBeChecked()
      expect(checkboxes[1]).toBeChecked()
      expect(checkboxes[1]).toBeDisabled()

      await user.click(checkboxes[0])
      expect(onDataChange).toHaveBeenCalledTimes(1)
      expect(onDataChange.mock.calls[0][0][0].active).toBe(true)
      expect(checkboxes[0]).toBeChecked()

      await user.click(checkboxes[0])
      expect(onDataChange).toHaveBeenCalledTimes(2)
      expect(onDataChange.mock.calls[1][0][0].active).toBe(false)
      expect(checkboxes[0]).not.toBeChecked()

      // Space on the focused box activates it the same way a click does
      checkboxes[0].focus()
      await user.keyboard(' ')
      expect(onDataChange).toHaveBeenCalledTimes(3)
      expect(onDataChange.mock.calls[2][0][0].active).toBe(true)
      expect(checkboxes[0]).toBeChecked()
    })

    it('keeps the 16px box and grows its hit area to 44x44 below xl with a pseudo-element', () => {
      const columns: ColumnDef<TestRow>[] = [{ key: 'active', label: 'Active', type: 'checkbox' }]

      renderWithIntl(
        <EditableGrid columns={columns} data={[{ id: '1', active: '' }]} onChange={jest.fn()} />,
      )

      const checkbox = screen.getByRole('checkbox', { name: 'Active' })
      expect(checkbox).toHaveClass('size-[16px]', 'relative')
      expect(checkbox).toHaveClass("after:content-['']", 'after:absolute', 'after:-inset-[15px]')
      expect(checkbox).toHaveClass('xl:after:hidden')

      const hitArea = checkbox.parentElement
      expect(hitArea).not.toBeNull()
      expect(hitArea).toHaveClass('min-h-[44px]', 'xl:min-h-0')
    })

    it('commits select strings including "" immediately and blur does not emit again', async () => {
      const user = userEvent.setup({ delay: null })
      const onDataChange = jest.fn()
      const onRowChange = jest.fn()
      const columns: ColumnDef<TestRow>[] = [
        {
          key: 'category',
          label: 'Category',
          type: 'select',
          placeholder: 'Pick one',
          options: [
            { value: 'parts', label: 'Parts' },
            { value: 'labor', label: 'Labor' },
          ],
        },
      ]

      renderWithIntl(
        <>
          <ControlledGrid
            initialData={[{ id: '1', category: '' }]}
            columns={columns}
            onDataChange={onDataChange}
            onRowChange={onRowChange}
          />
          <button type="button">Outside</button>
        </>,
      )

      const select = screen.getByRole('combobox', { name: 'Category' })
      expect(select).toHaveTextContent('Pick one')
      await user.click(select)
      await user.click(screen.getByRole('option', { name: 'Parts' }))
      expect(select).toHaveFocus()
      expect(onDataChange).toHaveBeenCalledTimes(1)
      expect(onRowChange).toHaveBeenCalledTimes(1)
      expect(onRowChange.mock.calls[0][3]).toBe('parts')

      await user.keyboard('{Enter}')
      await user.click(screen.getByRole('option', { name: 'Pick one' }))
      expect(onDataChange).toHaveBeenCalledTimes(2)
      expect(onRowChange).toHaveBeenCalledTimes(2)
      expect(onRowChange.mock.calls[1][3]).toBe('')

      await user.click(screen.getByRole('button', { name: 'Outside' }))
      expect(onDataChange).toHaveBeenCalledTimes(2)
    })

    it('link column displays initial/external value, fetches, creates new, selects option, and clears with explicit undefined', async () => {
      const user = userEvent.setup({ delay: null })
      const opt1: LinkFieldOption = { value: 'p1', label: 'Oil Filter', sublabel: 'OF-1' }
      const fetchOptions = jest.fn().mockResolvedValue([opt1])
      const onCreateNew = jest.fn()
      const onRowChange = jest.fn()
      const onChange = jest.fn()

      const columns: ColumnDef<TestRow>[] = [
        {
          key: 'itemId',
          label: 'Item',
          type: 'link',
          placeholder: 'Search items',
          fetchOptions,
          onCreateNew,
          createLabel: 'Add item',
        },
      ]

      const { rerender } = renderWithIntl(
        <EditableGrid
          columns={columns}
          data={[{ id: '1', itemId: 'Initial Item' }]}
          onChange={onChange}
          onRowChange={onRowChange}
        />,
      )

      const input = screen.getByRole('combobox', { name: 'Search items' }) as HTMLInputElement
      expect(input.value).toBe('Initial Item')

      // External sync
      rerender(
        <EditableGrid
          columns={columns}
          data={[{ id: '1', itemId: 'Synced Item' }]}
          onChange={onChange}
          onRowChange={onRowChange}
        />,
      )
      expect(input.value).toBe('Synced Item')

      // Open options and select
      await user.click(screen.getByRole('button', { name: 'Toggle options' }))
      await waitFor(() => {
        expect(fetchOptions).toHaveBeenCalledWith('')
      })
      const optionEl = await screen.findByRole('option', { name: /Oil Filter/ })
      await user.click(optionEl)

      await waitFor(() => {
        expect(input.value).toBe('Oil Filter')
      })
      expect(onRowChange).toHaveBeenCalledTimes(1)
      expect(onRowChange.mock.calls[0][3]).toBe('p1')
      expect(onRowChange.mock.calls[0][4]).toBe(opt1)

      // Clear propagates '' and explicit undefined
      await user.click(screen.getByRole('button', { name: 'Clear selection' }))
      expect(onRowChange).toHaveBeenCalledTimes(2)
      expect(onRowChange.mock.calls[1]).toHaveLength(5)
      expect(onRowChange.mock.calls[1][3]).toBe('')
      expect(onRowChange.mock.calls[1][4]).toBeUndefined()

      // Search & create new
      await user.type(input, 'Spark Plug')
      await waitFor(() => {
        expect(fetchOptions).toHaveBeenCalledWith('Spark Plug')
      })
      const createOpt = await screen.findByRole('option', { name: /Add item/ })
      await user.click(createOpt)
      expect(onCreateNew).toHaveBeenCalledWith('Spark Plug')
    })
  })
})

describe('EditableGrid — the formatting of station 2.7', () => {
  it('keeps decimal text exact in the currency cell and footer', () => {
    const columns: ColumnDef<TestRow>[] = [{ key: 'price', label: 'Price', type: 'currency', precision: 3 }]
    renderWithIntl(
      <EditableGrid
        columns={columns}
        data={[{ id: '1', price: '9999999999999.999' }, { id: '2', price: '-9999999999999.998' }]}
        onChange={jest.fn()}
        footerTotals={[{ key: 'price' }]}
      />,
      { locale: 'ar' },
    )
    const [, first, second, footer] = screen.getAllByRole('row')
    expect(within(footer).getByText('0.001')).toBeInTheDocument()
    expect(within(first).getByText('9,999,999,999,999.999')).toBeInTheDocument()
    expect(within(second).getByText('-9,999,999,999,999.998')).toBeInTheDocument()
  })

  it('shows the exact decimal of a cell and of its footer total, and not the decimal of a float', () => {
    const columns: ColumnDef<TestRow>[] = [
      { key: 'price', label: 'Price', type: 'currency', precision: 2 },
    ]

    // 2.675 is a tie at the second decimal: the exact decimal rounds away
    // from zero and reads 2.68, while the binary value of the float reads
    // 2.67.
    renderWithIntl(
      <EditableGrid
        columns={columns}
        data={[{ id: '1', price: 2.675 }]}
        onChange={jest.fn()}
        footerTotals={[{ key: 'price' }]}
      />,
    )

    expect(screen.getAllByText('2.68')).toHaveLength(2)
  })

  it('reads the quantity of a cell through the shared layer and not with the default locale of the runtime', () => {
    const columns: ColumnDef<TestRow>[] = [{ key: 'qty', label: 'Qty', type: 'number' }]

    // The runtime of the browser writes a number with its own locale; the
    // cell reads its quantity through the shared layer.
    const runtimeLocale = jest
      .spyOn(Number.prototype, 'toLocaleString')
      .mockImplementation(() => '9.999')

    try {
      renderWithIntl(
        <EditableGrid
          columns={columns}
          data={[{ id: '1', qty: 1234 }]}
          onChange={jest.fn()}
        />,
        { locale: 'ar' },
      )

      expect(screen.getByText('1,234')).toBeInTheDocument()
    } finally {
      runtimeLocale.mockRestore()
    }
  })

  it('keeps the raw value of an edit while the cell shows the rounded text', async () => {
    const user = userEvent.setup({ delay: null })
    const onRowChange = jest.fn()
    const columns: ColumnDef<TestRow>[] = [
      { key: 'price', label: 'Price', type: 'currency', precision: 3 },
    ]

    renderWithIntl(
      <ControlledGrid
        initialData={[{ id: '1', price: 10 }]}
        columns={columns}
        onRowChange={onRowChange}
      />,
    )

    await user.click(screen.getByText('10.000'))
    const input = screen.getByRole('spinbutton')
    await user.clear(input)
    await user.type(input, '1234.5678')
    await user.keyboard('{Enter}')

    // The value of the row is the value that was typed: the presentation
    // never becomes a calculation input.
    expect(onRowChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ price: 1234.5678 }),
      0,
      'price',
      1234.5678,
      undefined,
    )
    expect(screen.getByText('1,234.568')).toBeInTheDocument()
  })

  it('reads the quantities of a hundred rows with one set of formatters', () => {
    const columns: ColumnDef<TestRow>[] = [
      { key: 'price', label: 'Price', type: 'currency', precision: 3 },
    ]
    const rows: TestRow[] = Array.from({ length: 100 }, (_, index) => ({
      id: String(index),
      price: index + 0.5,
    }))

    // The formatters of the first row are already built.
    renderWithIntl(<EditableGrid columns={columns} data={rows.slice(0, 1)} onChange={jest.fn()} />)

    const built = jest.spyOn(Intl, 'NumberFormat')
    try {
      renderWithIntl(<EditableGrid columns={columns} data={rows} onChange={jest.fn()} />)
      expect(built).toHaveBeenCalledTimes(0)
    } finally {
      built.mockRestore()
    }

    expect(screen.getAllByText('99.500')).toHaveLength(1)
  })
})
