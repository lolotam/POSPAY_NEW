import { and, asc, eq, isNull, sql } from 'drizzle-orm'
import type { BranchScope } from '@/lib/branches/scope'
import { scopeOf } from '@/lib/branches/scope'
import { withTenant, type TenantDb, type TenantSessionContext } from '@/lib/db/tenant-context'
import {
  kitchenOrders, kitchenStationPortions, mobilePrintDestinations, mobilePrintJobs, restaurantOrders,
} from '@/lib/db/schema'
import type { MobileActor } from './company-access'
import { hasCurrentCompanyAccess, readActiveBranch, readLinkedMobileMember, type LinkedMobileMember } from './company-access'
import { holdsMobilePermission } from './context'
import type { Permission } from '@/lib/auth/require-fresh-permission'
import type { MobilePosBinding } from './pos'
import type { MobileSession } from './session'
import { demoSaleLines, demoSales } from './pos-schema'
import { kitchenTickets } from '@/lib/pos/restaurant-kitchen'
import { prepareTicketOutput, type PreparedTicketOutput, type TicketRow } from './print-output'
import type { MobilePrintJobClaimInput, MobilePrintJobListInput, MobilePrintJobOutcomeInput } from './print-schemas'

// The scoped mobile print job service (037-G T044, FR-020): the durable jobs
// the business writers persist, the claim that hands a device its prepared
// document once, the outcome that records proven delivery, and the scoped
// list. Everything runs inside the tenant RLS transaction of the bound
// context with the live membership, branch and permission re-read per call, so
// a revoked member or a foreign branch can neither claim a document nor
// record an outcome. An uncertain delivery suppresses any automatic
// duplicate; an explicit marked copy is a separate claim of the same document
// and never writes a business effect.

export type MobilePrintDocumentKind = 'receipt' | 'kitchen'

export interface MobilePrintDestinationView {
  id: string
  name: string
  transport: 'lan' | 'bluetooth' | 'system' | 'pdf'
  paperMm: 58 | 80 | null
  printableDots: number | null
  targetRef: string | null
}

export interface MobilePrintReceiptDocument {
  kind: 'receipt'
  documentId: string
  revision: number
  copy: boolean
  mark: 'COPY' | null
  demo: true
  receiptNo: string
  total: string
  payment: 'simulated'
  lines: Array<{ itemId: string; name: string; quantity: number; price: string; subtotal: string }>
}

export interface MobilePrintKitchenDocument {
  kind: 'kitchen'
  documentId: string
  revision: number
  copy: boolean
  mark: 'COPY' | null
  orderNo: string
  batchNo: number
  stationId: string
  stationName: string
  items: Array<{ name: string; quantity: number }>
}

export type MobilePrintDocument = MobilePrintReceiptDocument | MobilePrintKitchenDocument

export interface MobilePrintClaimView {
  jobId: string
  copy: boolean
  documentKind: MobilePrintDocumentKind
  documentId: string
  destination: MobilePrintDestinationView
  document: MobilePrintDocument
  output: PreparedTicketOutput
}

export interface MobilePrintListEntry {
  jobId: string
  destinationId: string
  name: string
  mode: 'automatic' | 'manual'
  transport: 'lan' | 'bluetooth' | 'system' | 'pdf'
  paperMm: 58 | 80 | null
  capabilityRevision: number
  state: 'unclaimed' | 'claimed' | 'not_sent' | 'accepted' | 'uncertain'
}

export type MobilePrintErrorCode =
  | 'NOT_FOUND'
  | 'BRANCH_DENIED'
  | 'MOBILE_NOT_ALLOWED'
  | 'PRINT_CAPABILITY_STALE'
  | 'PRINT_ALREADY_CLAIMED'
  | 'PRINT_OUTCOME_INVALID'
  | 'VALIDATION_UNAVAILABLE'

export type MobilePrintResult<T> =
  | { kind: 'ok'; value: T }
  | { kind: 'refused'; code: MobilePrintErrorCode }
  | { kind: 'unavailable' }

/**
 * The refusal of one print decision that must roll the transaction back: the
 * claim has already taken the job row FOR UPDATE and may have stamped the
 * shared kitchen original, so the refusal travels as this error and the
 * tenant transaction rolls the attempt back entirely (the same pattern as
 * MobileOperationRefused). A refused claim never leaves a claimed job, a copy
 * row or a stamped portion behind.
 */
