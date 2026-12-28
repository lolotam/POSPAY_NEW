import crypto from 'node:crypto'
import { and, eq, inArray, sql } from 'drizzle-orm'
import type { NextResponse } from 'next/server'
import { activityLogs, items, warehouses, warehouseStock } from '@/lib/db/schema'
import { withTenant, type TenantDb, type TenantSessionContext } from '@/lib/db/tenant-context'
import { BranchScopeError } from '@/lib/branches/errors'
import type { Permission } from '@/lib/auth/require-fresh-permission'
import type { MobileActor } from './company-access'
import { hasCurrentCompanyAccess, readActiveBranch, readLinkedMobileMember } from './company-access'
import { holdsMobilePermission } from './context'
import { mobileJson, mobileRefusal } from './contract'
import { formatKwdMills, parseKwdMills } from './pos-money'
import { demoItems } from './pos-schema'
import { demoSaleGateOpen, verifyDemoDatabase, type MobilePosBinding } from './pos'
import type { MobileSession } from './session'

// Draft validation and supervisor review of 037-C (FR-007/FR-008). The draft
// itself is a local device record: these helpers never store cart contents.
// They issue and verify the stateless artifacts the contract needs — an
// installation binding (an HMAC over installation and validated context) and
// a short-lived supervisor review grant — re-read the live membership,
// permission, prices and stock on every request, and audit grants and
// disposals in the existing activity log. No draft table exists and no
// migration is added.

export interface MobileDraftScope {
  tenantId: string
  branchId: string
  userId: string
}

export type DraftErrorCode = 'INVALID_REQUEST'

export type MobileDraftResult<T> =
  | { kind: 'ok'; value: T }
  | { kind: 'denied' }
  | { kind: 'permission' }
  | { kind: 'invalid'; code: DraftErrorCode }
  | { kind: 'unavailable' }

export interface DraftCartLine {
  itemId: string
  quantity: number
  price: string
}

export interface DraftQuote {
  status: 'ready' | 'changed' | 'insufficient'
  lines: Array<{ itemId: string; quantity: number; price: string }>
  total: string
}

const TOKEN_PREFIX = 'drt:v1:'
const GRANT_TTL_MS = 5 * 60 * 1000
const BINDING_PAYLOAD_BYTES = 88 // tenantId(16) userId(16) branchId(16) nonce(8) mac(32)
const GRANT_PAYLOAD_BYTES = 132 // draftId(16) supervisor(16) issuer(16) tenant(16) branch(16) revision(4) expiry(8) nonce(8) mac(32)

function draftSecretMaterial(): string | null {
  const secret = process.env.NEXTAUTH_SECRET ?? process.env.AUTH_SECRET
  return typeof secret === 'string' && secret.length >= 16 ? secret : null
}

function draftBindingKey(material: string): Buffer {
  return crypto.createHmac('sha256', material).update('pospay-mobile-draft-binding-v1').digest()
}

function draftGrantKey(material: string): Buffer {
  return crypto.createHmac('sha256', material).update('pospay-mobile-draft-grant-v1').digest()
}

function uuidBytes(uuid: string): Buffer | null {
  const hex = uuid.replace(/-/g, '')
  return /^[0-9a-f]{32}$/.test(hex) ? Buffer.from(hex, 'hex') : null
}

function bytesUuid(bytes: Buffer): string {
  const hex = bytes.toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}

function bindingMac(key: Buffer, installationId: string, scope: MobileDraftScope, nonce: Buffer): Buffer {
  return crypto.createHmac('sha256', key)
    .update(`draft-bind-v1|${installationId}|${scope.tenantId}|${scope.userId}|${scope.branchId}|${nonce.toString('hex')}`)
    .digest()
}

/**
 * Issues the opaque binding of one installation to the validated membership,
 * tenant and branch. The scope travels inside the token under the MAC, so the
 * server can recover it without a draft table and the client cannot tamper
 * with it. Returns null when no server secret is configured; callers fail
 * closed on that.
 */
