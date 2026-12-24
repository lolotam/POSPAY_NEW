/**
 * The finalisation of a sale: the writes every sale owes once its lines exist.
 *
 * A sale is finalised by three things, whatever screen it was made on:
 * - the stock the lines take out of the stock location of the sale, with the
 *   movement that explains it;
 * - the payment rows of the tenders the cashier took, with the shift whose
 *   drawer holds the cash;
 * - the voucher of the sale in the general ledger.
 *
 * The POS sale route (`src/app/api/sales/route.ts`) and the completion of a
 * restaurant order from the Orders drawer
 * (`src/app/api/restaurant-orders/[id]/route.ts`) both finalise through this
 * module, so a bill settled in the drawer moves the stock, posts the voucher
 * and lands in the drawer of the shift exactly like the same bill paid at the
 * POS (B9 P1).
 *
 * Every amount is an exact decimal text at the decimals of the currency of the
 * company, and every operation is one of the operations of `@/lib/money`. No
 * amount is ever carried as a JS float.
 */

import crypto from 'crypto'
import { and, eq, ne, sql } from 'drizzle-orm'
import { utcStatementTimestamp } from '@/lib/db/statement-time'
import {
  giftCards,
  heldSales,
  items,
  payments,
  posOpeningEntries,
  posProfiles,
  stockMovements,
  warehouseStock,
  warehouses,
  type PaymentMethod,
} from '@/lib/db/schema'
import { paymentInsert, stockMovementInsert } from '@/lib/branches/inserts'
import { allocateSerials, validateSerialAvailability } from '@/lib/inventory/serial-numbers'
import { availableSerialStock } from '@/lib/inventory/available-serial-stock'
import { requireBranchAccess, type BranchScope } from '@/lib/branches/scope'
import type { TenantDb } from '@/lib/db/tenant-context'
import { compareMoney, subMoney, toDbAmount, type MoneyInput } from '@/lib/money'
import { moneyNumber, moneyText } from '@/lib/utils/money-values'
import { postSaleToGL,postLateSaleToGL } from '@/lib/accounting/auto-post'
import type { TaxBreakdownItem } from '@/lib/utils/tax-template'
import type { TenderPlan } from '@/lib/sales/tenders'

/**
 * The transaction (or the tenant database) the finalisation writes through.
 *
 * The routes hand a Drizzle transaction here; the shape is the one of
 * `TenantDb` plus the relational query builder the callers use. The helper of
 * the shift rule (`src/lib/pos/open-shift.ts`) types its own client the same
 * way.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type FinalisationTx = any

// ─── Stock ───────────────────────────────────────────────────────────────────

/** One line of a sale, as far as the stock is concerned. */
export interface SaleStockLine {
  itemId: string | null
  /** The name the refusal of an insufficient stock names. */
  name: string
  /** The quantity of the line. It is negative on a return. */
  quantity: number
  serialNumberIds?: readonly string[] | null
}

/**
 * The reservations against the stock of the location of the sale.
 *
 * `snapshot` was read before the transaction (work orders, estimates and
 * holds). The hold part of that snapshot (`heldSnapshot`) is replaced inside
 * the transaction by a fresh read, so a hold that was consumed meanwhile is
 * never subtracted twice.
 */
export interface SaleStockReservations {
  snapshot?: ReadonlyMap<string, number> | null
  heldSnapshot?: ReadonlyMap<string, number> | null
  /** The hold this sale consumes: it is not a reservation against itself. */
  excludeHeldSaleId?: string | null
}

/** The fresh hold reservations of a sale, read once and kept for the lines. */
export interface FreshHoldCache {
  current: Map<string, number> | null
}

/** A new, empty cache of the fresh hold reservations. */
export function createFreshHoldCache(): FreshHoldCache {
  return { current: null }
}

/**
 * Takes the stock of one line of a sale out of the stock location of the sale
 * and writes the movement that explains it.
 *
 * The rules are the rules of the POS sale path:
 * - the row of the item is locked FOR UPDATE, so two sales cannot both read
 *   the same stock;
 * - an item that does not track stock is left alone;
 * - a sale is refused when the stock that is available after the reservations
 *   is less than the quantity of the line; a return is never refused, it puts
 *   the goods back;
 * - the movement carries the branch of the stock location it moved.
 */
