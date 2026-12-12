import { NextRequest, NextResponse } from 'next/server'
import { requirePermission } from '@/lib/auth/roles'
import { withAuthTenant, withAuthTenantTransaction } from '@/lib/db'
import { DOCUMENT_SERIES, nextDocumentNumber } from '@/lib/db/document-number'
import { layaways, layawayItems, layawayPayments, customers, users } from '@/lib/db/schema'
import { eq, and, ilike, sql, desc, or } from 'drizzle-orm'
import { escapeLikePattern } from '@/lib/utils/sql'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { postIfEnabled, PostingRequiredError } from '@/lib/accounting/post-if-enabled'
import {
  postLayawayReceiptToGL,
  readPostingSettings,
  type ReceiptAccounts,
} from '@/lib/accounting/layaway-gl'
import { addMoney, compareMoney, mulMoney, parseMoneyInput, subMoney, sumMoney, toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { toTaxBreakdownJson } from '@/lib/utils/tax-template'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { recalculateDocumentTax } from '@/lib/utils/tax-recalculate'
import { validateBody, validateSearchParams } from '@/lib/validation'
import { layawaysListSchema, createLayawaySchema } from '@/lib/validation/schemas/layaways'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

// Minimum deposit percentage required (10% of total)
const MIN_DEPOSIT_PERCENTAGE = '0.10'

/** The refusal of an amount that is not exact for the currency of the tenant. */
function amountsInvalid(): NextResponse {
  return NextResponse.json(
    {
      error: 'Check the amounts, deductions and allocations.',
      code: 'PAYMENT_AMOUNTS_INVALID',
    },
    { status: 400 }
  )
}

/** The amount as exact text at the decimals of the currency, or null when it does not fit. */
function readAmount(value: number | string, currency: string): string | null {
  const parsed = parseMoneyInput(typeof value === 'string' ? value : String(value), currency)
  return parsed.ok ? parsed.value : null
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
            ilike(layaways.layawayNo, '%' + escaped + '%'),
            ilike(customers.name, '%' + escaped + '%')
          )!
        )
      }

      if (status && status !== 'all') {
        conditions.push(eq(layaways.status, status as 'active' | 'completed' | 'cancelled' | 'forfeited'))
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
    console.error('GET /api/layaways error:', error)
    return NextResponse.json(
      { error: 'Failed to fetch layaways' },
      { status: 500 }
    )
  }
}

