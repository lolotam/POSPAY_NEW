import { screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { StepCountry } from '@/app/(auth)/register/_components/StepCountry'

/**
 * The look of the box of the consent.
 *
 * The box keeps the small square it had, and the square is drawn inside the
 * control: the control itself is the area the finger lands on.
 */
beforeAll(() => {
  Element.prototype.getAnimations = () => []
  if (!global.performance.getEntriesByType) global.performance.getEntriesByType = () => []
})

describe('the box of the consent of the register', () => {
  it('draws the small square inside the control', () => {
    renderWithIntl(
      <StepCountry
        country="KW"
        tosAccepted={false}
        onCountryChange={jest.fn()}
        onTosChange={jest.fn()}
        onNext={jest.fn()}
      />,
    )

    const box = document.getElementById('tos-checkbox') as HTMLElement
    const classes = box.className.split(/\s+/)

    // The control is the size of the rule below 1280px.
    expect(classes).toContain('size-[44px]')
    expect(classes).toContain('xl:size-5')
    // The square is drawn by the control itself, so it keeps its look.
    expect(classes).toContain('before:size-3.5')
    expect(classes).toContain('before:absolute')
    expect(classes).toContain('data-checked:before:bg-emerald-500')
  })

  it('shows the mark of the consent inside the square', () => {
    renderWithIntl(
      <StepCountry
        country="KW"
        tosAccepted={true}
        onCountryChange={jest.fn()}
        onTosChange={jest.fn()}
        onNext={jest.fn()}
      />,
    )

    const box = document.getElementById('tos-checkbox') as HTMLElement
    const mark = box.querySelector('[data-slot="checkbox-indicator"]')
    expect(mark).not.toBeNull()
    expect(mark?.className).toContain('size-3.5')
    expect(screen.getByRole('checkbox')).toBeInTheDocument()
  })
})
