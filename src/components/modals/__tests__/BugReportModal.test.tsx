/**
 * The report of a bug.
 *
 * The severity cards sit in a grid: at the width of a tablet the caption and
 * the description of a card stay inside the cell of the card, and the card
 * keeps a 44px touch target.
 */

import { screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { BugReportModal } from '@/components/modals/BugReportModal'

jest.mock('@/components/ui/toast', () => ({
  toast: { success: jest.fn(), error: jest.fn() },
}))

// jsdom lacks Web Animations API, CSS.supports, ResizeObserver, paint entries, and element geometry.
beforeAll(() => {
  Element.prototype.getAnimations = () => []
  Element.prototype.scrollIntoView = jest.fn()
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

describe('BugReportModal severity cards', () => {
  it('keeps the caption and the description of a card inside its cell', async () => {
    renderWithIntl(<BugReportModal isOpen onClose={jest.fn()} />, { locale: 'en' })

    const medium = await screen.findByRole('button', { name: /Medium/ })

    // The card is a column that wraps: the caption and the description never
    // push the card out of the cell of the grid.
    expect(medium).toHaveClass(
      'flex-col',
      'whitespace-normal',
      'h-auto',
      'items-start',
      'text-start',
      'min-w-0',
    )

    // The touch target stays 44px tall on the phone and the tablet.
    expect(medium).toHaveClass('min-h-[44px]')

    // The caption and the description stack inside the card in a column that
    // wraps: the content never pushes the card out of the cell of the grid.
    const stack = medium.querySelector('span.flex-col')
    expect(stack).toHaveClass('flex-col', 'min-w-0', 'whitespace-normal')
  })
})
