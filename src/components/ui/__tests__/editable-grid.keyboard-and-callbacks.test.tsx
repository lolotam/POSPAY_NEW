import * as React from 'react'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'
import { EditableGrid, type ColumnDef } from '@/components/ui/editable-grid'
import type { LinkFieldOption } from '@/components/ui/link-field'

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
  name?: string
  secret?: string
  locked?: string
  qty?: number | string
  price?: number | string
  total?: number
  category?: string
  active?: boolean
  itemId?: string
  itemName?: string
}

describe('EditableGrid — keyboard navigation and callbacks', () => {
  describe('focus, Enter, Escape, Tab, and Alt+Arrows', () => {
    it('focuses and selects input text on click, commits once on Enter, and closes without commit on Escape keeping local draft on reopen', async () => {
      const user = userEvent.setup({ delay: null })
      const onChange = jest.fn()
      const onRowChange = jest.fn()
      const columns: ColumnDef<TestRow>[] = [
        { key: 'name', label: 'Name', type: 'text' },
      ]

      renderWithIntl(
        <EditableGrid
          columns={columns}
          data={[{ id: '1', name: 'Original' }]}
          onChange={onChange}
          onRowChange={onRowChange}
        />,
      )

      // Click opens editor, focuses, and selects text
      await user.click(screen.getByText('Original'))
      const input = screen.getByRole('textbox') as HTMLInputElement
      expect(input).toHaveFocus()
      expect(input.selectionStart).toBe(0)
      expect(input.selectionEnd).toBe('Original'.length)

      // Type draft then press Escape: closes without emitting, draft survives reopen
      await user.clear(input)
      await user.type(input, 'DraftValue')
      await user.keyboard('{Escape}')

      expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
      expect(onChange).not.toHaveBeenCalled()
      expect(onRowChange).not.toHaveBeenCalled()
      expect(screen.getByText('Original')).toBeInTheDocument()

      // Reopen sees local draft still present
      await user.click(screen.getByText('Original'))
      const reopened = screen.getByRole('textbox') as HTMLInputElement
      expect(reopened.value).toBe('DraftValue')

      // Enter prevents default, commits once, and closes
      let enterDefaultPrevented = false
      const trackEnter = (e: globalThis.KeyboardEvent) => {
        if (e.key === 'Enter') {
          enterDefaultPrevented = e.defaultPrevented
        }
      }
      document.addEventListener('keydown', trackEnter)
      await user.keyboard('{Enter}')
      document.removeEventListener('keydown', trackEnter)
      expect(enterDefaultPrevented).toBe(true)

      expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
      expect(onChange).toHaveBeenCalledTimes(1)
      expect(onRowChange).toHaveBeenCalledTimes(1)
      expect(onRowChange.mock.calls[0][3]).toBe('DraftValue')
    })

    it('Tab and Shift+Tab skip hidden/ineligible columns, cross rows only past ineligible neighbors, and stay put at actual edge columns', async () => {
      const user = userEvent.setup({ delay: null })
      const onChange = jest.fn()
      const columns: ColumnDef<TestRow>[] = [
        { key: 'secret', label: 'Secret', type: 'text', hidden: true },
        { key: 'name', label: 'Name', type: 'text' },
        { key: 'locked', label: 'Locked', type: 'text', editable: false },
        { key: 'qty', label: 'Qty', type: 'number' },
        { key: 'total', label: 'Total', type: 'readonly', calculate: (r) => Number(r.qty) * 2 },
      ]

      const data: TestRow[] = [
        { id: '1', secret: 's1', name: 'Row1Name', locked: 'L1', qty: 10 },
        { id: '2', secret: 's2', name: 'Row2Name', locked: 'L2', qty: 20 },
      ]

      renderWithIntl(<EditableGrid columns={columns} data={data} onChange={onChange} />)

      // Click Row1Name (visible col 0)
      await user.click(screen.getByText('Row1Name'))
      expect(screen.getByRole('textbox')).toHaveValue('Row1Name')

      // Type a draft before Tabbing (baseline: Tab switches editingCell without calling blur commit)
      await user.type(screen.getByRole('textbox'), 'Edited')

      // Tab skips 'Locked' (visible col 1) -> lands on 'Qty' (visible col 2)
      await user.keyboard('{Tab}')
      expect(onChange).not.toHaveBeenCalled()
      const row1Qty = screen.getByRole('spinbutton')
      expect(row1Qty).toHaveFocus()
      expect(row1Qty).toHaveValue(10)

      // Tab from visible col 2 ('Qty') sees neighbor visible col 3 ('Total', calculated/ineligible),
      // scans past it to row edge, and crosses to first editable col of Row 2 ('Row2Name')
      await user.keyboard('{Tab}')
      const row2Name = screen.getByRole('textbox')
      expect(row2Name).toHaveFocus()
      expect(row2Name).toHaveValue('Row2Name')

      // Shift+Tab from visible col 0 ('Row2Name') is at actual first column -> stays put!
      await user.keyboard('{Shift>}{Tab}{/Shift}')
      expect(screen.getByRole('textbox')).toHaveFocus()
      expect(screen.getByRole('textbox')).toHaveValue('Row2Name')

      // Move to visible col 2 on Row 2 via Tab -> Qty=20
      await user.keyboard('{Tab}')
      expect(screen.getByRole('spinbutton')).toHaveValue(20)

      // Shift+Tab skips Locked -> back to Row2Name
      await user.keyboard('{Shift>}{Tab}{/Shift}')
      expect(screen.getByRole('textbox')).toHaveValue('Row2Name')
    })

    it('stays put when Tabbing from the actual last visible column', async () => {
      const user = userEvent.setup({ delay: null })
      const columns: ColumnDef<TestRow>[] = [
        { key: 'name', label: 'Name', type: 'text' },
        { key: 'qty', label: 'Qty', type: 'number' },
      ]
      const data: TestRow[] = [
        { id: '1', name: 'R1', qty: 11 },
        { id: '2', name: 'R2', qty: 22 },
      ]

      renderWithIntl(<EditableGrid columns={columns} data={data} onChange={jest.fn()} />)

      await user.click(screen.getByText('11'))
      expect(screen.getByRole('spinbutton')).toHaveValue(11)

      // At actual last column (col 1 of 2), Tab stays put
      await user.keyboard('{Tab}')
      expect(screen.getByRole('spinbutton')).toHaveValue(11)
      expect(screen.getByRole('spinbutton')).toHaveFocus()
    })

    it('Alt+ArrowDown and Alt+ArrowUp move vertically in same column for text, number, and select; plain arrows do not move cells', async () => {
      const user = userEvent.setup({ delay: null })
      const columns: ColumnDef<TestRow>[] = [
        { key: 'name', label: 'Name', type: 'text' },
        { key: 'qty', label: 'Qty', type: 'number' },
        {
          key: 'category',
          label: 'Category',
          type: 'select',
          options: [
            { value: 'a', label: 'A' },
            { value: 'b', label: 'B' },
          ],
        },
      ]
      const data: TestRow[] = [
        { id: '1', name: 'First', qty: 11, category: 'a' },
        { id: '2', name: 'Second', qty: 22, category: 'b' },
      ]

      renderWithIntl(<EditableGrid columns={columns} data={data} onChange={jest.fn()} />)

      // Text column: plain ArrowDown stays on First; Alt+ArrowDown moves to Second; bounded at last row; Alt+ArrowUp returns
      await user.click(screen.getByText('First'))
      await user.keyboard('{ArrowDown}')
      expect(screen.getByRole('textbox')).toHaveValue('First')

      await user.keyboard('{Alt>}{ArrowDown}{/Alt}')
      expect(screen.getByRole('textbox')).toHaveValue('Second')
      await user.keyboard('{Alt>}{ArrowDown}{/Alt}')
      expect(screen.getByRole('textbox')).toHaveValue('Second')

      await user.keyboard('{Alt>}{ArrowUp}{/Alt}')
      expect(screen.getByRole('textbox')).toHaveValue('First')
      await user.keyboard('{Alt>}{ArrowUp}{/Alt}')
      expect(screen.getByRole('textbox')).toHaveValue('First')
      await user.keyboard('{Escape}')

      // Number column: Alt+ArrowDown / Alt+ArrowUp
      await user.click(screen.getByText('11'))
      expect(screen.getByRole('spinbutton')).toHaveValue(11)
      await user.keyboard('{Alt>}{ArrowDown}{/Alt}')
      expect(screen.getByRole('spinbutton')).toHaveValue(22)
      await user.keyboard('{Alt>}{ArrowUp}{/Alt}')
      expect(screen.getByRole('spinbutton')).toHaveValue(11)
      await user.keyboard('{Escape}')

      // Native select column: Alt+ArrowDown moves focus to row 2's select, Enter ends editing
      const selects = screen.getAllByRole('combobox')
      await user.click(selects[0])
      expect(selects[0]).toHaveFocus()
      fireEvent.keyDown(selects[0], { key: 'ArrowDown', altKey: true })
      expect(selects[1]).toHaveFocus()
      fireEvent.keyDown(selects[1], { key: 'ArrowUp', altKey: true })
      expect(selects[0]).toHaveFocus()
    })

    it('checkbox and LinkField own their key events and disabled/loading cells do not open editors', async () => {
      const user = userEvent.setup({ delay: null })
      const fetchOptions = jest.fn().mockResolvedValue([{ value: '1', label: 'One' }])
      const columns: ColumnDef<TestRow>[] = [
        { key: 'active', label: 'Active', type: 'checkbox' },
        { key: 'itemId', label: 'Item', type: 'link', fetchOptions },
        { key: 'name', label: 'Name', type: 'text' },
        { key: 'locked', label: 'Locked', type: 'text', editable: false },
      ]

      const { rerender } = renderWithIntl(
        <EditableGrid
          columns={columns}
          data={[
            { id: '1', active: false, itemId: '', name: 'Row1', locked: 'ReadOnlyCell' },
            { id: '2', active: true, itemId: '', name: 'Row2', locked: 'ReadOnlyCell2' },
          ]}
          onChange={jest.fn()}
        />,
      )

      // Locked cell never opens
      await user.click(screen.getByText('ReadOnlyCell'))
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument()

      // Checkbox handles its own key events (Alt+ArrowDown does not move focus to row 2 checkbox)
      const checkboxes = screen.getAllByRole('checkbox')
      checkboxes[0].focus()
      fireEvent.keyDown(checkboxes[0], { key: 'ArrowDown', altKey: true })
      expect(checkboxes[0]).toHaveFocus()

      // LinkField handles its own key events (does not open text input or move to row 2 link on Alt+ArrowDown)
      const linkInputs = screen.getAllByRole('combobox')
      linkInputs[0].focus()
      fireEvent.keyDown(linkInputs[0], { key: 'ArrowDown', altKey: true })
      expect(linkInputs[0]).toHaveFocus()

      // Loading grid prevents opening editable text cell
      rerender(
        <EditableGrid
          columns={columns}
          data={[{ id: '1', active: false, itemId: '', name: 'Row1', locked: 'ReadOnlyCell' }]}
          onChange={jest.fn()}
          loading
        />,
      )
      await user.click(screen.getByText('Row1'))
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    })
  })

  describe('callbacks, row identity, column.onChange merge, and link double-call', () => {
    it('passes new array with preserved identity for unchanged rows, 5-arg onRowChange, and merges column.onChange overrides', async () => {
      const user = userEvent.setup({ delay: null })
      const row0: TestRow = { id: '1', name: 'First', qty: 5, price: 10, total: 50 }
      const row1: TestRow = { id: '2', name: 'Second', qty: 3, price: 5, total: 15 }
      const initialData = [row0, row1]

      const onDataChange = jest.fn()
      const onRowChange = jest.fn()
      const columnOnChange = jest.fn((value: unknown, oldRow: TestRow) => ({
        qty: Number(value) * 10, // overrides the keyed update
        total: Number(value) * 10 * Number(oldRow.price),
      }))

      const columns: ColumnDef<TestRow>[] = [
        { key: 'name', label: 'Name', type: 'text' },
        { key: 'qty', label: 'Qty', type: 'number', onChange: columnOnChange },
        { key: 'total', label: 'Total', type: 'readonly' },
      ]

      function Wrapper() {
        const [data, setData] = React.useState(initialData)
        return (
          <EditableGrid
            columns={columns}
            data={data}
            onChange={(next) => {
              setData(next)
              onDataChange(next)
            }}
            onRowChange={onRowChange}
          />
        )
      }

      renderWithIntl(<Wrapper />)

      await user.click(screen.getByText('5'))
      const input = screen.getByRole('spinbutton')
      await user.clear(input)
      await user.type(input, '4{Enter}')

      expect(columnOnChange).toHaveBeenCalledTimes(1)
      expect(columnOnChange).toHaveBeenCalledWith(4, row0, 0, undefined)

      expect(onDataChange).toHaveBeenCalledTimes(1)
      const nextData = onDataChange.mock.calls[0][0] as TestRow[]
      expect(nextData).not.toBe(initialData)
      expect(nextData[0]).not.toBe(row0)
      expect(nextData[1]).toBe(row1) // preserved by identity
      expect(nextData[0]).toEqual({ id: '1', name: 'First', qty: 40, price: 10, total: 400 })

      // onRowChange gets (updatedRow, originalIndex, key, rawValue, option)
      expect(onRowChange).toHaveBeenCalledTimes(1)
      expect(onRowChange.mock.calls[0]).toHaveLength(5)
      expect(onRowChange.mock.calls[0][0]).toBe(nextData[0])
      expect(onRowChange.mock.calls[0][1]).toBe(0)
      expect(onRowChange.mock.calls[0][2]).toBe('qty')
      expect(onRowChange.mock.calls[0][3]).toBe(4)
      expect(onRowChange.mock.calls[0][4]).toBeUndefined()
    })

    it('for link columns calls column.onChange twice (merging only the first return) on both select and clear', async () => {
      const user = userEvent.setup({ delay: null })
      const opt1: LinkFieldOption = { value: 'item-1', label: 'Brake Pad' }
      const fetchOptions = jest.fn().mockResolvedValue([opt1])
      const onDataChange = jest.fn()
      const onRowChange = jest.fn()

      let callCount = 0
      const linkColumnOnChange = jest.fn((val: unknown) => {
        callCount += 1
        return {
          itemName: callCount === 1 ? `Merged-${String(val)}` : 'ShouldNotMerge',
        }
      })

      const row0: TestRow = { id: '1', itemId: '', itemName: '' }
      const columns: ColumnDef<TestRow>[] = [
        {
          key: 'itemId',
          label: 'Item',
          type: 'link',
          placeholder: 'Pick item',
          fetchOptions,
          onChange: linkColumnOnChange,
        },
        { key: 'itemName', label: 'Item Name', type: 'readonly' },
      ]

      function Wrapper() {
        const [data, setData] = React.useState([row0])
        return (
          <EditableGrid
            columns={columns}
            data={data}
            onChange={(next) => {
              setData(next)
              onDataChange(next)
            }}
            onRowChange={onRowChange}
          />
        )
      }

      renderWithIntl(<Wrapper />)

      // Select option
      await user.click(screen.getByRole('button', { name: 'Toggle options' }))
      const optionEl = await screen.findByRole('option', { name: /Brake Pad/ })
      await user.click(optionEl)

      await waitFor(() => {
        expect(linkColumnOnChange).toHaveBeenCalledTimes(2)
      })
      expect(linkColumnOnChange).toHaveBeenNthCalledWith(1, 'item-1', row0, 0, opt1)
      expect(linkColumnOnChange).toHaveBeenNthCalledWith(2, 'item-1', row0, 0, opt1)

      // Only the first return is merged
      expect(onDataChange.mock.calls[0][0][0].itemName).toBe('Merged-item-1')
      expect(screen.getByText('Merged-item-1')).toBeInTheDocument()
      expect(onRowChange).toHaveBeenCalledTimes(1)
      expect(onRowChange.mock.calls[0][4]).toBe(opt1)

      // Clear selection
      const rowAfterSelect = onDataChange.mock.calls[0][0][0]
      await user.click(screen.getByRole('button', { name: 'Clear selection' }))

      expect(linkColumnOnChange).toHaveBeenCalledTimes(4)
      expect(linkColumnOnChange).toHaveBeenNthCalledWith(3, '', rowAfterSelect, 0, undefined)
      expect(linkColumnOnChange).toHaveBeenNthCalledWith(4, '', rowAfterSelect, 0, undefined)
      expect(onRowChange).toHaveBeenCalledTimes(2)
      expect(onRowChange.mock.calls[1]).toHaveLength(5)
      expect(onRowChange.mock.calls[1][3]).toBe('')
      expect(onRowChange.mock.calls[1][4]).toBeUndefined()
    })
  })
})