export class MobilePrintRefused extends Error {
  constructor(readonly code: MobilePrintErrorCode) {
    super(`MOBILE_PRINT_REFUSED:${code}`)
    this.name = 'MobilePrintRefused'
  }
}

function refuse(code: MobilePrintErrorCode): never {
  throw new MobilePrintRefused(code)
}

/** The contract status of one print refusal code. */
export function mobilePrintRefusal(code: MobilePrintErrorCode): { status: 400 | 403 | 404 | 409 | 503; code: MobilePrintErrorCode } {
  switch (code) {
    case 'NOT_FOUND': return { status: 404, code }
    case 'BRANCH_DENIED': return { status: 403, code }
    case 'MOBILE_NOT_ALLOWED': return { status: 403, code }
    case 'PRINT_CAPABILITY_STALE': return { status: 409, code }
    case 'PRINT_ALREADY_CLAIMED': return { status: 409, code }
    case 'PRINT_OUTCOME_INVALID': return { status: 409, code }
    case 'VALIDATION_UNAVAILABLE': return { status: 503, code }
  }
}

/**
 * Runs one print action inside the tenant RLS transaction of the bound
 * context: live company access, live membership and the active branch are
 * re-read on every call. The document kind of the locked job decides the
 * permission, so the callback checks it itself over the member the guard
 * resolved. A refusal thrown inside the callback rolls every write of the
 * attempt back.
 */
export async function withMobilePrintContext<T>(
  session: MobileSession,
  actor: MobileActor,
  binding: MobilePosBinding,
  run: (tx: TenantDb, member: LinkedMobileMember, scope: BranchScope) => Promise<T>,
): Promise<MobilePrintResult<T>> {
  const person: TenantSessionContext = { user: { id: actor.userId, tenantId: binding.tenantId, accountId: session.accountId } }
  try {
    return await withTenant(person, async (tx): Promise<MobilePrintResult<T>> => {
      if (!(await hasCurrentCompanyAccess(tx, actor))) return { kind: 'refused', code: 'BRANCH_DENIED' }
      const member = await readLinkedMobileMember(tx, binding.tenantId, session.accountId)
      if (!member || member.user.id !== actor.userId) return { kind: 'refused', code: 'BRANCH_DENIED' }
      if (!(await readActiveBranch(tx, binding.tenantId, binding.branchId))) return { kind: 'refused', code: 'BRANCH_DENIED' }
      const scope = scopeOf(person)
      const value = await run(tx, member, scope)
      return { kind: 'ok', value }
    })
  } catch (error) {
    if (error instanceof MobilePrintRefused) return { kind: 'refused', code: error.code }
    console.error('[mobile] print job operation is unavailable')
    return { kind: 'unavailable' }
  }
}

/** The permission that may claim, record and list a document of the given kind. */
export async function printPermissionOf(
  tx: TenantDb,
  member: LinkedMobileMember,
  kind: MobilePrintDocumentKind,
): Promise<boolean> {
  const permission: Permission = kind === 'receipt' ? 'createSales' : 'takeRestaurantOrders'
  if (await holdsMobilePermission(tx, member, permission)) return true
  if (kind !== 'kitchen') return false
  return holdsMobilePermission(tx, member, 'manageRestaurantOrders')
}

const JOB_COLUMNS = {
  id: mobilePrintJobs.id,
  tenantId: mobilePrintJobs.tenantId,
  branchId: mobilePrintJobs.branchId,
  destinationId: mobilePrintJobs.destinationId,
  documentKind: mobilePrintJobs.documentKind,
  documentId: mobilePrintJobs.documentId,
  documentRevision: mobilePrintJobs.documentRevision,
  copy: mobilePrintJobs.copy,
  state: mobilePrintJobs.state,
  claimedBy: mobilePrintJobs.claimedBy,
  claimedAt: mobilePrintJobs.claimedAt,
  outcomeAt: mobilePrintJobs.outcomeAt,
} as const

interface MobilePrintJobRow {
  id: string
  tenantId: string
  branchId: string
  destinationId: string
  documentKind: MobilePrintDocumentKind
  documentId: string
  documentRevision: number
  copy: boolean
  state: 'unclaimed' | 'claimed' | 'not_sent' | 'accepted' | 'uncertain'
  claimedBy: string | null
  claimedAt: Date | null
  outcomeAt: Date | null
}