export async function finaliseSaleLineStock(input: {
  tx: FinalisationTx
  tenantId: string
  userId: string | null
  /** The stock location of the sale. */
  warehouseId: string
  /** The branch of that stock location. */
  warehouseBranchId: string
  line: SaleStockLine
  /** What the movement points at: the sale, or the return. */
  referenceType: 'sale' | 'return'
  referenceId: string
  isReturn: boolean
  /** The branch scope of the person, for the serial numbers. */
  scope?: BranchScope
  /** Who the movement is written by. The POS sale path writes none today. */
  movementCreatedBy?: string | null
  reservations?: SaleStockReservations | null
  /** Shared between the lines of one sale, so the holds are read once. */
  freshHolds?: FreshHoldCache
  notes?: string | null
}): Promise<void> {
  const { tx, line } = input

  // Station 1.9, K6: the movement of the stock carries the branch of the stock
  // location it moved, so that branch is checked against the scope of the
  // person before a single row is written. The screens that finalise a sale
  // hand their scope here; the branch of the sale itself was checked by the
  // route, and the two branches are the same one.
  if (input.scope) {
    requireBranchAccess(input.scope, input.warehouseBranchId)
  }

  // Keep both locks scoped even when a reconciliation runs with elevated branch access.
  const [lockedItem] = line.itemId
    ? await tx.select().from(items).where(and(eq(items.tenantId, input.tenantId), eq(items.id, line.itemId))).for('update')
    : [undefined]

  let lockedStock: Pick<typeof warehouseStock.$inferSelect, 'id' | 'currentStock' | 'reservedStock'> | undefined
  if (lockedItem?.trackStock) {
    const [row] = await tx
      .select()
      .from(warehouseStock)
      .where(and(
        eq(warehouseStock.tenantId, input.tenantId),
        eq(warehouseStock.itemId, line.itemId as string),
        eq(warehouseStock.warehouseId, input.warehouseId),
      ))
      .for('update')
    lockedStock = row

    // For returns: quantity is negative, so subtracting negative = adding back
    // For sales: quantity is positive, so subtracting = reducing stock

    // Skip stock validation for returns (we're adding stock back)
    if (!input.isReturn && line.quantity > 0) {
      const freshHeldReservations = await readFreshHoldReservations(input)
      const currentStock = lockedStock ? parseFloat(lockedStock.currentStock) : 0
      // The hold part of the reservations is the fresh one, the work order and the
      // estimate part is the snapshot of the start of the request.
      const reserved =
        (input.reservations?.snapshot?.get(lockedItem.id) || 0) -
        (input.reservations?.heldSnapshot?.get(lockedItem.id) || 0) +
        (freshHeldReservations.get(lockedItem.id) || 0)
      const availableStock = lockedItem.trackSerialNumbers
        ? availableSerialStock(currentStock, Number(lockedStock?.reservedStock ?? 0), reserved)
        : currentStock - reserved
      if (availableStock < line.quantity) {
        throw new Error(`INSUFFICIENT_STOCK:${line.name} (need: ${line.quantity}, have: ${availableStock})`)
      }
    }
  }

  // Serial number tracking
  if (lockedItem?.trackSerialNumbers && line.serialNumberIds?.length) {
    const serialNumberIds = [...line.serialNumberIds]
    if (!input.isReturn) {
      // Validate serial count matches quantity
      if (serialNumberIds.length !== line.quantity) {
        throw new Error(`SERIAL_MISMATCH:${line.name} requires ${line.quantity} serial number(s), but ${serialNumberIds.length} provided`)
      }
      // Validate availability + allocate as 'sold'
      await validateSerialAvailability(
        input.scope as BranchScope,
        tx as TenantDb,
        serialNumberIds,
        line.itemId as string,
        input.warehouseId,
      )
      await allocateSerials(input.scope as BranchScope, tx as TenantDb, {
        tenantId: input.tenantId,
        serialNumberIds,
        newStatus: 'sold',
        referenceType: 'sale',
        referenceId: input.referenceId,
        changedBy: input.userId,
      })
    } else {
      // For returns: mark serials as 'returned' and move back to warehouse
      await allocateSerials(input.scope as BranchScope, tx as TenantDb, {
        tenantId: input.tenantId,
        serialNumberIds,
        newStatus: 'returned',
        referenceType: 'return',
        referenceId: input.referenceId,
        changedBy: input.userId,
      })
    }
  }

  if (!lockedItem?.trackStock) return

  if (lockedStock) {
    // Update existing warehouse stock
    await tx.update(warehouseStock)
      .set({
        currentStock: sql`${warehouseStock.currentStock} - ${line.quantity}`,
        updatedAt: new Date(),
      })
      .where(and(eq(warehouseStock.tenantId, input.tenantId), eq(warehouseStock.id, lockedStock.id)))
  } else {
    // Create warehouse stock record (for returns adding new stock)
    await tx.insert(warehouseStock).values({
      tenantId: input.tenantId,
      warehouseId: input.warehouseId,
      itemId: line.itemId as string,
      currentStock: String(-line.quantity), // Negative of negative = positive for returns
      minStock: '0',
    })
  }

  // Create stock movement
  // For returns: quantity is negative, stock movement shows items coming back in
  await tx.insert(stockMovements).values(stockMovementInsert({
    tenantId: input.tenantId,
    warehouseId: input.warehouseId,
    // Station 1.8: the movement carries the branch of the stock
    // location it moved, which is the branch of this sale.
    branchId: input.warehouseBranchId,
    itemId: line.itemId as string,
    type: input.isReturn ? 'in' : 'out',
    quantity: String(Math.abs(line.quantity)), // Always positive in stock movement
    referenceType: input.referenceType,
    referenceId: input.referenceId,
    notes: input.notes ?? null,
    createdBy: input.movementCreatedBy ?? null,
  }))
}

