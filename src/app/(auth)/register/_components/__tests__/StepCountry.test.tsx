import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { StepCountry } from '../StepCountry'

// jsdom lacks the Web Animations API and performance.getEntriesByType, both
// of which ui-sdk reads when it prepares and dismisses the select popup.
beforeAll(() => {
  Element.prototype.getAnimations = () => []
  if (!global.performance.getEntriesByType) {
    global.performance.getEntriesByType = () => []
  }
})

describe('register country step', () => {
  it('offers exactly the six GCC countries', async () => {
    const user = userEvent.setup()
    const onCountryChange = jest.fn()

    renderWithIntl(
      <StepCountry
        country="KW"
        tosAccepted={false}
        onCountryChange={onCountryChange}
        onTosChange={jest.fn()}
        onNext={jest.fn()}
      />
    )

    const trigger = screen.getByRole('combobox', { name: 'Country' })
    await user.click(trigger)

    const options = await screen.findAllByRole('option')

    expect(options).toHaveLength(6)
    expect(options.map((o) => o.textContent?.trim())).toEqual([
      'Kuwait',
      'Saudi Arabia',
      'United Arab Emirates',
      'Qatar',
      'Bahrain',
      'Oman',
    ])

    await user.click(screen.getByRole('option', { name: 'Saudi Arabia' }))
    expect(onCountryChange).toHaveBeenCalledWith('SA')
  })

  it('has Kuwait selected by default when no country was detected', () => {
    renderWithIntl(
      <StepCountry
        country="KW"
        tosAccepted={false}
        onCountryChange={jest.fn()}
        onTosChange={jest.fn()}
        onNext={jest.fn()}
      />
    )

    const trigger = screen.getByRole('combobox', { name: 'Country' })
    expect(trigger).toHaveTextContent('Kuwait')
  })
})
