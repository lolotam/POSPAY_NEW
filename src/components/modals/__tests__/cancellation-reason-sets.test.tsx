import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { CancellationReasonModal } from '@/components/modals/CancellationReasonModal'

// jsdom has no CSS.supports; the modal of ui-sdk asks it when it locks the scroll.
beforeAll(() => {
  global.CSS = { ...(global.CSS || {}), supports: () => false } as typeof CSS
})

function open(props: Partial<React.ComponentProps<typeof CancellationReasonModal>> = {}) {
  const onConfirm = jest.fn()
  renderWithIntl(<CancellationReasonModal isOpen onClose={jest.fn()} onConfirm={onConfirm} {...props} />)
  return onConfirm
}

describe('the built-in reasons of the cancellation modal', () => {
  it('a stock count offers the reasons of a count, never the reasons of a service', () => {
    open({ builtinSet: 'stock_take' })

    expect(screen.getByRole('button', { name: 'Count entered in error' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Recount needed' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Customer no-show' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Scheduling conflict' })).not.toBeInTheDocument()
  })

  it('a stock transfer offers the reasons of a transfer', () => {
    open({ builtinSet: 'stock_transfer' })

    expect(screen.getByRole('button', { name: 'Not enough stock at the source' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Customer no-show' })).not.toBeInTheDocument()
  })

  it('keeps the service reasons by default', () => {
    open()

    expect(screen.getByRole('button', { name: 'Customer no-show' })).toBeInTheDocument()
  })

  it('a rejection shows its own captions and sends the chosen reason', async () => {
    const user = userEvent.setup()
    const onConfirm = open({
      builtinSet: 'stock_transfer',
      captions: { confirmTitle: 'Reject Transfer', reasonLabel: 'Reason for rejection *', confirm: 'Reject' },
    })

    expect(screen.getByText('Reason for rejection *')).toBeInTheDocument()
    const confirm = screen.getByRole('button', { name: 'Reject' })
    expect(confirm).toBeDisabled() // a reason is required

    await user.click(screen.getByRole('button', { name: 'Wrong warehouse' }))
    await user.click(confirm)

    expect(onConfirm).toHaveBeenCalledWith('Wrong warehouse')
  })
})
