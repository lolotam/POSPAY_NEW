'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { AlertCircle, Check, ChevronDown, Loader2, RefreshCw } from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
  type ListData,
} from '@ui-sdk/react/select'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { displayMoney } from '@/lib/utils/money-values'
import {
  buildReturnPreviewPayload,
  createInitialReturnSelections,
  createReturnPreviewController,
  getEligibleReturnUnits,
  indexPreviewLines,
  isInvalidQuantityInput,
  isSaleReturnPreview,
  isStaleReturnRefusal,
  isZeroQuantityText,
  reconcileReturnSelections,
  type CompatibleReturnUnitOption,
  type ReturnDocumentKind,
  type ReturnLineSelection,
  type ReturnPreviewData,
  type ReturnPreviewRefusal,
  type ReturnPreviewRefundPayment,
  type ReturnPreviewRequestPayload,
  type ReturnSourceLine,
  type SplitBillOwnership,
} from '@/lib/pos/return-cart'

const KNOWN_METHODS: Record<string, true> = {
  cash: true,
  card: true,
  knet: true,
  bank_transfer: true,
  gift_card: true,
  credit: true,
  online: true,
  other: true,
}

const KNOWN_REFUSAL_CODES: Record<string, true> = {
  UOM_AUTH_REQUIRED: true,
  UOM_PERMISSION_DENIED: true,
  UOM_REFERENCE_INVALID: true,
  UOM_ITEM_MISMATCH: true,
  UOM_UNIT_REQUIRED: true,
  UOM_UNIT_INACTIVE: true,
  UOM_CONTEXT_NOT_ALLOWED: true,
  UOM_INCOMPATIBLE_UNIT: true,
  UOM_CONFIG_STALE: true,
  UOM_QTY_INVALID: true,
  UOM_QTY_INCREMENT: true,
  UOM_QTY_NOT_REPRESENTABLE: true,
  UOM_QTY_NOT_DIVISIBLE: true,
  UOM_QTY_OVERFLOW: true,
  UOM_FACTOR_MISMATCH: true,
  UOM_BASE_QTY_MISMATCH: true,
  UOM_SNAPSHOT_INVALID: true,
  INSUFFICIENT_STOCK: true,
  UOM_ORIGINAL_LINE_REQUIRED: true,
  RETURN_LINE_NOT_IN_SALE: true,
  UOM_RETURN_LINE_MISMATCH: true,
  RETURN_ITEM_OVER_QUANTITY: true,
  RETURN_ITEM_ALREADY_RETURNED: true,
  SALE_FULLY_RETURNED: true,
  UOM_SUPPLIER_RETURN_OVER_QUANTITY: true,
  UOM_SERIAL_COUNT_MISMATCH: true,
  UOM_SERIAL_INVALID: true,
  SPLIT_SERIAL_UNAVAILABLE: true,
  UOM_TOTAL_MISMATCH: true,
  UOM_RECEIPT_MISMATCH: true,
  UOM_PRICE_INVALID: true,
  REFUND_SPLIT_OVER_CAP: true,
  OPEN_SHIFT_REQUIRED: true,
  SHIFT_NOT_OPEN: true,
  GL_ACCOUNTS_MISSING: true,
  GIFT_CARD_NOT_RETURNABLE: true,
  NETWORK_ERROR: true,
  CONFLICT: true,
  UNKNOWN: true,
}

function isReturnPreviewRefusal(value: unknown): value is ReturnPreviewRefusal {
  return value !== null && typeof value === 'object' && 'status' in value && 'stale' in value
}

function toThrownRefusal(error: unknown): ReturnPreviewRefusal {
  const nested =
    error !== null &&
    typeof error === 'object' &&
    'refusal' in error &&
    (error as { refusal?: unknown }).refusal !== null &&
    typeof (error as { refusal?: unknown }).refusal === 'object'
      ? (error as { refusal?: unknown }).refusal
      : error
  if (nested !== null && typeof nested === 'object') {
    const record = nested as Record<string, unknown>
    const code = typeof record.code === 'string' && record.code.length > 0 ? record.code : null
    const status = typeof record.status === 'number' ? record.status : 0
    if (code !== null || typeof record.status === 'number' || typeof record.stale === 'boolean') {
      const stale =
        typeof record.stale === 'boolean' ? record.stale : isStaleReturnRefusal(code, status)
      return { status, code, stale }
    }
  }
  return { status: 0, code: 'UNKNOWN', stale: false }
}

