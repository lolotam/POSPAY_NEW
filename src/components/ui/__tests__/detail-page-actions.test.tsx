import * as React from 'react'
import vm from 'vm'
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'

beforeAll(() => {
  Element.prototype.getAnimations = () => []
  HTMLElement.prototype.checkVisibility = function checkVisibility() {
    if (this.closest('[hidden]')) return false
    const style = getComputedStyle(this)
    return style.display !== 'none' && style.visibility !== 'hidden'
  }
  global.CSS = { ...(global.CSS || {}), supports: () => false } as typeof CSS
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

import { DetailPageActions, type ActionConfig } from '@/components/ui/detail-page-actions'

afterEach(() => {
  cleanup()
  jest.restoreAllMocks()
})

describe('DetailPageActions', () => {
  it('renders nothing when there are no actions', () => {
    const { container } = renderWithIntl(<DetailPageActions actions={[]} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('renders nothing when every action is hidden', () => {
    const onClick = jest.fn()
    const { container } = renderWithIntl(
      <DetailPageActions
        actions={[
          { key: 'a', label: 'A', onClick, hidden: true },
          { key: 'b', label: 'B', onClick, hidden: true },
        ]}
      />,
    )
    expect(container).toBeEmptyDOMElement()
    expect(onClick).not.toHaveBeenCalled()
  })

  it('keeps source order inside the start group and the default end group', () => {
    const onClick = jest.fn()
    const actions: ActionConfig[] = [
      { key: 'r1', label: 'Right One', onClick },
      { key: 'l1', label: 'Left One', onClick, position: 'left' },
      { key: 'r2', label: 'Right Two', onClick },
      { key: 'l2', label: 'Left Two', onClick, position: 'left' },
    ]
    renderWithIntl(<DetailPageActions actions={actions} />)

    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Left One',
      'Left Two',
      'Right One',
      'Right Two',
    ])
  })

  it('renders all six variants and defaults to outline', () => {
    const onClick = jest.fn()
    const variants = ['primary', 'success', 'warning', 'danger', 'outline', 'ghost'] as const
    renderWithIntl(
      <DetailPageActions
        actions={[
          ...variants.map((variant) => ({ key: variant, label: variant, onClick, variant })),
          { key: 'default', label: 'default', onClick },
        ]}
      />,
    )

    for (const variant of variants) {
      expect(screen.getByRole('button', { name: variant })).toBeInTheDocument()
    }
    expect(screen.getByRole('button', { name: 'default' }).className).toBe(
      screen.getByRole('button', { name: 'outline' }).className,
    )
  })

  it('applies custom classes and honours disabled, loading and icon suppression', () => {
    const onClick = jest.fn()
    renderWithIntl(
      <DetailPageActions
        actions={[
          { key: 'a', label: 'With icon', onClick, icon: <span data-testid="icon" /> },
          {
            key: 'b',
            label: 'Loading',
            onClick,
            loading: true,
            icon: <span data-testid="loading-icon" />,
          },
          { key: 'c', label: 'Disabled', onClick, disabled: true },
          { key: 'd', label: 'Custom', onClick, className: 'my-custom' },
        ]}
      />,
    )

    expect(screen.getByTestId('icon')).toBeInTheDocument()
    expect(screen.queryByTestId('loading-icon')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Loading' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Disabled' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Custom' })).toHaveClass('my-custom')
  })

  it('calls a direct action once with zero arguments', async () => {
    const user = userEvent.setup({ delay: null })
    const onClick = jest.fn()
    renderWithIntl(<DetailPageActions actions={[{ key: 'a', label: 'Go', onClick }]} />)

    await user.click(screen.getByRole('button', { name: 'Go' }))
    expect(onClick.mock.calls).toEqual([[]])
  })

  it('shows the default confirmation copy and cancels without calling the action', async () => {
    const user = userEvent.setup({ delay: null })
    const onClick = jest.fn()
    renderWithIntl(
      <DetailPageActions
        actions={[
          {
            key: 'del',
            label: 'Delete',
            onClick,
            confirmation: { title: 'Delete it?', message: 'This cannot be undone.' },
          },
        ]}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Delete' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Delete it?')).toBeInTheDocument()
    expect(within(dialog).getByText('This cannot be undone.')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Delete' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(onClick).not.toHaveBeenCalled()
  })

  it('shows the custom confirmation copy', async () => {
    const user = userEvent.setup({ delay: null })
    const onClick = jest.fn()
    renderWithIntl(
      <DetailPageActions
        actions={[
          {
            key: 'del',
            label: 'Delete',
            onClick,
            confirmation: {
              title: 'Remove row?',
              message: 'It stays in the audit trail.',
              confirmText: 'Yes, remove',
              cancelText: 'Keep it',
            },
          },
        ]}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Delete' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Remove row?')).toBeInTheDocument()
    expect(within(dialog).getByText('It stays in the audit trail.')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Yes, remove' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Keep it' })).toBeInTheDocument()
  })

  it('confirms once, stays open while pending, guards dismissal and closes after resolution', async () => {
    const user = userEvent.setup({ delay: null })
    let resolveAction!: () => void
    const onClick = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveAction = resolve
        }),
    )
    renderWithIntl(
      <DetailPageActions
        actions={[
          {
            key: 'del',
            label: 'Delete',
            onClick,
            confirmation: { title: 'Delete it?', message: 'This cannot be undone.' },
          },
        ]}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Delete' }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))

    expect(onClick.mock.calls).toEqual([[]])
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Processing...' })).toBeDisabled()

    await user.keyboard('{Escape}')
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    await act(async () => {
      resolveAction()
    })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('closes the confirmation when a confirmed action rejects', async () => {
    const user = userEvent.setup({ delay: null })
    // Jest's sandbox `process` is a deep copy that never receives Node's
    // unhandledRejection, so the listener has to go on the host process.
    const hostProcess = vm.runInThisContext('process') as NodeJS.Process
    const onUnhandled = (reason: unknown, p: Promise<unknown>) => {
      // Only the expected rejection is swallowed; any other one still fails the test.
      if (!(reason instanceof Error && reason.message === 'action failed')) return
      p.catch(() => {})
    }
    hostProcess.on('unhandledRejection', onUnhandled)

    try {
      const onClick = jest.fn(() => Promise.reject(new Error('action failed')))
      renderWithIntl(
        <DetailPageActions
          actions={[
            {
              key: 'del',
              label: 'Delete',
              onClick,
              confirmation: { title: 'Delete it?', message: 'This cannot be undone.' },
            },
          ]}
        />,
      )

      await user.click(screen.getByRole('button', { name: 'Delete' }))
      const dialog = await screen.findByRole('dialog')
      await user.click(within(dialog).getByRole('button', { name: 'Delete' }))

      await new Promise((r) => setTimeout(r, 0))

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(onClick.mock.calls).toEqual([[]])
    } finally {
      hostProcess.off('unhandledRejection', onUnhandled)
    }
  })

  it('closes the confirmation once the action settles', async () => {
    const user = userEvent.setup({ delay: null })
    const onClick = jest.fn(() => Promise.resolve())
    renderWithIntl(
      <DetailPageActions
        actions={[
          {
            key: 'del',
            label: 'Delete',
            onClick,
            confirmation: { title: 'Delete it?', message: 'This cannot be undone.' },
          },
        ]}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Delete' }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(onClick.mock.calls).toEqual([[]])
  })
})
