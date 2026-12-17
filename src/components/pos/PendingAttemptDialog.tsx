'use client'

import type { ReactNode } from 'react'
import { AlertTriangle, Loader2 } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@ui-sdk/react/dialog'

export interface PendingAttemptDialogProps {
  isOpen: boolean
  /**
   * Closing the dialog only hides it. The stored attempt survives a close: dropping it
   * needs the explicit discard, and the discard needs a confirmation of its own.
   */
  onClose: () => void
  /** Sends the stored request again, with the key it was stored with. */
  onResend?: () => void
  children?: ReactNode
  /** Asks for the confirmation that drops the stored attempt. */
  onDiscard?: () => void
  processing?: boolean
  /** The text that tells the cashier what the stored request is. */
  message?: string
  resendLabel?: string
  aboveSplitPanel?: boolean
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
  message,
  resendLabel,
  aboveSplitPanel = false,
  children,
}: PendingAttemptDialogProps) {
  const t = useTranslations('posCheckout')
  // A caller may bring its own text; the default tells the cashier what the
  // stored request is.
  const text = message ?? t('pendingAttempt.defaultMessage')
  return (
    <Dialog
      open={isOpen}
      modal
      dismissible={!processing}
      closeOnOutsidePress={!processing}
      onOpenChange={(nextOpen, details) => {
        if (!nextOpen) {
          if (processing) {
            details.cancel()
            return
          }
          onClose()
        }
      }}
    >
      <DialogBackdrop style={aboveSplitPanel?{zIndex:100}:undefined} className="fixed inset-0 z-50 bg-[color:var(--pp-overlay)] transition-opacity data-starting-style:opacity-0 data-ending-style:opacity-0" />
      <DialogContent style={aboveSplitPanel?{zIndex:101}:undefined} className="fixed inset-0 z-50 m-auto flex h-fit max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-[420px] flex-col gap-4 overflow-x-hidden overflow-y-auto rounded-[var(--pp-radius-xl)] border border-pp-border bg-pp-surface p-4 text-pp-fg shadow-[var(--pp-shadow-lg)] sm:p-6">
        <DialogTitle className="m-0 text-start text-base font-semibold text-pp-fg">
          {t('pendingAttempt.title')}
        </DialogTitle>

        <div className="flex items-start gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-pp-warning-soft text-pp-warning">
            <AlertTriangle size={20} aria-hidden="true" />
          </div>
          <DialogDescription className="m-0 min-w-0 flex-1 break-words pt-0.5 text-start text-sm text-pp-fg-soft">
            {text}
            {!onDiscard && !children && <strong className="mt-1 block">{t('offlineCash.protected')}</strong>}
          </DialogDescription>
        </div>

        {children}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-pp-border pt-4">
          <DialogClose
            disabled={processing}
            render={
              <Button
                type="button"
                data-variant="secondary"
                disabled={processing}
                pendingAnnouncement=""
                className="h-auto min-h-[44px] rounded-[var(--pp-radius-md)] border border-pp-border-strong bg-pp-surface px-4 py-2 text-sm font-medium text-pp-fg hover:bg-pp-surface-2 disabled:cursor-not-allowed disabled:opacity-50"
              />
            }
          >
            {t('pendingAttempt.close')}
          </DialogClose>
          {onDiscard && (<Button
            type="button"
            data-variant="danger"
            disabled={processing}
            pendingAnnouncement=""
            onClick={() => {
              onDiscard()
            }}
            className="h-auto min-h-[44px] rounded-[var(--pp-radius-md)] border border-pp-danger bg-pp-danger px-4 py-2 text-sm font-medium text-pp-surface hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {t('pendingAttempt.discard')}
          </Button>)}
          {onResend && <Button
            type="button"
            data-variant="primary" data-testid="pending-resend"
            disabled={processing}
            aria-busy={processing || undefined}
            pendingAnnouncement=""
            onClick={() => {
              onResend()
            }}
            className="inline-flex h-auto min-h-[44px] items-center justify-center gap-2 rounded-[var(--pp-radius-md)] border border-pp-primary bg-pp-primary px-4 py-2 text-sm font-medium text-pp-primary-fg hover:bg-pp-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            {processing && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
            {resendLabel ?? t('pendingAttempt.resend')}
          </Button>}
        </div>
      </DialogContent>
    </Dialog>
  )
}
