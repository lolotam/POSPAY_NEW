import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { PinnedScenes, PINNED_QUERY, type PinnedScene } from '@/components/landing/motion/PinnedScenes'

const SCENES: PinnedScene[] = [
  { id: 'retail', label: 'Retail', node: <p>Retail scene</p> },
  { id: 'restaurant', label: 'Restaurant', node: <p>Restaurant scene</p> },
]

const REDUCED_QUERY = '(prefers-reduced-motion: reduce)'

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
  const originalScrollTo = window.scrollTo

  afterEach(() => {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: originalMatchMedia,
    })
    Element.prototype.scrollIntoView = originalScrollIntoView
    window.scrollTo = originalScrollTo
  })

  it('renders the steps as fragment links to the scenes', () => {
    mockMatchMedia([])

    render(<PinnedScenes scenes={SCENES} stepsLabel="Business types" />)

    const steps = screen.getAllByRole('link')
    expect(steps.map((step) => step.getAttribute('href'))).toEqual(['#retail', '#restaurant'])

    for (const scene of SCENES) {
      expect(document.getElementById(scene.id)).not.toBeNull()
    }
  })

  it('leaves the fragment link to the browser when the scenes are stacked', async () => {
    mockMatchMedia([])
    const scrollIntoView = jest.fn()
    Element.prototype.scrollIntoView = scrollIntoView as unknown as typeof Element.prototype.scrollIntoView

    render(<PinnedScenes scenes={SCENES} stepsLabel="Business types" />)
    await userEvent.click(screen.getByRole('link', { name: 'Restaurant' }))

    // The link is not intercepted, so the browser follows the fragment itself.
    expect(scrollIntoView).not.toHaveBeenCalled()
  })

  it('jumps to a scene instead of gliding when the visitor asked for less motion', async () => {
    mockMatchMedia([PINNED_QUERY, REDUCED_QUERY])
    const scrollTo = jest.fn()
    window.scrollTo = scrollTo as unknown as typeof window.scrollTo

    render(<PinnedScenes scenes={SCENES} stepsLabel="Business types" />)
    await userEvent.click(screen.getByRole('link', { name: 'Restaurant' }))

    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'auto' })
  })

  it('glides to a scene when the visitor did not ask for less motion', async () => {
    mockMatchMedia([PINNED_QUERY])
    const scrollTo = jest.fn()
    window.scrollTo = scrollTo as unknown as typeof window.scrollTo

    render(<PinnedScenes scenes={SCENES} stepsLabel="Business types" />)
    await userEvent.click(screen.getByRole('link', { name: 'Restaurant' }))

    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' })
  })

  it('hides the scene that is not active from assistive technology while it pins', () => {
    mockMatchMedia([PINNED_QUERY])

    render(<PinnedScenes scenes={SCENES} stepsLabel="Business types" />)

    // The first scene is the active one, so the second is the hidden one.
    expect(document.getElementById('retail')).not.toHaveAttribute('aria-hidden')
    expect(document.getElementById('restaurant')).toHaveAttribute('aria-hidden', 'true')
    expect(document.getElementById('restaurant')).toHaveAttribute('inert')
    expect(screen.getByRole('link', { name: 'Retail' })).toHaveAttribute('aria-current', 'true')
  })
})
