'use client'

import { useState } from 'react'
import { Button } from '@ui-sdk/react/button'
import { printTicket, ticketHtml, ticketRows, type DisplayBatch } from '@/lib/pos/offline/documents'
import { offlineLabels, shortRef } from '@/lib/pos/offline/labels'
import { canPresent, type Handoff } from '@/lib/pos/offline/queue'
import ar from '../../../messages/ar/restaurant.json'
import en from '../../../messages/en/restaurant.json'
import printAr from '../../../messages/ar/print.json'
import printEn from '../../../messages/en/print.json'
import { useOfflineDateTime } from './useOfflineDateTime'

export type StationSyncState = 'original' | 'reserved' | 'copy' | 'uploading' | 'confirmed'

export function localizedStationName(
  portion: { stationName?: string; stationNameAr?: string; stationId?: string },
  locale: string,
): string {
  const english = portion.stationName?.trim()
  const arabic = portion.stationNameAr?.trim()
  return (locale === 'ar' ? arabic || english : english || arabic) || (shortRef(portion.stationId) ?? '')
}

export function OfflineUnavailableNotice({ locale }: { locale: string }) {
  const t = (locale === 'ar' ? ar : en).offlineKitchen
  return (
    <aside role="note" data-testid="offline-unavailable-operations" dir={locale === 'ar' ? 'rtl' : 'ltr'}
      className="space-y-1 min-w-0 break-words rounded border border-pp-border bg-pp-surface p-2 text-start text-sm text-pp-fg">
      <p className="font-medium">{t.unavailableOfflineTitle}</p>
      <p>{t.unavailableOfflineConfig}</p>
      <p>{t.unavailableOfflineCorrections}</p>
      <p>{t.unavailableOfflineProtected}</p>
    </aside>
  )
}

export interface StationReceiptReviewPayload {
  batchId: string
  routingVersion: 1
  routingRevision?: number
  stationId?: string
  stationName?: string
  stationNameAr?: string
  revision?: number
  disposition?: 'unspecified' | 'handed' | 'not_handed' | 'uncertain'
  portions?: Array<{
    stationId: string
    stationName: string
    stationNameAr: string
    isGeneral?: boolean
    frozenRevision: number
    disposition: 'unspecified' | 'handed' | 'not_handed' | 'uncertain'
    itemIds?: string[]
    print?: { status: 'unclaimed' | 'reserved' | 'claimed'; updatedAt?: string }
  }>
}

export function OfflineStationReviewSummary({ receipts, locale }: { receipts: StationReceiptReviewPayload; locale: string }) {
  const t = (locale === 'ar' ? ar : en).offlineKitchen
  const { t: label } = offlineLabels(locale)
  const printStatuses = { unclaimed: t.printUnclaimed, reserved: t.printReserved, claimed: t.printClaimed }
  return (
    <div data-testid="offline-station-review-summary" dir={locale === 'ar' ? 'rtl' : 'ltr'}
      className="space-y-2 min-w-0 break-words rounded border border-pp-border bg-pp-surface p-2 text-start">
      <h4>{t.stationReceipts}</h4>
      {receipts.routingRevision !== undefined && (
        <p>{t.routingRevision.replace('{revision}', String(receipts.routingRevision))}</p>
      )}
      <ul className="space-y-1 [overflow-wrap:anywhere]">
        {receipts.portions?.length ? receipts.portions.map(portion => (
          <li key={portion.stationId}>
            <bdi>{localizedStationName(portion, locale)}</bdi> · {t[portion.disposition]}
            {portion.print && ` · ${printStatuses[portion.print.status]}`} · {label('revision')} {portion.frozenRevision}
          </li>
        )) : receipts.stationId && receipts.disposition && (
          <li>
            <bdi>{localizedStationName(receipts, locale)}</bdi> · {t[receipts.disposition]}
            {receipts.revision !== undefined && ` · ${label('revision')} ${receipts.revision}`}
          </li>
        )}
      </ul>
    </div>
  )
}

const controlClass = 'min-h-[44px] min-w-[44px] rounded border border-pp-border px-3 py-2 text-sm text-pp-fg focus-visible:outline-2 focus-visible:outline-offset-2'