/** The holds that are still alive on the stock location of the sale. */
async function readFreshHoldReservations(input: {
  tx: FinalisationTx
  tenantId: string
  warehouseId: string
  reservations?: SaleStockReservations | null
  freshHolds?: FreshHoldCache
}): Promise<Map<string, number>> {
  const cache = input.freshHolds
  if (cache?.current) return cache.current

  const freshHeldConditions = [
    eq(heldSales.tenantId, input.tenantId),
    eq(heldSales.warehouseId, input.warehouseId),
    sql`${heldSales.expiresAt} > NOW()`,
  ]
  // K4: the hold this sale consumes is not a reservation against itself.
  const heldSaleId = input.reservations?.excludeHeldSaleId
  if (heldSaleId) freshHeldConditions.push(ne(heldSales.id, heldSaleId))

  const freshHolds = await input.tx.query.heldSales.findMany({
    where: and(...freshHeldConditions),
  })

  const freshHeldReservations = new Map<string, number>()
  for (const held of freshHolds) {
    const heldItems = held.cartItems as Array<{ itemId: string; quantity: number }>
    if (!Array.isArray(heldItems)) continue
    for (const heldItem of heldItems) {
      if (!heldItem.itemId) continue
      freshHeldReservations.set(
        heldItem.itemId,
        (freshHeldReservations.get(heldItem.itemId) || 0) + (heldItem.quantity || 0),
      )
    }
  }

  if (cache) cache.current = freshHeldReservations
  return freshHeldReservations
}

/**
 * The stock location of a sale that is made in a shift, and the branch of
 * that location.
 *
 * The drawer settles a bill in the open shift of the cashier, so the goods
 * come from the stock location of that shift, the way the POS takes them. A
 * shift without a location (or no shift at all) falls back to the default
 * location of the branch of the operation.
 */
export async function resolveSaleStockLocation(input: {
  tx: FinalisationTx
  tenantId: string
  /** The shift the sale is made in, when there is one. */
  shiftId?: string | null
  /** The branch of the operation. */
  branchId: string
}): Promise<{ warehouseId: string; warehouseBranchId: string } | null> {
  const { tx, tenantId, branchId } = input

  if (input.shiftId) {
    const [shift] = await tx
      .select({ warehouseId: posOpeningEntries.warehouseId })
      .from(posOpeningEntries)
      .where(and(
        eq(posOpeningEntries.id, input.shiftId),
        eq(posOpeningEntries.tenantId, tenantId),
      ))
      .limit(1)
    if (shift?.warehouseId) {
      const [warehouse] = await tx
        .select({ id: warehouses.id, branchId: warehouses.branchId })
        .from(warehouses)
        .where(and(
          eq(warehouses.id, shift.warehouseId),
          eq(warehouses.tenantId, tenantId),
        ))
        .limit(1)
      if (warehouse) {
        return { warehouseId: warehouse.id, warehouseBranchId: warehouse.branchId }
      }
    }
  }

  const [fallback] = await tx
    .select({ id: warehouses.id, branchId: warehouses.branchId })
    .from(warehouses)
    .where(and(
      eq(warehouses.tenantId, tenantId),
      eq(warehouses.branchId, branchId),
      eq(warehouses.isActive, true),
    ))
    .orderBy(sql`${warehouses.isDefault} desc`, sql`${warehouses.id} asc`)
    .limit(1)

  return fallback ? { warehouseId: fallback.id, warehouseBranchId: fallback.branchId } : null
}

