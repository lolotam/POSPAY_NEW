import * as React from 'react'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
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

import {
  AlertDialog,
  ConfirmDialog,
  DeleteDialog,
  Dialog,
  DialogContent,
  DialogFooter,
  FormDialog,
  type AlertDialogProps,
  type ConfirmDialogProps,
  type DeleteDialogProps,
  type DialogProps,
  type DialogVariant,
  type FormDialogProps,
} from '@/components/ui/dialog'
import {
  AlertDialog as BarrelAlertDialog,
  AlertModal as BarrelAlertModal,
  ConfirmDialog as BarrelConfirmDialog,
  ConfirmModal as BarrelConfirmModal,
  DeleteDialog as BarrelDeleteDialog,
  Dialog as BarrelDialog,
  DialogContent as BarrelDialogContent,
  DialogFooter as BarrelDialogFooter,
  FormDialog as BarrelFormDialog,
  Modal,
} from '@/components/ui'
import { ConfirmModal as AliasConfirmModal } from '@/components/ui/confirm-modal'
import { AlertModal as AliasAlertModal } from '@/components/ui/alert-modal'

function StatefulChild({ onUnmount }: { onUnmount: () => void }) {
  React.useEffect(() => {
    return () => {
      onUnmount()
    }
  }, [onUnmount])

  return <p>Mounted child</p>
}

beforeEach(() => {
  document.documentElement.style.overflow = ''
  document.body.style.overflow = ''
})

describe('dialog module exports, aliases, and layout helpers', () => {
  it('exports all dialog family components identically across direct, barrel, and compatibility entries', () => {
    expect(BarrelDialog).toBe(Dialog)
    expect(BarrelDialogContent).toBe(DialogContent)
    expect(BarrelDialogFooter).toBe(DialogFooter)
    expect(BarrelConfirmDialog).toBe(ConfirmDialog)
    expect(BarrelAlertDialog).toBe(AlertDialog)
    expect(BarrelFormDialog).toBe(FormDialog)
    expect(BarrelDeleteDialog).toBe(DeleteDialog)
    expect(BarrelConfirmModal).toBe(ConfirmDialog)
    expect(AliasConfirmModal).toBe(ConfirmDialog)
    expect(BarrelAlertModal).toBe(AlertDialog)
    expect(AliasAlertModal).toBe(AlertDialog)

    // Ensure public types compile with their expected shapes.
    const variant: DialogVariant = 'danger'
    const baseProps: DialogProps = { isOpen: false, onClose: jest.fn() }
    const confirmProps: ConfirmDialogProps = {
      isOpen: false,
      onClose: jest.fn(),
      onConfirm: jest.fn(),
      title: 'Confirm',
      message: 'Proceed?',
      variant,
    }
    const alertProps: AlertDialogProps = {
      isOpen: false,
      onClose: jest.fn(),
      title: 'Notice',
      message: 'Done',
    }
    const formProps: FormDialogProps = {
      isOpen: false,
      onClose: jest.fn(),
      onSubmit: jest.fn(),
      title: 'Edit',
      children: null,
    }
    const deleteProps: DeleteDialogProps = {
      isOpen: false,
      onClose: jest.fn(),
      onConfirm: jest.fn(),
    }
    expect([baseProps, confirmProps, alertProps, formProps, deleteProps]).toHaveLength(5)
  })

  it('renders DialogContent and DialogFooter with expected classes and custom className', () => {
    renderWithIntl(
      <>
        <DialogContent className="custom-content">
          <span>Body text</span>
        </DialogContent>
        <DialogFooter className="custom-footer">
          <button type="button">Done</button>
        </DialogFooter>
      </>,
    )

    expect(screen.getByText('Body text').parentElement).toHaveClass('px-4', 'py-3', 'custom-content')
    expect(screen.getByRole('button', { name: 'Done' }).parentElement).toHaveClass(
      'flex',
      'justify-end',
      'gap-2',
      'px-4',
      'py-3',
      'border-t',
      'rounded-b-lg',
      'custom-footer',
    )
  })
})

