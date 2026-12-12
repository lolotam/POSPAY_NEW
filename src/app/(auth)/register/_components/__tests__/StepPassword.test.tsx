/**
 * The step of the password of the registration.
 *
 * The two passwords are compared here, and the screen says so in its own
 * language when they do not match: the message was on the main branch and
 * must not be lost.
 */
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { StepPassword } from '../StepPassword'

describe('the step of the password', () => {
  it('says that the two passwords do not match, in English', async () => {
    const user = userEvent.setup()
    renderWithIntl(<StepPassword onSubmit={jest.fn()} loading={false} error="" onBack={jest.fn()} />)

    await user.type(screen.getByLabelText('Password'), 'Password123')
    await user.type(screen.getByLabelText('Confirm Password'), 'Password124')

    expect(screen.getByText('Passwords do not match.')).toBeInTheDocument()
  })

  it('says that the two passwords do not match, in Arabic', async () => {
    const user = userEvent.setup()
    renderWithIntl(
      <StepPassword onSubmit={jest.fn()} loading={false} error="" onBack={jest.fn()} />,
      { locale: 'ar' },
    )

    await user.type(screen.getByLabelText('كلمة المرور'), 'Password123')
    await user.type(screen.getByLabelText('تأكيد كلمة المرور'), 'Password124')

    expect(screen.getByText('كلمتا المرور غير متطابقتين.')).toBeInTheDocument()
  })

  it('says nothing when the two passwords match', async () => {
    const user = userEvent.setup()
    renderWithIntl(<StepPassword onSubmit={jest.fn()} loading={false} error="" onBack={jest.fn()} />)

    await user.type(screen.getByLabelText('Password'), 'Password123')
    await user.type(screen.getByLabelText('Confirm Password'), 'Password123')

    expect(screen.queryByText('Passwords do not match.')).toBeNull()
  })

  it('leaves the room of the buttons that show the password', () => {
    renderWithIntl(<StepPassword onSubmit={jest.fn()} loading={false} error="" onBack={jest.fn()} />)

    // The button is 44 pixels wide on a phone and on a tablet, so the field
    // leaves that room at its end.
    for (const input of [screen.getByLabelText('Password'), screen.getByLabelText('Confirm Password')]) {
      expect(input.className).toContain('pe-16')
      expect(input.className).toContain('xl:pe-11')
    }
  })

  it('gives the buttons that show the password a target of at least 44 pixels', () => {
    renderWithIntl(<StepPassword onSubmit={jest.fn()} loading={false} error="" onBack={jest.fn()} />)

    for (const button of screen.getAllByRole('button', { name: /show password/i })) {
      expect(button.className).toContain('min-h-[44px]')
      expect(button.className).toContain('min-w-[44px]')
      expect(button.className).toContain('xl:min-h-0')
      expect(button.className).toContain('xl:min-w-0')
    }
  })
})
