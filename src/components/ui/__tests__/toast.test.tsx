import * as React from 'react'
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

// jsdom lacks Web Animations API, CSS.supports, ResizeObserver, and performance entries.
beforeAll(() => {
  Element.prototype.getAnimations = () => []
  HTMLElement.prototype.checkVisibility = function checkVisibility() {
    if (this.closest('[hidden]')) return false
    const style = getComputedStyle(this)
    return style.display !== 'none' && style.visibility !== 'hidden'
  }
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

// Importing the barrel (`@/components/ui`) transitively evaluates `connection-status` -> `next-auth/react` (ESM).
jest.mock('next-auth/react', () => ({
  useSession: jest.fn(() => ({ data: null, status: 'unauthenticated' })),
}))

import { Popover, PopoverContent, PopoverTrigger } from '@ui-sdk/react/popover'
import { toast, ToastContainer, useToastStore } from '@/components/ui/toast'
import {
  toast as barrelToast,
  ToastContainer as BarrelToastContainer,
  useToastStore as barrelUseToastStore,
} from '@/components/ui'
import { Drawer, Modal } from '@/components/ui/modal'

function cleanupAnnouncers() {
  document.querySelectorAll('[data-ui-sdk-announcer]').forEach((node) => {
    node.textContent = ''
  })
}

beforeEach(() => {
  document.documentElement.dir = ''
  useToastStore.setState({ toasts: [] })
  cleanupAnnouncers()
})

afterEach(() => {
  useToastStore.setState({ toasts: [] })
  jest.useRealTimers()
})

describe('toast store, facades, and exports', () => {
  it('exports toast, ToastContainer, and useToastStore identically from direct and barrel entries', () => {
    expect(barrelToast).toBe(toast)
    expect(BarrelToastContainer).toBe(ToastContainer)
    expect(barrelUseToastStore).toBe(useToastStore)
  })

  it('keeps Zustand store shape, selectors, subscriptions, independent IDs, and void return values', () => {
    expect(useToastStore.getState().toasts).toEqual([])

    const listener = jest.fn()
    const unsubscribe = useToastStore.subscribe(listener)
    const { result } = renderHook(() => useToastStore((s) => s.toasts))

    act(() => {
      expect(toast.success('Saved')).toBeUndefined()
      expect(toast.error('Failed')).toBeUndefined()
      expect(toast.warning('Careful')).toBeUndefined()
      expect(toast.info('Heads up')).toBeUndefined()
      expect(toast.success('Saved')).toBeUndefined()
    })

    const records = useToastStore.getState().toasts
    expect(records).toHaveLength(5)
    expect(records.map((t) => [t.type, t.message, t.duration])).toEqual([
      ['success', 'Saved', 4000],
      ['error', 'Failed', 4000],
      ['warning', 'Careful', 4000],
      ['info', 'Heads up', 4000],
      ['success', 'Saved', 4000],
    ])
    expect(new Set(records.map((t) => t.id)).size).toBe(5)
    expect(result.current).toEqual(records)
    expect(listener).toHaveBeenCalledTimes(5)

    act(() => {
      useToastStore.getState().removeToast(records[1].id)
      // Repeated removal of the same ID is a safe no-op.
      useToastStore.getState().removeToast(records[1].id)
    })

    expect(useToastStore.getState().toasts.map((t) => t.id)).toEqual([
      records[0].id,
      records[2].id,
      records[3].id,
      records[4].id,
    ])
    unsubscribe()
  })
})

describe('ToastContainer reconciliation, layout, and visuals', () => {
  it('renders pre-queued toasts on mount, survives remount, and stays idempotent under Strict Mode', () => {
    toast.info('Queued before mount', 0)
    toast.success('Also queued', 0)

    const { unmount } = render(
      <React.StrictMode>
        <ToastContainer />
      </React.StrictMode>,
    )

    const region = screen.getByRole('region', { name: 'Notifications' })
    expect(within(region).getAllByRole('listitem')).toHaveLength(2)
    expect(within(region).getByText('Queued before mount')).toBeInTheDocument()
    expect(within(region).getByText('Also queued')).toBeInTheDocument()

    // Unmounting the container preserves un-dismissed Zustand records for remount.
    unmount()
    expect(useToastStore.getState().toasts).toHaveLength(2)

    render(<ToastContainer />)
    const remountedRegion = screen.getByRole('region', { name: 'Notifications' })
    expect(within(remountedRegion).getAllByRole('listitem')).toHaveLength(2)
    expect(within(remountedRegion).getByText('Queued before mount')).toBeInTheDocument()
    expect(within(remountedRegion).getByText('Also queued')).toBeInTheDocument()
  })

  it('reconciles direct store setState removals and updates into the SDK toaster', () => {
    render(<ToastContainer />)

    act(() => {
      useToastStore.setState({
        toasts: [
          { id: 'custom-1', type: 'info', message: 'First state', duration: 0 },
          { id: 'custom-2', type: 'warning', message: 'Second state', duration: 0 },
        ],
      })
    })

    const region = screen.getByRole('region', { name: 'Notifications' })
    expect(within(region).getByText('First state')).toBeInTheDocument()
    expect(within(region).getByText('Second state')).toBeInTheDocument()

    act(() => {
      useToastStore.setState({
        toasts: [{ id: 'custom-1', type: 'success', message: 'Updated state', duration: 0 }],
      })
    })

    expect(within(region).queryByText('Second state')).not.toBeInTheDocument()
    expect(within(region).getByText('Updated state')).toBeInTheDocument()
    expect(document.querySelector('[data-slot="toast"][data-type="success"]')).toBeInTheDocument()
  })

  it('renders five toasts at once without collapsing, newest marked front, and keeps colours/icons per type', () => {
    render(<ToastContainer />)

    act(() => {
      toast.success('Msg 1', 0)
      toast.error('Msg 2', 0)
      toast.warning('Msg 3', 0)
      toast.info('Msg 4', 0)
      toast.success('Msg 5', 0)
    })

    const region = screen.getByRole('region', { name: 'Notifications' })
    expect(region).toHaveAttribute('data-side', 'bottom')
    expect(region).toHaveAttribute('data-expanded', '')
    expect(region).toHaveClass(
      'fixed',
      'bottom-4',
      'right-4',
      'left-auto',
      'm-0',
      'w-[calc(100vw-2rem)]',
      'max-w-sm',
      'pointer-events-none',
    )

    const items = within(region).getAllByRole('listitem')
    expect(items).toHaveLength(5)
    // SDK keeps newest-first in DOM for F6 focus & data-front while [data-side="bottom"]
    // applies column-reverse in CSS so oldest renders at the top and newest at the bottom.
    expect(items.map((el) => el.textContent)).toEqual(['Msg 5', 'Msg 4', 'Msg 3', 'Msg 2', 'Msg 1'])
    expect(items[0]).toHaveAttribute('data-front', '')
    expect(items[4]).not.toHaveAttribute('data-front')

    expect(items[3]).toHaveAttribute('data-type', 'error')
    expect(items[3]).toHaveClass('bg-red-50', 'border-red-200', 'text-red-800', 'pointer-events-auto')
    expect(items[2]).toHaveAttribute('data-type', 'warning')
    expect(items[2]).toHaveClass('bg-yellow-50', 'border-yellow-200', 'text-yellow-800')
    expect(items[1]).toHaveAttribute('data-type', 'info')
    expect(items[1]).toHaveClass('bg-blue-50', 'border-blue-200', 'text-blue-800')
    expect(items[0]).toHaveAttribute('data-type', 'success')
    expect(items[0]).toHaveClass('bg-green-50', 'border-green-200', 'text-green-800')

    for (const item of items) {
      expect(item.querySelector('svg[aria-hidden="true"]')).toBeInTheDocument()
    }
  })

  it('keeps physical bottom-right alignment in both LTR and RTL', () => {
    document.documentElement.dir = 'ltr'
    render(<ToastContainer />)

    act(() => {
      toast.info('Direction check', 0)
    })

    const region = screen.getByRole('region', { name: 'Notifications' })
    expect(region).toHaveAttribute('data-align', 'end')
    expect(region).toHaveClass('bottom-4', 'right-4', 'left-auto')

    act(() => {
      document.documentElement.dir = 'rtl'
    })

    return waitFor(() => {
      expect(region).toHaveAttribute('data-align', 'start')
      expect(region).toHaveClass('bottom-4', 'right-4', 'left-auto')
    })
  })
})

function observeAssertiveWrites() {
  const assertiveAnnouncer = document.querySelector('[data-ui-sdk-announcer="assertive"]') as HTMLElement
  const writes: string[] = []
  const collectAddedText = (records: MutationRecord[]) => {
    for (const record of records) {
      for (const node of Array.from(record.addedNodes)) {
        if (node.textContent) {
          writes.push(node.textContent)
        }
      }
    }
  }
  const observer = new MutationObserver(collectAddedText)
  observer.observe(assertiveAnnouncer, { childList: true, characterData: true, subtree: true })
  return {
    assertiveAnnouncer,
    writes,
    flush: () => collectAddedText(observer.takeRecords()),
    disconnect: () => observer.disconnect(),
  }
}

describe('Toast announcements and close button accessibility (regression)', () => {
  it('announces each toast assertively once across all four types and gives the close button an accessible name', () => {
    jest.useFakeTimers()
    render(
      <React.StrictMode>
        <ToastContainer />
      </React.StrictMode>,
    )

    const types: Array<'success' | 'error' | 'warning' | 'info'> = ['success', 'error', 'warning', 'info']

    for (const type of types) {
      cleanupAnnouncers()
      const message = `${type} notification`

      act(() => {
        toast[type](message, 0)
      })

      const region = screen.getByRole('region', { name: 'Notifications' })
      // Visible region must NOT be a live region and visible items must NOT carry role="alert".
      expect(region).not.toHaveAttribute('aria-live')
      expect(within(region).queryByRole('alert')).toBeNull()

      const closeButtons = within(region).getAllByRole('button', { name: 'Dismiss notification' })
      expect(closeButtons.length).toBeGreaterThanOrEqual(1)

      const assertiveAnnouncer = document.querySelector('[data-ui-sdk-announcer="assertive"]') as HTMLElement
      const politeAnnouncer = document.querySelector('[data-ui-sdk-announcer=""]') as HTMLElement
      expect(assertiveAnnouncer).toBeInTheDocument()
      expect(assertiveAnnouncer).toHaveAttribute('role', 'alert')

      const writes: string[] = []
      const observer = new MutationObserver(() => {
        if (assertiveAnnouncer.textContent) {
          writes.push(assertiveAnnouncer.textContent)
        }
      })
      observer.observe(assertiveAnnouncer, { childList: true, characterData: true, subtree: true })

      act(() => {
        jest.advanceTimersByTime(250)
      })

      for (const record of observer.takeRecords()) {
        const text = record.target.textContent
        if (text) {
          writes.push(text)
        }
      }
      observer.disconnect()
      expect(writes).toEqual([message])
      expect(politeAnnouncer.textContent).toBe('')

      // Advancing further must not re-announce the same toast.
      act(() => {
        jest.advanceTimersByTime(500)
      })
      expect(assertiveAnnouncer.textContent).toBe(message)

      // Dismiss and clean up before next type.
      act(() => {
        fireEvent.click(closeButtons[0])
      })
    }
  })

  it('announces once when remounted before the SDK deferred announcement fires and keeps content accessible', async () => {
    jest.useFakeTimers()
    const { unmount } = render(<ToastContainer />)

    act(() => {
      toast.info('Early remount notification', 0)
    })

    const { assertiveAnnouncer, writes, flush, disconnect } = observeAssertiveWrites()

    // Remount BEFORE the SDK flushes its deferred announcement (~100ms).
    await act(async () => {
      jest.advanceTimersByTime(50)
    })
    expect(assertiveAnnouncer.textContent).toBe('')
    unmount()

    const { unmount: unmountSecond } = render(<ToastContainer />)
    await act(async () => {
      jest.advanceTimersByTime(300)
    })
    flush()
    expect(writes).toEqual(['Early remount notification'])

    // Verify visible text and Dismiss button remain in the accessibility tree (no aria-hidden ancestor).
    const region = screen.getByRole('region', { name: 'Notifications' })
    const visibleText = within(region).getByText('Early remount notification')
    expect(visibleText.closest('[aria-hidden="true"]')).toBeNull()
    const dismissButton = within(region).getByRole('button', { name: 'Dismiss notification' })
    expect(dismissButton.closest('[aria-hidden="true"]')).toBeNull()

    // Remount AFTER delivery: still announced once, and content/button remain accessible.
    unmountSecond()
    render(<ToastContainer />)
    await act(async () => {
      jest.advanceTimersByTime(500)
    })
    flush()
    expect(writes).toEqual(['Early remount notification'])

    const thirdRegion = screen.getByRole('region', { name: 'Notifications' })
    const thirdText = within(thirdRegion).getByText('Early remount notification')
    expect(thirdText.closest('[aria-hidden="true"]')).toBeNull()
    const thirdDismiss = within(thirdRegion).getByRole('button', { name: 'Dismiss notification' })
    expect(thirdDismiss.closest('[aria-hidden="true"]')).toBeNull()
    expect(within(thirdRegion).getByRole('listitem', { name: 'Early remount notification' })).toBeInTheDocument()

    disconnect()
  })

  it('announces once when remounted after SDK flush but before live-region text is written', async () => {
    jest.useFakeTimers()
    const { unmount } = render(<ToastContainer />)

    act(() => {
      toast.info('Mid-flight notification', 0)
    })

    const { assertiveAnnouncer, writes, flush, disconnect } = observeAssertiveWrites()

    // Advance past flushAnnouncements (~100ms) but before announce() writes text (~200ms).
    await act(async () => {
      jest.advanceTimersByTime(150)
    })
    expect(assertiveAnnouncer.textContent).toBe('')
    unmount()

    render(<ToastContainer />)
    await act(async () => {
      jest.advanceTimersByTime(350)
    })
    flush()
    disconnect()
    expect(writes).toEqual(['Mid-flight notification'])

    const region = screen.getByRole('region', { name: 'Notifications' })
    const visibleText = within(region).getByText('Mid-flight notification')
    expect(visibleText.closest('[aria-hidden="true"]')).toBeNull()
    const dismissButton = within(region).getByRole('button', { name: 'Dismiss notification' })
    expect(dismissButton.closest('[aria-hidden="true"]')).toBeNull()
  })

  it('does not re-announce an existing record on ToastContainer remount, while announcing a new toast once', async () => {
    jest.useFakeTimers()
    const { unmount } = render(<ToastContainer />)

    act(() => {
      toast.info('Persisted notification', 0)
    })

    const { writes, flush, disconnect } = observeAssertiveWrites()

    await act(async () => {
      jest.advanceTimersByTime(250)
    })
    flush()
    expect(writes).toEqual(['Persisted notification'])

    // Remount with the same store record still active: visible, accessible, and not re-announced.
    unmount()
    render(<ToastContainer />)
    const remountedRegion = screen.getByRole('region', { name: 'Notifications' })
    const persistedText = within(remountedRegion).getByText('Persisted notification')
    expect(persistedText).toBeInTheDocument()
    expect(persistedText.closest('[aria-hidden="true"]')).toBeNull()
    const dismissButton = within(remountedRegion).getByRole('button', { name: 'Dismiss notification' })
    expect(dismissButton).toBeInTheDocument()
    expect(dismissButton.closest('[aria-hidden="true"]')).toBeNull()
    expect(within(remountedRegion).getByRole('listitem', { name: 'Persisted notification' })).toBeInTheDocument()

    await act(async () => {
      jest.advanceTimersByTime(500)
    })
    flush()
    expect(writes).toEqual(['Persisted notification'])

    // A new toast added after remount is announced once.
    act(() => {
      toast.success('After remount', 0)
    })
    await act(async () => {
      jest.advanceTimersByTime(250)
    })
    flush()
    expect(writes).toEqual(['Persisted notification', 'After remount'])

    // Removing a record from the store clears its module-level entry so a reused id is announced again.
    const persistedId = useToastStore.getState().toasts.find((t) => t.message === 'Persisted notification')?.id
    expect(persistedId).toBeDefined()
    act(() => {
      useToastStore.getState().removeToast(persistedId!)
    })
    act(() => {
      useToastStore.setState((state) => ({
        toasts: [...state.toasts, { id: persistedId!, type: 'info', message: 'Persisted notification', duration: 0 }],
      }))
    })
    await act(async () => {
      jest.advanceTimersByTime(250)
    })
    flush()
    disconnect()
    expect(writes).toEqual(['Persisted notification', 'After remount', 'Persisted notification'])
  })
})

describe('Toast timers and dismissal', () => {
  it('expires default 4000ms toasts at exactly 4000ms (still visible at 3999ms) without pausing on hover or duplicating timers', () => {
    jest.useFakeTimers()
    render(<ToastContainer />)

    act(() => {
      toast.success('Default timer')
    })

    const toastEl = document.querySelector('[data-slot="toast"]') as HTMLElement
    // Hovering or focusing must not pause the legacy wall-clock timer.
    fireEvent.pointerEnter(toastEl)

    act(() => {
      jest.advanceTimersByTime(2000)
    })
    // Adding a second toast must not reset the first toast's timer.
    act(() => {
      toast.info('Second timer', 8000)
    })

    const region = screen.getByRole('region', { name: 'Notifications' })

    act(() => {
      jest.advanceTimersByTime(1999)
    })
    expect(within(region).getByText('Default timer')).toBeInTheDocument()

    act(() => {
      jest.advanceTimersByTime(1)
    })
    expect(within(region).queryByText('Default timer')).not.toBeInTheDocument()
    expect(within(region).getByText('Second timer')).toBeInTheDocument()

    // Second toast has 8000ms duration: 2000ms already elapsed since it was added -> 5999ms left.
    act(() => {
      jest.advanceTimersByTime(5999)
    })
    expect(within(region).getByText('Second timer')).toBeInTheDocument()

    act(() => {
      jest.advanceTimersByTime(1)
    })
    expect(within(region).queryByText('Second timer')).not.toBeInTheDocument()
  })

  it('persists toasts with duration 0 until manually dismissed and leaves other toasts intact', async () => {
    jest.useFakeTimers()
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
    render(<ToastContainer />)

    act(() => {
      toast.warning('Persistent toast', 0)
      toast.info('Another persistent', 0)
    })

    act(() => {
      jest.advanceTimersByTime(60_000)
    })

    const region = screen.getByRole('region', { name: 'Notifications' })
    expect(within(region).getByText('Persistent toast')).toBeInTheDocument()
    expect(within(region).getByText('Another persistent')).toBeInTheDocument()

    const firstItem = within(region).getByText('Persistent toast').closest('[data-slot="toast"]') as HTMLElement
    await user.click(within(firstItem).getByRole('button', { name: 'Dismiss notification' }))

    expect(within(region).queryByText('Persistent toast')).not.toBeInTheDocument()
    expect(within(region).getByText('Another persistent')).toBeInTheDocument()
    expect(useToastStore.getState().toasts).toHaveLength(1)

    // Focused toast can also be dismissed via Escape.
    const remainingItem = within(region).getByText('Another persistent').closest('[data-slot="toast"]') as HTMLElement
    remainingItem.focus()
    await user.keyboard('{Escape}')
    expect(within(region).queryByText('Another persistent')).not.toBeInTheDocument()
    expect(useToastStore.getState().toasts).toHaveLength(0)
  })

  it('expires negative-duration toasts immediately while keeping duration 0 persistent', () => {
    jest.useFakeTimers()
    render(<ToastContainer />)

    act(() => {
      toast.info('Negative duration', -100)
      toast.info('Zero duration', 0)
    })

    const region = screen.getByRole('region', { name: 'Notifications' })
    expect(within(region).getByText('Negative duration')).toBeInTheDocument()
    expect(within(region).getByText('Zero duration')).toBeInTheDocument()

    act(() => {
      jest.advanceTimersByTime(1)
    })
    expect(within(region).queryByText('Negative duration')).not.toBeInTheDocument()
    expect(within(region).getByText('Zero duration')).toBeInTheDocument()

    act(() => {
      jest.advanceTimersByTime(60_000)
    })
    expect(within(region).getByText('Zero duration')).toBeInTheDocument()
  })
})

describe('Toast layering above Modal, Drawer, and Popover', () => {
  it('remains operable when emitted before or during a Modal, and dismissing a toast leaves the Modal open without stealing focus', async () => {
    const user = userEvent.setup()
    const modalOnClose = jest.fn()

    function ModalWithValidationToast() {
      const [isOpen, setIsOpen] = React.useState(false)
      return (
        <div>
          <button type="button" onClick={() => toast.error('Existing pre-modal toast', 0)}>
            Pre-modal toast
          </button>
          <button type="button" onClick={() => setIsOpen(true)}>
            Open Print Modal
          </button>
          <Modal
            isOpen={isOpen}
            onClose={() => {
              modalOnClose()
              setIsOpen(false)
            }}
            title="Print Barcode Labels"
            footer={
              <button
                type="button"
                onClick={() => toast.error('Please select a template', 0)}
              >
                Print Labels
              </button>
            }
          >
            <input aria-label="Code word" autoFocus />
          </Modal>
          <ToastContainer />
        </div>
      )
    }

    render(<ModalWithValidationToast />)

    // Toast before Modal opens.
    await user.click(screen.getByRole('button', { name: 'Pre-modal toast' }))
    await user.click(screen.getByRole('button', { name: 'Open Print Modal' }))

    const dialog = await screen.findByRole('dialog', { name: 'Print Barcode Labels' })
    const input = within(dialog).getByRole('textbox', { name: 'Code word' })
    await waitFor(() => expect(input).toHaveFocus())

    const region = screen.getByRole('region', { name: 'Notifications' })
    expect(region.closest('[inert]')).toBeNull()
    expect(within(region).getByText('Existing pre-modal toast')).toBeInTheDocument()

    // Emit a validation toast while the Modal is open, then return focus to the Modal input.
    await user.click(within(dialog).getByRole('button', { name: 'Print Labels' }))
    expect(within(region).getByText('Please select a template')).toBeInTheDocument()
    input.focus()
    expect(input).toHaveFocus()

    // Dismissing one toast leaves the other toast and the open Modal intact without stealing focus.
    const validationToast = within(region).getByText('Please select a template').closest('[data-slot="toast"]') as HTMLElement
    await user.click(within(validationToast).getByRole('button', { name: 'Dismiss notification' }))

    expect(within(region).queryByText('Please select a template')).not.toBeInTheDocument()
    expect(within(region).getByText('Existing pre-modal toast')).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'Print Barcode Labels' })).toBeInTheDocument()
    expect(modalOnClose).not.toHaveBeenCalled()
    expect(input).toHaveFocus()
  })

  it('stays operable for restaurant Drawer + sibling cancellation Modal error path and above open Popovers', async () => {
    const user = userEvent.setup()

    function DrawerAndPopoverHost() {
      const [drawerOpen, setDrawerOpen] = React.useState(false)
      const [cancelModalOpen, setCancelModalOpen] = React.useState(false)

      return (
        <div>
          <Popover>
            <PopoverTrigger>Open Menu</PopoverTrigger>
            <PopoverContent>
              <button type="button" onClick={() => toast.info('From popover', 0)}>
                Notify from popover
              </button>
            </PopoverContent>
          </Popover>

          <button type="button" onClick={() => setDrawerOpen(true)}>
            Open Order Drawer
          </button>

          <Drawer
            isOpen={drawerOpen}
            onClose={() => setDrawerOpen(false)}
            title="Order Details"
            footer={
              <button type="button" onClick={() => setCancelModalOpen(true)}>
                Cancel Order
              </button>
            }
          >
            <p>Items</p>
          </Drawer>

          <Modal
            isOpen={cancelModalOpen}
            onClose={() => setCancelModalOpen(false)}
            title="Cancel Order Reason"
          >
            <button
              type="button"
              onClick={() => toast.error('Failed to cancel order', 0)}
            >
              Confirm Cancel
            </button>
          </Modal>

          <ToastContainer />
        </div>
      )
    }

    render(<DrawerAndPopoverHost />)

    // Test above open Popover first.
    await user.click(screen.getByRole('button', { name: 'Open Menu' }))
    await user.click(await screen.findByRole('button', { name: 'Notify from popover' }))

    const region = screen.getByRole('region', { name: 'Notifications' })
    const popoverToast = within(region).getByText('From popover').closest('[data-slot="toast"]') as HTMLElement
    await user.click(within(popoverToast).getByRole('button', { name: 'Dismiss notification' }))
    expect(within(region).queryByText('From popover')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Notify from popover' })).toBeInTheDocument()

    // Close popover, then exercise Drawer + sibling Modal error toast.
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: 'Open Order Drawer' }))
    await user.click(await screen.findByRole('button', { name: 'Cancel Order' }))
    await user.click(await screen.findByRole('button', { name: 'Confirm Cancel' }))

    expect(within(region).getByText('Failed to cancel order')).toBeInTheDocument()
    expect(region.closest('[inert]')).toBeNull()

    const errorToast = within(region).getByText('Failed to cancel order').closest('[data-slot="toast"]') as HTMLElement
    await user.click(within(errorToast).getByRole('button', { name: 'Dismiss notification' }))
    expect(within(region).queryByText('Failed to cancel order')).not.toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'Cancel Order Reason' })).toBeInTheDocument()
  })
})
