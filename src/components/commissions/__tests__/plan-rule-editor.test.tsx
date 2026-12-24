import { useState } from 'react'
import { fireEvent, screen } from '@testing-library/react'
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
  if (typeof Element.prototype.scrollIntoView !== 'function') {
    Element.prototype.scrollIntoView = jest.fn()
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

describe('PlanRuleEditor SALARY_MULTIPLE support (Q3/D5)', () => {
  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
    jest.restoreAllMocks()
  })

  function salaryMultipleDraft() {
    return draftFromBody({
      base: { enabled: false },
      tiers: {
        enabled: true,
        mode: 'MARGINAL',
        accumulator: 'AMOUNT',
        steps: [
          { from: { kind: 'SALARY_MULTIPLE', value: '2.00' }, calc: { kind: 'PCT', bps: 1000 } },
          { from: { kind: 'SALARY_MULTIPLE', value: '2.50' }, calc: { kind: 'PCT', bps: 1500 } },
        ],
      },
      package_sale: { enabled: false },
    })
  }

  it('renders localized SALARY_MULTIPLE controls, multiples, and validation messages in English without fetching salaries', () => {
    const fetchMock = jest.fn()
    global.fetch = fetchMock as unknown as typeof fetch
    const draft = salaryMultipleDraft()

    const { container, rerender } = renderWithIntl(
      <PlanRuleEditor
        draft={draft}
        errors={{ bands: 'bandBoundMultiplePositive' }}
        onChange={jest.fn()}
      />,
      { locale: 'en' },
    )

    expect(screen.getByText('Threshold basis')).toBeInTheDocument()
    const fromInputs = screen.getAllByRole('textbox', {
      name: 'From (salary multiple)',
    }) as HTMLInputElement[]
    expect(fromInputs.map((el) => el.value)).toEqual(['2.00', '2.50'])
    expect(screen.getByText('The salary multiple must be greater than zero')).toBeInTheDocument()

    expect(container.textContent?.toLowerCase()).not.toContain('bps')
    expect(container.textContent?.toLowerCase()).not.toContain('basis point')
    expect(container.textContent?.toLowerCase()).not.toContain('basesalary')
    expect(container.textContent).not.toContain('1000')
    expect(container.textContent).not.toContain('1500')
    expect(container.textContent).not.toContain('300.000')
    expect(fetchMock).not.toHaveBeenCalled()

    rerender(
      <PlanRuleEditor
        draft={draft}
        errors={{ bands: 'bandBoundMultiplePrecision' }}
        onChange={jest.fn()}
      />,
    )

    expect(screen.getByText('The salary multiple accepts at most two decimals')).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('renders localized SALARY_MULTIPLE controls, multiples, and validation messages in Arabic without fetching salaries', () => {
    const fetchMock = jest.fn()
    global.fetch = fetchMock as unknown as typeof fetch
    const draft = salaryMultipleDraft()

    const { container, rerender } = renderWithIntl(
      <PlanRuleEditor
        draft={draft}
        errors={{ bands: 'bandBoundMultiplePositive' }}
        onChange={jest.fn()}
      />,
      { locale: 'ar' },
    )

    expect(screen.getByText('أساس حد الشريحة')).toBeInTheDocument()
    const fromInputs = screen.getAllByRole('textbox', {
      name: 'من (مضاعف الراتب)',
    }) as HTMLInputElement[]
    expect(fromInputs.map((el) => el.value)).toEqual(['2.00', '2.50'])
    expect(screen.getByText('يجب أن يكون مضاعف الراتب أكبر من صفر')).toBeInTheDocument()

    expect(container.textContent?.toLowerCase()).not.toContain('bps')
    expect(container.textContent?.toLowerCase()).not.toContain('basis point')
    expect(container.textContent).not.toContain('نقطة أساس')
    expect(container.textContent?.toLowerCase()).not.toContain('basesalary')
    expect(container.textContent).not.toContain('1000')
    expect(container.textContent).not.toContain('1500')
    expect(container.textContent).not.toContain('300.000')
    expect(fetchMock).not.toHaveBeenCalled()

    rerender(
      <PlanRuleEditor
        draft={draft}
        errors={{ bands: 'bandBoundMultiplePrecision' }}
        onChange={jest.fn()}
      />,
    )

    expect(screen.getByText('مضاعف الراتب يقبل منزلتين عشريتين على الأكثر')).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('switches from AMOUNT to SALARY_MULTIPLE via Select, resets bounds, and clamps new bands after negative input', async () => {
    const spy = jest.fn()
    const initialDraft = draftFromBody({
      base: { enabled: false },
      tiers: {
        enabled: true,
        mode: 'MARGINAL',
        accumulator: 'AMOUNT',
        steps: [
          { from: { kind: 'AMOUNT', value: '0.000' }, calc: { kind: 'PCT', bps: 1000 } },
          { from: { kind: 'AMOUNT', value: '500.000' }, calc: { kind: 'PCT', bps: 1500 } },
        ],
      },
      package_sale: { enabled: false },
    })

    function StatefulEditor() {
      const [draft, setDraft] = useState(initialDraft)
      return (
        <PlanRuleEditor
          draft={draft}
          errors={{}}
          onChange={(next) => {
            spy(next)
            setDraft(next)
          }}
        />
      )
    }

    renderWithIntl(<StatefulEditor />, { locale: 'en' })

    fireEvent.click(screen.getByRole('combobox', { name: 'Threshold basis' }))
    fireEvent.click(await screen.findByRole('option', { name: 'Multiple of basic salary' }))

    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({
        thresholdKind: 'SALARY_MULTIPLE',
        bands: [
          { from: '1.00', calcKind: 'PCT', value: '10' },
          { from: '2.00', calcKind: 'PCT', value: '15' },
        ],
      }),
    )

    const fromInputs = screen.getAllByRole('textbox', {
      name: 'From (salary multiple)',
    }) as HTMLInputElement[]
    expect(fromInputs.map((el) => el.value)).toEqual(['1.00', '2.00'])

    const percentInputs = screen.getAllByRole('textbox', {
      name: 'Percent',
    }) as HTMLInputElement[]
    expect(percentInputs.map((el) => el.value)).toEqual(['10', '15'])

    fireEvent.change(fromInputs[1], { target: { value: '-2.50' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add a band' }))

    const updatedFromInputs = screen.getAllByRole('textbox', {
      name: 'From (salary multiple)',
    }) as HTMLInputElement[]
    expect(updatedFromInputs.map((el) => el.value)).toEqual(['1.00', '-2.50', '1.00'])
    expect(spy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        thresholdKind: 'SALARY_MULTIPLE',
        bands: [
          { from: '1.00', calcKind: 'PCT', value: '10' },
          { from: '-2.50', calcKind: 'PCT', value: '15' },
          { from: '1.00', calcKind: 'PCT', value: '0' },
        ],
      }),
    )
  })
})
