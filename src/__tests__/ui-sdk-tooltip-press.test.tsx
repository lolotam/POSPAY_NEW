/**
 * The tooltip that opens with a press (fix round 2, P2-3).
 *
 * A screen of touch has no hover, so the reason of the blocked void reaches
 * the user through a tooltip that opens and closes with the press of the
 * finger. This test pins the two rules the screens of the sale rely on: the
 * tap opens the tip, and a press whose default is prevented does not.
 */

import * as React from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/react/tooltip'

/** Waits a moment, so a tip that was never going to open has time to open. */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 60))
  })
}

/**
 * The tap of a finger.
 *
 * A finger on a screen of touch sends the pointer events, and the browser
 * sends the mouse events and the click for the finger afterwards.
 */
function tap(element: HTMLElement): void {
  fireEvent.pointerDown(element, { pointerType: 'touch', pointerId: 1, isPrimary: true, button: 0 })
  fireEvent.pointerUp(element, { pointerType: 'touch', pointerId: 1, isPrimary: true, button: 0 })
  fireEvent.click(element)
}

describe('The tooltip that opens with a press', () => {
  it('opens with the tap of a finger', async () => {
    render(
      <Tooltip toggleable>
        <TooltipTrigger aria-label="reason">Void</TooltipTrigger>
        <TooltipContent>This invoice has an active return and cannot be voided</TooltipContent>
      </Tooltip>,
    )

    const trigger = screen.getByRole('button', { name: 'reason' })
    expect(screen.queryByRole('tooltip')).toBeNull()

    tap(trigger)

    await waitFor(() => expect(screen.getByRole('tooltip')).toBeVisible())
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      'This invoice has an active return and cannot be voided',
    )
  })

  it('stays closed when the press of the button is prevented', async () => {
    render(
      <Tooltip toggleable>
        <TooltipTrigger
          aria-label="reason"
          onClick={(event) => {
            event.preventDefault()
          }}
        >
          Void
        </TooltipTrigger>
        <TooltipContent>reason</TooltipContent>
      </Tooltip>,
    )

    const trigger = screen.getByRole('button', { name: 'reason' })
    tap(trigger)
    await settle()

    expect(screen.queryByRole('tooltip')).toBeNull()
  })
})
