/**
 * @jest-environment jsdom
 *
 * The legal dialog closes with an exit animation, and the parent used to
 * reset the type to the terms in the same moment. The title of the dialog
 * then flipped while it was still on its way out. The parent keeps the type
 * the dialog was opened with instead.
 */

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

jest.mock('../LegalModal', () => ({
  LegalModal: ({
    isOpen,
    onClose,
    type,
  }: {
    isOpen: boolean
    onClose: () => void
    type: string
  }) => (
    <div data-testid="legal-modal" data-open={String(isOpen)} data-type={type}>
      <button type="button" onClick={onClose}>
        Close the legal dialog
      </button>
    </div>
  ),
}))

describe('the legal dialog of the register country step', () => {
  it('keeps the type it was opened with while it closes', async () => {
    const user = userEvent.setup()

    renderWithIntl(
      <StepCountry
        country="KW"
        tosAccepted={false}
        onCountryChange={jest.fn()}
        onTosChange={jest.fn()}
        onNext={jest.fn()}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Privacy Policy' }))

    const modal = screen.getByTestId('legal-modal')
    expect(modal).toHaveAttribute('data-open', 'true')
    expect(modal).toHaveAttribute('data-type', 'privacy')

    await user.click(screen.getByRole('button', { name: 'Close the legal dialog' }))

    expect(modal).toHaveAttribute('data-open', 'false')
    // The title must not flip back to the terms while the dialog animates out.
    expect(modal).toHaveAttribute('data-type', 'privacy')
  })

  it('shows the terms when the terms are opened', async () => {
    const user = userEvent.setup()

    renderWithIntl(
      <StepCountry
        country="KW"
        tosAccepted={false}
        onCountryChange={jest.fn()}
        onTosChange={jest.fn()}
        onNext={jest.fn()}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Terms of Service' }))

    expect(screen.getByTestId('legal-modal')).toHaveAttribute('data-type', 'terms')
  })
})
