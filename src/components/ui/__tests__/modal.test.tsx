import * as React from 'react'
import { flushSync } from 'react-dom'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'

// jsdom lacks Web Animations API, CSS.supports, ResizeObserver, paint entries, and element geometry.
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

import { Drawer, Modal, ModalBody, ModalFooter } from '@/components/ui/modal'
import {
  Drawer as BarrelDrawer,
  Modal as BarrelModal,
  ModalBody as BarrelModalBody,
  ModalFooter as BarrelModalFooter,
} from '@/components/ui'

function StatefulChild({
  label = 'child',
  onUnmount,
  autoFocusInput = false,
}: {
  label?: string
  onUnmount?: () => void
  autoFocusInput?: boolean
}) {
  const [count, setCount] = React.useState(0)

  React.useEffect(() => {
    return () => {
      onUnmount?.()
    }
  }, [onUnmount])

  return (
    <div>
      <span data-testid={`${label}-count`}>{count}</span>
      <button type="button" onClick={() => setCount((c) => c + 1)}>
        Increment {label}
      </button>
      {autoFocusInput && <input aria-label={`${label} input`} autoFocus />}
    </div>
  )
}

beforeEach(() => {
  document.documentElement.dir = ''
  document.documentElement.style.overflow = ''
  document.body.style.overflow = ''
})

afterEach(() => {
  jest.useRealTimers()
})

describe('modal module exports and layout helpers', () => {
  it('exports Modal, ModalFooter, ModalBody, and Drawer identically from direct and barrel entries', () => {
    expect(BarrelModal).toBe(Modal)
    expect(BarrelModalFooter).toBe(ModalFooter)
    expect(BarrelModalBody).toBe(ModalBody)
    expect(BarrelDrawer).toBe(Drawer)
  })

  it('renders ModalFooter and ModalBody independently with expected alignment and spacing', () => {
    const { rerender } = renderWithIntl(
      <>
        <ModalBody className="custom-body">
          <p>First</p>
        </ModalBody>
        <ModalFooter align="left" className="custom-footer">
          <button type="button">OK</button>
        </ModalFooter>
      </>,
    )

    const body = screen.getByText('First').parentElement
    expect(body).toHaveClass('space-y-4', 'custom-body')

    const footer = screen.getByRole('button', { name: 'OK' }).parentElement
    expect(footer).toHaveClass('flex', 'items-center', 'gap-2', 'justify-start', 'custom-footer')

    rerender(
      <ModalFooter align="center">
        <button type="button">OK</button>
      </ModalFooter>,
    )
    expect(screen.getByRole('button', { name: 'OK' }).parentElement).toHaveClass('justify-center')

    rerender(
      <ModalFooter align="between">
        <button type="button">OK</button>
      </ModalFooter>,
    )
    expect(screen.getByRole('button', { name: 'OK' }).parentElement).toHaveClass('justify-between')

    rerender(
      <ModalFooter>
        <button type="button">OK</button>
      </ModalFooter>,
    )
    expect(screen.getByRole('button', { name: 'OK' }).parentElement).toHaveClass('justify-end')
  })
})

