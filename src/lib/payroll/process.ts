import 'server-only'
import { NextResponse } from 'next/server'
import { and, asc, eq, inArray } from 'drizzle-orm'
import {
  accountingSettings,
  accountTenants,
  employeeProfiles,
  payrollRuns,
  salarySlipComponents,
  salarySlips,
  tenants,
  users,
} from '@/lib/db/schema'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { AbortWrite } from '@/lib/idempotency/server'
import type { Identity } from '@/lib/attendance/access'
import { calendar } from '@/lib/attendance/clock'
import { sampleOperationClock } from '@/lib/commissions/posting-rules'
import {
  requireFreshPayrollAuthorityWithScope,
  runSalonPayrollRunMutation,
  runSalonPayrollRunMutationInTx,
  runSalonSlipMutation,
  runSalonSlipMutationInTx,
  type SalonPayrollMutationResult,
} from '@/lib/payroll/transaction'
import type { BranchScope } from '@/lib/branches/scope'
import {
  extractStoredConfirmations,
  finalizeSalonSlip,
  loadSalonSlipInputs,
  revisionRefsOf,
  type LoadedSalonSlipInputs,
  type PreparedSalonSlip,
  type SalonSlipConfirmation,
  type SalonSlipPreparationInput,
} from '@/lib/payroll/draft'
import {
  classifyPeriodSliceDetailed,
  readLockedPeriodSlice,
} from '@/lib/payroll/period'
import {
  allocateSalonCommissionStatements,
  expectedCommissionEditionsFromEvidence,
  lockCommissionStreams,
  releaseSalonStatementAllocations,
  selectSalonCommissionStatements,
} from '@/lib/payroll/statements'
import {
  applySalonAdvanceRecoveries,
  expectedAdvanceRecoveriesFromEvidence,
  reverseSalonAdvanceRecoveries,
} from '@/lib/payroll/recovery'
import {
  PayrollAccountingError,
  postSalonPayrollRun,
  reverseSalonPayrollRunPosting,
  type SalonPayrollPostingLineInput,
  type SalonPayrollPostingOutcome,
  type SalonPayrollPostingSlipInput,
} from '@/lib/accounting/salon-payroll'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import {
  isSupportedCurrency,
  toMinor,
  type CurrencyCode,
} from '@/lib/money'

// The salon payroll process and cancel operations (033 T056-T059 / 032 T028-T029).
//
// Both the bulk run routes and the single-member salary slip routes delegate to
// the same executor, so a one-member run moves through the exact same locks,
// drift checks, allocations, recoveries, accounting and audit as a bulk run.
// The executor assumes the caller's transaction already holds the payroll
// period barrier, the legacy cutover lock and the row locks of the run and its
// slips.

type SalarySlipRow = typeof salarySlips.$inferSelect
type PayrollRunRow = typeof payrollRuns.$inferSelect

interface PreparedRunSlip {
  slip: SalarySlipRow
  input: SalonSlipPreparationInput
  loaded: LoadedSalonSlipInputs
  prepared: PreparedSalonSlip
}

interface ExecuteRunContext {
  tenantId: string
  actorId: string
  actor: Identity
  runId: string
  payload: { reviewVersion: number }
  audit: (details: { version: number; reason: string }) => Promise<void>
}

interface ExecuteCancelContext {
  tenantId: string
  actorId: string
  actor: Identity
  runId: string
  payload: { reviewVersion: number; cancellationReason: string }
  audit: (details: { version: number; reason: string }) => Promise<void>
}

export interface PayrollBroadcastIds {
  runId: string
  slipIds: string[]
  advanceIds: string[]
  glTouched: boolean
}

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function abortResponse(
  status: number,
  code: string,
  message: string,
): AbortWrite {
  return new AbortWrite(
    NextResponse.json({ error: message, code }, { status }),
  )
}

async function abortReviewChanged(
  tx: TenantDb,
  session: TenantSessionContext,
  actor: Identity,
): Promise<never> {
  await requireFreshPayrollAuthorityWithScope(tx, session, actor)
  throw abortResponse(409, 'PAYROLL_REVIEW_CHANGED', 'Payroll review changed; refresh and retry')
}

function safeTimeZone(value: string | null | undefined): string {
  if (typeof value !== 'string' || value.trim() === '') return 'UTC'
  const zone = value.trim()
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: zone })
    return zone
  } catch {
    return 'UTC'
  }
}

function minorOrNull(value: string, currency: CurrencyCode): bigint | null {
  try {
    return toMinor(value, currency)
  } catch {
    return null
  }
}

async function readLockedSalonTenant(tx: TenantDb, tenantId: string) {
  const [tenant] = await tx
    .select({
      id: tenants.id,
      name: tenants.name,
      status: tenants.status,
      businessType: tenants.businessType,
      timezone: tenants.timezone,
    })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .for('share')
    .limit(1)
  if (!tenant || tenant.status !== 'active' || tenant.businessType !== 'salon') {
    throw new AbortWrite(NextResponse.json({ error: 'Forbidden' }, { status: 403 }))
  }
  return tenant
}

