import { parseQuantityMills } from '@/lib/utils/quantity-values'
import {
  parseReturnRefusalResponse,
  type CompatibleReturnUnitOption,
  type ReturnPreviewData,
  type ReturnPreviewRefusal,
  type ReturnPreviewRequestPayload,
  type ReturnSourceLine,
  type SplitBillOwnership,
} from '@/lib/pos/return-cart'
import { remainingShare, type SplitRefundBasis } from '@/lib/sales/split-return'

export interface ItemUnitMappingApiRow {
  id: string
  unitId: string
  unitCode: string
  unitNameEn?: string
  unitNameAr?: string
  unitIsActive?: boolean
  conversionFactor: string
  quantityIncrement: string
  isBase: boolean
  isActive: boolean
  version: number
  allowPurchase?: boolean
  allowSale?: boolean
  allowConsumption?: boolean
}

export interface ItemUnitsApiResponse {
  itemId: string
  itemName?: string
  unit?: string
  baseUnit: {
    itemUnitId: string
    unitId: string
    code: string
    nameEn?: string
    nameAr?: string
    quantityIncrement: string
  } | null
  mappings: ItemUnitMappingApiRow[]
}

export interface SaleDetailReturnLineApi {
  id?: string
  originalSaleItemId?: string | null
  itemId?: string | null
  quantity?: string | number | null
  baseQuantity?: string | number | null
  lineKind?: string | null
  restaurantReturnQuantityNumerator?: string | number | null
  restaurantReturnQuantityDenominator?: string | number | null
}

export interface SaleDetailItemApi {
  id: string
  itemId: string | null
  itemName: string
  quantity: string
  baseQuantity?: string | null
  baseUnit?: string | null
  itemUnitId?: string | null
  unitId?: string | null
  unitCode?: string | null
  baseUnitCode?: string | null
  conversionFactor?: string | null
  quantityIncrement?: string | null
  unitVersion?: number | null
  unitPrice?: string | null
  total?: string | null
  lineKind?: string | null
  restaurantBillPartLineId?: string | null
  item?: {
    name?: string | null
    isGiftCard?: boolean | null
    kind?: 'product' | 'service' | null
  } | null
}

export interface SaleDetailForReturnSources {
  id: string
  invoiceNo?: string
  currency?: string
  receipt?: { currency?: string | null } | null
  restaurantPartNo?: number | null
  restaurantPartCount?: number | null
  items: SaleDetailItemApi[]
  returns?: Array<{ id?: string; items?: SaleDetailReturnLineApi[] }> | null
  splitRefundBasis?: SplitRefundBasis | null
}

export interface PurchaseDetailReturnLineApi {
  id?: string
  purchaseId?: string | null
  originalPurchaseItemId?: string | null
  itemId?: string | null
  quantity?: string | number | null
  baseQuantity?: string | number | null
  unitCode?: string | null
  total?: string | null
}

export interface PurchaseDetailItemApi {
  id: string
  itemId: string | null
  itemName: string
  catalogItemName?: string | null
  quantity: string
  baseQuantity?: string | null
  baseUnit?: string | null
  itemUnitId?: string | null
  unitId?: string | null
  unitCode?: string | null
  baseUnitCode?: string | null
  conversionFactor?: string | null
  quantityIncrement?: string | null
  unitVersion?: number | null
  unitPrice?: string | null
  total?: string | null
}

export interface PurchaseDetailForReturnSources {
  id: string
  purchaseNo?: string
  currencyCode?: string | null
  items: PurchaseDetailItemApi[]
  returns?: Array<{
    id?: string
    purchaseNo?: string
    status?: string
    total?: string
    items?: PurchaseDetailReturnLineApi[]
  }> | null
}

export type LoadReturnSourcesResult =
  | { ok: true; lines: ReturnSourceLine[]; documentNo?: string; currency?: string }
  | { ok: false; refusal: ReturnPreviewRefusal }

export type SubmitPurchaseReturnResult =
  | { ok: true; purchaseReturn: { id: string; purchaseNo?: string; total?: string } }
  | { ok: false; refusal: ReturnPreviewRefusal }

type ItemUnitsLookup =
  | ReadonlyMap<string, ItemUnitsApiResponse>
  | Record<string, ItemUnitsApiResponse>

interface UnitSnapshotLine {
  baseUnit?: string | null
  itemUnitId?: string | null
  unitId?: string | null
  unitCode?: string | null
  baseUnitCode?: string | null
  conversionFactor?: string | null
  quantityIncrement?: string | null
  unitVersion?: number | null
}

