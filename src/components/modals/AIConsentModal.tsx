'use client'

import { useState } from 'react'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Sparkles, ExternalLink, Shield, Eye, ToggleRight } from 'lucide-react'
import Link from 'next/link'

interface AIConsentModalProps {
  isOpen: boolean
  onClose: () => void
  onAgree: () => void | Promise<void>
  processing?: boolean
}

export function AIConsentModal({
  isOpen,
  onClose,
  onAgree,
  processing = false,
}: AIConsentModalProps) {
  const [agreed, setAgreed] = useState(false)

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Enable AI Features" size="lg">
      <div className="space-y-5">
        {/* Header */}
        <div className="flex items-start gap-3 p-4 rounded-md bg-pp-accent-soft border border-pp-accent">
          <Sparkles className="w-5 h-5 text-pp-accent mt-0.5 shrink-0" />
          <div className="text-sm text-pp-accent-soft-fg">
            AI features include a chat assistant, business insights, smart suggestions during setup, letterhead generation, and error analysis.
          </div>
        </div>

        {/* Key points */}
        <div className="space-y-3">
          <h4 className="text-sm font-semibold text-pp-fg">How your data is used</h4>

          <div className="space-y-2.5">
            <div className="flex items-start gap-3">
              <Shield className="w-4 h-4 text-pp-success mt-0.5 shrink-0" />
              <p className="text-sm text-pp-fg-soft">
                AI features are powered by <strong>Google Gemini</strong> and <strong>DeepSeek</strong>. When you use AI features, relevant business data (e.g. sales summaries, error details) is sent to these providers for processing.
              </p>
            </div>

            <div className="flex items-start gap-3">
              <Eye className="w-4 h-4 text-pp-primary mt-0.5 shrink-0" />
              <p className="text-sm text-pp-fg-soft">
                These AI providers have their own data handling policies. We do not use your business data to train AI models, but the providers may process data according to their terms.
              </p>
            </div>

            <div className="flex items-start gap-3">
              <ToggleRight className="w-4 h-4 text-pp-warning mt-0.5 shrink-0" />
              <p className="text-sm text-pp-fg-soft">
                You can disable AI features at any time from your company settings. No data will be sent to AI providers while disabled.
              </p>
            </div>
          </div>
        </div>

        {/* Privacy link */}
        <div className="text-sm text-pp-fg-muted">
          For full details, see our{' '}
          <Link href="/privacy" target="_blank" className="text-pp-accent-soft-fg hover:underline inline-flex items-center gap-1 min-h-[44px] xl:min-h-0">
            Privacy Policy <ExternalLink className="w-3 h-3" />
          </Link>
        </div>

        {/* Checkbox */}
        <label className="flex items-start gap-3 min-h-[44px] xl:min-h-0 py-1 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={agreed}
            onChange={(e) => setAgreed(e.target.checked)}
            className="mt-0.5 h-4 w-4 rounded border-pp-border text-pp-accent focus:ring-pp-ring"
          />
          <span className="text-sm text-pp-fg-soft">
            I understand that business data may be processed by third-party AI providers and I consent to enabling AI features for this company.
          </span>
        </label>

        {/* Actions */}
        <div className="flex flex-wrap justify-end gap-3 pt-2">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={processing}
            className="h-auto min-h-[44px] xl:min-h-0"
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="brand"
            onClick={() => { if (isOpen) onAgree() }}
            disabled={!agreed || processing || !isOpen}
            className="h-auto min-h-[44px] xl:min-h-0 gap-2"
          >
            {processing ? (
              <>
                <span className="w-4 h-4 border-2 border-pp-accent-fg border-t-transparent rounded-full animate-spin" />
                Enabling...
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                I Agree &amp; Enable
              </>
            )}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