async function loadLockedRun(
  tx: TenantDb,
  tenantId: string,
  runId: string,
): Promise<PayrollRunRow> {
  const [run] = await tx
    .select()
    .from(payrollRuns)
    .where(and(eq(payrollRuns.tenantId, tenantId), eq(payrollRuns.id, runId)))
    .limit(1)
  if (!run) {
    throw new AbortWrite(NextResponse.json({ error: 'Payroll run not found' }, { status: 404 }))
  }
  return run
}

async function loadLockedRunSlips(
  tx: TenantDb,
  tenantId: string,
  runId: string,
): Promise<SalarySlipRow[]> {
  return tx
    .select()
    .from(salarySlips)
    .where(and(eq(salarySlips.tenantId, tenantId), eq(salarySlips.payrollRunId, runId)))
    .orderBy(asc(salarySlips.id))
}

function compareSlipComponents(
  left: { sortOrder: number; componentId: string | null },
  right: { sortOrder: number; componentId: string | null },
): number {
  if (left.sortOrder !== right.sortOrder) return left.sortOrder - right.sortOrder
  const leftId = left.componentId ?? ''
  const rightId = right.componentId ?? ''
  return leftId < rightId ? -1 : leftId > rightId ? 1 : 0
}

async function executeProcessRunInTx(
  tx: TenantDb,
  session: TenantSessionContext,
  ctx: ExecuteRunContext,
): Promise<{ response: NextResponse; postCommit: PayrollBroadcastIds }> {
  const { tenantId, actorId, actor } = ctx

  // 1. Lock and verify the stored company row.
  const storedTenant = await readLockedSalonTenant(tx, tenantId)

  // 2. Verify the run state and review version.
  const run = await loadLockedRun(tx, tenantId, ctx.runId)
  const runReviewVersion = run.reviewVersion
  if (runReviewVersion === null) {
    throw abortResponse(
      409,
      'SALON_PAYROLL_WORKFLOW_REQUIRED',
      'This payroll run requires the salon payroll workflow',
    )
  }
  if (run.status !== 'draft') {
    throw abortResponse(409, 'PAYROLL_RUN_NOT_DRAFT', 'Only draft payroll runs can be processed')
  }
  if (runReviewVersion !== ctx.payload.reviewVersion) {
    throw abortResponse(
      409,
      'PAYROLL_REVIEW_VERSION_MISMATCH',
      'The payroll run was reviewed by someone else; refresh and retry',
    )
  }

  // 3. Verify every slip is a reviewed draft.
  const slips = await loadLockedRunSlips(tx, tenantId, run.id)
  if (
    slips.length === 0 ||
    slips.some((slip) => slip.evidence === null || slip.status !== 'draft')
  ) {
    return abortReviewChanged(tx, session, actor)
  }

  // 4. Resolve the company currency.
  const currencyRaw = await getTenantCurrency(tx, tenantId)
  if (!isSupportedCurrency(currencyRaw)) {
    throw abortResponse(400, 'UNSUPPORTED_CURRENCY', `Unsupported payroll currency: ${currencyRaw}`)
  }
  const currency: CurrencyCode = currencyRaw

  // 5. Lock every employee profile in ascending identifier order.
  const runProfileIds = Array.from(
    new Set(slips.map((slip) => slip.employeeProfileId)),
  ).sort()
  await tx
    .select({ id: employeeProfiles.id })
    .from(employeeProfiles)
    .where(and(
      eq(employeeProfiles.tenantId, tenantId),
      inArray(employeeProfiles.id, runProfileIds),
    ))
    .orderBy(asc(employeeProfiles.id))
    .for('share')

  // 6. Phase 1: reload and lock every HR input of every slip.
  const slipsByProfileOrder = [...slips].sort((left, right) => {
    if (left.employeeProfileId < right.employeeProfileId) return -1
    if (left.employeeProfileId > right.employeeProfileId) return 1
    return left.id < right.id ? -1 : left.id > right.id ? 1 : 0
  })
  const loadedSlips: Array<{
    slip: SalarySlipRow
    input: SalonSlipPreparationInput
    loaded: LoadedSalonSlipInputs
  }> = []

  for (const slip of slipsByProfileOrder) {
    const profileRows = await tx
      .select({
        id: employeeProfiles.id,
        userId: employeeProfiles.userId,
        baseSalary: employeeProfiles.baseSalary,
        salaryFrequency: employeeProfiles.salaryFrequency,
        salaryStructureId: employeeProfiles.salaryStructureId,
        employmentStatus: employeeProfiles.employmentStatus,
        hireDate: employeeProfiles.hireDate,
        terminationDate: employeeProfiles.terminationDate,
        fullName: users.fullName,
        isActive: users.isActive,
        accountId: users.accountId,
      })
      .from(employeeProfiles)
      .innerJoin(users, and(
        eq(users.tenantId, tenantId),
        eq(users.id, employeeProfiles.userId),
      ))
      .where(and(
        eq(employeeProfiles.tenantId, tenantId),
        eq(employeeProfiles.id, slip.employeeProfileId),
      ))
      .for('share', { of: employeeProfiles })
      .limit(1)
    const profile = profileRows[0]
    const employedInRange =
      profile !== undefined &&
      (profile.hireDate === null || profile.hireDate <= slip.endDate) &&
      (profile.terminationDate === null || profile.terminationDate >= slip.startDate)
    const samePerson = profile !== undefined && profile.userId === slip.userId
    if (
      profile === undefined ||
      !samePerson ||
      !profile.isActive ||
      profile.employmentStatus !== 'active' ||
      !employedInRange ||
      profile.salaryFrequency !== 'monthly'
    ) {
      return abortReviewChanged(tx, session, actor)
    }

    // One local profile per user, one tenant user per account, one active membership.
    const duplicateProfiles = await tx
      .select({ id: employeeProfiles.id })
      .from(employeeProfiles)
      .where(and(
        eq(employeeProfiles.tenantId, tenantId),
        eq(employeeProfiles.userId, profile.userId),
      ))
      .limit(2)
    if (duplicateProfiles.length !== 1) return abortReviewChanged(tx, session, actor)
    if (profile.accountId !== null) {
      const accountRows = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(
          eq(users.tenantId, tenantId),
          eq(users.accountId, profile.accountId),
        ))
        .limit(2)
      if (accountRows.length !== 1) return abortReviewChanged(tx, session, actor)
      const memberships = await tx
        .select({ id: accountTenants.id })
        .from(accountTenants)
        .where(and(
          eq(accountTenants.tenantId, tenantId),
          eq(accountTenants.accountId, profile.accountId),
          eq(accountTenants.isActive, true),
        ))
        .limit(2)
      if (memberships.length !== 1) return abortReviewChanged(tx, session, actor)
    }

    const previousRefs = revisionRefsOf(slip.evidence)
    const slice = await readLockedPeriodSlice(tx, session, {
      from: slip.startDate,
      to: slip.endDate,
      userId: slip.userId,
      employeeProfileId: profile.id,
    }, previousRefs)

    const storedConfirmations = extractStoredConfirmations(slip.evidence)
    const activeRows = [...slice.rows, ...slice.unresolved].filter(
      (row) => !row.tombstone && row.disposition !== 'removed',
    )
    const activeRevisions = new Map(activeRows.map((row) => [row.id, row.revision]))
    const preClassified = classifyPeriodSliceDetailed(slice, [])
    const validated: SalonSlipConfirmation[] = []
    const seenFacts = new Set<string>()
    for (const confirmation of storedConfirmations) {
      const currentRevision = activeRevisions.get(confirmation.factId)
      if (
        currentRevision === undefined ||
        currentRevision !== confirmation.revision ||
        !preClassified.confirmableAbsenceIds.includes(confirmation.factId) ||
        seenFacts.has(confirmation.factId)
      ) {
        return abortReviewChanged(tx, session, actor)
      }
      seenFacts.add(confirmation.factId)
      validated.push({
        factId: confirmation.factId,
        revision: confirmation.revision,
        confirmedBy: confirmation.confirmedBy,
        confirmedAt: confirmation.confirmedAt,
      })
    }

    const calendarDays = Number(slip.endDate.slice(8, 10))
    const slipInput: SalonSlipPreparationInput = {
      tenantId,
      currency,
      companyName: storedTenant.name,
      payrollYear: slip.payrollYear,
      payrollMonth: slip.payrollMonth,
      startDate: slip.startDate,
      endDate: slip.endDate,
      calendarDays,
      profile: {
        id: profile.id,
        userId: profile.userId,
        baseSalary: profile.baseSalary,
        salaryFrequency: profile.salaryFrequency,
        salaryStructureId: profile.salaryStructureId,
        fullName: profile.fullName,
        accountId: profile.accountId,
      },
      previousRefs,
      confirmedAbsenceIds: validated.map((confirmation) => confirmation.factId),
      confirmations: validated,
      slice,
    }
    const loaded = await loadSalonSlipInputs(tx, session, slipInput)
    loadedSlips.push({ slip, input: slipInput, loaded })
  }

  // 7. Lock every commission stream once, after all HR locks.
  await lockCommissionStreams(tx, tenantId, loadedSlips.map((entry) => ({
    userId: entry.slip.userId,
    currency,
    periodStart: entry.slip.startDate,
  })))

  // 8. Phase 2: recompute every slip in memory and compare against the reviewed draft.
  const preparedEntries: PreparedRunSlip[] = []
  const totals = {
    gross: BigInt(0),
    deductions: BigInt(0),
    employer: BigInt(0),
    net: BigInt(0),
    commission: BigInt(0),
  }
  const HEADER_KEYS = [
    'baseSalary',
    'grossPay',
    'totalDeductions',
    'totalEmployerContributions',
    'netPay',
    'commissionAmount',
    'advanceDeduction',
  ] as const

  for (const entry of loadedSlips) {
    const { slip, input: slipInput, loaded } = entry
    const commissions = await selectSalonCommissionStatements(tx, {
      tenantId,
      userId: slip.userId,
      startDate: slip.startDate,
      endDate: slip.endDate,
      currency,
      lockMode: 'update',
    })
    const prepared = finalizeSalonSlip(loaded, slipInput, commissions)

    const storedEvidenceRaw = slip.evidence
    if (!isPlainRecord(storedEvidenceRaw)) {
      return abortReviewChanged(tx, session, actor)
    }
    const storedEvidence = storedEvidenceRaw
    if (
      typeof storedEvidence.sourceDigest !== 'string' ||
      storedEvidence.sourceDigest !== prepared.sourceDigest
    ) {
      return abortReviewChanged(tx, session, actor)
    }

    for (const key of HEADER_KEYS) {
      if (toMinor(prepared.dbHeader[key], currency) !== toMinor(slip[key] ?? '0', currency)) {
        return abortReviewChanged(tx, session, actor)
      }
    }

    const storedEditions = expectedCommissionEditionsFromEvidence(slip.evidence)
    const liveEditions = prepared.commissions.eligible
    const liveByPayout = new Map(
      liveEditions.map((edition) => [edition.payoutId.toLowerCase(), edition]),
    )
    if (
      liveByPayout.size !== liveEditions.length ||
      storedEditions.length !== liveEditions.length
    ) {
      return abortReviewChanged(tx, session, actor)
    }
    for (const expected of storedEditions) {
      const live = liveByPayout.get(expected.payoutId)
      if (!live) return abortReviewChanged(tx, session, actor)
      const liveApprovedDue = minorOrNull(live.approvedDue, 'KWD')
      const expectedApprovedDue = minorOrNull(expected.approvedDue, 'KWD')
      const livePayableDb = minorOrNull(live.payableDb, currency)
      const expectedPayableDb = minorOrNull(expected.payableDb, currency)
      const liveDifference = minorOrNull(live.difference, 'KWD')
      const expectedDifference = minorOrNull(expected.difference, 'KWD')
      if (
        liveApprovedDue === null ||
        expectedApprovedDue === null ||
        livePayableDb === null ||
        expectedPayableDb === null ||
        liveDifference === null ||
        expectedDifference === null ||
        liveApprovedDue !== expectedApprovedDue ||
        livePayableDb !== expectedPayableDb ||
        liveDifference !== expectedDifference
      ) {
        return abortReviewChanged(tx, session, actor)
      }
    }

    const storedAdvances = expectedAdvanceRecoveriesFromEvidence(slip.evidence)
    const recomputedAdvances = expectedAdvanceRecoveriesFromEvidence(prepared.evidence)
    if (storedAdvances.length !== recomputedAdvances.length) {
      return abortReviewChanged(tx, session, actor)
    }
    for (let index = 0; index < storedAdvances.length; index += 1) {
      const stored = storedAdvances[index]
      const recomputed = recomputedAdvances[index]
      if (
        !stored ||
        !recomputed ||
        stored.advanceId !== recomputed.advanceId ||
        toMinor(stored.amount, currency) !== toMinor(recomputed.amount, currency)
      ) {
        return abortReviewChanged(tx, session, actor)
      }
    }

    const priorComponents = await tx
      .select({
        componentId: salarySlipComponents.componentId,
        componentName: salarySlipComponents.componentName,
        componentType: salarySlipComponents.componentType,
        abbreviation: salarySlipComponents.abbreviation,
        formulaUsed: salarySlipComponents.formulaUsed,
        amount: salarySlipComponents.amount,
        isStatutory: salarySlipComponents.isStatutory,
        doNotIncludeInTotal: salarySlipComponents.doNotIncludeInTotal,
        isPayableByEmployer: salarySlipComponents.isPayableByEmployer,
        sortOrder: salarySlipComponents.sortOrder,
      })
      .from(salarySlipComponents)
      .where(and(
        eq(salarySlipComponents.tenantId, tenantId),
        eq(salarySlipComponents.salarySlipId, slip.id),
      ))
      .orderBy(asc(salarySlipComponents.sortOrder), asc(salarySlipComponents.componentId))
    const priorSorted = [...priorComponents].sort(compareSlipComponents)
    const nextSorted = [...prepared.dbComponents].sort(compareSlipComponents)
    let componentsMatch = priorSorted.length === nextSorted.length
    if (componentsMatch) {
      for (let index = 0; index < priorSorted.length; index += 1) {
        const prior = priorSorted[index]
        const next = nextSorted[index]
        if (
          !prior ||
          !next ||
          (prior.componentId ?? null) !== next.componentId ||
          prior.componentName !== next.componentName ||
          prior.componentType !== next.componentType ||
          prior.abbreviation !== next.abbreviation ||
          prior.formulaUsed !== next.formulaUsed ||
          toMinor(prior.amount, currency) !== toMinor(next.amount, currency) ||
          prior.isStatutory !== next.isStatutory ||
          prior.doNotIncludeInTotal !== next.doNotIncludeInTotal ||
          prior.isPayableByEmployer !== next.isPayableByEmployer ||
          prior.sortOrder !== next.sortOrder
        ) {
          componentsMatch = false
          break
        }
      }
    }
    if (!componentsMatch) return abortReviewChanged(tx, session, actor)

    const slipNetMinor =
      toMinor(prepared.calc.netPay, currency) -
      toMinor(prepared.dbHeader.advanceDeduction, currency)
    totals.gross += toMinor(prepared.calc.grossPay, currency)
    totals.deductions += toMinor(prepared.dbHeader.totalDeductions, currency)
    totals.employer += toMinor(prepared.calc.totalEmployerContributions, currency)
    totals.net += slipNetMinor
    totals.commission += toMinor(prepared.dbHeader.commissionAmount, currency)

    preparedEntries.push({ slip, input: slipInput, loaded, prepared })
  }

  if (
    totals.gross !== toMinor(run.totalGrossPay, currency) ||
    totals.deductions !== toMinor(run.totalDeductions, currency) ||
    totals.employer !== toMinor(run.totalEmployerContributions, currency) ||
    totals.net !== toMinor(run.totalNetPay, currency) ||
    totals.commission !== toMinor(run.totalCommissions, currency)
  ) {
    return abortReviewChanged(tx, session, actor)
  }

  // 9. Move the run draft -> processing explicitly.
  const processingRows = await tx
    .update(payrollRuns)
    .set({ status: 'processing', updatedAt: new Date() })
    .where(and(
      eq(payrollRuns.tenantId, tenantId),
      eq(payrollRuns.id, run.id),
      eq(payrollRuns.status, 'draft'),
    ))
    .returning({ id: payrollRuns.id })
  if (processingRows.length !== 1) return abortReviewChanged(tx, session, actor)

  // 10. Sample the database clock once after the locks and derive the company day.
  const instant = await sampleOperationClock(tx)
  const appliedAt = new Date(instant)
  const timeZone = safeTimeZone(storedTenant.timezone)
  const processingDay = calendar({ occurredAt: appliedAt, timeZone }).localDate

  // Station 0189: lock accounting_settings FOR UPDATE before Step 11
  // (applySalonAdvanceRecoveries writes advance_recovery_records, which fires
  // track_storage -> tenant_usage, slot 12) so payroll runs always follow
  // accounting_settings -> tenant_usage without changing Step 11/12/13
  // validation error precedence.
  await tx
    .select({ id: accountingSettings.id })
    .from(accountingSettings)
    .where(eq(accountingSettings.tenantId, tenantId))
    .for('update')
    .limit(1)

  // 11. Apply the reviewed advance recoveries.
  const appliedRecoveries = await applySalonAdvanceRecoveries(tx, {
    tenantId,
    currency,
    appliedAt,
    slips: preparedEntries.map(({ slip }) => ({
      slipId: slip.id,
      userId: slip.userId,
      employeeProfileId: slip.employeeProfileId,
      expectedRecoveries: expectedAdvanceRecoveriesFromEvidence(slip.evidence),
    })),
  })

  // 12. Allocate the reviewed commission statements.
  await allocateSalonCommissionStatements(tx, {
    tenantId,
    actorId,
    currency,
    slips: preparedEntries.map(({ slip }) => ({
      slipId: slip.id,
      userId: slip.userId,
      startDate: slip.startDate,
      endDate: slip.endDate,
      expectedEditions: expectedCommissionEditionsFromEvidence(slip.evidence),
    })),
  })

  // 13. Post the strict D4 accrual voucher.
  const postingSlips: SalonPayrollPostingSlipInput[] = preparedEntries.map(
    ({ slip, loaded, prepared }) => {
      const amountByAbbreviation = new Map(
        prepared.calc.components.map((component) => [
          component.abbreviation,
          component.amount,
        ]),
      )
      const lines: SalonPayrollPostingLineInput[] = loaded.structureRows.map((row) => ({
        abbreviation: row.abbreviation,
        componentName: row.componentName,
        componentType: row.componentType,
        amount: amountByAbbreviation.get(row.abbreviation) ?? '0',
        isStatutory: row.isStatutory,
        doNotIncludeInTotal: row.doNotIncludeInTotal,
        isPayableByEmployer: row.isPayableByEmployer,
        expenseAccountId: row.expenseAccountId,
        payableAccountId: row.payableAccountId,
      }))
      return {
        slipId: slip.id,
        slipNo: slip.slipNo,
        grossPay: prepared.dbHeader.grossPay,
        netPay: prepared.dbHeader.netPay,
        advanceDeduction: prepared.dbHeader.advanceDeduction,
        lines,
      }
    },
  )

  let posting: SalonPayrollPostingOutcome
  try {
    posting = await postSalonPayrollRun(tx, {
      tenantId,
      runId: run.id,
      runNo: run.runNo,
      currency,
      processingDay,
      slips: postingSlips,
    })
  } catch (error) {
    if (error instanceof PayrollAccountingError) {
      throw new AbortWrite(
        NextResponse.json({ error: error.message, code: error.code }, { status: error.status }),
      )
    }
    throw error
  }

  // 14. Submit every slip.
  const slipIds = slips.map((slip) => slip.id)
  const updatedSlips = await tx
    .update(salarySlips)
    .set({
      status: 'submitted',
      submittedAt: appliedAt,
      submittedBy: actorId,
      journalEntryId: null,
      updatedAt: appliedAt,
    })
    .where(and(
      eq(salarySlips.tenantId, tenantId),
      inArray(salarySlips.id, slipIds),
    ))
    .returning({ id: salarySlips.id })
  if (updatedSlips.length !== slipIds.length) return abortReviewChanged(tx, session, actor)

  // 15. Complete the run.
  const completedRuns = await tx
    .update(payrollRuns)
    .set({
      status: 'completed',
      processedAt: appliedAt,
      processedBy: actorId,
      posting,
      updatedAt: appliedAt,
    })
    .where(and(
      eq(payrollRuns.tenantId, tenantId),
      eq(payrollRuns.id, run.id),
    ))
    .returning({ id: payrollRuns.id })
  if (completedRuns.length !== 1) return abortReviewChanged(tx, session, actor)

  // 16. Audit the completion with the reviewed version.
  await ctx.audit({ version: runReviewVersion, reason: 'payroll_processed' })

  // 17. Return the minimal receipt and the ids broadcast after commit.
  return {
    response: NextResponse.json({
      id: run.id,
      status: 'completed',
      reviewVersion: runReviewVersion,
      submittedSlips: slips.length,
      posting,
      slipIds,
    }),
    postCommit: {
      runId: run.id,
      slipIds,
      advanceIds: Array.from(new Set(appliedRecoveries.map((recovery) => recovery.advanceId))),
      glTouched: posting.outcome === 'posted' && posting.entryIds.length > 0,
    },
  }
}