interface ResolvedUnitSnapshot {
  originalItemUnitId: string
  originalUnitId: string
  originalUnitCode: string
  originalUnitName?: string
  baseUnitCode: string
  originalConversionFactor: string
  originalQuantityIncrement: string
  originalUnitVersion: number
}

function textValue(value: unknown): string | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : undefined
  }
  if (typeof value !== 'string') return undefined
  return value.trim() === '' ? undefined : value
}

function versionValue(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '') return undefined
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

function pickUnitName(
  locale: string | undefined,
  nameEn: string | null | undefined,
  nameAr: string | null | undefined,
): string | undefined {
  const useArabic = locale?.toLowerCase().startsWith('ar') ?? false
  const primary = useArabic ? nameAr : nameEn
  const fallback = useArabic ? nameEn : nameAr
  return textValue(primary) ?? textValue(fallback)
}

function formatMills(value: bigint): string {
  const scale = BigInt(1000)
  const zero = BigInt(0)
  const negative = value < zero
  const magnitude = negative ? -value : value
  const whole = magnitude / scale
  const fraction = (magnitude % scale).toString().padStart(3, '0')
  return `${negative ? '-' : ''}${whole.toString()}.${fraction}`
}

export function computeRemainingBaseQuantity(
  originalBaseQuantity: string | number,
  priorReturnedBaseQuantities: ReadonlyArray<string | number | null | undefined>,
): string {
  const original = BigInt(Math.abs(parseQuantityMills(originalBaseQuantity)))
  let returned = BigInt(0)
  for (const prior of priorReturnedBaseQuantities) {
    if (prior === null || prior === undefined) continue
    if (typeof prior === 'string' && prior.trim() === '') continue
    returned += BigInt(Math.abs(parseQuantityMills(prior)))
  }
  const remaining = original - returned
  if (remaining <= BigInt(0)) return '0.000'
  return formatMills(remaining)
}

export function mapItemUnitsToCompatibleOptions(
  view: ItemUnitsApiResponse | null | undefined,
  locale?: string,
): CompatibleReturnUnitOption[] {
  if (!view || !Array.isArray(view.mappings)) return []
  const baseUnitCode = textValue(view.baseUnit?.code)
  return view.mappings.map((row) => {
    const unitName = pickUnitName(locale, row.unitNameEn, row.unitNameAr)
    return {
      itemUnitId: row.id,
      unitId: row.unitId,
      unitCode: row.unitCode,
      ...(unitName !== undefined ? { unitName } : {}),
      ...(baseUnitCode !== undefined ? { baseUnitCode } : {}),
      conversionFactor: row.conversionFactor,
      quantityIncrement: row.quantityIncrement,
      unitVersion: versionValue(row.version) ?? 1,
      isBase: Boolean(row.isBase),
      isActive: Boolean(row.isActive && row.unitIsActive !== false),
    }
  })
}

function isReadonlyMap(value: unknown): value is ReadonlyMap<string, ItemUnitsApiResponse> {
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof (value as { get?: unknown }).get === 'function' &&
    typeof (value as { forEach?: unknown }).forEach === 'function' &&
    typeof (value as { entries?: unknown }).entries === 'function'
  )
}

function normalizeItemUnitsLookup(lookup: ItemUnitsLookup | null | undefined): Map<string, ItemUnitsApiResponse> {
  const normalized = new Map<string, ItemUnitsApiResponse>()
  if (!lookup) return normalized
  if (isReadonlyMap(lookup)) {
    lookup.forEach((value, key) => {
      if (typeof key === 'string' && key.trim() !== '') {
        normalized.set(key.toLowerCase(), value)
      }
    })
    return normalized
  }
  for (const [key, value] of Object.entries(lookup)) {
    if (key.trim() !== '') normalized.set(key.toLowerCase(), value)
  }
  return normalized
}

