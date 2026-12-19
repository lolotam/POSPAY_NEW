import { and, asc, eq, isNotNull, lte, or } from 'drizzle-orm'
import { withTenant, withoutTenant } from '@/lib/db'
import { gatewayTransactions, paymentConnections, serviceDeposits, serviceDepositWork, serviceWaitlistEntries, tenants } from '@/lib/db/schema'
import { systemTenant } from '@/lib/db/system-tenant'
import { sendEmailWithLogging } from '@/lib/notifications/email/send'
import { sendSmsWithLogging } from '@/lib/notifications/sms/send'
import { gatewayAppBaseUrl } from '@/lib/payments/gateways/app-url'
import { linkCheckoutTimeoutSignal } from '@/lib/payments/gateways/checkout-timeout'
import { getGatewayFetchImpl } from '@/lib/payments/gateways/config'
import { assertPrivilegedBypass, dbConnectionSource } from '@/lib/payments/gateways/db-connection-source'
import { createGateway } from '@/lib/payments/gateways'
import { isProviderRejection, type GatewayCheckout } from '@/lib/payments/gateways/types'
import { missingCustomerFields } from '@/lib/payments/gateways/customer-requirements'
import { parseTenantConnectionId } from '@/lib/payments/gateways/tenant-connections'
import { bookingClock } from '../booking/create'
import { setBookingLockTimeout } from '../booking/http'
import { closeDepositLink, depositLinkCustomer, depositRecipientKey } from './payment-link'
import { depositStoredAmount } from './balance'
import { lockAppointmentDeposit } from './transaction'
import { waitlistContact, waitlistMessage, waitlistRecipient } from '../waitlist'
import { authorizeBooking } from '../booking/access'

type Work = typeof serviceDepositWork.$inferSelect
type WorkResult = { state: 'sent' | 'failed' | 'unknown' | 'cancelled' | 'pending'; code: string;
  messageId?: string; checkout?: GatewayCheckout }
const leaseMs = 120_000

