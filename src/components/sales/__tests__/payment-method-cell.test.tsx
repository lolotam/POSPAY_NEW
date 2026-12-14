/**
 * The method of an invoice in the list of the sales (fix round 2, R20).
 *
 * The header of a sale carries ONE method, so an invoice that was settled with
 * several tenders (3.000 in cash and 2.000 on a card) said only "cash". This
 * test pins the three cases of the cell: one method, several methods, and a
 * sale that carries no payment row at all (old data, paid before the tenders
 * existed).
 */

import * as React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { PaymentMethodCell } from '../PaymentMethodCell'

const LABELS: Record<string, string> = {
  cash: 'Cash',
  card: 'Card',
  bank_transfer: 'Bank Transfer',
  credit: 'Credit',
  gift_card: 'Gift Card',
  online: 'Online',
  knet: 'KNET',
}

afterEach(() => {
  cleanup()
})

describe('The method of an invoice in the list of the sales', () => {
  it('writes the method the invoice was paid with when it is one method', () => {
    render(
      <PaymentMethodCell
        headerMethod="cash"
        methods={['card']}
        labels={LABELS}
        splitLabel="Split"
      />,
    )

    // The method that was really received is the one the cell names: the
    // header of the sale is not the truth of the money.
    expect(screen.getByText('Card')).toBeInTheDocument()
    expect(screen.queryByText('Split')).toBeNull()
  })

  it('writes that the invoice was split, and the methods of the split', () => {
    render(
      <PaymentMethodCell
        headerMethod="cash"
        methods={['cash', 'card']}
        labels={LABELS}
        splitLabel="Split"
      />,
    )

    expect(screen.getByText('Split')).toBeInTheDocument()
    // The badge is a span and not a button: every button of a phone screen is
    // given a height of 44 pixels, and a badge of that height would break the
    // row of the invoice on a width of 390 pixels.
    expect(screen.getByText('Split').tagName).toBe('SPAN')
    // The methods are written under the badge, so a screen of touch, which
    // has no hover, reads them too. The tip of the badge names them as well.
    expect(screen.getAllByText('Cash + Card').length).toBeGreaterThan(0)
    // The cell of one method is gone: the invoice was not paid in cash only.
    expect(screen.queryByText('Cash')).toBeNull()
  })

  it('falls back to the method of the header when the invoice carries no payment row', () => {
    render(
      <PaymentMethodCell
        headerMethod="cash"
        methods={[]}
        labels={LABELS}
        splitLabel="Split"
      />,
    )

    // Old data: the invoice was paid before the tenders existed, so the
    // header is all there is.
    expect(screen.getByText('Cash')).toBeInTheDocument()
    expect(screen.queryByText('Split')).toBeNull()
  })

  it('keeps the method of the header of a return', () => {
    render(
      <PaymentMethodCell
        headerMethod="card"
        methods={['cash', 'card']}
        isReturn
        labels={LABELS}
        splitLabel="Split"
      />,
    )

    // A return keeps the method of its header (fix round 1): the header of a
    // return carries the method of the money that was paid back.
    expect(screen.getByText('Card')).toBeInTheDocument()
    expect(screen.queryByText('Split')).toBeNull()
  })

  it('opens the tip of the methods with a tap, and the tap does not open the row', async () => {
    const onRowPress = jest.fn()
    render(
      <div onClick={onRowPress}>
        <PaymentMethodCell
          headerMethod="cash"
          methods={['cash', 'card']}
          labels={LABELS}
          splitLabel="Split"
        />
      </div>,
    )

    const badge = screen.getByText('Split')
    fireEvent.click(badge)

    // The press stays inside the badge: the row of the invoice opens on a
    // press anywhere on it, and the badge is not the row.
    expect(onRowPress).not.toHaveBeenCalled()

    await waitFor(() => expect(screen.getByRole('tooltip')).toBeVisible())
    expect(screen.getByRole('tooltip')).toHaveTextContent('Cash + Card')
  })
})
