import * as React from 'react'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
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
    const user = userEvent.setup({ delay: null })
    const opt1: AsyncSelectOption = { value: 'c1', label: 'Acme Corp', data: { tier: 'gold' } }
    const opt2: AsyncSelectOption = { value: 'c2', label: 'Beta LLC' }
    const fetchOptions = jest.fn().mockResolvedValue([opt1, opt2])
    const onChange = jest.fn()

    const { rerender } = renderWithIntl(
      <AsyncCreatableSelect
        fetchOptions={fetchOptions}
        cacheKey="test-picker"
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
        cacheKey="test-picker"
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
    jest.useFakeTimers({ doNotFake: ['performance'] })
    const user = userEvent.setup({ delay: null, advanceTimers: jest.advanceTimersByTime })

    const initialDeferred = createDeferred<AsyncSelectOption[]>()
    const firstSearchDeferred = createDeferred<AsyncSelectOption[]>()
    const secondSearchDeferred = createDeferred<AsyncSelectOption[]>()

    const fetchOptions = jest
      .fn<Promise<AsyncSelectOption[]>, [string]>()
      .mockReturnValueOnce(initialDeferred.promise)
      .mockReturnValueOnce(firstSearchDeferred.promise)
      .mockReturnValueOnce(secondSearchDeferred.promise)
      .mockRejectedValueOnce(new Error('Network error'))

    renderWithIntl(
      <AsyncCreatableSelect
        fetchOptions={fetchOptions}
        cacheKey="test-picker"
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
    const user = userEvent.setup({ delay: null })
    const fetchOptions = jest.fn().mockResolvedValue([])

    renderWithIntl(
      <AsyncCreatableSelect
        fetchOptions={fetchOptions}
        cacheKey="test-picker"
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
    jest.useFakeTimers({ doNotFake: ['performance'] })
    jest.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
    const user = userEvent.setup({ delay: null, advanceTimers: jest.advanceTimersByTime })

    const fetchOptions = jest
      .fn()
      .mockResolvedValue([{ value: 'a', label: 'Alpha' }])

    renderWithIntl(
      <AsyncCreatableSelect
        fetchOptions={fetchOptions}
        cacheKey="test-picker"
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
    const { rerender } = renderWithIntl(
      <AsyncCreatableSelect
        fetchOptions={fetchOptions}
        cacheKey="test-picker"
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
        cacheKey="test-picker"
        value="u1"
        selectedOption={opt}
        onChange={jest.fn()}
      />,
    )

    expect(input.value).toBe('Synced Label')
  })

  it('creates by click with raw text, hides create on exact match, and keeps create visible for Arabic tashkeel', async () => {
    jest.useFakeTimers({ doNotFake: ['performance'] })
    const user = userEvent.setup({ delay: null, advanceTimers: jest.advanceTimersByTime })

    const fetchOptions = jest.fn().mockImplementation(async (q: string) => {
      if (q.trim().toLowerCase() === 'acme corp') {
        return [{ value: '1', label: 'Acme Corp' }]
      }
      if (q === 'Ã™â€¦Ã™ÂÃ˜Â­Ã™Å½Ã™â€¦Ã™Å½Ã™â€˜Ã˜Â¯') {
        return [{ value: '2', label: 'Ã™â€¦Ã˜Â­Ã™â€¦Ã˜Â¯' }]
      }
      return []
    })
    const onChange = jest.fn()
    const onCreateNew = jest.fn()

    renderWithIntl(
      <AsyncCreatableSelect
        fetchOptions={fetchOptions}
        cacheKey="test-picker"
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

    // Blank query -> create row IS visible and passes raw '' on click
    expect(screen.getByRole('option', { name: 'Add party' })).toBeInTheDocument()
    await user.click(screen.getByRole('option', { name: 'Add party' }))
    expect(onCreateNew).toHaveBeenCalledTimes(1)
    expect(onCreateNew).toHaveBeenCalledWith('')
    expect(onChange).not.toHaveBeenCalled()

    // Reopen and test exact match after trim + lowercase -> create hidden
    await user.click(input)
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    await user.type(input, '  acme corp  ')
    await act(async () => {
      jest.advanceTimersByTime(300)
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(screen.getByRole('option', { name: 'Acme Corp' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /Add party/ })).not.toBeInTheDocument()

    // Arabic case: option 'Ã™â€¦Ã˜Â­Ã™â€¦Ã˜Â¯' vs query 'Ã™â€¦Ã™ÂÃ˜Â­Ã™Å½Ã™â€¦Ã™Å½Ã™â€˜Ã˜Â¯' is NOT an exact match -> create stays visible
    await user.clear(input)
    await user.type(input, 'Ã™â€¦Ã™ÂÃ˜Â­Ã™Å½Ã™â€¦Ã™Å½Ã™â€˜Ã˜Â¯')
    await act(async () => {
      jest.advanceTimersByTime(300)
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(screen.getByRole('option', { name: 'Ã™â€¦Ã˜Â­Ã™â€¦Ã˜Â¯' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /Add party: "Ã™â€¦Ã™ÂÃ˜Â­Ã™Å½Ã™â€¦Ã™Å½Ã™â€˜Ã˜Â¯"/ })).toBeInTheDocument()

    // Raw text create by click without calling onChange
    await user.clear(input)
    await user.type(input, '  New Org  ')
    await act(async () => {
      jest.advanceTimersByTime(300)
      await Promise.resolve()
      await Promise.resolve()
    })
    const createOption = screen.getByRole('option', { name: /Add party: ".*New Org.*"/ })
    await user.click(createOption)

    expect(onCreateNew).toHaveBeenCalledTimes(2)
    expect(onCreateNew).toHaveBeenNthCalledWith(2, '  New Org  ')
    expect(onChange).not.toHaveBeenCalled()
    expect(input.value).toBe('')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    // Four typed queries with debounce flushes: exceeded jest's 5 s default when a parallel
    // full-suite run starved the worker (seen 2/10 runs under double load). Scoped to this test.
  }, 15000)

  it('hides create while non-empty query is pending and lets cache hit invalidate older in-flight request', async () => {
    jest.useFakeTimers({ doNotFake: ['performance'] })
    jest.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
    const user = userEvent.setup({ delay: null, advanceTimers: jest.advanceTimersByTime })

    const slowDeferred = createDeferred<AsyncSelectOption[]>()
    const initialOpt: AsyncSelectOption = { value: '1', label: 'Cached Alpha' }

    const fetchOptions = jest
      .fn<Promise<AsyncSelectOption[]>, [string]>()
      .mockResolvedValueOnce([initialOpt])
      .mockReturnValueOnce(slowDeferred.promise)

    renderWithIntl(
      <AsyncCreatableSelect
        fetchOptions={fetchOptions}
        cacheKey="test-picker"
        value=""
        onChange={jest.fn()}
        onCreateNew={jest.fn()}
        createLabel="Create"
      />,
    )

    const input = screen.getByRole('combobox')
    await user.click(input)
    expect(await screen.findByRole('option', { name: 'Cached Alpha' })).toBeInTheDocument()

    // Type non-empty query -> create must hide during debounce and while in-flight
    await user.type(input, 'beta')
    expect(screen.queryByRole('option', { name: /Create/ })).not.toBeInTheDocument()

    await act(async () => {
      jest.advanceTimersByTime(300)
    })
    expect(fetchOptions).toHaveBeenNthCalledWith(2, 'beta')
    expect(screen.queryByRole('option', { name: /Create/ })).not.toBeInTheDocument()

    // Clear via clear button -> triggers doFetch('') which hits cache while 'beta' is still in flight
    await user.click(screen.getByRole('button', { name: 'Clear selection' }))
    expect(await screen.findByRole('option', { name: 'Cached Alpha' })).toBeInTheDocument()

    // Now the older in-flight 'beta' request resolves late -> must NOT replace cached results
    await act(async () => {
      slowDeferred.resolve([{ value: '99', label: 'Stale Beta' }])
      await slowDeferred.promise
    })
    expect(screen.queryByRole('option', { name: 'Stale Beta' })).not.toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'Cached Alpha' })).toBeInTheDocument()
  })

  it('re-picks already-selected row on click and Enter with (value, originalOption), and supports 44px touch target + wrapper click', async () => {
    const user = userEvent.setup({ delay: null })
    const opt1: AsyncSelectOption = { value: 'c1', label: 'Acme Corp', data: { tier: 'gold' } }
    const opt2: AsyncSelectOption = { value: 'c2', label: 'Beta LLC' }
    const fetchOptions = jest.fn().mockResolvedValue([opt1, opt2])
    const onChange = jest.fn()

    renderWithIntl(
      <AsyncCreatableSelect
        fetchOptions={fetchOptions}
        cacheKey="test-picker"
        value="c1"
        selectedOption={opt1}
        onChange={onChange}
        placeholder="Search customers"
      />,
    )

    const input = screen.getByRole('combobox')
    expect(input).toHaveClass('min-h-[44px]', 'xl:min-h-0')

    // Click on wrapper padding/icon focuses input and opens list
    const wrapper = input.parentElement as HTMLElement
    await user.click(wrapper)
    await waitFor(() => {
      expect(screen.getByRole('option', { name: 'Acme Corp' })).toBeInTheDocument()
    })
    expect(input).toHaveFocus()

    const list = screen.getByRole('listbox')
    const popupContent = list.closest('[data-slot="combobox-content"]') as HTMLElement
    expect(popupContent).toHaveClass('[--list-h:var(--available-height)]')
    expect(list).toHaveClass('overflow-y-auto')

    // Re-pick already-selected row via click
    await user.click(screen.getByRole('option', { name: 'Acme Corp' }))
    expect(onChange.mock.calls).toHaveLength(1)
    expect(onChange.mock.calls[0][0]).toBe('c1')
    expect(onChange.mock.calls[0][1]).toBe(opt1)
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()

    // Re-open and re-pick already-selected row via ArrowDown + Enter
    await user.click(screen.getByRole('button', { name: 'Toggle options' }))
    await waitFor(() => {
      expect(screen.getByRole('option', { name: 'Acme Corp' })).toBeInTheDocument()
    })
    await user.keyboard('{ArrowDown}{Enter}')
    expect(onChange.mock.calls).toHaveLength(2)
    expect(onChange.mock.calls[1][0]).toBe('c1')
    expect(onChange.mock.calls[1][1]).toBe(opt1)
  })

  it('restores the original option and label on Escape after the text was deleted and a no-result search was typed', async () => {
    const user = userEvent.setup({ delay: null })
    const opt1: AsyncSelectOption = { value: 'c1', label: 'Acme Corp', data: { tier: 'gold' } }
    const fetchOptions = jest
      .fn<Promise<AsyncSelectOption[]>, [string]>()
      .mockImplementation(async (query: string) => (query === '' ? [opt1] : []))
    const onChange = jest.fn()

    function Controlled() {
      const [value, setValue] = React.useState('')
      const [selected, setSelected] = React.useState<AsyncSelectOption | null>(null)
      return (
        <AsyncCreatableSelect
          fetchOptions={fetchOptions}
          cacheKey="test-picker"
          value={value}
          selectedOption={selected}
          onChange={(nextValue, option) => {
            onChange(nextValue, option)
            setValue(nextValue)
            setSelected(option)
          }}
        />
      )
    }

    renderWithIntl(<Controlled />)
    const input = screen.getByRole('combobox') as HTMLInputElement

    // Select a row
    await user.click(screen.getByRole('button', { name: 'Toggle options' }))
    await user.click(await screen.findByRole('option', { name: 'Acme Corp' }))
    expect(onChange.mock.calls).toHaveLength(1)
    expect(onChange.mock.calls[0][0]).toBe('c1')
    expect(onChange.mock.calls[0][1]).toBe(opt1)
    await waitFor(() => {
      expect(input.value).toBe('Acme Corp')
    })

    // Delete the text -> ui-sdk clears the single selection right away
    await user.clear(input)
    expect(onChange.mock.calls).toHaveLength(2)
    expect(onChange.mock.calls[1][0]).toBe('')
    expect(onChange.mock.calls[1][1]).toBeNull()

    // Type a search that returns nothing
    await user.type(input, 'zzz')
    await waitFor(() => {
      expect(screen.getByText('No results found')).toBeInTheDocument()
    })

    // Escape restores the original selection with exactly one onChange call
    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(input.value).toBe('Acme Corp')
    })
    expect(onChange.mock.calls).toHaveLength(3)
    expect(onChange.mock.calls[2]).toHaveLength(2)
    expect(onChange.mock.calls[2][0]).toBe('c1')
    expect(onChange.mock.calls[2][1]).toBe(opt1)
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })

  it('restores the ORIGINAL option object on Escape when the search returns a new object with the same value', async () => {
    const user = userEvent.setup({ delay: null })
    const opt1: AsyncSelectOption = { value: 'c1', label: 'Acme Corp', data: { tier: 'gold' } }
    const refetched: AsyncSelectOption = { value: 'c1', label: 'Acme Corp (refetched)' }
    const fetchOptions = jest
      .fn<Promise<AsyncSelectOption[]>, [string]>()
      .mockImplementation(async (query: string) => (query === '' ? [opt1] : [refetched]))
    const onChange = jest.fn()

    function Controlled() {
      const [value, setValue] = React.useState('')
      const [selected, setSelected] = React.useState<AsyncSelectOption | null>(null)
      return (
        <AsyncCreatableSelect
          fetchOptions={fetchOptions}
          cacheKey="test-picker"
          value={value}
          selectedOption={selected}
          onChange={(nextValue, option) => {
            onChange(nextValue, option)
            setValue(nextValue)
            setSelected(option)
          }}
        />
      )
    }

    renderWithIntl(<Controlled />)
    const input = screen.getByRole('combobox') as HTMLInputElement

    await user.click(screen.getByRole('button', { name: 'Toggle options' }))
    await user.click(await screen.findByRole('option', { name: 'Acme Corp' }))
    expect(onChange.mock.calls[0][1]).toBe(opt1)
    await waitFor(() => {
      expect(input.value).toBe('Acme Corp')
    })

    await user.clear(input)
    expect(onChange.mock.calls[1][0]).toBe('')

    // A search that resolves to a brand new object carrying the same value
    await user.type(input, 'Acme')
    await waitFor(() => {
      expect(screen.getByRole('option', { name: /refetched/ })).toBeInTheDocument()
    })

    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(input.value).toBe('Acme Corp')
    })
    expect(onChange.mock.calls).toHaveLength(3)
    expect(onChange.mock.calls[2][0]).toBe('c1')
    expect(onChange.mock.calls[2][1]).toBe(opt1)
    expect(onChange.mock.calls[2][1]).not.toBe(refetched)
  })

  it('does not call onChange on Escape when the value was never cleared', async () => {
    const user = userEvent.setup({ delay: null })
    const opt1: AsyncSelectOption = { value: 'c1', label: 'Acme Corp' }
    const fetchOptions = jest
      .fn<Promise<AsyncSelectOption[]>, [string]>()
      .mockImplementation(async (query: string) => (query === '' ? [opt1] : []))
    const onChange = jest.fn()

    function Controlled() {
      const [value, setValue] = React.useState('')
      const [selected, setSelected] = React.useState<AsyncSelectOption | null>(null)
      return (
        <AsyncCreatableSelect
          fetchOptions={fetchOptions}
          cacheKey="test-picker"
          value={value}
          selectedOption={selected}
          onChange={(nextValue, option) => {
            onChange(nextValue, option)
            setValue(nextValue)
            setSelected(option)
          }}
        />
      )
    }

    renderWithIntl(<Controlled />)
    const input = screen.getByRole('combobox') as HTMLInputElement

    await user.click(screen.getByRole('button', { name: 'Toggle options' }))
    await user.click(await screen.findByRole('option', { name: 'Acme Corp' }))
    expect(onChange.mock.calls).toHaveLength(1)

    // Reopen, type a no-result search without emptying the selection, then Escape
    await user.click(input)
    await user.type(input, 'zzz')
    await waitFor(() => {
      expect(screen.getByText('No results found')).toBeInTheDocument()
    })
    await user.keyboard('{Escape}')

    await waitFor(() => {
      expect(input.value).toBe('Acme Corp')
    })
    expect(onChange.mock.calls).toHaveLength(1)
  })

  it('calls fetchOptions with the trimmed query while onCreateNew still gets the raw text', async () => {
    const user = userEvent.setup({ delay: null })
    const oil: AsyncSelectOption = { value: 'oil', label: 'Oil Change' }
    const fetchOptions = jest
      .fn<Promise<AsyncSelectOption[]>, [string]>()
      .mockImplementation(async (query: string) => (query === 'Oil Change' ? [oil] : []))
    const onCreateNew = jest.fn()

    renderWithIntl(
      <AsyncCreatableSelect
        fetchOptions={fetchOptions}
        cacheKey="test-picker"
        value=""
        onChange={jest.fn()}
        onCreateNew={onCreateNew}
        createLabel="Add service"
      />,
    )

    const input = screen.getByRole('combobox') as HTMLInputElement
    await user.click(input)

    // ' Oil Change ' searches 'Oil Change' and the exact-match rule sees the option
    await user.type(input, ' Oil Change ')
    await waitFor(() => {
      expect(fetchOptions).toHaveBeenCalledWith('Oil Change')
    })
    expect(await screen.findByRole('option', { name: 'Oil Change' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /Add service/ })).not.toBeInTheDocument()

    // Raw text still reaches onCreateNew
    await user.clear(input)
    await user.type(input, '  New Service  ')
    await waitFor(() => {
      expect(fetchOptions).toHaveBeenCalledWith('New Service')
    })
    await user.click(await screen.findByRole('option', { name: /Add service/ }))
    expect(onCreateNew).toHaveBeenCalledTimes(1)
    expect(onCreateNew).toHaveBeenCalledWith('  New Service  ')
  })

  describe('keyboard (owner decision 2026-12-03, option A: ui-sdk standard behaviour)', () => {
    it('navigates with arrows and selects highlighted option or triggers create on Enter', async () => {
      jest.useFakeTimers({ doNotFake: ['performance'] })
      const user = userEvent.setup({ delay: null, advanceTimers: jest.advanceTimersByTime })

      const opt1: AsyncSelectOption = { value: 'o1', label: 'Option One' }
      const opt2: AsyncSelectOption = { value: 'o2', label: 'Option Two' }
      const fetchOptions = jest.fn().mockImplementation(async () => [opt1, opt2])
      const onChange = jest.fn()
      const onCreateNew = jest.fn()

      renderWithIntl(
        <AsyncCreatableSelect
          fetchOptions={fetchOptions}
          cacheKey="test-picker"
          value=""
          onChange={onChange}
          onCreateNew={onCreateNew}
        />,
      )

      const input = screen.getByRole('combobox') as HTMLInputElement
      await user.click(input)
      expect(await screen.findByRole('option', { name: 'Option One' })).toBeInTheDocument()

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
      const user = userEvent.setup({ delay: null })
      const fetchOptions = jest.fn().mockResolvedValue([{ value: '1', label: 'Alpha' }])

      renderWithIntl(
        <div>
          <AsyncCreatableSelect fetchOptions={fetchOptions} cacheKey="test-picker" value="" onChange={jest.fn()} />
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

  it('never serves the results of one data source to a picker of another source', async () => {
    const user = userEvent.setup({ delay: null })
    const customerOption: AsyncSelectOption = { value: 'cust-1', label: 'Acme Customer' }
    const supplierOption: AsyncSelectOption = { value: 'sup-1', label: 'Acme Supplier' }
    const fetchCustomers = jest.fn().mockResolvedValue([customerOption])
    const fetchSuppliers = jest.fn().mockResolvedValue([supplierOption])

    renderWithIntl(
      <div>
        <AsyncCreatableSelect
          fetchOptions={fetchCustomers}
          cacheKey="customers"
          value=""
          onChange={jest.fn()}
          placeholder="Search customers"
        />
        <AsyncCreatableSelect
          fetchOptions={fetchSuppliers}
          cacheKey="suppliers"
          value=""
          onChange={jest.fn()}
          placeholder="Search suppliers"
        />
      </div>,
    )

    const toggles = screen.getAllByRole('button', { name: 'Toggle options' })
    const inputs = screen.getAllByRole('combobox')

    // The empty search text is the text both pickers open with.
    await user.click(toggles[0])
    await waitFor(() => {
      expect(fetchCustomers).toHaveBeenCalledWith('')
    })
    const customerList = await screen.findByRole('listbox', { name: 'Search customers' })
    expect(within(customerList).getByRole('option', { name: 'Acme Customer' })).toBeInTheDocument()

    await user.click(toggles[1])
    // The supplier picker reads its own source instead of the cached customers.
    await waitFor(() => {
      expect(fetchSuppliers).toHaveBeenCalledWith('')
    })
    const supplierList = await screen.findByRole('listbox', { name: 'Search suppliers' })
    expect(within(supplierList).getByRole('option', { name: 'Acme Supplier' })).toBeInTheDocument()
    expect(within(supplierList).queryByRole('option', { name: 'Acme Customer' })).not.toBeInTheDocument()

    // The same non-empty search text keeps the two sources apart as well.
    await user.type(inputs[0], 'acme')
    await waitFor(() => {
      expect(fetchCustomers).toHaveBeenCalledWith('acme')
    })

    await user.type(inputs[1], 'acme')
    await waitFor(() => {
      expect(fetchSuppliers).toHaveBeenCalledWith('acme')
    })
  })
})