describe('Modal on ui-sdk Dialog', () => {
  it('renders nothing while closed, then renders accessible dialog with ReactNode title, sizes, footer, and click boundary', async () => {
    const user = userEvent.setup()
    const parentClick = jest.fn()
    const onClose = jest.fn()

    const { rerender } = renderWithIntl(
      <div onClick={parentClick}>
        <Modal
          isOpen={false}
          onClose={onClose}
          title={
            <span>
              Order <strong>#42</strong>
            </span>
          }
          size="lg"
          className="custom-panel"
          footer={<button type="button">Save</button>}
        >
          <p>Modal content</p>
        </Modal>
      </div>,
    )

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    rerender(
      <div onClick={parentClick}>
        <Modal
          isOpen={true}
          onClose={onClose}
          title={
            <span>
              Order <strong>#42</strong>
            </span>
          }
          size="lg"
          className="custom-panel"
          footer={<button type="button">Save</button>}
        >
          <p>Modal content</p>
        </Modal>
      </div>,
    )

    const dialog = screen.getByRole('dialog', { name: 'Order #42' })
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(dialog).toHaveClass(
      'bg-pp-surface',
      'rounded-pp-md',
      'shadow-pp-md',
      'max-h-[90dvh]',
      'flex',
      'flex-col',
      'max-w-2xl',
      'custom-panel',
    )

    const closeBtn = within(dialog).getByRole('button', { name: 'Close dialog' })
    expect(closeBtn).toBeInTheDocument()

    const bodyText = within(dialog).getByText('Modal content')
    expect(bodyText.parentElement).toHaveClass('flex-1', 'overflow-y-auto')

    const saveBtn = within(dialog).getByRole('button', { name: 'Save' })
    expect(saveBtn.parentElement).toHaveClass('flex-shrink-0', 'border-t')

    // Panel click-propagation boundary prevents clicks inside from hitting ancestor handlers.
    await user.click(bodyText)
    expect(parentClick).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('maps every size token and respects className width override', () => {
    const cases: Array<[React.ComponentProps<typeof Modal>['size'], string]> = [
      ['sm', 'max-w-md'],
      ['md', 'max-w-lg'],
      ['lg', 'max-w-2xl'],
      ['xl', 'max-w-4xl'],
      ['2xl', 'max-w-5xl'],
      ['3xl', 'max-w-6xl'],
      ['4xl', 'max-w-7xl'],
      ['5xl', 'max-w-[90dvw]'],
      ['full', 'max-w-[95dvw]'],
    ]

    const { rerender } = renderWithIntl(
      <Modal isOpen title="Sizes" onClose={jest.fn()}>
        Body
      </Modal>,
    )

    for (const [size, expectedClass] of cases) {
      rerender(
        <Modal isOpen title="Sizes" size={size} onClose={jest.fn()}>
          Body
        </Modal>,
      )
      expect(screen.getByRole('dialog', { name: 'Sizes' })).toHaveClass(expectedClass)
    }

    rerender(
      <Modal isOpen title="Sizes" size="sm" className="max-w-3xl" onClose={jest.fn()}>
        Body
      </Modal>,
    )
    const overridden = screen.getByRole('dialog', { name: 'Sizes' })
    expect(overridden).toHaveClass('max-w-3xl')
    expect(overridden).not.toHaveClass('max-w-md')
  })

  it('defaults closeOnBackdrop=false, enables opt-in backdrop close, and ignores inside-to-outside or outside-to-inside drags', async () => {
    const user = userEvent.setup()
    const onClose = jest.fn()

    const { rerender } = renderWithIntl(
      <Modal isOpen onClose={onClose} title="Backdrop Test">
        <p>Inside text</p>
      </Modal>,
    )

    const backdrop = document.querySelector('[data-slot="dialog-backdrop"]') as HTMLElement
    expect(backdrop).toBeInTheDocument()

    // Default closeOnBackdrop=false: clicking backdrop must NOT call onClose.
    await user.click(backdrop)
    expect(onClose).not.toHaveBeenCalled()

    // Opt-in closeOnBackdrop=true: clicking backdrop calls onClose once.
    rerender(
      <Modal isOpen onClose={onClose} title="Backdrop Test" closeOnBackdrop>
        <p>Inside text</p>
      </Modal>,
    )

    // Drag from inside panel to backdrop must NOT close.
    const inside = screen.getByText('Inside text')
    fireEvent.pointerDown(inside, { button: 0, pointerType: 'mouse' })
    fireEvent.pointerUp(backdrop, { button: 0, pointerType: 'mouse' })
    expect(onClose).not.toHaveBeenCalled()

    // Press on backdrop and release inside must NOT close.
    fireEvent.pointerDown(backdrop, { button: 0, pointerType: 'mouse' })
    fireEvent.pointerUp(inside, { button: 0, pointerType: 'mouse' })
    expect(onClose).not.toHaveBeenCalled()

    // Real click on backdrop closes once.
    await user.click(backdrop)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('closes via X button and Escape once, and stays open when controlled parent refuses close', async () => {
    const user = userEvent.setup()
    const onClose = jest.fn()

    renderWithIntl(
      <Modal isOpen onClose={onClose} title="Close Paths" closeOnBackdrop>
        <button type="button">Action</button>
      </Modal>,
    )

    await user.click(screen.getByRole('button', { name: 'Close dialog' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    // Controlled parent kept isOpen=true: modal must remain open.
    expect(screen.getByRole('dialog', { name: 'Close Paths' })).toBeInTheDocument()

    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('dialog', { name: 'Close Paths' })).toBeInTheDocument()
  })

  it('focuses X by default, child autoFocus when present, content when X is hidden, traps Tab, and restores focus to opener', async () => {
    const user = userEvent.setup()

    function Harness({
      showCloseButton = true,
      withAutoFocus = false,
      withButton = false,
    }: {
      showCloseButton?: boolean
      withAutoFocus?: boolean
      withButton?: boolean
    }) {
      const [open, setOpen] = React.useState(false)
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>
            Open Modal
          </button>
          <Modal
            isOpen={open}
            onClose={() => setOpen(false)}
            title="Focus Modal"
            showCloseButton={showCloseButton}
          >
            {withAutoFocus && <input aria-label="Auto Field" autoFocus />}
            {withButton && <button type="button">Inner Button</button>}
          </Modal>
        </div>
      )
    }

    // 1. Default focus lands on X, Tab stays trapped, Escape returns focus to opener.
    const { rerender } = renderWithIntl(<Harness withButton />)
    const opener = screen.getByRole('button', { name: 'Open Modal' })
    await user.click(opener)

    const closeBtn = await screen.findByRole('button', { name: 'Close dialog' })
    const innerBtn = screen.getByRole('button', { name: 'Inner Button' })
    await waitFor(() => expect(closeBtn).toHaveFocus())

    await user.tab()
    expect(innerBtn).toHaveFocus()
    await user.tab()
    expect(closeBtn).toHaveFocus()
    await user.tab({ shift: true })
    expect(innerBtn).toHaveFocus()

    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(opener).toHaveFocus()
    })

    // 2. Child autoFocus gets initial focus instead of X, and returns focus to opener on close.
    const autoFocusView = renderWithIntl(<Harness withAutoFocus />)
    const autoOpener = within(autoFocusView.container).getByRole('button', { name: 'Open Modal' })
    await user.click(autoOpener)
    const autoInput = await screen.findByRole('textbox', { name: 'Auto Field' })
    await waitFor(() => expect(autoInput).toHaveFocus())

    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(autoOpener).toHaveFocus()
    })
    autoFocusView.unmount()

    // 3. Hidden X with no autoFocus child focuses the dialog content itself.
    const hiddenCloseView = renderWithIntl(<Harness showCloseButton={false} withButton />)
    await user.click(
      within(hiddenCloseView.container).getByRole('button', { name: 'Open Modal' }),
    )
    const dialog = await screen.findByRole('dialog', { name: 'Focus Modal' })
    await waitFor(() => expect(dialog).toHaveFocus())
    hiddenCloseView.unmount()
    void rerender
  })

  it('regression: typing in an autoFocus input inside Modal is not interrupted across 500ms', async () => {
    jest.useFakeTimers({ doNotFake: ['performance'] })
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })

    function AutoFocusModal() {
      const [open, setOpen] = React.useState(false)
      const [value, setValue] = React.useState('')
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>
            Open
          </button>
          <Modal isOpen={open} onClose={() => setOpen(false)} title="New Folder">
            <input
              aria-label="Folder name"
              autoFocus
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          </Modal>
        </div>
      )
    }

    renderWithIntl(<AutoFocusModal />)
    let input!: HTMLInputElement
    await act(async () => {
      flushSync(() => {
        screen.getByRole('button', { name: 'Open' }).click()
      })
      input = screen.getByRole('textbox', { name: 'Folder name' }) as HTMLInputElement
      expect(input).toHaveFocus()
      // Type first characters before the SDK's queued initialFocus step runs.
      fireEvent.change(input, { target: { value: 'Invoices' } })
      input.setSelectionRange(8, 8)
    })

    await act(async () => {
      jest.advanceTimersByTime(500)
    })
    expect(input).toHaveFocus()

    await user.keyboard('2026')

    expect(input).toHaveValue('Invoices2026')
    expect(input).toHaveFocus()
  })

  it('regression: stacked Escape closes only the topmost sibling Modal, then the bottom, and respects refused top close', async () => {
    const user = userEvent.setup()
    const bottomClose = jest.fn()
    const topClose = jest.fn()

    function StackedSiblings({ refuseTop }: { refuseTop: boolean }) {
      const [bottomOpen, setBottomOpen] = React.useState(true)
      const [topOpen, setTopOpen] = React.useState(false)

      return (
        <>
          <Modal
            isOpen={bottomOpen}
            onClose={() => {
              bottomClose()
              setBottomOpen(false)
            }}
            title="Bottom Modal"
          >
            <button type="button" onClick={() => setTopOpen(true)}>
              Open Top
            </button>
          </Modal>
          <Modal
            isOpen={topOpen}
            onClose={() => {
              topClose()
              if (!refuseTop) {
                setTopOpen(false)
              }
            }}
            title="Top Modal"
          >
            <p>Top content</p>
          </Modal>
        </>
      )
    }

    const { rerender } = renderWithIntl(<StackedSiblings refuseTop={false} />)
    await user.click(screen.getByRole('button', { name: 'Open Top' }))
    expect(screen.getByRole('dialog', { name: 'Top Modal' })).toBeInTheDocument()

    // First Escape closes only the top modal.
    await user.keyboard('{Escape}')
    expect(topClose).toHaveBeenCalledTimes(1)
    expect(bottomClose).not.toHaveBeenCalled()
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Top Modal' })).not.toBeInTheDocument()
    })
    expect(screen.getByRole('dialog', { name: 'Bottom Modal' })).toBeInTheDocument()

    // Second Escape closes the bottom modal.
    await user.keyboard('{Escape}')
    expect(bottomClose).toHaveBeenCalledTimes(1)
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Bottom Modal' })).not.toBeInTheDocument()
    })

    // Refused top close keeps bottom open on Escape.
    bottomClose.mockClear()
    topClose.mockClear()
    rerender(<StackedSiblings key="refuse" refuseTop={true} />)
    await user.click(screen.getByRole('button', { name: 'Open Top' }))
    expect(screen.getByRole('dialog', { name: 'Top Modal' })).toBeInTheDocument()

    await user.keyboard('{Escape}')
    await user.keyboard('{Escape}')
    expect(topClose).toHaveBeenCalledTimes(2)
    expect(bottomClose).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog', { name: 'Top Modal' })).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'Bottom Modal' })).toBeInTheDocument()
  })

  it('regression: stacked Escape closes JSX-nested child Modal first, then parent Modal', async () => {
    const user = userEvent.setup()
    const parentClose = jest.fn()
    const childClose = jest.fn()

    function NestedJsxModals() {
      const [parentOpen, setParentOpen] = React.useState(true)
      const [childOpen, setChildOpen] = React.useState(false)

      return (
        <Modal
          isOpen={parentOpen}
          onClose={() => {
            parentClose()
            setParentOpen(false)
          }}
          title="Parent Modal"
        >
          <button type="button" onClick={() => setChildOpen(true)}>
            Open Child
          </button>
          <Modal
            isOpen={childOpen}
            onClose={() => {
              childClose()
              setChildOpen(false)
            }}
            title="Child Modal"
          >
            <p>Nested body</p>
          </Modal>
        </Modal>
      )
    }

    renderWithIntl(<NestedJsxModals />)
    await user.click(screen.getByRole('button', { name: 'Open Child' }))
    expect(screen.getByRole('dialog', { name: 'Child Modal' })).toBeInTheDocument()

    await user.keyboard('{Escape}')
    expect(childClose).toHaveBeenCalledTimes(1)
    expect(parentClose).not.toHaveBeenCalled()
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Child Modal' })).not.toBeInTheDocument()
    })
    expect(screen.getByRole('dialog', { name: 'Parent Modal' })).toBeInTheDocument()

    await user.keyboard('{Escape}')
    expect(parentClose).toHaveBeenCalledTimes(1)
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Parent Modal' })).not.toBeInTheDocument()
    })
  })

  it('manages scroll lock across stacked layers without writing document.body.style.overflow', async () => {
    document.documentElement.style.overflow = 'auto'

    const { rerender } = renderWithIntl(
      <>
        <div data-testid="page-bg">Page</div>
        <Modal isOpen={true} onClose={jest.fn()} title="First">
          First body
        </Modal>
        <Modal isOpen={true} onClose={jest.fn()} title="Second">
          Second body
        </Modal>
      </>,
    )

    const bgRoot = screen.getByTestId('page-bg').parentElement as HTMLElement
    await waitFor(() => {
      expect(document.documentElement.style.overflow).toBe('hidden')
      expect(document.body.style.overflow).toBe('')
      expect(bgRoot.inert).toBe(true)
    })

    // Closing the second modal preserves the lock held by the first.
    rerender(
      <>
        <div data-testid="page-bg">Page</div>
        <Modal isOpen={true} onClose={jest.fn()} title="First">
          First body
        </Modal>
        <Modal isOpen={false} onClose={jest.fn()} title="Second">
          Second body
        </Modal>
      </>,
    )
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Second' })).not.toBeInTheDocument()
      expect(document.documentElement.style.overflow).toBe('hidden')
      expect(document.body.style.overflow).toBe('')
      expect(bgRoot.inert).toBe(true)
    })

    // Closing the last modal restores the prior overflow style and lifts inert.
    rerender(
      <>
        <div data-testid="page-bg">Page</div>
        <Modal isOpen={false} onClose={jest.fn()} title="First">
          First body
        </Modal>
        <Modal isOpen={false} onClose={jest.fn()} title="Second">
          Second body
        </Modal>
      </>,
    )
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'First' })).not.toBeInTheDocument()
      expect(document.documentElement.style.overflow).toBe('auto')
      expect(bgRoot.inert).toBe(false)
    })
  })

  it('keeps children for 200ms on close, supports quick reopen, and unmounts via 0ms timeout with disableAnimation', async () => {
    jest.useFakeTimers({ doNotFake: ['performance'] })
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
    const onUnmount = jest.fn()

    function ExitHarness({ disableAnimation = false }: { disableAnimation?: boolean }) {
      const [open, setOpen] = React.useState(false)
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>
            Open
          </button>
          <Modal
            isOpen={open}
            onClose={() => setOpen(false)}
            title="Exit Modal"
            disableAnimation={disableAnimation}
          >
            <StatefulChild label="exit" onUnmount={onUnmount} autoFocusInput />
          </Modal>
        </div>
      )
    }

    const { rerender } = renderWithIntl(<ExitHarness />)
    await user.click(screen.getByRole('button', { name: 'Open' }))
    await user.click(screen.getByRole('button', { name: 'Increment exit' }))
    expect(screen.getByTestId('exit-count')).toHaveTextContent('1')
    await user.type(screen.getByRole('textbox', { name: 'exit input' }), 'typed')

    // Close and advance 199ms: child must remain mounted with state intact.
    await user.click(screen.getByRole('button', { name: 'Close dialog' }))
    await act(async () => {
      jest.advanceTimersByTime(199)
    })
    expect(screen.getByTestId('exit-count')).toHaveTextContent('1')
    expect(onUnmount).not.toHaveBeenCalled()

    // Quick reopen before 200ms cancels teardown and keeps state.
    await user.click(screen.getByRole('button', { name: 'Open' }))
    await act(async () => {
      jest.advanceTimersByTime(250)
    })
    expect(onUnmount).not.toHaveBeenCalled()
    expect(screen.getByTestId('exit-count')).toHaveTextContent('1')
    const retained = screen.getByRole('textbox', { name: 'exit input' }) as HTMLInputElement
    expect(retained).toHaveFocus()
    // The retained text must not be selected, or the next keystroke would replace it.
    expect(retained.value).toBe('typed')
    expect(retained.selectionStart).toBe(retained.selectionEnd)

    // Close and wait full 200ms: child unmounts.
    await user.click(screen.getByRole('button', { name: 'Close dialog' }))
    await act(async () => {
      jest.advanceTimersByTime(200)
    })
    expect(onUnmount).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('exit-count')).not.toBeInTheDocument()

    // disableAnimation=true uses 0ms timeout instead of 200ms.
    onUnmount.mockClear()
    rerender(<ExitHarness key="no-anim" disableAnimation />)
    await user.click(screen.getByRole('button', { name: 'Open' }))
    expect(screen.getByRole('dialog', { name: 'Exit Modal' })).toHaveClass('transition-none')

    await user.click(screen.getByRole('button', { name: 'Close dialog' }))
    expect(screen.queryByRole('dialog', { name: 'Exit Modal' })).not.toBeInTheDocument()
    // The zero-delay teardown settles across a few microtask and timer turns;
    // 20ms is still far inside the legacy 200ms window.
    for (let turn = 0; turn < 20; turn += 1) {
      await act(async () => {
        await Promise.resolve()
        jest.advanceTimersByTime(1)
      })
    }
    expect(screen.queryByTestId('exit-count')).not.toBeInTheDocument()
    expect(onUnmount).toHaveBeenCalledTimes(1)
  })
})

