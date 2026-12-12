'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@ui-sdk/react/dialog'
import { Button } from '@ui-sdk/react/button'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { Check, ExternalLink, Eye, Shield, Sparkles, ToggleRight, X } from 'lucide-react'
import Link from 'next/link'

interface AIConsentModalProps {
  isOpen: boolean
  onClose: () => void
  onAgree: () => void | Promise<void>
  processing?: boolean
}

/**
 * The consent of the company for the AI features. The dialog is owned by one
 * component so both entry points (the company settings and the creation of a
 * company) show the same text and the same consent payload.
 */
export function AIConsentModal({
  isOpen,
  onClose,
  onAgree,
  processing = false,
}: AIConsentModalProps) {
  const t = useTranslations('settings')
  const [agreed, setAgreed] = useState(false)

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogBackdrop className="fixed inset-0 z-50 bg-[color:var(--pp-overlay)] transition-opacity data-starting-style:opacity-0 data-ending-style:opacity-0" />
      <DialogContent className="fixed inset-0 z-50 m-auto flex h-fit max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-2xl flex-col gap-4 overflow-x-hidden overflow-y-auto rounded-[var(--pp-radius-xl)] border border-pp-border bg-pp-surface p-4 text-pp-fg shadow-[var(--pp-shadow-lg)] sm:p-6">
        <DialogTitle className="m-0 text-base font-semibold text-pp-fg pe-10">
          {t('aiConsent.title')}
        </DialogTitle>
        <DialogClose
          className="absolute top-2 end-2 inline-flex min-h-[44px] min-w-[44px] xl:min-h-8 xl:min-w-8 items-center justify-center rounded-pp-sm border-0 bg-transparent p-1 text-pp-fg-muted transition-colors hover:bg-pp-surface-2 hover:text-pp-fg"
          aria-label={t('common.closeDialog')}
        >
          <X size={18} className="size-[18px]" aria-hidden="true" />
        </DialogClose>

        <div className="space-y-5">
          {/* Header */}
          <div className="flex items-start gap-3 rounded-md border border-pp-accent bg-pp-accent-soft p-4">
            <Sparkles className="mt-0.5 w-5 h-5 shrink-0 text-pp-accent" aria-hidden="true" />
            <DialogDescription className="m-0 text-sm text-pp-accent-soft-fg">
              {t('aiConsent.intro')}
            </DialogDescription>
          </div>

          {/* Key points */}
          <div className="space-y-3">
            <h4 className="text-sm font-semibold text-pp-fg">{t('aiConsent.dataUsageHeading')}</h4>

            <div className="space-y-2.5">
              <div className="flex items-start gap-3">
                <Shield className="mt-0.5 w-4 h-4 shrink-0 text-pp-success" aria-hidden="true" />
                <p className="text-sm text-pp-fg-soft">
                  {t.rich('aiConsent.providersBody', {
                    gemini: (chunks) => (
                      <bdi dir="ltr">
                        <strong>{chunks}</strong>
                      </bdi>
                    ),
                    deepseek: (chunks) => (
                      <bdi dir="ltr">
                        <strong>{chunks}</strong>
                      </bdi>
                    ),
                  })}
                </p>
              </div>

              <div className="flex items-start gap-3">
                <Eye className="mt-0.5 w-4 h-4 shrink-0 text-pp-primary" aria-hidden="true" />
                <p className="text-sm text-pp-fg-soft">{t('aiConsent.providersPolicy')}</p>
              </div>

              <div className="flex items-start gap-3">
                <ToggleRight className="mt-0.5 w-4 h-4 shrink-0 text-pp-warning" aria-hidden="true" />
                <p className="text-sm text-pp-fg-soft">{t('aiConsent.disableHint')}</p>
              </div>
            </div>
          </div>

          {/* Privacy link */}
          <div className="text-sm text-pp-fg-muted">
            {t('aiConsent.privacyPrefix')}{' '}
            <Link
              href="/privacy"
              target="_blank"
              className="inline-flex min-h-[44px] xl:min-h-0 items-center gap-1 text-pp-accent-soft-fg hover:underline"
            >
              {t('aiConsent.privacyPolicy')}
              <ExternalLink className="w-3 h-3" aria-hidden="true" />
            </Link>
          </div>

          {/* Checkbox */}
          <label className="flex min-h-[44px] xl:min-h-0 cursor-pointer select-none items-start gap-3 py-1">
            <Checkbox
              checked={agreed}
              onCheckedChange={(checked) => setAgreed(checked === true)}
              className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded border border-pp-border-strong bg-pp-surface text-pp-primary-fg transition-colors data-checked:border-pp-primary data-checked:bg-pp-primary"
            >
              <CheckboxIndicator>
                <Check size={12} className="size-[12px]" aria-hidden="true" />
              </CheckboxIndicator>
            </Checkbox>
            <span className="text-sm text-pp-fg-soft">{t('aiConsent.consentLabel')}</span>
          </label>

          {/* Actions */}
          <div className="flex flex-wrap justify-end gap-3 pt-2">
            <Button
              type="button"
              data-variant="secondary"
              onClick={onClose}
              disabled={processing}
              className="h-auto min-h-[44px] xl:min-h-0"
            >
              {t('aiConsent.cancel')}
            </Button>
            <Button
              type="button"
              data-variant="accent"
              onClick={() => {
                if (isOpen) onAgree()
              }}
              disabled={!agreed || processing || !isOpen}
              className="h-auto min-h-[44px] xl:min-h-0 gap-2"
            >
              {processing ? (
                <>
                  <span className="w-4 h-4 border-2 border-pp-accent-fg border-t-transparent rounded-full animate-spin" aria-hidden="true" />
                  {t('aiConsent.enabling')}
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" aria-hidden="true" />
                  {t('aiConsent.agree')}
                </>
              )}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
