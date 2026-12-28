import { hasFields, invoke, type BridgeResult } from './bridge'
import { hasNativePlugin, PosPayDraft } from './plugins'
import { INPUT_LIMITS, normalizeKwd, normalizeUuid, type DraftHandleState, type DraftLineInput, type QuoteStatus } from './protocol'

// Draft bridge (specs/037-pospay-mobile/contracts/mobile.md, "Sealed cart
// handoff"). Every native reply is validated here before the UI reads a
// field: the page never sees the installation ID, the binding secret, the
// content digest, review grants or sealed handles.
export interface DraftHandle {
  draftId: string
  revision: number
  state: DraftHandleState
  expiresAt: number
}

export interface DraftContents {
  draftId: string
  revision: number
  shiftId: string
  customerId?: string
  lines: DraftLineInput[]
}

export interface DraftSaveResult {
  draftId: string
  revision: number
  expiresAt: number
}

export interface DraftQuote {
  revision: number
  status: QuoteStatus
  lines: DraftLineInput[]
  total: string
}

export interface SealedHandle {
  draftId: string
  revision: number
  sealedAt: number
}

export interface ReviewView {
  draftId: string
  expiresAt: number
  revision: number
  shiftId: string
  customerId?: string
  lines: DraftLineInput[]
}

export type { DraftHandleState, DraftLineInput, QuoteStatus }

const MAX_REVISION = 1_000_000
const MAX_EPOCH = 4_102_444_800_000 // 2100-01-01, keeps expiresAt/sealedAt sane

function revision(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_REVISION ? value : undefined
}

function epoch(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= MAX_EPOCH ? value : undefined
}

function id(value: unknown): string | undefined {
  return typeof value === 'string' ? normalizeUuid(value) ?? undefined : undefined
}

function line(value: unknown): DraftLineInput | undefined {
  if (!hasFields(value, 'itemId', 'quantity', 'price')) return undefined
  const itemId = id(value.itemId)
  const quantity = typeof value.quantity === 'number' && Number.isInteger(value.quantity)
    && value.quantity >= 0 && value.quantity <= INPUT_LIMITS.quantity ? value.quantity : undefined
  const price = normalizeKwd(typeof value.price === 'string' ? value.price : '')
  return itemId !== undefined && quantity !== undefined && price !== null
    ? { itemId, quantity, price } : undefined
}

function lines(value: unknown): DraftLineInput[] | undefined {
  if (!Array.isArray(value) || value.length > INPUT_LIMITS.lines || !value.every(line)) return undefined
  const ids = new Set(value.map(({ itemId }) => itemId))
  return ids.size === value.length ? value : undefined
}

function optionalId(value: Record<string, unknown>): string | undefined | null {
  // undefined = field absent; undefined return is ambiguous, so use null for invalid.
  if (!Object.hasOwn(value, 'customerId')) return undefined
  return id(value.customerId) ?? null
}

function parseSave(value: unknown): DraftSaveResult | undefined {
  if (!hasFields(value, 'draftId', 'revision', 'expiresAt')) return undefined
  const draftId = id(value.draftId)
  const rev = revision(value.revision)
  const expiresAt = epoch(value.expiresAt)
  return draftId !== undefined && rev !== undefined && expiresAt !== undefined
    ? { draftId, revision: rev, expiresAt } : undefined
}

function parseContents(value: unknown): DraftContents | undefined {
  if (!hasFields(value, 'draftId', 'revision', 'shiftId', 'lines')
    && !hasFields(value, 'draftId', 'revision', 'shiftId', 'customerId', 'lines')) return undefined
  const draftId = id(value.draftId)
  const rev = revision(value.revision)
  const shiftId = id(value.shiftId)
  const customerId = optionalId(value)
  const parsed = lines(value.lines)
  if (draftId === undefined || rev === undefined || shiftId === undefined
    || customerId === null || parsed === undefined) return undefined
  return {
    draftId, revision: rev, shiftId,
    ...(customerId !== undefined ? { customerId } : {}),
    lines: parsed,
  }
}

function parseQuote(value: unknown): DraftQuote | undefined {
  if (!hasFields(value, 'revision', 'status', 'lines', 'total')) return undefined
  const rev = revision(value.revision)
  const total = normalizeKwd(typeof value.total === 'string' ? value.total : '')
  const parsed = lines(value.lines)
  if (rev === undefined || total === null || parsed === undefined) return undefined
  if (value.status !== 'ready' && value.status !== 'changed' && value.status !== 'insufficient') return undefined
  return { revision: rev, status: value.status, lines: parsed, total }
}

