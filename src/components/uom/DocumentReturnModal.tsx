'use client'

import { useEffect, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Loader2 } from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import { Modal } from '@/components/ui/modal'
import { ReturnUnitSelector } from '@/components/uom/ReturnUnitSelector'
import {
  loadPurchaseReturnSourceLines,
  loadSaleReturnSourceLines,
  submitPurchaseReturn,
  type LoadReturnSourcesResult,
} from '@/lib/pos/return-sources'
import type {
  ReturnDocumentKind,
  ReturnPreviewData,
  ReturnPreviewRefusal,
  ReturnPreviewRequestPayload,
  ReturnSourceLine,
} from '@/lib/pos/return-cart'

export interface DocumentReturnModalProps {
  kind: ReturnDocumentKind
  documentId: string
  documentNo?: string | null
  currency: string
  isOpen: boolean
  onClose: () => void
  onReturnCreated?: (purchaseReturn: { id: string; purchaseNo?: string; total?: string }) => void
  onDocumentRefreshed?: () => Promise<void> | void
  fetchImpl?: typeof fetch
}

export function DocumentReturnModal({
  kind,
  documentId,
  documentNo,
  currency,
  isOpen,
  onClose,
  onReturnCreated,
  onDocumentRefreshed,
  fetchImpl,
}: DocumentReturnModalProps) {
  const t = useTranslations('pos.returnUnitSelector')
  const locale = useLocale()
  const [lines, setLines] = useState<ReturnSourceLine[]>([])
  const [effectiveCurrency, setEffectiveCurrency] = useState(currency)
  const [loading, setLoading] = useState(isOpen)
  const [error, setError] = useState(false)
  const [reason, setReason] = useState('')
  const [externalRefusal, setExternalRefusal] = useState<ReturnPreviewRefusal | null>(null)
  const [loadNonce, setLoadNonce] = useState(0)
  const [prevLoadKey, setPrevLoadKey] = useState<string | null>(null)
  const loadSeqRef = useRef(0)
  const controllerRef = useRef<AbortController | null>(null)

  const loadKey = isOpen ? `${kind}:${documentId}:${loadNonce}` : null

  if (loadKey !== prevLoadKey) {
    setPrevLoadKey(loadKey)
    if (!isOpen) {
      setReason('')
      setExternalRefusal(null)
      setLoading(false)
      setError(false)
    } else {
      setLoading(true)
      setError(false)
      setExternalRefusal(null)
      setLines([])
      setEffectiveCurrency(currency)
    }
  }

  useEffect(() => {
    if (!isOpen) {
      loadSeqRef.current += 1
      controllerRef.current?.abort()
      controllerRef.current = null
      return
    }
    loadSeqRef.current += 1
    const seq = loadSeqRef.current
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    const pending: Promise<LoadReturnSourcesResult> =
      kind === 'sale'
        ? loadSaleReturnSourceLines({
            saleId: documentId,
            locale,
            fetchImpl,
            signal: controller.signal,
          })
        : loadPurchaseReturnSourceLines({
            purchaseId: documentId,
            locale,
            fetchImpl,
            signal: controller.signal,
          })
    void pending
      .then((result) => {
        if (seq !== loadSeqRef.current) return
        setLoading(false)
        if (!result.ok) {
          setError(true)
          return
        }
        setLines(result.lines)
        if (result.currency) setEffectiveCurrency(result.currency)
      })
      .catch(() => {
        if (seq !== loadSeqRef.current) return
        setLoading(false)
        setError(true)
      })
    return () => {
      loadSeqRef.current += 1
      controller.abort()
      if (controllerRef.current === controller) {
        controllerRef.current = null
      }
    }
  }, [isOpen, kind, documentId, locale, fetchImpl, loadNonce])

  const handleRetry = () => {
    setLoadNonce((value) => value + 1)
  }

  const handleRefreshEntitlement = async () => {
    loadSeqRef.current += 1
    const seq = loadSeqRef.current
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    let result: LoadReturnSourcesResult
    try {
      result =
        kind === 'sale'
          ? await loadSaleReturnSourceLines({
              saleId: documentId,
              locale,
              fetchImpl,
              signal: controller.signal,
            })
          : await loadPurchaseReturnSourceLines({
              purchaseId: documentId,
              locale,
              fetchImpl,
              signal: controller.signal,
            })
    } catch {
      if (seq !== loadSeqRef.current) return
      setExternalRefusal({ status: 0, code: 'NETWORK_ERROR', stale: false })
      await onDocumentRefreshed?.()
      return
    }
    if (seq !== loadSeqRef.current) return
    if (!result.ok) {
      setExternalRefusal(result.refusal)
    } else {
      setLines(result.lines)
      setEffectiveCurrency(result.currency ?? currency)
      setExternalRefusal(null)
    }
    await onDocumentRefreshed?.()
  }

  const handleConfirmPurchaseReturn = async ({
    request,
    preview,
  }: {
    request: ReturnPreviewRequestPayload
    preview: ReturnPreviewData | null
  }): Promise<ReturnPreviewRefusal | null> => {
    if (kind !== 'purchase') return null
    const result = await submitPurchaseReturn({
      purchaseId: documentId,
      request,
      preview,
      reason,
      fetchImpl,
    })
    if (!result.ok) return result.refusal
    onReturnCreated?.(result.purchaseReturn)
    await onDocumentRefreshed?.()
    onClose()
    return null
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      size="lg"
      title={
        <span className="text-lg font-bold text-pp-fg">
          {kind === 'sale' ? t('saleReturnModalTitle') : t('purchaseReturnModalTitle')}
          {documentNo ? <> <bdi dir="ltr">{documentNo}</bdi></> : null}
        </span>
      }
    >
      {loading ? (
        <div
          data-testid="document-return-loading"
          role="status"
          className="flex items-center justify-center gap-2 py-8 text-sm text-pp-fg-muted"
        >
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          {t('loadingDocumentLines')}
        </div>
      ) : error ? (
        <div
          data-testid="document-return-error"
          role="alert"
          className="space-y-3 py-6 text-center text-sm text-pp-fg-muted"
        >
          <p>{t('loadDocumentLinesError')}</p>
          <Button
            type="button"
            data-variant="secondary"
            data-testid="document-return-retry"
            onClick={handleRetry}
            className="min-h-[44px] xl:min-h-0"
          >
            {t('retryLoadDocumentLines')}
          </Button>
        </div>
      ) : (
        <div className="space-y-4">
          {kind === 'purchase' && (
            <Field>
              <FieldLabel>{t('returnReasonLabel')}</FieldLabel>
              <Input
                data-testid="purchase-return-reason-input"
                maxLength={1000}
                placeholder={t('returnReasonPlaceholder')}
                value={reason}
                onValueChange={(value) => setReason(value)}
                onChange={(e) => setReason(e.target.value)}
              />
            </Field>
          )}
          <ReturnUnitSelector
            kind={kind}
            documentId={documentId}
            currency={effectiveCurrency || currency}
            lines={lines}
            externalRefusal={externalRefusal}
            fetchImpl={fetchImpl}
            onRefreshEntitlement={handleRefreshEntitlement}
            onConfirm={kind === 'purchase' ? handleConfirmPurchaseReturn : undefined}
          />
        </div>
      )}
    </Modal>
  )
}