function resolveUnitSnapshot(
  line: UnitSnapshotLine,
  view: ItemUnitsApiResponse | undefined,
  locale: string | undefined,
): ResolvedUnitSnapshot | null {
  const baseUnit = view?.baseUnit ?? null
  const mappings: ItemUnitMappingApiRow[] =
    view && Array.isArray(view.mappings) ? view.mappings : []
  const rawItemUnitId = textValue(line.itemUnitId)
  if (rawItemUnitId) {
    const mapping = mappings.find((row) => row.id.toLowerCase() === rawItemUnitId.toLowerCase())
    const originalUnitCode =
      textValue(line.unitCode) ??
      textValue(mapping?.unitCode) ??
      textValue(baseUnit?.code) ??
      '1'
    const borrowedBaseUnit =
      baseUnit !== null && originalUnitCode.toLowerCase() === baseUnit.code.toLowerCase()
        ? baseUnit
        : null
    const unitName = mapping
      ? pickUnitName(locale, mapping.unitNameEn, mapping.unitNameAr)
      : borrowedBaseUnit
        ? pickUnitName(locale, borrowedBaseUnit.nameEn, borrowedBaseUnit.nameAr)
        : undefined
    const baseUnitCode =
      textValue(line.baseUnitCode) ??
      textValue(baseUnit?.code) ??
      originalUnitCode
    const originalConversionFactor =
      textValue(line.conversionFactor) ?? textValue(mapping?.conversionFactor) ?? '1'
    const originalQuantityIncrement =
      textValue(line.quantityIncrement) ??
      textValue(mapping?.quantityIncrement) ??
      textValue(baseUnit?.quantityIncrement) ??
      '1'
    const originalUnitVersion =
      versionValue(line.unitVersion) ?? versionValue(mapping?.version) ?? 1
    return {
      originalItemUnitId: rawItemUnitId,
      originalUnitId:
        textValue(line.unitId) ??
        textValue(mapping?.unitId) ??
        textValue(baseUnit?.unitId) ??
        rawItemUnitId,
      originalUnitCode,
      ...(unitName !== undefined ? { originalUnitName: unitName } : {}),
      baseUnitCode,
      originalConversionFactor,
      originalQuantityIncrement,
      originalUnitVersion,
    }
  }
  if (!baseUnit) {
    const legacyCode = textValue(line.baseUnit)
    if (!legacyCode) return null
    return {
      originalItemUnitId: legacyCode,
      originalUnitId: legacyCode,
      originalUnitCode: legacyCode,
      baseUnitCode: legacyCode,
      originalConversionFactor: '1',
      originalQuantityIncrement: '1',
      originalUnitVersion: 1,
    }
  }
  const baseRow =
    mappings.find((row) => row.id.toLowerCase() === baseUnit.itemUnitId.toLowerCase()) ??
    mappings.find((row) => row.unitId.toLowerCase() === baseUnit.unitId.toLowerCase())
  const unitName = pickUnitName(
    locale,
    baseRow?.unitNameEn ?? baseUnit.nameEn,
    baseRow?.unitNameAr ?? baseUnit.nameAr,
  )
  const originalUnitCode =
    textValue(baseUnit.code) ?? textValue(baseRow?.unitCode) ?? '1'
  return {
    originalItemUnitId: baseUnit.itemUnitId,
    originalUnitId: textValue(line.unitId) ?? baseUnit.unitId,
    originalUnitCode,
    ...(unitName !== undefined ? { originalUnitName: unitName } : {}),
    baseUnitCode: originalUnitCode,
    originalConversionFactor: textValue(baseRow?.conversionFactor) ?? '1',
    originalQuantityIncrement:
      textValue(baseRow?.quantityIncrement) ??
      textValue(baseUnit.quantityIncrement) ??
      '1',
    originalUnitVersion: versionValue(baseRow?.version) ?? 1,
  }
}

function buildCompatibleUnits(
  view: ItemUnitsApiResponse | undefined,
  locale: string | undefined,
  snapshot: ResolvedUnitSnapshot,
): CompatibleReturnUnitOption[] {
  const options = view ? mapItemUnitsToCompatibleOptions(view, locale) : []
  const hasOriginal = options.some(
    (option) => option.itemUnitId.toLowerCase() === snapshot.originalItemUnitId.toLowerCase(),
  )
  if (!hasOriginal) {
    options.push({
      itemUnitId: snapshot.originalItemUnitId,
      unitId: snapshot.originalUnitId,
      unitCode: snapshot.originalUnitCode,
      ...(snapshot.originalUnitName !== undefined ? { unitName: snapshot.originalUnitName } : {}),
      baseUnitCode: snapshot.baseUnitCode,
      conversionFactor: snapshot.originalConversionFactor,
      quantityIncrement: snapshot.originalQuantityIncrement,
      unitVersion: snapshot.originalUnitVersion,
      isBase: snapshot.originalUnitCode === snapshot.baseUnitCode,
      isOriginalUnit: true,
      isActive: view == null,
    })
  }
  return options
}