function handles(value: unknown, states: readonly DraftHandleState[]): DraftHandle[] | undefined {
  if (!hasFields(value, 'drafts') || !Array.isArray(value.drafts) || value.drafts.length > INPUT_LIMITS.rows) return undefined
  const out: DraftHandle[] = []
  for (const entry of value.drafts) {
    if (!hasFields(entry, 'draftId', 'revision', 'state', 'expiresAt')) return undefined
    const draftId = id(entry.draftId)
    const rev = revision(entry.revision)
    const expiresAt = epoch(entry.expiresAt)
    if (draftId === undefined || rev === undefined || expiresAt === undefined) return undefined
    if (!states.includes(entry.state as DraftHandleState)) return undefined
    out.push({ draftId, revision: rev, state: entry.state as DraftHandleState, expiresAt })
  }
  return out
}

function parseSealed(value: unknown): SealedHandle[] | undefined {
  if (!hasFields(value, 'drafts') || !Array.isArray(value.drafts) || value.drafts.length > INPUT_LIMITS.rows) return undefined
  const out: SealedHandle[] = []
  for (const entry of value.drafts) {
    if (!hasFields(entry, 'draftId', 'revision', 'sealedAt')) return undefined
    const draftId = id(entry.draftId)
    const rev = revision(entry.revision)
    const sealedAt = epoch(entry.sealedAt)
    if (draftId === undefined || rev === undefined || sealedAt === undefined) return undefined
    out.push({ draftId, revision: rev, sealedAt })
  }
  return out
}

function parseReviewView(value: unknown): ReviewView | undefined {
  if (!hasFields(value, 'draftId', 'expiresAt', 'revision', 'shiftId', 'lines')
    && !hasFields(value, 'draftId', 'expiresAt', 'revision', 'shiftId', 'customerId', 'lines')) return undefined
  const draftId = id(value.draftId)
  const expiresAt = epoch(value.expiresAt)
  const rev = revision(value.revision)
  const shiftId = id(value.shiftId)
  const customerId = optionalId(value)
  const parsed = lines(value.lines)
  if (draftId === undefined || expiresAt === undefined || rev === undefined || shiftId === undefined
    || customerId === null || parsed === undefined) return undefined
  return {
    draftId, expiresAt, revision: rev, shiftId,
    ...(customerId !== undefined ? { customerId } : {}),
    lines: parsed,
  }
}

function parseSuccess(value: unknown): { success: true } | undefined {
  return hasFields(value, 'success') && value.success === true ? { success: true } : undefined
}

function parseBound(value: unknown): { bound: true } | undefined {
  return hasFields(value, 'bound') && value.bound === true ? { bound: true } : undefined
}

function parseAuthenticated(value: unknown): { authenticated: true } | undefined {
  return hasFields(value, 'authenticated') && value.authenticated === true ? { authenticated: true } : undefined
}

function parseExpires(value: unknown): { expiresAt: number } | undefined {
  if (!hasFields(value, 'expiresAt')) return undefined
  const expiresAt = epoch(value.expiresAt)
  return expiresAt !== undefined ? { expiresAt } : undefined
}

function unavailable<T>(): Promise<BridgeResult<T>> {
  return Promise.resolve({ ok: false, failure: 'bridge-unavailable' })
}

function checkedId(value: string): string | null {
  return normalizeUuid(value)
}

function validSaveRequest(request: { draftId?: string; shiftId: string; customerId?: string; lines: DraftLineInput[] }): boolean {
  if (checkedId(request.shiftId) === null) return false
  if (request.customerId !== undefined && checkedId(request.customerId) === null) return false
  if (request.draftId !== undefined && checkedId(request.draftId) === null) return false
  if (request.lines.length === 0 || request.lines.length > INPUT_LIMITS.lines) return false
  return request.lines.every(({ itemId, quantity, price }) =>
    checkedId(itemId) !== null && Number.isInteger(quantity) && quantity >= 1
    && quantity <= INPUT_LIMITS.quantity && normalizeKwd(price) !== null)
}

