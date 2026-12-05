import * as React from 'react'
import { cleanup, screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'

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

jest.mock('@/lib/workspace/shortcut-catalog', () => ({
  buildShortcutCatalog: () => [],
  toRelativeHref: (href: string) => href,
}))

import { ShortcutPickerModal } from '@/components/workspace/ShortcutPickerModal'

describe('ShortcutPickerModal Arabic i18n', () => {
  afterEach(() => {
    cleanup()
  })

  it('renders Arabic labels when locale is ar', () => {
    renderWithIntl(
      <ShortcutPickerModal
        isOpen
        onClose={jest.fn()}
        onSave={jest.fn()}
        currentShortcuts={[]}
      />,
      { locale: 'ar' },
    )

    expect(screen.getByText('إضافة اختصارات')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'حفظ الاختصارات' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'إلغاء' })).toBeInTheDocument()

    expect(screen.queryByText('Add Shortcuts')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save Shortcuts' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument()
  })
})