// ─── Tenders ─────────────────────────────────────────────────────────────────

/** One payment row of a sale, as it was written. */
export interface SalePaymentRow {
  id: string
  method: string
  /** The gross amount the customer handed over. */
  amount: string
  /** The part of the receipt that settled the invoice. */
  appliedAmount: string | null
}

/** One tender the cashier took, as the payment rows are written. */
export interface SaleTenderRow {
  terminalId?:string
  terminalBusinessDate?:string
  method: string
  /** The gross amount the customer handed over, at the decimals of the currency. */
  amount: string
  reference?: string | null
}

/**
 * Writes the payment rows of the tenders of a sale, in the order the cashier
 * gave them.
 *
 * The rules are the rules of the POS sale path (station 3.4):
 * - one row per tender, in the order of the tenders;
 * - the gross amount of the row is the money the customer handed over: it is
 *   the money of the drawer, and the change is taken out of it by the engine
 *   of the shift;
 * - the part of the receipt the tender settled (`appliedAmount`) is the
 *   amount minus the change that left the cash, never more than what is due;
 * - only a CASH row names the shift whose drawer holds it (owner decision B):
 *   a row of another method is read through its sale.
 */
export async function recordSaleTenders(input: {
  tx: FinalisationTx
  tenantId: string
  userId: string | null
  saleId: string
  branchId: string
  currency: string
  tenders: readonly SaleTenderRow[]
  /** The total of the invoice the tenders settle. */
  invoiceTotal: string
  /** The change that is given back. It comes out of the cash only. */
  change: string
  /** The store credit that settles the invoice first. */
  appliedCredit?: string
  /** The shift whose drawer holds the cash of this sale. */
  shiftId: string | null
  /** Original opening verified during review of a late split terminal payment. */
  lateTerminalOpeningId?: string
  /** The order the first row carries. */
  startingOrder?: number
  /** A return: the row carries the amount that is refunded, nothing is applied. */
  isReturn?: boolean
  /**
   * The branch scope of the person, when the caller has one.
   *
   * Station 1.9, K6: the payment rows carry the branch of the sale, so the
   * branch is checked against the scope of the person before a row is written.
   */
  scope?: BranchScope | null
}): Promise<{ nextOrder: number; appliedCreditText: string; rows: SalePaymentRow[] }> {
  const { tx, currency } = input
  const zero = moneyText('0', currency)

  // Station 1.9, K6: the branch of the payment rows is checked against the
  // scope of the person before the first row is written.
  if (input.scope) {
    requireBranchAccess(input.scope, input.branchId)
  }

  // Station 3.4, fix round 7: the part of every receipt that settled the
  // invoice. The change the cashier gave back comes out of the cash, and the
  // store credit of the customer settles the invoice first.
  let dueLeft = moneyText(input.invoiceTotal, currency)
  let changeLeft = moneyText(input.change, currency)
  const creditText = moneyText(input.appliedCredit ?? '0', currency)
  const appliedCreditText = input.isReturn
    ? zero
    : compareMoney(creditText, dueLeft, currency) < 0
      ? creditText
      : dueLeft
  if (!input.isReturn) {
    dueLeft = subMoney(dueLeft, appliedCreditText, currency)
  }

  const appliedOfTender = (amount: string, method: string): string => {
    if (input.isReturn) return amount
    let gross = amount
    if (method === 'cash' && compareMoney(changeLeft, zero, currency) > 0) {
      const taken = compareMoney(changeLeft, gross, currency) < 0 ? changeLeft : gross
      gross = subMoney(gross, taken, currency)
      changeLeft = subMoney(changeLeft, taken, currency)
    }
    const applied = compareMoney(gross, dueLeft, currency) > 0 ? dueLeft : gross
    dueLeft = subMoney(dueLeft, applied, currency)
    return compareMoney(applied, zero, currency) > 0 ? applied : zero
  }

  let tenderOrder = input.startingOrder ?? 0
  /** The rows that were written, so a caller can post them in the ledger. */
  const written: SalePaymentRow[] = []
  for (const tender of input.tenders) {
    const amount = moneyText(tender.amount, currency)
    if (compareMoney(amount, zero, currency) <= 0) continue
    const [row] = await tx.insert(payments).values(paymentInsert({
      tenantId: input.tenantId,
      saleId: input.saleId,
      branchId: input.branchId,
      // Owner decision B: the money of a tender taken at the sale belongs to
      // the drawer of the shift of the sale. Only cash is money of a drawer: a
      // row of another method names no shift and is read through its sale
      // (fix round 2, P2-9).
      // Late terminal receipts retain the reviewed opening for reconciliation.
      posOpeningEntryId: tender.method === 'cash' ? input.shiftId
        : tender.terminalId ? input.lateTerminalOpeningId ?? null : null,
      amount: toDbAmount(amount, currency, { integerDigits: 11 }),
      appliedAmount: toDbAmount(appliedOfTender(amount, tender.method), currency, { integerDigits: 11 }),
      method: tender.method as PaymentMethod,
      reference: tender.reference ?? null,
      terminalId:tender.terminalId,terminalBusinessDate:tender.terminalBusinessDate,
      receivedBy: input.userId,
      sortOrder: tenderOrder,
      createdAt: utcStatementTimestamp,
    })).returning({
      id: payments.id,
      method: payments.method,
      amount: payments.amount,
      appliedAmount: payments.appliedAmount,
    })
    if (row) {
      written.push({
        id: row.id,
        method: row.method,
        amount: String(row.amount),
        appliedAmount: row.appliedAmount === null ? null : String(row.appliedAmount),
      })
    }
    tenderOrder += 1
  }

  return { nextOrder: tenderOrder, appliedCreditText, rows: written }
}

