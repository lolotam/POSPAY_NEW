import * as React from 'react'
import { render, screen } from '@testing-library/react'
import DefaultLogo, { Logo } from '@/components/ui/logo'

const wordmark = () => {
  const el = document.querySelector('[data-slot="logo-wordmark"]') as HTMLElement
  expect(el).toHaveTextContent(/^PosPay$/)
  return el
}

describe('Logo', () => {
  it('exports Logo identically as named and default export', () => {
    expect(DefaultLogo).toBe(Logo)
  })

  it('renders the brand mark in a square box of the given size, decorative', () => {
    const { container } = render(<Logo size={48} className="custom-logo" />)
    const wrapper = container.firstElementChild as HTMLElement
    expect(wrapper).toHaveClass('custom-logo')

    const mark = container.querySelector('[data-slot="logo-mark"]') as HTMLElement
    expect(mark).toHaveAttribute('aria-hidden', 'true')
    expect(mark.style.width).toBe('48px')
    expect(mark.style.height).toBe('48px')
    const sources = Array.from(mark.querySelectorAll('img')).map((img) => img.getAttribute('src'))
    // The detailed P from 40px up, and the cream tile for dark surfaces.
    expect(sources).toEqual(['/brand/logo-mark.png', '/brand/logo-mark-cream.png'])
    expect(container.querySelector('[data-slot="logo-wordmark"]')).toBeNull()
  })

  it('uses the simpler cut of the P below 40px', () => {
    const { container } = render(<Logo size={28} />)
    expect(container.querySelector('img')).toHaveAttribute('src', '/brand/logo-mark-simple.png')
  })

  it('renders full variant with wordmark, subtitle, and size thresholds using pp classes', () => {
    const { rerender } = render(
      <Logo variant="full" size={24} subtitle="POS" />,
    )

    const titleSm = wordmark()
    const subSm = screen.getByText('POS')
    expect(titleSm).toHaveClass('text-pp-sm', 'text-pp-fg')
    expect(subSm).toHaveClass('text-pp-xs', 'text-pp-fg-muted')

    rerender(<Logo variant="full" size={32} subtitle="POS" />)
    expect(wordmark()).toHaveClass('text-pp-lg')
    expect(screen.getByText('POS')).toHaveClass('text-pp-xs')

    rerender(<Logo variant="full" size={40} subtitle="Point of Sale" />)
    expect(wordmark()).toHaveClass('text-pp-xl')
    expect(screen.getByText('Point of Sale')).toHaveClass('text-pp-sm')
  })

  it('applies dark scope when onDark is true without raw palette classes', () => {
    const { container } = render(<Logo variant="full" onDark subtitle="Sub" />)
    const root = container.firstElementChild as HTMLElement
    expect(root).toHaveClass('dark')
    expect(wordmark()).toHaveClass('text-pp-fg')
    expect(screen.getByText('Sub')).toHaveClass('text-pp-fg-muted')
  })

  it('puts the icon variant on its dark mark when onDark is set', () => {
    const { container } = render(<Logo size={28} onDark />)
    expect(container.firstElementChild).toHaveClass('dark')
  })
})
