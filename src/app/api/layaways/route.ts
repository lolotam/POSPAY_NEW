import { NextRequest, NextResponse } from 'next/server'
import { requirePermission } from '@/lib/auth/roles'
import { withAuthTenant, withAuthTenantTransaction } from '@/lib/db'
import { DOCUMENT_SERIES, nextDocumentNumber } from '@/lib/db/document-number'
import { layaways, layawayItems, layawayPayments, customers, users } from '@/lib/db/schema'
import { eq, and, ilike, sql, desc, or } from 'drizzle-orm'
import { escapeLikePattern } from '@/lib/utils/sql'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { postLayawayPaymentToGL } from '@/lib/accounting/auto-post'
import { layawayPostingRefusal, logLayawayPostingRefusal } from '@/lib/accounting/layaway-posting'
import { addMoney, compareMoney, mulMoney, parseMoneyInput, subMoney, sumMoney, toDbAmount } from '@/lib/money'
import { moneyNumber, moneyText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { toTaxBreakdownJson } from '@/lib/utils/tax-template'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { recalculateDocumentTax } from '@/lib/utils/tax-recalculate'
import { validateBody, validateSearchParams } from '@/lib/validation'
import { layawaysListSchema, createLayawaySchema } from '@/lib/validation/schemas/layaways'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { isLayawayPaidInFull } from '@/lib/layaways/paid-in-full'
import { uomErrorResponse } from '@/lib/uom/http'
import { layawayBodyOptions, resolveLayawayLineSnapshots } from '@/lib/uom/layaway'
import { parseQuantity } from '@/lib/uom/quantity'
import type { UomQueryable } from '@/lib/uom/resolve'

// Minimum deposit percentage required (10% of total)
const MIN_DEPOSIT_PERCENTAGE = 0.10

/** The exponent form the runtime writes for a wide or a small number ('1e+21', '1e-7'). */
const EXPONENT_FORM = /^([+-]?)(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/

/**
 * The plain decimal text of the shortest round-trip text of a number.
 * Every digit is kept; nothing is rounded or shortened.
 */
function expandExponentForm(text: string): string {
  const match = EXPONENT_FORM.exec(text)
  if (!match) return text

  const sign = match[1] === '-' ? '-' : ''
  const whole = match[2]
  const fraction = match[3] ?? ''
  const exponent = Number(match[4])
  const digits = whole + fraction
  const point = whole.length + exponent

  if (point <= 0) return `${sign}0.${'0'.repeat(-point)}${digits}`
  if (point >= digits.length) return `${sign}${digits}${'0'.repeat(point - digits.length)}`
  return `${sign}${digits.slice(0, point)}.${digits.slice(point)}`
}

/**
 * The exact decimal text of a money value before it is validated: text is
 * kept as it is, and a number is expanded digit for digit without rounding.
 */
function exactAmountText(value: number | string): string {
  if (typeof value === 'string') return value
  if (!Number.isFinite(value)) return String(value)
  const text = String(value)
  return EXPONENT_FORM.test(text) ? expandExponentForm(text) : text
}

/**
 * A money amount must fit the decimals of the currency of the tenant: a third decimal
 * is refused for a two-decimal company instead of being rounded away. The request
 * schema cannot know the currency, so the route checks the amount once it knows it.
 */
function moneyError(name: string, value: number | string, currency: string): string | null {
  const parsed = parseMoneyInput(exactAmountText(value), currency)
  return parsed.ok ? null : `${name} is not valid for ${currency}: ${parsed.reason}`
}

// GET all layaways for the tenant (with pagination)
export async function GET(request: NextRequest) {
  try {
    const result = await withAuthTenant(async (session, db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const parsed = validateSearchParams(request, layawaysListSchema)
      if (!parsed.success) return parsed.response

      const { all, page, pageSize, search, status, customerId } = parsed.data

      // Build where conditions - RLS handles tenant filtering
      const conditions: ReturnType<typeof eq>[] = []

      if (search) {
        const escaped = escapeLikePattern(search)
        conditions.push(
          or(
            ilike(layaways.layawayNo, `%${escaped}%`),
            ilike(customers.name, `%${escaped}%`)
          )!
        )
      }

      if (status && status !== 'all') {
        conditions.push(eq(layaways.status, status as 'active' | 'fully_paid' | 'completed' | 'cancelled' | 'forfeited'))
      }

      if (customerId) {
        conditions.push(eq(layaways.customerId, customerId))
      }

      const whereClause = conditions.length > 0 ? and(...conditions) : undefined

      // Return all layaways (for dropdowns)
      if (all) {
        const data = await db
          .select({
            id: layaways.id,
            layawayNo: layaways.layawayNo,
            customerId: layaways.customerId,
            customerName: customers.name,
            subtotal: layaways.subtotal,
            taxAmount: layaways.taxAmount,
            total: layaways.total,
            depositAmount: layaways.depositAmount,
            paidAmount: layaways.paidAmount,
            balanceDue: layaways.balanceDue,
            status: layaways.status,
            dueDate: layaways.dueDate,
            notes: layaways.notes,
            cancellationReason: layaways.cancellationReason,
            cancelledAt: layaways.cancelledAt,
            createdBy: layaways.createdBy,
            createdByName: users.fullName,
            createdAt: layaways.createdAt,
            updatedAt: layaways.updatedAt,
          })
          .from(layaways)
          .leftJoin(customers, eq(layaways.customerId, customers.id))
          .leftJoin(users, eq(layaways.createdBy, users.id))
          .where(whereClause)
          .orderBy(desc(layaways.createdAt))
          .limit(1000)

        return { data, isAll: true }
      }

      // Get total count
      const [{ count }] = await db
        .select({ count: sql<number>`count(*)` })
        .from(layaways)
        .leftJoin(customers, eq(layaways.customerId, customers.id))
        .where(whereClause)

      const total = Number(count)
      const totalPages = Math.ceil(total / pageSize)
      const offset = (page - 1) * pageSize

      // Get paginated results
      const data = await db
        .select({
          id: layaways.id,
          layawayNo: layaways.layawayNo,
          customerId: layaways.customerId,
          customerName: customers.name,
          subtotal: layaways.subtotal,
          taxAmount: layaways.taxAmount,
          total: layaways.total,
          depositAmount: layaways.depositAmount,
          paidAmount: layaways.paidAmount,
          balanceDue: layaways.balanceDue,
          status: layaways.status,
          dueDate: layaways.dueDate,
          notes: layaways.notes,
          cancellationReason: layaways.cancellationReason,
          cancelledAt: layaways.cancelledAt,
          createdBy: layaways.createdBy,
          createdByName: users.fullName,
          createdAt: layaways.createdAt,
          updatedAt: layaways.updatedAt,
        })
        .from(layaways)
        .leftJoin(customers, eq(layaways.customerId, customers.id))
        .leftJoin(users, eq(layaways.createdBy, users.id))
        .where(whereClause)
        .orderBy(desc(layaways.createdAt))
        .limit(pageSize)
        .offset(offset)

      return { data, pagination: { page, pageSize, total, totalPages } }
    })

    if (!result) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    if (result instanceof NextResponse) return result

    // Return array directly for 'all' mode, or paginated response
    if ('isAll' in result && result.isAll) {
      return NextResponse.json(result.data)
    }
    return NextResponse.json({ data: result.data, pagination: result.pagination })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/layaways', error)
    return NextResponse.json(
      { error: 'Failed to fetch layaways' },
      { status: 500 }
    )
  }
}

// POST create new layaway
export async function POST(request: NextRequest) {
  // The company of the request, for the log of a refused posting (R34): the
  // refusal is logged outside the transaction, where the session is gone.
  let requestTenantId: string | undefined
  try {
    const result = await withAuthTenantTransaction(async (session, tx, client) => {
      requestTenantId = session.user.tenantId
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      try {
        requireCompanyScreen(scopeOf(session))
      } catch (error) {
        const refusal = hierarchyErrorResponse(error)
        if (refusal) return { error: refusal }
        throw error
      }

      const parsed = await validateBody(request, createLayawaySchema, layawayBodyOptions)
      if (!parsed.success) return { error: parsed.response }

      const { customerId, items, depositAmount, taxAmount, dueDate, notes } = parsed.data

      const permError = requirePermission(session, 'createSales')
      if (permError) return { error: permError }

      const quotaError = await requireQuota(session.user.tenantId, 'standard', undefined, tx)
      if (quotaError) return { error: quotaError }

      // The currency of the tenant decides the number of decimals of every amount.
      const currency = await getTenantCurrency(tx, session.user.tenantId)

      // The amounts of the request as exact decimal text before validation.
      const depositText = exactAmountText(depositAmount ?? 0)
      const taxText = exactAmountText(taxAmount)
      for (const [name, value] of [['depositAmount', depositText], ['taxAmount', taxText]] as Array<[string, string]>) {
        const error = moneyError(name, value, currency)
        if (error) return { error: NextResponse.json({ error }, { status: 400 }) }
      }

      // Calculate totals from items. A quantity and a unit price travel as
      // exact decimal text when the client sends them as text, so no float
      // rounding can change the contract before it is stored.
      const itemTotals: string[] = []
      const itemQuantities: string[] = []
      const itemUnitPrices: string[] = []
      for (const item of items) {
        const quantityText = typeof item.quantity === 'string' ? item.quantity : String(item.quantity)
        const unitPriceText = exactAmountText(item.unitPrice)
        let quantityIsPositive = false
        let priceIsNonNegative = false
        try {
          quantityIsPositive = parseQuantity(quantityText).coefficient > BigInt(0)
          priceIsNonNegative = parseQuantity(unitPriceText, { allowZero: true }).coefficient >= BigInt(0)
        } catch {
          quantityIsPositive = false
          priceIsNonNegative = false
        }
        if (!item.itemName || !quantityIsPositive || !priceIsNonNegative) {
          return { error: NextResponse.json({ error: 'Invalid item data' }, { status: 400 }) }
        }
        const priceError = moneyError(`Unit price of "${item.itemName}"`, unitPriceText, currency)
        if (priceError) return { error: NextResponse.json({ error: priceError }, { status: 400 }) }
        itemQuantities.push(quantityText)
        itemUnitPrices.push(unitPriceText)
        itemTotals.push(mulMoney(unitPriceText, quantityText, currency))
      }

      // Station QA (fix round 3, P1-2): the total of the layaway is decided
      // BEFORE the row is written, not after it. The template of the tax of
      // the company is computed first, and the total the helper returns is
      // the total of the layaway: the tax that is already inside the prices
      // is not added a second time.
      const lineItems = items.map((item, index) => ({
        itemId: item.itemId || null,
        lineTotal: itemTotals[index],
      }))
      const taxResult = await recalculateDocumentTax(tx, session.user.tenantId, lineItems, { type: 'sales' })
      const taxBreakdown = taxResult.taxBreakdown && taxResult.taxBreakdown.length > 0
        ? taxResult.taxBreakdown
        : null

      // The amounts of the layaway: the ones of the template when the
      // company has one, the ones of the request otherwise.
      const subtotal = taxBreakdown
        ? moneyText(taxResult.subtotal, currency)
        : sumMoney(itemTotals, currency)
      const tax = taxBreakdown
        ? moneyText(taxResult.totalTax, currency)
        : moneyText(taxText, currency)
      // The total is the total the helper returns: the subtotal plus the tax
      // that is not already inside the prices.
      const total = taxBreakdown
        ? moneyText(taxResult.total, currency)
        : addMoney(subtotal, tax, currency)

      // Validate deposit amount. The minimum deposit is 10% of the total: a percentage
      // is a factor, not an amount.
      const deposit = moneyText(depositText, currency)

      // Station QA (fix round 3, P1-2): the deposit is measured against the
      // total that is really stored, not against the total of the request: a
      // deposit that is above the total of the layaway is refused, with the
      // message of today.
      if (compareMoney(deposit, total, currency) > 0) {
        return { error: NextResponse.json({ error: 'Deposit cannot exceed total amount' }, { status: 400 }) }
      }

      const minDeposit = mulMoney(total, MIN_DEPOSIT_PERCENTAGE, currency)

      if (compareMoney(deposit, minDeposit, currency) < 0) {
        return {
          error: NextResponse.json({
            error: `Minimum deposit required is ${moneyText(minDeposit, currency)} (${(MIN_DEPOSIT_PERCENTAGE * 100).toFixed(0)}% of total)`
          }, { status: 400 }),
        }
      }

      const balanceDue = subMoney(total, deposit, currency)

      // Validate customer exists (RLS filters by tenant)
      const [customer] = await tx
        .select({ id: customers.id, name: customers.name })
        .from(customers)
        .where(eq(customers.id, customerId))
        .for('key share')

      if (!customer) {
        return { error: NextResponse.json({ error: 'Customer not found' }, { status: 404 }) }
      }

      // Generate layaway number with lock
      const layawayNo = await nextDocumentNumber(tx, session.user.tenantId, DOCUMENT_SERIES.layaway)

      // Station 6.1 (T072/T073): the UOM contract of every catalogue line is
      // validated and its accepted snapshot is built before the first write,
      // after the document-number lock (10) and ahead of the inventory prelock
      // (11a–11b), so a refused request leaves no partial layaway behind.
      const itemUomSnapshots = await resolveLayawayLineSnapshots(
        tx,
        client as unknown as UomQueryable,
        session.user.tenantId,
        parsed.data,
        items,
      )

      // Create layaway
      const [newLayaway] = await tx.insert(layaways).values({
        tenantId: session.user.tenantId,
        layawayNo,
        customerId,
        subtotal: toDbAmount(subtotal, currency, { integerDigits: 11 }),
        taxAmount: toDbAmount(tax, currency, { integerDigits: 11 }),
        // The breakdown of the tax of the template, when the company has one.
        taxBreakdown: toTaxBreakdownJson(taxBreakdown),
        total: toDbAmount(total, currency, { integerDigits: 11 }),
        depositAmount: toDbAmount(deposit, currency, { integerDigits: 11 }),
        paidAmount: toDbAmount(deposit, currency, { integerDigits: 11 }), // Initial payment is the deposit
        balanceDue: toDbAmount(balanceDue, currency, { integerDigits: 11 }),
        // Station QA (fix round 1, item 1): the status of a layaway that is
        // paid in full is `fully_paid`, decided by the one rule of the
        // layaways. A deposit that is the whole total pays the layaway in
        // full. The total is already the total that is stored, so the rule is
        // asked on it.
        status: isLayawayPaidInFull(total, deposit, currency) ? 'fully_paid' : 'active',
        dueDate: dueDate || null,
        notes: notes || null,
        createdBy: session.user.id,
      }).returning()

      // Add items
      //
      // The tax of every line is stored with the line (P6/R06): the
      // completion writes the invoice of the contract at the prices and the
      // taxes the contract carries, and a template that changed in the
      // meantime never reprices a contract.
      const layawayItemsData = items.map((item, index) => {
        const lineTax = taxResult.perItemTax[index]
        const unitSnapshot = itemUomSnapshots[index]
        return {
          tenantId: session.user.tenantId,
          layawayId: newLayaway.id,
          itemId: item.itemId || null,
          itemName: item.itemName,
          quantity: itemQuantities[index], // A quantity is not money
          // Station 6.1: the accepted snapshot is complete or absent, and a
          // new eligible line always carries it, factor-one legacy clients
          // included. The accepted snapshot never changes afterwards.
          ...(unitSnapshot ? {
            itemUnitId: unitSnapshot.itemUnitId,
            unitCode: unitSnapshot.unitCode,
            baseUnitCode: unitSnapshot.baseUnitCode,
            conversionFactor: unitSnapshot.conversionFactor,
            quantityIncrement: unitSnapshot.quantityIncrement,
            unitVersion: unitSnapshot.unitVersion,
            baseQuantity: unitSnapshot.baseQuantity,
          } : {}),
          unitPrice: toDbAmount(itemUnitPrices[index], currency, { integerDigits: 11 }),
          taxRate: String(lineTax?.taxRate ?? 0),
          taxAmount: toDbAmount(moneyText(lineTax?.taxAmount ?? 0, currency), currency, { integerDigits: 13 }),
          taxTemplateId: lineTax?.taxTemplateId ?? null,
          taxBreakdown: toTaxBreakdownJson(lineTax?.taxBreakdown ?? null),
          total: toDbAmount(itemTotals[index], currency, { integerDigits: 11 }),
        }
      })

      await tx.insert(layawayItems).values(layawayItemsData)

      // Record the initial deposit payment
      await tx.insert(layawayPayments).values({
        tenantId: session.user.tenantId,
        layawayId: newLayaway.id,
        amount: toDbAmount(deposit, currency, { integerDigits: 11 }),
        paymentMethod: 'cash', // Default to cash for initial deposit
        reference: 'Initial deposit',
        receivedBy: session.user.id,
      })

      // Post deposit to GL: Dr Cash, Cr Advance Received
      //
      // Station R34: with the automatic posting ON the voucher is mandatory.
      // A refusal of the ledger is not logged and forgotten: it leaves the
      // transaction, the transaction rolls back and the layaway is never
      // created (see the catch below). With the posting OFF nothing is posted
      // and the layaway is created as it was.
      await postLayawayPaymentToGL(tx, session.user.tenantId, {
        layawayId: newLayaway.id,
        layawayNo: newLayaway.layawayNo,
        paymentDate: new Date().toISOString().split('T')[0],
        amount: moneyNumber(deposit, currency),
        paymentMethod: 'cash',
        customerId,
        costCenterId: null,
      })

      return { data: newLayaway, tenantId: session.user.tenantId }
    })

    if (!result) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    if ('error' in result) {
      return result.error
    }

    // Broadcast the change to connected clients
    logAndBroadcast(result.tenantId, 'layaway', 'created', result.data.id)

    return NextResponse.json(result.data)
  } catch (error) {
    // Station 6.1: a refusal of the unit contract answers with its stable
    // code and status, after the transaction rolled back cleanly.
    const uomRefusal = uomErrorResponse(error)
    if (uomRefusal) return uomRefusal

    // Station R34: a refusal of the ledger rolls the transaction back, so no
    // layaway, no receipt and no ledger row were written. The answer of the
    // route is built here, outside the transaction: a missing account is a
    // setting of the company (400), any other refusal is a state of the books
    // (409).
    const postingRefusal = layawayPostingRefusal(error)
    if (postingRefusal) {
      // The reason of the refusal never leaves the server: the answer of the
      // route carries the fixed sentence of the code, and the error that
      // caused the refusal (the cause of the error) goes to the log.
      logLayawayPostingRefusal('api/layaways', error, requestTenantId)
      return NextResponse.json(postingRefusal.body, { status: postingRefusal.status })
    }

    // Station 1.9b: a refusal of the branch scope is a 403, not a server
    // fault. The mapping comes before the log (B14).
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/layaways', error)
    return NextResponse.json(
      { error: 'Failed to create layaway' },
      { status: 500 }
    )
  }
}
