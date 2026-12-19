import * as React from 'react'
import { act, fireEvent, renderHook, screen, waitFor, within } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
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

    const { unmount } = renderWithIntl(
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

    renderWithIntl(<ToastContainer />)
    const remountedRegion = screen.getByRole('region', { name: 'Notifications' })
    expect(within(remountedRegion).getAllByRole('listitem')).toHaveLength(2)
    expect(within(remountedRegion).getByText('Queued before mount')).toBeInTheDocument()
    expect(within(remountedRegion).getByText('Also queued')).toBeInTheDocument()
  })

  it('reconciles direct store setState removals and updates into the SDK toaster', () => {
    renderWithIntl(<ToastContainer />)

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
    renderWithIntl(<ToastContainer />)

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
    // On a phone the region sits at the top, so it never covers the actions
    // of the cart. From the tablet upwards it stays at the bottom.
    expect(region).toHaveClass(
      'fixed',
      'top-3',
      'bottom-auto',
      'md:top-auto',
      'md:bottom-4',
      'end-4',
      'start-auto',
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

  it('keeps logical end alignment in both LTR and RTL', () => {
    document.documentElement.dir = 'ltr'
    renderWithIntl(<ToastContainer />)

    act(() => {
      toast.info('Direction check', 0)
    })

    const region = screen.getByRole('region', { name: 'Notifications' })
    expect(region).toHaveAttribute('data-align', 'end')
    expect(region).toHaveClass('top-3', 'md:bottom-4', 'end-4', 'start-auto')

    act(() => {
      document.documentElement.dir = 'rtl'
    })

    return waitFor(() => {
      expect(region).toHaveAttribute('data-align', 'end')
      expect(region).toHaveClass('top-3', 'md:bottom-4', 'end-4', 'start-auto')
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
    renderWithIntl(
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

      const { writes, flush, disconnect } = observeAssertiveWrites()

      act(() => {
        jest.advanceTimersByTime(250)
      })

      flush()
      expect(writes).toEqual([message])
      expect(assertiveAnnouncer.textContent).toBe(message)
      expect(politeAnnouncer.textContent).toBe('')

      // Advancing further must not re-announce the same toast: the observer
      // records every added text node for the whole window.
      act(() => {
        jest.advanceTimersByTime(500)
      })
      flush()
      disconnect()
      expect(writes).toEqual([message])

      // Dismiss, then run the follow-up reconcile microtask queued by the
      // dismissal before the next type (and before timers switch back to real).
      act(() => {
        fireEvent.click(closeButtons[0])
        jest.runAllTicks()
      })
    }
  })

  it('shows a record re-added under the same id while the SDK dismissal of that id is in progress', async () => {
    jest.useFakeTimers()
    renderWithIntl(<ToastContainer />)

    act(() => {
      toast.info('Re-added notification', 0)
    })
    const original = useToastStore.getState().toasts[0]

    // A store subscriber puts the same record back as soon as it is removed.
    let reAdded = false
    const unsubscribe = useToastStore.subscribe((state) => {
      if (!reAdded && !state.toasts.some((t) => t.id === original.id)) {
        reAdded = true
        useToastStore.setState({ toasts: [...state.toasts, original] })
      }
    })

    const region = screen.getByRole('region', { name: 'Notifications' })
    act(() => {
      fireEvent.click(within(region).getByRole('button', { name: 'Dismiss notification' }))
    })
    await act(async () => {
      jest.advanceTimersByTime(500)
    })
    unsubscribe()

    expect(reAdded).toBe(true)
    expect(useToastStore.getState().toasts.map((t) => t.id)).toEqual([original.id])
    expect(within(region).getByText('Re-added notification')).toBeInTheDocument()
  })

  it('announces a toast added once exactly once on a single mount and keeps content accessible', async () => {
    jest.useFakeTimers()
    renderWithIntl(<ToastContainer />)

    const { writes, flush, disconnect } = observeAssertiveWrites()

    act(() => {
      toast.info('Single mount notification', 0)
    })

    await act(async () => {
      jest.advanceTimersByTime(300)
    })
    flush()
    disconnect()

    expect(writes).toEqual(['Single mount notification'])

    const region = screen.getByRole('region', { name: 'Notifications' })
    const visibleText = within(region).getByText('Single mount notification')
    expect(visibleText.closest('[aria-hidden="true"]')).toBeNull()
    const dismissButton = within(region).getByRole('button', { name: 'Dismiss notification' })
    expect(dismissButton.closest('[aria-hidden="true"]')).toBeNull()
    expect(within(region).getByRole('listitem', { name: 'Single mount notification' })).toBeInTheDocument()
  })

  it('keeps one store record and one visible item across mount -> unmount -> mount', async () => {
    jest.useFakeTimers()
    const { unmount } = renderWithIntl(<ToastContainer />)

    const { writes, flush, disconnect } = observeAssertiveWrites()

    act(() => {
      toast.info('Persisted notification', 0)
    })

    await act(async () => {
      jest.advanceTimersByTime(300)
    })
    flush()
    expect(writes).toEqual(['Persisted notification'])
    expect(useToastStore.getState().toasts).toHaveLength(1)

    unmount()
    expect(useToastStore.getState().toasts).toHaveLength(1)

    renderWithIntl(<ToastContainer />)
    await act(async () => {
      jest.advanceTimersByTime(300)
    })
    flush()
    disconnect()

    const remountedRegion = screen.getByRole('region', { name: 'Notifications' })
    expect(useToastStore.getState().toasts).toHaveLength(1)
    expect(within(remountedRegion).getAllByRole('listitem')).toHaveLength(1)
    const persistedText = within(remountedRegion).getByText('Persisted notification')
    expect(persistedText).toBeInTheDocument()
    expect(persistedText.closest('[aria-hidden="true"]')).toBeNull()
    const dismissButton = within(remountedRegion).getByRole('button', { name: 'Dismiss notification' })
    expect(dismissButton).toBeInTheDocument()
    expect(dismissButton.closest('[aria-hidden="true"]')).toBeNull()
    // SdkToastRegion tracks announced IDs per mounted region instance, so remounting
    // re-announces the active store record once per mount.
    expect(writes).toEqual(['Persisted notification', 'Persisted notification'])
  })

  it('shows and announces a toast added while no container is mounted when ToastContainer mounts', async () => {
    jest.useFakeTimers()

    act(() => {
      toast.warning('Added before mount', 0)
    })

    expect(screen.queryByRole('region', { name: 'Notifications' })).toBeNull()
    expect(screen.queryByText('Added before mount')).toBeNull()

    renderWithIntl(<ToastContainer />)

    const region = screen.getByRole('region', { name: 'Notifications' })
    const items = within(region).getAllByRole('listitem')
    expect(items).toHaveLength(1)
    expect(items[0]).toHaveAttribute('data-type', 'warning')
    expect(within(region).getByText('Added before mount')).toBeInTheDocument()

    const { writes, flush, disconnect } = observeAssertiveWrites()
    await act(async () => {
      jest.advanceTimersByTime(300)
    })
    flush()
    disconnect()
    expect(writes).toEqual(['Added before mount'])
  })

  it('gives the dismiss button a 44px hit area on phone and tablet', async () => {
    jest.useFakeTimers()
    renderWithIntl(<ToastContainer />)
    act(() => {
      toast.info('Dismiss target', 0)
    })
    const dismiss = screen.getByRole('button', { name: 'Dismiss notification' })
    expect(dismiss).toHaveClass('min-h-[44px]', 'min-w-[44px]', 'inline-flex', 'items-center', 'justify-center')
  })
})

describe('Toast timers and dismissal', () => {
  it('expires default 4000ms toasts at exactly 4000ms (still visible at 3999ms) without pausing on hover or duplicating timers', () => {
    jest.useFakeTimers()
    renderWithIntl(<ToastContainer />)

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
    renderWithIntl(<ToastContainer />)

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

  it('expires negative and non-finite durations immediately while keeping duration 0 persistent', () => {
    jest.useFakeTimers()
    renderWithIntl(<ToastContainer />)

    act(() => {
      toast.info('Negative duration', -100)
      toast.info('Infinite duration', Infinity)
      toast.info('Zero duration', 0)
    })

    const region = screen.getByRole('region', { name: 'Notifications' })
    expect(within(region).getByText('Negative duration')).toBeInTheDocument()
    expect(within(region).getByText('Infinite duration')).toBeInTheDocument()
    expect(within(region).getByText('Zero duration')).toBeInTheDocument()

    act(() => {
      jest.advanceTimersByTime(1)
    })
    expect(within(region).queryByText('Negative duration')).not.toBeInTheDocument()
    expect(within(region).queryByText('Infinite duration')).not.toBeInTheDocument()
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

    renderWithIntl(<ModalWithValidationToast />)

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

    renderWithIntl(<DrawerAndPopoverHost />)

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