export function OfflineStationReceipts({
  batch, locale, reportStation, reserveStation, stationStates, tablet, confirmed = false, inFlight = false, pending = false, frozen = false,
}: {
  batch: DisplayBatch
  locale: string
  reportStation: (stationId: string, choice: Handoff) => Promise<void>
  reserveStation?: (stationId: string) => Promise<void>
  stationStates?: Record<string, StationSyncState>
  tablet?: boolean
  confirmed?: boolean
  inFlight?: boolean
  pending?: boolean
  frozen?: boolean
}) {
  const t = (locale === 'ar' ? ar : en).offlineKitchen
  const labels = (locale === 'ar' ? printAr : printEn).offlineKitchen
  const { t: label } = offlineLabels(locale)
  const dateTime = useOfflineDateTime()
  const displayBatch = { ...batch, submittedAt: String(dateTime(batch.submittedAt) ?? '') }
  const screenOnly = tablet ?? (typeof navigator !== 'undefined' && (/iPad|iPhone|Android/.test(navigator.userAgent) || navigator.maxTouchPoints > 1))
  const [busyStations, setBusyStations] = useState<ReadonlySet<string>>(() => new Set())
  const [stationErrors, setStationErrors] = useState<Record<string, boolean>>({})

  function setStationError(stationId: string, failed: boolean) {
    setStationErrors(previous => ({ ...previous, [stationId]: failed }))
  }

  async function runStationAction(stationId: string, action: () => Promise<void>, target?: Window) {
    setBusyStations(previous => new Set(previous).add(stationId))
    setStationError(stationId, false)
    try {
      await action()
    } catch {
      target?.close()
      setStationError(stationId, true)
    } finally {
      setBusyStations(previous => {
        const next = new Set(previous)
        next.delete(stationId)
        return next
      })
    }
  }

  return (
    <section data-testid="offline-station-receipts" dir={locale === 'ar' ? 'rtl' : 'ltr'}
      className="space-y-3 min-w-0 break-words border-t border-pp-border p-2 text-start text-pp-fg">
      <header className="[overflow-wrap:anywhere]">
        <h3>{t.stationReceipts}</h3>
        <small>
          {label('order')} <bdi title={batch.clientOrderId}>{shortRef(batch.clientOrderId)}</bdi> ·{' '}
          {label('batch')} <bdi title={batch.batchId}>{shortRef(batch.batchId)}</bdi>
          {displayBatch.submittedAt && <> · <bdi>{displayBatch.submittedAt}</bdi></>}
          {batch.routingRevision !== undefined && ` · ${t.routingRevision.replace('{revision}', String(batch.routingRevision))}`}
        </small>
        {!confirmed && <p className="text-xs text-pp-fg-soft">{t.noDisconnectedKdsReceipt}</p>}
      </header>
      {(batch.portions ?? []).map(portion => {
        const { stationId } = portion
        const stationLabel = localizedStationName(portion, locale)
        const currentDisp = portion.history.at(-1)?.disposition ?? 'unspecified'
        const stationState = stationStates?.[stationId]
        const stationConfirmed = confirmed || stationState === 'confirmed'
        const stationUploading = inFlight || stationState === 'uploading'
        const stationPending = pending || stationUploading
        const stationFrozen = frozen || stationState === 'copy'
        const printStatus = portion.print?.status ?? 'unclaimed'
        const canPrintOriginal = canPresent(batch, stationPending || stationConfirmed || stationFrozen || stationState === 'reserved', stationId)
        const printBadgeText = canPrintOriginal ? t.printOriginal
          : (printStatus === 'reserved' || stationState === 'reserved') ? t.printReserved : t.printCopy
        const syncText = stationConfirmed ? t.syncConfirmed : stationUploading ? t.syncUploading : t.syncLocalOnly
        const itemIds = new Set(portion.items.map(item => item.restaurantOrderItemId))
        const stationItems = batch.items.filter(item => itemIds.has(item.restaurantOrderItemId))
        const stationBatch = { ...displayBatch, items: stationItems }
        const actionsDisabled = busyStations.has(stationId) || stationPending

        async function print() {
          const target = window.open('', '_blank')
          if (!target) {
            setStationError(stationId, true)
            return
          }
          await runStationAction(stationId, async () => {
            if (canPrintOriginal) {
              if (reserveStation) await reserveStation(stationId)
              else await reportStation(stationId, 'uncertain')
            }
            await printTicket(target, ticketHtml(stationBatch, locale, !canPrintOriginal, stationLabel))
          }, target)
        }

        return (
          <article key={stationId} data-testid={`station-receipt-${stationId}`}
            className="space-y-2 min-w-0 break-words [overflow-wrap:anywhere] rounded border border-pp-border bg-pp-surface p-2">
            <h4>{stationLabel}</h4>
            <p role="status" className="text-sm text-pp-fg-soft">{syncText} · {t[currentDisp]} · {printBadgeText}</p>
            {ticketRows(stationBatch, locale).map(({ text, title }, i) => (
              <p key={`${stationId}-${i}`}><bdi title={title}>{text}</bdi></p>
            ))}
            {stationErrors[stationId] && <p role="alert" className="text-sm text-pp-danger">{labels.failed}</p>}
            <div className="flex flex-wrap gap-2">
              {!screenOnly && (
                <Button className={controlClass} disabled={actionsDisabled} onClick={print}>
                  {t.printStation} · {printBadgeText}
                </Button>
              )}
              {(['handed', 'not_handed', 'uncertain'] as const).map(choice => (
                <Button key={choice} className={controlClass}
                  disabled={actionsDisabled || currentDisp === choice || currentDisp === 'handed' || (currentDisp === 'uncertain' && choice === 'not_handed')}
                  onClick={() => runStationAction(stationId, () => reportStation(stationId, choice))}>
                  {t[choice]}
                </Button>
              ))}
            </div>
          </article>
        )
      })}
    </section>
  )
}