describe('base Dialog on ui-sdk Dialog', () => {
  it('resolves two titled dialogs independently with unique title/description IDs and dialog role', () => {
    renderWithIntl(
      <>
        <Dialog
          isOpen
          onClose={jest.fn()}
          title="First Dialog"
          description="First description"
        />
        <Dialog
          isOpen
          onClose={jest.fn()}
          title="Second Dialog"
          description="Second description"
        />
      </>,
    )

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()

    const first = screen.getByRole('dialog', { name: 'First Dialog' })
    const second = screen.getByRole('dialog', { name: 'Second Dialog' })

    expect(first).toHaveAccessibleDescription('First description')
    expect(second).toHaveAccessibleDescription('Second description')

    const firstTitleId = first.getAttribute('aria-labelledby')
    const secondTitleId = second.getAttribute('aria-labelledby')
    const firstDescId = first.getAttribute('aria-describedby')
    const secondDescId = second.getAttribute('aria-describedby')

    expect(firstTitleId).toBeTruthy()
    expect(secondTitleId).toBeTruthy()
    expect(firstTitleId).not.toBe(secondTitleId)
    expect(firstDescId).toBeTruthy()
    expect(secondDescId).toBeTruthy()
    expect(firstDescId).not.toBe(secondDescId)
  })

  it('shows description only when truthy and no children, hides header when title/X omitted, and keeps Tailwind surface', () => {
    const { rerender } = renderWithIntl(
      <Dialog
        isOpen
        onClose={jest.fn()}
        title="Surface"
        description="Visible description"
        size="lg"
        className="custom-dialog"
      />,
    )

    const dialog = screen.getByRole('dialog', { name: 'Surface' })
    expect(dialog).toHaveClass(
      'bg-white',
      'dark:bg-gray-800',
      'rounded',
      'shadow-xl',
      'max-w-lg',
      'custom-dialog',
    )
    expect(dialog).toHaveAccessibleDescription('Visible description')
    expect(screen.getByText('Visible description')).toBeInTheDocument()

    // With children present, description must not render and aria-describedby must not be set.
    rerender(
      <Dialog
        isOpen
        onClose={jest.fn()}
        title="Surface"
        description="Hidden when children exist"
        showCloseButton={false}
      >
        <p>Child body</p>
      </Dialog>,
    )
    expect(screen.queryByText('Hidden when children exist')).not.toBeInTheDocument()
    expect(screen.getByText('Child body')).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'Surface' })).not.toHaveAttribute('aria-describedby')
    expect(screen.queryByRole('button', { name: 'Close dialog' })).not.toBeInTheDocument()

    // Omitting title and showCloseButton omits the header container.
    rerender(
      <Dialog isOpen onClose={jest.fn()} showCloseButton={false}>
        <p>Headerless body</p>
      </Dialog>,
    )
    const headerless = screen.getByRole('dialog')
    expect(headerless.querySelector('.border-b')).toBeNull()
  })

  it('respects closeOnBackdrop and closeOnEscape defaults and overrides, ignores drags, and tears down children immediately', async () => {
    const user = userEvent.setup()
    const onClose = jest.fn()
    const onUnmount = jest.fn()

    const { rerender } = renderWithIntl(
      <Dialog isOpen onClose={onClose} title="Dismissal">
        <StatefulChild onUnmount={onUnmount} />
      </Dialog>,
    )

    // Defaults: Escape and backdrop both close.
    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(1)

    const backdrop = document.querySelector('[data-slot="dialog-backdrop"]') as HTMLElement
    // Drag from inside dialog to backdrop must not close.
    const bodyText = screen.getByText('Mounted child')
    fireEvent.pointerDown(bodyText, { button: 0, pointerType: 'mouse' })
    fireEvent.pointerUp(backdrop, { button: 0, pointerType: 'mouse' })
    expect(onClose).toHaveBeenCalledTimes(1)

    await user.click(backdrop)
    expect(onClose).toHaveBeenCalledTimes(2)

    // closeOnBackdrop=false refuses backdrop while Escape still closes.
    rerender(
      <Dialog isOpen onClose={onClose} title="Dismissal" closeOnBackdrop={false} closeOnEscape>
        <StatefulChild onUnmount={onUnmount} />
      </Dialog>,
    )
    await user.click(backdrop)
    expect(onClose).toHaveBeenCalledTimes(2)
    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(3)

    // closeOnEscape=false refuses Escape while backdrop still closes.
    rerender(
      <Dialog isOpen onClose={onClose} title="Dismissal" closeOnBackdrop closeOnEscape={false}>
        <StatefulChild onUnmount={onUnmount} />
      </Dialog>,
    )
    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(3)
    await user.click(backdrop)
    expect(onClose).toHaveBeenCalledTimes(4)

    // Controlled parent leaving isOpen=true keeps dialog open.
    expect(screen.getByRole('dialog', { name: 'Dismissal' })).toBeInTheDocument()
    expect(onUnmount).not.toHaveBeenCalled()

    // Setting isOpen=false tears down children immediately (no exit timer).
    rerender(
      <Dialog isOpen={false} onClose={onClose} title="Dismissal">
        <StatefulChild onUnmount={onUnmount} />
      </Dialog>,
    )
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(onUnmount).toHaveBeenCalledTimes(1)
  })

  it('focuses first enabled control, traps Tab, and restores focus to opener on close', async () => {
    const user = userEvent.setup()

    function BaseHarness() {
      const [open, setOpen] = React.useState(false)
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>
            Open Base
          </button>
          <Dialog
            isOpen={open}
            onClose={() => setOpen(false)}
            title="Base Focus"
            showCloseButton={false}
          >
            <DialogContent>
              <button type="button" disabled>
                Disabled First
              </button>
              <button type="button">First Enabled</button>
              <button type="button">Second Enabled</button>
            </DialogContent>
          </Dialog>
        </div>
      )
    }

    renderWithIntl(<BaseHarness />)
    const opener = screen.getByRole('button', { name: 'Open Base' })
    await user.click(opener)

    const firstEnabled = await screen.findByRole('button', { name: 'First Enabled' })
    const secondEnabled = screen.getByRole('button', { name: 'Second Enabled' })
    await waitFor(() => expect(firstEnabled).toHaveFocus())

    await user.tab()
    expect(secondEnabled).toHaveFocus()
    await user.tab()
    expect(firstEnabled).toHaveFocus()

    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(opener).toHaveFocus()
    })
  })
})