async function boundedDelivery(send: () => Promise<WorkResult>) {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([send(), new Promise<WorkResult>(resolve => {
      timer = setTimeout(() => resolve({ state: 'unknown', code: 'delivery_deadline' }), 30_000)
    })])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

async function expireDepositLinks(tenantId: string) {
  const context = systemTenant(tenantId, 'expire unpaid deposit links')
  const due = await withTenant(context, tx => tx.select({ id: gatewayTransactions.id, depositId: serviceDeposits.id,
    appointmentId: serviceDeposits.appointmentId }).from(gatewayTransactions).innerJoin(serviceDeposits,
    and(eq(serviceDeposits.tenantId, tenantId), eq(gatewayTransactions.depositId, serviceDeposits.id)))
    .where(and(eq(gatewayTransactions.tenantId, tenantId), eq(gatewayTransactions.status, 'pending'),
      lte(gatewayTransactions.depositExpiresAt, new Date())))
    .orderBy(asc(gatewayTransactions.depositExpiresAt)).limit(4))
  await Promise.all(due.map(candidate => withTenant(context, async tx => {
    await setBookingLockTimeout(tx)
    await lockAppointmentDeposit(tx, tenantId, candidate.appointmentId)
    const [deposit] = await tx.select().from(serviceDeposits).where(and(eq(serviceDeposits.tenantId, tenantId),
      eq(serviceDeposits.id, candidate.depositId))).for('update')
    const [attempt] = await tx.select().from(gatewayTransactions).where(and(eq(gatewayTransactions.tenantId, tenantId),
      eq(gatewayTransactions.id, candidate.id))).for('update')
    const now = await bookingClock(tx)
    if (deposit?.state === 'link_pending' && attempt?.status === 'pending' &&
        attempt.depositExpiresAt && attempt.depositExpiresAt <= now) {
      await closeDepositLink(tx, attempt, deposit, now, 'expired')
    }
  })))
}

export async function runDepositWork(tenantId: string) {
  await expireDepositLinks(tenantId)
  const context = systemTenant(tenantId, 'deposit payment link delivery')
  const claims = await withTenant(context, async tx => {
    const now = await bookingClock(tx)
    await tx.update(serviceDepositWork).set({ state: 'unknown', resultCode: 'lease_expired',
      lockedUntil: null, updatedAt: now }).where(and(eq(serviceDepositWork.tenantId, tenantId),
      eq(serviceDepositWork.state, 'processing'),
      lte(serviceDepositWork.lockedUntil, now)))
    const rows = await tx.select().from(serviceDepositWork).where(and(
      eq(serviceDepositWork.tenantId, tenantId),
      eq(serviceDepositWork.state, 'pending'),
      lte(serviceDepositWork.availableAt, now),
    )).orderBy(asc(serviceDepositWork.availableAt), asc(serviceDepositWork.id)).limit(4)
      .for('update', { skipLocked: true })
    return Promise.all(rows.map(async row => (await tx.update(serviceDepositWork).set({
      state: 'processing', attempts: row.attempts + 1, version: row.version + 1,
      lockedUntil: new Date(now.getTime() + leaseMs), updatedAt: now,
    }).where(and(eq(serviceDepositWork.tenantId, tenantId), eq(serviceDepositWork.id, row.id))).returning())[0]))
  })
  await Promise.all(claims.map(work => dispatchDepositWork(work)))
}

async function dispatchDepositWork(work: Work) {
  if (work.waitlistId) return dispatchWaitlistWork(work)
  const { tenantId } = work
  const context = systemTenant(tenantId, 'deposit payment link delivery')
  const workKey = and(eq(serviceDepositWork.tenantId, tenantId), eq(serviceDepositWork.id, work.id),
    eq(serviceDepositWork.version, work.version), eq(serviceDepositWork.state, 'processing'))
  const attemptKey = work.gatewayTransactionId && and(eq(gatewayTransactions.tenantId, tenantId),
    eq(gatewayTransactions.id, work.gatewayTransactionId))
  const target = attemptKey ? await withTenant(context, async tx => {
    const [scope] = await tx.select({ appointmentId: serviceDeposits.appointmentId, depositId: serviceDeposits.id })
      .from(gatewayTransactions).innerJoin(serviceDeposits, and(eq(serviceDeposits.tenantId, tenantId),
        eq(gatewayTransactions.depositId, serviceDeposits.id))).where(attemptKey)
    if (!scope) return null
    await setBookingLockTimeout(tx)
    await lockAppointmentDeposit(tx, tenantId, scope.appointmentId)
    const [job] = await tx.select().from(serviceDepositWork).where(workKey)
    const [attempt] = await tx.select().from(gatewayTransactions).where(attemptKey)
    const [deposit] = await tx.select().from(serviceDeposits).where(and(eq(serviceDeposits.tenantId, tenantId),
      eq(serviceDeposits.id, scope.depositId)))
    const now = await bookingClock(tx)
    if (!job?.lockedUntil || job.lockedUntil <= now || !attempt || !deposit || !attempt.depositExpiresAt ||
      attempt.depositExpiresAt <= now || attempt.status !== 'pending' || attempt.reviewRequired ||
      deposit.state !== 'link_pending') return null
    const reference = parseTenantConnectionId(attempt.connectionId)
    const [active] = reference ? await tx.select({ mode: paymentConnections.mode }).from(paymentConnections)
      .where(and(eq(paymentConnections.id, reference.connectionId), eq(paymentConnections.tenantId, tenantId),
        eq(paymentConnections.provider, attempt.provider))) : []
    const customer = await depositLinkCustomer(tx, tenantId, deposit.customerId)
    return customer ? { attempt, customer, scope, active: Boolean(active && active.mode === reference?.mode) } : null
  }) : null
  let result: WorkResult = { state: 'cancelled', code: 'stale_target' }
  if (target) {
    try {
      result = target.active ? await boundedDelivery(() => deliver(work, target))
        : { state: 'failed', code: 'connection_unavailable' }
      if (work.kind === 'link_create' && result.code === 'delivery_deadline') {
        result = { state: 'unknown', code: await reconcileCheckout(target.attempt) }
      }
    } catch (error) {
      if (isProviderRejection(error)) result = { state: 'failed', code: 'provider_refused' }
      else result = { state: 'unknown', code: work.kind === 'link_create'
        ? await reconcileCheckout(target.attempt) : 'delivery_uncertain' }
    }
  }
  await withTenant(context, async tx => {
    if (target && attemptKey && work.kind === 'link_create') {
      await setBookingLockTimeout(tx)
      await lockAppointmentDeposit(tx, tenantId, target.scope.appointmentId)
      const [job] = await tx.select().from(serviceDepositWork).where(workKey).for('update')
      if (!job) return
      const [attempt] = await tx.select().from(gatewayTransactions).where(attemptKey).for('update')
      const afterLock = await bookingClock(tx)
      if (!job.lockedUntil || job.lockedUntil <= afterLock) result = { state: 'unknown', code: 'lease_expired' }
      if (attempt?.status === 'success') {
        result = { state: 'sent', code: 'already_paid' }
      } else if (attempt?.status === 'pending' && attempt.depositExpiresAt) {
        const depositKey = and(eq(serviceDeposits.tenantId, tenantId), eq(serviceDeposits.id, target.scope.depositId))
        const [deposit] = await tx.select().from(serviceDeposits).where(depositKey).for('update')
        const providerExpiry = result.checkout?.expiresAt
        const expiresAt = providerExpiry && providerExpiry < attempt.depositExpiresAt
          ? providerExpiry : attempt.depositExpiresAt
        if (deposit?.state === 'link_pending' && (expiresAt <= afterLock || result.state === 'failed')) {
          await closeDepositLink(tx, attempt, deposit, afterLock, expiresAt <= afterLock ? 'expired' : result.code)
        } else if (result.checkout && !attempt.reviewRequired && !attempt.paymentUrl) {
          await tx.update(gatewayTransactions).set({ paymentUrl: result.checkout.redirectUrl,
            providerRef: result.checkout.providerRef, providerSessionId: result.checkout.providerSessionId,
            depositExpiresAt: expiresAt, updatedAt: afterLock }).where(attemptKey)
        }
      } else if (result.state !== 'unknown') {
        result = { state: 'cancelled', code: 'closed_during_checkout' }
      }
    }
    await tx.update(serviceDepositWork).set({ state: result.state, resultCode: result.code,
      providerMessageId: result.messageId, lockedUntil: null, updatedAt: new Date(),
      availableAt: new Date(Date.now() + (result.state === 'pending' ? 30_000 * work.attempts : 0)),
    }).where(workKey)
  })
}

async function reconcileCheckout(attempt: typeof gatewayTransactions.$inferSelect) {
  const lookup = attempt.providerRef ? { reference: attempt.providerRef, key: 'providerRef' as const }
    : attempt.providerSessionId ? { reference: attempt.providerSessionId, key: 'sessionRef' as const }
      : attempt.provider === 'myfatoorah' ? { reference: attempt.orderRef, key: 'orderRef' as const } : null
  if (!lookup) return 'delivery_uncertain'
  try {
    const connection = await dbConnectionSource.getConnection(attempt.connectionId)
    if (!connection || connection.tenantId !== attempt.tenantId) return 'delivery_uncertain'
    const fetchImpl = getGatewayFetchImpl()
    const inquiry = await createGateway(connection, (url, init) =>
      fetchImpl(url, { ...init, signal: linkCheckoutTimeoutSignal() })).fetchStatus(lookup.reference, lookup.key)
    if (inquiry.orderRef !== attempt.orderRef || inquiry.currency !== attempt.currency ||
        inquiry.amountMinor !== depositStoredAmount(attempt.amount, attempt.currency)) return 'delivery_uncertain'
    return inquiry.status === 'paid' ? 'verified_notification_required' : 'provider_attempt_found'
  } catch {
    return 'delivery_uncertain'
  }
}

async function deliver(work: Work, target: {
  attempt: typeof gatewayTransactions.$inferSelect
  customer: NonNullable<Awaited<ReturnType<typeof depositLinkCustomer>>>
}): Promise<WorkResult> {
  const { attempt, customer } = target
  const connection = await dbConnectionSource.getConnection(attempt.connectionId)
  if (!connection || connection.tenantId !== work.tenantId || attempt.currency !== connection.baseCurrency) {
    return { state: 'failed', code: 'connection_unavailable' }
  }
  if (work.kind === 'link_create') {
    if (missingCustomerFields(attempt.provider, customer).length) return { state: 'failed', code: 'customer_changed' }
    const base = gatewayAppBaseUrl(process.env.NEXT_PUBLIC_APP_URL, connection.mode)
    if (!base || !connection.webhookUrl) return { state: 'failed', code: 'application_url_missing' }
    const returnUrl = base + '/pay/' + encodeURIComponent(attempt.orderRef)
    const fetchImpl = getGatewayFetchImpl()
    const checkout = await createGateway(connection, (url, init) =>
      fetchImpl(url, { ...init, signal: linkCheckoutTimeoutSignal() })).createCheckout({
      amountMinor: depositStoredAmount(attempt.amount, attempt.currency), currency: attempt.currency, orderRef: attempt.orderRef,
      customer: { name: customer.name, email: customer.email ?? '', phone: customer.phone ?? undefined },
      callbackUrl: returnUrl, errorUrl: returnUrl, webhookUrl: connection.webhookUrl, language: 'EN',
    })
    const url = new URL(checkout.redirectUrl)
    if (url.protocol !== 'https:' || url.username || url.password) return { state: 'unknown', code: 'invalid_checkout_url' }
    if (checkout.currency && checkout.currency !== attempt.currency) return { state: 'unknown', code: 'currency_mismatch' }
    return { state: 'sent', code: 'ready', checkout }
  }
  const destination = (work.kind === 'sms' ? customer.phone : customer.email)?.trim()
  if (!destination || depositRecipientKey(destination) !== work.recipientKey || !attempt.paymentUrl) {
    return { state: 'cancelled', code: 'recipient_changed' }
  }
  const message = (work.locale === 'ar' ? 'رابط دفع عربون الحجز' : 'Booking deposit payment link') +
    '\n' + attempt.paymentUrl
  const context = systemTenant(work.tenantId, 'send deposit payment link')
  const metadata = { userId: work.requestedBy, entityType: 'service-deposit-link', entityId: attempt.id }
  const send = work.kind === 'sms'
    ? await sendSmsWithLogging({ ...metadata, to: destination, message }, context, { redact: true })
    : await sendEmailWithLogging({ ...metadata, to: destination, subject: message.split('\n')[0],
      body: '', textBody: message }, context, { redact: true })
  if (send.success) return { state: 'sent', code: 'delivered', messageId: send.messageId }
  if (send.issue?.code === 'DELIVERY_RATE_LIMITED') {
    return { state: work.attempts < 3 ? 'pending' : 'failed', code: 'quota' }
  }
  return { state: 'unknown', code: 'delivery_uncertain' }
}

export async function sweepDepositWork() {
  const tenantsWithWork = await withoutTenant(async tx => {
    await assertPrivilegedBypass(tx)
    const due = await tx.selectDistinct({ id: tenants.id }).from(serviceDepositWork)
      .innerJoin(tenants, eq(tenants.id, serviceDepositWork.tenantId))
      .where(and(
        or(and(eq(serviceDepositWork.state, 'pending'), lte(serviceDepositWork.availableAt, new Date())),
          and(eq(serviceDepositWork.state, 'processing'), lte(serviceDepositWork.lockedUntil, new Date())))))
      .orderBy(asc(tenants.id)).limit(20)
    const expired = await tx.selectDistinct({ id: tenants.id }).from(gatewayTransactions)
      .innerJoin(tenants, eq(tenants.id, gatewayTransactions.tenantId))
      .where(and(isNotNull(gatewayTransactions.depositId), eq(gatewayTransactions.status, 'pending'),
        lte(gatewayTransactions.depositExpiresAt, new Date())))
      .orderBy(asc(tenants.id)).limit(20)
    return [...new Set([...due, ...expired].map(({ id }) => id))]
  })
  for (const tenantId of tenantsWithWork) await runDepositWork(tenantId)
}

async function dispatchWaitlistWork(work: Work) {
  const context = systemTenant(work.tenantId, 'waitlist staff message')
  const key = and(eq(serviceDepositWork.tenantId,work.tenantId),eq(serviceDepositWork.id,work.id),
    eq(serviceDepositWork.version,work.version),eq(serviceDepositWork.state,'processing'))
  const recipient = await withTenant(context, async tx => {
    const [entry] = await tx.select().from(serviceWaitlistEntries).where(and(
      eq(serviceWaitlistEntries.tenantId,work.tenantId),eq(serviceWaitlistEntries.id,work.waitlistId!),
      eq(serviceWaitlistEntries.branchId,work.branchId),eq(serviceWaitlistEntries.state,'waiting')))
    const [job] = await tx.select().from(serviceDepositWork).where(key)
    if (!entry || !job?.lockedUntil || job.lockedUntil <= await bookingClock(tx) ||
      !await authorizeBooking(tx, { user: { tenantId: work.tenantId, id: work.requestedBy } }, entry.branchId)) return null
    const value = waitlistRecipient(work.kind,await waitlistContact(tx,entry))
    return value && depositRecipientKey(value)===work.recipientKey ? value : null
  })
  let result: WorkResult = {state:'cancelled',code:'recipient_changed'}
  if (recipient) {
    try {
      result = await boundedDelivery(async () => {
        const message=waitlistMessage(work.locale)
        const metadata={userId:work.requestedBy,entityType:'service-waitlist',entityId:work.waitlistId!}
        const send=work.kind==='sms'
          ? await sendSmsWithLogging({...metadata,to:'+'+recipient,message},context,{redact:true})
          : await sendEmailWithLogging({...metadata,to:recipient,subject:message,body:'',textBody:message},context,{redact:true})
        if(send.success)return {state:'sent',code:'delivered',messageId:send.messageId}
        if(send.issue?.code==='DELIVERY_RATE_LIMITED')return {state:work.attempts<3?'pending':'failed',code:'quota'}
        return {state:'unknown',code:'delivery_uncertain'}
      })
    } catch { result={state:'unknown',code:'delivery_uncertain'} }
  }
  await withTenant(context,tx=>tx.update(serviceDepositWork).set({state:result.state,resultCode:result.code,
    providerMessageId:result.messageId,lockedUntil:null,updatedAt:new Date(),
    availableAt:new Date(Date.now()+(result.state==='pending'?30_000*work.attempts:0))}).where(key))
}
