import { OPEN_PAYMENT_ATTEMPT_STATES } from '@/lib/pos/payment-attempts'
import {restaurantVoidSummary} from '@/lib/pos/restaurant-void-summary'
import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { db as rawDb, withTenantTransaction } from '@/lib/db'
import { lockAccountShared } from '@/lib/db/account-lock'
import { requireQuota } from '@/lib/db/storage-quota'
import { nextDailyCounterNumber } from '@/lib/db/document-number'
import {
  posOpeningEntries, posOfflineActions, restaurantBillParts, posPaymentAttempts,
  posClosingEntries,
  posClosingReconciliation,
  users,
  accounts,
  sales,
} from '@/lib/db/schema'
import { eq, and, inArray, notInArray, isNotNull, ne, sql } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { postPosShiftVarianceToGL } from '@/lib/accounting/auto-post'
import { requireAccountingConfig } from '@/lib/accounting/validate-config'
import type { PaymentMethod } from '@/lib/db/schema'
import {
  activeShiftMethods,
  getPaymentMethodLabel,
  resolveReconciledMethods,
  resolveShiftOpeningBalances,
} from '@/lib/utils/pos-calculations'
import { computeShiftDrawerSummary, loadShiftDrawerEntry } from '@/lib/pos/shift-drawer-cash'
import { validateBody } from '@/lib/validation'
import { closePosShiftSchema } from '@/lib/validation/schemas/pos'
import { validateParams } from '@/lib/validation/helpers'
import { requireBranchAccess, scopeOf, visibleRow } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { absMoney, compareMoneyExact, isZeroMoney, parseMoneyInput, roundMoney, subMoney, sumMoney, toDbAmount, toMinor } from '@/lib/money'
import { toAmountText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { getTenantPresentationSettings } from '@/lib/utils/tenant-settings'
import { resolveTimeZone } from '@/i18n/formatting'
import { posClosingEntryInsert } from '@/lib/branches/inserts'
import { canConfirmOpenBills, loadOpenTableBills, lockBranchTableBills } from '@/lib/pos/open-table-bills'
import { openBillsVersion } from '@/lib/pos/open-bills-version'
import { requireFreshPermission } from '@/lib/auth/require-fresh-permission'
import { logActivityTx } from '@/lib/utils/activity-log'

// POST close a shift with enhanced payment method validation and optimistic locking
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Fix round 3 (B8 entry gate): the permission of the close is NOT read
    // from the cache of the application any more. The cache answers for up
    // to five minutes, so a company that revokes a permission of a role
    // keeps it in the hands of its actors for the rest of that time. The
    // permission is read FRESH, inside the transaction of the close, with
    // `requireFreshPermission` (the helper is copied as it is from the
    // branch of the payments of the close route).
    const quotaError = await requireQuota(session.user.tenantId, 'essential')
    if (quotaError) return quotaError

    // Pre-validate accounting config before starting transaction
    //
    // Station 1.9b (B6): this is the only use of the privileged handle in
    // this route. The check reads the tenant-wide `accounting_settings` row
    // (a table without a branch dimension), so no branch data is read
    // through it. Every read and every write of the shift below runs on the
    // tenant handle of the request.
    const acctError = await requireAccountingConfig(rawDb, session.user.tenantId, 'pos_shift_close')
    if (acctError) return acctError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
    const parsed = await validateBody(request, closePosShiftSchema)
    if (!parsed.success) return parsed.response
    const { actualAmounts, notes, version: _version, posProfileId, openBillsConfirmation } = parsed.data

    return await withTenantTransaction(session, async (db) => {
      // Fix round 3 (B8 entry gate): the fresh read of the permission of the
      // close. It runs FIRST, before the lock of the shift and before every
      // other write of this route: a close that is not allowed writes
      // nothing at all.
      //
      // The refusal is a 403 with the code of the refusal, so the screen
      // knows why the close was refused and not only that it was.
      const freshPermission = await requireFreshPermission(db, {
        permission: 'createSales',
        userId: session.user.id,
        accountId: (session.user as { accountId?: string | null }).accountId ?? null,
      })
      if (freshPermission.kind === 'refused') {
        return NextResponse.json({
          error: freshPermission.reason,
          code: freshPermission.code,
        }, { status: 403 })
      }

      const currency = await getTenantCurrency(db, session.user.tenantId)

      // B8: the branch of the shift is read without a lock first, so the
      // branch lock of the open table bills can be taken after the lock of the
      // shift row: the order every transaction that takes both of them uses
      // (shift -> branch bills -> order). The branch of a shift is stamped when
      // the shift opens and never changes, and the branch of the locked row is
      // checked against it below.
      const [shiftBranchRow] = await db
        .select({ branchId: posOpeningEntries.branchId })
        .from(posOpeningEntries)
        .where(
          and(
            eq(posOpeningEntries.id, id),
            eq(posOpeningEntries.tenantId, session.user.tenantId),
          )
        )
        .limit(1)

      if (!shiftBranchRow) {
        return NextResponse.json({
          error: 'Opening entry not found or already closed'
        }, { status: 404 })
      }

      // Station 1.8, K2: the shift row is locked FOR UPDATE BEFORE the sales
      // of the shift are read and counted, so a checkout cannot slip in
      // between the read and the close.
      const [lockedOpening] = await db
        .select({
          id: posOpeningEntries.id,
          status: posOpeningEntries.status,
          posProfileId: posOpeningEntries.posProfileId,
          branchId: posOpeningEntries.branchId,
        })
        .from(posOpeningEntries)
        .where(
          and(
            eq(posOpeningEntries.id, id),
            eq(posOpeningEntries.tenantId, session.user.tenantId),
          )
        )
        .for('update')

      if (!lockedOpening) {
        return NextResponse.json({
          error: 'Opening entry not found or already closed'
        }, { status: 404 })
      }

      // The branch the lock was taken for is the branch of the locked row:
      // a shift never moves from one branch to another, so a difference is a
      // concurrent change this route does not support.
      if (lockedOpening.branchId !== shiftBranchRow.branchId) {
        return NextResponse.json({
          error: 'This shift was moved to another branch. Please refresh and try again.',
          reason: 'BRANCH_MISMATCH',
        }, { status: 409 })
      }

      // B8: the branch lock of the open table bills, taken after the lock of
      // the shift row and before the bills are read: the order every writer of
      // that set uses (shift -> branch bills -> order). No writer of the set
      // (a new order, a settle, a cancellation, a deletion, an invoice the POS
      // links to an order) can commit between the read of the bills and the
      // close any more: every one of them takes this lock before it writes.
      await lockBranchTableBills(db, session.user.tenantId, lockedOpening.branchId)

      // Station 1.8: the register of the closing has to be the register of
      // the shift that is closed. The closing never infers a register from
      // the latest assignment of the register.
      if (posProfileId && posProfileId !== lockedOpening.posProfileId) {
        return NextResponse.json({
          error: 'This shift was opened on another register.',
          reason: 'PROFILE_MISMATCH',
        }, { status: 409 })
      }

      // Get the opening entry with optimistic locking check. The sales of
      // the shift are NOT read here: they are read by the reader of the
      // drawer, so the close, the refund capacity and the reconciliation all
      // read the money of the shift the same way (owner decision B).
      const openingEntry = await db.query.posOpeningEntries.findFirst({
        where: and(
          eq(posOpeningEntries.id, id),
          eq(posOpeningEntries.status, 'open') // Ensure it's still open
        ),
        with: {
          posProfile: true,
          warehouse: true,
          balances: true,
        },
      })

      if (!openingEntry) {
        return NextResponse.json({ 
          error: 'Opening entry not found or already closed' 
        }, { status: 404 })
      }

      // Station 1.9, K6: a shift of another branch is invisible to a scoped
      // person, so it is answered like a shift that does not exist.
      if (!visibleRow(scopeOf(session), openingEntry)) {
        return NextResponse.json({ error: 'Opening entry not found or already closed' }, { status: 404 })
      }

      // B8: the role of the person who closes is read from the row of the
      // person INSIDE this transaction, never from the session. The role of
      // a session comes from the token, and lowering the role of a user does
      // not end a session that is already open: a former manager would keep
      // the right to confirm the close of the shift of somebody else with an
      // old session.
      const actorId = session.user.id
      const actorAccountId = (session.user as { accountId?: string | null }).accountId ?? null
      // B8 (MEDIUM-5): the row of the person is read INSIDE this transaction
      // and is locked FOR SHARE, so it cannot be disabled, demoted or
      // deleted before the close writes its audit trail and commits.
      // An account that was disabled after the session was
      // issued never confirms a close.
      const [actorById] = await db
        .select({ id: users.id, role: users.role, isActive: users.isActive })
        .from(users)
        .where(and(eq(users.id, actorId), eq(users.tenantId, session.user.tenantId)))
        .limit(1)
        .for('share')
      const [actorByAccount] = !actorById && actorAccountId
        ? await db
            .select({ id: users.id, role: users.role, isActive: users.isActive })
            .from(users)
            .where(and(eq(users.accountId, actorAccountId), eq(users.tenantId, session.user.tenantId)))
            .limit(1)
            .for('share')
        : []
      const actorRow = actorById ?? actorByAccount ?? null
      const actorRole = actorRow?.role ?? null
      const actorIsActive = actorRow?.isActive ?? true

      // B8 (MEDIUM-5): lock the shift, then the users row, then the account
      // advisory lock. Read the account after taking the shared lock so a
      // deactivation that won the lock is visible. The exclusive writer must
      // wait until this transaction ends. The tenant role has SELECT only on
      // accounts, so this read must not take a row lock.
      if (actorAccountId) await lockAccountShared(db, actorAccountId)
      const [actorAccountRow] = actorAccountId
        ? await db
            .select({ id: accounts.id, isActive: accounts.isActive })
            .from(accounts)
            .where(eq(accounts.id, actorAccountId))
            .limit(1)
        : []
      const actorAccountIsActive = actorAccountRow?.isActive ?? true

      // Only the owner of the shift or manager/owner can close. A person
      // without a row in this company has no role to act with.
      if (openingEntry.userId !== actorId && !['owner', 'manager'].includes(actorRole ?? '')) {
        return NextResponse.json({ error: 'You can only close your own shifts' }, { status: 403 })
      }

      // B8 (MEDIUM-5): an account that was disabled while the request was
      // waiting for the lock of the shift closes nothing, neither the tenant
      // user of the person nor the account behind it.
      if (!actorIsActive || !actorAccountIsActive) {
        return NextResponse.json({ error: 'This account is not active' }, { status: 403 })
      }

      // B8: the table bills that are still open on the branch of the shift.
      // Closing the shift while guests are still seated drops the money they
      // owe out of the day, so the close lists the bills and is refused
      // unless a manager or an owner who is not the cashier of the shift
      // confirms it. The confirmation is the close itself: the approver signs
      // in and closes the shift, the way every approval of this product is
      // the approver acting on the document.
      const [pending]=await db.select({id:posOfflineActions.id}).from(posOfflineActions).where(and(
        eq(posOfflineActions.tenantId,session.user.tenantId),eq(posOfflineActions.branchId,openingEntry.branchId),
        eq(posOfflineActions.posOpeningEntryId,id),eq(posOfflineActions.operation,'sale.create'),
        notInArray(posOfflineActions.state,['confirmed','resolved']))).limit(1)
      if(pending)return NextResponse.json({error:'Resolve offline payments first',code:'OFFLINE_MONEY_PENDING'},{status:409})
      const paymentAttempts = await db.select({
        attemptKey: posPaymentAttempts.attemptKey, amount: posPaymentAttempts.amount,
        currency: posPaymentAttempts.currency, state: posPaymentAttempts.state,
      }).from(posPaymentAttempts).where(and(
        eq(posPaymentAttempts.tenantId, session.user.tenantId), eq(posPaymentAttempts.branchId, openingEntry.branchId),
        sql`${posPaymentAttempts.terms}->>'posOpeningEntryId' = ${id}`,
        inArray(posPaymentAttempts.state, OPEN_PAYMENT_ATTEMPT_STATES),
      )).orderBy(posPaymentAttempts.createdAt, posPaymentAttempts.id)
      if (paymentAttempts.length) return NextResponse.json({
        error: 'POS_PAYMENT_ATTEMPTS_PENDING', code: 'POS_PAYMENT_ATTEMPTS_PENDING', paymentAttempts,
      }, { status: 409 })
      const [protectedPart] = await db.select({ id: restaurantBillParts.id }).from(restaurantBillParts)
        .where(and(eq(restaurantBillParts.tenantId, session.user.tenantId),
          eq(restaurantBillParts.branchId, openingEntry.branchId), isNotNull(restaurantBillParts.pendingAttemptKey),
          sql`coalesce(${restaurantBillParts.pendingAttempt}->'terms'->>'posOpeningEntryId' = ${id},
            ${restaurantBillParts.pendingAttempt}->>'actor' = ${openingEntry.userId})`)).limit(1)
      if (protectedPart) return NextResponse.json({ error: 'SPLIT_PENDING', code: 'SPLIT_PENDING' }, { status: 409 })
      const openBills = await loadOpenTableBills(db, session.user.tenantId, openingEntry.branchId, currency)
      const openBillsConfirmed = openBills.length === 0 || canConfirmOpenBills({
        // The role of the database, read a few lines above: a session that
        // was issued before the role was lowered never confirms a close.
        role: actorRole ?? '',
        shiftUserId: openingEntry.userId,
        actorUserId: actorId,
      })
      // The list the approver is shown, and the list the server reads under
      // the branch lock: they are the same list, and the answer of a refusal
      // always carries the list of the moment.
      const openBillsPayload = openBills.map((bill) => ({
        id: bill.id,
        orderNo: bill.orderNo,
        tableName: bill.tableName,
        total: bill.total,
        splitMode: bill.splitMode,
        splitVersion: bill.splitVersion,
        status: bill.status,
        createdAt: bill.createdAt,
      }))
      if (!openBillsConfirmed) {
        return NextResponse.json({
          error: 'This shift has open table bills. A manager or an owner other than the cashier of this shift must confirm the close.',
          code: 'OPEN_TABLE_BILLS',
          openBills: openBillsPayload,
        }, { status: 409 })
      }

      // B8 (MEDIUM-1): the confirmation of the approver is bound to the
      // shift that is closed and to the VERSION of the list of the bills the
      // approver read (fix round 3): the ids alone do not say that the
      // amount and the status of every bill are the ones that were shown. A
      // bill whose amount or whose status changed after the list was read is
      // a bill nobody confirmed.
      //
      // The list is compared under the branch lock, so a bill that appeared
      // after the list was read is a bill nobody confirmed: the close is
      // refused and the list of the moment is handed back for a new
      // confirmation.
      if (openBills.length > 0) {
        const confirmation = openBillsConfirmation ?? null
        const confirmedIds = new Set(confirmation?.billIds ?? [])
        // The version is recomputed HERE, under the branch lock, from the
        // list that was read under the same lock: the confirmation is
        // compared with the list of the moment, never with a list that was
        // read before the lock was taken.
        const currentVersion = openBillsVersion(openBills)
        const listMatches =
          !!confirmation &&
          confirmation.shiftId === id &&
          confirmation.listVersion === currentVersion &&
          confirmedIds.size === openBills.length &&
          openBills.every((bill) => confirmedIds.has(bill.id))

        if (!listMatches) {
          return NextResponse.json({
            error: 'The open table bills of this shift changed. Read them again and confirm the close.',
            code: 'OPEN_TABLE_BILLS_CHANGED',
            openBills: openBillsPayload,
          }, { status: 409 })
        }
      }

      // Load opening balances in exact decimal text (summing duplicate rows of the same method);
      // shifts with no opening balances reconcile cash alone with opening 0.
      const {
        methods: openingPaymentMethods,
        numberMap: openingBalanceMap,
      } = resolveShiftOpeningBalances(openingEntry.balances, currency)

      // Validate actual amounts: reject duplicates, unsafe minor units / non-round-tripping floats,
      // and inputs with more decimals than the currency.
      const actualAmountsTextMap: Record<string, string> = {}
      const closingPaymentMethods: PaymentMethod[] = []

      for (const item of actualAmounts) {
        const method = item.paymentMethod as PaymentMethod
        if (method) {
          if (method in actualAmountsTextMap) {
            return NextResponse.json({
              error: `Duplicate payment method in actualAmounts: ${method}`,
            }, { status: 400 })
          }

          const rawAmountText = toAmountText(item.amount)
          const numericAmount = Number(rawAmountText)
          let minorUnits: bigint
          try {
            minorUnits = toMinor(rawAmountText, currency)
          } catch {
            return NextResponse.json({
              error: `Actual amount for ${method} is not valid for ${currency}`,
            }, { status: 400 })
          }

          let roundTripsExactly = false
          try {
            roundTripsExactly =
              Number.isFinite(numericAmount) &&
              compareMoneyExact(rawAmountText, numericAmount) === 0
          } catch {
            roundTripsExactly = false
          }

          if (
            minorUnits < BigInt(0) ||
            minorUnits > BigInt(Number.MAX_SAFE_INTEGER) ||
            !roundTripsExactly
          ) {
            return NextResponse.json({
              error: `Actual amount for ${method} exceeds safe exact precision for ${currency}`,
            }, { status: 400 })
          }

          const parsedAmount = parseMoneyInput(rawAmountText, currency)
          if (!parsedAmount.ok) {
            return NextResponse.json({
              error: `Actual amount for ${method} is not valid for ${currency}: ${parsedAmount.reason}`,
            }, { status: 400 })
          }
          actualAmountsTextMap[method] = parsedAmount.value
          closingPaymentMethods.push(method)
        }
      }

      // The drawer of the shift (station 3.4, decision D3): the engine of the
      // shift, fed the same way as the close of the shift feeds it. The return
      // path reads the drawer through the same module, so the figure the shift
      // is closed with and the figure a cash refund is checked against can
      // never drift.
      const drawerEntry = await loadShiftDrawerEntry(db, session.user.tenantId, id)
      if (!drawerEntry) {
        return NextResponse.json({
          error: 'Opening entry not found or already closed'
        }, { status: 404 })
      }

      const shiftResult = await computeShiftDrawerSummary({
        db,
        tenantId: session.user.tenantId,
        entry: drawerEntry,
        currency,
      })

      // Station 3.4 (decision D1): the methods the shift reconciles are the
      // methods it was opened with and the methods it was actually paid with.
      // A card or a KNET terminal that starts the shift at zero has no
      // opening balance, but the money it took is money the shift has to
      // give back at the close. The cash drawer reconciles when the shift
      // holds cash or took cash.
      const reconciledPaymentMethods = resolveReconciledMethods(
        openingPaymentMethods,
        activeShiftMethods(shiftResult.methodTotals),
      ) as PaymentMethod[]

      // Check for missing payment methods
      const missingMethods = reconciledPaymentMethods.filter(method => !closingPaymentMethods.includes(method))
      if (missingMethods.length > 0) {
        return NextResponse.json({
          error: `Missing actual amounts for payment methods: ${missingMethods.join(', ')}`,
          missingMethods: missingMethods.map(method => ({
            paymentMethod: method,
            label: getPaymentMethodLabel(method as PaymentMethod),
          })),
        }, { status: 400 })
      }

      const salesByPaymentMethod = Object.fromEntries(
        Object.entries(shiftResult.methodTotals).map(([method, data]) => [
          method,
          {
            totalSales: Number(data.sales),
            totalReturns: Number(data.returns),
            netSales: Number(data.netSales),
            transactionCount: data.transactionCount,
          },
        ])
      ) as Record<PaymentMethod, {
        totalSales: number
        totalReturns: number
        netSales: number
        transactionCount: number
      }>

      const totalSales = Number(shiftResult.totalSales)
      const totalReturns = Number(shiftResult.totalReturns)
      const netSales = Number(shiftResult.netSales)
      const totalTransactions = shiftResult.transactionCount

      // Station 5.2: the service of the shift, read once per invoice from the
      // stored header. A linked return reverses service in the same shift.
      const [serviceTotals] = await db.select({
        gross: sql<string>`COALESCE(SUM(CASE WHEN ${sales.isReturn} = false THEN CAST(${sales.serviceAmount} AS numeric) ELSE 0 END), 0)`,
        reversed: sql<string>`COALESCE(SUM(CASE WHEN ${sales.isReturn} = true THEN CAST(${sales.serviceAmount} AS numeric) ELSE 0 END), 0)`,
      }).from(sales).where(and(
        eq(sales.tenantId, session.user.tenantId),
        eq(sales.branchId, openingEntry.branchId),
        eq(sales.posOpeningEntryId, id),
        ne(sales.status, 'void'),
      ))
      const serviceGrossText = roundMoney(serviceTotals?.gross ?? '0', currency)
      const serviceReversedText = roundMoney(serviceTotals?.reversed ?? '0', currency)
      const serviceGross = Number(serviceGrossText)
      const serviceReversed = Number(serviceReversedText)
      const serviceNet = Number(subMoney(serviceGrossText, serviceReversedText, currency))

      // Calculate expected amounts and variances for opening payment methods
      const zeroText = roundMoney('0', currency)
      const reconciliationValues = reconciledPaymentMethods.map(method => {
        const openingText = shiftResult.openingByMethod[method] ?? zeroText
        const expectedText = shiftResult.expectedByMethod[method] ?? openingText
        const actualText = actualAmountsTextMap[method] ?? zeroText

        return {
          tenantId: session.user.tenantId,
          closingEntryId: '', // Will be set after closing entry is created
          paymentMethod: method,
          openingAmount: toDbAmount(openingText, currency, { integerDigits: 13 }),
          expectedAmount: toDbAmount(expectedText, currency, { integerDigits: 13 }),
          actualAmount: toDbAmount(actualText, currency, { integerDigits: 13 }),
        }
      })

      // Calculate total variance
      const totalVarianceStr = sumMoney(
        reconciliationValues.map((item) => subMoney(item.actualAmount, item.expectedAmount, currency)),
        currency,
      )
      const totalVariance = Number(totalVarianceStr)

      // The close may have waited for a writer holding the shift lock. Take the
      // cutoff after that wait and keep database precision for the stored times.
      const { rows: [clock] } = await db.execute<{ wall_time: string }>(
        sql`select to_char(statement_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') as wall_time`,
      )
      const closeTimestamp = sql`${clock.wall_time}::timestamp`

      // Generate the closing entry number (station 1.9, K5): the number comes from the
      // counter of the day, not from the rows the session can see.
      // (no nested db.transaction(): nested transactions reset SET LOCAL RLS context on commit).
      const entryNumber = await nextDailyCounterNumber(db, session.user.tenantId, 'CLOSE', new Date(`${clock.wall_time}Z`))

      // Station 1.9, K6: the closing lands in the branch of the shift it
      // closes, so that branch has to be inside the scope of the person.
      requireBranchAccess(scopeOf(session), openingEntry.branchId)

      // Create closing entry
      const [closingEntry] = await db.insert(posClosingEntries).values(posClosingEntryInsert({
        tenantId: session.user.tenantId,
        entryNumber,
        openingEntryId: id,
        posProfileId: openingEntry.posProfileId,
        // Station 1.8: the closing carries the branch of the shift it closes.
        branchId: openingEntry.branchId,
        userId: session.user.id,
        openingTime: openingEntry.openingTime,
        closingTime: closeTimestamp,
        totalSales: toDbAmount(shiftResult.totalSales, currency, { integerDigits: 13 }),
        totalReturns: toDbAmount(shiftResult.totalReturns, currency, { integerDigits: 13 }),
        netSales: toDbAmount(shiftResult.netSales, currency, { integerDigits: 13 }),
        totalTransactions,
        status: 'submitted', // Use submitted instead of draft for completed closures
        submittedAt: closeTimestamp,
        submittedBy: session.user.id,
        notes: notes || null,
      })).returning()

      // B8: the audit trail of a close that a manager confirmed with open
      // table bills: who approved it and when, and which bills were open.
      if (openBills.length > 0) {
        await logActivityTx(db, {
          tenantId: session.user.tenantId,
          userId: session.user.id,
          action: 'approve',
          entityType: 'pos_shift_close',
          entityId: closingEntry.id,
          entityName: entryNumber,
          description: `Shift ${entryNumber} was closed with ${openBills.length} open table bill(s), confirmed by a manager`,
          metadata: {
            approverUserId: actorId,
            // The role the approver has NOW, as it was read inside the
            // transaction of the close, not the one of the session.
            approverRole: actorRole,
            approvedAt: closingEntry.closingTime.toISOString(),
            openingEntryId: id,
            openBillIds: openBills.map((bill) => bill.id),
            openBillNumbers: openBills.map((bill) => bill.orderNo),
          },
        })
      }

      // Update reconciliation values with closing entry ID
      const finalReconciliationValues = reconciliationValues.map(item => ({
        ...item,
        closingEntryId: closingEntry.id,
      }))

      // Insert reconciliation records
      if (finalReconciliationValues.length > 0) {
        await db.insert(posClosingReconciliation).values(finalReconciliationValues)
      }

      // Post cash over/short to GL if there's a variance
      if (!isZeroMoney(totalVarianceStr, currency)) {
        const absVarianceStr = absMoney(totalVarianceStr, currency)
        const { timezone } = await getTenantPresentationSettings(db, session.user.tenantId)
        const postingDate = new Intl.DateTimeFormat('en-CA', {
          timeZone: resolveTimeZone({ tenantTimeZone: timezone }),
          year: 'numeric', month: '2-digit', day: '2-digit',
        }).format(closingEntry.closingTime)
        await postPosShiftVarianceToGL(db, session.user.tenantId, {
          closingEntryId: closingEntry.id,
          postingDate,
          totalVariance,
          notes: `POS shift ${entryNumber}: cash ${totalVariance > 0 ? 'overage' : 'shortage'} of ${absVarianceStr}`,
        })
      }

      // Update opening entry status with optimistic locking
      const updateResult = await db.update(posOpeningEntries)
        .set({ 
          status: 'closed',
        })
        .where(and(
          eq(posOpeningEntries.id, id),
          eq(posOpeningEntries.status, 'open') // Optimistic lock: ensure it's still open
        ))
        .returning({ updatedId: posOpeningEntries.id })

      if (updateResult.length === 0) {
        throw new Error('Shift was modified concurrently. Please refresh and try again.')
      }

      // Fetch complete closing entry with reconciliation
      const completeClosing = await db.query.posClosingEntries.findFirst({
        where: and(eq(posClosingEntries.id, closingEntry.id), eq(posClosingEntries.tenantId, session.user.tenantId)),
        with: {
          openingEntry: {
            with: {
              balances: true,
              sales: {
                with: {
                  payments: true,
                },
              },
            },
          },
          posProfile: true,
          user: { columns: { id: true, fullName: true, email: true, role: true } },
          reconciliation: true,
        },
      })

      // Calculate variances for response. The difference is exact: the counted cash
      // and the expected cash are compared at the currency's decimals, not as floats.
      const reconciliationWithVariance = completeClosing?.reconciliation.map(rec => {
        const openingAmount = roundMoney(toAmountText(rec.openingAmount), currency)
        const expectedAmount = roundMoney(toAmountText(rec.expectedAmount), currency)
        const actualAmount = roundMoney(toAmountText(rec.actualAmount), currency)
        const diff = Number(subMoney(actualAmount, expectedAmount, currency))
        return {
          ...rec,
          openingAmount,
          expectedAmount,
          actualAmount,
          difference: diff,
          variance: diff,
        }
      })

      logAndBroadcast(session.user.tenantId, 'pos-shift', 'updated', id, { branchIds: [openingEntry.branchId] })
      logAndBroadcast(session.user.tenantId, 'pos-closing', 'created', closingEntry.id, { branchIds: [closingEntry.branchId] })

      return NextResponse.json({
        success: true,
        closingEntry: completeClosing,
        reconciliation: reconciliationWithVariance,
        summary: {
          ...await restaurantVoidSummary(db,session.user.tenantId,currency,{openingId:id,actor:openingEntry.userId,
            branchId:openingEntry.branchId,closingId:closingEntry.id}),
          totalSales,
          totalReturns,
          netSales,
          totalTransactions,
          totalVariance,
          serviceGross,
          serviceReversed,
          serviceNet,
        },
        paymentMethodBreakdown: {
          openingBalances: openingBalanceMap,
          salesByMethod: salesByPaymentMethod,
          expectedAmounts: finalReconciliationValues.reduce((acc, item) => {
            acc[item.paymentMethod] = Number(roundMoney(item.expectedAmount, currency))
            return acc
          }, {} as Record<string, number>),
          varianceByMethod: finalReconciliationValues.reduce((acc, item) => {
            acc[item.paymentMethod] = Number(subMoney(item.actualAmount, item.expectedAmount, currency))
            return acc
          }, {} as Record<string, number>),
          totalVariance,
        },
      })
    })
  } catch (error) {
    // Station 1.9: a branch outside the scope of the person is a 403, not a
    // server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/pos-opening-entries/[id]/close', error)
    const message = error instanceof Error ? error.message : 'Unknown error'
    return NextResponse.json({ 
      error: `Failed to close shift: ${message}`,
      code: error instanceof Error && error.message.includes('concurrently') ? 'CONCURRENT_MODIFICATION' : 'UNKNOWN_ERROR'
    }, { status: 500 })
  }
}