export function issueDraftBinding(installationId: string, scope: MobileDraftScope): string | null {
  const material = draftSecretMaterial()
  if (!material) return null
  const tenant = uuidBytes(scope.tenantId)
  const user = uuidBytes(scope.userId)
  const branch = uuidBytes(scope.branchId)
  if (!tenant || !user || !branch) return null
  const nonce = crypto.randomBytes(8)
  const mac = bindingMac(draftBindingKey(material), installationId, scope, nonce)
  return TOKEN_PREFIX + Buffer.concat([tenant, user, branch, nonce, mac]).toString('base64url')
}

/**
 * Verifies a presented binding for one installation and recovers the scope it
 * was issued for. Every field is re-compared against the live session context
 * by the caller; the token alone never authorizes anything.
 */
export function readDraftBinding(token: string, installationId: string): MobileDraftScope | null {
  const material = draftSecretMaterial()
  if (!material || !token.startsWith(TOKEN_PREFIX)) return null
  let payload: Buffer
  try {
    payload = Buffer.from(token.slice(TOKEN_PREFIX.length), 'base64url')
  } catch {
    return null
  }
  if (payload.length !== BINDING_PAYLOAD_BYTES) return null
  const scope: MobileDraftScope = {
    tenantId: bytesUuid(payload.subarray(0, 16)),
    userId: bytesUuid(payload.subarray(16, 32)),
    branchId: bytesUuid(payload.subarray(32, 48)),
  }
  const nonce = payload.subarray(48, 56)
  const expected = bindingMac(draftBindingKey(material), installationId, scope, nonce)
  if (!crypto.timingSafeEqual(payload.subarray(56, 88), expected)) return null
  return scope
}

export interface DraftGrantFields {
  installationId: string
  draftId: string
  revision: number
  digest: string
  tenantId: string
  branchId: string
  issuerUserId: string
  supervisorUserId: string
}

function grantMacInput(fields: Omit<DraftGrantFields, 'supervisorUserId'>, supervisorUserId: string, expiry: Buffer, nonce: Buffer): string {
  return [
    'draft-grant-v1',
    fields.installationId,
    fields.draftId,
    String(fields.revision),
    fields.digest,
    fields.tenantId,
    fields.branchId,
    fields.issuerUserId,
    supervisorUserId,
    expiry.toString('hex'),
    nonce.toString('hex'),
  ].join('|')
}

/**
 * Issues the five-minute review grant of one sealed draft handle. The grant is
 * bound to the installation, the exact draft id, revision and digest, the
 * scope and the supervisor; the expiry travels inside the token so the server
 * stays stateless.
 */
export function issueDraftGrant(fields: DraftGrantFields): { grant: string; expiresAt: number } | null {
  const material = draftSecretMaterial()
  if (!material) return null
  const draft = uuidBytes(fields.draftId)
  const supervisor = uuidBytes(fields.supervisorUserId)
  const issuer = uuidBytes(fields.issuerUserId)
  const tenant = uuidBytes(fields.tenantId)
  const branch = uuidBytes(fields.branchId)
  if (!draft || !supervisor || !issuer || !tenant || !branch) return null
  if (fields.revision < 1 || fields.revision > 0xffffffff) return null
  const expiresAt = Date.now() + GRANT_TTL_MS
  const expiry = Buffer.alloc(8)
  expiry.writeBigUInt64BE(BigInt(expiresAt))
  const revision = Buffer.alloc(4)
  revision.writeUInt32BE(fields.revision)
  const nonce = crypto.randomBytes(8)
  const mac = crypto.createHmac('sha256', draftGrantKey(material))
    .update(grantMacInput(fields, fields.supervisorUserId, expiry, nonce))
    .digest()
  const grant = TOKEN_PREFIX + Buffer.concat([
    draft, supervisor, issuer, tenant, branch, revision, expiry, nonce, mac,
  ]).toString('base64url')
  return { grant, expiresAt }
}

/**
 * Verifies a presented grant against the request it accompanies. A grant made
 * for another installation, draft, revision, digest or scope fails the MAC;
 * an expired grant fails the embedded clock. Returns the recovered fields or
 * null; the caller still re-checks the live supervisor authorization.
 */
