import { render, screen } from '@testing-library/react'
import { StepCountry } from '../StepCountry'

describe('register country step', () => {
  it('offers exactly the six GCC countries', () => {
    render(
      <StepCountry
        country="KW"
        tosAccepted={false}
        onCountryChange={jest.fn()}
        onTosChange={jest.fn()}
        onNext={jest.fn()}
      />
    )

    const select = screen.getByLabelText('Country') as HTMLSelectElement
    const options = screen.getAllByRole('option')

    expect(options).toHaveLength(6)
    expect(options.map(o => (o as HTMLOptionElement).value)).toEqual([
      'KW',
      'SA',
      'AE',
      'QA',
      'BH',
      'OM',
    ])
    expect(select.value).toBe('KW')
  })

  it('has Kuwait selected by default when no country was detected', () => {
    render(
      <StepCountry
        country="KW"
        tosAccepted={false}
        onCountryChange={jest.fn()}
        onTosChange={jest.fn()}
        onNext={jest.fn()}
      />
    )

    const select = screen.getByLabelText('Country') as HTMLSelectElement
    expect(select.value).toBe('KW')
    expect(screen.getByRole('option', { name: 'Kuwait' })).toHaveProperty('selected', true)
  })
})
