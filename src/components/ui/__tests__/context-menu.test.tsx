import * as React from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

beforeAll(() => {
  Element.prototype.getAnimations = () => []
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

import { ContextMenu, type ContextMenuItem } from '@/components/ui/context-menu'

describe('ContextMenu on ui-sdk Menu', () => {
  afterEach(() => {
    jest.useRealTimers()
  })

  it('renders nothing when position is null', () => {
    render(<ContextMenu items={[]} position={null} onClose={jest.fn()} />)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('renders items, icons, shortcuts, dividers, danger, and disabled states', () => {
    const items: ContextMenuItem[] = [
      { label: 'Rename', onClick: jest.fn(), shortcut: 'F2', icon: <span>I</span> },
      { label: 'Locked', onClick: jest.fn(), disabled: true },
      { label: 'Delete', onClick: jest.fn(), danger: true, divider: true },
    ]

    render(<ContextMenu items={items} position={{ x: 120, y: 150 }} onClose={jest.fn()} />)

    const menu = screen.getByRole('menu')
    expect(menu).toBeInTheDocument()
    expect(screen.getByRole('separator')).toBeInTheDocument()
    expect(screen.getByText('F2')).toBeInTheDocument()

    const lockedItem = screen.getByRole('menuitem', { name: 'Locked' })
    expect(lockedItem).toHaveAttribute('aria-disabled', 'true')

    const deleteItem = screen.getByRole('menuitem', { name: 'Delete' })
    expect(deleteItem).toHaveAttribute('data-destructive')
    expect(deleteItem).toHaveClass('text-pp-danger')
  })

  it('calls item.onClick() then onClose() once for enabled items and ignores disabled items', async () => {
    const user = userEvent.setup()
    const calls: string[] = []
    const onRename = jest.fn(() => calls.push('action'))
    const onDisabled = jest.fn(() => calls.push('disabled'))
    const onClose = jest.fn(() => calls.push('close'))

    const items: ContextMenuItem[] = [
      { label: 'Rename', onClick: onRename },
      { label: 'Disabled', onClick: onDisabled, disabled: true },
    ]

    render(<ContextMenu items={items} position={{ x: 50, y: 60 }} onClose={onClose} />)

    await user.click(screen.getByRole('menuitem', { name: 'Disabled' }))
    expect(onDisabled).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()

    await user.click(screen.getByRole('menuitem', { name: 'Rename' }))
    expect(onRename).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(calls).toEqual(['action', 'close'])
  })

  it('dismisses on Escape, scroll, and resize once each', async () => {
    const onClose = jest.fn()
    const items: ContextMenuItem[] = [{ label: 'Open', onClick: jest.fn() }]

    const { rerender } = render(
      <ContextMenu items={items} position={{ x: 20, y: 30 }} onClose={onClose} />,
    )

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)

    rerender(<ContextMenu items={items} position={{ x: 25, y: 35 }} onClose={onClose} />)
    fireEvent(window, new Event('scroll'))
    expect(onClose).toHaveBeenCalledTimes(2)

    rerender(<ContextMenu items={items} position={{ x: 30, y: 40 }} onClose={onClose} />)
    fireEvent(window, new Event('resize'))
    expect(onClose).toHaveBeenCalledTimes(3)
  })

  it('dismisses on outside press once and still delivers click to outside target', async () => {
    const user = userEvent.setup()
    const onClose = jest.fn()
    const onOutsideClick = jest.fn()
    const items: ContextMenuItem[] = [{ label: 'Open', onClick: jest.fn() }]

    render(
      <div>
        <button type="button" onClick={onOutsideClick}>
          Outside Target
        </button>
        <ContextMenu items={items} position={{ x: 20, y: 30 }} onClose={onClose} />
      </div>,
    )

    await user.click(screen.getByRole('button', { name: 'Outside Target' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onOutsideClick).toHaveBeenCalledTimes(1)
  })

  it('anchors near point and clamps away from viewport edges', () => {
    const origWidth = Object.getOwnPropertyDescriptor(document.documentElement, 'clientWidth')
    const origHeight = Object.getOwnPropertyDescriptor(document.documentElement, 'clientHeight')
    Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: 800 })
    Object.defineProperty(document.documentElement, 'clientHeight', { configurable: true, value: 600 })

    const origOffsetW = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth')
    const origOffsetH = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, value: 220 })
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, value: 120 })

    try {
      render(
        <ContextMenu
          items={[{ label: 'Action', onClick: jest.fn() }]}
          position={{ x: 780, y: 580 }}
          onClose={jest.fn()}
        />,
      )
      const menu = screen.getByRole('menu')
      expect(parseFloat(menu.style.left)).toBeLessThanOrEqual(800 - 220 - 8)
      expect(parseFloat(menu.style.top)).toBeLessThanOrEqual(600 - 120 - 8)
    } finally {
      if (origWidth) Object.defineProperty(document.documentElement, 'clientWidth', origWidth)
      if (origHeight) Object.defineProperty(document.documentElement, 'clientHeight', origHeight)
      if (origOffsetW) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', origOffsetW)
      if (origOffsetH) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', origOffsetH)
    }
  })

  it('supports legacy mousedown outside dismissal after mount tick', () => {
    jest.useFakeTimers()
    const onClose = jest.fn()
    render(
      <ContextMenu
        items={[{ label: 'Open', onClick: jest.fn() }]}
        position={{ x: 20, y: 30 }}
        onClose={onClose}
      />,
    )

    act(() => {
      jest.runOnlyPendingTimers()
    })
    fireEvent.mouseDown(document.body)
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