/**
 * Locks the job row FOR UPDATE inside its bound branch (slot 0 of the print
 * claim): two devices racing on one original serialize here, the loser sees
 * the winner's state and is refused without any duplicate.
 */
async function lockPrintJob(
  tx: TenantDb,
  tenantId: string,
  branchId: string,
  jobId: string,
): Promise<MobilePrintJobRow | null> {
  const [row] = await tx.select(JOB_COLUMNS).from(mobilePrintJobs).where(and(
    eq(mobilePrintJobs.tenantId, tenantId),
    eq(mobilePrintJobs.branchId, branchId),
    eq(mobilePrintJobs.id, jobId),
  )).for('update')
  return (row as MobilePrintJobRow | undefined) ?? null
}

async function readDestination(
  tx: TenantDb,
  tenantId: string,
  destinationId: string,
): Promise<typeof mobilePrintDestinations.$inferSelect | null> {
  const [row] = await tx.select().from(mobilePrintDestinations).where(and(
    eq(mobilePrintDestinations.tenantId, tenantId),
    eq(mobilePrintDestinations.id, destinationId),
  )).limit(1)
  return row ?? null
}

function destinationView(destination: typeof mobilePrintDestinations.$inferSelect): MobilePrintDestinationView {
  return {
    id: destination.id,
    name: destination.name,
    transport: destination.transport as MobilePrintDestinationView['transport'],
    paperMm: (destination.paperMm ?? null) as MobilePrintDestinationView['paperMm'],
    printableDots: destination.printableDots,
    targetRef: destination.transport === 'lan' || destination.transport === 'bluetooth'
      ? destination.targetRef : null,
  }
}

/**
 * The capability fence: the presented destination must be the job's own
 * destination, active, with the transport, paper profile and capability
 * revision exactly as currently registered. Anything else is stale and leaves
 * the job untouched.
 */
function capabilityMatches(
  job: MobilePrintJobRow,
  destination: typeof mobilePrintDestinations.$inferSelect | null,
  input: MobilePrintJobClaimInput,
): boolean {
  if (!destination || destination.id !== job.destinationId || !destination.active) return false
  if (destination.transport !== input.transport) return false
  if ((destination.paperMm ?? null) !== (input.paperMm ?? null)) return false
  return destination.capabilityRevision === input.capabilityRevision
}

async function readReceiptDocument(
  tx: TenantDb,
  tenantId: string,
  branchId: string,
  documentId: string,
  copy: boolean,
): Promise<MobilePrintReceiptDocument | null> {
  const [sale] = await tx.select({
    id: demoSales.id,
    receiptNo: demoSales.receiptNo,
    total: demoSales.total,
  }).from(demoSales).where(and(
    eq(demoSales.tenantId, tenantId),
    eq(demoSales.branchId, branchId),
    eq(demoSales.id, documentId),
  )).limit(1)
  if (!sale) return null
  const lines = await tx.select({
    itemId: demoSaleLines.itemId,
    name: demoSaleLines.name,
    quantity: demoSaleLines.quantity,
    unitPrice: demoSaleLines.unitPrice,
    subtotal: demoSaleLines.subtotal,
  }).from(demoSaleLines).where(and(
    eq(demoSaleLines.tenantId, tenantId),
    eq(demoSaleLines.saleId, sale.id),
  )).orderBy(asc(demoSaleLines.itemId))
  return {
    kind: 'receipt',
    documentId: sale.id,
    revision: 1,
    copy,
    mark: copy ? 'COPY' : null,
    demo: true,
    receiptNo: sale.receiptNo,
    total: sale.total,
    payment: 'simulated',
    lines: lines.map(({ itemId, name, quantity, unitPrice, subtotal }) => ({
      itemId, name, quantity, price: unitPrice, subtotal,
    })),
  }
}

