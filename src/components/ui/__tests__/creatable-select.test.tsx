import * as React from 'react'
import { cleanup, screen } from '@testing-library/react'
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

import { CreatableSelect } from '@/components/ui/creatable-select'

// Every test types with userEvent.setup({ delay: null }): no timer per keystroke, so the
// suite does not slow past jest's 5 s limit when the full run is under load.
describe('CreatableSelect on ui-sdk Combobox', () => {
  afterEach(() => {
    cleanup()
  })

  it('calls onChange(value) with 1 arg on select and onChange("") on clear', async () => {
    const user = userEvent.setup({ delay: null })
    const options = [
      { value: 'v1', label: 'Sedan' },
      { value: 'v2', label: 'SUV' },
    ]
    const onChange = jest.fn()

    const { rerender } = renderWithIntl(
      <CreatableSelect options={options} value="" onChange={onChange} placeholder="Select vehicle" />,
    )

    await user.click(screen.getByRole('button', { name: 'Toggle options' }))
    await user.click(screen.getByRole('option', { name: 'SUV' }))

    expect(onChange.mock.calls).toHaveLength(1)
    expect(onChange.mock.calls[0]).toEqual(['v2'])

    rerender(
      <CreatableSelect options={options} value="v2" onChange={onChange} placeholder="Select vehicle" />,
    )

    await user.click(screen.getByRole('button', { name: 'Clear selection' }))
    expect(onChange.mock.calls).toHaveLength(2)
    expect(onChange.mock.calls[1]).toEqual([''])
  })

  it('filters synchronously, updates label when options rerender, and shows empty copy', async () => {
    const user = userEvent.setup({ delay: null })
    const { rerender } = renderWithIntl(
      <CreatableSelect options={[]} value="t1" onChange={jest.fn()} placeholder="Select type" />,
    )

    const input = screen.getByRole('combobox') as HTMLInputElement
    expect(input.value).toBe('')

    rerender(
      <CreatableSelect
        options={[
          { value: 't1', label: 'Oil Change' },
          { value: 't2', label: 'Brake Repair' },
        ]}
        value="t1"
        onChange={jest.fn()}
        placeholder="Select type"
      />,
    )
    expect(input.value).toBe('Oil Change')

    await user.clear(input)
    await user.type(input, 'brake')
    expect(screen.getByRole('option', { name: 'Brake Repair' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'Oil Change' })).not.toBeInTheDocument()

    await user.clear(input)
    expect(screen.getByRole('option', { name: 'Oil Change' })).toBeInTheDocument()

    await user.type(input, 'nomatch')
    expect(screen.getByText('No results found')).toBeInTheDocument()
  })

  it('filters with trimmed query so surrounding spaces still match options', async () => {
    const user = userEvent.setup({ delay: null })
    const options = [
      { value: 'a1', label: 'Acme' },
      { value: 'a2', label: 'Beta' },
    ]

    renderWithIntl(
      <CreatableSelect
        options={options}
        value=""
        onChange={jest.fn()}
        onCreateNew={jest.fn()}
        placeholder="Select company"
      />,
    )

    const input = screen.getByRole('combobox')
    await user.click(input)
    await user.type(input, ' Acme ')

    expect(screen.getByRole('option', { name: 'Acme' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'Beta' })).not.toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /Create new/ })).not.toBeInTheDocument()
  })

  it('re-picks already-selected row on click and Enter, and supports 44px touch target + wrapper click', async () => {
    const user = userEvent.setup({ delay: null })
    const options = [
      { value: 'v1', label: 'Sedan' },
      { value: 'v2', label: 'SUV' },
    ]
    const onChange = jest.fn()

    renderWithIntl(
      <CreatableSelect options={options} value="v1" onChange={onChange} placeholder="Select vehicle" />,
    )

    const input = screen.getByRole('combobox')
    expect(input).toHaveClass('min-h-[44px]', 'xl:min-h-0')

    // Click on wrapper padding focuses input and opens list
    const wrapper = input.parentElement as HTMLElement
    await user.click(wrapper)
    expect(input).toHaveFocus()
    expect(screen.getByRole('option', { name: 'Sedan' })).toBeInTheDocument()

    // Re-pick via click
    await user.click(screen.getByRole('option', { name: 'Sedan' }))
    expect(onChange.mock.calls).toEqual([['v1']])
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()

    // Re-pick via ArrowDown + Enter
    await user.click(screen.getByRole('button', { name: 'Toggle options' }))
    await user.keyboard('{ArrowDown}{Enter}')
    expect(onChange.mock.calls).toEqual([['v1'], ['v1']])
  })

  it('creates by click with trimmed text, hides create on exact match, and keeps create visible for Arabic tashkeel', async () => {
    const user = userEvent.setup({ delay: null })
    const onChange = jest.fn()
    const onCreateNew = jest.fn()
    const options = [
      { value: '1', label: 'Toyota' },
      { value: '2', label: 'محمد' },
    ]

    renderWithIntl(
      <CreatableSelect
        options={options}
        value=""
        onChange={onChange}
        onCreateNew={onCreateNew}
        createLabel="Add brand"
      />,
    )

    const input = screen.getByRole('combobox') as HTMLInputElement
    await user.click(input)

    // Blank query -> hidden
    await user.type(input, '   ')
    expect(screen.queryByRole('option', { name: /Add brand/ })).not.toBeInTheDocument()

    // Exact match (case & whitespace variants) -> hidden
    await user.clear(input)
    await user.type(input, '  toyota ')
    expect(screen.queryByRole('option', { name: /Add brand/ })).not.toBeInTheDocument()

    // Arabic tashkeel case: 'محمد' vs 'مُحَمَّد' is NOT an exact match -> create row stays visible
    await user.clear(input)
    await user.type(input, 'مُحَمَّد')
    expect(screen.getByRole('option', { name: /Add brand: "مُحَمَّد"/ })).toBeInTheDocument()

    // Click create with surrounding whitespace -> passes trimmed string, closes, resets, no onChange
    await user.clear(input)
    await user.type(input, '  Honda  ')
    await user.click(screen.getByRole('option', { name: /Add brand: ".*Honda.*"/ }))

    expect(onCreateNew).toHaveBeenCalledTimes(1)
    expect(onCreateNew).toHaveBeenCalledWith('Honda')
    expect(onChange).not.toHaveBeenCalled()
    expect(input.value).toBe('')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })

  describe('keyboard (owner decision 2026-12-03, option A: ui-sdk standard behaviour)', () => {
    it('does not autoHighlight while typing; Enter creates when no row highlighted and selects when highlighted', async () => {
      const user = userEvent.setup({ delay: null })
      const options = [
        { value: '1', label: 'Car Wash' },
        { value: '2', label: 'Car Detailing' },
        { value: '3', label: 'محمد' },
      ]
      const onChange = jest.fn()
      const onCreateNew = jest.fn()

      renderWithIntl(
        <CreatableSelect
          options={options}
          value=""
          onChange={onChange}
          onCreateNew={onCreateNew}
          createLabel="Create"
        />,
      )

      const input = screen.getByRole('combobox') as HTMLInputElement
      await user.click(input)
      await user.type(input, '  Car  ')

      // No autoHighlight: neither option nor create row is highlighted
      for (const opt of screen.getAllByRole('option')) {
        expect(opt).not.toHaveAttribute('data-highlighted')
      }

      // Enter with no highlight + nonblank query + no exact match -> calls onCreateNew(query.trim())
      await user.keyboard('{Enter}')
      expect(onCreateNew).toHaveBeenCalledTimes(1)
      expect(onCreateNew).toHaveBeenCalledWith('Car')
      expect(onChange).not.toHaveBeenCalled()
      expect(input.value).toBe('')
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument()

      // Arabic tashkeel Enter with no highlight -> creates 'مُحَمَّد' instead of selecting 'محمد'
      await user.click(input)
      await user.type(input, 'مُحَمَّد')
      await user.keyboard('{Enter}')
      expect(onCreateNew).toHaveBeenCalledTimes(2)
      expect(onCreateNew).toHaveBeenNthCalledWith(2, 'مُحَمَّد')
      expect(onChange).not.toHaveBeenCalled()

      // ArrowDown highlights first matching option -> Enter selects it
      await user.click(input)
      await user.type(input, 'Car')
      await user.keyboard('{ArrowDown}{Enter}')
      expect(onChange.mock.calls).toEqual([['1']])
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    })

    it('creates on highlighted Enter on the create row without calling onChange, and closes on Escape', async () => {
      const user = userEvent.setup({ delay: null })
      const options = [{ value: '1', label: 'Sedan' }]
      const onChange = jest.fn()
      const onCreateNew = jest.fn()

      renderWithIntl(
        <CreatableSelect
          options={options}
          value=""
          onChange={onChange}
          onCreateNew={onCreateNew}
        />,
      )

      const input = screen.getByRole('combobox') as HTMLInputElement
      await user.click(input)
      await user.type(input, '  Coupe ')

      // Only create row exists -> ArrowDown highlights create row -> Enter calls onCreateNew('Coupe')
      await user.keyboard('{ArrowDown}{Enter}')
      expect(onCreateNew).toHaveBeenCalledTimes(1)
      expect(onCreateNew).toHaveBeenCalledWith('Coupe')
      expect(onChange).not.toHaveBeenCalled()
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument()

      // Escape closes popup
      await user.click(input)
      expect(screen.getByRole('listbox')).toBeInTheDocument()
      await user.keyboard('{Escape}')
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    })
  })
})