async function executeCancelRunInTx(
  tx: TenantDb,
  session: TenantSessionContext,
  ctx: ExecuteCancelContext,
): Promise<{ response: NextResponse; postCommit: PayrollBroadcastIds }> {
  const { tenantId, actorId, actor } = ctx

  // 1. Lock and verify the stored company row.
  await readLockedSalonTenant(tx, tenantId)

  // 2. Verify the run state and review version.
  const run = await loadLockedRun(tx, tenantId, ctx.runId)
  const runReviewVersion = run.reviewVersion
  if (runReviewVersion === null) {
    throw abortResponse(
      409,
      'SALON_PAYROLL_WORKFLOW_REQUIRED',
      'This payroll run requires the salon payroll workflow',
    )
  }
  if (runReviewVersion !== ctx.payload.reviewVersion) {
    throw abortResponse(
      409,
      'PAYROLL_REVIEW_VERSION_MISMATCH',
      'The payroll run was reviewed by someone else; refresh and retry',
    )
  }
  if (run.status === 'cancelled') {
    throw abortResponse(409, 'PAYROLL_RUN_ALREADY_CANCELLED', 'Payroll run is already cancelled')
  }
  if (run.status !== 'draft' && run.status !== 'completed') {
    throw abortResponse(
      409,
      'PAYROLL_RUN_NOT_CANCELLABLE',
      'Payroll run cannot be cancelled in its current status',
    )
  }

  // 3. Refuse any run carrying paid evidence on a slip.
  const slips = await loadLockedRunSlips(tx, tenantId, run.id)
  if (slips.some((slip) =>
    slip.paidAt !== null ||
    slip.paymentReference !== null ||
    slip.paymentMethod !== null
  )) {
    throw abortResponse(
      409,
      'PAYROLL_RUN_PAID',
      'Payroll run cannot be cancelled after payment evidence exists',
    )
  }

  // 4. Sample the cancellation instant once.
  const instant = await sampleOperationClock(tx)
  const cancelledAt = new Date(instant)
  const affectedSlipIds = slips
    .filter((slip) => slip.status !== 'cancelled')
    .map((slip) => slip.id)

  let updatedPosting: SalonPayrollPostingOutcome | null = null
  let advanceIds: string[] = []
  let glTouched = false

  if (run.status === 'completed') {
    // A completed run must carry reviewed evidence on every live slip.
    if (
      slips.length === 0 ||
      slips.some((slip) => slip.status !== 'cancelled' && slip.evidence === null)
    ) {
      return abortReviewChanged(tx, session, actor)
    }

    const currencyRaw = await getTenantCurrency(tx, tenantId)
    if (!isSupportedCurrency(currencyRaw)) {
      throw abortResponse(400, 'UNSUPPORTED_CURRENCY', `Unsupported payroll currency: ${currencyRaw}`)
    }
    const currency: CurrencyCode = currencyRaw

    const reversedRecoveries = await reverseSalonAdvanceRecoveries(tx, {
      tenantId,
      actorId,
      currency,
      slipIds: affectedSlipIds,
      reversedAt: cancelledAt,
    })
    advanceIds = Array.from(
      new Set(reversedRecoveries.map((recovery) => recovery.advanceId)),
    )

    await releaseSalonStatementAllocations(tx, {
      tenantId,
      actorId,
      slipIds: affectedSlipIds,
    })

    let reversal: Awaited<ReturnType<typeof reverseSalonPayrollRunPosting>>
    try {
      reversal = await reverseSalonPayrollRunPosting(tx, {
        tenantId,
        runId: run.id,
        actorId,
        posting: run.posting,
        reversedAt: instant,
      })
    } catch (error) {
      if (error instanceof PayrollAccountingError) {
        throw new AbortWrite(
          NextResponse.json({ error: error.message, code: error.code }, { status: error.status }),
        )
      }
      throw error
    }
    updatedPosting = reversal.updatedPosting
    glTouched = reversal.reversed

    const updatedRuns = await tx
      .update(payrollRuns)
      .set({
        status: 'cancelled',
        cancelledAt,
        cancelledBy: actorId,
        cancellationReason: ctx.payload.cancellationReason,
        posting: updatedPosting,
        updatedAt: cancelledAt,
      })
      .where(and(
        eq(payrollRuns.tenantId, tenantId),
        eq(payrollRuns.id, run.id),
      ))
      .returning({ id: payrollRuns.id })
    if (updatedRuns.length !== 1) return abortReviewChanged(tx, session, actor)

    if (affectedSlipIds.length > 0) {
      const updatedSlips = await tx
        .update(salarySlips)
        .set({
          status: 'cancelled',
          cancelledAt,
          cancelledBy: actorId,
          cancellationReason: ctx.payload.cancellationReason,
          updatedAt: cancelledAt,
        })
        .where(and(
          eq(salarySlips.tenantId, tenantId),
          inArray(salarySlips.id, affectedSlipIds),
        ))
        .returning({ id: salarySlips.id })
      if (updatedSlips.length !== affectedSlipIds.length) {
        return abortReviewChanged(tx, session, actor)
      }
    }
  } else {
    // Draft cancellation creates no allocation, recovery or ledger effect.
    const updatedRuns = await tx
      .update(payrollRuns)
      .set({
        status: 'cancelled',
        cancelledAt,
        cancelledBy: actorId,
        cancellationReason: ctx.payload.cancellationReason,
        updatedAt: cancelledAt,
      })
      .where(and(
        eq(payrollRuns.tenantId, tenantId),
        eq(payrollRuns.id, run.id),
      ))
      .returning({ id: payrollRuns.id })
    if (updatedRuns.length !== 1) return abortReviewChanged(tx, session, actor)

    if (affectedSlipIds.length > 0) {
      const updatedSlips = await tx
        .update(salarySlips)
        .set({
          status: 'cancelled',
          cancelledAt,
          cancelledBy: actorId,
          cancellationReason: ctx.payload.cancellationReason,
          updatedAt: cancelledAt,
        })
        .where(and(
          eq(salarySlips.tenantId, tenantId),
          inArray(salarySlips.id, affectedSlipIds),
        ))
        .returning({ id: salarySlips.id })
      if (updatedSlips.length !== affectedSlipIds.length) {
        return abortReviewChanged(tx, session, actor)
      }
    }
    updatedPosting = null
  }

  await ctx.audit({ version: runReviewVersion, reason: ctx.payload.cancellationReason })

  return {
    response: NextResponse.json({
      id: run.id,
      status: 'cancelled',
      reviewVersion: runReviewVersion,
      cancelledSlips: affectedSlipIds.length,
      posting: updatedPosting,
      slipIds: affectedSlipIds,
    }),
    postCommit: {
      runId: run.id,
      slipIds: affectedSlipIds,
      advanceIds,
      glTouched,
    },
  }
}