async function readKitchenDocument(
  tx: TenantDb,
  tenantId: string,
  scope: BranchScope,
  branchId: string,
  documentId: string,
  copy: boolean,
): Promise<MobilePrintKitchenDocument | null> {
  const [portion] = await tx.select({
    id: kitchenStationPortions.id,
    kitchenOrderId: kitchenStationPortions.kitchenOrderId,
    stationId: kitchenStationPortions.stationId,
    stationName: kitchenStationPortions.stationName,
  }).from(kitchenStationPortions).where(and(
    eq(kitchenStationPortions.tenantId, tenantId),
    eq(kitchenStationPortions.branchId, branchId),
    eq(kitchenStationPortions.id, documentId),
  )).limit(1)
  if (!portion) return null
  const [batch] = await tx.select({
    id: kitchenOrders.id,
    batchNo: kitchenOrders.batchNo,
    restaurantOrderId: kitchenOrders.restaurantOrderId,
  }).from(kitchenOrders).where(and(
    eq(kitchenOrders.tenantId, tenantId),
    eq(kitchenOrders.id, portion.kitchenOrderId),
  )).limit(1)
  if (!batch) return null
  const [order] = await tx.select({
    id: restaurantOrders.id,
    orderNo: restaurantOrders.orderNo,
  }).from(restaurantOrders).where(and(
    eq(restaurantOrders.tenantId, tenantId),
    eq(restaurantOrders.id, batch.restaurantOrderId),
  )).limit(1)
  if (!order) return null
  const [ticket] = await kitchenTickets(tx, tenantId, scope, portion.kitchenOrderId, false, false,
    { branchId, stationId: portion.stationId })
  if (!ticket) return null
  const items = ticket.items
    .filter((item) => item.stationPortionId === portion.id)
    .map((item) => ({ name: item.itemName, quantity: item.remainingQuantity }))
  return {
    kind: 'kitchen',
    documentId: portion.id,
    revision: 1,
    copy,
    mark: copy ? 'COPY' : null,
    orderNo: order.orderNo,
    batchNo: batch.batchNo ?? 1,
    stationId: portion.stationId,
    stationName: portion.stationName,
    items,
  }
}

// The ticket content the prepared output renders: a compact, bounded receipt
// or kitchen ticket with a clear COPY mark.
const RULE: TicketRow = { kind: 'rule' }

function receiptTicketRows(document: MobilePrintReceiptDocument): TicketRow[] {
  const rows: TicketRow[] = []
  if (document.copy) {
    rows.push({ kind: 'text', text: 'COPY / نسخة', size: 22, bold: true, align: 'center' })
  }
  rows.push({ kind: 'text', text: 'Demo / استعراض', size: 18, align: 'center' })
  rows.push({ kind: 'text', text: document.receiptNo, size: 18, align: 'center' })
  rows.push(RULE)
  for (const line of document.lines) {
    rows.push({ kind: 'columns', left: `${line.quantity} x ${line.name}`, right: line.subtotal, size: 18 })
  }
  rows.push(RULE)
  rows.push({ kind: 'columns', left: 'Total', right: document.total, size: 20, bold: true })
  rows.push({ kind: 'columns', left: 'Payment', right: document.payment, size: 18 })
  return rows
}

function kitchenTicketRows(document: MobilePrintKitchenDocument): TicketRow[] {
  const rows: TicketRow[] = []
  if (document.copy) {
    rows.push({ kind: 'text', text: 'COPY / نسخة', size: 22, bold: true, align: 'center' })
  }
  rows.push({ kind: 'text', text: document.stationName, size: 22, bold: true, align: 'center' })
  rows.push({ kind: 'columns', left: 'Order', right: document.orderNo, size: 18 })
  rows.push({ kind: 'columns', left: 'Batch', right: String(document.batchNo), size: 18 })
  rows.push(RULE)
  for (const item of document.items) {
    rows.push({ kind: 'columns', left: `${item.quantity} x ${item.name}`, right: '', size: 20 })
  }
  return rows
}

/**
 * Claims one print job (the route contract of T041). The locked job row is
 * the serialization point: the capability fence answers before any state
 * change, the kitchen claim stamps the shared original in the same
 * transaction as the browser print route, an original answers once and a
 * marked copy is a fresh row of the same document.
 */
