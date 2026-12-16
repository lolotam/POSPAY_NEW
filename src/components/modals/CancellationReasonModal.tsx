'use client'
import { Button as StationButton } from '@ui-sdk/react/button'
import { Textarea as StationTextarea } from '@ui-sdk/react/textarea'

import { useState, useEffect, useMemo } from 'react'
import { useTranslations } from 'next-intl'
import { Modal } from '@/components/ui/modal'
import { BUILTIN_REASONS, BUILTIN_REASON_SETS, type BuiltinReasonSet, restaurantReasonKey, salesInvoiceReasonKey } from '@/components/modals/cancellation-reasons'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { AlertTriangle } from 'lucide-react'

interface CancellationReasonModalProps {
  isOpen: boolean
  onClose: () => void
  onConfirm: (reason: string) => void
  title?: string
  itemName?: string
  processing?: boolean
  warningMessage?: string
  infoMessage?: string
  children?: React.ReactNode
  confirmDisabled?: boolean // Additional validation from parent
  documentType?: string // If provided, fetches tenant-specific reasons from API
  // The order of the restaurant carries the captions of the restaurant. Only
  // the callers of that order set it: a layaway or a purchase order of a
  // restaurant tenant keeps the text of the tenant.
  listedOnly?: boolean
  restaurantCaptions?: boolean
  salesInvoiceCaptions?: boolean
  // The built-in reasons offered when the tenant has none: the service list
  // by default, or the list of a stock count or a stock transfer.
  builtinSet?: BuiltinReasonSet
  // The captions of a decision that is not a cancellation (a rejection):
  // each one falls back to the caption of the cancellation.
  captions?: { confirmTitle?: string; body?: string; reasonLabel?: string; keep?: string; confirm?: string; processing?: string }
}

/**
 * A reason option keeps the value that reaches `onConfirm` apart from the
 * caption shown to the user. Built-in captions translate; tenant reasons keep
 * their own text. The free-text option has its own id, so a tenant reason
 * named "Other" never collides with it.
 */
interface ReasonOption {
  id: string
  value: string
  label: string
  source: 'builtin' | 'tenant'
  freeText?: boolean
}

const FREE_TEXT_ID = 'free-text'

