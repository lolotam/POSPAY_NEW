import { NextResponse } from 'next/server'
import { and, eq, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { CompanySession } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { posOpeningEntries, posPaymentAttempts, users } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { withAuthTenantTransaction } from '@/lib/db/with-auth-tenant'
import { AbortWrite, hashRequest } from '@/lib/idempotency'
import { compareMoneyExact, parseMoneyInput, sumMoney } from '@/lib/money'
import { planTenders } from '@/lib/sales/tenders'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { validateBody, validateSearchParams } from '@/lib/validation'
import { attemptWhere, openPaymentAttempt, posSaleProtection, paymentAttemptView, refuseAttempt, type AttemptResults } from '@/lib/pos/payment-attempts'
import { applyTerminalCommand, physical, recordEvidence, resolvePayment } from '@/lib/pos/terminal-attempt-core'

const command = z.discriminatedUnion('action', [posSaleProtection, recordEvidence, resolvePayment])
const query = z.object({ attemptKey: z.string().uuid() })

export async function GET(request: Request) {
  const parsed = validateSearchParams(request, query)
  if (!parsed.success) return parsed.response
  try {
    const result = await withAuthTenantTransaction(async (session, db) => {
      const { tenantId } = session.user
      const [row] = await db.select().from(posPaymentAttempts).where(attemptWhere(tenantId, parsed.data.attemptKey))
      if (!row) refuseAttempt('POS_ATTEMPT_NOT_FOUND', 404)
      requireBranchAccess(scopeOf(session), row.branchId)
      const actor = await attemptActor(db, session)
      const manager = !requirePermission(session, 'manageSales')
      if (actor !== row.actor && !manager) refuseAttempt('Forbidden', 403)
      return NextResponse.json(paymentAttemptView(row, manager))
    })
    return result ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  } catch (error) {
    return attemptError(error)
  }
}

export async function POST(request: Request) {
  const parsed = await validateBody(request, command)
  if (!parsed.success) return parsed.response
  const input = parsed.data
  try {
    const result = await withAuthTenantTransaction(async (session, db) => {
      const { tenantId } = session.user
      const manager = !requirePermission(session, 'manageSales')
      const denied = requirePermission(session, input.action === 'resolve_terminal_payment' ? 'manageSales' : 'createSales')
      if (denied) return denied
      const actor = await attemptActor(db, session)
      const scope = scopeOf(session)
      const where = attemptWhere(tenantId, input.attemptKey)
      const read = async () => (await db.select().from(posPaymentAttempts).where(where).for('update'))[0]

      if (input.action === 'protect_payment') {
        const [shift] = await db.select().from(posOpeningEntries).where(and(
          eq(posOpeningEntries.tenantId, tenantId), eq(posOpeningEntries.id, input.posOpeningEntryId),
          eq(posOpeningEntries.userId, actor),
        )).for('no key update')
        if (!shift) refuseAttempt('SHIFT_NOT_OPEN', 409)
        requireBranchAccess(scope, shift.branchId)
        const digest = (value: unknown) => hashRequest('pos_sale.protect', { tenantId }, value)
        const replay = (row: typeof posPaymentAttempts.$inferSelect) => {
          if (row.actor !== actor || row.branchId !== shift.branchId || digest(row.terms) !== digest(input)) {
            refuseAttempt('POS_ATTEMPT_TERMS', 409)
          }
          return NextResponse.json({ ...paymentAttemptView(row, manager), created: false })
        }
        const existing = await read()
        if (existing) return replay(existing)
        if (shift.status !== 'open') refuseAttempt('SHIFT_NOT_OPEN', 409)
        const currency = await getTenantCurrency(db, tenantId)
        if (input.currency !== currency || !input.payments.some(physical) ||
          input.payments.some(leg => physical(leg) && (!leg.terminalId || !leg.businessDate)) ||
          [input.total, input.creditAmount, ...input.payments.map(leg => leg.amount)].some(amount => {
            const parsed = parseMoneyInput(amount, currency)
            return !parsed.ok || compareMoneyExact(parsed.value, amount) !== 0
          }) || compareMoneyExact(input.total, '0') <= 0 ||
          !(input.payments.length === 1 && physical(input.payments[0])
            ? compareMoneyExact(input.payments[0].amount, '0') > 0 &&
              compareMoneyExact(sumMoney([input.creditAmount, input.payments[0].amount], currency), input.total) <= 0
            : planTenders({ tenders: input.payments, total: input.total, creditUsed: input.creditAmount, currency }).ok)) {
          refuseAttempt('POS_ATTEMPT_TERMS', 400)
        }
        const [row] = await db.insert(posPaymentAttempts).values({
          tenantId, branchId: shift.branchId, actor, attemptKey: input.attemptKey,
          terms: input, amount: input.total, currency, state: 'pending',
        }).onConflictDoNothing({ target: [posPaymentAttempts.tenantId, posPaymentAttempts.attemptKey] }).returning()
        if (row) return NextResponse.json({ ...paymentAttemptView(row, manager), created: true })
        const concurrent = await read()
        if (!concurrent) refuseAttempt('POS_ATTEMPT_CHANGED', 409)
        return replay(concurrent)
      }

      const row = await read()
      if (!row) refuseAttempt('POS_ATTEMPT_NOT_FOUND', 404)
      requireBranchAccess(scope, row.branchId)
      if (actor !== row.actor && !manager) refuseAttempt('Forbidden', 403)
      const attempt = paymentAttemptView(row, manager)
      const stored = row.results as AttemptResults
      const hash = hashRequest('pos_sale.' + input.action, { actor }, input)
      if (stored.commands?.[input.expectedAttemptRevision] === hash) return NextResponse.json(attempt)
      if (!openPaymentAttempt(row.state)) refuseAttempt('POS_ATTEMPT_CLOSED', 409)
      if (row.version !== input.expectedAttemptRevision) refuseAttempt('POS_ATTEMPT_REVISION', 409)
      const next = { ...attempt, actor: row.actor, revision: row.version }
      applyTerminalCommand(next, input, actor, manager, (code, status) =>
        refuseAttempt(code.replace(/^SPLIT_/, 'POS_ATTEMPT_'), status))
      const [updated] = await db.update(posPaymentAttempts).set({
        state: next.state, version: next.revision, updatedAt: new Date(),
        results: { evidence: next.results, commands: { ...stored.commands, [row.version]: hash },
          resolution: input.action === 'resolve_terminal_payment' ? input : stored.resolution },
        ...(input.action === 'resolve_terminal_payment' && { resolvedBy: actor, resolvedAt: new Date() }),
      }).where(where).returning()
      return NextResponse.json(paymentAttemptView(updated, manager))
    })
    return result ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  } catch (error) {
    return attemptError(error)
  }
}

async function attemptActor(db: TenantDb, session: CompanySession) {
  const { tenantId, id, accountId } = session.user
  const [actor] = await db.select({ id: users.id }).from(users).where(and(
    eq(users.tenantId, tenantId),
    or(eq(users.id, id), accountId ? eq(users.accountId, accountId) : undefined),
  )).orderBy(sql`${users.id} = ${id} desc`).limit(1)
  if (!actor) refuseAttempt('Forbidden', 403)
  return actor.id
}

function attemptError(error: unknown) {
  if (error instanceof AbortWrite) return error.response
  const scoped = hierarchyErrorResponse(error)
  if (scoped) return scoped
  console.error('POS payment attempt failed', error)
  return NextResponse.json({ error: 'POS_ATTEMPT_FAILED' }, { status: 500 })
}
