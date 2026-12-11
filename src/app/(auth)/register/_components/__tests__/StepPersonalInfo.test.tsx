import { screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { StepPersonalInfo } from '../StepPersonalInfo'

describe('register personal info step', () => {
  function renderStep() {
    return renderWithIntl(
      <StepPersonalInfo
        fullName=""
        email=""
        phone=""
        onChange={jest.fn()}
        onNext={jest.fn()}
        onBack={jest.fn()}
      />
    )
  }

  it('reserves room at the inline start for the leading icon', () => {
    const { container } = renderStep()

    const email = screen.getByLabelText('Email Address') as HTMLInputElement
    expect(email.className).toContain('ps-10')
    // The physical side is not used, so the field flips with the page
    // direction instead of keeping the icon on the left.
    expect(email.className).not.toContain('pl-10')

    const icon = container.querySelector('svg.lucide-mail')
    expect(icon).not.toBeNull()
    expect(icon?.getAttribute('class')).toContain('start-3')
    expect(icon?.getAttribute('class')).not.toContain('left-3')
  })

  it('gives every leading icon the same inline start offset', () => {
    const { container } = renderStep()

    // The leading icons are the ones inside the field wrappers; the back
    // button carries an icon of its own.
    const icons = Array.from(container.querySelectorAll('.relative > svg'))
    expect(icons.length).toBeGreaterThanOrEqual(3)

    for (const icon of icons) {
      expect(icon.getAttribute('class')).toContain('start-3')
      expect(icon.getAttribute('class')).not.toContain('left-3')
    }
  })
})