function buildSplitOwnership(
  sale: SaleDetailForReturnSources,
  line: SaleDetailItemApi,
): SplitBillOwnership | undefined {
  const basis = sale.splitRefundBasis
  if (!basis) return undefined
  const basisItem = basis.items.find((item) => item.id.toLowerCase() === line.id.toLowerCase())
  const hasMatchingAllocation = basisItem
    ? basis.allocations.some(
        (allocation) =>
          allocation.id.toLowerCase() ===
          (basisItem.restaurantBillPartLineId ?? '').toLowerCase(),
      )
    : false
  const hasPartLineId =
    typeof line.restaurantBillPartLineId === 'string' &&
    line.restaurantBillPartLineId.trim() !== ''
  if (!hasPartLineId && !hasMatchingAllocation) return undefined
  let share: ReturnType<typeof remainingShare> | undefined
  try {
    share = remainingShare(basis, line.id)
  } catch {
    share = undefined
  }
  let remainingPieces = '0.000'
  if (share) {
    const numerator = BigInt(share.numerator)
    const denominator = BigInt(share.denominator)
    if (denominator !== BigInt(0)) {
      remainingPieces = formatMills((numerator * BigInt(1000)) / denominator)
    } else {
      remainingPieces = '0.000'
    }
  }
  return {
    billLabel: sale.invoiceNo ?? sale.id,
    partNo: sale.restaurantPartNo ?? null,
    partCount: sale.restaurantPartCount ?? null,
    remainingPieces,
  }
}

export function buildSaleReturnSourceLines(
  sale: SaleDetailForReturnSources,
  itemUnitsByItemId: ItemUnitsLookup,
  options?: { locale?: string },
): ReturnSourceLine[] {
  const locale = options?.locale
  const unitsLookup = normalizeItemUnitsLookup(itemUnitsByItemId)
  const priorReturnLines = (sale.returns ?? []).flatMap((entry) => entry.items ?? [])
  const lines: ReturnSourceLine[] = []
  for (const line of sale.items ?? []) {
    if (line.lineKind === 'service_charge') continue
    if (line.item?.isGiftCard === true) continue
    const view = line.itemId ? unitsLookup.get(line.itemId.toLowerCase()) : undefined
    const snapshot = resolveUnitSnapshot(line, view, locale)
    if (!snapshot) continue
    const originalBaseQuantity =
      line.baseQuantity != null && String(line.baseQuantity).trim() !== ''
        ? line.baseQuantity
        : line.quantity
    const priorReturned = priorReturnLines
      .filter(
        (returned) =>
          returned.originalSaleItemId?.toLowerCase() === line.id.toLowerCase(),
      )
      .map((returned) => returned.baseQuantity ?? returned.quantity)
    const remainingBaseQuantity = computeRemainingBaseQuantity(originalBaseQuantity, priorReturned)
    const compatibleUnits = buildCompatibleUnits(view, locale, snapshot)
    const splitOwnership = buildSplitOwnership(sale, line)
    lines.push({
      originalLineId: line.id,
      itemId: line.itemId,
      itemName: line.itemName,
      originalItemUnitId: snapshot.originalItemUnitId,
      originalUnitId: snapshot.originalUnitId,
      originalUnitCode: snapshot.originalUnitCode,
      ...(snapshot.originalUnitName !== undefined
        ? { originalUnitName: snapshot.originalUnitName }
        : {}),
      baseUnitCode: snapshot.baseUnitCode,
      originalConversionFactor: snapshot.originalConversionFactor,
      originalQuantityIncrement: snapshot.originalQuantityIncrement,
      originalUnitVersion: snapshot.originalUnitVersion,
      originalQuantity: line.quantity,
      originalBaseQuantity: String(originalBaseQuantity),
      originalUnitPrice: line.unitPrice ?? undefined,
      historicalUnitPrice: line.unitPrice ?? undefined,
      originalLineTotal: line.total ?? undefined,
      remainingBaseQuantity,
      compatibleUnits,
      ...(splitOwnership !== undefined ? { splitOwnership } : {}),
    })
  }
  return lines
}

