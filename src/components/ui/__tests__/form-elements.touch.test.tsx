import * as React from 'react'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { FormCheckbox } from '@/components/ui/form-elements'

describe('FormCheckbox touch target', () => {
  beforeAll(() => {
    if (!window.matchMedia) {
      window.matchMedia = jest.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: jest.fn(),
        removeListener: jest.fn(),
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
        dispatchEvent: jest.fn(),
      })) as unknown as typeof window.matchMedia
    }
  })

  it('wraps the 16px box in a label that is the 44px hit area below xl', () => {
    renderWithIntl(<FormCheckbox label="Enable AI Features" />)

    const checkbox = screen.getByRole('checkbox', { name: 'Enable AI Features' })
    const hitArea = checkbox.closest('label')

    expect(hitArea).not.toBeNull()
    expect(hitArea).toHaveAttribute('for', checkbox.getAttribute('id'))
    expect(hitArea).toHaveClass('h-5', 'justify-center')
    expect(hitArea).toHaveClass('max-xl:min-h-[44px]', 'max-xl:min-w-[44px]')
  })

  it('toggles the box once from the padding of the label, with a text label', async () => {
    const user = userEvent.setup()
    const onChange = jest.fn()

    renderWithIntl(<FormCheckbox label="Enable AI Features" onChange={onChange} />)

    const checkbox = screen.getByRole('checkbox', { name: 'Enable AI Features' })
    const hitArea = checkbox.closest('label')!

    await user.click(hitArea)
    expect(checkbox).toBeChecked()
    expect(onChange).toHaveBeenCalledTimes(1)

    await user.click(hitArea)
    expect(checkbox).not.toBeChecked()
    expect(onChange).toHaveBeenCalledTimes(2)
  })

  it('toggles the box once from the padding of the label, without a text label', async () => {
    const user = userEvent.setup()
    const onChange = jest.fn()

    renderWithIntl(<FormCheckbox aria-label="No text label" onChange={onChange} />)

    const checkbox = screen.getByRole('checkbox', { name: 'No text label' })
    const hitArea = checkbox.closest('label')!

    await user.click(hitArea)
    expect(checkbox).toBeChecked()
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('does not toggle a disabled box from the label', async () => {
    const user = userEvent.setup()
    const onChange = jest.fn()

    renderWithIntl(<FormCheckbox label="Locked" disabled onChange={onChange} />)

    const checkbox = screen.getByRole('checkbox', { name: 'Locked' })
    const hitArea = checkbox.closest('label')!

    await user.click(hitArea)
    expect(checkbox).not.toBeChecked()
    expect(onChange).not.toHaveBeenCalled()
  })
})
