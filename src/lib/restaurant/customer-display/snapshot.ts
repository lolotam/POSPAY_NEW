// Guest board assembly and the opaque snapshot cursor (station 021, T040/T051/T091,
// plan §8.2, §9.6 and §9.7).
//
// The projection's internal evaluations are mapped explicitly to the strict
// `guestBoard` allow-list: complete accepted public numbers only, grouped by
// their confirmed preparation state. No restaurant or kitchen object is ever
// spread into the response, and no customer, table, staff, item, modifier,
// note, delivery, financial, branch, policy, device or internal record value
// or key crosses this mapping (AC-007, AC-025, FR-020, FR-021).
//
// The `cursor` is an opaque, display-bound synchronization value for later
// announcement comparisons (plan §9.7, T088/T091). It is sealed with the
// display key under its own additional-authenticated-data purpose — the
// established AES-256-GCM sealing of `authorization.ts` (FR-073) — so the
// guest can neither read nor forge it and cursor bytes can never be opened as
// a browser credential or a pairing token. Its compact binary v2 payload
// carries no raw fact or identifier: only the schema version, the display
// binding digest, a truncation flag and per-order SHA-256 tags with their
// observed Ready cycle, bounded to at most 240 entries so the base64url token
// stays inside the `guestBoard` 40–4096 bound.
//
// The first authorized snapshot is the silent baseline (plan §9.7):
// without a valid previous cursor from the same display/policy context,
// `announcements` stays empty; later snapshots announce only Ready entries
// whose confirmed cycle advanced beyond what the previous cursor observed.

import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { RestaurantOrderType } from '@/lib/pos/restaurant-order-type-policy'
import { requireDisplayKey } from './authorization'
import type { GuestBoardSnapshot } from './contracts'
import { projectPreparation, type Evaluation, type PreparationOrder } from './projection'

// The scope the board is bound to: the one authorized display and its policy
// context, exactly what `withCustomerDisplay` verifies before this assembly
// runs (station 021, plan §7.5). The route never constructs it from a request.
export type SnapshotScope = {
  tenantId: string
  branchId: string
  displayId: string
  orderTypes: readonly RestaurantOrderType[]
  revision: number
  deviceRevision?: number
}

// The cursor's own sealing purpose: distinct from the browser credential and
// the pairing locator purposes, so cursor bytes are mutually illegible with
// every other token kind this key seals (FR-073).
const cursorPurpose = Buffer.from('restaurant-customer-display-cursor:v1')

// The digests name their schema, then the binding facts: the display identity,
// its policy revision and device revision. Digesting instead of sealing the
// raw values keeps identifiers out of the payload entirely.
const cursorBindingSchema = 'restaurant-customer-display-snapshot-cursor:v2'
const cursorOrderSchema = 'restaurant-customer-display-order:v2'

const CURSOR_VERSION = 2
// Byte layout: version (1) | binding digest (32) | truncated flag (1) |
// entry count as uint16BE (2), followed by 12-byte entries of an 8-byte
// order tag and a uint32BE clamped Ready cycle.
const CURSOR_HEADER_BYTES = 36
const CURSOR_ENTRY_BYTES = 12
const MAX_CURSOR_ENTRIES = 240
const IV_BYTES = 12
const TAG_BYTES = 16
const CURSOR_PATTERN = /^[A-Za-z0-9_-]{40,4096}$/

function bindingBuffer(scope: SnapshotScope): Buffer {
  return createHash('sha256').update([
    cursorBindingSchema,
    scope.tenantId,
    scope.branchId,
    scope.displayId,
    String(scope.revision),
    String(scope.deviceRevision ?? 0),
  ].join('\n')).digest()
}

function orderTag(scope: SnapshotScope, orderId: string, orderNo: string): Buffer {
  return createHash('sha256').update([
    cursorOrderSchema,
    scope.tenantId,
    scope.branchId,
    orderId,
    orderNo,
  ].join('\n')).digest().subarray(0, 8)
}

function clampCycle(cycle: number): number {
  return Math.min(Math.max(0, Math.trunc(cycle)), 0xffffffff)
}

function observedCycle(entry: Pick<Evaluation, 'state' | 'readyCycle'>): number {
  const cycle = clampCycle(entry.readyCycle)
  // A legacy Ready order with no readiness row yet is already in its first Ready cycle (1).
  return entry.state === 'ready' && cycle === 0 ? 1 : cycle
}

function sealSnapshotCursor(
  scope: SnapshotScope, readyEntries: readonly Pick<Evaluation, 'orderId' | 'orderNo' | 'readyCycle'>[],
): string {
  const count = Math.min(readyEntries.length, MAX_CURSOR_ENTRIES)
  const truncated = readyEntries.length > MAX_CURSOR_ENTRIES ? 1 : 0
  const payload = Buffer.alloc(CURSOR_HEADER_BYTES + count * CURSOR_ENTRY_BYTES)
  payload[0] = CURSOR_VERSION
  bindingBuffer(scope).copy(payload, 1)
  payload[33] = truncated
  payload.writeUInt16BE(count, 34)
  for (let index = 0; index < count; index++) {
    const entry = readyEntries[index]
    const offset = CURSOR_HEADER_BYTES + index * CURSOR_ENTRY_BYTES
    orderTag(scope, entry.orderId, entry.orderNo).copy(payload, offset)
    payload.writeUInt32BE(clampCycle(entry.readyCycle), offset + 8)
  }
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv('aes-256-gcm', requireDisplayKey(), iv)
  cipher.setAAD(cursorPurpose)
  const body = Buffer.concat([cipher.update(payload), cipher.final()])
  // Even the full 240-entry payload seals into a bounded base64url token
  // (2944 bytes -> 3926 characters), strictly inside the 40–4096 bound.
  return Buffer.concat([iv, body, cipher.getAuthTag()]).toString('base64url')
}

