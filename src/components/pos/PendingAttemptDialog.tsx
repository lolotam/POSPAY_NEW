'use client'

import { AlertTriangle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog'

export interface PendingAttemptDialogProps {
  isOpen: boolean
  /**
   * Closing the dialog only hides it. The stored attempt survives a close: dropping it
   * needs the explicit discard, and the discard needs a confirmation of its own.
   */
  onClose: () => void
  /** Sends the stored request again, with the key it was stored with. */
  onResend: () => void
  /** Asks for the confirmation that drops the stored attempt. */
  onDiscard: () => void
  processing?: boolean
  /** The text that tells the cashier what the stored request is. */
  message?: string
}

/**
 * The recovery dialog of the POS (station 1.10).
 *
 * It offers three ways out of an unfinished checkout: resend the stored request with the same
 * key, discard the attempt (after a confirmation), or close the window and deal with it later.
 * Closing never drops the attempt: a lost answer must not turn into a second sale.
 */
export function PendingAttemptDialog({
  isOpen,
  onClose,
  onResend,
  onDiscard,
  processing = false,
  message = 'An earlier checkout was not confirmed. Resend it with the same request, or discard it.',
}: PendingAttemptDialogProps) {
  return (
    <Dialog
      isOpen={isOpen}
      onClose={processing ? () => {} : onClose}
      title="Unfinished Checkout"
      size="sm"
      closeOnBackdrop={!processing}
      closeOnEscape={!processing}
    >
      <DialogContent>
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-full shrink-0 bg-pp-warning-soft text-pp-warning">
            <AlertTriangle size={20} />
          </div>
          <p className="m-0 text-sm text-pp-fg">{message}</p>
        </div>
      </DialogContent>

      <DialogFooter className="flex-wrap">
        <Button
          type="button"
          variant="outline"
          size="mobile-lg"
          disabled={processing}
          onClick={onClose}
        >
          Close
        </Button>
        <Button
          type="button"
          variant="destructive"
          size="mobile-lg"
          disabled={processing}
          onClick={onDiscard}
        >
          Discard
        </Button>
        <Button
          type="button"
          size="mobile-lg"
          loading={processing}
          onClick={onResend}
        >
          Resend
        </Button>
      </DialogFooter>
    </Dialog>
  )
}