describe('ConfirmDialog, ConfirmModal, and DeleteDialog', () => {
  it('renders regular dialog role, focuses Cancel first, supports custom icon/labels/variants, and calls onConfirm only', async () => {
    const user = userEvent.setup()
    const onClose = jest.fn()
    let resolveAsync!: () => void
    const asyncConfirm = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveAsync = resolve
        }),
    )

    function ConfirmHarness() {
      const [open, setOpen] = React.useState(false)
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>
            Trigger Confirm
          </button>
          <BarrelConfirmModal
            isOpen={open}
            onClose={() => {
              onClose()
              setOpen(false)
            }}
            onConfirm={asyncConfirm}
            title="Publish Changes"
            message="Are you sure you want to publish?"
            confirmText="Publish"
            cancelText="Back"
            variant="success"
            icon={<span data-testid="custom-icon">!</span>}
          />
        </div>
      )
    }

    renderWithIntl(<ConfirmHarness />)
    const opener = screen.getByRole('button', { name: 'Trigger Confirm' })
    await user.click(opener)

    const dialog = screen.getByRole('dialog', { name: 'Publish Changes' })
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(dialog).toHaveAccessibleDescription('Are you sure you want to publish?')
    expect(within(dialog).getByTestId('custom-icon')).toBeInTheDocument()

    const cancelBtn = within(dialog).getByRole('button', { name: 'Back' })
    const confirmBtn = within(dialog).getByRole('button', { name: 'Publish' })
    expect(cancelBtn).toHaveAttribute('type', 'button')
    expect(confirmBtn).toHaveAttribute('type', 'button')
    expect(confirmBtn).toHaveClass('bg-green-600')

    // Safe Cancel focus on open.
    await waitFor(() => expect(cancelBtn).toHaveFocus())

    // Confirming calls onConfirm only and leaves dialog open after async action settles.
    await user.click(confirmBtn)
    expect(asyncConfirm).toHaveBeenCalledTimes(1)
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog', { name: 'Publish Changes' })).toBeInTheDocument()

    resolveAsync()
    await Promise.resolve()
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog', { name: 'Publish Changes' })).toBeInTheDocument()

    // Clicking Cancel closes and restores focus to opener.
    await user.click(cancelBtn)
    expect(onClose).toHaveBeenCalledTimes(1)
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(opener).toHaveFocus()
    })
  })

  it('locks buttons, header X, Escape, and backdrop when processing alone, loading alone, or both', async () => {
    const user = userEvent.setup()
    const onClose = jest.fn()
    const onConfirm = jest.fn()

    const cases: Array<{ processing?: boolean; loading?: boolean }> = [
      { processing: true, loading: false },
      { processing: false, loading: true },
      { processing: true, loading: true },
    ]

    const { rerender } = renderWithIntl(
      <AliasConfirmModal
        isOpen
        onClose={onClose}
        onConfirm={onConfirm}
        title="Busy Confirm"
        message="Working..."
        processing={false}
        loading={false}
      />,
    )

    for (const flags of cases) {
      onClose.mockClear()
      onConfirm.mockClear()
      rerender(
        <AliasConfirmModal
          isOpen
          onClose={onClose}
          onConfirm={onConfirm}
          title="Busy Confirm"
          message="Working..."
          {...flags}
        />,
      )

      const cancelBtn = screen.getByRole('button', { name: 'Cancel' })
      const confirmBtn = screen.getByRole('button', { name: 'Processing...' })
      expect(cancelBtn).toBeDisabled()
      expect(confirmBtn).toBeDisabled()

      await user.click(confirmBtn)
      await user.click(cancelBtn)
      await user.click(screen.getByRole('button', { name: 'Close dialog' }))
      await user.keyboard('{Escape}')
      const backdrop = document.querySelector('[data-slot="dialog-backdrop"]') as HTMLElement
      await user.click(backdrop)

      expect(onConfirm).not.toHaveBeenCalled()
      expect(onClose).not.toHaveBeenCalled()
      expect(screen.getByRole('dialog', { name: 'Busy Confirm' })).toBeInTheDocument()
    }
  })

  it('renders DeleteDialog with both named and unnamed verbatim messages and danger styling', async () => {
    const user = userEvent.setup()
    const onConfirm = jest.fn()
    const onClose = jest.fn()

    const { rerender } = renderWithIntl(
      <DeleteDialog isOpen onClose={onClose} onConfirm={onConfirm} />,
    )

    const unnamedDialog = screen.getByRole('dialog', { name: 'Delete Item' })
    expect(unnamedDialog).toHaveAccessibleDescription(
      'Are you sure you want to delete this item? This action cannot be undone.',
    )
    const deleteBtn = within(unnamedDialog).getByRole('button', { name: 'Delete' })
    expect(deleteBtn).toHaveClass('bg-red-600')

    await user.click(deleteBtn)
    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(onClose).not.toHaveBeenCalled()

    rerender(
      <DeleteDialog
        isOpen
        onClose={onClose}
        onConfirm={onConfirm}
        title="Delete Invoice"
        itemName="INV-001"
      />,
    )

    const namedDialog = screen.getByRole('dialog', { name: 'Delete Invoice' })
    expect(namedDialog).toHaveAccessibleDescription(
      'Are you sure you want to delete "INV-001"? This action cannot be undone.',
    )
  })
})

