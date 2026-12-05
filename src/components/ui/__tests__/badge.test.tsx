import * as React from 'react'
import { cleanup, screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { StatusBadge } from '@/components/ui/badge'

afterEach(() => {
  cleanup()
})

describe('StatusBadge', () => {
  it('renders free-form values including Object.prototype keys like "constructor" without crashing', () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const { unmount } = renderWithIntl(<StatusBadge status="constructor" />)
      expect(screen.getByText('Constructor')).toBeInTheDocument()
      unmount()

      renderWithIntl(<StatusBadge status="constructor" />, { locale: 'ar' })
      expect(screen.getByText('Constructor')).toBeInTheDocument()
      expect(consoleError).not.toHaveBeenCalled()
    } finally {
      consoleError.mockRestore()
    }
  })

  it('preserves English fallbackStatus casing for "in progress" and translates mapped statuses in Arabic', () => {
    const { unmount } = renderWithIntl(<StatusBadge status="in progress" />)
    expect(screen.getByText('In progress')).toBeInTheDocument()
    unmount()

    const { unmount: unmountEnSnake } = renderWithIntl(<StatusBadge status="in_progress" />)
    expect(screen.getByText('In Progress')).toBeInTheDocument()
    unmountEnSnake()

    renderWithIntl(<StatusBadge status="in progress" />, { locale: 'ar' })
    expect(screen.getByText('قيد التنفيذ')).toBeInTheDocument()
  })
})
