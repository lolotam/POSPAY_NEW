import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { dirOf, localizedHref } from '@/components/landing/i18n/locale'
import { appHref } from '@/components/landing/shell/app'
import { SalonPage } from '../SalonPage'
import { getSalonCopy } from '../salon.copy'
import { formatFils, SHAMPOO_FILS } from '../salon.math'

describe.each(['ar', 'en'] as const)('Salon landing (%s)', locale => {
  const copy = getSalonCopy(locale)
  const labels = copy.calculator
  const original = window.matchMedia

  beforeEach(() => {
    window.matchMedia = query => ({ ...original(query), matches: query.includes('reduced-motion') })
  })
  afterEach(() => {
    window.matchMedia = original
  })

  function visit() {
    render(<div className="lp-root" dir={dirOf(locale)}><SalonPage locale={locale} /></div>)
  }

  it('uses a still in reduced motion and keeps real registration and contact destinations', () => {
    const play = jest.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    try {
      visit()
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(copy.hero.headlineFirst)
      const video = document.querySelector('video')
      expect(video).toHaveAttribute('poster', '/landing/salon-studio.webp')
      expect(video).not.toHaveAttribute('autoplay')
      expect(play).not.toHaveBeenCalled()
      expect(screen.getByRole('link', { name: copy.hero.cta })).toHaveAttribute('href', '#salon-calculator')
      expect(screen.getByRole('link', { name: copy.final.primaryCta })).toHaveAttribute(
        'href', appHref('/register'),
      )
      expect(screen.getByRole('link', { name: copy.final.secondaryCta })).toHaveAttribute(
        'href', localizedHref('/contact', locale),
      )
    } finally {
      play.mockRestore()
    }
  })

  it('lets the text of each switch toggle the associated control exactly once', async () => {
    const user = userEvent.setup()
    visit()
    const shampoo = screen.getByRole('switch', { name: labels.shampoo })
    const returned = screen.getByRole('switch', { name: labels.returned })
    expect(shampoo).toBeChecked()
    expect(returned).not.toBeChecked()
    expect(labels.shampoo).toContain(formatFils(SHAMPOO_FILS))
    expect(labels.receipt.saleReasonProduct).toContain(formatFils(SHAMPOO_FILS))
    await user.click(screen.getByText(labels.shampoo))
    expect(shampoo).not.toBeChecked()
    expect(returned).not.toBeChecked()
    await user.click(screen.getByText(labels.returned))
    expect(returned).toBeChecked()
    expect(shampoo).not.toBeChecked()
  })

  it('only announces changes to the invoice and commission totals', () => {
    visit()
    const receipt = screen.getByRole('article')
    expect(receipt).not.toHaveAttribute('aria-live')
    expect(receipt).not.toHaveAttribute('aria-atomic')
    const totals = receipt.querySelectorAll('[aria-live="polite"]')
    expect(totals).toHaveLength(2)
    expect(totals[0]).toHaveTextContent(labels.receipt.netLine)
    expect(totals[1]).toHaveTextContent(labels.receipt.totalLine)
    fireEvent.change(screen.getByRole('slider'), { target: { value: '50' } })
    expect(totals[0]).toHaveTextContent('36.000')
    expect(totals[1]).toHaveTextContent('4.500')
    expect(receipt.querySelector('[aria-atomic]')).toBeNull()
  })

  it('keeps the till, stylist shares and owner report in sync through a return', async () => {
    const user = userEvent.setup()
    visit()
    const bill = within(screen.getByRole('article'))
    expect(bill.getByText('36.000')).toBeVisible()
    expect(bill.getByText('4.800')).toBeVisible()
    await user.click(screen.getByRole('button', { name: labels.equalSplit }))
    expect(bill.getByText('4.500')).toBeVisible()
    for (const price of ['20.000', '30.000', '50.000']) {
      expect(screen.getByRole('button', { name: price })).toBeVisible()
    }
    await user.click(screen.getByRole('button', { name: '50.000' }))
    fireEvent.change(screen.getByRole('slider'), { target: { value: '55' } })
    const rates = screen.getAllByRole('combobox')
    await user.selectOptions(rates[0], '30')
    await user.selectOptions(rates[1], '20')
    expect(bill.getByText('12.750')).toBeVisible()
    const owner = copy.stories.items.find(item => item.id === 'owner')
    if (!owner) throw new Error('Missing owner view')
    await user.click(screen.getByRole('tab', { name: owner.label }))
    const report = screen.getByRole('tabpanel', { name: owner.label })
    expect(report).toHaveTextContent('27.500')
    expect(report).toHaveTextContent('22.500')
    expect(report).toHaveTextContent('50.000')
    await user.click(screen.getByRole('switch', { name: labels.returned }))
    expect(report).not.toHaveTextContent('27.500')
    expect(report).not.toHaveTextContent('22.500')
    expect(report).toHaveTextContent('0.000')
    expect(bill.getByText(labels.receipt.netLine).parentElement).toHaveTextContent('6.000')
    await user.click(screen.getByRole('switch', { name: labels.shampoo }))
    expect(bill.getByText(labels.receipt.netLine).parentElement).toHaveTextContent('0.000')
    expect(bill.queryByText(labels.receipt.productLine)).not.toBeInTheDocument()
  })
})