describe('AlertDialog and AlertModal', () => {
  it('acknowledges once per OK, X, Escape, and backdrop and maps error/success/warning/info variants', async () => {
    const user = userEvent.setup()
    const onClose = jest.fn()

    const { rerender } = renderWithIntl(
      <AliasAlertModal
        isOpen
        onClose={onClose}
        title="Payment Error"
        message="Card was declined."
        variant="error"
        buttonText="Got it"
      />,
    )

    const dialog = screen.getByRole('dialog', { name: 'Payment Error' })
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(dialog).toHaveAccessibleDescription('Card was declined.')

    const okBtn = within(dialog).getByRole('button', { name: 'Got it' })
    expect(okBtn).toHaveAttribute('type', 'button')
    expect(okBtn).toHaveClass('bg-red-600')

    await user.click(okBtn)
    expect(onClose).toHaveBeenCalledTimes(1)

    await user.click(within(dialog).getByRole('button', { name: 'Close dialog' }))
    expect(onClose).toHaveBeenCalledTimes(2)

    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(3)

    const backdrop = document.querySelector('[data-slot="dialog-backdrop"]') as HTMLElement
    await user.click(backdrop)
    expect(onClose).toHaveBeenCalledTimes(4)

    rerender(
      <BarrelAlertModal
        isOpen
        onClose={onClose}
        title="Saved"
        message="Record saved."
        variant="success"
      />,
    )
    expect(screen.getByRole('button', { name: 'OK' })).toHaveClass('bg-green-600')

    rerender(
      <AlertDialog
        isOpen
        onClose={onClose}
        title="Careful"
        message="Check quantities."
        variant="warning"
      />,
    )
    expect(screen.getByRole('button', { name: 'OK' })).toHaveClass('bg-yellow-600')

    rerender(
      <AlertDialog
        isOpen
        onClose={onClose}
        title="Heads up"
        message="Sync queued."
        variant="info"
      />,
    )
    expect(screen.getByRole('button', { name: 'OK' })).toHaveClass('bg-blue-600')
  })
})

