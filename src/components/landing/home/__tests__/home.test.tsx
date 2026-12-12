import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { getDictionary } from '@/components/landing/i18n'
import { localizedHref } from '@/components/landing/i18n/locale'
import { appHref } from '@/components/landing/shell/app'
import { BusinessTypes } from '../BusinessTypes'
import { Hero } from '../Hero'
import { Modules } from '../Modules'

describe.each(['ar', 'en'] as const)('Landing home (%s)', (locale) => {
  const { hero, types, modules, money } = getDictionary(locale)

  it('keeps a readable three-decimal receipt and both destinations in the opening scene', () => {
    render(<Hero locale={locale} />)

    expect(screen.getByRole('heading', { level: 1 })).toHaveAccessibleName(hero.headline)
    expect(screen.getByText(`124.500 ${money.currencyLabel}`)).toBeVisible()
    expect(screen.getByRole('link', { name: hero.primaryCta })).toHaveAttribute(
      'href', appHref('/register'),
    )
    expect(screen.getByRole('link', { name: hero.secondaryCta })).toHaveAttribute(
      'href', localizedHref('/features', locale),
    )
  })

  it('links to all seven examples and only offers detail pages where they exist', () => {
    render(<BusinessTypes locale={locale} />)

    const steps = within(screen.getByRole('navigation', { name: types.stepsLabel }))
    expect(steps.getAllByRole('link').map(link => link.getAttribute('href'))).toEqual([
      '#salon', '#restaurant', '#laundry', '#retail', '#supermarket', '#auto-service', '#dealership',
    ])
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

  it('switches the product preview and copy for each department', async () => {
    const user = userEvent.setup()
    render(<Modules locale={locale} />)

    expect(modules.tabs.map(tab => tab.id)).toEqual(
      expect.arrayContaining(['pos', 'inventory', 'accounting', 'dashboard', 'hr', 'it', 'marketing']),
    )
    for (const tab of modules.tabs) {
      const trigger = screen.getByRole('tab', { name: tab.label })
      await user.click(trigger)
      expect(trigger).toHaveAttribute('aria-selected', 'true')
      const panel = within(screen.getByRole('tabpanel'))
      expect(panel.getByText(tab.description)).toBeVisible()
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
