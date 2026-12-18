import { createHash } from 'node:crypto'
import { and, desc, eq, isNotNull, or } from 'drizzle-orm'
import { z } from 'zod'
import { chartOfAccounts, customers, gatewayTransactions, paymentConnections, serviceDeposits, serviceDepositWork, tenants } from '@/lib/db/schema'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { readCustomerAdvancesAccount } from '@/lib/accounting/customer-advance'
import { resolveBankAccountId } from '@/lib/accounting/modes-of-payment'
import { tenantOrderRef } from '@/lib/payments/gateways/order-ref'
import { tenantConnectionId } from '@/lib/payments/gateways/tenant-connections'
import { GATEWAY_PROVIDERS } from '@/lib/payments/gateways/types'
import { isCustomerEmail, missingCustomerFields } from '@/lib/payments/gateways/customer-requirements'
import { normalizeGccPhone } from '@/lib/utils/phone'
import { toGccCountryCode } from '@/lib/utils/countries'
import { bookingClock } from '../booking/create'
import { bookingFailure, bookingSuccess, setBookingLockTimeout } from '../booking/http'
import { visibleRow, type BranchScope } from '@/lib/branches/scope'
import { bookingResourceIdSchema } from '@/lib/validation/schemas/service-appointments'
import { authorizeDepositBranches } from './access'
import { findDepositBooking } from './collection'
import { hasUncertainDepositCheckout, lockAppointmentDeposit, writeDepositReceipt } from './transaction'

const version = z.number().int().min(1).max(2147483647)
const common = { branchId: bookingResourceIdSchema }
export const createDepositLinkSchema = z.strictObject({ ...common, provider: z.enum(GATEWAY_PROVIDERS),
  expectedDepositVersion: version, expectedAppointmentVersion: version })
export const cancelDepositLinkSchema = z.strictObject(common)
export const sendDepositLinkSchema = z.strictObject({ ...common, channel: z.enum(['sms', 'email']),
  locale: z.enum(['en', 'ar']) })
type Control = { action: 'create'; input: z.infer<typeof createDepositLinkSchema> } |
  { action: 'cancel'; attemptId: string; input: z.infer<typeof cancelDepositLinkSchema> } |
  { action: 'send'; attemptId: string; input: z.infer<typeof sendDepositLinkSchema> }

const enabledConnection = or(and(eq(paymentConnections.mode, 'sandbox'), isNotNull(paymentConnections.sandboxSecretEnc)),
  and(eq(paymentConnections.mode, 'live'), isNotNull(paymentConnections.liveSecretEnc)))

export async function depositLinkCustomer(tx: TenantDb, tenantId: string, customerId: string) {
  const [row] = await tx.select({ name: customers.name, phone: customers.phone, mobile: customers.mobilePhone,
    email: customers.email, country: tenants.country }).from(customers)
    .innerJoin(tenants, eq(tenants.id, customers.tenantId))
    .where(and(eq(customers.tenantId, tenantId), eq(customers.id, customerId)))
  if (!row) return undefined
  const rawPhone = (row.mobile || row.phone)?.replace(/[\s()-]/g, '') ?? ''
  const country = toGccCountryCode(row.country)
  return { name: row.name, email: row.email && isCustomerEmail(row.email) ? row.email.trim() : null,
    phone: /^\+[1-9]\d{7,14}$/.test(rawPhone) ? rawPhone : country ? normalizeGccPhone(rawPhone, country) : null }
}

export function depositRecipientKey(destination: string) {
  return createHash('sha256').update(destination.trim()).digest('hex')
}

export async function closeDepositLink(tx: TenantDb, attempt: typeof gatewayTransactions.$inferSelect,
  deposit: typeof serviceDeposits.$inferSelect, now: Date, reason: string) {
  await tx.update(gatewayTransactions).set({ status: 'cancelled', depositClosedAt: now,
    depositCloseReason: reason, updatedAt: now }).where(and(eq(gatewayTransactions.tenantId, deposit.tenantId),
    eq(gatewayTransactions.id, attempt.id), eq(gatewayTransactions.status, 'pending')))
  await tx.update(serviceDeposits).set({ state: 'awaiting', version: deposit.version + 1, updatedAt: now })
    .where(and(eq(serviceDeposits.tenantId, deposit.tenantId), eq(serviceDeposits.id, deposit.id),
      eq(serviceDeposits.state, 'link_pending')))
}