export function buildPurchaseReturnSourceLines(
  purchase: PurchaseDetailForReturnSources,
  itemUnitsByItemId: ItemUnitsLookup,
  options?: { locale?: string },
): ReturnSourceLine[] {
  const locale = options?.locale
  const unitsLookup = normalizeItemUnitsLookup(itemUnitsByItemId)
  const priorReturnLines = (purchase.returns ?? []).flatMap((entry) => entry.items ?? [])
  const lines: ReturnSourceLine[] = []
  for (const line of purchase.items ?? []) {
    const view = line.itemId ? unitsLookup.get(line.itemId.toLowerCase()) : undefined
    const snapshot = resolveUnitSnapshot(line, view, locale)
    if (!snapshot) continue
    const originalBaseQuantity =
      line.baseQuantity != null && String(line.baseQuantity).trim() !== ''
        ? line.baseQuantity
        : line.quantity
    const priorReturned = priorReturnLines
      .filter(
        (returned) =>
          returned.originalPurchaseItemId?.toLowerCase() === line.id.toLowerCase(),
      )
      .map((returned) => returned.baseQuantity ?? returned.quantity)
    const remainingBaseQuantity = computeRemainingBaseQuantity(originalBaseQuantity, priorReturned)
    const compatibleUnits = buildCompatibleUnits(view, locale, snapshot)
    lines.push({
      originalLineId: line.id,
      itemId: line.itemId,
      itemName: line.itemName || line.catalogItemName || '',
      originalItemUnitId: snapshot.originalItemUnitId,
      originalUnitId: snapshot.originalUnitId,
      originalUnitCode: snapshot.originalUnitCode,
      ...(snapshot.originalUnitName !== undefined
        ? { originalUnitName: snapshot.originalUnitName }
        : {}),
      baseUnitCode: snapshot.baseUnitCode,
      originalConversionFactor: snapshot.originalConversionFactor,
      originalQuantityIncrement: snapshot.originalQuantityIncrement,
      originalUnitVersion: snapshot.originalUnitVersion,
      originalQuantity: line.quantity,
      originalBaseQuantity: String(originalBaseQuantity),
      historicalUnitPrice: line.unitPrice ?? undefined,
      originalLineTotal: line.total ?? undefined,
      remainingBaseQuantity,
      compatibleUnits,
    })
  }
  return lines
}

export async function fetchCompatibleItemUnitsMap({
  itemIds,
  context,
  fetchImpl,
  signal,
}: {
  itemIds: readonly (string | null | undefined)[]
  context: 'customer-return' | 'supplier-return'
  fetchImpl?: typeof fetch
  signal?: AbortSignal
}): Promise<Map<string, ItemUnitsApiResponse>> {
  const uniqueIds: string[] = []
  const seen = new Set<string>()
  for (const rawId of itemIds) {
    if (typeof rawId !== 'string') continue
    const normalized = rawId.trim().toLowerCase()
    if (normalized === '' || seen.has(normalized)) continue
    seen.add(normalized)
    uniqueIds.push(normalized)
  }
  const result = new Map<string, ItemUnitsApiResponse>()
  const doFetch = fetchImpl ?? fetch
  await Promise.all(
    uniqueIds.map(async (itemId) => {
      try {
        const response = await doFetch(
          `/api/items/${encodeURIComponent(itemId)}/units?context=${encodeURIComponent(context)}`,
          { signal },
        )
        if (!response.ok) return
        const data: unknown = await response.json()
        if (
          data !== null &&
          typeof data === 'object' &&
          Array.isArray((data as { mappings?: unknown }).mappings)
        ) {
          result.set(itemId, data as ItemUnitsApiResponse)
        }
      } catch {
        return
      }
    }),
  )
  return result
}