export function readDraftGrant(
  grant: string,
  request: { installationId: string; draftId: string; revision: number; digest: string; tenantId: string; branchId: string; issuerUserId: string },
): (DraftGrantFields & { expiresAt: number }) | null {
  const material = draftSecretMaterial()
  if (!material || !grant.startsWith(TOKEN_PREFIX)) return null
  let payload: Buffer
  try {
    payload = Buffer.from(grant.slice(TOKEN_PREFIX.length), 'base64url')
  } catch {
    return null
  }
  if (payload.length !== GRANT_PAYLOAD_BYTES) return null
  // The layout of issueDraftGrant: draft(16) supervisor(16) issuer(16)
  // tenant(16) branch(16) revision(4) expiry(8) nonce(8) mac(32).
  const supervisorUserId = bytesUuid(payload.subarray(16, 32))
  const fields = {
    installationId: request.installationId,
    draftId: bytesUuid(payload.subarray(0, 16)),
    revision: payload.subarray(80, 84).readUInt32BE(0),
    digest: request.digest,
    tenantId: bytesUuid(payload.subarray(48, 64)),
    branchId: bytesUuid(payload.subarray(64, 80)),
    issuerUserId: bytesUuid(payload.subarray(32, 48)),
    supervisorUserId,
  }
  const expiry = payload.subarray(84, 92)
  const nonce = payload.subarray(92, 100)
  const expected = crypto.createHmac('sha256', draftGrantKey(material))
    .update(grantMacInput(fields, supervisorUserId, expiry, nonce))
    .digest()
  if (!crypto.timingSafeEqual(payload.subarray(100, 132), expected)) return null
  if (fields.draftId !== request.draftId || fields.revision !== request.revision) return null
  if (fields.tenantId !== request.tenantId || fields.branchId !== request.branchId) return null
  if (fields.issuerUserId !== request.issuerUserId) return null
  const expiresAt = Number(expiry.readBigUInt64BE(0))
  if (!(expiresAt > Date.now())) return null
  return { ...fields, expiresAt }
}

/**
 * Runs one draft action inside the tenant RLS transaction of the bound
 * context: live company access, membership, active branch and the requested
 * permission (or none, for the owner's own disposal report) are re-read on
 * every call, so a revoked member cannot act. The route callback checks the
 * branch scope itself before it touches draft data.
 */
export async function withMobileDraftContext<T>(
  session: MobileSession,
  actor: MobileActor,
  binding: MobilePosBinding,
  permission: Permission | null,
  run: (tx: TenantDb, person: TenantSessionContext, ctx: MobileDraftScope) => Promise<MobileDraftResult<T>>,
): Promise<MobileDraftResult<T>> {
  const person: TenantSessionContext = { user: { id: actor.userId, tenantId: binding.tenantId, accountId: session.accountId } }
  const ctx: MobileDraftScope = { tenantId: binding.tenantId, branchId: binding.branchId, userId: actor.userId }
  try {
    return await withTenant(person, async (tx) => {
      if (!(await hasCurrentCompanyAccess(tx, actor))) return { kind: 'denied' }
      const member = await readLinkedMobileMember(tx, binding.tenantId, session.accountId)
      if (!member || member.user.id !== actor.userId) return { kind: 'denied' }
      if (!(await readActiveBranch(tx, binding.tenantId, binding.branchId))) return { kind: 'denied' }
      if (permission !== null && !(await holdsMobilePermission(tx, member, permission))) return { kind: 'permission' }
      return run(tx, person, ctx)
    })
  } catch (error) {
    if (error instanceof BranchScopeError) return { kind: 'denied' }
    console.error('[mobile] draft operation is unavailable')
    return { kind: 'unavailable' }
  }
}