export async function controlDepositLink(tx: TenantDb, session: TenantSessionContext, scope: BranchScope,
  appointmentId: string, key: string, control: Control) {
  const { tenantId } = session.user
  const { branchId } = control.input
  await setBookingLockTimeout(tx)
  return writeDepositReceipt(tx, { session, appointmentId, key, branchId, action: 'link', purpose: 'collect',
    intent: control }, async () => {
    await lockAppointmentDeposit(tx, tenantId, appointmentId)
    const booking = await findDepositBooking(tx, tenantId, appointmentId)
    // The attempt is a child row of the deposit, and the appointment is its
    // stamped parent: the branch of the parent is checked here, at the write.
    if (!booking || booking.branchId !== branchId || !visibleRow(scope, booking)) return bookingFailure('NOT_FOUND', 404)
    const access = await authorizeDepositBranches(tx, session, 'collect', [branchId])
    if (!access) return bookingFailure('NOT_FOUND', 404)
    const [deposit] = await tx.select().from(serviceDeposits).where(and(eq(serviceDeposits.tenantId, tenantId),
      eq(serviceDeposits.appointmentId, appointmentId))).for('update')
    if (!deposit) return bookingFailure('DEPOSIT_CHANGED', 409)
    const now = await bookingClock(tx)
    const attempts = await tx.select().from(gatewayTransactions).where(and(eq(gatewayTransactions.tenantId, tenantId),
      eq(gatewayTransactions.depositId, deposit.id))).orderBy(desc(gatewayTransactions.createdAt)).for('update')
    const open = attempts.find(row => row.status === 'pending')
    const expires = open?.depositExpiresAt
    if (control.action === 'cancel') {
      if (open?.id !== control.attemptId) return bookingFailure('DEPOSIT_LINK_CHANGED', 409)
      await closeDepositLink(tx, open, deposit, now, 'staff_cancelled')
      return bookingSuccess({ id: open.id, state: 'cancelled' })
    }
    if (attempts.some(attempt => attempt.reviewRequired)) return bookingFailure('DEPOSIT_PROVIDER_REVIEW', 409)
    if (!['scheduled', 'confirmed', 'arrived'].includes(booking.status) || now >= booking.blockedUntil) {
      return bookingFailure('DEPOSIT_CHANGED', 409)
    }
    if (control.action === 'send') {
      if (open?.id !== control.attemptId || !open.paymentUrl || deposit.state !== 'link_pending' ||
          !expires || expires <= now) return bookingFailure('DEPOSIT_LINK_CHANGED', 409)
      const customer = await depositLinkCustomer(tx, tenantId, deposit.customerId)
      const destination = control.input.channel === 'sms' ? customer?.phone : customer?.email
      if (!destination?.trim()) return bookingFailure('DEPOSIT_CONTACT_REQUIRED', 422)
      await tx.insert(serviceDepositWork).values({ tenantId, branchId, operationId: key, requestedBy: access.actor.id,
        gatewayTransactionId: open.id, kind: control.input.channel, locale: control.input.locale,
        recipientKey: depositRecipientKey(destination), state: 'pending', availableAt: now }).onConflictDoNothing()
      return bookingSuccess({ id: open.id, state: 'queued' }, 202)
    }
    if (open && expires && expires > now) {
      if (open.provider !== control.input.provider) return bookingFailure('DEPOSIT_LINK_CHANGED', 409)
      return bookingSuccess({ id: open.id, state: open.paymentUrl ? 'ready' : 'preparing' })
    }
    if (await hasUncertainDepositCheckout(tx, tenantId, deposit.id)) {
      return bookingFailure('DEPOSIT_PROVIDER_REVIEW', 409)
    }
    if (deposit.version !== control.input.expectedDepositVersion ||
        booking.version !== control.input.expectedAppointmentVersion ||
        !['awaiting', 'link_pending'].includes(deposit.state)) return bookingFailure('DEPOSIT_CHANGED', 409)
    const [connection] = await tx.select({ id: paymentConnections.id, mode: paymentConnections.mode })
      .from(paymentConnections).where(and(eq(paymentConnections.tenantId, tenantId),
        eq(paymentConnections.provider, control.input.provider), eq(paymentConnections.baseCurrency, deposit.currency),
        enabledConnection))
    if (!connection) return bookingFailure('DEPOSIT_GATEWAY_UNAVAILABLE', 422)
    // The money of a link lands on the bank account of the company: a company
    // that books its sales and has no bank account in the currency of the
    // deposit may not open a link, because the capture would have nowhere to
    // book the money of the customer.
    const settings = await readCustomerAdvancesAccount(tx, tenantId)
    if (settings?.autoPostSales) {
      const bank = await resolveBankAccountId(tx, tenantId, deposit.currency)
      const advance = settings.advanceAccountId
        ? (await tx.select({ currency: chartOfAccounts.currency }).from(chartOfAccounts).where(and(
          eq(chartOfAccounts.tenantId, tenantId), eq(chartOfAccounts.id, settings.advanceAccountId))))[0]?.currency
        : null
      if (!bank || !advance || advance !== deposit.currency) {
        return bookingFailure('DEPOSIT_TENDER_UNAVAILABLE', 422)
      }
    }
    const customer = await depositLinkCustomer(tx, tenantId, deposit.customerId)
    if (!customer || missingCustomerFields(control.input.provider, customer).length) {
      return bookingFailure('DEPOSIT_CONTACT_REQUIRED', 422)
    }
    if (open) await closeDepositLink(tx, open, deposit, now, 'expired')
    const [attempt] = await tx.insert(gatewayTransactions).values({
      ownerScope: 'tenant', tenantId, depositId: deposit.id, depositBranchId: branchId,
      provider: control.input.provider, connectionId: tenantConnectionId(connection.id, connection.mode),
      orderRef: tenantOrderRef(tenantId), periodMonths: null, createdBy: access.actor.id, createdAt: now,
      amount: deposit.agreedAmount, currency: deposit.currency, depositExpiresAt: new Date(now.getTime() + 86400000),
    }).returning({ id: gatewayTransactions.id })
    await tx.insert(serviceDepositWork).values({ tenantId, branchId, operationId: key, requestedBy: access.actor.id,
      gatewayTransactionId: attempt.id, kind: 'link_create', state: 'pending', availableAt: now })
    await tx.update(serviceDeposits).set({ state: 'link_pending', updatedAt: now,
      version: deposit.version + (open ? 2 : 1) })
      .where(and(eq(serviceDeposits.tenantId, tenantId), eq(serviceDeposits.id, deposit.id)))
    return bookingSuccess({ id: attempt.id, state: 'preparing' }, 202)
  })
}

