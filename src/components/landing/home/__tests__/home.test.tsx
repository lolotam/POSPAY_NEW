import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { getDictionary } from '@/components/landing/i18n'
import { dirOf, localizedHref } from '@/components/landing/i18n/locale'
import { appHref } from '@/components/landing/shell/app'
import { BusinessTypes } from '../BusinessTypes'
import { Companies } from '../Companies'
import { Hero } from '../Hero'
import { Modules } from '../Modules'

describe.each(['ar', 'en'] as const)('Landing home (%s)', (locale) => {
  const { hero, types, modules, companies, film: filmLabels } = getDictionary(locale)
  const media = window.matchMedia

  /** The film plays by itself unless the visitor asked for less motion. */
  function setReducedMotion(reduced: boolean) {
    window.matchMedia = (query) => ({ ...media(query), matches: reduced && query.includes('reduced-motion') })
  }

  afterEach(() => {
    window.matchMedia = media
  })

  it('keeps registration and features beside the film', () => {
    setReducedMotion(true)
    render(<Hero locale={locale} />)

    expect(screen.getByRole('heading', { level: 1 })).toHaveAccessibleName(hero.headline)
    expect(screen.getByRole('link', { name: hero.primaryCta })).toHaveAttribute(
      'href', appHref('/register'),
    )
    expect(screen.getByRole('link', { name: hero.secondaryCta })).toHaveAttribute(
      'href', localizedHref('/features', locale),
    )
    const film = document.querySelector('video')
    expect(film).toHaveAttribute('poster', '/landing/pospay-tour.webp')
    expect(film).toHaveAttribute('preload', 'none')
    // The corner buttons replace the controls of the browser, so the burned-in text stays clear.
    expect(film).not.toHaveAttribute('controls')
    expect(film).toHaveAttribute('playsinline')
    expect(film).not.toHaveAttribute('autoplay')
    expect(film?.muted).toBe(true)
    expect(film).toHaveProperty('loop', true)
    for (const lang of ['ar', 'en']) {
      expect(film?.querySelector(`track[srclang="${lang}"]`)).toHaveAttribute(
        'src', `/landing/tour-${lang}.vtt`,
      )
    }
  })

  it('plays the correct scene with a keyboard, even after a blocked play request', async () => {
    const user = userEvent.setup()
    setReducedMotion(true)
    const play = jest.spyOn(HTMLMediaElement.prototype, 'play')
      .mockRejectedValueOnce(new DOMException('Blocked', 'NotAllowedError'))
      .mockResolvedValue(undefined)
    try {
      render(<Hero locale={locale} />)
      const film = document.querySelector('video')
      if (!film) throw new Error('Missing film')
      const scenes = within(screen.getByRole('group', { name: filmLabels.chaptersLabel })).getAllByRole('button')
      expect(scenes).toHaveLength(7)
      const times = [0, 6.8, 12, 17, 22, 27, 32]
      for (const [index, button] of scenes.entries()) {
        button.focus()
        await user.keyboard('{Enter}')
        expect(film.currentTime).toBe(times[index])
        expect(button).toHaveAttribute('aria-current', 'true')
        const links = within(film.closest('figure')!).queryAllByRole('link')
        if (index === 2) {
          expect(links).toHaveLength(1)
          expect(links[0]).toHaveAttribute('href', localizedHref('/salon', locale))
          act(() => links[0].focus())
          film.currentTime = 17
          fireEvent.timeUpdate(film)
          expect(scenes[3]).toHaveAttribute('aria-current', 'true')
          expect(links[0]).toHaveFocus()
          expect(links[0]).toHaveAttribute('data-visible', 'true')
          expect(links[0]).not.toHaveAttribute('aria-hidden', 'true')
          await user.tab()
          expect(links[0]).toHaveAttribute('aria-hidden', 'true')
          expect(links[0]).toHaveAttribute('tabindex', '-1')
        } else {
          expect(links).toHaveLength(0)
        }
      }
      expect(play).toHaveBeenCalledTimes(7)
    } finally {
      play.mockRestore()
    }
  })

  it('pairs each company address with its own business and currency', () => {
    render(<Companies locale={locale} />)
    const cards = screen.getAllByRole('article')
    expect(cards).toHaveLength(companies.companies.length)
    for (const [index, company] of companies.companies.entries()) {
      const card = within(cards[index])
      expect(card.getByRole('heading', { name: company.name })).toBeVisible()
      expect(card.getByText(company.address)).toBeVisible()
      expect(card.getByText(company.currency)).toBeVisible()
      expect(cards[index]).toHaveTextContent(company.type)
    }
  })

  it('links to all seven examples and only offers detail pages where they exist', () => {
    render(<BusinessTypes locale={locale} />)

    const steps = within(screen.getByRole('navigation', { name: types.stepsLabel }))
    expect(steps.getAllByRole('link').map(link => link.getAttribute('href'))).toEqual([
      '#salon', '#restaurant', '#laundry', '#retail', '#supermarket', '#auto-service', '#dealership',
    ])
    const salon = document.getElementById('salon')
    if (!salon) throw new Error('Missing salon story')
    expect(within(salon).getByRole('link')).toHaveAttribute('href', localizedHref('/salon', locale))
    for (const example of [...types.items, ...types.more.items]) {
      const scene = document.getElementById(example.id)
      if (!scene) throw new Error(`Missing story for ${example.id}`)
      const story = within(scene)
      expect(story.getByText(example.tagline)).toBeVisible()
      if ('linkLabel' in example && example.linkLabel) {
        expect(story.getByRole('link', { name: example.linkLabel })).toHaveAttribute(
          'href', localizedHref(`/${example.id}`, locale),
        )
      } else {
        expect(story.queryByRole('link')).not.toBeInTheDocument()
      }
    }
  })

  it.each([
    ['restaurant', 'Kitchen Display'],
    ['salon', 'Salon counter'],
    ['laundry', 'Laundry counter'],
    ['retail', 'Retail counter'],
    ['supermarket', 'Search inventory...'],
    ['auto-service', 'Work Orders'],
    ['dealership', 'Sales Pipeline'],
  ])('shows the %s screen and returns to the photograph', async (id, title) => {
    const user = userEvent.setup()
    render(<BusinessTypes locale={locale} />)
    const scene = document.getElementById(id)
    if (!scene) throw new Error(`Missing story for ${id}`)
    const story = within(scene)
    expect(story.queryByText(title)).not.toBeInTheDocument()
    await user.click(story.getByRole('button', { name: types.previewLabel }))
    const preview = story.getByRole('group')
    const back = story.getByRole('button', { name: types.previewBackLabel })
    expect(back).toHaveAttribute('aria-expanded', 'true')
    expect(back).toHaveAttribute('aria-controls', preview.id)
    expect(preview).toHaveAttribute('lang', 'en')
    expect(within(preview).getByText(title)).toBeVisible()
    expect(story.queryByText('Table 5 - Dine In')).not.toBeInTheDocument()
    await user.click(back)
    expect(back).toHaveAttribute('aria-expanded', 'false')
    expect(story.queryByRole('group')).not.toBeInTheDocument()
    expect(story.queryByText(title)).not.toBeInTheDocument()
  })

  it('moves between the first and last department with the keyboard', async () => {
    const user = userEvent.setup()
    render(<div lang={locale} dir={dirOf(locale)}><Modules locale={locale} /></div>)
    const tabs = screen.getAllByRole('tab')
    tabs[0].focus()
    await user.keyboard('{End}{Enter}')
    expect(tabs[tabs.length - 1]).toHaveFocus()
    expect(within(screen.getByRole('tabpanel')).getByText(modules.previews.marketing.balanceLabel)).toBeVisible()
    await user.keyboard('{Home}{Enter}')
    expect(tabs[0]).toHaveFocus()
    expect(within(screen.getByRole('tabpanel')).getByText('Search products...')).toBeVisible()
  })

  it('switches the product preview and copy for each department', async () => {
    const user = userEvent.setup()
    render(<div lang={locale} dir={dirOf(locale)}><Modules locale={locale} /></div>)

    expect(modules.tabs.map(tab => tab.id)).toEqual(
      expect.arrayContaining(['pos', 'inventory', 'accounting', 'dashboard', 'hr', 'it', 'marketing']),
    )
    for (const tab of modules.tabs) {
      const trigger = screen.getByRole('tab', { name: tab.label })
      await user.click(trigger)
      expect(trigger).toHaveAttribute('aria-selected', 'true')
      const panel = within(screen.getByRole('tabpanel'))
      expect(panel.getByText(tab.description)).toBeVisible()
      if (tab.id === 'pos') expect(panel.getByText('Search products...')).toBeVisible()
      if (tab.id === 'accounting') expect(panel.getByText('Manage your finances and compliance')).toBeVisible()
      if (tab.id === 'inventory') expect(panel.getByText('Search inventory...')).toBeVisible()
      if (tab.id === 'dashboard') expect(panel.getByText('Weekly Revenue')).toBeVisible()
      const { hr, it, marketing } = modules.previews
      if (tab.id === 'hr') {
        expect(panel.getByText(hr.grossLabel)).toBeVisible()
        expect(panel.getByText(hr.netLabel)).toBeVisible()
      }
      if (tab.id === 'it') {
        expect(panel.getByRole('heading', { name: it.matrixTitle })).toBeVisible()
        expect(panel.getByRole('heading', { name: it.activityTitle })).toBeVisible()
      }
      if (tab.id === 'marketing') {
        expect(panel.getByText(marketing.balanceLabel)).toBeVisible()
        expect(panel.getByText(marketing.members[0])).toBeVisible()
      }
    }
  })
})
