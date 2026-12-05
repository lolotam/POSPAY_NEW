import * as React from 'react'
import { act, cleanup, screen, waitFor } from '@testing-library/react'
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

import { LinkField, type LinkFieldOption } from '@/components/ui/link-field'

function createDeferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('LinkField on ui-sdk Combobox', () => {
  afterEach(() => {
    cleanup()
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  it('calls onChange(value, option) on select and onChange("", undefined) with 2 args on clear', async () => {
    const user = userEvent.setup({ delay: null })
    const opt1: LinkFieldOption = {
      value: 'item-1',
      label: 'Brake Pad',
      sublabel: 'SKU-100',
      data: { price: 25 },
    }
    const fetchOptions = jest.fn().mockResolvedValue([opt1])
    const onChange = jest.fn()

    const { rerender } = renderWithIntl(
      <LinkField
        value=""
        onChange={onChange}
        fetchOptions={fetchOptions}
        placeholder="Select item"
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Toggle options' }))
    await waitFor(() => {
      expect(screen.getByText('Brake Pad')).toBeInTheDocument()
    })
    expect(screen.getByText('SKU-100')).toBeInTheDocument()

    await user.click(screen.getByRole('option', { name: /Brake Pad/ }))

    expect(onChange.mock.calls).toHaveLength(1)
    expect(onChange.mock.calls[0]).toHaveLength(2)
    expect(onChange.mock.calls[0][0]).toBe('item-1')
    expect(onChange.mock.calls[0][1]).toBe(opt1)

    rerender(
      <LinkField
        value="item-1"
        displayValue="Brake Pad"
        onChange={onChange}
        fetchOptions={fetchOptions}
        placeholder="Select item"
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Clear selection' }))
    expect(onChange.mock.calls).toHaveLength(2)
    expect(onChange.mock.calls[1]).toHaveLength(2)
    expect(onChange.mock.calls[1][0]).toBe('')
    expect(onChange.mock.calls[1][1]).toBeUndefined()
  })

  it('portals popup to document.body matching anchor width, syncs displayValue, and supports autoFocus', async () => {
    const user = userEvent.setup({ delay: null })
    const fetchOptions = jest.fn().mockResolvedValue([{ value: '1', label: 'Filter' }])

    const { container, rerender } = renderWithIntl(
      <div data-testid="wrapper">
        <LinkField
          value="1"
          displayValue="Initial Display"
          autoFocus
          onChange={jest.fn()}
          fetchOptions={fetchOptions}
        />
      </div>,
    )

    const input = screen.getByRole('combobox') as HTMLInputElement
    expect(input).toHaveFocus()
    expect(input.value).toBe('Initial Display')
    expect(input).toHaveClass('min-h-[44px]', 'xl:min-h-0')

    const fieldWrapper = input.parentElement as HTMLElement
    jest.spyOn(fieldWrapper, 'getBoundingClientRect').mockReturnValue({
      width: 320,
      height: 44,
      top: 100,
      left: 40,
      right: 360,
      bottom: 144,
      x: 40,
      y: 100,
      toJSON: () => ({}),
    })

    rerender(
      <div data-testid="wrapper">
        <LinkField
          value="1"
          displayValue="Updated Display"
          autoFocus
          onChange={jest.fn()}
          fetchOptions={fetchOptions}
        />
      </div>,
    )
    expect(input.value).toBe('Updated Display')

    await user.click(screen.getByRole('button', { name: 'Toggle options' }))
    const listbox = await screen.findByRole('listbox')
    const popupContent = listbox.closest('[data-slot="combobox-content"]') as HTMLElement
    expect(popupContent).toBeInTheDocument()
    expect(container.contains(popupContent)).toBe(false)
    expect(document.body.contains(popupContent)).toBe(true)
    expect(popupContent.style.getPropertyValue('--anchor-width')).toBe('320px')
    expect(popupContent).toHaveClass('[--list-h:var(--available-height)]')
    expect(listbox).toHaveClass('overflow-y-auto')
  })

  it('fetches "" immediately on open, debounces 300ms, handles stale results, both empty messages, and rejected fetch log', async () => {
    jest.useFakeTimers()
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})

    const initialDeferred = createDeferred<LinkFieldOption[]>()
    const firstTypedDeferred = createDeferred<LinkFieldOption[]>()
    const secondTypedDeferred = createDeferred<LinkFieldOption[]>()
    const fetchErr = new Error('Server 500')

    const fetchOptions = jest
      .fn<Promise<LinkFieldOption[]>, [string]>()
      .mockReturnValueOnce(initialDeferred.promise)
      .mockReturnValueOnce(firstTypedDeferred.promise)
      .mockReturnValueOnce(secondTypedDeferred.promise)
      .mockRejectedValueOnce(fetchErr)

    renderWithIntl(
      <LinkField
        value=""
        onChange={jest.fn()}
        fetchOptions={fetchOptions}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Toggle options' }))
    expect(fetchOptions).toHaveBeenCalledTimes(1)
    expect(fetchOptions).toHaveBeenCalledWith('')
    expect(screen.getByText('Loading...')).toBeInTheDocument()

    // Empty query resolves empty -> "No items found"
    await act(async () => {
      initialDeferred.resolve([])
      await initialDeferred.promise
    })
    expect(screen.getByText('No items found')).toBeInTheDocument()

    const input = screen.getByRole('combobox')
    await user.type(input, 'oil')
    expect(fetchOptions).toHaveBeenCalledTimes(1)

    await act(async () => {
      jest.advanceTimersByTime(300)
    })
    expect(fetchOptions).toHaveBeenNthCalledWith(2, 'oil')

    await user.type(input, 's')
    await act(async () => {
      jest.advanceTimersByTime(300)
    })
    expect(fetchOptions).toHaveBeenNthCalledWith(3, 'oils')

    // Latest resolves first
    await act(async () => {
      secondTypedDeferred.resolve([{ value: '2', label: 'Engine Oils' }])
      await secondTypedDeferred.promise
    })
    expect(screen.getByRole('option', { name: 'Engine Oils' })).toBeInTheDocument()

    // Stale resolves later -> ignored
    await act(async () => {
      firstTypedDeferred.resolve([{ value: '1', label: 'Stale Oil' }])
      await firstTypedDeferred.promise
    })
    expect(screen.queryByRole('option', { name: 'Stale Oil' })).not.toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'Engine Oils' })).toBeInTheDocument()

    // Rejected fetch logs 'LinkField fetch error:' and shows "No results found" for non-empty query
    await user.type(input, 'x')
    await act(async () => {
      jest.advanceTimersByTime(300)
    })
    await act(async () => {
      await Promise.resolve()
    })

    expect(consoleErrorSpy).toHaveBeenCalledWith('LinkField fetch error:', fetchErr)
    expect(screen.getByText('No results found')).toBeInTheDocument()
  })

  it('creates by click with raw text, hides create on exact match, and keeps create visible for Arabic tashkeel', async () => {
    jest.useFakeTimers()
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })

    const fetchOptions = jest.fn().mockImplementation(async (q: string) => {
      if (q.trim().toLowerCase() === 'spark plug') {
        return [{ value: '1', label: 'Spark Plug' }]
      }
      if (q === 'مُحَمَّد') {
        return [{ value: '2', label: 'محمد' }]
      }
      return []
    })
    const onChange = jest.fn()
    const onCreateNew = jest.fn()

    renderWithIntl(
      <LinkField
        value=""
        onChange={onChange}
        fetchOptions={fetchOptions}
        onCreateNew={onCreateNew}
        createLabel="New part"
      />,
    )

    const input = screen.getByRole('combobox') as HTMLInputElement
    await user.click(input)
    await act(async () => {
      await Promise.resolve()
    })

    // Empty query -> create IS visible and passes raw '' on click
    expect(screen.getByRole('option', { name: 'New part' })).toBeInTheDocument()
    await user.click(screen.getByRole('option', { name: 'New part' }))
    expect(onCreateNew).toHaveBeenCalledTimes(1)
    expect(onCreateNew).toHaveBeenCalledWith('')
    expect(onChange).not.toHaveBeenCalled()

    // Reopen and test exact match with case/whitespace -> create hidden
    await user.click(input)
    await act(async () => {
      await Promise.resolve()
    })
    await user.type(input, '  spark plug  ')
    await act(async () => {
      jest.advanceTimersByTime(300)
      await Promise.resolve()
    })
    expect(screen.queryByRole('option', { name: /New part/ })).not.toBeInTheDocument()

    // Arabic tashkeel -> NOT an exact match, create stays visible
    await user.clear(input)
    await user.type(input, 'مُحَمَّد')
    await act(async () => {
      jest.advanceTimersByTime(300)
      await Promise.resolve()
    })
    expect(screen.getByRole('option', { name: 'محمد' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /New part: "مُحَمَّد"/ })).toBeInTheDocument()

    // Click create -> passes raw text, closes, resets query, no onChange
    await user.clear(input)
    await user.type(input, '  Air Filter ')
    await act(async () => {
      jest.advanceTimersByTime(300)
      await Promise.resolve()
    })
    await user.click(screen.getByRole('option', { name: /New part: ".*Air Filter.*"/ }))

    expect(onCreateNew).toHaveBeenCalledTimes(2)
    expect(onCreateNew).toHaveBeenNthCalledWith(2, '  Air Filter ')
    expect(onChange).not.toHaveBeenCalled()
    expect(input.value).toBe('')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })

  it('hides create while non-empty query is pending and ignores stale responses for create eligibility', async () => {
    jest.useFakeTimers()
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })

    const firstDeferred = createDeferred<LinkFieldOption[]>()
    const secondDeferred = createDeferred<LinkFieldOption[]>()

    const fetchOptions = jest
      .fn<Promise<LinkFieldOption[]>, [string]>()
      .mockResolvedValueOnce([{ value: '1', label: 'Initial Item' }])
      .mockReturnValueOnce(firstDeferred.promise)
      .mockReturnValueOnce(secondDeferred.promise)

    renderWithIntl(
      <LinkField
        value=""
        onChange={jest.fn()}
        fetchOptions={fetchOptions}
        onCreateNew={jest.fn()}
        createLabel="New part"
      />,
    )

    const input = screen.getByRole('combobox')
    await user.click(input)
    await act(async () => {
      await Promise.resolve()
    })

    // Non-empty query pending (debounce + in-flight) -> create hidden
    await user.type(input, 'bolt')
    expect(screen.queryByRole('option', { name: /New part/ })).not.toBeInTheDocument()

    await act(async () => {
      jest.advanceTimersByTime(300)
    })
    expect(fetchOptions).toHaveBeenNthCalledWith(2, 'bolt')
    expect(screen.queryByRole('option', { name: /New part/ })).not.toBeInTheDocument()

    // Type more before first resolves -> second request starts
    await user.type(input, 's')
    await act(async () => {
      jest.advanceTimersByTime(300)
    })
    expect(fetchOptions).toHaveBeenNthCalledWith(3, 'bolts')
    expect(screen.queryByRole('option', { name: /New part/ })).not.toBeInTheDocument()

    // Stale first response resolves first -> ignored, create stays hidden until latest resolves
    await act(async () => {
      firstDeferred.resolve([])
      await firstDeferred.promise
    })
    expect(screen.queryByRole('option', { name: /New part/ })).not.toBeInTheDocument()

    // Latest response resolves with exact match 'Bolts' -> create stays hidden
    await act(async () => {
      secondDeferred.resolve([{ value: '2', label: 'Bolts' }])
      await secondDeferred.promise
    })
    expect(screen.getByRole('option', { name: 'Bolts' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /New part/ })).not.toBeInTheDocument()
  })

  it('re-picks already-selected row on click and Enter with (value, option), and focuses/opens on wrapper click', async () => {
    const user = userEvent.setup({ delay: null })
    const opt1: LinkFieldOption = {
      value: 'item-1',
      label: 'Brake Pad',
      sublabel: 'SKU-100',
      data: { price: 25 },
    }
    const fetchOptions = jest.fn().mockResolvedValue([opt1])
    const onChange = jest.fn()

    renderWithIntl(
      <LinkField
        value="item-1"
        displayValue="Brake Pad"
        onChange={onChange}
        fetchOptions={fetchOptions}
      />,
    )

    const input = screen.getByRole('combobox')
    const wrapper = input.parentElement as HTMLElement

    // Click wrapper padding focuses input and opens list
    await user.click(wrapper)
    await waitFor(() => {
      expect(screen.getByRole('option', { name: /Brake Pad/ })).toBeInTheDocument()
    })
    expect(input).toHaveFocus()

    // Re-pick via click
    await user.click(screen.getByRole('option', { name: /Brake Pad/ }))
    expect(onChange.mock.calls).toHaveLength(1)
    expect(onChange.mock.calls[0][0]).toBe('item-1')
    expect(onChange.mock.calls[0][1]).toBe(opt1)
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()

    // Re-pick via ArrowDown + Enter
    await user.click(screen.getByRole('button', { name: 'Toggle options' }))
    await waitFor(() => {
      expect(screen.getByRole('option', { name: /Brake Pad/ })).toBeInTheDocument()
    })
    await user.keyboard('{ArrowDown}{Enter}')
    expect(onChange.mock.calls).toHaveLength(2)
    expect(onChange.mock.calls[1][0]).toBe('item-1')
    expect(onChange.mock.calls[1][1]).toBe(opt1)
  })

  it('restores the original option and label on Escape after the text was deleted and a no-result search was typed', async () => {
    const user = userEvent.setup({ delay: null })
    const opt1: LinkFieldOption = {
      value: 'item-1',
      label: 'Brake Pad',
      sublabel: 'SKU-100',
      data: { price: 25 },
    }
    const fetchOptions = jest
      .fn<Promise<LinkFieldOption[]>, [string]>()
      .mockImplementation(async (query: string) => (query === '' ? [opt1] : []))
    const onChange = jest.fn()

    function Controlled() {
      const [value, setValue] = React.useState('')
      return (
        <LinkField
          value={value}
          onChange={(nextValue, option) => {
            onChange(nextValue, option)
            setValue(nextValue)
          }}
          fetchOptions={fetchOptions}
        />
      )
    }

    renderWithIntl(<Controlled />)
    const input = screen.getByRole('combobox') as HTMLInputElement

    // Select a row
    await user.click(screen.getByRole('button', { name: 'Toggle options' }))
    await user.click(await screen.findByRole('option', { name: /Brake Pad/ }))
    expect(onChange.mock.calls).toHaveLength(1)
    expect(onChange.mock.calls[0][0]).toBe('item-1')
    expect(onChange.mock.calls[0][1]).toBe(opt1)
    await waitFor(() => {
      expect(input.value).toBe('Brake Pad')
    })

    // Delete the text -> ui-sdk clears the single selection right away
    await user.clear(input)
    expect(onChange.mock.calls).toHaveLength(2)
    expect(onChange.mock.calls[1]).toHaveLength(2)
    expect(onChange.mock.calls[1][0]).toBe('')
    expect(onChange.mock.calls[1][1]).toBeUndefined()

    // Type a search that returns nothing
    await user.type(input, 'zzz')
    await waitFor(() => {
      expect(screen.getByText('No results found')).toBeInTheDocument()
    })

    // Escape restores the original selection with exactly one onChange call
    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(input.value).toBe('Brake Pad')
    })
    expect(onChange.mock.calls).toHaveLength(3)
    expect(onChange.mock.calls[2]).toHaveLength(2)
    expect(onChange.mock.calls[2][0]).toBe('item-1')
    expect(onChange.mock.calls[2][1]).toBe(opt1)
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })

  it('restores the ORIGINAL option object on Escape when the search returns a new object with the same value', async () => {
    const user = userEvent.setup({ delay: null })
    const opt1: LinkFieldOption = { value: 'item-1', label: 'Brake Pad', sublabel: 'SKU-100' }
    const refetched: LinkFieldOption = { value: 'item-1', label: 'Brake Pad (refetched)' }
    const fetchOptions = jest
      .fn<Promise<LinkFieldOption[]>, [string]>()
      .mockImplementation(async (query: string) => (query === '' ? [opt1] : [refetched]))
    const onChange = jest.fn()

    function Controlled() {
      const [value, setValue] = React.useState('')
      return (
        <LinkField
          value={value}
          onChange={(nextValue, option) => {
            onChange(nextValue, option)
            setValue(nextValue)
          }}
          fetchOptions={fetchOptions}
        />
      )
    }

    renderWithIntl(<Controlled />)
    const input = screen.getByRole('combobox') as HTMLInputElement

    await user.click(screen.getByRole('button', { name: 'Toggle options' }))
    await user.click(await screen.findByRole('option', { name: /Brake Pad/ }))
    expect(onChange.mock.calls[0][1]).toBe(opt1)
    await waitFor(() => {
      expect(input.value).toBe('Brake Pad')
    })

    await user.clear(input)
    expect(onChange.mock.calls[1][0]).toBe('')

    // A search that resolves to a brand new object carrying the same value
    await user.type(input, 'Brake')
    await waitFor(() => {
      expect(screen.getByRole('option', { name: /refetched/ })).toBeInTheDocument()
    })

    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(input.value).toBe('Brake Pad')
    })
    expect(onChange.mock.calls).toHaveLength(3)
    expect(onChange.mock.calls[2][0]).toBe('item-1')
    expect(onChange.mock.calls[2][1]).toBe(opt1)
    expect(onChange.mock.calls[2][1]).not.toBe(refetched)
  })

  it('does not call onChange on Escape when the value was never cleared', async () => {
    const user = userEvent.setup({ delay: null })
    const opt1: LinkFieldOption = { value: 'item-1', label: 'Brake Pad' }
    const fetchOptions = jest
      .fn<Promise<LinkFieldOption[]>, [string]>()
      .mockImplementation(async (query: string) => (query === '' ? [opt1] : []))
    const onChange = jest.fn()

    function Controlled() {
      const [value, setValue] = React.useState('')
      return (
        <LinkField
          value={value}
          onChange={(nextValue, option) => {
            onChange(nextValue, option)
            setValue(nextValue)
          }}
          fetchOptions={fetchOptions}
        />
      )
    }

    renderWithIntl(<Controlled />)
    const input = screen.getByRole('combobox') as HTMLInputElement

    await user.click(screen.getByRole('button', { name: 'Toggle options' }))
    await user.click(await screen.findByRole('option', { name: /Brake Pad/ }))
    expect(onChange.mock.calls).toHaveLength(1)

    await user.click(input)
    await user.type(input, 'zzz')
    await waitFor(() => {
      expect(screen.getByText('No results found')).toBeInTheDocument()
    })
    await user.keyboard('{Escape}')

    await waitFor(() => {
      expect(input.value).toBe('Brake Pad')
    })
    expect(onChange.mock.calls).toHaveLength(1)
  })

  it('calls fetchOptions with the trimmed query while onCreateNew still gets the raw text', async () => {
    const user = userEvent.setup({ delay: null })
    const oil: LinkFieldOption = { value: 'oil', label: 'Oil Change' }
    const fetchOptions = jest
      .fn<Promise<LinkFieldOption[]>, [string]>()
      .mockImplementation(async (query: string) => (query === 'Oil Change' ? [oil] : []))
    const onCreateNew = jest.fn()

    renderWithIntl(
      <LinkField
        value=""
        onChange={jest.fn()}
        fetchOptions={fetchOptions}
        onCreateNew={onCreateNew}
        createLabel="New service"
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
    expect(screen.queryByRole('option', { name: /New service/ })).not.toBeInTheDocument()

    // Raw text still reaches onCreateNew
    await user.clear(input)
    await user.type(input, '  New Service  ')
    await waitFor(() => {
      expect(fetchOptions).toHaveBeenCalledWith('New Service')
    })
    await user.click(await screen.findByRole('option', { name: /New service/ }))
    expect(onCreateNew).toHaveBeenCalledTimes(1)
    expect(onCreateNew).toHaveBeenCalledWith('  New Service  ')
  })

  describe('keyboard (owner decision 2026-12-03, option A: ui-sdk standard behaviour)', () => {
    it('navigates options + create with arrows and selects or creates on Enter', async () => {
      jest.useFakeTimers()
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })

      const opt1: LinkFieldOption = { value: 'p1', label: 'Part One' }
      const fetchOptions = jest.fn().mockResolvedValue([opt1])
      const onChange = jest.fn()
      const onCreateNew = jest.fn()

      renderWithIntl(
        <LinkField
          value=""
          onChange={onChange}
          fetchOptions={fetchOptions}
          onCreateNew={onCreateNew}
        />,
      )

      const input = screen.getByRole('combobox')
      await user.click(input)
      expect(await screen.findByRole('option', { name: 'Part One' })).toBeInTheDocument()

      await user.keyboard('{ArrowDown}{Enter}')
      expect(onChange.mock.calls).toHaveLength(1)
      expect(onChange.mock.calls[0][0]).toBe('p1')
      expect(onChange.mock.calls[0][1]).toBe(opt1)

      await user.clear(input)
      await user.type(input, '  Custom Part ')
      await act(async () => {
        jest.advanceTimersByTime(300)
        await Promise.resolve()
      })

      // ArrowDown through Part One -> Create row -> Enter
      await user.keyboard('{ArrowDown}{ArrowDown}{Enter}')
      expect(onCreateNew).toHaveBeenCalledTimes(1)
      expect(onCreateNew).toHaveBeenCalledWith('  Custom Part ')
      expect(onChange).toHaveBeenCalledTimes(1) // Only the initial select, not create
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    })

    it('closes on Escape and Tab', async () => {
      const user = userEvent.setup({ delay: null })
      const fetchOptions = jest.fn().mockResolvedValue([{ value: '1', label: 'Alpha' }])

      renderWithIntl(
        <div>
          <LinkField value="" onChange={jest.fn()} fetchOptions={fetchOptions} />
          <button type="button">After</button>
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
