import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { getDictionary } from '@/components/landing/i18n'
import { dirOf, localizedHref } from '@/components/landing/i18n/locale'
import { appHref } from '@/components/landing/shell/app'
import { BusinessTypes } from '../BusinessTypes'
import { Companies } from '../Companies'
import { Hero } from '../Hero'
import { Modules } from '../Modules'

describe.each(['ar', 'en'] as const)('Landing home (%s)', (locale) => {
  const { hero, types, modules, money, companies } = getDictionary(locale)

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

  it('keeps the sale and its departments in the receipt without waiting for motion', () => {
    render(<Hero locale={locale} />)
    const paper = within(screen.getByRole('figure'))
    expect(paper.getByText(companies.companies[0].name)).toBeVisible()
    expect(paper.getByText(`124.500 ${money.currencyLabel}`)).toBeVisible()
    for (const id of ['inventory', 'accounting', 'marketing']) {
      const tab = modules.tabs.find(item => item.id === id)
      if (!tab) throw new Error(`Missing department ${id}`)
      expect(paper.getByText(tab.label)).toBeVisible()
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