export async function readDepositLink(tx: TenantDb, session: TenantSessionContext, scope: BranchScope, id: string) {
  const { tenantId } = session.user
  const booking = await findDepositBooking(tx, tenantId, id)
  if (!booking || !visibleRow(scope, booking)
    || !await authorizeDepositBranches(tx, session, 'collect', [booking.branchId])) {
    return bookingFailure('NOT_FOUND', 404)
  }
  const [deposit] = await tx.select().from(serviceDeposits).where(and(eq(serviceDeposits.tenantId, tenantId),
    eq(serviceDeposits.appointmentId, id)))
  if (!deposit) return bookingSuccess({ attempt: null, providers: [] })
  const attempts = await tx.select().from(gatewayTransactions).where(and(eq(gatewayTransactions.tenantId, tenantId),
    eq(gatewayTransactions.depositId, deposit.id))).orderBy(desc(gatewayTransactions.createdAt))
  const attempt = attempts.find(row => row.status === 'pending')
  const now = await bookingClock(tx)
  const usable = attempt?.depositExpiresAt && attempt.depositExpiresAt > now && !attempt.reviewRequired
  const providers = await tx.select({ provider: paymentConnections.provider }).from(paymentConnections)
    .where(and(eq(paymentConnections.tenantId, tenantId), eq(paymentConnections.baseCurrency, deposit.currency),
      enabledConnection))
  const customer = usable && await depositLinkCustomer(tx, tenantId, deposit.customerId)
  const [job] = attempt ? await tx.select({ state: serviceDepositWork.state }).from(serviceDepositWork).where(and(
    eq(serviceDepositWork.tenantId, tenantId), eq(serviceDepositWork.gatewayTransactionId, attempt.id),
    eq(serviceDepositWork.kind, 'link_create'),
  )) : []
  return bookingSuccess({
    version: deposit.version, state: deposit.state, providers: providers.map(item => item.provider),
    reviewRequired: attempts.some(row => row.reviewRequired),
    creationUnknown: job?.state === 'unknown',
    attempt: usable && attempt ? { id: attempt.id, url: attempt.paymentUrl, phone: customer ? customer.phone : null,
      expiresAt: attempt.depositExpiresAt } : null,
  })
}
