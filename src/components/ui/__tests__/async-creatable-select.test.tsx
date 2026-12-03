import * as React from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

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

import {
  AsyncCreatableSelect,
  clearAsyncSelectCache,
  type AsyncSelectOption,
} from '@/components/ui/async-creatable-select'

function createDeferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('AsyncCreatableSelect on ui-sdk Combobox', () => {
  beforeEach(() => {
    clearAsyncSelectCache()
    jest.clearAllMocks()
  })

  afterEach(() => {
    cleanup()
    jest.useRealTimers()
  })

  it('calls onChange(value, originalOptionObject) on select and onChange("", null) on clear', async () => {
    const user = userEvent.setup()
    const opt1: AsyncSelectOption = { value: 'c1', label: 'Acme Corp', data: { tier: 'gold' } }
    const opt2: AsyncSelectOption = { value: 'c2', label: 'Beta LLC' }
    const fetchOptions = jest.fn().mockResolvedValue([opt1, opt2])
    const onChange = jest.fn()

    const { rerender } = render(
      <AsyncCreatableSelect
        fetchOptions={fetchOptions}
        value=""
        onChange={onChange}
        placeholder="Search customers"
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Toggle options' }))
    await waitFor(() => {
      expect(screen.getByRole('option', { name: 'Acme Corp' })).toBeInTheDocument()
    })

    await user.click(screen.getByRole('option', { name: 'Acme Corp' }))

    expect(onChange.mock.calls).toHaveLength(1)
    expect(onChange.mock.calls[0]).toHaveLength(2)
    expect(onChange.mock.calls[0][0]).toBe('c1')
    expect(onChange.mock.calls[0][1]).toBe(opt1)

    rerender(
      <AsyncCreatableSelect
        fetchOptions={fetchOptions}
        value="c1"
        selectedOption={opt1}
        onChange={onChange}
        placeholder="Search customers"
      />,
    )

    const clearBtn = screen.getByRole('button', { name: 'Clear selection' })
    await user.click(clearBtn)

    expect(onChange.mock.calls).toHaveLength(2)
    expect(onChange.mock.calls[1]).toHaveLength(2)
    expect(onChange.mock.calls[1][0]).toBe('')
    expect(onChange.mock.calls[1][1]).toBeNull()
  })

  it('handles initial load, 300ms debounce, stale request discard, empty, and rejected fetch', async () => {
    jest.useFakeTimers()
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })

    const initialDeferred = createDeferred<AsyncSelectOption[]>()
    const firstSearchDeferred = createDeferred<AsyncSelectOption[]>()
    const secondSearchDeferred = createDeferred<AsyncSelectOption[]>()

    const fetchOptions = jest
      .fn<Promise<AsyncSelectOption[]>, [string]>()
      .mockReturnValueOnce(initialDeferred.promise)
      .mockReturnValueOnce(firstSearchDeferred.promise)
      .mockReturnValueOnce(secondSearchDeferred.promise)
      .mockRejectedValueOnce(new Error('Network error'))

    render(
      <AsyncCreatableSelect
        fetchOptions={fetchOptions}
        value=""
        onChange={jest.fn()}
        placeholder="Search items"
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Toggle options' }))
    expect(fetchOptions).toHaveBeenCalledWith('')
    expect(screen.getByText('Searching...')).toBeInTheDocument()

    await act(async () => {
      initialDeferred.resolve([{ value: '1', label: 'Initial' }])
      await initialDeferred.promise
    })

    expect(screen.getByRole('option', { name: 'Initial' })).toBeInTheDocument()

    const input = screen.getByRole('combobox')
    await user.type(input, 'ab')
    expect(fetchOptions).toHaveBeenCalledTimes(1)

    await act(async () => {
      jest.advanceTimersByTime(299)
    })
    expect(fetchOptions).toHaveBeenCalledTimes(1)

    await act(async () => {
      jest.advanceTimersByTime(1)
    })
    expect(fetchOptions).toHaveBeenNthCalledWith(2, 'ab')
    // Previously loaded row stays visible while refreshing
    expect(screen.getByRole('option', { name: 'Initial' })).toBeInTheDocument()

    await user.type(input, 'c')
    await act(async () => {
      jest.advanceTimersByTime(300)
    })
    expect(fetchOptions).toHaveBeenNthCalledWith(3, 'abc')

    // Latest request resolves first
    await act(async () => {
      secondSearchDeferred.resolve([{ value: '2', label: 'Latest ABC' }])
      await secondSearchDeferred.promise
    })
    expect(screen.getByRole('option', { name: 'Latest ABC' })).toBeInTheDocument()

    // Stale first search resolves later and must be ignored
    await act(async () => {
      firstSearchDeferred.resolve([{ value: '3', label: 'Stale AB' }])
      await firstSearchDeferred.promise
    })
    expect(screen.queryByRole('option', { name: 'Stale AB' })).not.toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'Latest ABC' })).toBeInTheDocument()

    // Rejected fetch clears options silently and shows empty copy
    await user.type(input, 'd')
    await act(async () => {
      jest.advanceTimersByTime(300)
    })
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.getByText('No results found')).toBeInTheDocument()
  })

  it('shows "Type to search..." when empty query returns no options', async () => {
    const user = userEvent.setup()
    const fetchOptions = jest.fn().mockResolvedValue([])

    render(
      <AsyncCreatableSelect
        fetchOptions={fetchOptions}
        value=""
        onChange={jest.fn()}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Toggle options' }))
    await waitFor(() => {
      expect(screen.getByText('Type to search...')).toBeInTheDocument()
    })
  })

  it('respects cacheTtl hit/expiry and clearAsyncSelectCache()', async () => {
    jest.useFakeTimers()
    jest.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })

    const fetchOptions = jest
      .fn()
      .mockResolvedValue([{ value: 'a', label: 'Alpha' }])

    render(
      <AsyncCreatableSelect
        fetchOptions={fetchOptions}
        value=""
        onChange={jest.fn()}
        cacheTtl={5000}
      />,
    )

    const toggle = screen.getByRole('button', { name: 'Toggle options' })
    await user.click(toggle)
    await act(async () => {
      await Promise.resolve()
    })
    expect(fetchOptions).toHaveBeenCalledTimes(1)

    // Close and reopen within TTL -> cache hit
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' })
    await act(async () => {
      jest.advanceTimersByTime(2000)
    })
    await user.click(toggle)
    expect(fetchOptions).toHaveBeenCalledTimes(1)

    // Close and advance past TTL -> cache expired
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' })
    await act(async () => {
      jest.advanceTimersByTime(4000)
    })
    await user.click(toggle)
    await act(async () => {
      await Promise.resolve()
    })
    expect(fetchOptions).toHaveBeenCalledTimes(2)

    // clearAsyncSelectCache forces fresh fetch even before TTL expires
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' })
    clearAsyncSelectCache()
    await user.click(toggle)
    await act(async () => {
      await Promise.resolve()
    })
    expect(fetchOptions).toHaveBeenCalledTimes(3)
  })

  it('syncs selectedOption label on mount and prop update', () => {
    const fetchOptions = jest.fn().mockResolvedValue([])
    const { rerender } = render(
      <AsyncCreatableSelect
        fetchOptions={fetchOptions}
        value="u1"
        selectedOption={null}
        onChange={jest.fn()}
      />,
    )

    const input = screen.getByRole('combobox') as HTMLInputElement
    expect(input.value).toBe('')

    const opt: AsyncSelectOption = { value: 'u1', label: 'Synced Label' }
    rerender(
      <AsyncCreatableSelect
        fetchOptions={fetchOptions}
        value="u1"
        selectedOption={opt}
        onChange={jest.fn()}
      />,
    )

    expect(input.value).toBe('Synced Label')
  })

  it('creates by click with raw text, hides create on exact match, and keeps create visible for Arabic tashkeel', async () => {
    jest.useFakeTimers()
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })

    const fetchOptions = jest.fn().mockImplementation(async (q: string) => {
      if (q.trim().toLowerCase() === 'acme corp') {
        return [{ value: '1', label: 'Acme Corp' }]
      }
      if (q === 'مُحَمَّد') {
        return [{ value: '2', label: 'محمد' }]
      }
      return []
    })
    const onChange = jest.fn()
    const onCreateNew = jest.fn()

    render(
      <AsyncCreatableSelect
        fetchOptions={fetchOptions}
        value=""
        onChange={onChange}
        onCreateNew={onCreateNew}
        createLabel="Add party"
      />,
    )

    const input = screen.getByRole('combobox') as HTMLInputElement
    await user.click(input)
    await act(async () => {
      await Promise.resolve()
    })

    // Blank query -> create hidden
    expect(screen.queryByRole('option', { name: /Add party/ })).not.toBeInTheDocument()

    // Exact match after trim + lowercase -> create hidden
    await user.type(input, '  acme corp  ')
    await act(async () => {
      jest.advanceTimersByTime(300)
      await Promise.resolve()
    })
    expect(screen.getByRole('option', { name: 'Acme Corp' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /Add party/ })).not.toBeInTheDocument()

    // Arabic case: option 'محمد' vs query 'مُحَمَّد' is NOT an exact match -> create stays visible
    await user.clear(input)
    await user.type(input, 'مُحَمَّد')
    await act(async () => {
      jest.advanceTimersByTime(300)
      await Promise.resolve()
    })
    expect(screen.getByRole('option', { name: 'محمد' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /Add party: "مُحَمَّد"/ })).toBeInTheDocument()

    // Raw text create by click without calling onChange
    await user.clear(input)
    await user.type(input, '  New Org  ')
    await act(async () => {
      jest.advanceTimersByTime(300)
      await Promise.resolve()
    })
    const createOption = screen.getByRole('option', { name: /Add party: ".*New Org.*"/ })
    await user.click(createOption)

    expect(onCreateNew).toHaveBeenCalledTimes(1)
    expect(onCreateNew).toHaveBeenCalledWith('  New Org  ')
    expect(onChange).not.toHaveBeenCalled()
    expect(input.value).toBe('')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })

  describe('keyboard (owner decision 2026-12-03, option A: ui-sdk standard behaviour)', () => {
    it('navigates with arrows and selects highlighted option or triggers create on Enter', async () => {
      jest.useFakeTimers()
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })

      const opt1: AsyncSelectOption = { value: 'o1', label: 'Option One' }
      const opt2: AsyncSelectOption = { value: 'o2', label: 'Option Two' }
      const fetchOptions = jest.fn().mockResolvedValue([opt1, opt2])
      const onChange = jest.fn()
      const onCreateNew = jest.fn()

      render(
        <AsyncCreatableSelect
          fetchOptions={fetchOptions}
          value=""
          onChange={onChange}
          onCreateNew={onCreateNew}
        />,
      )

      const input = screen.getByRole('combobox') as HTMLInputElement
      await user.click(input)
      await act(async () => {
        await Promise.resolve()
      })
      expect(screen.getByRole('option', { name: 'Option One' })).toBeInTheDocument()

      // ArrowDown highlights first option, Enter selects it with exact object identity
      await user.keyboard('{ArrowDown}{Enter}')
      expect(onChange.mock.calls).toHaveLength(1)
      expect(onChange.mock.calls[0][0]).toBe('o1')
      expect(onChange.mock.calls[0][1]).toBe(opt1)
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument()

      // Re-open, type unmatched raw text, ArrowDown through options to create row, Enter creates
      await user.clear(input)
      await user.type(input, '  Brand New ')
      await act(async () => {
        jest.advanceTimersByTime(300)
        await Promise.resolve()
      })

      await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{Enter}')
      expect(onCreateNew).toHaveBeenCalledTimes(1)
      expect(onCreateNew).toHaveBeenCalledWith('  Brand New ')
      expect(onChange).toHaveBeenCalledTimes(1) // Only the initial select, NOT create
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    })

    it('closes on Escape and Tab', async () => {
      const user = userEvent.setup()
      const fetchOptions = jest.fn().mockResolvedValue([{ value: '1', label: 'Alpha' }])

      render(
        <div>
          <AsyncCreatableSelect fetchOptions={fetchOptions} value="" onChange={jest.fn()} />
          <button type="button">Next</button>
        </div>,
      )

      const input = screen.getByRole('combobox')
      await user.click(input)
      await waitFor(() => {
        expect(screen.getByRole('listbox')).toBeInTheDocument()
      })

      await user.keyboard('{Escape}')
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument()

      await user.click(input)
      await waitFor(() => {
        expect(screen.getByRole('listbox')).toBeInTheDocument()
      })

      await user.tab()
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    })
  })
})