type OpenedCursor = { truncated: boolean; observed: Map<string, number> }

function openSnapshotCursor(scope: SnapshotScope, previousCursor: string): OpenedCursor | null {
  if (typeof previousCursor !== 'string' || !CURSOR_PATTERN.test(previousCursor)) return null
  const bytes = Buffer.from(previousCursor, 'base64url')
  if (bytes.length < IV_BYTES + CURSOR_HEADER_BYTES + TAG_BYTES) return null
  if (bytes.toString('base64url') !== previousCursor) return null
  let payload: Buffer
  try {
    const decipher = createDecipheriv('aes-256-gcm', requireDisplayKey(), bytes.subarray(0, IV_BYTES))
    decipher.setAAD(cursorPurpose)
    decipher.setAuthTag(bytes.subarray(bytes.length - TAG_BYTES))
    payload = Buffer.concat([
      decipher.update(bytes.subarray(IV_BYTES, bytes.length - TAG_BYTES)),
      decipher.final(),
    ])
  } catch {
    return null
  }
  if (payload.length < CURSOR_HEADER_BYTES || payload[0] !== CURSOR_VERSION) return null
  if (!timingSafeEqual(payload.subarray(1, 33), bindingBuffer(scope))) return null
  const truncated = payload[33]
  if (truncated !== 0 && truncated !== 1) return null
  const count = payload.readUInt16BE(34)
  if (payload.length !== CURSOR_HEADER_BYTES + count * CURSOR_ENTRY_BYTES) return null
  const observed = new Map<string, number>()
  for (let index = 0; index < count; index++) {
    const offset = CURSOR_HEADER_BYTES + index * CURSOR_ENTRY_BYTES
    observed.set(
      payload.subarray(offset, offset + 8).toString('hex'),
      payload.readUInt32BE(offset + 8),
    )
  }
  return { truncated: truncated === 1, observed }
}

const compareText = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0)

function readySortKey(entry: Pick<Evaluation, 'readySince' | 'readySinceMicros' | 'submittedAt'>): string {
  if (entry.readySinceMicros) return entry.readySinceMicros
  return (entry.readySince ?? entry.submittedAt).toISOString().replace(/Z$/, '000Z')
}

// Map the projected preparation to the public board. Deterministic order
// (plan §9.6): Preparing sorts by earliest confirmed submission, Ready by the
// timestamp of its current Ready cycle (falling back to submission when no
// cycle evidence exists), then the stable accepted number and internal order
// identity as final tie-breakers.
export function buildGuestBoardSnapshot(
  scope: SnapshotScope, orders: readonly PreparationOrder[], previousCursor?: string | null,
): GuestBoardSnapshot {
  const projected = projectPreparation(scope, orders)
  const preparing = projected
    .filter(evaluation => evaluation.state === 'preparing')
    .sort((a, b) => a.submittedAt.getTime() - b.submittedAt.getTime()
      || compareText(a.orderNo, b.orderNo) || compareText(a.orderId, b.orderId))
  const ready = projected
    .filter(evaluation => evaluation.state === 'ready')
    .sort((a, b) => compareText(readySortKey(a), readySortKey(b))
      || compareText(a.orderNo, b.orderNo) || compareText(a.orderId, b.orderId))
  const previous = previousCursor ? openSnapshotCursor(scope, previousCursor) : null
  const tagOf = (entry: Pick<Evaluation, 'orderId' | 'orderNo'>) =>
    orderTag(scope, entry.orderId, entry.orderNo).toString('hex')
  // Transition-aware announcements (T091): without a valid previous cursor
  // this is the silent baseline. Otherwise announce only entries whose
  // recorded Ready cycle advanced beyond the previous observation, or entries
  // absent from an untruncated cursor; inherited deterministic Ready order.
  const announcements = previous ? ready.filter(entry => {
    const currentCycle = clampCycle(entry.readyCycle)
    if (currentCycle <= 0) return false
    const seenCycle = previous.observed.get(tagOf(entry))
    return seenCycle !== undefined ? currentCycle > seenCycle : !previous.truncated
  }).map(entry => entry.orderNo) : []
  // Retain all previously tracked entries (Preparing and Ready, including any
  // tracked entry with a zero or advanced observed cycle) strictly ahead of
  // untracked ones so an untracked Preparing order can never evict a tracked
  // Ready order and a tracked order returning to Preparing keeps its observed
  // cycle even when the truncated cursor only has room for the first 240 entries.
  const wasTracked = (entry: Evaluation) => previous?.observed.has(tagOf(entry)) ?? false
  const cursorEntry = (entry: Evaluation) => ({
    orderId: entry.orderId,
    orderNo: entry.orderNo,
    readyCycle: Math.max(observedCycle(entry), previous?.observed.get(tagOf(entry)) ?? 0),
  })
  const trackedPreparing = preparing.filter(wasTracked).map(cursorEntry)
  const trackedReady = ready.filter(wasTracked).map(cursorEntry)
  const untrackedReady = ready.filter(entry => !wasTracked(entry)).map(cursorEntry)
  const untrackedPreparing = preparing
    .filter(entry => !wasTracked(entry) && clampCycle(entry.readyCycle) > 0)
    .map(cursorEntry)
  return {
    preparing: preparing.map(evaluation => evaluation.orderNo),
    ready: ready.map(evaluation => evaluation.orderNo),
    announcements,
    cursor: sealSnapshotCursor(scope, [
      ...trackedPreparing, ...trackedReady, ...untrackedReady, ...untrackedPreparing,
    ]),
  }
}