describe('FormDialog', () => {
  it('submits via click and Enter with prevented original event, preserves caller-owned close, and handles disabled/busy/hidden footer', async () => {
    const user = userEvent.setup()
    const onClose = jest.fn()
    let capturedDefaultPrevented = false
    let capturedTarget: EventTarget | null = null
    const onSubmit = jest.fn((e: React.FormEvent) => {
      capturedDefaultPrevented = e.defaultPrevented
      capturedTarget = e.target
    })

    const { rerender } = renderWithIntl(
      <FormDialog
        isOpen
        onClose={onClose}
        onSubmit={onSubmit}
        title="Create Customer"
      >
        <input aria-label="Customer Name" defaultValue="Acme" />
      </FormDialog>,
    )

    const dialog = screen.getByRole('dialog', { name: 'Create Customer' })
    expect(dialog).toHaveClass('max-w-lg')
    const form = dialog.querySelector('form')
    expect(form).not.toBeNull()

    const submitBtn = within(dialog).getByRole('button', { name: 'Save' })
    const cancelBtn = within(dialog).getByRole('button', { name: 'Cancel' })
    expect(submitBtn).toHaveAttribute('type', 'submit')
    expect(cancelBtn).toHaveAttribute('type', 'button')

    // Click submit -> calls onSubmit with prevented original event, does not auto-close.
    await user.click(submitBtn)
    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(capturedDefaultPrevented).toBe(true)
    expect(capturedTarget).toBe(form)
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog', { name: 'Create Customer' })).toBeInTheDocument()

    // Pressing Enter inside the form input submits the form.
    const input = within(dialog).getByRole('textbox', { name: 'Customer Name' })
    await user.click(input)
    await user.keyboard('{Enter}')
    expect(onSubmit).toHaveBeenCalledTimes(2)
    expect(onClose).not.toHaveBeenCalled()

    // submitDisabled disables only Submit; Cancel and X still request onClose.
    rerender(
      <FormDialog
        isOpen
        onClose={onClose}
        onSubmit={onSubmit}
        title="Create Customer"
        submitDisabled
      >
        <input aria-label="Customer Name" defaultValue="Acme" />
      </FormDialog>,
    )
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledTimes(1)

    // processing disables Cancel and Submit, shows "Saving...", and blocks X/Escape/backdrop.
    onClose.mockClear()
    onSubmit.mockClear()
    rerender(
      <FormDialog
        isOpen
        onClose={onClose}
        onSubmit={onSubmit}
        title="Create Customer"
        processing
      >
        <input aria-label="Customer Name" defaultValue="Acme" />
      </FormDialog>,
    )
    const savingBtn = screen.getByRole('button', { name: 'Saving...' })
    expect(savingBtn).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Close dialog' }))
    await user.keyboard('{Escape}')
    const backdrop = document.querySelector('[data-slot="dialog-backdrop"]') as HTMLElement
    await user.click(backdrop)
    expect(onClose).not.toHaveBeenCalled()
    expect(onSubmit).not.toHaveBeenCalled()

    // showFooter=false hides built-in footer while keeping custom children inside <form>.
    rerender(
      <FormDialog
        isOpen
        onClose={onClose}
        onSubmit={onSubmit}
        title="Custom Footer Form"
        showFooter={false}
      >
        <button type="submit">Custom Submit</button>
      </FormDialog>,
    )
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Custom Submit' }))
    expect(onSubmit).toHaveBeenCalledTimes(1)
  })
})

