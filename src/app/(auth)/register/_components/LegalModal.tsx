'use client'

import { useCallback, useRef } from 'react'
import { useTranslations } from 'next-intl'
import { X } from 'lucide-react'
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogTitle,
} from '@ui-sdk/react/dialog'
import { CONTACT_EMAILS } from '@/lib/config/contact'

interface LegalModalProps {
  isOpen: boolean
  onClose: () => void
  type: 'terms' | 'privacy'
}

export function LegalModal({ isOpen, onClose, type }: LegalModalProps) {
  const t = useTranslations('auth')
  const contentRef = useRef<HTMLDivElement>(null)

  // The dialog mounts its content afresh on every open, so the scroll
  // position goes back to the top with it.
  const setContentRef = useCallback((node: HTMLDivElement | null) => {
    contentRef.current = node
    if (node) node.scrollTop = 0
  }, [])

  return (
    <Dialog
      open={isOpen}
      modal
      closeOnOutsidePress
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      {/* Backdrop */}
      <DialogBackdrop className="bg-black/70 backdrop-blur-sm transition-opacity duration-200 data-starting-style:opacity-0 data-ending-style:opacity-0" />

      {/* Modal */}
      <DialogContent className="fixed inset-0 z-50 m-auto w-full max-w-2xl max-h-[85dvh] bg-zinc-900 border border-white/10 rounded-2xl shadow-2xl flex flex-col gap-0 p-0 overflow-hidden transition-all duration-200 data-starting-style:opacity-0 data-starting-style:scale-95 data-ending-style:opacity-0 data-ending-style:scale-95">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/10 flex-shrink-0">
          <DialogTitle className="m-0 text-lg font-bold text-white">
            {type === 'terms' ? t('legal.terms.title') : t('legal.privacy.title')}
          </DialogTitle>
          <DialogClose
            aria-label={t('common.close')}
            className="h-auto min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 p-1.5 border-0 bg-transparent rounded hover:bg-white/10 text-zinc-400 hover:text-white transition-colors"
          >
            <X size={20} />
          </DialogClose>
        </div>

        {/* Scrollable content */}
        <div ref={setContentRef} className="flex-1 overflow-y-auto px-6 py-5 overscroll-contain">
          {type === 'terms' ? <TermsContent /> : <PrivacyContent />}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-white/10 flex-shrink-0">
          <DialogClose className="w-full h-auto min-h-[44px] xl:min-h-0 py-2.5 px-4 border-0 bg-emerald-600 hover:bg-emerald-700 text-white font-medium rounded-md transition-colors text-sm">
            {t('common.close')}
          </DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** One clause of the legal text: a title, a paragraph or a list. */
function Clause({
  title,
  body,
  items,
}: {
  title: string
  body?: React.ReactNode
  items?: string[]
}) {
  return (
    <section>
      <h3 className="text-base font-semibold text-white mt-6 mb-2">{title}</h3>
      {body ? <p>{body}</p> : null}
      {items ? (
        <ul className="list-disc ps-5 space-y-1.5">
          {items.map((item: string) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}

function TermsContent() {
  const t = useTranslations('auth')

  return (
    <div className="prose max-w-none text-zinc-400 space-y-5 text-sm">
      <p className="text-xs text-zinc-500">{t('legal.terms.lastUpdated')}</p>

      <Clause title={t('legal.terms.acceptance.title')} body={t('legal.terms.acceptance.body')} />
      <Clause title={t('legal.terms.service.title')} body={t('legal.terms.service.body')} />
      <Clause title={t('legal.terms.trial.title')} items={t.raw('legal.terms.trial.items')} />
      <Clause title={t('legal.terms.pricing.title')} items={t.raw('legal.terms.pricing.items')} />
      <Clause title={t('legal.terms.payment.title')} items={t.raw('legal.terms.payment.items')} />
      <Clause title={t('legal.terms.cancellation.title')} items={t.raw('legal.terms.cancellation.items')} />
      <Clause title={t('legal.terms.registration.title')} items={t.raw('legal.terms.registration.items')} />
      <Clause title={t('legal.terms.ownership.title')} items={t.raw('legal.terms.ownership.items')} />
      <Clause title={t('legal.terms.ai.title')} items={t.raw('legal.terms.ai.items')} />
      <Clause title={t('legal.terms.storage.title')} items={t.raw('legal.terms.storage.items')} />
      <Clause
        title={t('legal.terms.acceptableUse.title')}
        body={t('legal.terms.acceptableUse.lead')}
        items={t.raw('legal.terms.acceptableUse.items')}
      />
      <Clause title={t('legal.terms.ip.title')} body={t('legal.terms.ip.body')} />
      <Clause title={t('legal.terms.availability.title')} body={t('legal.terms.availability.body')} />
      <Clause title={t('legal.terms.liability.title')} items={t.raw('legal.terms.liability.items')} />
      <Clause title={t('legal.terms.termination.title')} items={t.raw('legal.terms.termination.items')} />
      <Clause title={t('legal.terms.changes.title')} body={t('legal.terms.changes.body')} />
      <Clause title={t('legal.terms.law.title')} body={t('legal.terms.law.body')} />
      <Clause
        title={t('legal.terms.contact.title')}
        body={t.rich('legal.terms.contact.body', {
          email: CONTACT_EMAILS.support,
          mail: (chunks) => <bdi dir="ltr">{chunks}</bdi>,
        })}
      />
    </div>
  )
}

function PrivacyContent() {
  const t = useTranslations('auth')

  return (
    <div className="prose max-w-none text-zinc-400 space-y-5 text-sm">
      <p className="text-xs text-zinc-500">{t('legal.privacy.lastUpdated')}</p>

      <section>
        <h3 className="text-base font-semibold text-white mt-6 mb-2">{t('legal.privacy.collected.title')}</h3>

        <h4 className="text-sm font-medium text-zinc-300 mt-4 mb-1.5">{t('legal.privacy.collected.accountTitle')}</h4>
        <ul className="list-disc ps-5 space-y-1">
          {t.raw('legal.privacy.collected.accountItems').map((item: string) => (
            <li key={item}>{item}</li>
          ))}
        </ul>

        <h4 className="text-sm font-medium text-zinc-300 mt-4 mb-1.5">{t('legal.privacy.collected.businessTitle')}</h4>
        <ul className="list-disc ps-5 space-y-1">
          {t.raw('legal.privacy.collected.businessItems').map((item: string) => (
            <li key={item}>{item}</li>
          ))}
        </ul>

        <h4 className="text-sm font-medium text-zinc-300 mt-4 mb-1.5">{t('legal.privacy.collected.automaticTitle')}</h4>
        <ul className="list-disc ps-5 space-y-1">
          {t.raw('legal.privacy.collected.automaticItems').map((item: string) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </section>

      <section>
        <h3 className="text-base font-semibold text-white mt-6 mb-2">{t('legal.privacy.usage.title')}</h3>
        <ul className="list-disc ps-5 space-y-1.5">
          {t.raw('legal.privacy.usage.items').map((item: string) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
        <div className="mt-3 p-3 rounded bg-white/5 border border-white/10">
          <p className="text-xs text-zinc-300 font-medium mb-1.5">{t('legal.privacy.usage.notTitle')}</p>
          <ul className="list-disc ps-5 space-y-1 text-xs">
            {t.raw('legal.privacy.usage.notItems').map((item: string) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      </section>

      <Clause title={t('legal.privacy.storage.title')} items={t.raw('legal.privacy.storage.items')} />

      <section>
        <h3 className="text-base font-semibold text-white mt-6 mb-2">{t('legal.privacy.thirdParty.title')}</h3>
        <p className="mb-2">{t('legal.privacy.thirdParty.lead')}</p>
        <ul className="list-disc ps-5 space-y-1.5">
          {t.raw('legal.privacy.thirdParty.items').map((item: string) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </section>

      <Clause title={t('legal.privacy.ai.title')} items={t.raw('legal.privacy.ai.items')} />
      <Clause title={t('legal.privacy.cookies.title')} items={t.raw('legal.privacy.cookies.items')} />
      <Clause title={t('legal.privacy.communications.title')} items={t.raw('legal.privacy.communications.items')} />
      <Clause title={t('legal.privacy.retention.title')} items={t.raw('legal.privacy.retention.items')} />
      <Clause title={t('legal.privacy.rights.title')} items={t.raw('legal.privacy.rights.items')} />
      <Clause title={t('legal.privacy.children.title')} body={t('legal.privacy.children.body')} />
      <Clause title={t('legal.privacy.international.title')} body={t('legal.privacy.international.body')} />
      <Clause title={t('legal.privacy.changes.title')} body={t('legal.privacy.changes.body')} />
      <Clause
        title={t('legal.privacy.contact.title')}
        body={t.rich('legal.privacy.contact.body', {
          email: CONTACT_EMAILS.support,
          mail: (chunks) => <bdi dir="ltr">{chunks}</bdi>,
        })}
      />
    </div>
  )
}
