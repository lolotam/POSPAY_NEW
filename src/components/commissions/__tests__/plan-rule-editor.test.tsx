import { screen } from '@testing-library/react'
import { draftFromBody } from '@/components/commissions/plan-body'
import { PlanRuleEditor } from '@/components/commissions/plan-rule-editor'
import { renderWithIntl } from '@/test-utils/intl'

beforeAll(() => {
  Element.prototype.getAnimations = () => []
  HTMLElement.prototype.checkVisibility = function checkVisibility() {
    if (this.closest('[hidden]')) return false
    const style = getComputedStyle(this)
    return style.display !== 'none' && style.visibility !== 'hidden'
  }
  global.CSS = { ...(global.CSS || {}), supports: () => false } as typeof CSS
  if (typeof global.ResizeObserver === 'undefined') {
    global.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
  if (typeof performance.getEntriesByType !== 'function') {
    Object.defineProperty(performance, 'getEntriesByType', {
      configurable: true,
      writable: true,
      value: () => [],
    })
  }
})

describe('PlanRuleEditor Arabic render', () => {
  it('shows percentage instead of basis points for a PER_ITEM_PCT rule in Arabic', () => {
    const draft = draftFromBody({
      base: { enabled: true, calc: { kind: 'PCT', bps: 1250 } },
      tiers: { enabled: false },
      package_sale: { enabled: false },
    })

    const { container } = renderWithIntl(
      <PlanRuleEditor draft={draft} errors={{}} onChange={jest.fn()} />,
      { locale: 'ar' },
    )

    expect(screen.getByText('النسبة المئوية')).toBeInTheDocument()
    const input = screen.getByRole('textbox', { name: 'النسبة المئوية' }) as HTMLInputElement
    expect(input.value).toBe('12.5')

    expect(container.textContent).not.toContain('1250')
    expect(container.textContent?.toLowerCase()).not.toContain('bps')
    expect(container.textContent?.toLowerCase()).not.toContain('basis point')
    expect(container.textContent).not.toContain('نقطة أساس')
  })

  it('shows percentage instead of basis points for TIERED bands in Arabic', () => {
    const draft = draftFromBody({
      base: { enabled: false },
      tiers: {
        enabled: true,
        mode: 'MARGINAL',
        accumulator: 'AMOUNT',
        steps: [
          { from: { kind: 'AMOUNT', value: '0.000' }, calc: { kind: 'PCT', bps: 1500 } },
          { from: { kind: 'AMOUNT', value: '500.000' }, calc: { kind: 'PCT', bps: 2550 } },
        ],
      },
      package_sale: { enabled: false },
    })

    const { container } = renderWithIntl(
      <PlanRuleEditor draft={draft} errors={{}} onChange={jest.fn()} />,
      { locale: 'ar' },
    )

    const percentInputs = screen.getAllByRole('textbox', {
      name: 'النسبة المئوية',
    }) as HTMLInputElement[]
    expect(percentInputs.map((el) => el.value)).toEqual(['15', '25.5'])

    expect(container.textContent).not.toContain('1500')
    expect(container.textContent).not.toContain('2550')
    expect(container.textContent?.toLowerCase()).not.toContain('bps')
    expect(container.textContent).not.toContain('نقطة أساس')
  })
})
