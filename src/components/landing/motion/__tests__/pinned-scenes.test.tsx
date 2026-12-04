import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { PinnedScenes, type PinnedScene } from '@/components/landing/motion/PinnedScenes'

const SCENES: PinnedScene[] = [
  { id: 'retail', label: 'Retail', node: <p>Retail scene</p> },
  { id: 'restaurant', label: 'Restaurant', node: <p>Restaurant scene</p> },
]

/** Answers a media query with `true` for the queries named in `matching`. */
function mockMatchMedia(matching: readonly string[]) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: matching.includes(query),
      media: query,
      onchange: null,
      addListener: jest.fn(),
      removeListener: jest.fn(),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      dispatchEvent: jest.fn(),
    }),
  })
}

describe('PinnedScenes', () => {
  const originalMatchMedia = window.matchMedia
  const originalScrollIntoView = Element.prototype.scrollIntoView

  afterEach(() => {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: originalMatchMedia,
    })
    Element.prototype.scrollIntoView = originalScrollIntoView
  })

  it('jumps to a scene instead of gliding when the visitor asked for less motion', async () => {
    mockMatchMedia(['(prefers-reduced-motion: reduce)'])
    const scrollIntoView = jest.fn()
    Element.prototype.scrollIntoView = scrollIntoView as unknown as typeof Element.prototype.scrollIntoView

    render(<PinnedScenes scenes={SCENES} stepsLabel="Business types" />)
    await userEvent.click(screen.getByRole('button', { name: 'Restaurant' }))

    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'auto', block: 'start' })
  })

  it('glides to a scene when the visitor did not ask for less motion', async () => {
    mockMatchMedia([])
    const scrollIntoView = jest.fn()
    Element.prototype.scrollIntoView = scrollIntoView as unknown as typeof Element.prototype.scrollIntoView

    render(<PinnedScenes scenes={SCENES} stepsLabel="Business types" />)
    await userEvent.click(screen.getByRole('button', { name: 'Restaurant' }))

    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' })
  })
})
