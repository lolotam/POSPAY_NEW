import * as React from 'react'
import { act, cleanup, renderHook, screen, waitFor } from '@testing-library/react'
import { IntlTestProvider, renderWithIntl } from '@/test-utils/intl'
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

import { WarehouseSelector, useUserWarehouse } from '@/components/ui/warehouse-selector'

function createDeferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const twoWarehouses = [
  { id: 'wh-1', name: 'Main Warehouse', code: 'MAIN', isDefault: true, isActive: true },
  { id: 'wh-2', name: 'Branch Store', code: 'BR01', isDefault: false, isActive: true },
]

describe('WarehouseSelector on ui-sdk Select', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
  })

  afterEach(() => {
    cleanup()
    global.fetch = originalFetch
    jest.restoreAllMocks()
  })

  it('sends expected GET query params, disables trigger while loading, and renders code & Default badge', async () => {
    const user = userEvent.setup()
    const deferred = createDeferred<Response>()
    const fetchMock = jest.fn().mockReturnValueOnce(deferred.promise)
    global.fetch = fetchMock

    renderWithIntl(
      <WarehouseSelector
        value={null}
        onChange={jest.fn()}
        userOnly
        size="sm"
      />,
    )

    expect(fetchMock).toHaveBeenCalledWith('/api/warehouses?all=true&activeOnly=true&userOnly=true')
    const trigger = screen.getByRole('combobox')
    expect(trigger).toBeDisabled()

    await act(async () => {
      deferred.resolve({
        ok: true,
        json: async () => twoWarehouses,
      } as Response)
      await deferred.promise
    })

    expect(trigger).not.toBeDisabled()
    await user.click(trigger)

    expect(screen.getByRole('option', { name: /Main Warehouse/ })).toBeInTheDocument()
    expect(screen.getByText('(MAIN)')).toBeInTheDocument()
    expect(screen.getByText('Default')).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /Branch Store/ })).toBeInTheDocument()
  })

  it('calls onChange(id) on pick, re-pick of same id, and onChange(null) on optional None row', async () => {
    const user = userEvent.setup()
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => twoWarehouses,
    })
    const onChange = jest.fn()

    const { rerender } = renderWithIntl(
      <WarehouseSelector value={null} onChange={onChange} />,
    )

    await waitFor(() => {
      expect(screen.getByRole('combobox')).not.toBeDisabled()
    })

    // Pick wh-1
    await user.click(screen.getByRole('combobox'))
    await user.click(screen.getByRole('option', { name: /Main Warehouse/ }))
    expect(onChange.mock.calls).toHaveLength(1)
    expect(onChange.mock.calls[0]).toEqual(['wh-1'])

    // Controlled rerender with value="wh-1", then re-pick same wh-1
    rerender(<WarehouseSelector value="wh-1" onChange={onChange} />)
    await user.click(screen.getByRole('combobox'))
    await user.click(screen.getByRole('option', { name: /Main Warehouse/ }))
    expect(onChange.mock.calls).toHaveLength(2)
    expect(onChange.mock.calls[1]).toEqual(['wh-1'])

    // Pick optional None row -> calls onChange(null)
    await user.click(screen.getByRole('combobox'))
    await user.click(screen.getByRole('option', { name: 'None' }))
    expect(onChange.mock.calls).toHaveLength(3)
    expect(onChange.mock.calls[2]).toEqual([null])
  })

  it('auto-selects single warehouse when required (even when disabled) and fires once', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => [twoWarehouses[0]],
    })
    global.fetch = fetchMock
    const onChange = jest.fn()

    const { rerender } = renderWithIntl(
      <WarehouseSelector
        value={null}
        onChange={onChange}
        required
        disabled
      />,
    )

    await waitFor(() => {
      expect(onChange.mock.calls).toEqual([['wh-1']])
    })
    expect(screen.getByRole('combobox')).toBeDisabled()

    // Controlled rerender with updated value and new onChange identity must NOT refetch or auto-select twice
    rerender(
      <WarehouseSelector
        value="wh-1"
        onChange={jest.fn()}
        required
        disabled
      />,
    )
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('re-runs the required single-result auto-select when value is set back to null, without firing twice for the same state', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => [twoWarehouses[0]],
    })
    const onChange = jest.fn()

    const { rerender } = renderWithIntl(
      <WarehouseSelector value={null} onChange={onChange} required />,
    )

    await waitFor(() => {
      expect(onChange.mock.calls).toEqual([['wh-1']])
    })

    // Caller applies the auto-selected id -> no second call
    rerender(<WarehouseSelector value="wh-1" onChange={onChange} required />)
    expect(onChange).toHaveBeenCalledTimes(1)

    // Caller sets value back to null after the list has loaded -> auto-select runs again
    rerender(<WarehouseSelector value={null} onChange={onChange} required />)
    await waitFor(() => {
      expect(onChange.mock.calls).toEqual([['wh-1'], ['wh-1']])
    })

    // Same state again (new onChange identity, value still null) -> no extra call
    rerender(<WarehouseSelector value={null} onChange={jest.fn()} required />)
    await act(async () => {
      await Promise.resolve()
    })
    expect(onChange).toHaveBeenCalledTimes(2)
  })

  it('names the Select trigger with the placeholder and exposes aria-required', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => twoWarehouses,
    })

    const { rerender } = renderWithIntl(
      <WarehouseSelector
        value={null}
        onChange={jest.fn()}
        placeholder="Select source warehouse"
        required
      />,
    )

    const trigger = await screen.findByRole('combobox', { name: 'Select source warehouse' })
    expect(trigger).toHaveAttribute('aria-required', 'true')

    rerender(
      <WarehouseSelector
        value={null}
        onChange={jest.fn()}
        placeholder="Select destination warehouse"
      />,
    )
    const optional = await screen.findByRole('combobox', { name: 'Select destination warehouse' })
    expect(optional).not.toHaveAttribute('aria-required')
  })

  it('ignores stale GET responses and reads latest value ref before single-result auto-select', async () => {
    const firstReq = createDeferred<Response>()
    const secondReq = createDeferred<Response>()
    const fetchMock = jest
      .fn()
      .mockReturnValueOnce(firstReq.promise)
      .mockReturnValueOnce(secondReq.promise)
    global.fetch = fetchMock
    const onChange = jest.fn()

    const { rerender } = renderWithIntl(
      <WarehouseSelector value={null} onChange={onChange} required />,
    )

    // Switch userOnly -> starts request 2
    rerender(<WarehouseSelector value={null} onChange={onChange} required userOnly />)
    expect(fetchMock).toHaveBeenCalledTimes(2)

    // User/parent sets value before request 2 resolves
    rerender(<WarehouseSelector value="wh-2" onChange={onChange} required userOnly />)

    // Request 2 resolves with single warehouse -> latest valueRef is 'wh-2', so auto-select must NOT fire
    await act(async () => {
      secondReq.resolve({
        ok: true,
        json: async () => [twoWarehouses[0]],
      } as Response)
      await secondReq.promise
    })
    expect(onChange).not.toHaveBeenCalled()

    // Stale request 1 resolves late with two warehouses -> must be ignored
    await act(async () => {
      firstReq.resolve({
        ok: true,
        json: async () => twoWarehouses,
      } as Response)
      await firstReq.promise
    })
    expect(onChange).not.toHaveBeenCalled()
    await userEvent.setup().click(screen.getByRole('combobox'))
    expect(screen.getByRole('option', { name: /Main Warehouse/ })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /Branch Store/ })).not.toBeInTheDocument()
  })

  it('renders static view for optional single warehouse without calling onChange', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => [twoWarehouses[0]],
    })
    const onChange = jest.fn()

    renderWithIntl(
      <WarehouseSelector
        value={null}
        onChange={onChange}
        required={false}
        showCode
      />,
    )

    await waitFor(() => {
      expect(screen.getByText('Main Warehouse')).toBeInTheDocument()
    })
    expect(screen.getByText('(MAIN)')).toBeInTheDocument()
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('shows "No warehouses available" when empty and logs errors on failed HTTP / rejected fetch', async () => {
    const user = userEvent.setup()
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})

    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => [] })
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockRejectedValueOnce(new Error('Network down'))

    const { rerender } = renderWithIntl(
      <WarehouseSelector value={null} onChange={jest.fn()} />,
    )

    await waitFor(() => {
      expect(screen.getByRole('combobox')).not.toBeDisabled()
    })
    await user.click(screen.getByRole('combobox'))
    expect(screen.getByText('No warehouses available')).toBeInTheDocument()
    await user.keyboard('{Escape}')

    // Trigger refetch via userOnly change -> HTTP 503
    rerender(<WarehouseSelector value={null} onChange={jest.fn()} userOnly />)
    await waitFor(() => {
      expect(consoleErrorSpy).toHaveBeenCalledWith('Error fetching warehouses (503)')
    })

    // Trigger refetch -> rejected fetch
    rerender(<WarehouseSelector value={null} onChange={jest.fn()} userOnly={false} />)
    await waitFor(() => {
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        'Error fetching warehouses:',
        expect.any(Error),
      )
    })
  })

  it('reads the list once when a screen mounts the selector twice at the same moment (QA #226)', async () => {
    const fetchMock = jest.fn(async () => ({ ok: true, status: 200, json: async () => twoWarehouses }) as Response)
    global.fetch = fetchMock

    renderWithIntl(
      <>
        <WarehouseSelector value={null} onChange={jest.fn()} userOnly />
        <WarehouseSelector value={null} onChange={jest.fn()} userOnly />
      </>,
    )

    await waitFor(() => {
      for (const trigger of screen.getAllByRole('combobox')) expect(trigger).not.toBeDisabled()
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('reads the list again for a selector that mounts after the first read was answered', async () => {
    const fetchMock = jest.fn(async () => ({ ok: true, status: 200, json: async () => twoWarehouses }) as Response)
    global.fetch = fetchMock

    const first = renderWithIntl(<WarehouseSelector value={null} onChange={jest.fn()} userOnly />)
    await waitFor(() => expect(screen.getByRole('combobox')).not.toBeDisabled())
    first.unmount()
    renderWithIntl(<WarehouseSelector value={null} onChange={jest.fn()} userOnly />)
    await waitFor(() => expect(screen.getByRole('combobox')).not.toBeDisabled())

    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('gives a selector that joined a failed read a read of its own', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({}) } as Response)
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => twoWarehouses } as Response)
    global.fetch = fetchMock
    jest.spyOn(console, 'error').mockImplementation(() => {})

    renderWithIntl(
      <>
        <WarehouseSelector value={null} onChange={jest.fn()} userOnly />
        <WarehouseSelector value={null} onChange={jest.fn()} userOnly />
      </>,
    )

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    const [first, second] = screen.getAllByRole('combobox')
    await waitFor(() => expect(second).not.toBeDisabled())
    expect(first).not.toBeDisabled()
  })

  it('drops the list of an earlier read when the read of new options fails', async () => {
    const user = userEvent.setup()
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => twoWarehouses } as Response)
      .mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({}) } as Response)
    global.fetch = fetchMock
    jest.spyOn(console, 'error').mockImplementation(() => {})

    const { rerender } = renderWithIntl(<WarehouseSelector value={null} onChange={jest.fn()} />)
    await waitFor(() => expect(screen.getByRole('combobox')).not.toBeDisabled())
    rerender(<WarehouseSelector value={null} onChange={jest.fn()} userOnly />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.getByRole('combobox')).not.toBeDisabled())

    await user.click(screen.getByRole('combobox'))
    expect(screen.queryByText('Branch Store')).not.toBeInTheDocument()
  })

  it('preserves useUserWarehouse hook behavior', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ profile: { warehouse: twoWarehouses[0] } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ profile: { warehouse: twoWarehouses[1] } }),
      })

    const { result } = renderHook(() => useUserWarehouse(), {
      wrapper: ({ children }) => <IntlTestProvider>{children}</IntlTestProvider>,
    })
    await waitFor(() => {
      expect(result.current.warehouse?.name).toBe('Main Warehouse')
    })

    let selectResult: { success: boolean; error?: string } | undefined
    await act(async () => {
      selectResult = await result.current.selectWarehouse('wh-2')
    })
    expect(selectResult).toEqual({ success: true })
    expect(result.current.warehouse?.name).toBe('Branch Store')
  })

  describe('keyboard (owner decision 2026-12-03, option A: ui-sdk standard behaviour)', () => {
    it('supports arrow navigation, Enter selection including re-pick, and Escape dismissal', async () => {
      const user = userEvent.setup()
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        json: async () => twoWarehouses,
      })
      const onChange = jest.fn()

      const { rerender } = renderWithIntl(
        <WarehouseSelector value={null} onChange={onChange} required />,
      )

      const trigger = screen.getByRole('combobox')
      await waitFor(() => {
        expect(trigger).not.toBeDisabled()
      })
      // Required with 2 warehouses does not auto-select
      expect(onChange).not.toHaveBeenCalled()

      trigger.focus()
      await user.keyboard('{ArrowDown}')
      expect(screen.getByRole('listbox')).toBeInTheDocument()

      // First item is focused -> Enter selects wh-1
      await user.keyboard('{Enter}')
      expect(onChange.mock.calls).toEqual([['wh-1']])
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
      expect(trigger).toHaveFocus()

      // Re-pick via keyboard Enter on already-selected item
      rerender(<WarehouseSelector value="wh-1" onChange={onChange} required />)
      await user.keyboard('{ArrowDown}{Enter}')
      expect(onChange.mock.calls).toEqual([['wh-1'], ['wh-1']])

      // Escape dismisses popup and returns focus to trigger
      await user.keyboard('{ArrowDown}')
      expect(screen.getByRole('listbox')).toBeInTheDocument()
      await user.keyboard('{Escape}')
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
      expect(trigger).toHaveFocus()
    })
  })
})