/**
 * Processes one salon payroll run draft inside the caller's transaction:
 * revalidates every review input, applies advance recoveries, allocates
 * eligible commissions, posts the strict accrual voucher, submits every slip
 * and completes the run atomically.
 */
export async function processSalonPayrollRunInTx(
  tx: TenantDb,
  session: TenantSessionContext,
  scope: BranchScope,
  actor: Identity,
  key: string,
  runId: string,
  payload: { reviewVersion: number },
): Promise<SalonPayrollMutationResult> {
  const normalizedRunId = runId.toLowerCase()
  const normalizedPayload = { reviewVersion: payload.reviewVersion }
  return runSalonPayrollRunMutationInTx(
    tx,
    session,
    scope,
    actor,
    key,
    { operation: 'payroll.process', resourceId: normalizedRunId, payload: normalizedPayload },
    async ({ tx: handlerTx, tenantId, actorId, actor: handlerActor, audit }) =>
      executeProcessRunInTx(handlerTx, session, {
        tenantId,
        actorId,
        actor: handlerActor,
        runId: normalizedRunId,
        payload: normalizedPayload,
        audit,
      }),
  )
}

/**
 * Cancels one salon payroll run draft or completed run inside the caller's
 * transaction.
 */
export async function cancelSalonPayrollRunInTx(
  tx: TenantDb,
  session: TenantSessionContext,
  scope: BranchScope,
  actor: Identity,
  key: string,
  runId: string,
  payload: { reviewVersion: number; cancellationReason: string },
): Promise<SalonPayrollMutationResult> {
  const normalizedRunId = runId.toLowerCase()
  const normalizedPayload = {
    reviewVersion: payload.reviewVersion,
    cancellationReason: payload.cancellationReason,
  }
  return runSalonPayrollRunMutationInTx(
    tx,
    session,
    scope,
    actor,
    key,
    { operation: 'payroll.cancel', resourceId: normalizedRunId, payload: normalizedPayload },
    async ({ tx: handlerTx, tenantId, actorId, actor: handlerActor, audit }) =>
      executeCancelRunInTx(handlerTx, session, {
        tenantId,
        actorId,
        actor: handlerActor,
        runId: normalizedRunId,
        payload: normalizedPayload,
        audit,
      }),
  )
}

