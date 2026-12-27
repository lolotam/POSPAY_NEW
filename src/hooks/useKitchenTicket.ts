'use client'

import { useLocale, useTranslations } from 'next-intl'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { canPrint, type KitchenOutput } from '@/lib/print/output-mode'
import { capturePrintContext } from '@/lib/print/print-context'
import { DEFAULT_PRINT_SETTINGS } from '@/lib/print/types'
import { kitchenDocument } from '@/lib/print/documents'
import { printPrepared } from '@/lib/print/browser-document'
import { DeviceStorageError, deviceKey, runBatch, runPortion, stationDeviceKey, type PrintScreen } from '@/lib/print/device-print-state'

export class PartialStationPrintError extends Error {
  succeeded: number
  total: number
  failedStationIds: string[]
  failedStationLabels: string[]
  constructor(succeeded: number, total: number, failedStationIds: string[], failedStationLabels: string[]) {
    super(`Printed ${succeeded} of ${total} stations`)
    this.name = 'PartialStationPrintError'
    this.succeeded = succeeded
    this.total = total
    this.failedStationIds = failedStationIds
    this.failedStationLabels = failedStationLabels
  }
}

type Options = {
  id: string
  branchId: string
  screen: PrintScreen
  tenantId?: string
  current: () => boolean
  baseline?: number
  scope?: string
  automatic?: boolean
  cashierPaper?: string
  withdrawal?: string
  stationId?: string
  portionId?: string
  scopeStationId?: string
}

type KitchenSource = Parameters<typeof kitchenDocument>[0]
type TicketPortion = NonNullable<KitchenSource['portions']>[number] & {
  active?: boolean
  printedAt?: string | null
  deliveryRequired?: boolean
  handoffState?: string | null
  dispatchedAt?: string | null
}
type TicketWithdrawal = KitchenSource['withdrawals'][number]
type TicketDetail = Omit<KitchenSource, 'portions' | 'withdrawals' | 'printItems'> & {
  portions?: TicketPortion[]
  withdrawals: TicketWithdrawal[]
  printItems: (KitchenSource['printItems'][number] & { status: string })[]
  active?: boolean
  updatedAt: string
  printedAt?: string | null
  totalItems?: number
  outputMode?: { kitchen?: KitchenOutput }
  branchTimeZone?: string | null
}
type TicketListRow = { branchId?: string | null; portions?: TicketPortion[] }

const ordersUrl = '/api/kitchen-orders'

function detailUrl(batchId: string, branchId: string, scopedStationId?: string) {
  const path = ordersUrl + '/' + encodeURIComponent(batchId)
  return scopedStationId ? path + '?branchId=' + encodeURIComponent(branchId) + '&stationId=' + encodeURIComponent(scopedStationId) : path
}

function matchesScope(response: Response, scope?: string, scopedStationId?: string, scopeStationId?: string, observedScope?: string) {
  if (!scope) return true
  const responseScope = response.headers.get('X-Kitchen-Scope')?.trim()
  if (!responseScope) return false
  if (!scopedStationId) return !scopeStationId ? responseScope === scope : (!observedScope || responseScope === observedScope)
  if (scopeStationId?.toLowerCase() === scopedStationId.toLowerCase()) return responseScope === scope
  return !observedScope || responseScope === observedScope
}

function stationLabel(locale: string, en?: string | null, ar?: string | null) {
  return locale === 'ar' ? (ar?.trim() || en?.trim() || '') : (en?.trim() || ar?.trim() || '')
}

function isEligiblePortion(p: TicketPortion) {
  return !p.leftScreenAt && p.active !== false && p.printedAt == null && p.deliveryRequired !== true &&
    (p.handoffState == null || p.dispatchedAt != null)
}