async function readJsonBody(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    return null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export async function loadSaleReturnSourceLines({
  saleId,
  locale,
  fetchImpl,
  signal,
}: {
  saleId: string
  locale?: string
  fetchImpl?: typeof fetch
  signal?: AbortSignal
}): Promise<LoadReturnSourcesResult> {
  const doFetch = fetchImpl ?? fetch
  let response: Response
  try {
    response = await doFetch(`/api/sales/${encodeURIComponent(saleId)}`, { signal })
  } catch {
    return { ok: false, refusal: { status: 0, code: 'NETWORK_ERROR', stale: false } }
  }
  const body = await readJsonBody(response)
  if (!response.ok) {
    return { ok: false, refusal: parseReturnRefusalResponse(response.status, body) }
  }
  if (!isRecord(body)) {
    return { ok: false, refusal: { status: 500, code: 'UNKNOWN', stale: false } }
  }
  const sale = body as unknown as SaleDetailForReturnSources
  const itemIds = (Array.isArray(sale.items) ? sale.items : [])
    .filter((line) => line.lineKind !== 'service_charge' && line.item?.isGiftCard !== true)
    .map((line) => line.itemId)
  const itemUnitsByItemId = await fetchCompatibleItemUnitsMap({
    itemIds,
    context: 'customer-return',
    fetchImpl,
    signal,
  })
  const lines = buildSaleReturnSourceLines(sale, itemUnitsByItemId, { locale })
  return {
    ok: true,
    lines,
    documentNo: sale.invoiceNo,
    currency: sale.receipt?.currency ?? sale.currency ?? undefined,
  }
}

export async function loadPurchaseReturnSourceLines({
  purchaseId,
  locale,
  fetchImpl,
  signal,
}: {
  purchaseId: string
  locale?: string
  fetchImpl?: typeof fetch
  signal?: AbortSignal
}): Promise<LoadReturnSourcesResult> {
  const doFetch = fetchImpl ?? fetch
  let response: Response
  try {
    response = await doFetch(`/api/purchases/${encodeURIComponent(purchaseId)}`, { signal })
  } catch {
    return { ok: false, refusal: { status: 0, code: 'NETWORK_ERROR', stale: false } }
  }
  const body = await readJsonBody(response)
  if (!response.ok) {
    return { ok: false, refusal: parseReturnRefusalResponse(response.status, body) }
  }
  if (!isRecord(body)) {
    return { ok: false, refusal: { status: 500, code: 'UNKNOWN', stale: false } }
  }
  const purchase = body as unknown as PurchaseDetailForReturnSources
  const itemIds = (Array.isArray(purchase.items) ? purchase.items : [])
    .map((line) => line.itemId)
  const itemUnitsByItemId = await fetchCompatibleItemUnitsMap({
    itemIds,
    context: 'supplier-return',
    fetchImpl,
    signal,
  })
  const lines = buildPurchaseReturnSourceLines(purchase, itemUnitsByItemId, { locale })
  return {
    ok: true,
    lines,
    documentNo: purchase.purchaseNo,
    currency: purchase.currencyCode ?? undefined,
  }
}

export async function submitPurchaseReturn({
  purchaseId,
  request,
  preview,
  reason,
  fetchImpl,
}: {
  purchaseId: string
  request: ReturnPreviewRequestPayload
  preview?: ReturnPreviewData | null
  reason?: string | null
  fetchImpl?: typeof fetch
}): Promise<SubmitPurchaseReturnResult> {
  const items: Array<{
    originalPurchaseItemId: string
    itemUnitId: string
    unitVersion: number
    quantity: string
  }> = []
  for (const item of request.items ?? []) {
    const originalPurchaseItemId =
      typeof item.originalPurchaseItemId === 'string'
        ? item.originalPurchaseItemId.trim()
        : ''
    if (originalPurchaseItemId === '') {
      return {
        ok: false,
        refusal: { status: 400, code: 'UOM_ORIGINAL_LINE_REQUIRED', stale: false },
      }
    }
    items.push({
      originalPurchaseItemId,
      itemUnitId: item.itemUnitId,
      unitVersion: item.unitVersion,
      quantity: item.quantity,
    })
  }
  const purchasePreview =
    preview !== null && preview !== undefined && !('saleId' in preview) ? preview : null
  const total = purchasePreview?.totals.supplierCredit
  const trimmedReason = reason?.trim() ?? ''
  const payload: {
    uomContractVersion: 1
    items: Array<{
      originalPurchaseItemId: string
      itemUnitId: string
      unitVersion: number
      quantity: string
    }>
    total?: string
    returnReason?: string
    reason?: string
  } = { uomContractVersion: 1, items }
  if (total) payload.total = total
  if (trimmedReason !== '') {
    payload.returnReason = 'other'
    payload.reason = trimmedReason
  }
  const doFetch = fetchImpl ?? fetch
  let response: Response
  try {
    response = await doFetch(`/api/purchases/${encodeURIComponent(purchaseId)}/return`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
  } catch {
    return { ok: false, refusal: { status: 0, code: 'NETWORK_ERROR', stale: false } }
  }
  const body = await readJsonBody(response)
  if (!response.ok) {
    return { ok: false, refusal: parseReturnRefusalResponse(response.status, body) }
  }
  if (isRecord(body) && typeof body.id === 'string') {
    const purchaseReturn: { id: string; purchaseNo?: string; total?: string } = {
      id: body.id,
    }
    if (typeof body.purchaseNo === 'string') purchaseReturn.purchaseNo = body.purchaseNo
    if (typeof body.total === 'string') purchaseReturn.total = body.total
    return { ok: true, purchaseReturn }
  }
  return { ok: false, refusal: { status: 500, code: 'UNKNOWN', stale: false } }
}