describe('Drawer on ui-sdk Drawer', () => {
  it('supports physical left/right sides in LTR and RTL, size classes, footer, and scrollable body', async () => {
    const { rerender, unmount } = renderWithIntl(
      <Drawer
        isOpen
        onClose={jest.fn()}
        title={<span>Order Drawer</span>}
        size="lg"
        footer={<button type="button">Cancel Order</button>}
        className="custom-drawer"
      >
        <p>Drawer body</p>
      </Drawer>,
    )

    const dialog = screen.getByRole('dialog', { name: 'Order Drawer' })
    expect(dialog).toHaveAttribute('data-side', 'right')
    expect(dialog).toHaveClass('max-w-lg', 'bg-pp-surface', 'custom-drawer')
    expect(screen.getByText('Drawer body').parentElement).toHaveClass('flex-1', 'overflow-y-auto')
    expect(screen.getByRole('button', { name: 'Cancel Order' }).parentElement).toHaveClass(
      'flex-shrink-0',
      'border-t',
    )
    unmount()

    // Physical left remains left even in RTL.
    document.documentElement.dir = 'rtl'
    const leftView = renderWithIntl(
      <Drawer isOpen onClose={jest.fn()} title="RTL Left" position="left" size="xl">
        <p>Left RTL</p>
      </Drawer>,
    )
    const leftRtl = screen.getByRole('dialog', { name: 'RTL Left' })
    expect(leftRtl).toHaveAttribute('data-side', 'left')
    expect(leftRtl).toHaveClass('max-w-xl')
    leftView.unmount()

    // Physical right remains right even in RTL.
    const rightView = renderWithIntl(
      <Drawer isOpen onClose={jest.fn()} title="RTL Right" position="right" size="full">
        <p>Right RTL</p>
      </Drawer>,
    )
    const rightRtl = screen.getByRole('dialog', { name: 'RTL Right' })
    expect(rightRtl).toHaveAttribute('data-side', 'right')
    expect(rightRtl).toHaveClass('max-w-full')
    rightView.unmount()
    void rerender
  })

  it('closes via Close drawer button, backdrop, and Escape, restores opener focus, and keeps 200ms exit lifetime', async () => {
    jest.useFakeTimers({ doNotFake: ['performance'] })
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
    const onUnmount = jest.fn()
    const onCloseSpy = jest.fn()

    function DrawerHarness() {
      const [open, setOpen] = React.useState(false)
      const handleClose = () => {
        onCloseSpy()
        setOpen(false)
      }
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>
            Open Drawer
          </button>
          <Drawer isOpen={open} onClose={handleClose} title="Details">
            <StatefulChild label="drawer" onUnmount={onUnmount} />
          </Drawer>
        </div>
      )
    }

    renderWithIntl(<DrawerHarness />)
    const opener = screen.getByRole('button', { name: 'Open Drawer' })

    // Open and close via Close drawer button.
    await user.click(opener)
    const closeBtn = screen.getByRole('button', { name: 'Close drawer' })
    await act(async () => {
      await Promise.resolve()
    })
    expect(closeBtn).toHaveFocus()

    await user.click(closeBtn)
    expect(onCloseSpy).toHaveBeenCalledTimes(1)
    expect(opener).toHaveFocus()

    await act(async () => {
      jest.advanceTimersByTime(199)
    })
    expect(onUnmount).not.toHaveBeenCalled()
    await act(async () => {
      jest.advanceTimersByTime(1)
    })
    expect(onUnmount).toHaveBeenCalledTimes(1)

    // Open and close via backdrop.
    await user.click(opener)
    const backdrop = document.querySelector('[data-slot="drawer-backdrop"]') as HTMLElement
    await user.click(backdrop)
    expect(onCloseSpy).toHaveBeenCalledTimes(2)
    await act(async () => {
      jest.advanceTimersByTime(200)
    })

    // Open and close via Escape.
    await user.click(opener)
    await user.keyboard('{Escape}')
    expect(onCloseSpy).toHaveBeenCalledTimes(3)
    expect(opener).toHaveFocus()
  })

  it('stacks a sibling Modal over a Drawer (restaurant cancellation flow) and closes one layer per Escape', async () => {
    const user = userEvent.setup()
    const drawerClose = jest.fn()
    const modalClose = jest.fn()

    function DrawerWithModal() {
      const [drawerOpen, setDrawerOpen] = React.useState(false)
      const [modalOpen, setModalOpen] = React.useState(false)

      return (
        <div>
          <button type="button" onClick={() => setDrawerOpen(true)}>
            Inspect Order
          </button>
          <Drawer
            isOpen={drawerOpen}
            onClose={() => {
              drawerClose()
              setDrawerOpen(false)
            }}
            title="Order #100"
            footer={
              <button type="button" onClick={() => setModalOpen(true)}>
                Cancel Order
              </button>
            }
          >
            <p>Order items</p>
          </Drawer>
          <Modal
            isOpen={modalOpen}
            onClose={() => {
              modalClose()
              setModalOpen(false)
            }}
            title="Cancel Reason"
          >
            <input aria-label="Reason" autoFocus />
          </Modal>
        </div>
      )
    }

    renderWithIntl(<DrawerWithModal />)
    const opener = screen.getByRole('button', { name: 'Inspect Order' })
    await user.click(opener)

    const cancelOrderBtn = await screen.findByRole('button', { name: 'Cancel Order' })
    await user.click(cancelOrderBtn)
    const reasonInput = await screen.findByRole('textbox', { name: 'Reason' })
    await waitFor(() => {
      expect(reasonInput).toHaveFocus()
      expect(document.documentElement.style.overflow).toBe('hidden')
    })

    // First Escape closes only the cancellation Modal and returns focus to Cancel Order in Drawer.
    await user.keyboard('{Escape}')
    expect(modalClose).toHaveBeenCalledTimes(1)
    expect(drawerClose).not.toHaveBeenCalled()
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Cancel Reason' })).not.toBeInTheDocument()
      expect(cancelOrderBtn).toHaveFocus()
    })
    expect(document.documentElement.style.overflow).toBe('hidden')

    // Second Escape closes the Drawer, restores overflow, and returns focus to Inspect Order.
    await user.keyboard('{Escape}')
    expect(drawerClose).toHaveBeenCalledTimes(1)
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Order #100' })).not.toBeInTheDocument()
      expect(opener).toHaveFocus()
      expect(document.documentElement.style.overflow).toBe('')
    })
  })
})