export function useKitchenTicket() {
  const t = useTranslations('restaurant.printing')
  const sales = useTranslations('sales')
  const locale = useLocale()
  const company = useCompanyOptional()
  return async ({ tenantId = company?.tenantId, id, branchId, screen: location, current, baseline, scope,
    automatic = false, cashierPaper, withdrawal, stationId, portionId, scopeStationId }: Options) => {
    if (!current()) return
    if (automatic && (withdrawal || !tenantId)) throw Error('Missing scope')
    if (automatic && typeof navigator !== 'undefined' && !navigator.locks) throw new DeviceStorageError()
    const screen = location === 'pos' ? 'cashier' : 'kds'
    const captured = { locale, dateFormat: company?.dateFormat, timeFormat: company?.timeFormat,
      tenantTimeZone: company?.timezone, referenceTime: new Date() }
    const branch = branchId.toLowerCase()
    let settings: Promise<string | undefined> | undefined
    const observedScopes = new Map<string, string>()
    let observedListScope: string | undefined

    async function detail(batchId: string, scopedStationId?: string) {
      const response = await fetch(detailUrl(batchId, branchId, scopedStationId), { cache: 'no-store' })
      if (automatic && scopedStationId && response.status === 404) return null
      const scopeKey = scopedStationId ? scopedStationId.toLowerCase() : ''
      const expected = observedScopes.get(scopeKey)
      if (!response.ok || !matchesScope(response, scope, scopedStationId, scopeStationId, expected)) throw Error('Unavailable batch')
      const responseScope = response.headers.get('X-Kitchen-Scope')?.trim()
      if (scope && responseScope && !expected) observedScopes.set(scopeKey, responseScope)
      const source: TicketDetail = await response.json()
      if (source.id !== batchId) throw Error('Wrong batch')
      return source
    }

    function canUseSource(source: TicketDetail) {
      if (!current()) return false
      if (source.id === id && source.branchId?.toLowerCase() === branch && canPrint(source.outputMode?.kitchen, screen)) return true
      if (automatic) return false
      throw Error('Location changed')
    }

    function isNewActiveBatch(source: TicketDetail, createdAt: number) {
      return source.active && source.batchNo && !source.historical && !source.leftScreenAt &&
        Number.isFinite(Date.parse(source.updatedAt)) && baseline && createdAt > baseline &&
        source.printItems?.some(line => line.remainingQuantity > 0 && !['served', 'cancelled'].includes(line.status))
    }

    async function renderTicket(source: TicketDetail, createdAt: number, targetStationId?: string, label?: string) {
      let roll: string | undefined
      if (screen === 'cashier' && (cashierPaper === '58mm' || cashierPaper === '80mm')) {
        roll = cashierPaper
      } else {
        settings ??= fetch('/api/print-settings', { cache: 'no-store' }).then(async response => {
          if (!response.ok) return undefined
          const result: { receipt?: { paperSize?: string } } = await response.json()
          return result.receipt?.paperSize
        }).catch(() => undefined)
        roll = await settings
      }
      const paperSize = roll === '58mm' || roll === 'thermal_58mm' ? 'thermal_58mm' : 'thermal_80mm'
      const context = capturePrintContext({ ...captured, branchTimeZone: source.branchTimeZone })
      const render = (copy: boolean) => kitchenDocument(source, context, key => t(key as Parameters<typeof t>[0]), withdrawal,
        { copy, sales: key => sales(key), branchId, expectedBatchId: id, ...(targetStationId ? { stationId: targetStationId } : {}) })
      const original = render(false)
      const title = t(withdrawal ? 'void' : 'ticket')
      return { createdAt, invoke: (copy: boolean) => {
        const args = [label ? `${title} · ${label}` : title, copy ? render(true) : original,
          context.locale, { ...DEFAULT_PRINT_SETTINGS.receipt, paperSize }] as const
        return automatic ? printPrepared(...args, true) : printPrepared(...args)
      } }
    }

    async function mark(expectedUpdatedAt?: string, targetStationId?: string, targetPortionId?: string) {
      const response = await fetch(detailUrl(id, branchId) + '/print', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ branchId, screen, ...(targetStationId ? { stationId: targetStationId } : {}),
          ...(automatic ? { automatic, expectedUpdatedAt } : {}) }),
      })
      if (!response.ok) throw Object.assign(Error('Print request refused'), { status: response.status })
      const result: { copy?: unknown; stationId?: unknown; portionId?: unknown } | null = await response.json()
      if (typeof result?.copy !== 'boolean' ||
          (targetStationId && result.stationId !== undefined &&
            (typeof result.stationId !== 'string' || result.stationId.toLowerCase() !== targetStationId.toLowerCase())) ||
          (targetPortionId && result.portionId !== undefined && result.portionId !== targetPortionId)) {
        throw Error('Print request failed')
      }
      return result.copy
    }

    async function printUncoordinated(prepare: () => Promise<Awaited<ReturnType<typeof renderTicket>> | null>, claim: () => Promise<boolean>) {
      if (automatic) throw Error('Missing scope')
      const document = await prepare()
      if (!document || !current()) return false
      if (!withdrawal) await claim()
      if (!current()) return false
      if (!await document.invoke(!withdrawal)) throw Error('Print invocation failed')
      return true
    }

    async function printLegacy(prefetched: TicketDetail, legacyStationId?: string) {
      let firstDetail: TicketDetail | undefined = prefetched
      let expectedUpdatedAt: string | undefined
      async function prepare() {
        const source = firstDetail ?? await detail(id, legacyStationId)
        firstDetail = undefined
        if (!source || !canUseSource(source)) return null
        if (source.routingVersion === 1) {
          if (automatic) return null
          throw Error('Unavailable batch')
        }
        const createdAt = Date.parse(source.createdAt)
        if (automatic && !isNewActiveBatch(source, createdAt)) return null
        expectedUpdatedAt = source.updatedAt
        return renderTicket(source, createdAt, legacyStationId)
      }
      const claim = () => mark(expectedUpdatedAt, legacyStationId)
      if (withdrawal || !tenantId) {
        await printUncoordinated(prepare, claim)
        return
      }
      const terminal = async (candidate: string) => {
        const row = await detail(candidate, legacyStationId)
        return !!row && row.branchId?.toLowerCase() === branch && row.active === false &&
          (!!row.leftScreenAt || row.totalItems === 0 || ['served', 'cancelled'].includes(row.status))
      }
      const hasV2State = () => {
        try { return typeof localStorage !== 'undefined' && localStorage.getItem(stationDeviceKey(tenantId, branchId)) !== null }
        catch { return false }
      }
      const request = { screen: location, id, prepare, current, baseline, automatic, mark: claim, terminal }
      if (hasV2State()) await runPortion({ ...request, tenantId, branchId, kind: 'batch' })
      else await runBatch({ ...request, key: deviceKey(tenantId, branchId) })
    }

    async function listRows(query: string) {
      const response = await fetch(ordersUrl + '?' + query + '&branchId=' + encodeURIComponent(branchId), { cache: 'no-store' })
      if (!response.ok) throw Error('Unavailable print history')
      const readScope = response.headers.get('X-Kitchen-Scope')?.trim()
      if (!readScope) throw Error('Unavailable print history')
      const rows: TicketListRow[] = await response.json()
      if (!Array.isArray(rows)) throw Error('Unavailable print history')
      return { rows, readScope }
    }

    async function readLivePortionIds() {
      const [active, delivery] = await Promise.all([
        listRows('activeOnly=true&sortOrder=asc'), listRows('offlineDeliveryRequired=true'),
      ])
      if (active.readScope !== delivery.readScope || (observedListScope && active.readScope !== observedListScope)) throw Error('Unavailable print history')
      observedListScope = active.readScope
      const ids = new Set<string>()
      for (const row of active.rows) {
        if (row.branchId?.toLowerCase() !== branch || !Array.isArray(row.portions)) continue
        for (const p of row.portions) {
          if (!p.leftScreenAt && (p.handoffState == null || p.dispatchedAt != null)) ids.add(p.id)
        }
      }
      for (const row of delivery.rows) {
        if (row.branchId?.toLowerCase() !== branch || !Array.isArray(row.portions)) continue
        for (const p of row.portions) if (p.deliveryRequired === true) ids.add(p.id)
      }
      return ids
    }

    async function printStationPortion(targetStationId: string, targetPortionId?: string, prefetched?: TicketDetail) {
      const findPortion = (source: TicketDetail, expectedPortionId?: string) => source.portions?.find(p =>
        p.stationId.toLowerCase() === targetStationId.toLowerCase() && (!expectedPortionId || p.id === expectedPortionId))
      let firstDetail = prefetched
      let selectedId = targetPortionId
      if (!(automatic && !withdrawal && tenantId && selectedId && !firstDetail)) {
        const source = firstDetail ?? await detail(id, targetStationId)
        if (!source || !canUseSource(source)) return false
        if (source.routingVersion !== 1) {
          if (selectedId) {
            if (automatic) return false
            throw Error('Unavailable batch')
          }
          await printLegacy(source, targetStationId)
          return false
        }
        const selected = findPortion(source, selectedId)
        if (!selected) {
          if (automatic) return false
          throw Error('Unavailable batch')
        }
        firstDetail = source
        selectedId = selected.id
      }
      let expectedUpdatedAt: string | undefined
      let claimedStationId = targetStationId
      let livePortionIds: Promise<Set<string>> | undefined
      let printed = false
      async function prepare() {
        const source = firstDetail ?? await detail(id, targetStationId)
        firstDetail = undefined
        if (!source || !canUseSource(source)) return null
        const portion = source.routingVersion === 1 ? findPortion(source, selectedId) : undefined
        if (!portion) {
          if (automatic) return null
          throw Error('Unavailable batch')
        }
        const createdAt = Date.parse(source.createdAt)
        if (automatic && (!isNewActiveBatch(source, createdAt) || !isEligiblePortion(portion) || source.printedAt != null)) return null
        expectedUpdatedAt = source.updatedAt
        claimedStationId = portion.stationId
        const document = await renderTicket(source, createdAt, portion.stationId, stationLabel(locale, portion.stationName, portion.stationNameAr))
        return { createdAt, invoke: async (copy: boolean) => {
          printed = await document.invoke(copy)
          return printed
        } }
      }
      const claim = () => mark(expectedUpdatedAt, claimedStationId, selectedId)
      if (!selectedId) return false
      if (withdrawal || !tenantId) return printUncoordinated(prepare, claim)
      await runPortion({ tenantId, branchId, id: selectedId, kind: 'portion', screen: location, automatic, baseline,
        current, prepare, mark: claim, terminal: async candidate => {
          livePortionIds ??= readLivePortionIds()
          return !(await livePortionIds).has(candidate)
        } })
      return printed
    }

    if (stationId) {
      await printStationPortion(stationId, portionId)
      return
    }
    const prefetched = await detail(id)
    if (!prefetched || !current()) return
    if (prefetched.routingVersion !== 1) {
      await printLegacy(prefetched)
      return
    }
    const portions = Array.isArray(prefetched.portions) ? prefetched.portions : []
    if (withdrawal) {
      const correction = prefetched.withdrawals?.find(row => row.id === withdrawal)
      const originalPortion = portions.find(p => p.id === correction?.stationPortionId)
      const originalStation = correction?.stationId || originalPortion?.stationId
      if (!originalStation) throw Error('Unknown withdrawal')
      await printStationPortion(originalStation, correction?.stationPortionId ?? originalPortion?.id, prefetched)
      return
    }
    const targets = portions.filter(p => !automatic || isEligiblePortion(p))
      .sort((a, b) => a.stationName.localeCompare(b.stationName, 'en') || a.id.localeCompare(b.id))
    if (!targets.length) {
      if (automatic) return
      throw Error('Unavailable batch')
    }
    let succeeded = 0
    const failedStationIds: string[] = []
    const failedStationLabels: string[] = []
    const errors: unknown[] = []
    for (const target of targets) {
      if (!current()) return
      try {
        if (await printStationPortion(target.stationId, target.id)) succeeded++
      } catch (error) {
        if (error instanceof DeviceStorageError) throw error
        failedStationIds.push(target.stationId)
        failedStationLabels.push(stationLabel(locale, target.stationName, target.stationNameAr))
        errors.push(error)
      }
    }
    if (!current() || !failedStationIds.length) return
    if (succeeded) throw new PartialStationPrintError(succeeded, targets.length, failedStationIds, failedStationLabels)
    throw errors[0]
  }
}
