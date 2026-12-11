import * as React from 'react'
import { screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { Breadcrumb } from '@/components/ui/page-header'

describe('Breadcrumb touch target', () => {
  it('gives every breadcrumb link a 44x44 hit area below xl', () => {
    renderWithIntl(
      <Breadcrumb
        items={[
          { label: 'Dashboard', href: '/dashboard' },
          { label: 'Settings', href: '/settings' },
        ]}
      />,
    )

    const link = screen.getByRole('link', { name: 'Dashboard' })
    expect(link).toHaveClass(
      'max-xl:inline-flex',
      'max-xl:items-center',
      'max-xl:justify-center',
      'max-xl:min-h-[44px]',
      'max-xl:min-w-[44px]',
    )
  })

  it('leaves the current crumb, which is plain text, without a touch target', () => {
    renderWithIntl(
      <Breadcrumb
        items={[
          { label: 'Dashboard', href: '/dashboard' },
          { label: 'Settings' },
        ]}
      />,
    )

    const current = screen.getByText('Settings')
    expect(current.tagName).toBe('SPAN')
    expect(current).not.toHaveClass('max-xl:min-h-[44px]', 'max-xl:min-w-[44px]')
    expect(screen.queryByRole('link', { name: 'Settings' })).not.toBeInTheDocument()
  })

  it('lets the breadcrumb row wrap below xl', () => {
    renderWithIntl(<Breadcrumb items={[{ label: 'Dashboard', href: '/dashboard' }]} />)

    const nav = screen.getByRole('navigation', { name: 'Breadcrumb' })
    expect(nav).toHaveClass('max-xl:flex-wrap')
  })
})