export const draftBridge = {
  bind(): Promise<BridgeResult<{ bound: true }>> {
    if (!hasNativePlugin('PosPayDraft')) return unavailable()
    return invoke((version) => PosPayDraft.bind(version), parseBound)
  },

  list(): Promise<BridgeResult<DraftHandle[]>> {
    if (!hasNativePlugin('PosPayDraft')) return unavailable()
    return invoke((version) => PosPayDraft.list(version), (value) => handles(value, ['editable', 'locked']))
  },

  save(request: { draftId?: string; shiftId: string; customerId?: string; lines: DraftLineInput[] }): Promise<BridgeResult<DraftSaveResult>> {
    if (!validSaveRequest(request)) return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    if (!hasNativePlugin('PosPayDraft')) return unavailable()
    return invoke((version) => PosPayDraft.save({
      ...version,
      ...(request.draftId !== undefined ? { draftId: checkedId(request.draftId) as string } : {}),
      shiftId: checkedId(request.shiftId) as string,
      ...(request.customerId !== undefined ? { customerId: checkedId(request.customerId) as string } : {}),
      lines: request.lines.map(({ itemId, quantity, price }) => ({
        itemId: checkedId(itemId) as string, quantity, price: normalizeKwd(price) as string,
      })),
    }), parseSave)
  },

  reveal(draftId: string): Promise<BridgeResult<DraftContents>> {
    const checked = checkedId(draftId)
    if (checked === null) return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    if (!hasNativePlugin('PosPayDraft')) return unavailable()
    return invoke((version) => PosPayDraft.reveal({ ...version, draftId: checked }), (value) => {
      const parsed = parseContents(value)
      return parsed !== undefined && parsed.draftId === checked ? parsed : undefined
    })
  },

  quote(draftId: string): Promise<BridgeResult<DraftQuote>> {
    const checked = checkedId(draftId)
    if (checked === null) return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    if (!hasNativePlugin('PosPayDraft')) return unavailable()
    return invoke((version) => PosPayDraft.quote({ ...version, draftId: checked }), parseQuote)
  },

  discard(draftId: string): Promise<BridgeResult<{ success: true }>> {
    const checked = checkedId(draftId)
    if (checked === null) return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    if (!hasNativePlugin('PosPayDraft')) return unavailable()
    return invoke((version) => PosPayDraft.discard({ ...version, draftId: checked }), parseSuccess)
  },

  lock(draftId: string): Promise<BridgeResult<{ success: true }>> {
    const checked = checkedId(draftId)
    if (checked === null) return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    if (!hasNativePlugin('PosPayDraft')) return unavailable()
    return invoke((version) => PosPayDraft.lock({ ...version, draftId: checked }), parseSuccess)
  },

  seal(draftId: string): Promise<BridgeResult<{ success: true }>> {
    const checked = checkedId(draftId)
    if (checked === null) return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    if (!hasNativePlugin('PosPayDraft')) return unavailable()
    return invoke((version) => PosPayDraft.seal({ ...version, draftId: checked }), parseSuccess)
  },

  supervisorLogin(input: { email: string; password: string }): Promise<BridgeResult<{ authenticated: true }>> {
    if (!hasNativePlugin('PosPayDraft')) return unavailable()
    return invoke(
      (version) => PosPayDraft.supervisorLogin({ ...version, email: input.email, password: input.password }),
      parseAuthenticated,
      'invalid-credentials',
    )
  },

  supervisorList(): Promise<BridgeResult<SealedHandle[]>> {
    if (!hasNativePlugin('PosPayDraft')) return unavailable()
    return invoke((version) => PosPayDraft.supervisorList(version), parseSealed)
  },

  reviewOpen(draftId: string): Promise<BridgeResult<{ expiresAt: number }>> {
    const checked = checkedId(draftId)
    if (checked === null) return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    if (!hasNativePlugin('PosPayDraft')) return unavailable()
    return invoke((version) => PosPayDraft.reviewOpen({ ...version, draftId: checked }), parseExpires)
  },

  reviewCheck(draftId: string): Promise<BridgeResult<ReviewView>> {
    const checked = checkedId(draftId)
    if (checked === null) return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    if (!hasNativePlugin('PosPayDraft')) return unavailable()
    return invoke((version) => PosPayDraft.reviewCheck({ ...version, draftId: checked }), (value) => {
      const parsed = parseReviewView(value)
      return parsed !== undefined && parsed.draftId === checked ? parsed : undefined
    })
  },

  reviewDiscard(draftId: string): Promise<BridgeResult<{ success: true }>> {
    const checked = checkedId(draftId)
    if (checked === null) return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    if (!hasNativePlugin('PosPayDraft')) return unavailable()
    return invoke((version) => PosPayDraft.reviewDiscard({ ...version, draftId: checked }), parseSuccess)
  },

  reviewEnd(draftId?: string): Promise<BridgeResult<{ success: true }>> {
    if (!hasNativePlugin('PosPayDraft')) return unavailable()
    if (draftId === undefined) return invoke((version) => PosPayDraft.reviewEnd(version), parseSuccess)
    const checked = checkedId(draftId)
    if (checked === null) return Promise.resolve({ ok: false, failure: 'bad-request' as const })
    return invoke((version) => PosPayDraft.reviewEnd({ ...version, draftId: checked }), parseSuccess)
  },
}

export function supportsDrafts(): boolean {
  return hasNativePlugin('PosPayDraft')
}