/**
 * The cost center of a sale that is made in a shift.
 *
 * The register of the shift carries the cost center of its profile, and the
 * voucher of the sale is posted on it. Both screens that settle a bill read
 * it here, so a bill settled in the drawer lands on the same cost center as
 * the same bill paid at the POS.
 *
 * A sale in no shift has no cost center of a shift: the ledger falls back to
 * the default center of the company.
 */
export async function resolveSaleCostCenter(input: {
  tx: FinalisationTx
  tenantId: string
  /** The shift the sale is made in, when there is one. */
  shiftId?: string | null
}): Promise<string | null> {
  const { tx, tenantId, shiftId } = input
  if (!shiftId) return null

  const [row] = await tx
    .select({ costCenterId: posProfiles.costCenterId })
    .from(posOpeningEntries)
    .innerJoin(posProfiles, eq(posOpeningEntries.posProfileId, posProfiles.id))
    .where(and(
      eq(posOpeningEntries.id, shiftId),
      eq(posOpeningEntries.tenantId, tenantId),
    ))
    .limit(1)

  return row?.costCenterId ?? null
}

/**
 * Issues the gift cards of the gift card items of a sale.
 *
 * A gift card item is not revenue: the sale creates a liability of the gift
 * cards, and that liability is only real when the card exists. Both screens
 * that sell a gift card item issue the card here, inside the transaction of
 * the sale, so a voucher never books a liability that no card carries.
 */
export interface GiftCardLine {
  itemId: string | null
  /** The price of the card, at the decimals of the currency. */
  unitPrice: MoneyInput
  quantity: number
}

export async function issueGiftCardsForSale(input: {
  tx: FinalisationTx
  tenantId: string
  userId: string | null
  /** The invoice the cards belong to. */
  saleId: string
  /** The customer the cards are issued to. */
  customerId?: string | null
  currency: string
  /** The lines of the sale. */
  lines: readonly GiftCardLine[]
  /** The items that are gift cards. */
  giftCardItemIds: ReadonlySet<string>
}): Promise<{ cardNumber: string; balance: number }[]> {
  const { tx, tenantId, currency, lines, giftCardItemIds } = input
  const generated: { cardNumber: string; balance: number }[] = []

  for (const line of lines) {
    if (!line.itemId || !giftCardItemIds.has(line.itemId)) continue
    if (line.quantity <= 0) continue

    for (let card = 0; card < line.quantity; card++) {
      const stamp = Date.now().toString(36)
      const random = crypto.randomBytes(5).toString('hex').toUpperCase()
      const cardNumber = `GC-${stamp}-${random}`
      await tx.insert(giftCards).values({
        tenantId,
        cardNumber,
        initialBalance: toDbAmount(line.unitPrice, currency, { integerDigits: 11 }),
        currentBalance: toDbAmount(line.unitPrice, currency, { integerDigits: 11 }),
        status: 'active',
        issuedTo: input.customerId || null,
        createdBy: input.userId,
        purchaseSaleId: input.saleId,
      })
      generated.push({
        cardNumber,
        balance: moneyNumber(line.unitPrice, currency),
      })
    }
  }

  return generated
}

