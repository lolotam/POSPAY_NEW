'use client'

import { Button } from '@ui-sdk/react/button'
import { useLocale, useTranslations } from 'next-intl'
import type { OutputBranch } from '@/lib/print/output-mode'

export type OperationalStation = {
  id: string
  name: string
  nameAr: string
  isGeneral?: boolean
}

export type StationSelection =
  | { mode: 'station'; stationId: string }
  | { mode: 'all' }

export function stationStorageKey(tenantId: string, userId: string, branchId: string): string {
  return `kds-station-v1:${tenantId}:${userId}:${branchId}`
}

export function readStoredStationSelection(key: string): StationSelection | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    const value = parsed as Record<string, unknown>
    const keys = Object.keys(value)
    if (keys.length === 1 && keys[0] === 'mode' && value.mode === 'all') return { mode: 'all' }
    if (
      keys.length === 2 &&
      keys.includes('mode') &&
      keys.includes('stationId') &&
      value.mode === 'station' &&
      typeof value.stationId === 'string' &&
      value.stationId.trim().length > 0
    ) {
      return { mode: 'station', stationId: value.stationId }
    }
    return null
  } catch {
    return null
  }
}

export function writeStoredStationSelection(
  key: string,
  selection: StationSelection | null,
): void {
  if (typeof window === 'undefined') return
  try {
    if (selection === null) window.localStorage.removeItem(key)
    else window.localStorage.setItem(key, JSON.stringify(selection))
  } catch {
    // Private browsing or a full quota leaves the screen usable without storage.
  }
}

export function stationDisplayName(
  station: { name?: string | null; nameAr?: string | null },
  locale: string,
  fallback: string,
): string {
  return locale === 'ar'
    ? station.nameAr || station.name || fallback
    : station.name || station.nameAr || fallback
}

export function reconcileStationSelection(
  stations: readonly OperationalStation[],
  current: StationSelection | null,
): { selection: StationSelection | null; unavailable: boolean } {
  if (current === null) return { selection: null, unavailable: false }
  if (current.mode === 'all') return { selection: { mode: 'all' }, unavailable: false }
  const wanted = current.stationId.toLowerCase()
  const matched = stations.find(station => station.id.toLowerCase() === wanted)
  return matched
    ? { selection: { mode: 'station', stationId: matched.id }, unavailable: false }
    : { selection: null, unavailable: true }
}

export function historicalStationLabel(
  portion: { stationName?: string | null; stationNameAr?: string | null } | null | undefined,
  locale: string,
  fallback: string,
): string {
  if (!portion) return fallback
  const stationName = portion.stationName?.trim()
  const stationNameAr = portion.stationNameAr?.trim()
  return locale === 'ar'
    ? stationNameAr || stationName || fallback
    : stationName || stationNameAr || fallback
}

const choiceClass =
  'h-auto min-h-[44px] min-w-[44px] max-w-full whitespace-normal break-words px-3 rounded border border-pp-border aria-pressed:font-bold aria-pressed:border-pp-accent aria-pressed:bg-pp-info-soft'

export function KitchenStationSelector({
  branches,
  selectedBranchId,
  onSelectBranch,
  routingEnabled,
  stationsStatus,
  stations,
  selection,
  selectionUnavailable,
  onSelectStation,
  onRetryStations,
}: {
  branches: OutputBranch[]
  selectedBranchId: string
  onSelectBranch: (branchId: string) => void
  routingEnabled: boolean
  stationsStatus: 'idle' | 'loading' | 'loaded' | 'failed'
  stations: OperationalStation[]
  selection: StationSelection | null
  selectionUnavailable: boolean
  onSelectStation: (selection: StationSelection) => void
  onRetryStations: () => void
}) {
  const t = useTranslations('restaurant')
  const locale = useLocale()

  return (
    <>
      {branches.length > 1 && (
        <div
          role="group"
          aria-label={t('kitchen.stations.branchLabel')}
          className="flex flex-wrap gap-2 p-2"
        >
          <Button
            type="button"
            className={choiceClass}
            aria-pressed={selectedBranchId === ''}
            onClick={() => onSelectBranch('')}
          >
            {t('output.all')}
          </Button>
          {branches.map(row => (
            <Button
              key={row.id}
              type="button"
              className={choiceClass}
              aria-pressed={selectedBranchId === row.id}
              onClick={() => onSelectBranch(row.id)}
            >
              {locale === 'ar' ? row.nameAr || row.name : row.name}
            </Button>
          ))}
        </div>
      )}

      {stationsStatus === 'loading' && (
        <p role="status" className="px-2 pb-2 text-sm text-pp-fg-soft">
          {t('kitchen.stations.loading')}
        </p>
      )}

      {stationsStatus === 'failed' && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 px-2 pb-2 text-sm text-pp-danger"
        >
          <span>{t('kitchen.stations.unavailable')}</span>
          <Button
            type="button"
            className="h-auto min-h-[44px] min-w-[44px] px-3 rounded border border-pp-border bg-pp-surface text-pp-fg"
            onClick={onRetryStations}
          >
            {t('kitchen.stations.retry')}
          </Button>
        </div>
      )}

      {stationsStatus === 'loaded' && routingEnabled && (
        <>
          <div
            role="group"
            aria-label={t('kitchen.stations.selectorLabel')}
            className="flex flex-wrap gap-2 p-2"
          >
            {stations.map(station => (
              <Button
                key={station.id}
                type="button"
                className={choiceClass}
                aria-pressed={selection?.mode === 'station' && selection.stationId === station.id}
                onClick={() => onSelectStation({ mode: 'station', stationId: station.id })}
              >
                <bdi>{stationDisplayName(station, locale, t('kitchen.stations.general'))}</bdi>
              </Button>
            ))}
            <Button
              type="button"
              className={choiceClass}
              aria-pressed={selection?.mode === 'all'}
              onClick={() => onSelectStation({ mode: 'all' })}
            >
              {t('kitchen.stations.allStations')}
            </Button>
          </div>

          {selectionUnavailable ? (
            <p role="alert" className="px-2 pb-2 text-sm text-pp-danger">
              {t('kitchen.stations.selectionUnavailable')}
            </p>
          ) : selection === null ? (
            <p role="status" className="px-2 pb-2 text-sm text-pp-fg-soft">
              {t('kitchen.stations.choosePrompt')}
            </p>
          ) : null}
        </>
      )}
    </>
  )
}