function isNonZeroAmount(value: string): boolean {
  return value.trim() !== '' && !isZeroQuantityText(value)
}

export interface ReturnUnitSelectorProps {
  kind: ReturnDocumentKind
  documentId: string
  currency: string
  lines: readonly ReturnSourceLine[]
  initialSelections?: Readonly<Record<string, ReturnLineSelection>>
  refundPayments?: readonly ReturnPreviewRefundPayment[]
  externalRefusal?: ReturnPreviewRefusal | null
  disabled?: boolean
  fetchImpl?: typeof fetch
  onSelectionsChange?: (selections: Record<string, ReturnLineSelection>) => void
  onPreviewChange?: (preview: ReturnPreviewData | null) => void
  onRefusalChange?: (refusal: ReturnPreviewRefusal | null) => void
  onRefreshEntitlement?: () => Promise<void> | void
  onConfirm?: (args: {
    request: ReturnPreviewRequestPayload
    preview: ReturnPreviewData | null
  }) => Promise<ReturnPreviewRefusal | null | void> | ReturnPreviewRefusal | null | void
  className?: string
}

export function ReturnUnitSelector({
  kind,
  documentId,
  currency,
  lines,
  initialSelections,
  refundPayments,
  externalRefusal,
  disabled = false,
  fetchImpl,
  onSelectionsChange,
  onPreviewChange,
  onRefusalChange,
  onRefreshEntitlement,
  onConfirm,
  className,
}: ReturnUnitSelectorProps) {
  const t = useTranslations('pos.returnUnitSelector')
  const moneyLocale = useMoneyLocale()

  const onSelectionsChangeRef = useRef(onSelectionsChange)
  const onPreviewChangeRef = useRef(onPreviewChange)
  const onRefusalChangeRef = useRef(onRefusalChange)
  const onRefreshEntitlementRef = useRef(onRefreshEntitlement)
  const fetchImplRef = useRef(fetchImpl)

  useEffect(() => {
    onSelectionsChangeRef.current = onSelectionsChange
    onPreviewChangeRef.current = onPreviewChange
    onRefusalChangeRef.current = onRefusalChange
    onRefreshEntitlementRef.current = onRefreshEntitlement
    fetchImplRef.current = fetchImpl
  })

  const [controller] = useState(() =>
    createReturnPreviewController({
      fetchImpl: (...args) => (fetchImplRef.current ?? fetch)(...args),
    }),
  )

  useEffect(() => () => controller.cancel(), [controller])

  const [selections, setSelections] = useState<Record<string, ReturnLineSelection>>(() =>
    initialSelections
      ? reconcileReturnSelections(lines, initialSelections)
      : createInitialReturnSelections(lines),
  )
  const selectionsRef = useRef(selections)
  const [preview, setPreview] = useState<ReturnPreviewData | null>(null)
  const [previewPending, setPreviewPending] = useState(false)
  const [previewRefusal, setPreviewRefusal] = useState<ReturnPreviewRefusal | null>(null)
  const [postRefusal, setPostRefusal] = useState<ReturnPreviewRefusal | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [refreshNonce, setRefreshNonce] = useState(0)
  const [previewKey, setPreviewKey] = useState<string | null>(null)
  const postRefusalRef = useRef<ReturnPreviewRefusal | null>(postRefusal)
  const previewRefusalRef = useRef<ReturnPreviewRefusal | null>(previewRefusal)
  const externalRefusalRef = useRef<ReturnPreviewRefusal | null>(externalRefusal ?? null)
  const lastEmittedRefusalRef = useRef<ReturnPreviewRefusal | null>(null)
  const prevDocumentRef = useRef({ kind, documentId })

  const emitRefusalChange = (next: ReturnPreviewRefusal | null) => {
    if (next === null && lastEmittedRefusalRef.current === null) return
    lastEmittedRefusalRef.current = next
    onRefusalChangeRef.current?.(next)
  }

  useEffect(() => {
    postRefusalRef.current = postRefusal
    previewRefusalRef.current = previewRefusal
    externalRefusalRef.current = externalRefusal ?? null
  }, [postRefusal, previewRefusal, externalRefusal])

  useEffect(() => {
    if (
      prevDocumentRef.current.kind === kind &&
      prevDocumentRef.current.documentId === documentId
    ) {
      return
    }
    prevDocumentRef.current = { kind, documentId }
    controller.cancel()
    postRefusalRef.current = null
    setPostRefusal(null)
    previewRefusalRef.current = null
    setPreviewRefusal(null)
    setPreview(null)
    setPreviewKey(null)
    onPreviewChangeRef.current?.(null)
    if (
      postRefusalRef.current === null &&
      previewRefusalRef.current === null &&
      externalRefusalRef.current === null
    ) {
      emitRefusalChange(null)
    }
    // controller is stable via state and emitRefusalChange is ref-backed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, documentId])

  useEffect(() => {
    selectionsRef.current = selections
  }, [selections])

  useEffect(() => {
    setSelections((prev) => {
      const reconciled = reconcileReturnSelections(lines, prev)
      selectionsRef.current = reconciled
      return reconciled
    })
  }, [lines])

  const lineLabels = useMemo(() => {
    const counts = new Map<string, number>()
    for (const line of lines) {
      const key = `${line.itemName}::${line.originalUnitCode}`
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    const labels = new Map<string, string>()
    lines.forEach((line, index) => {
      const key = `${line.itemName}::${line.originalUnitCode}`
      labels.set(
        line.originalLineId,
        (counts.get(key) ?? 0) > 1
          ? t('lineDisambiguatorIndexed', {
              name: line.itemName,
              unit: line.originalUnitCode,
              index: index + 1,
            })
          : t('lineDisambiguator', { name: line.itemName, unit: line.originalUnitCode }),
      )
    })
    return labels
  }, [lines, t])

  const payload = useMemo(
    () =>
      buildReturnPreviewPayload({
        kind,
        lines,
        selections,
        refundPayments,
      }),
    [kind, lines, selections, refundPayments],
  )
  const entitlementKey = lines.map((line) => [
    line.originalLineId,
    line.remainingBaseQuantity,
    line.originalUnitVersion,
  ])
  const hasExternalRefusal = externalRefusal != null
  const payloadKey = JSON.stringify({
    kind,
    documentId,
    refreshNonce,
    entitlementKey,
    hasExternalRefusal,
    payload,
  })
  const hasFreshPreview = preview !== null && previewKey === payloadKey

  useEffect(() => {
    if (externalRefusal != null) {
      controller.cancel()
      setPreview(null)
      setPreviewKey(null)
      setPreviewPending(false)
      previewRefusalRef.current = null
      setPreviewRefusal(null)
      onPreviewChangeRef.current?.(null)
      return
    }
    if (!payload) {
      controller.cancel()
      setPreview(null)
      setPreviewKey(null)
      previewRefusalRef.current = null
      setPreviewRefusal(null)
      setPreviewPending(false)
      onPreviewChangeRef.current?.(null)
      if (
        postRefusalRef.current === null &&
        previewRefusalRef.current === null &&
        externalRefusalRef.current === null
      ) {
        emitRefusalChange(null)
      }
      return
    }
    const requestPayload = payload
    let active = true
    setPreviewPending(true)
    previewRefusalRef.current = null
    setPreviewRefusal(null)
    void (async () => {
      const outcome = await controller.request({ kind, documentId, payload: requestPayload })
      if (!active) return
      if (!outcome.ok && outcome.aborted) return
      setPreviewPending(false)
      if (outcome.ok) {
        setPreview(outcome.data)
        setPreviewKey(payloadKey)
        previewRefusalRef.current = null
        setPreviewRefusal(null)
        onPreviewChangeRef.current?.(outcome.data)
        if (
          postRefusalRef.current === null &&
          previewRefusalRef.current === null &&
          externalRefusalRef.current === null
        ) {
          emitRefusalChange(null)
        }
      } else {
        setPreview(null)
        setPreviewKey(null)
        previewRefusalRef.current = outcome.refusal
        setPreviewRefusal(outcome.refusal)
        onPreviewChangeRef.current?.(null)
        emitRefusalChange(outcome.refusal)
      }
    })()
    return () => {
      active = false
    }
    // payloadKey serializes kind, documentId, refreshNonce, entitlementKey, hasExternalRefusal, and payload; controller is stable via ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payloadKey])

  const previewLineIndex = useMemo(() => indexPreviewLines(preview), [preview])

  const hasAnyInvalidQty = useMemo(
    () =>
      lines.some(
        (line) =>
          !isZeroQuantityText(line.remainingBaseQuantity) &&
          isInvalidQuantityInput(selections[line.originalLineId]?.quantity ?? ''),
      ),
    [lines, selections],
  )

  const activeRefusal = postRefusal ?? externalRefusal ?? previewRefusal
  const salePreview = preview !== null && isSaleReturnPreview(preview) ? preview : null
  const authoritativeTotal = preview
    ? kind === 'sale'
      ? (preview.totals.refund ?? preview.totals.netRefund ?? '0')
      : (preview.totals.supplierCredit ?? preview.totals.netRefund ?? '0')
    : '0'

  const money = (amount: string) =>
    displayMoney(amount, currency, { symbol: true, locale: moneyLocale })

  const unitOptionLabel = (option: CompatibleReturnUnitOption, line: ReturnSourceLine) => {
    const isOriginal =
      option.isOriginalUnit === true ||
      option.itemUnitId.toLowerCase() === line.originalItemUnitId.toLowerCase()
    if (!option.isActive && isOriginal) {
      return t('unitOptionHistoricalInactive', { code: option.unitCode })
    }
    if (
      option.isBase ||
      option.conversionFactor === '1' ||
      option.conversionFactor === '1.000000000'
    ) {
      return t('unitOptionBase', { code: option.unitCode })
    }
    return t('unitOptionConverted', {
      code: option.unitCode,
      factor: option.conversionFactor,
      baseUnit: line.baseUnitCode,
    })
  }

  const splitBillLabel = (ownership: SplitBillOwnership): string => {
    const explicit = ownership.billLabel?.trim()
    if (explicit) return explicit
    if (ownership.partNo != null) {
      if (ownership.partCount != null) {
        return t('splitPartLabel', {
          partNo: ownership.partNo,
          partCount: ownership.partCount,
        })
      }
      return t('splitPartSingleLabel', { partNo: ownership.partNo })
    }
    return ''
  }

  const refusalMessage = (code: string | null | undefined): string => {
    const key =
      code != null && Object.prototype.hasOwnProperty.call(KNOWN_REFUSAL_CODES, code)
        ? code
        : 'UNKNOWN'
    return t(`refusals.${key}` as Parameters<typeof t>[0])
  }

  const methodLabel = (method: string): string => {
    const key = method.trim().toLowerCase()
    if (Object.prototype.hasOwnProperty.call(KNOWN_METHODS, key)) {
      return t(`methods.${key}` as Parameters<typeof t>[0])
    }
    return t('methods.other')
  }

  const updateLineSelection = (line: ReturnSourceLine, patch: Partial<ReturnLineSelection>) => {
    const latest = selectionsRef.current
    const current = latest[line.originalLineId] ?? {
      originalLineId: line.originalLineId,
      itemUnitId: line.originalItemUnitId,
      unitVersion: line.originalUnitVersion,
      quantity: '',
    }
    const next = { ...latest, [line.originalLineId]: { ...current, ...patch } }
    selectionsRef.current = next
    setSelections(next)
    postRefusalRef.current = null
    setPostRefusal(null)
    if (
      postRefusalRef.current === null &&
      previewRefusalRef.current === null &&
      externalRefusalRef.current === null
    ) {
      emitRefusalChange(null)
    }
    onSelectionsChangeRef.current?.(next)
  }

  const handleUnitChange = (line: ReturnSourceLine, itemUnitId: string) => {
    if (disabled || isZeroQuantityText(line.remainingBaseQuantity)) return
    const option = getEligibleReturnUnits(line).find(
      (candidate) => candidate.itemUnitId.toLowerCase() === itemUnitId.toLowerCase(),
    )
    updateLineSelection(line, {
      itemUnitId: option ? option.itemUnitId : itemUnitId,
      unitVersion: option ? option.unitVersion : line.originalUnitVersion,
    })
  }

  const handleQuantityChange = (line: ReturnSourceLine, value: string) => {
    if (disabled || isZeroQuantityText(line.remainingBaseQuantity)) return
    updateLineSelection(line, { quantity: value })
  }

  const handleRefreshEntitlement = async () => {
    if (refreshing) return
    setRefreshing(true)
    try {
      await onRefreshEntitlementRef.current?.()
    } catch {
      const refusal: ReturnPreviewRefusal = { status: 0, code: 'NETWORK_ERROR', stale: false }
      postRefusalRef.current = refusal
      setPostRefusal(refusal)
      emitRefusalChange(refusal)
      return
    } finally {
      setRefreshing(false)
    }
    postRefusalRef.current = null
    previewRefusalRef.current = null
    setPostRefusal(null)
    setPreviewRefusal(null)
    if (externalRefusalRef.current === null) emitRefusalChange(null)
    setRefreshNonce((value) => value + 1)
  }

  const handleConfirm = async () => {
    if (
      !onConfirm ||
      !payload ||
      disabled ||
      previewPending ||
      confirming ||
      hasAnyInvalidQty ||
      !hasFreshPreview ||
      activeRefusal !== null
    ) {
      return
    }
    const request = payload
    const applyRefusal = async (refusal: ReturnPreviewRefusal) => {
      postRefusalRef.current = refusal
      setPostRefusal(refusal)
      emitRefusalChange(refusal)
      if (refusal.stale) {
        setPreview(null)
        setPreviewKey(null)
        onPreviewChangeRef.current?.(null)
        if (onRefreshEntitlementRef.current) {
          try {
            await onRefreshEntitlementRef.current()
          } catch {
            /* refusal remains visible for manual retry */
          }
        }
      }
    }
    setConfirming(true)
    try {
      const result = await onConfirm({ request, preview })
      if (isReturnPreviewRefusal(result)) {
        await applyRefusal(result)
      }
    } catch (error) {
      await applyRefusal(toThrownRefusal(error))
    } finally {
      setConfirming(false)
    }
  }

  return (
    <div
      data-testid="return-unit-selector"
      className={['space-y-4', className ?? ''].filter(Boolean).join(' ')}
    >
      <div className="space-y-1">
        <p className="text-xs font-medium text-pp-fg-muted">{t('title')}</p>
        <h2 className="text-base font-semibold text-pp-fg">
          {kind === 'sale' ? t('saleTitle') : t('purchaseTitle')}
        </h2>
      </div>

      {lines.length === 0 ? (
        <p className="rounded-pp-md border border-pp-border bg-pp-surface-2 p-3 text-sm text-pp-fg-muted">
          {t('emptyLines')}
        </p>
      ) : (
        <div className="space-y-3">
          {lines.map((line) => {
            const lineLabel = lineLabels.get(line.originalLineId) ?? line.itemName
            const selection = selections[line.originalLineId] ?? {
              originalLineId: line.originalLineId,
              itemUnitId: line.originalItemUnitId,
              unitVersion: line.originalUnitVersion,
              quantity: '',
            }
            const eligibleUnits = getEligibleReturnUnits(line)
            const unitChoices = eligibleUnits.map((option) => ({
              option,
              label: unitOptionLabel(option, line),
            }))
            const selectItems: ListData = unitChoices.map(({ option, label }) => ({
              value: option.itemUnitId,
              label,
            }))
            const selectedOption =
              eligibleUnits.find(
                (option) => option.itemUnitId.toLowerCase() === selection.itemUnitId.toLowerCase(),
              ) ?? eligibleUnits[0]
            const exhausted = isZeroQuantityText(line.remainingBaseQuantity)
            const hasInvalidQty = !exhausted && isInvalidQuantityInput(selection.quantity)
            const previewLine = previewLineIndex.get(line.originalLineId.toLowerCase())
            const lineAmount = previewLine
              ? kind === 'sale'
                ? (previewLine.refund ?? previewLine.netRefund ?? '0')
                : (previewLine.supplierCredit ?? previewLine.netRefund ?? '0')
              : '0'
            const activeUnitCode = selectedOption ? selectedOption.unitCode : line.originalUnitCode
            const activeConversionFactor = selectedOption
              ? selectedOption.conversionFactor
              : line.originalConversionFactor
            const activeIncrement = selectedOption
              ? selectedOption.quantityIncrement
              : line.originalQuantityIncrement
            const splitOwnership = line.splitOwnership ?? null
            const unitPrice = line.originalUnitPrice ?? line.historicalUnitPrice ?? '0'
            const lineTotal = line.originalLineTotal ?? null

            return (
              <div
                key={line.originalLineId}
                data-testid={`return-line-${line.originalLineId}`}
                className="space-y-3 rounded-pp-md border border-pp-border bg-pp-surface p-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <p className="text-sm font-medium text-pp-fg">{line.itemName}</p>
                    <p className="text-xs text-pp-fg-muted">
                      {line.originalQuantity != null && line.originalQuantity.trim() !== ''
                        ? t('originalSummary', {
                            qty: line.originalQuantity.trim(),
                            unit: line.originalUnitCode,
                            price: money(unitPrice),
                          })
                        : t('originalUnitPriceSummary', {
                            unit: line.originalUnitCode,
                            price: money(unitPrice),
                          })}
                    </p>
                    {lineTotal !== null && lineTotal !== '' && (
                      <p className="text-xs text-pp-fg-muted">
                        {t('originalTotal', { amount: money(lineTotal) })}
                      </p>
                    )}
                  </div>
                  {(splitOwnership !== null || exhausted) && (
                    <div className="flex flex-wrap items-center gap-1">
                      {splitOwnership && (
                        <span
                          data-testid={`return-split-badge-${line.originalLineId}`}
                          className="inline-flex items-center rounded-full bg-pp-surface-2 px-2 py-1 text-xs text-pp-fg-muted"
                        >
                          {t('splitBillBadge', {
                            bill: splitBillLabel(splitOwnership),
                            qty: splitOwnership.remainingPieces,
                            unit: line.baseUnitCode,
                          })}
                        </span>
                      )}
                      {exhausted && (
                        <span
                          data-testid={`return-exhausted-${line.originalLineId}`}
                          className="inline-flex items-center rounded-full bg-pp-danger-soft px-2 py-1 text-xs text-pp-danger"
                        >
                          {t('exhaustedBadge')}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <div className="space-y-1 text-xs text-pp-fg-muted">
                  <p>
                    {t('remainingAllowance', {
                      qty: line.remainingBaseQuantity,
                      unit: line.baseUnitCode,
                    })}
                  </p>
                  <p>
                    {t('conversionFactor', {
                      unit: activeUnitCode,
                      factor: activeConversionFactor,
                      baseUnit: line.baseUnitCode,
                    })}
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field>
                    <FieldLabel>{t('unitLabel', { line: lineLabel })}</FieldLabel>
                    <Select
                      items={selectItems}
                      value={selectedOption ? selectedOption.itemUnitId : null}
                      onValueChange={(value) => {
                        if (typeof value === 'string' && value.length > 0) {
                          handleUnitChange(line, value)
                        }
                      }}
                      disabled={disabled || exhausted}
                    >
                      <SelectTrigger
                        data-testid={`return-unit-trigger-${line.originalLineId}`}
                        aria-label={t('unitLabel', { line: lineLabel })}
                        className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-pp-md border border-pp-border bg-pp-surface px-3 py-2 text-start text-sm text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-primary disabled:opacity-50"
                      >
                        <SelectValue />
                        <ChevronDown
                          className="w-4 h-4 shrink-0 text-pp-fg-muted"
                          aria-hidden="true"
                        />
                      </SelectTrigger>
                      <SelectContent className="z-50 max-h-60 overflow-y-auto rounded-pp-md border border-pp-border bg-pp-surface p-1 text-pp-fg shadow-lg">
                        {unitChoices.map(({ option, label }) => (
                          <SelectItem
                            key={option.itemUnitId}
                            value={option.itemUnitId}
                            label={label}
                            className="flex min-h-[44px] items-center gap-2 rounded px-2 py-2 text-sm data-highlighted:bg-pp-surface-2"
                          >
                            {label}
                            <SelectItemIndicator>
                              <Check className="w-4 h-4" aria-hidden="true" />
                            </SelectItemIndicator>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>

                  <Field invalid={hasInvalidQty || undefined}>
                    <FieldLabel>{t('quantityLabel', { line: lineLabel })}</FieldLabel>
                    <Input
                      type="text"
                      inputMode="decimal"
                      value={selection.quantity}
                      onValueChange={(value) => handleQuantityChange(line, value)}
                      placeholder={t('quantityPlaceholder')}
                      aria-label={t('quantityLabel', { line: lineLabel })}
                      disabled={disabled || exhausted}
                      data-testid={`return-qty-input-${line.originalLineId}`}
                      className="min-h-[44px] w-full rounded-pp-md border border-pp-border bg-pp-surface px-3 py-2 text-start text-sm text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-primary disabled:opacity-50"
                    />
                    <FieldDescription className="text-xs text-pp-fg-muted">
                      {t('incrementHint', {
                        increment: activeIncrement,
                        unit: activeUnitCode,
                      })}
                    </FieldDescription>
                    {hasInvalidQty && (
                      <FieldError match>{t('invalidQuantity')}</FieldError>
                    )}
                  </Field>
                </div>

                {previewLine && (
                  <div
                    data-testid={`return-line-preview-${line.originalLineId}`}
                    className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-pp-md bg-pp-surface-2 px-2 py-1.5 text-xs text-pp-fg-muted"
                  >
                    <span className="text-pp-fg">
                      {t('lineEquivalent', {
                        baseQty: previewLine.requestedBaseQuantity,
                        baseUnit: previewLine.baseUnitCode,
                        amount: money(lineAmount),
                      })}
                    </span>
                    <span>
                      {t('remainingAfter', {
                        qty: previewLine.remainingBaseQuantityAfter,
                        unit: previewLine.baseUnitCode,
                      })}
                    </span>
                    {kind === 'purchase' &&
                      previewLine.receiptRemainingBaseQuantityAfter != null && (
                        <span>
                          {t('receiptRemainingAfter', {
                            qty: previewLine.receiptRemainingBaseQuantityAfter,
                            unit: previewLine.baseUnitCode,
                          })}
                        </span>
                      )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {activeRefusal && (
        <div
          role="alert"
          data-testid="return-refusal-alert"
          className="flex items-start gap-2 rounded-pp-md border border-pp-danger/40 bg-pp-danger-soft p-3 text-sm text-pp-danger"
        >
          <AlertCircle className="mt-0.5 w-4 h-4 shrink-0" aria-hidden="true" />
          <p>{refusalMessage(activeRefusal.code)}</p>
        </div>
      )}

      <div
        data-testid="return-preview-summary"
        className="space-y-3 rounded-pp-md border border-pp-border bg-pp-surface p-3"
      >
        <h3 className="text-sm font-semibold text-pp-fg">{t('summaryHeading')}</h3>

        {previewPending && (
          <p
            role="status"
            data-testid="return-preview-loading"
            className="flex items-center gap-2 text-sm text-pp-fg-muted"
          >
            <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            {t('loadingPreview')}
          </p>
        )}

        {preview && (
          <div className="space-y-2">
            <div
              data-testid="return-preview-total"
              className="flex items-baseline justify-between gap-2 rounded-pp-md bg-pp-surface-2 px-3 py-2"
            >
              <span className="text-sm font-medium text-pp-fg">
                {kind === 'sale' ? t('saleRefundLabel') : t('purchaseCreditLabel')}
              </span>
              <bdi className="text-base font-semibold text-pp-fg">{money(authoritativeTotal)}</bdi>
            </div>
            <dl className="space-y-1 text-sm">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-pp-fg-muted">{t('grossLabel')}</dt>
                <dd className="text-pp-fg">
                  <bdi>{money(preview.totals.gross)}</bdi>
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-pp-fg-muted">{t('discountLabel')}</dt>
                <dd className="text-pp-fg">
                  <bdi>{money(preview.totals.discount)}</bdi>
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-pp-fg-muted">{t('taxLabel')}</dt>
                <dd className="text-pp-fg">
                  <bdi>{money(preview.totals.tax)}</bdi>
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-pp-fg-muted">{t('requestedBaseLabel')}</dt>
                <dd className="text-pp-fg">
                  <bdi>
                    {preview.totals.requestedBaseQuantity ?? preview.totals.requestedBase ?? '0'}
                  </bdi>
                </dd>
              </div>
            </dl>
          </div>
        )}

        {salePreview && (
          <div data-testid="return-tender-caps" className="space-y-2 border-t border-pp-border pt-3">
            <h4 className="text-sm font-medium text-pp-fg">{t('tenderCapsHeading')}</h4>
            <div className="space-y-2">
              {salePreview.tenderCaps.tenders.map((tender) => (
                <div
                  key={tender.method}
                  data-testid={`return-tender-cap-${tender.method}`}
                  className="rounded-pp-md border border-pp-border bg-pp-surface-2 p-2 text-sm"
                >
                  <p className="font-medium text-pp-fg">{methodLabel(tender.method)}</p>
                  <div className="mt-1 grid grid-cols-1 gap-1 sm:grid-cols-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-pp-fg-muted">{t('tenderOriginalLabel')}</span>
                      <bdi className="text-pp-fg">{money(tender.amount)}</bdi>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-pp-fg-muted">{t('tenderRefundedLabel')}</span>
                      <bdi className="text-pp-fg">{money(tender.refunded)}</bdi>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-pp-fg-muted">{t('tenderRemainingLabel')}</span>
                      <bdi className="text-pp-fg">{money(tender.refundable)}</bdi>
                    </div>
                  </div>
                </div>
              ))}
            </div>
            <div className="space-y-1 text-sm">
              <div
                data-testid="return-refundable-money-total"
                className="flex items-center justify-between gap-2"
              >
                <span className="text-pp-fg-muted">{t('refundableMoneyTotalLabel')}</span>
                <bdi className="font-medium text-pp-fg">
                  {money(salePreview.tenderCaps.refundableMoneyTotal)}
                </bdi>
              </div>
              {isNonZeroAmount(salePreview.tenderCaps.receivableTotal) && (
                <div
                  data-testid="return-receivable-total"
                  className="flex items-center justify-between gap-2"
                >
                  <span className="text-pp-fg-muted">{t('receivableTotalLabel')}</span>
                  <bdi className="font-medium text-pp-fg">
                    {money(salePreview.tenderCaps.receivableTotal)}
                  </bdi>
                </div>
              )}
              {isNonZeroAmount(salePreview.tenderCaps.storeCreditTotal) && (
                <div
                  data-testid="return-store-credit-total"
                  className="flex items-center justify-between gap-2"
                >
                  <span className="text-pp-fg-muted">{t('storeCreditTotalLabel')}</span>
                  <bdi className="font-medium text-pp-fg">
                    {money(salePreview.tenderCaps.storeCreditTotal)}
                  </bdi>
                </div>
              )}
            </div>
            {salePreview.proposedSplit && salePreview.proposedSplit.length > 0 && (
              <div
                data-testid="return-proposed-split"
                className="space-y-1 border-t border-pp-border pt-2"
              >
                <h5 className="text-sm font-medium text-pp-fg">{t('proposedSplitHeading')}</h5>
                {salePreview.proposedSplit.map((payment) => (
                  <div
                    key={`${payment.method}-${payment.amount}`}
                    className="flex items-center justify-between gap-2 text-sm"
                  >
                    <span className="text-pp-fg-muted">{methodLabel(payment.method)}</span>
                    <bdi className="text-pp-fg">{money(payment.amount)}</bdi>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {activeRefusal && onRefreshEntitlement && (
            <Button
              type="button"
              data-testid="return-refresh-entitlement"
              disabled={disabled || refreshing}
              onClick={() => {
                void handleRefreshEntitlement()
              }}
              className="inline-flex h-auto min-h-[44px] items-center justify-center gap-2 rounded-pp-md border border-pp-border bg-pp-surface-2 px-3 py-2 text-sm font-medium text-pp-fg hover:bg-pp-surface disabled:cursor-not-allowed disabled:opacity-50"
            >
              {refreshing ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw className="w-4 h-4" aria-hidden="true" />
              )}
              {refreshing ? t('refreshingEntitlement') : t('refreshEntitlement')}
            </Button>
          )}
          {onConfirm && (
            <Button
              type="button"
              data-testid="return-confirm-action"
              data-agent-confirm={
                kind === 'sale'
                  ? t('confirmSaleReturnAgentPrompt')
                  : t('confirmPurchaseReturnAgentPrompt')
              }
              disabled={
                disabled ||
                previewPending ||
                confirming ||
                hasAnyInvalidQty ||
                !payload ||
                !hasFreshPreview ||
                activeRefusal !== null
              }
              onClick={() => {
                void handleConfirm()
              }}
              className="inline-flex h-auto min-h-[44px] flex-1 items-center justify-center gap-2 rounded-pp-md bg-pp-primary px-4 py-2 text-sm font-semibold text-pp-primary-fg hover:bg-pp-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              {confirming && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
              {kind === 'sale' ? t('confirmSaleReturn') : t('confirmPurchaseReturn')}
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