/** Maps a draft outcome to the mobile contract answer: 200 success, 400/403 refusals, 503 outage. */
export function mobileDraftResponse<T>(result: MobileDraftResult<T>): NextResponse {
  switch (result.kind) {
    case 'ok': return mobileJson(result.value)
    case 'denied': return mobileRefusal(403, 'BRANCH_DENIED')
    case 'permission': return mobileRefusal(403, 'MOBILE_NOT_ALLOWED')
    case 'invalid': return mobileRefusal(400, result.code)
    case 'unavailable': return mobileRefusal(503, 'VALIDATION_UNAVAILABLE')
  }
}

/** True when this deployment serves the isolated Android demo catalog. */
export async function readDemoDraftCatalog(): Promise<boolean> {
  return demoSaleGateOpen() ? verifyDemoDatabase() : false
}

/** Sums duplicate item lines of one cart into a single row per item, keeping the cart's first-seen order and price. */
function mergeDraftLines(lines: ReadonlyArray<DraftCartLine>): Map<string, { quantity: number; priceMills: bigint }> {
  const merged = new Map<string, { quantity: number; priceMills: bigint }>()
  for (const line of lines) {
    const priceMills = parseKwdMills(line.price)
    if (priceMills === null) throw new Error('MOBILE_DRAFT_PRICE_UNREADABLE')
    const existing = merged.get(line.itemId)
    if (existing) existing.quantity += line.quantity
    else merged.set(line.itemId, { quantity: line.quantity, priceMills })
  }
  return merged
}

interface CatalogRow {
  id: string
  priceMills: bigint
  available: number | null
}

function quoteOutcome(merged: Map<string, { quantity: number; priceMills: bigint }>, catalog: Map<string, CatalogRow>): MobileDraftResult<DraftQuote> {
  const lines: DraftQuote['lines'] = []
  let totalMills = BigInt(0)
  let changed = false
  let insufficient = false
  for (const [itemId, { quantity, priceMills }] of merged) {
    const row = catalog.get(itemId)
    if (!row) return { kind: 'invalid', code: 'INVALID_REQUEST' }
    if (row.priceMills !== priceMills) changed = true
    if (row.available !== null && row.available < quantity) insufficient = true
    const subtotalMills = row.priceMills * BigInt(quantity)
    totalMills += subtotalMills
    lines.push({ itemId, quantity, price: formatKwdMills(row.priceMills) })
  }
  return {
    kind: 'ok',
    value: {
      status: insufficient ? 'insufficient' : changed ? 'changed' : 'ready',
      lines,
      total: formatKwdMills(totalMills),
    },
  }
}

/** Reads the demo catalog rows of the bound branch; an unknown or inactive item refuses the quote. */
async function quoteDemoCatalog(tx: TenantDb, ctx: MobileDraftScope, itemIds: string[]): Promise<Map<string, CatalogRow>> {
  const rows = await tx.select({ id: demoItems.id, price: demoItems.price, stock: demoItems.stock })
    .from(demoItems).where(and(
      eq(demoItems.tenantId, ctx.tenantId), eq(demoItems.branchId, ctx.branchId),
      inArray(demoItems.id, itemIds), eq(demoItems.isActive, true),
    ))
  const catalog = new Map<string, CatalogRow>()
  for (const row of rows) {
    const priceMills = parseKwdMills(row.price)
    if (priceMills === null) throw new Error('MOBILE_DRAFT_PRICE_UNREADABLE')
    catalog.set(row.id, { id: row.id, priceMills, available: row.stock })
  }
  return catalog
}

/**
 * Reads the QA catalog rows of the bound branch: the selling price of the
 * item and the stock available across its branch warehouses. Services and
 * untracked items answer no stock limit; a stock-less tracked item answers
 * zero. An unknown or inactive item refuses the quote.
 */