// POST create new layaway
export async function POST(request: NextRequest) {
  try {
    const result = await withAuthTenantTransaction(async (session, tx) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      try {
        requireCompanyScreen(scopeOf(session))
      } catch (error) {
        const refusal = hierarchyErrorResponse(error)
        if (refusal) return { error: refusal }
        throw error
      }

      // Station layaway-cash (R02/P8): every money field of the raw body is
      // checked before the schema strips, trims, coerces or defaults anything.
      const parsed = await validateBody(request, createLayawaySchema, {
        moneyFields: ['depositAmount', 'taxAmount', 'items[].unitPrice'],
      })
      if (!parsed.success) return { error: parsed.response }

      const { customerId, items, depositAmount, taxAmount, dueDate, notes } = parsed.data

      const permError = requirePermission(session, 'createSales')
      if (permError) return { error: permError }

      const quotaError = await requireQuota(session.user.tenantId, 'standard')
      if (quotaError) return { error: quotaError }

      // The currency of the tenant decides the number of decimals of every amount.
      const currency = await getTenantCurrency(tx, session.user.tenantId)

      const depositText = readAmount(depositAmount ?? '0', currency)
      const taxText = readAmount(taxAmount ?? '0', currency)
      if (depositText === null || taxText === null) return { error: amountsInvalid() }

      // Calculate totals from items
      const itemTotals: string[] = []
      const unitPrices: string[] = []
      for (const item of items) {
        if (!item.itemName || item.quantity <= 0) {
          return { error: NextResponse.json({ error: 'Invalid item data' }, { status: 400 }) }
        }
        const priceText = readAmount(item.unitPrice, currency)
        if (priceText === null || compareMoney(priceText, '0', currency) < 0) {
          return { error: amountsInvalid() }
        }
        unitPrices.push(priceText)
        itemTotals.push(mulMoney(priceText, String(item.quantity), currency))
      }

      const subtotal = sumMoney(itemTotals, currency)
      const total = addMoney(subtotal, taxText, currency)

      // Validate deposit amount. The minimum deposit is 10% of the total: a
      // percentage is a factor, not an amount; the product is rounded once,
      // half up, at the decimals of the currency.
      const minDeposit = mulMoney(total, MIN_DEPOSIT_PERCENTAGE, currency)

      if (compareMoney(depositText, minDeposit, currency) < 0) {
        return {
          error: NextResponse.json(
            {
              error: 'The minimum deposit is ' + minDeposit + '.',
              code: 'LAYAWAY_DEPOSIT_TOO_LOW',
              amount: minDeposit,
            },
            { status: 400 }
          ),
        }
      }

      if (compareMoney(depositText, total, currency) > 0) {
        return {
          error: NextResponse.json(
            { error: 'Deposit cannot exceed total amount', code: 'AMOUNT_OVER_OUTSTANDING' },
            { status: 400 }
          ),
        }
      }

      const balanceDue = subMoney(total, depositText, currency)

      // Validate customer exists (RLS filters by tenant)
      const [customer] = await tx
        .select({ id: customers.id, name: customers.name })
        .from(customers)
        .where(eq(customers.id, customerId))

      if (!customer) {
        return { error: NextResponse.json({ error: 'Customer not found' }, { status: 404 }) }
      }

      // Station layaway-cash (R01/R05): the posting settings are read once for
      // this operation and locked when the row exists. A missing row is OFF.
      const settings = await readPostingSettings(tx, session.user.tenantId)

      // Generate layaway number with lock
      const layawayNo = await nextDocumentNumber(tx, session.user.tenantId, DOCUMENT_SERIES.layaway)

      // Create layaway
      const [newLayaway] = await tx.insert(layaways).values({
        tenantId: session.user.tenantId,
        layawayNo,
        customerId,
        subtotal: toDbAmount(subtotal, currency, { integerDigits: 11 }),
        taxAmount: toDbAmount(taxText, currency, { integerDigits: 11 }),
        total: toDbAmount(total, currency, { integerDigits: 11 }),
        depositAmount: toDbAmount(depositText, currency, { integerDigits: 11 }),
        paidAmount: toDbAmount(depositText, currency, { integerDigits: 11 }), // Initial payment is the deposit
        balanceDue: toDbAmount(balanceDue, currency, { integerDigits: 11 }),
        status: 'active',
        dueDate: dueDate || null,
        notes: notes || null,
        createdBy: session.user.id,
      }).returning()

      // Add items
      const layawayItemsData = items.map((item, index) => ({
        tenantId: session.user.tenantId,
        layawayId: newLayaway.id,
        itemId: item.itemId || null,
        itemName: item.itemName,
        quantity: item.quantity.toString(), // A quantity is not money
        unitPrice: toDbAmount(unitPrices[index], currency, { integerDigits: 11 }),
        total: toDbAmount(itemTotals[index], currency, { integerDigits: 11 }),
      }))

      await tx.insert(layawayItems).values(layawayItemsData)

      // Dual mode: try template-based tax recalculation
      const lineItems = items.map((item, index) => ({
        itemId: item.itemId || null,
        lineTotal: itemTotals[index],
      }))
      const taxResult = await recalculateDocumentTax(tx, session.user.tenantId, lineItems, { type: 'sales' })

      if (taxResult.taxBreakdown && taxResult.taxBreakdown.length > 0) {
        // Template configured — update with computed values
        const newTotal = addMoney(taxResult.subtotal, taxResult.totalTax, currency)
        const newBalanceDue = subMoney(newTotal, depositText, currency)
        await tx.update(layaways)
          .set({
            subtotal: toDbAmount(taxResult.subtotal, currency, { integerDigits: 11 }),
            taxAmount: toDbAmount(taxResult.totalTax, currency, { integerDigits: 11 }),
            taxBreakdown: toTaxBreakdownJson(taxResult.taxBreakdown),
            total: toDbAmount(newTotal, currency, { integerDigits: 11 }),
            balanceDue: toDbAmount(newBalanceDue, currency, { integerDigits: 11 }),
          })
          .where(eq(layaways.id, newLayaway.id))
      }

      // A positive deposit is recorded once, as a cash receipt. A contract
      // without a deposit writes no receipt at all.
      if (compareMoney(depositText, '0', currency) > 0) {
        const [receipt] = await tx
          .insert(layawayPayments)
          .values({
            tenantId: session.user.tenantId,
            layawayId: newLayaway.id,
            amount: toDbAmount(depositText, currency, { integerDigits: 11 }),
            paymentMethod: 'cash',
            reference: 'Initial deposit',
            receivedBy: session.user.id,
          })
          .returning()

        // Station layaway-cash (R05): OFF skips the posting callback; ON requires
        // one balanced journal in this transaction or the whole creation rolls
        // back. A posting failure is never swallowed.
        let accounts: ReceiptAccounts | null = null
        const outcome = await postIfEnabled(settings, async () => {
          // The helper only calls this callback when the snapshot requires posting.
          if (!settings) throw new PostingRequiredError('No posting snapshot for a required posting')
          const posted = await postLayawayReceiptToGL(tx, session.user.tenantId, {
            receiptId: receipt.id,
            layawayId: newLayaway.id,
            layawayNo: newLayaway.layawayNo,
            customerId,
            paymentDate: new Date().toISOString().split('T')[0],
            amount: depositText,
            method: 'cash',
            currency,
            settings,
          })
          accounts = posted.accounts
          return posted.entryIds
        })

        await tx
          .update(layawayPayments)
          .set({
            autoPostSales: outcome.autoPostSales,
            tenderAccountId: accounts ? (accounts as ReceiptAccounts).tenderAccountId : null,
            advanceAccountId: accounts ? (accounts as ReceiptAccounts).advanceAccountId : null,
          })
          .where(
            and(
              eq(layawayPayments.id, receipt.id),
              eq(layawayPayments.tenantId, session.user.tenantId),
            )
          )
      }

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
    // Station 1.9b: a refusal of the branch scope is a 403, not a server
    // fault. The mapping comes before the log (B14).
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/layaways', error)
    console.error('POST /api/layaways error:', error)
    return NextResponse.json(
      { error: 'Failed to create layaway' },
      { status: 500 }
    )
  }
}
