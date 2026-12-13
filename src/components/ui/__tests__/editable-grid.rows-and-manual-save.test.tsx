import * as React from 'react'
import vm from 'vm'
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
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
  jest.useRealTimers()
  jest.restoreAllMocks()
})

function createDeferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

interface TestRow extends Record<string, unknown> {
  id: string
  customId?: string
  group?: string | null
  name?: string
  qty?: number | string
  price?: number | string
  isNew?: boolean
  itemId?: string
}

describe('EditableGrid — rows, grouping, totals, and manual save', () => {
  it.each(['en', 'ar'] as const)('groups the visible row count in %s', (locale) => {
    const data = Array.from({ length: 1234 }, (_, index) => ({
      id: String(index),
      group: 'Stock',
    }))
    renderWithIntl(
      <EditableGrid<TestRow>
        columns={[{ key: 'id', label: 'ID', type: 'readonly' }]}
        data={data}
        groupBy="group"
        onChange={jest.fn()}
      />,
      { locale },
    )

    expect(within(screen.getByRole('table')).getByText('(1,234', { exact: false })).toBeInTheDocument()
  })

  it('keeps grouped rows in valid table sections', () => {
    const { container } = renderWithIntl(
      <EditableGrid<TestRow>
        columns={[{ key: 'id', label: 'ID', type: 'readonly' }]}
        data={[{ id: '1', group: 'Stock' }]}
        groupBy="group"
        onChange={jest.fn()}
      />,
    )

    expect(container.querySelector('tbody tbody')).toBeNull()
  })

  describe('add, delete and reorder', () => {
    it('awaits zero-arg onRowAdd, appends once, and focuses first eligible column after 50ms', async () => {
      jest.useFakeTimers({ doNotFake: ['performance'] })
      const user = userEvent.setup({
        delay: null,
        advanceTimers: jest.advanceTimersByTime,
      })
      const deferred = createDeferred<TestRow>()
      const onRowAdd = jest.fn(() => deferred.promise)
      const onDataChange = jest.fn()

      const columns: ColumnDef<TestRow>[] = [
        { key: 'id', label: 'ID', type: 'readonly' },
        { key: 'name', label: 'Name', type: 'text' },
        { key: 'price', label: 'Price', type: 'currency' },
      ]

      function Wrapper() {
        const [data, setData] = React.useState<TestRow[]>([{ id: '1', name: 'First', price: 10 }])
        return (
          <EditableGrid
            columns={columns}
            data={data}
            onChange={(next) => {
              setData(next)
              onDataChange(next)
            }}
            onRowAdd={onRowAdd}
          />
        )
      }

      renderWithIntl(<Wrapper />)

      await user.click(screen.getByRole('button', { name: 'Add Row' }))
      expect(onRowAdd).toHaveBeenCalledTimes(1)
      expect(onRowAdd).toHaveBeenCalledWith()
      expect(onDataChange).not.toHaveBeenCalled()

      await act(async () => {
        deferred.resolve({ id: '2', name: 'Added', price: 25 })
        await deferred.promise
      })

      expect(onDataChange).toHaveBeenCalledTimes(1)
      expect(onDataChange.mock.calls[0][0]).toHaveLength(2)
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument()

      act(() => {
        jest.advanceTimersByTime(50)
      })

      const input = screen.getByRole('textbox')
      expect(input).toHaveValue('Added')
      expect(input).toHaveFocus()

      // Advance past 2000ms highlight timeout cleanly
      act(() => {
        jest.advanceTimersByTime(2000)
      })
    })

    it('creates a temp- row from emptyRow when onRowAdd is omitted and focuses first editable column', async () => {
      jest.useFakeTimers({ doNotFake: ['performance'] })
      const user = userEvent.setup({
        delay: null,
        advanceTimers: jest.advanceTimersByTime,
      })
      const onDataChange = jest.fn()
      const columns: ColumnDef<TestRow>[] = [
        { key: 'name', label: 'Name', type: 'text' },
        { key: 'price', label: 'Price', type: 'number' },
      ]

      function Wrapper() {
        const [data, setData] = React.useState<TestRow[]>([])
        return (
          <EditableGrid
            columns={columns}
            data={data}
            emptyRow={{ name: 'New Item', price: 0 }}
            idField="customId"
            onChange={(next) => {
              setData(next)
              onDataChange(next)
            }}
          />
        )
      }

      renderWithIntl(<Wrapper />)
      expect(screen.getByText('No items. Click "Add Row" to add one.')).toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: 'Add Row' }))

      expect(onDataChange).toHaveBeenCalledTimes(1)
      const addedRow = onDataChange.mock.calls[0][0][0] as TestRow
      expect(String(addedRow.customId)).toMatch(/^temp-/)
      expect(addedRow.name).toBe('New Item')
      expect(addedRow.price).toBe(0)

      act(() => {
        jest.advanceTimersByTime(50)
      })
      expect(screen.getByRole('textbox')).toHaveValue('New Item')
      expect(screen.getByRole('textbox')).toHaveFocus()
    })

    it('awaits onRowDelete before filtering saved rows, and skips onRowDelete for temp- and isNew rows', async () => {
      const user = userEvent.setup({ delay: null })
      const deferred = createDeferred<void>()
      const onRowDelete = jest.fn(() => deferred.promise)
      const onDataChange = jest.fn()

      const columns: ColumnDef<TestRow>[] = [{ key: 'name', label: 'Name', type: 'text' }]
      const savedRow: TestRow = { id: 'saved-1', name: 'Saved' }
      const tempRow: TestRow = { id: 'temp-123', name: 'Temp' }
      const isNewRow: TestRow = { id: 'row-3', name: 'FlaggedNew', isNew: true }

      function Wrapper() {
        const [data, setData] = React.useState<TestRow[]>([savedRow, tempRow, isNewRow])
        return (
          <EditableGrid
            columns={columns}
            data={data}
            onChange={(next) => {
              setData(next)
              onDataChange(next)
            }}
            onRowDelete={onRowDelete}
          />
        )
      }

      renderWithIntl(<Wrapper />)

      // Delete temp- row (index 1) -> skips onRowDelete
      let deleteButtons = screen.getAllByRole('button', { name: 'Delete row' })
      await user.click(deleteButtons[1])
      expect(onRowDelete).not.toHaveBeenCalled()
      expect(onDataChange).toHaveBeenCalledTimes(1)
      expect(screen.queryByText('Temp')).not.toBeInTheDocument()

      // Delete isNew row (now index 1) -> skips onRowDelete
      deleteButtons = screen.getAllByRole('button', { name: 'Delete row' })
      await user.click(deleteButtons[1])
      expect(onRowDelete).not.toHaveBeenCalled()
      expect(onDataChange).toHaveBeenCalledTimes(2)
      expect(screen.queryByText('FlaggedNew')).not.toBeInTheDocument()

      // Delete saved row (index 0) -> awaits onRowDelete before calling onChange
      deleteButtons = screen.getAllByRole('button', { name: 'Delete row' })
      await user.click(deleteButtons[0])
      expect(onRowDelete).toHaveBeenCalledTimes(1)
      expect(onRowDelete).toHaveBeenCalledWith(savedRow, 0)
      expect(onDataChange).toHaveBeenCalledTimes(2) // still waiting

      await act(async () => {
        deferred.resolve()
        await deferred.promise
      })

      expect(onDataChange).toHaveBeenCalledTimes(3)
      expect(onDataChange.mock.calls[2][0]).toEqual([])
    })

    it('updates displayed rows, row numbers, and edit/delete indices when data is rerendered in a new order', async () => {
      const user = userEvent.setup({ delay: null })
      const onRowDelete = jest.fn()
      const onRowChange = jest.fn()
      const columns: ColumnDef<TestRow>[] = [{ key: 'name', label: 'Name', type: 'text' }]

      const rowA: TestRow = { id: 'a', name: 'Alpha' }
      const rowB: TestRow = { id: 'b', name: 'Beta' }

      function Wrapper({ items }: { items: TestRow[] }) {
        const [data, setData] = React.useState(items)
        React.useEffect(() => {
          setData(items)
        }, [items])
        return (
          <EditableGrid
            columns={columns}
            data={data}
            onChange={setData}
            onRowChange={onRowChange}
            onRowDelete={onRowDelete}
          />
        )
      }

      const { rerender } = renderWithIntl(<Wrapper items={[rowA, rowB]} />)
      let rows = screen.getAllByRole('row')
      expect(within(rows[1]).getByText('Alpha')).toBeInTheDocument()
      expect(within(rows[1]).getByText('1')).toBeInTheDocument()

      // Rerender in reversed order
      rerender(<Wrapper items={[rowB, rowA]} />)
      rows = screen.getAllByRole('row')
      expect(within(rows[1]).getByText('Beta')).toBeInTheDocument()
      expect(within(rows[1]).getByText('1')).toBeInTheDocument()
      expect(within(rows[2]).getByText('Alpha')).toBeInTheDocument()
      expect(within(rows[2]).getByText('2')).toBeInTheDocument()

      // Edit first row (now Beta) -> originalIndex 0
      await user.click(screen.getByText('Beta'))
      const input = screen.getByRole('textbox')
      await user.clear(input)
      await user.type(input, 'Beta2{Enter}')
      expect(onRowChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ id: 'b', name: 'Beta2' }),
        0,
        'name',
        'Beta2',
        undefined,
      )

      // Delete second row (now Alpha) -> index 1, Beta2 survives
      const deleteButtons = screen.getAllByRole('button', { name: 'Delete row' })
      await user.click(deleteButtons[1])
      expect(onRowDelete).toHaveBeenCalledWith(rowA, 1)
      await waitFor(() => {
        expect(screen.queryByText('Alpha')).not.toBeInTheDocument()
      })
      expect(screen.getByText('Beta2')).toBeInTheDocument()
    })
  })

  describe('grouping and footer totals', () => {
    it('groups in encounter order, supports custom groupHeader, collapse, ungrouped sentinel, and preserves original indices', async () => {
      const user = userEvent.setup({ delay: null })
      const onRowChange = jest.fn()
      const onRowDelete = jest.fn()
      const groupHeader = jest.fn((val: unknown, rows: TestRow[]) => `Grp:${String(val)}(${rows.length})`)

      const columns: ColumnDef<TestRow>[] = [
        { key: 'name', label: 'Name', type: 'text' },
        { key: 'price', label: 'Price', type: 'currency', precision: 2 },
      ]

      const data: TestRow[] = [
        { id: '1', group: 'B', name: 'B1', price: 10 },
        { id: '2', group: null, name: 'Ungrouped', price: 5 },
        { id: '3', group: 'A', name: 'A1', price: 20 },
        { id: '4', group: 'B', name: 'B2', price: 15 },
      ]

      function Wrapper() {
        const [rows, setRows] = React.useState(data)
        return (
          <EditableGrid
            columns={columns}
            data={rows}
            onChange={setRows}
            onRowChange={onRowChange}
            onRowDelete={onRowDelete}
            groupBy="group"
            groupHeader={groupHeader}
            footerTotals={[{ key: 'price' }]}
          />
        )
      }

      renderWithIntl(<Wrapper />)

      // Encounter order: B, __ungrouped__, A
      const groupBBtn = screen.getByRole('button', { name: /Grp:B\(2\)/ })
      const groupABtn = screen.getByRole('button', { name: /Grp:A\(1\)/ })
      expect(groupBBtn).toHaveTextContent('(2 items)')
      expect(groupABtn).toHaveTextContent('(1 item)')
      expect(screen.queryByText(/__ungrouped__/)).not.toBeInTheDocument()
      expect(screen.getByText('Ungrouped')).toBeInTheDocument()

      // Original row numbers preserved (B2 is original index 3 -> row number 4)
      const b2Row = screen.getByRole('row', { name: /B2/ })
      expect(within(b2Row).getByText('4')).toBeInTheDocument()

      // Edit A1 (original index 2)
      await user.click(screen.getByText('A1'))
      const input = screen.getByRole('textbox')
      await user.clear(input)
      await user.type(input, 'A1-edited{Enter}')
      expect(onRowChange).toHaveBeenCalledWith(
        expect.objectContaining({ id: '3', name: 'A1-edited' }),
        2,
        'name',
        'A1-edited',
        undefined,
      )

      // Collapse group B -> hides B1 and B2, footer total STILL sums all 4 rows (10+5+20+15 = 50.00)
      await user.click(groupBBtn)
      expect(screen.queryByText('B1')).not.toBeInTheDocument()
      expect(screen.queryByText('B2')).not.toBeInTheDocument()
      expect(screen.getByText('50.00')).toBeInTheDocument()

      // Expand group B again
      await user.click(groupBBtn)
      expect(screen.getByText('B1')).toBeInTheDocument()

      // Delete Ungrouped (original index 1)
      const ungroupedRow = screen.getByRole('row', { name: /Ungrouped/ })
      await user.click(within(ungroupedRow).getByRole('button', { name: 'Delete row' }))
      expect(onRowDelete).toHaveBeenCalledWith(expect.objectContaining({ id: '2' }), 1)
    })

    it('does not collapse groups when isGroupCollapsible is false', async () => {
      const user = userEvent.setup({ delay: null })
      const columns: ColumnDef<TestRow>[] = [{ key: 'name', label: 'Name', type: 'text' }]
      renderWithIntl(
        <EditableGrid
          columns={columns}
          data={[{ id: '1', group: 'G1', name: 'Item1' }]}
          onChange={jest.fn()}
          groupBy="group"
          isGroupCollapsible={false}
        />,
      )

      await user.click(screen.getByRole('button', { name: /G1/ }))
      expect(screen.getByText('Item1')).toBeInTheDocument()
    })

    it('computes footer totals using calculate(row), numeric/parseFloat values, precision || 2, sub-precision sums, empty data, and unconfigured keys', () => {
      const columns: ColumnDef<TestRow>[] = [
        { key: 'name', label: 'Name', type: 'text' },
        { key: 'qty', label: 'Qty', type: 'number', precision: 2 },
        {
          key: 'price',
          label: 'Total',
          type: 'currency',
          precision: 2,
          calculate: (r) => Number(r.qty) * 1,
        },
      ]

      // Sub-precision: 0.004 + 0.004 -> each cell shows 0.00 (currency) / 0 (qty), sum is 0.008 -> 0.01
      const { rerender } = renderWithIntl(
        <EditableGrid
          columns={columns}
          data={[
            { id: '1', name: 'Row1', qty: 0.004 },
            { id: '2', name: 'Row2', qty: '0.004' },
          ]}
          onChange={jest.fn()}
          footerTotals={[
            { key: 'name', label: 'SumLabel' },
            { key: 'qty' },
            { key: 'price' },
            { key: 'unconfigured' },
          ]}
        />,
      )

      const rows = screen.getAllByRole('row')
      const footerRow = rows[rows.length - 1]
      // Both qty (number with precision 2 -> precision || 2 in footer) and price (calculated currency) display 0.01
      expect(within(footerRow).getAllByText('0.01')).toHaveLength(2)
      // Text column in footerTotals renders numeric sum 0
      expect(within(footerRow).getByText('0')).toBeInTheDocument()

      // Empty data hides footer completely
      rerender(
        <EditableGrid
          columns={columns}
          data={[]}
          onChange={jest.fn()}
          footerTotals={[{ key: 'qty' }, { key: 'price' }]}
        />,
      )
      expect(screen.queryByText('0.01')).not.toBeInTheDocument()
    })
  })

  describe('manual save and discard', () => {
    function renderManualGrid() {
      const opt1: LinkFieldOption = { value: 'p1', label: 'Part One' }
      const fetchOptions = jest.fn().mockResolvedValue([opt1])
      const onRowChange = jest.fn()
      const saveDeferred = createDeferred<void>()
      const onSaveChanges = jest.fn((..._args: unknown[]) => saveDeferred.promise)

      const columns: ColumnDef<TestRow>[] = [
        { key: 'name', label: 'Name', type: 'text' },
        { key: 'price', label: 'Price', type: 'currency', precision: 2 },
        { key: 'itemId', label: 'Item', type: 'link', placeholder: 'Pick', fetchOptions },
      ]

      const initialData: TestRow[] = [
        { id: 'r1', name: 'First', price: 10, itemId: '' },
        { id: 'r2', name: 'Second', price: 20, itemId: '' },
        { id: 'temp-99', name: 'TempRow', price: 5, itemId: '' },
      ]

      function Wrapper() {
        const [data, setData] = React.useState(initialData)
        return (
          <EditableGrid
            columns={columns}
            data={data}
            onChange={setData}
            onRowChange={onRowChange}
            manualSave
            onSaveChanges={onSaveChanges}
          />
        )
      }

      renderWithIntl(<Wrapper />)
      return { opt1, onRowChange, saveDeferred, onSaveChanges }
    }

    it('in manual mode calls onRowChange only for a link selected with an option, not on clear', async () => {
      const user = userEvent.setup({ delay: null })
      const { opt1, onRowChange } = renderManualGrid()

      const linkInput = screen.getAllByRole('combobox')[0]
      await user.click(linkInput)
      await user.click(await screen.findByRole('option', { name: /Part One/ }))
      expect(onRowChange).toHaveBeenCalledTimes(1)
      expect(onRowChange.mock.calls[0][4]).toBe(opt1)

      await user.click(screen.getAllByRole('button', { name: 'Clear selection' })[0])
      expect(onRowChange).toHaveBeenCalledTimes(1)
    })

    it('tracks the latest text edit per key, deletes temp- rows at once, saves edits-only in data order and clears on resolve', async () => {
      const user = userEvent.setup({ delay: null })
      const { onRowChange, saveDeferred, onSaveChanges } = renderManualGrid()

      expect(screen.queryByRole('button', { name: 'Save Changes' })).not.toBeInTheDocument()

      // Edit r2 twice (latest raw value wins), then r1: save emits in data order (r1 before r2)
      await user.click(screen.getByText('Second'))
      await user.clear(screen.getByRole('textbox'))
      await user.type(screen.getByRole('textbox'), 'Second-v1{Enter}')
      await user.click(screen.getByText('Second-v1'))
      await user.clear(screen.getByRole('textbox'))
      await user.type(screen.getByRole('textbox'), 'Second-v2{Enter}')
      await user.click(screen.getByText('First'))
      await user.clear(screen.getByRole('textbox'))
      await user.type(screen.getByRole('textbox'), 'First-v1{Enter}')
      expect(onRowChange).not.toHaveBeenCalled()
      expect(screen.getByText('2 unsaved changes')).toBeInTheDocument()

      // Delete temp- row in manualSave mode -> removed immediately, NOT a pending deletion
      const tempRowEl = screen.getByRole('row', { name: /TempRow/ })
      await user.click(within(tempRowEl).getByRole('button', { name: 'Delete row' }))
      expect(screen.queryByText('TempRow')).not.toBeInTheDocument()
      expect(screen.queryByText(/pending deletion/)).not.toBeInTheDocument()

      // Save edits-only -> second arg is explicit undefined
      await user.click(screen.getByRole('button', { name: 'Save Changes' }))
      expect(onSaveChanges).toHaveBeenCalledTimes(1)
      expect(onSaveChanges.mock.calls[0]).toHaveLength(2)
      expect(onSaveChanges.mock.calls[0][1]).toBeUndefined()
      expect(onSaveChanges.mock.calls[0][0]).toEqual([
        { row: expect.objectContaining({ id: 'r1', name: 'First-v1' }), index: 0, changes: { name: 'First-v1' } },
        { row: expect.objectContaining({ id: 'r2', name: 'Second-v2' }), index: 1, changes: { name: 'Second-v2' } },
      ])

      // Dirty bar remains until the promise resolves
      expect(screen.getByRole('button', { name: 'Save Changes' })).toBeInTheDocument()
      await act(async () => {
        saveDeferred.resolve()
        await saveDeferred.promise
      })
      expect(screen.queryByRole('button', { name: 'Save Changes' })).not.toBeInTheDocument()
    })

    it('handles deletion-only save, pending deletion cell lock, footer inclusion, external dirtyRowIds, and Discard', async () => {
      const user = userEvent.setup({ delay: null })
      const onDirtyChange = jest.fn()
      const onSaveChanges = jest.fn().mockResolvedValue(undefined)
      const onRowDelete = jest.fn()
      const onDataChange = jest.fn()

      const columns: ColumnDef<TestRow>[] = [
        { key: 'name', label: 'Name', type: 'text' },
        { key: 'price', label: 'Price', type: 'currency', precision: 2 },
      ]

      function Wrapper() {
        const [data, setData] = React.useState<TestRow[]>([
          { id: 'r1', name: 'Saved1', price: 10 },
          { id: 'r2', name: 'Saved2', price: 25 },
        ])
        const [dirtyIds, setDirtyIds] = React.useState<Set<string>>(new Set())
        return (
          <EditableGrid
            columns={columns}
            data={data}
            onChange={(next) => {
              setData(next)
              onDataChange(next)
            }}
            onRowDelete={onRowDelete}
            manualSave
            dirtyRowIds={dirtyIds}
            onDirtyChange={(nextSet) => {
              setDirtyIds(nextSet)
              onDirtyChange(nextSet)
            }}
            onSaveChanges={onSaveChanges}
            footerTotals={[{ key: 'price' }]}
          />
        )
      }

      renderWithIntl(<Wrapper />)

      // Edit r1 so it becomes dirty
      await user.click(screen.getByText('Saved1'))
      const r1Input = screen.getByRole('textbox')
      await user.clear(r1Input)
      await user.type(r1Input, 'Saved1-dirty{Enter}')
      expect(onDirtyChange).toHaveBeenLastCalledWith(new Set(['r1']))
      expect(screen.getByText('1 unsaved change')).toBeInTheDocument()

      // Delete r1 in manualSave mode: drops its dirty edits, stays in data & footer total, cells become disabled
      const deleteButtons = screen.getAllByRole('button', { name: 'Delete row' })
      await user.click(deleteButtons[0])

      expect(onRowDelete).not.toHaveBeenCalled()
      expect(onDirtyChange).toHaveBeenLastCalledWith(new Set())
      expect(screen.getByText('Saved1-dirty')).toBeInTheDocument()
      expect(screen.getByText('1 pending deletion')).toBeInTheDocument()
      // Footer still sums r1 (10) + r2 (25) = 35.00
      expect(screen.getByText('35.00')).toBeInTheDocument()
      // Only r2 still has a Delete button
      expect(screen.getAllByRole('button', { name: 'Delete row' })).toHaveLength(1)
      // Clicking cell in pending-deletion row does not open editor
      await user.click(screen.getByText('Saved1-dirty'))
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument()

      // Discard clears tracking without reverting parent data or calling save/delete
      const callsBeforeDiscard = onDataChange.mock.calls.length
      await user.click(screen.getByRole('button', { name: 'Discard' }))
      expect(screen.queryByRole('button', { name: 'Save Changes' })).not.toBeInTheDocument()
      expect(onSaveChanges).not.toHaveBeenCalled()
      expect(onRowDelete).not.toHaveBeenCalled()
      expect(onDataChange).toHaveBeenCalledTimes(callsBeforeDiscard)
      expect(screen.getByText('Saved1-dirty')).toBeInTheDocument()

      // Mark r2 for deletion and save (deletion-only -> dirtyRows is [])
      const deleteButtonsAfterDiscard = screen.getAllByRole('button', { name: 'Delete row' })
      await user.click(deleteButtonsAfterDiscard[1])
      await user.click(screen.getByRole('button', { name: 'Save Changes' }))

      await waitFor(() => {
        expect(onSaveChanges).toHaveBeenCalledTimes(1)
      })
      expect(onSaveChanges).toHaveBeenCalledWith([], [expect.objectContaining({ id: 'r2' })])
    })

    it('retains edits, pending deletions and the Save/Discard bar when onSaveChanges rejects', async () => {
      const user = userEvent.setup({ delay: null })
      // Jest's sandbox `process` is a deep copy that never receives Node's
      // unhandledRejection, so the listener has to go on the host process.
      const hostProcess = vm.runInThisContext('process') as NodeJS.Process
      const onUnhandled = (reason: unknown, p: Promise<unknown>) => {
      // Only the expected rejection is swallowed; any other one still fails the test.
      if (!(reason instanceof Error && reason.message === 'save failed')) return
        p.catch(() => {})
      }
      hostProcess.on('unhandledRejection', onUnhandled)

      try {
        const onSaveChanges = jest.fn().mockRejectedValue(new Error('save failed'))
        const columns: ColumnDef<TestRow>[] = [
          { key: 'name', label: 'Name', type: 'text' },
          { key: 'price', label: 'Price', type: 'currency', precision: 2 },
        ]

        function Wrapper() {
          const [data, setData] = React.useState<TestRow[]>([
            { id: 'r1', name: 'Saved1', price: 10 },
            { id: 'r2', name: 'Saved2', price: 25 },
          ])
          return (
            <EditableGrid
              columns={columns}
              data={data}
              onChange={setData}
              manualSave
              onSaveChanges={onSaveChanges}
            />
          )
        }

        renderWithIntl(<Wrapper />)

        // Edit r1 -> dirty
        await user.click(screen.getByText('Saved1'))
        const input = screen.getByRole('textbox')
        await user.clear(input)
        await user.type(input, 'Saved1-dirty{Enter}')
        expect(screen.getByText('1 unsaved change')).toBeInTheDocument()

        // Delete the clean r2 -> pending deletion
        await user.click(screen.getAllByRole('button', { name: 'Delete row' })[1])
        expect(screen.getByText('1 pending deletion')).toBeInTheDocument()

        await user.click(screen.getByRole('button', { name: 'Save Changes' }))
        expect(onSaveChanges).toHaveBeenCalledTimes(1)

        await new Promise((r) => setTimeout(r, 0))

        // Nothing is cleared: the edit, the pending deletion and the bar all survive.
        expect(screen.getByText('Saved1-dirty')).toBeInTheDocument()
        expect(screen.getByText(/1 unsaved change/)).toBeInTheDocument()
        expect(screen.getByText('1 pending deletion')).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Save Changes' })).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Discard' })).toBeInTheDocument()
      } finally {
        hostProcess.off('unhandledRejection', onUnhandled)
      }
    })
  })
})