async function quoteBranchCatalog(tx: TenantDb, ctx: MobileDraftScope, itemIds: string[]): Promise<Map<string, CatalogRow>> {
  const rows = await tx.select({
    id: items.id,
    sellingPrice: items.sellingPrice,
    trackStock: items.trackStock,
    kind: items.kind,
  }).from(items).where(and(
    eq(items.tenantId, ctx.tenantId), inArray(items.id, itemIds), eq(items.isActive, true),
  ))
  const stockless = rows.filter((row) => row.trackStock && row.kind !== 'service').map((row) => row.id)
  const stockByItem = new Map<string, number>()
  if (stockless.length > 0) {
    const stockRows = await tx.select({
      itemId: warehouseStock.itemId,
      available: sql<string>`sum(${warehouseStock.currentStock} - ${warehouseStock.reservedStock})`,
    }).from(warehouseStock)
      .innerJoin(warehouses, and(
        eq(warehouses.id, warehouseStock.warehouseId),
        eq(warehouses.tenantId, ctx.tenantId),
      ))
      .where(and(
        eq(warehouseStock.tenantId, ctx.tenantId),
        eq(warehouses.branchId, ctx.branchId),
        inArray(warehouseStock.itemId, stockless),
      ))
      .groupBy(warehouseStock.itemId)
    for (const row of stockRows) {
      const available = Number.parseFloat(row.available ?? '0')
      stockByItem.set(row.itemId, Number.isFinite(available) ? Math.max(0, available) : 0)
    }
  }
  const catalog = new Map<string, CatalogRow>()
  for (const row of rows) {
    const priceMills = parseKwdMills(row.sellingPrice)
    if (priceMills === null) throw new Error('MOBILE_DRAFT_PRICE_UNREADABLE')
    catalog.set(row.id, {
      id: row.id,
      priceMills,
      available: row.trackStock && row.kind !== 'service' ? stockByItem.get(row.id) ?? 0 : null,
    })
  }
  return catalog
}

/**
 * Prices the submitted cart against the current catalog of the bound branch
 * and answers the contract quote: `ready` when every price and stock figure
 * still matches, `changed` when a price moved, `insufficient` when stock no
 * longer covers a quantity. The read touches no row and stores nothing.
 */
export async function quoteDraftCart(
  tx: TenantDb,
  ctx: MobileDraftScope,
  submitted: ReadonlyArray<DraftCartLine>,
  demoCatalog: boolean,
): Promise<MobileDraftResult<DraftQuote>> {
  const merged = mergeDraftLines(submitted)
  const catalog = demoCatalog
    ? await quoteDemoCatalog(tx, ctx, [...merged.keys()])
    : await quoteBranchCatalog(tx, ctx, [...merged.keys()])
  return quoteOutcome(merged, catalog)
}

/**
 * Audits one supervisor review event of a sealed draft in the existing
 * activity log: the grant issuance and every audited disposal. Only the
 * metadata the contract already carries (installation, revision, digest) is
 * recorded — the cart contents never reach the server.
 */
export async function auditDraftReview(
  tx: TenantDb,
  entry: {
    tenantId: string
    userId: string
    draftId: string
    action: 'open' | 'discard' | 'expire'
    revision: number
    digest: string
    installationId: string
  },
): Promise<void> {
  await tx.insert(activityLogs).values({
    tenantId: entry.tenantId,
    userId: entry.userId,
    action: entry.action === 'open' ? 'create' : entry.action === 'discard' ? 'delete' : 'status_change',
    entityType: entry.action === 'open' ? 'mobile_draft_grant' : 'mobile_draft',
    entityId: entry.draftId,
    description: `Mobile sealed draft review ${entry.action}`,
    metadata: {
      installationId: entry.installationId,
      revision: entry.revision,
      digest: entry.digest,
      channel: 'mobile',
    },
  })
}

/**
 * True when an audited disposal of the draft handle already exists in the
 * scoped activity log of the tenant. A disposal is terminal: no later grant,
 * check, second disposal or expiry report may touch the handle again, even
 * with the old grant or the owner's own session.
 */
export async function isDraftDisposed(tx: TenantDb, tenantId: string, draftId: string): Promise<boolean> {
  const rows = await tx.select({ id: activityLogs.id }).from(activityLogs).where(and(
    eq(activityLogs.tenantId, tenantId),
    eq(activityLogs.entityId, draftId),
    eq(activityLogs.entityType, 'mobile_draft'),
    inArray(activityLogs.action, ['delete', 'status_change']),
  )).limit(1)
  return rows.length > 0
}
