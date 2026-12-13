import { render } from '@testing-library/react'
import { SalonPage } from '@/components/landing/salon/SalonPage'
import { HomePage } from '../HomePage'

// The adapter drops frame callbacks that reschedule themselves. These effects
// need a continuous frame loop, so neither stage can rely on them.
const unsupported = '[data-sc-scrub], [data-sc-tilt], [data-sc-magnet]'

describe.each(['ar', 'en'] as const)('ScrollCraft stage (%s)', locale => {
  const media = window.matchMedia

  beforeEach(() => {
    window.matchMedia = query => ({ ...media(query), matches: query.includes('reduced-motion') })
  })

  afterEach(() => {
    window.matchMedia = media
  })

  it.each(['home', 'salon'])('excludes continuous frame effects from %s', page => {
    const { container } = render(
      page === 'home' ? <HomePage locale={locale} annualAmount={null} /> : <SalonPage locale={locale} />,
    )
    const stage = container.querySelector('.lp-story')
    if (!stage) throw new Error('Missing ScrollCraft stage')
    expect(stage.querySelector('[data-sc-act]')).toBeInTheDocument()
    expect(stage.matches(unsupported)).toBe(false)
    expect(stage.querySelector(unsupported)).toBeNull()
  })
})