export async function claimMobilePrintJob(
  tx: TenantDb,
  args: {
    actor: MobileActor
    binding: MobilePosBinding
    member: LinkedMobileMember
    scope: BranchScope
    jobId: string
    input: MobilePrintJobClaimInput
  },
): Promise<MobilePrintClaimView> {
  const { actor, binding, member, scope, jobId, input } = args
  const job = await lockPrintJob(tx, binding.tenantId, binding.branchId, jobId)
  if (!job) refuse('NOT_FOUND')
  if (!(await printPermissionOf(tx, member, job.documentKind))) refuse('MOBILE_NOT_ALLOWED')
  const destination = await readDestination(tx, binding.tenantId, input.destinationId)
  if (!destination || !capabilityMatches(job, destination, input)) refuse('PRINT_CAPABILITY_STALE')

  // The document exists before anything is claimed; a missing document is a
  // 404 and the job stays untouched.
  const document = job.documentKind === 'receipt'
    ? await readReceiptDocument(tx, binding.tenantId, binding.branchId, job.documentId, input.copy === true)
    : await readKitchenDocument(tx, binding.tenantId, scope, binding.branchId, job.documentId, input.copy === true)
  if (!document) refuse('NOT_FOUND')

  let claimedJobId: string
  if (input.copy === true) {
    // A marked copy is a separate row of the same document: it reads the
    // existing document only and creates no sale, tender, stock, kitchen
    // order or portion.
    const [copyRow] = await tx.insert(mobilePrintJobs).values({
      tenantId: binding.tenantId,
      branchId: binding.branchId,
      destinationId: job.destinationId,
      documentKind: job.documentKind,
      documentId: job.documentId,
      documentRevision: job.documentRevision,
      copy: true,
      state: 'claimed',
      claimedBy: actor.userId,
      claimedAt: new Date(),
      updatedAt: new Date(),
    }).returning({ id: mobilePrintJobs.id })
    claimedJobId = copyRow.id
  } else {
    if (job.state === 'claimed' || job.state === 'accepted' || job.state === 'uncertain') {
      // A stranded claim is treated as uncertain: an uncertain delivery never
      // produces an automatic duplicate.
      refuse('PRINT_ALREADY_CLAIMED')
    }
    if (job.documentKind === 'kitchen') {
      // The shared kitchen original: the same conditional stamp the browser
      // route runs, in the same transaction. A portion the browser already
      // stamped refuses the claim and rolls everything back.
      const [stamped] = await tx.update(kitchenStationPortions)
        .set({ printedAt: sql`now()`, printedBy: actor.userId, printOrigin: 'online' })
        .where(and(
          eq(kitchenStationPortions.tenantId, binding.tenantId),
          eq(kitchenStationPortions.branchId, binding.branchId),
          eq(kitchenStationPortions.id, job.documentId),
          isNull(kitchenStationPortions.printedAt),
        ))
        .returning({ id: kitchenStationPortions.id })
      if (!stamped) refuse('PRINT_ALREADY_CLAIMED')
    }
    await tx.update(mobilePrintJobs).set({
      state: 'claimed',
      claimedBy: actor.userId,
      claimedAt: new Date(),
      outcomeAt: null,
      updatedAt: new Date(),
    }).where(and(
      eq(mobilePrintJobs.tenantId, binding.tenantId),
      eq(mobilePrintJobs.id, job.id),
    ))
    claimedJobId = job.id
  }

  const output = await prepareTicketOutput(
    document.kind === 'receipt' ? receiptTicketRows(document) : kitchenTicketRows(document),
    destination.transport as 'lan' | 'bluetooth' | 'system' | 'pdf',
    destination.printableDots,
  )

  return {
    jobId: claimedJobId,
    copy: input.copy === true,
    documentKind: job.documentKind,
    documentId: job.documentId,
    destination: destinationView(destination),
    document,
    output,
  }
}

/**
 * Records the delivery outcome of one claimed job once. A proven not_sent
 * original may be claimed again; any other recorded state refuses.
 */
export async function recordMobilePrintOutcome(
  tx: TenantDb,
  args: {
    binding: MobilePosBinding
    member: LinkedMobileMember
    jobId: string
    input: MobilePrintJobOutcomeInput
  },
): Promise<{ jobId: string; state: string }> {
  const { binding, member, jobId, input } = args
  const job = await lockPrintJob(tx, binding.tenantId, binding.branchId, jobId)
  if (!job) refuse('NOT_FOUND')
  if (!(await printPermissionOf(tx, member, job.documentKind))) refuse('MOBILE_NOT_ALLOWED')
  if (job.state !== 'claimed') refuse('PRINT_OUTCOME_INVALID')
  await tx.update(mobilePrintJobs).set({
    state: input.state,
    outcomeAt: new Date(),
    updatedAt: new Date(),
  }).where(and(
    eq(mobilePrintJobs.tenantId, binding.tenantId),
    eq(mobilePrintJobs.id, job.id),
    eq(mobilePrintJobs.state, 'claimed'),
  ))
  return { jobId: job.id, state: input.state }
}

/**
 * The scoped list of one document's original jobs: only the active
 * destinations of the bound branch, with no target reference disclosed.
 */