/**
 * Submits a single-member salon payroll run inside the caller's transaction.
 */
export async function submitSalonSalarySlipInTx(
  tx: TenantDb,
  session: TenantSessionContext,
  scope: BranchScope,
  actor: Identity,
  key: string,
  slipId: string,
  payload: { reviewVersion: number },
): Promise<SalonPayrollMutationResult> {
  const normalizedSlipId = slipId.toLowerCase()
  const normalizedPayload = { reviewVersion: payload.reviewVersion }
  return runSalonSlipMutationInTx(
    tx,
    session,
    scope,
    actor,
    key,
    { operation: 'payroll.slip.submit', slipId: normalizedSlipId, payload: normalizedPayload },
    async ({ tx: handlerTx, tenantId, actorId, actor: handlerActor, runId, audit }) =>
      executeProcessRunInTx(handlerTx, session, {
        tenantId,
        actorId,
        actor: handlerActor,
        runId,
        payload: normalizedPayload,
        audit,
      }),
  )
}

/**
 * Cancels a single-member salon payroll run inside the caller's transaction.
 */
export async function cancelSalonSalarySlipInTx(
  tx: TenantDb,
  session: TenantSessionContext,
  scope: BranchScope,
  actor: Identity,
  key: string,
  slipId: string,
  payload: { reviewVersion: number; cancellationReason: string },
): Promise<SalonPayrollMutationResult> {
  const normalizedSlipId = slipId.toLowerCase()
  const normalizedPayload = {
    reviewVersion: payload.reviewVersion,
    cancellationReason: payload.cancellationReason,
  }
  return runSalonSlipMutationInTx(
    tx,
    session,
    scope,
    actor,
    key,
    { operation: 'payroll.slip.cancel', slipId: normalizedSlipId, payload: normalizedPayload },
    async ({ tx: handlerTx, tenantId, actorId, actor: handlerActor, runId, audit }) =>
      executeCancelRunInTx(handlerTx, session, {
        tenantId,
        actorId,
        actor: handlerActor,
        runId,
        payload: normalizedPayload,
        audit,
      }),
  )
}