export function CancellationReasonModal({
  isOpen,
  onClose,
  onConfirm,
  title,
  itemName,
  processing = false,
  warningMessage,
  infoMessage,
  children,
  confirmDisabled = false,
  documentType,
  restaurantCaptions = false,
  salesInvoiceCaptions = false,
  listedOnly = false,
  builtinSet = 'service',
  captions,
}: CancellationReasonModalProps) {
  const t = useTranslations('sales')
  // The restaurant carries its own reasons (the seed of the setup): they are
  // known to this product, so they carry a caption. The caption belongs to
  // the order of the restaurant: the caller of that order says so, because
  // the kind of the document alone does not tell it apart (a layaway asks
  // for the reasons of a sales order, but it is not an order of the
  // restaurant). A document of another kind (a layaway, a purchase order, an
  // invoice, a work order) keeps the text the tenant gave it, the way it
  // does for every other tenant.
  const company = useCompanyOptional()
  const isRestaurantOrder =
    company?.businessType === 'restaurant' && restaurantCaptions
  const [selectedId, setSelectedId] = useState('')
  const [customReason, setCustomReason] = useState('')
  const [tenantReasons, setTenantReasons] = useState<string[] | null>(null)
  const [loadingReasons, setLoadingReasons] = useState(false)

  // Built-in reasons keep their English value for `onConfirm`; only the
  // caption is translated. The list of the reasons and their captions live
  // in one place, so a screen that shows a stored reason shows the caption
  // of the reason too (QA-047).
  const builtinOptions = useMemo<ReasonOption[]>(
    () =>
      BUILTIN_REASON_SETS[builtinSet].map((name) => ({
        id: `builtin:${name}`,
        value: BUILTIN_REASONS[name].value,
        label: t(BUILTIN_REASONS[name].key),
        source: 'builtin' as const,
      })),
    [t, builtinSet]
  )

  // Fetch tenant-specific reasons when modal opens
  useEffect(() => {
    if (!isOpen || !documentType) return

    let cancelled = false
    queueMicrotask(() => setLoadingReasons(true))

    fetch(`/api/cancellation-reasons?documentType=${encodeURIComponent(documentType)}`)
      .then(res => res.ok ? res.json() : [])
      .then((data: { reason: string }[]) => {
        if (cancelled) return
        if (data.length > 0) {
          setTenantReasons(data.map(d => d.reason))
        } else {
          setTenantReasons(null)
        }
      })
      .catch(() => {
        if (!cancelled) setTenantReasons(null)
      })
      .finally(() => {
        if (!cancelled) setLoadingReasons(false)
      })

    return () => { cancelled = true }
  }, [isOpen, documentType])

  // Reset form when modal opens - intentional prop->state sync for modal pattern
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (isOpen) {
      setSelectedId('')
      setCustomReason('')
    }
  }, [isOpen])
  /* eslint-enable react-hooks/set-state-in-effect */

  // The opted-in document types localize recognized reason captions, preserving
  // tenant-entered text for unrecognized reasons and submitting the original value.
  const options = useMemo<ReasonOption[]>(() => {
    const base = tenantReasons
      ? tenantReasons.map((reason, index) => {
          const key = isRestaurantOrder
            ? restaurantReasonKey(reason)
            : salesInvoiceCaptions ? salesInvoiceReasonKey(reason) : null
          return {
            id: `tenant:${index}`,
            value: reason,
            label: key ? t(key) : reason,
            source: 'tenant' as const,
          }
        })
      : builtinOptions

    if (listedOnly) return base
    return [
      ...base,
      { id: FREE_TEXT_ID, value: '', label: t('cancellation.other'), source: 'builtin', freeText: true },
    ]
  }, [tenantReasons, builtinOptions, t, isRestaurantOrder, salesInvoiceCaptions, listedOnly])

  // Derive reason from the selected option and customReason
  const reason = useMemo(() => {
    if (selectedId === FREE_TEXT_ID) {
      return customReason
    }
    return options.find(option => option.id === selectedId)?.value ?? ''
  }, [selectedId, customReason, options])

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!reason.trim()) return
    onConfirm(reason.trim())
  }

  const withdrawal = isRestaurantOrder && listedOnly
  const modalTitle = title ?? (withdrawal ? t('cancellation.withdrawal.title') : t('cancellation.defaultTitle'))
  const labels = withdrawal ? {
    confirmTitle: t('cancellation.withdrawal.question'),
    body: t('cancellation.withdrawal.body'),
    keep: t('cancellation.withdrawal.keep'),
    confirm: t('cancellation.withdrawal.confirm'),
    processing: t('cancellation.withdrawal.processing'),
    ...captions,
  } : captions

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={modalTitle} size="md">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="flex items-start gap-3 p-4 bg-pp-danger-soft border border-pp-danger rounded-pp-sm">
          <AlertTriangle className="text-pp-danger shrink-0 mt-0.5" size={24} />
          <div>
            <p className="text-pp-danger font-semibold text-lg">{labels?.confirmTitle ?? t('cancellation.confirmTitle')}</p>
            {itemName && (
              <p className="text-pp-danger font-medium mt-1">{itemName}</p>
            )}
            <p className="text-pp-danger text-sm mt-2">{labels?.body ?? t('cancellation.body')}</p>
          </div>
        </div>

        {warningMessage && (
          <div className="p-3 bg-pp-warning-soft border border-pp-warning rounded-pp-sm">
            <p className="text-pp-warning text-sm font-medium">{warningMessage}</p>
          </div>
        )}

        {infoMessage && (
          <div className="p-3 bg-pp-info-soft border border-pp-info rounded-pp-sm">
            <p className="text-pp-primary text-sm">{infoMessage}</p>
          </div>
        )}

        {children}

        <div>
          <label className="block text-sm font-medium mb-2">{labels?.reasonLabel ?? t(listedOnly ? 'cancellation.withdrawalReason' : 'cancellation.reasonLabel')}</label>
          {loadingReasons ? (
            <div className="grid grid-cols-2 gap-2 mb-3">
              {Array.from({ length: 6 }).map((_, i) => (
                <div
                  key={i}
                  className="h-10 rounded-pp-sm border border-pp-border bg-pp-surface-2 animate-pulse"
                />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2 mb-3">
              {options.map((option) => (
                <StationButton
                  key={option.id}
                  type="button"
                  onClick={() => setSelectedId(option.id)}
                  className={`max-lg:min-h-[44px] max-lg:min-w-[44px] px-3 py-2 text-sm rounded-pp-sm border text-start transition-colors ${ selectedId === option.id ? 'border-pp-danger bg-pp-danger-soft text-pp-danger' : 'border-pp-border hover:border-pp-border hover:bg-pp-surface-2' }`}
                >
                  {option.label}
                </StationButton>
              ))}
            </div>
          )}

          {selectedId === FREE_TEXT_ID && (
            <div className="mt-3">
              <label className="block text-sm font-medium mb-1">{t('cancellation.specify')}</label>
              <StationTextarea
                value={customReason}
                onChange={(e) => setCustomReason(e.target.value)}
                className="max-lg:min-h-[44px] max-lg:min-w-[44px] w-full px-3 py-2 border rounded-pp-sm focus:outline-none focus:ring-2 focus:ring-pp-ring"
                placeholder={t('cancellation.specifyPlaceholder')}
                rows={3}
                autoFocus
                required
              />
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 pt-4 border-t">
          <StationButton
            type="button"
            onClick={onClose}
            disabled={processing}
            className="max-lg:min-h-[44px] max-lg:min-w-[44px] px-4 py-2 border rounded-pp-sm hover:bg-pp-surface-2 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {labels?.keep ?? t('cancellation.keep')}
          </StationButton>
          <StationButton
            type="submit"
            disabled={!reason.trim() || processing || confirmDisabled}
            className="max-lg:min-h-[44px] max-lg:min-w-[44px] px-4 py-2 bg-pp-danger text-pp-primary-fg rounded-pp-sm hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {processing ? (labels?.processing ?? t('cancellation.cancelling')) : (labels?.confirm ?? t('cancellation.cancel'))}
          </StationButton>
        </div>
      </form>
    </Modal>
  )
}
