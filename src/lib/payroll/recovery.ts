import 'server-only'
import { NextResponse } from 'next/server'
import { and, asc, eq, inArray, isNotNull, isNull } from 'drizzle-orm'
import { advanceRecoveryRecords, employeeAdvances } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { AbortWrite } from '@/lib/idempotency/server'
import { fromMinor, toDbAmount, toMinor, type CurrencyCode } from '@/lib/money'

// The salon payroll advance recoveries (032 T026).
//
// Every deduction of a salary slip against a salary-deduction advance is
// recorded once as a marked recovery row and moves the advance balance under
// the same transaction. Cancelling a run reverses those recoveries by delta
// against the locked current balance, keeping the original row and any later
// recovery intact. Nothing here ever touches a float.

export interface ExpectedAdvanceRecovery {
  advanceId: string
  amount: string
}

export interface SlipAdvanceRecoveryInput {
  slipId: string
  userId: string
  employeeProfileId: string
  expectedRecoveries: readonly ExpectedAdvanceRecovery[]
}

export interface AppliedAdvanceRecovery {
  recoveryId: string
  advanceId: string
  slipId: string
  amount: string
  balanceAfter: string
  status: 'partially_recovered' | 'fully_recovered'
}

export interface ReversedAdvanceRecovery {
  recoveryId: string
  advanceId: string
  slipId: string
  amount: string
  balanceAfter: string
  status: 'disbursed' | 'partially_recovered' | 'fully_recovered'
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MONEY_PATTERN = /^\d+(?:\.\d{1,3})?$/

const dbAmount11 = (value: string, currency: CurrencyCode): string =>
  toDbAmount(value, currency, { integerDigits: 11 })

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function reviewChangedAbort(): AbortWrite {
  return new AbortWrite(
    NextResponse.json(
      { error: 'Payroll review changed; refresh and retry', code: 'PAYROLL_REVIEW_CHANGED' },
      { status: 409 },
    ),
  )
}

function advanceReversalInvalidAbort(): AbortWrite {
  return new AbortWrite(
    NextResponse.json(
      { error: 'Advance recovery reversal is invalid', code: 'ADVANCE_RECOVERY_REVERSAL_INVALID' },
      { status: 409 },
    ),
  )
}

function isPositiveMoneyString(value: unknown): value is string {
  if (typeof value !== 'string' || !MONEY_PATTERN.test(value)) return false
  const [whole, fraction = ''] = value.split('.')
  return BigInt(whole) * BigInt(1000) + BigInt(fraction.padEnd(3, '0')) > BigInt(0)
}

function isPgConflict(error: unknown): boolean {
  let candidate: unknown = error
  for (let depth = 0; depth < 8; depth += 1) {
    if (!candidate || typeof candidate !== 'object') break
    const level = candidate as { code?: unknown; cause?: unknown }
    if (level.code === '23505' || level.code === '23514' || level.code === '23503') {
      return true
    }
    candidate = level.cause
  }
  return false
}

/**
 * Reads the expected advance recoveries of a stored payroll review evidence,
 * failing closed when the shape is missing or malformed.
 */
export function expectedAdvanceRecoveriesFromEvidence(
  evidence: unknown,
): ExpectedAdvanceRecovery[] {
  if (!isPlainRecord(evidence) || !Array.isArray(evidence.advances)) {
    throw reviewChangedAbort()
  }
  const seen = new Set<string>()
  const recoveries: ExpectedAdvanceRecovery[] = []
  for (const raw of evidence.advances) {
    if (!isPlainRecord(raw)) throw reviewChangedAbort()
    const { id, amount } = raw
    if (typeof id !== 'string' || !UUID_PATTERN.test(id)) throw reviewChangedAbort()
    if (!isPositiveMoneyString(amount)) throw reviewChangedAbort()
    const advanceId = id.toLowerCase()
    if (seen.has(advanceId)) throw reviewChangedAbort()
    seen.add(advanceId)
    recoveries.push({ advanceId, amount })
  }
  recoveries.sort((left, right) =>
    left.advanceId < right.advanceId ? -1 : left.advanceId > right.advanceId ? 1 : 0,
  )
  return recoveries
}

/**
 * Applies the reviewed advance recoveries of every slip in one transaction.
 */
export async function applySalonAdvanceRecoveries(
  tx: TenantDb,
  input: {
    tenantId: string
    currency: CurrencyCode
    appliedAt: Date
    slips: readonly SlipAdvanceRecoveryInput[]
  },
): Promise<AppliedAdvanceRecovery[]> {
  const { tenantId, currency } = input

  const orderedSlips = input.slips
  const seenPairs = new Set<string>()
  const seenAdvances = new Set<string>()
  const advanceIds = new Set<string>()
  for (const slip of orderedSlips) {
    for (const expected of slip.expectedRecoveries) {
      if (typeof expected.advanceId !== 'string' || !UUID_PATTERN.test(expected.advanceId)) {
        throw reviewChangedAbort()
      }
      if (!isPositiveMoneyString(expected.amount)) throw reviewChangedAbort()
      const advanceId = expected.advanceId.toLowerCase()
      const pairKey = `${advanceId}\u0000${slip.slipId.toLowerCase()}`
      if (seenPairs.has(pairKey) || seenAdvances.has(advanceId)) throw reviewChangedAbort()
      seenPairs.add(pairKey)
      seenAdvances.add(advanceId)
      advanceIds.add(advanceId)
    }
  }

  if (advanceIds.size === 0) return []

  const lockedAdvances = await tx
    .select({
      id: employeeAdvances.id,
      tenantId: employeeAdvances.tenantId,
      userId: employeeAdvances.userId,
      employeeProfileId: employeeAdvances.employeeProfileId,
      recoveryMethod: employeeAdvances.recoveryMethod,
      status: employeeAdvances.status,
      balanceAmount: employeeAdvances.balanceAmount,
      recoveredAmount: employeeAdvances.recoveredAmount,
      recoveryAmountPerInstallment: employeeAdvances.recoveryAmountPerInstallment,
    })
    .from(employeeAdvances)
    .where(and(
      eq(employeeAdvances.tenantId, tenantId),
      inArray(employeeAdvances.id, [...advanceIds].sort()),
    ))
    .orderBy(asc(employeeAdvances.id))
    .for('update')

  const advancesById = new Map(lockedAdvances.map((advance) => [advance.id, advance]))
  const applied: AppliedAdvanceRecovery[] = []

  for (const slip of orderedSlips) {
    for (const expected of slip.expectedRecoveries) {
      const advanceId = expected.advanceId.toLowerCase()
      const advance = advancesById.get(advanceId)
      if (
        !advance ||
        advance.tenantId !== tenantId ||
        advance.userId !== slip.userId ||
        advance.employeeProfileId !== slip.employeeProfileId ||
        advance.recoveryMethod !== 'salary_deduction' ||
        (advance.status !== 'disbursed' && advance.status !== 'partially_recovered')
      ) {
        throw reviewChangedAbort()
      }

      const balanceMinor = toMinor(advance.balanceAmount ?? '0', currency)
      if (balanceMinor <= BigInt(0)) throw reviewChangedAbort()

      let deductMinor: bigint
      if (advance.recoveryAmountPerInstallment === null) {
        deductMinor = balanceMinor
      } else {
        const installmentMinor = toMinor(advance.recoveryAmountPerInstallment, currency)
        if (installmentMinor <= BigInt(0)) throw reviewChangedAbort()
        deductMinor = installmentMinor < balanceMinor ? installmentMinor : balanceMinor
      }

      const expectedMinor = toMinor(expected.amount, currency)
      if (expectedMinor !== deductMinor) throw reviewChangedAbort()

      const newRecoveredMinor = toMinor(advance.recoveredAmount ?? '0', currency) + deductMinor
      const newBalanceMinor = balanceMinor - deductMinor
      if (newBalanceMinor < BigInt(0)) throw reviewChangedAbort()
      const nextStatus: 'partially_recovered' | 'fully_recovered' =
        newBalanceMinor === BigInt(0) ? 'fully_recovered' : 'partially_recovered'
      const amountDb = dbAmount11(fromMinor(deductMinor, currency), currency)
      const balanceAfterDb = dbAmount11(fromMinor(newBalanceMinor, currency), currency)

      let recoveryId = ''
      try {
        const row = await tx.transaction(async (sp) => {
          const inserted = await sp
            .insert(advanceRecoveryRecords)
            .values({
              tenantId,
              advanceId,
              salarySlipId: slip.slipId,
              userId: slip.userId,
              amount: amountDb,
              balanceAfter: balanceAfterDb,
              appliedAt: input.appliedAt,
              reversedAt: null,
              reversedBy: null,
            })
            .returning({ id: advanceRecoveryRecords.id })
          const insertedRow = inserted[0]
          if (!insertedRow) throw reviewChangedAbort()
          return insertedRow
        })
        recoveryId = row.id
      } catch (error) {
        if (error instanceof AbortWrite) throw error
        if (isPgConflict(error)) throw reviewChangedAbort()
        throw error
      }

      await tx
        .update(employeeAdvances)
        .set({
          recoveredAmount: dbAmount11(fromMinor(newRecoveredMinor, currency), currency),
          balanceAmount: balanceAfterDb,
          status: nextStatus,
          updatedAt: input.appliedAt,
        })
        .where(and(
          eq(employeeAdvances.tenantId, tenantId),
          eq(employeeAdvances.id, advanceId),
        ))

      applied.push({
        recoveryId,
        advanceId,
        slipId: slip.slipId,
        amount: amountDb,
        balanceAfter: balanceAfterDb,
        status: nextStatus,
      })
    }
  }

  return applied
}

/**
 * Reverses the live marked advance recoveries of the cancelled slips by delta,
 * retaining any later recovery and the original recovery row.
 */
export async function reverseSalonAdvanceRecoveries(
  tx: TenantDb,
  input: {
    tenantId: string
    actorId: string
    currency: CurrencyCode
    slipIds: readonly string[]
    reversedAt: Date
  },
): Promise<ReversedAdvanceRecovery[]> {
  const { tenantId, currency } = input
  const slipIds = Array.from(new Set(input.slipIds)).sort()
  if (slipIds.length === 0) return []

  const liveAdvanceRows = await tx
    .selectDistinct({ advanceId: advanceRecoveryRecords.advanceId })
    .from(advanceRecoveryRecords)
    .where(and(
      eq(advanceRecoveryRecords.tenantId, tenantId),
      inArray(advanceRecoveryRecords.salarySlipId, slipIds),
      isNotNull(advanceRecoveryRecords.appliedAt),
      isNull(advanceRecoveryRecords.reversedAt),
    ))
  if (liveAdvanceRows.length === 0) return []

  const advanceIds = Array.from(new Set(liveAdvanceRows.map((row) => row.advanceId))).sort()
  const lockedAdvances = await tx
    .select({
      id: employeeAdvances.id,
      status: employeeAdvances.status,
      recoveredAmount: employeeAdvances.recoveredAmount,
      balanceAmount: employeeAdvances.balanceAmount,
    })
    .from(employeeAdvances)
    .where(and(
      eq(employeeAdvances.tenantId, tenantId),
      inArray(employeeAdvances.id, advanceIds),
    ))
    .orderBy(asc(employeeAdvances.id))
    .for('update')

  const recoveryRows = await tx
    .select({
      id: advanceRecoveryRecords.id,
      advanceId: advanceRecoveryRecords.advanceId,
      salarySlipId: advanceRecoveryRecords.salarySlipId,
      amount: advanceRecoveryRecords.amount,
    })
    .from(advanceRecoveryRecords)
    .where(and(
      eq(advanceRecoveryRecords.tenantId, tenantId),
      inArray(advanceRecoveryRecords.salarySlipId, slipIds),
      isNotNull(advanceRecoveryRecords.appliedAt),
      isNull(advanceRecoveryRecords.reversedAt),
    ))
    .orderBy(asc(advanceRecoveryRecords.advanceId), asc(advanceRecoveryRecords.id))
    .for('update')

  if (recoveryRows.length === 0) return []

  const states = new Map<string, {
    recoveredMinor: bigint
    balanceMinor: bigint
    status: string
  }>()
  for (const advance of lockedAdvances) {
    states.set(advance.id, {
      recoveredMinor: toMinor(advance.recoveredAmount ?? '0', currency),
      balanceMinor: toMinor(advance.balanceAmount ?? '0', currency),
      status: advance.status,
    })
  }

  const reversed: ReversedAdvanceRecovery[] = []
  for (const row of recoveryRows) {
    const state = states.get(row.advanceId)
    if (!state || state.status === 'cancelled') throw advanceReversalInvalidAbort()

    const deltaMinor = toMinor(row.amount, currency)
    if (deltaMinor <= BigInt(0)) throw advanceReversalInvalidAbort()

    const newRecoveredMinor = state.recoveredMinor - deltaMinor
    if (newRecoveredMinor < BigInt(0)) throw advanceReversalInvalidAbort()
    const newBalanceMinor = state.balanceMinor + deltaMinor

    const updatedRows = await tx
      .update(advanceRecoveryRecords)
      .set({ reversedAt: input.reversedAt, reversedBy: input.actorId })
      .where(and(
        eq(advanceRecoveryRecords.tenantId, tenantId),
        eq(advanceRecoveryRecords.id, row.id),
        isNull(advanceRecoveryRecords.reversedAt),
      ))
      .returning({ id: advanceRecoveryRecords.id })
    if (updatedRows.length !== 1) throw advanceReversalInvalidAbort()

    const nextStatus: 'disbursed' | 'partially_recovered' | 'fully_recovered' =
      newBalanceMinor === BigInt(0)
        ? 'fully_recovered'
        : newRecoveredMinor > BigInt(0)
          ? 'partially_recovered'
          : 'disbursed'

    const amountDb = dbAmount11(fromMinor(deltaMinor, currency), currency)
    const balanceAfterDb = dbAmount11(fromMinor(newBalanceMinor, currency), currency)
    await tx
      .update(employeeAdvances)
      .set({
        recoveredAmount: dbAmount11(fromMinor(newRecoveredMinor, currency), currency),
        balanceAmount: balanceAfterDb,
        status: nextStatus,
        updatedAt: input.reversedAt,
      })
      .where(and(
        eq(employeeAdvances.tenantId, tenantId),
        eq(employeeAdvances.id, row.advanceId),
      ))

    state.recoveredMinor = newRecoveredMinor
    state.balanceMinor = newBalanceMinor
    state.status = nextStatus

    reversed.push({
      recoveryId: row.id,
      advanceId: row.advanceId,
      slipId: row.salarySlipId,
      amount: amountDb,
      balanceAfter: balanceAfterDb,
      status: nextStatus,
    })
  }

  return reversed
}

/**
 * True when the advance still carries any unreversed recovery record — marked
 * or legacy — so it cannot be cancelled while live payroll recoveries exist.
 */
export async function hasLiveAdvanceRecoveries(
  tx: TenantDb,
  tenantId: string,
  advanceId: string,
): Promise<boolean> {
  const rows = await tx
    .select({ id: advanceRecoveryRecords.id })
    .from(advanceRecoveryRecords)
    .where(and(
      eq(advanceRecoveryRecords.tenantId, tenantId),
      eq(advanceRecoveryRecords.advanceId, advanceId),
      isNull(advanceRecoveryRecords.reversedAt),
    ))
    .limit(1)
  return rows.length > 0
}