/**
 * Processes one salon payroll run draft: revalidates every review input,
 * allocates eligible commissions, applies advance recoveries, posts the strict
 * accrual voucher, submits every slip and completes the run atomically.
 */
export async function processSalonPayrollRun(
  session: TenantSessionContext,
  request: Request,
  runId: string,
  payload: { reviewVersion: number },
): Promise<SalonPayrollMutationResult> {
  const normalizedRunId = runId.toLowerCase()
  const normalizedPayload = { reviewVersion: payload.reviewVersion }
  return runSalonPayrollRunMutation(
    session,
    request,
    { operation: 'payroll.process', resourceId: normalizedRunId, payload: normalizedPayload },
    async ({ tx, tenantId, actorId, actor, audit }) =>
      executeProcessRunInTx(tx, session, {
        tenantId,
        actorId,
        actor,
        runId: normalizedRunId,
        payload: normalizedPayload,
        audit,
      }),
  )
}

/**
 * Cancels one salon payroll run draft or completed run atomically.
 */
export async function cancelSalonPayrollRun(
  session: TenantSessionContext,
  request: Request,
  runId: string,
  payload: { reviewVersion: number; cancellationReason: string },
): Promise<SalonPayrollMutationResult> {
  const normalizedRunId = runId.toLowerCase()
  const normalizedPayload = {
    reviewVersion: payload.reviewVersion,
    cancellationReason: payload.cancellationReason,
  }
  return runSalonPayrollRunMutation(
    session,
    request,
    { operation: 'payroll.cancel', resourceId: normalizedRunId, payload: normalizedPayload },
    async ({ tx, tenantId, actorId, actor, audit }) =>
      executeCancelRunInTx(tx, session, {
        tenantId,
        actorId,
        actor,
        runId: normalizedRunId,
        payload: normalizedPayload,
        audit,
      }),
  )
}