describe('EditableGrid — the keyboard behavior with the formatting of station 2.7', () => {
  it('keeps the keyboard of a numeric cell and reads the quantity through the shared layer', async () => {
    const user = userEvent.setup({ delay: null })
    const onRowChange = jest.fn()
    const columns: ColumnDef<TestRow>[] = [
      { key: 'qty', label: 'Qty', type: 'number', precision: 3 },
    ]

    // The runtime of the browser writes a number with its own locale; the
    // cell reads its quantity through the shared layer.
    const runtimeLocale = jest
      .spyOn(Number.prototype, 'toLocaleString')
      .mockImplementation(() => '9.999')

    try {
      function ControlledGrid() {
        const [rows, setRows] = React.useState<TestRow[]>([{ id: '1', qty: 2 }])
        return (
          <EditableGrid
            columns={columns}
            data={rows}
            onChange={(next) => {
              setRows(next)
              onChange(next)
            }}
            onRowChange={onRowChange}
          />
        )
      }

      const onChange = jest.fn()

      renderWithIntl(<ControlledGrid />, { locale: 'ar' })

      await user.click(screen.getByText('2'))
      const input = screen.getByRole('spinbutton')
      await user.clear(input)
      await user.type(input, '12.5{Enter}')

      // The value of the row is the value that was typed.
      expect(onRowChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ qty: 12.5 }),
        0,
        'qty',
        12.5,
        undefined,
      )
      expect(screen.getByText('12.5')).toBeInTheDocument()
    } finally {
      runtimeLocale.mockRestore()
    }
  })
})