export async function listMobilePrintJobs(
  tx: TenantDb,
  args: {
    binding: MobilePosBinding
    member: LinkedMobileMember
    input: MobilePrintJobListInput
  },
): Promise<{ jobs: MobilePrintListEntry[] }> {
  const { binding, member, input } = args
  if (!(await printPermissionOf(tx, member, input.documentKind))) refuse('MOBILE_NOT_ALLOWED')
  const rows = await tx.select({
    jobId: mobilePrintJobs.id,
    destinationId: mobilePrintJobs.destinationId,
    name: mobilePrintDestinations.name,
    mode: mobilePrintDestinations.mode,
    transport: mobilePrintDestinations.transport,
    paperMm: mobilePrintDestinations.paperMm,
    capabilityRevision: mobilePrintDestinations.capabilityRevision,
    state: mobilePrintJobs.state,
  }).from(mobilePrintJobs)
    .innerJoin(mobilePrintDestinations, and(
      eq(mobilePrintDestinations.tenantId, mobilePrintJobs.tenantId),
      eq(mobilePrintDestinations.id, mobilePrintJobs.destinationId),
    ))
    .where(and(
      eq(mobilePrintJobs.tenantId, binding.tenantId),
      eq(mobilePrintJobs.branchId, binding.branchId),
      eq(mobilePrintJobs.documentKind, input.documentKind),
      eq(mobilePrintJobs.documentId, input.documentId),
      eq(mobilePrintJobs.copy, false),
      eq(mobilePrintDestinations.active, true),
    ))
    .orderBy(asc(mobilePrintJobs.createdAt), asc(mobilePrintJobs.id))
  return {
    jobs: rows.map((row) => ({
      jobId: row.jobId,
      destinationId: row.destinationId,
      name: row.name,
      mode: row.mode as MobilePrintListEntry['mode'],
      transport: row.transport as MobilePrintListEntry['transport'],
      paperMm: (row.paperMm ?? null) as MobilePrintListEntry['paperMm'],
      capabilityRevision: row.capabilityRevision,
      state: row.state as MobilePrintListEntry['state'],
    })),
  }
}

/**
 * Persists one original job per active destination of the branch for the
 * document the business write just committed. Called inside the business
 * transaction: a replayed confirmation finds every row already present and
 * creates nothing. Destinations of another branch, inactive destinations and
 * the other document kind receive no job.
 */
export async function persistOriginalPrintJobs(
  tx: TenantDb,
  scope: { tenantId: string; branchId: string },
  documentKind: MobilePrintDocumentKind,
  documentId: string,
): Promise<void> {
  const destinations = await tx.select({ id: mobilePrintDestinations.id })
    .from(mobilePrintDestinations)
    .where(and(
      eq(mobilePrintDestinations.tenantId, scope.tenantId),
      eq(mobilePrintDestinations.branchId, scope.branchId),
      eq(mobilePrintDestinations.documentKind, documentKind),
      eq(mobilePrintDestinations.active, true),
    ))
    .orderBy(asc(mobilePrintDestinations.id))
  if (destinations.length === 0) return
  await tx.insert(mobilePrintJobs).values(destinations.map((destination) => ({
    tenantId: scope.tenantId,
    branchId: scope.branchId,
    destinationId: destination.id,
    documentKind,
    documentId,
    documentRevision: 1,
    copy: false,
    state: 'unclaimed' as const,
  }))).onConflictDoNothing()
}

/** The routed station portions of one kitchen batch (routed batches only). */
export async function routedBatchPortions(
  tx: TenantDb,
  tenantId: string,
  batchId: string,
): Promise<Array<{ id: string; stationId: string; stationName: string }>> {
  return tx.select({
    id: kitchenStationPortions.id,
    stationId: kitchenStationPortions.stationId,
    stationName: kitchenStationPortions.stationName,
  }).from(kitchenStationPortions)
    .innerJoin(kitchenOrders, and(
      eq(kitchenOrders.tenantId, kitchenStationPortions.tenantId),
      eq(kitchenOrders.id, kitchenStationPortions.kitchenOrderId),
    ))
    .where(and(
      eq(kitchenStationPortions.tenantId, tenantId),
      eq(kitchenStationPortions.kitchenOrderId, batchId),
      eq(kitchenOrders.routingVersion, 1),
    ))
    .orderBy(asc(kitchenStationPortions.id))
}