/**
 * Submits a single-member salon payroll run through the slip submit route.
 */
export async function submitSalonSalarySlip(
  session: TenantSessionContext,
  request: Request,
  slipId: string,
  payload: { reviewVersion: number },
): Promise<SalonPayrollMutationResult> {
  const normalizedSlipId = slipId.toLowerCase()
  const normalizedPayload = { reviewVersion: payload.reviewVersion }
  return runSalonSlipMutation(
    session,
    request,
    { operation: 'payroll.slip.submit', slipId: normalizedSlipId, payload: normalizedPayload },
    async ({ tx, tenantId, actorId, actor, runId, audit }) =>
      executeProcessRunInTx(tx, session, {
        tenantId,
        actorId,
        actor,
        runId,
        payload: normalizedPayload,
        audit,
      }),
  )
}

/**
 * Cancels a single-member salon payroll run through the slip cancel route.
 */
export async function cancelSalonSalarySlip(
  session: TenantSessionContext,
  request: Request,
  slipId: string,
  payload: { reviewVersion: number; cancellationReason: string },
): Promise<SalonPayrollMutationResult> {
  const normalizedSlipId = slipId.toLowerCase()
  const normalizedPayload = {
    reviewVersion: payload.reviewVersion,
    cancellationReason: payload.cancellationReason,
  }
  return runSalonSlipMutation(
    session,
    request,
    { operation: 'payroll.slip.cancel', slipId: normalizedSlipId, payload: normalizedPayload },
    async ({ tx, tenantId, actorId, actor, runId, audit }) =>
      executeCancelRunInTx(tx, session, {
        tenantId,
        actorId,
        actor,
        runId,
        payload: normalizedPayload,
        audit,
      }),
  )
}

/**
 * Broadcasts the ids of a freshly committed salon payroll mutation. Only ids
 * are ever broadcast — never an amount, a salary or a posting body.
 */
export function broadcastPayrollIds(tenantId: string, ids: PayrollBroadcastIds): void {
  logAndBroadcast(tenantId, 'payroll-run', 'updated', ids.runId)
  for (const slipId of ids.slipIds) {
    logAndBroadcast(tenantId, 'salary-slip', 'updated', slipId)
  }
  for (const advanceId of ids.advanceIds) {
    logAndBroadcast(tenantId, 'employee-advance', 'updated', advanceId)
  }
  if (ids.glTouched) {
    logAndBroadcast(tenantId, 'gl-entry', 'updated', ids.runId)
  }
}