describe('ConfirmDialog stacked as a sibling over Modal', () => {
  it('closes only ConfirmDialog on Escape, returns focus to Modal button, and keeps Modal open when ConfirmDialog is busy', async () => {
    const user = userEvent.setup()
    const modalCloseSpy = jest.fn()
    const confirmCloseSpy = jest.fn()

    function ModalWithSiblingConfirm({ busyConfirm }: { busyConfirm: boolean }) {
      const [modalOpen, setModalOpen] = React.useState(false)
      const [confirmOpen, setConfirmOpen] = React.useState(false)

      return (
        <div>
          <button type="button" onClick={() => setModalOpen(true)}>
            Open Transfer Modal
          </button>
          <Modal
            isOpen={modalOpen}
            onClose={() => {
              modalCloseSpy()
              setModalOpen(false)
            }}
            title="Stock Transfer"
          >
            <button type="button" onClick={() => setConfirmOpen(true)}>
              Cancel Transfer
            </button>
          </Modal>
          <ConfirmDialog
            isOpen={confirmOpen}
            onClose={() => {
              confirmCloseSpy()
              if (!busyConfirm) {
                setConfirmOpen(false)
              }
            }}
            onConfirm={jest.fn()}
            title="Discard Transfer?"
            message="Unsaved items will be lost."
            processing={busyConfirm}
          />
        </div>
      )
    }

    const { rerender } = renderWithIntl(<ModalWithSiblingConfirm busyConfirm={false} />)
    const modalOpener = screen.getByRole('button', { name: 'Open Transfer Modal' })
    await user.click(modalOpener)

    const transferBtn = await screen.findByRole('button', { name: 'Cancel Transfer' })
    await user.click(transferBtn)

    const confirmDialog = await screen.findByRole('dialog', { name: 'Discard Transfer?' })
    const cancelConfirmBtn = within(confirmDialog).getByRole('button', { name: 'Cancel' })
    await waitFor(() => expect(cancelConfirmBtn).toHaveFocus())

    // First Escape closes only the sibling ConfirmDialog and returns focus to the button inside Modal.
    await user.keyboard('{Escape}')
    expect(confirmCloseSpy).toHaveBeenCalledTimes(1)
    expect(modalCloseSpy).not.toHaveBeenCalled()
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Discard Transfer?' })).not.toBeInTheDocument()
      expect(transferBtn).toHaveFocus()
    })
    expect(screen.getByRole('dialog', { name: 'Stock Transfer' })).toBeInTheDocument()

    // Second Escape closes the Modal and returns focus to its opener.
    await user.keyboard('{Escape}')
    expect(modalCloseSpy).toHaveBeenCalledTimes(1)
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Stock Transfer' })).not.toBeInTheDocument()
      expect(modalOpener).toHaveFocus()
    })

    // Busy ConfirmDialog over Modal refuses Escape and keeps BOTH overlays open.
    modalCloseSpy.mockClear()
    confirmCloseSpy.mockClear()
    rerender(<ModalWithSiblingConfirm key="busy" busyConfirm={true} />)
    await user.click(screen.getByRole('button', { name: 'Open Transfer Modal' }))
    await user.click(await screen.findByRole('button', { name: 'Cancel Transfer' }))
    expect(await screen.findByRole('dialog', { name: 'Discard Transfer?' })).toBeInTheDocument()

    await user.keyboard('{Escape}')
    expect(confirmCloseSpy).not.toHaveBeenCalled()
    expect(modalCloseSpy).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog', { name: 'Discard Transfer?' })).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'Stock Transfer' })).toBeInTheDocument()
  })
})