// ─── General ledger ──────────────────────────────────────────────────────────

/**
 * Posts the voucher of a sale that is paid with a list of tenders.
 *
 * The tenders are debited on the account of their own method, the change
 * leaves the cash account, and the money of the gift card items of the sale
 * is credited to the liability of the gift cards instead of the revenue
 * (station 3.4).
 */
export async function postSaleVoucherToGL(input: {
  splitInvoice?:boolean
  late?:import('@/lib/pos/offline/settlement').LatePosting
  tx: FinalisationTx
  tenantId: string
  currency: string
  sale: { id: string; invoiceNo: string }
  totals: {
    subtotal: MoneyInput
    tax: MoneyInput
    discount: MoneyInput
    total: MoneyInput
  }
  tenderPlan: TenderPlan
  costOfGoodsSold: MoneyInput
  creditAmount?: MoneyInput
  creditAllocations?: { accountId: string; amount: MoneyInput }[]
  /**
   * The part of a refund that was paid for with the deposit of an appointment
   * (station 4.11): the money of a deposit goes back to the liability of the
   * customer, never to the drawer of the till.
   */
  refundAllocations?: { accountId: string; amount: MoneyInput }[]
  giftCardItemAmount?: MoneyInput
  deliveryFee?: MoneyInput
  customerId?: string | null
  costCenterId?: string | null
  taxBreakdown?: TaxBreakdownItem[] | null
  isReturn?: boolean
  /** Station 5.2: accepted service charge or actual service reversal of the voucher. */
  serviceAmount?: MoneyInput
  /** Station 5.2: original service posting of the invoice a return answers. */
  originalServicePosting?: { accountId: string; costCenterId: string | null } | null
  /** The day of the voucher. Today when it is not given. */
  saleDate?: string
}): Promise<void> {
  const { currency, tenderPlan } = input
  const total = moneyText(input.totals.total, currency)

  if (compareMoney(total, '0', currency) <= 0 && tenderPlan.moneyTenders.length === 0 &&
    compareMoney(input.deliveryFee ?? '0', '0', currency) <= 0 &&
    compareMoney(input.serviceAmount ?? '0', '0', currency) <= 0 &&
    (!input.splitInvoice||compareMoney(moneyText(input.costOfGoodsSold,currency),'0',currency)<=0)) return

  // Every amount of the voucher is handed over as text: the ledger keeps
  // three decimals, and the money of the sale is never carried as a float
  // between the drawer and the column of the voucher.
  const post=()=>postSaleToGL(input.tx, input.tenantId, {
    splitInvoice:input.splitInvoice,
    saleId: input.sale.id,
    invoiceNumber: input.sale.invoiceNo,
    saleDate: input.saleDate ?? new Date().toISOString().split('T')[0],
    subtotal: moneyText(input.totals.subtotal, currency),
    tax: moneyText(input.totals.tax, currency),
    discount: moneyText(input.totals.discount, currency),
    total,
    amountPaid: tenderPlan.netMoneyReceived,
    creditAmount: input.creditAmount ?? '0',
    creditAllocations: input.creditAllocations,
    refundAllocations: input.refundAllocations,
    overpaymentCredit: undefined,
    costOfGoodsSold: moneyText(input.costOfGoodsSold, currency),
    paymentMethod: tenderPlan.largestMethod,
    tenders: tenderPlan.moneyTenders.map((tender) => ({
      method: tender.method,
      amount: tender.amount,
    })),
    changeAmount: tenderPlan.change,
    // The liability of the gift cards the sale creates.
    giftCardItemAmount: input.giftCardItemAmount ?? '0',
    deliveryFee: input.deliveryFee,
    serviceAmount: input.serviceAmount === undefined ? undefined : moneyText(input.serviceAmount, currency),
    originalServicePosting: input.originalServicePosting ?? null,
    customerId: input.customerId ?? null,
    isReturn: input.isReturn ?? false,
    costCenterId: input.costCenterId ?? null,
    taxBreakdown: input.taxBreakdown ?? undefined,
  })
  if(input.late)input.late.result=await postLateSaleToGL(input.tx,input.tenantId,{...input.late,saleId:input.sale.id},post)
  else await post()
}
