import * as React from 'react'
import { render, screen } from '@testing-library/react'
import DefaultLogo, { Logo } from '@/components/ui/logo'

describe('Logo', () => {
  it('exports Logo identically as named and default export', () => {
    expect(DefaultLogo).toBe(Logo)
  })

  it('renders icon-only variant by default with SVG dimensions and className', () => {
    const { container } = render(<Logo size={48} className="custom-logo" />)
    const wrapper = container.firstElementChild as HTMLElement
    expect(wrapper).toHaveClass('custom-logo')

    const svg = container.querySelector('svg')
    expect(svg).toBeInTheDocument()
    expect(svg).toHaveAttribute('width', '48')
    expect(svg).toHaveAttribute('height', '48')
    expect(svg).toHaveAttribute('aria-hidden', 'true')
    expect(screen.queryByText('Retail Smart ERP')).toBeNull()
  })

  it('renders full variant with wordmark, subtitle, and size thresholds using pp classes', () => {
    const { rerender } = render(
      <Logo variant="full" size={24} subtitle="POS" />,
    )

    const titleSm = screen.getByText('Retail Smart ERP')
    const subSm = screen.getByText('POS')
    expect(titleSm).toHaveClass('text-pp-sm', 'text-pp-fg')
    expect(subSm).toHaveClass('text-pp-xs', 'text-pp-fg-muted')

    rerender(<Logo variant="full" size={32} subtitle="POS" />)
    expect(screen.getByText('Retail Smart ERP')).toHaveClass('text-pp-lg')
    expect(screen.getByText('POS')).toHaveClass('text-pp-xs')

    rerender(<Logo variant="full" size={40} subtitle="Point of Sale" />)
    expect(screen.getByText('Retail Smart ERP')).toHaveClass('text-pp-xl')
    expect(screen.getByText('Point of Sale')).toHaveClass('text-pp-sm')
  })

  it('applies dark scope when onDark is true without raw palette classes', () => {
    const { container } = render(<Logo variant="full" onDark subtitle="Sub" />)
    const root = container.firstElementChild as HTMLElement
    expect(root).toHaveClass('dark')
    expect(screen.getByText('Retail Smart ERP')).toHaveClass('text-pp-fg')
    expect(screen.getByText('Sub')).toHaveClass('text-pp-fg-muted')
  })
})
