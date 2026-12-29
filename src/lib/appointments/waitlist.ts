import { and, eq, inArray, isNull, sql, asc } from 'drizzle-orm'
import { z } from 'zod'
import { customers, serviceWaitlistEntries as entries, serviceDepositWork, serviceAppointmentEvents, tenants } from '@/lib/db/schema'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { hashRequest, runIdempotentWrite, AbortWrite } from '@/lib/idempotency/server'
import { logActivityTx } from '@/lib/utils/activity-log'
import { bookingResourceIdSchema as uuid, bookingCreateSchema } from '@/lib/validation/schemas/service-appointments'
import { branchFilter, visibleRow, type BranchScope } from '@/lib/branches/scope'
import { authorizeBooking } from './booking/access'
import { bookingFailure, bookingSuccess, setBookingLockTimeout } from './booking/http'
import { bookingClock, createBooking, prepareBooking } from './booking/create'
import { checkBookingCalendar } from './booking/calendar'
import { bookingLocalDate, bookingDateWindow } from './booking/time'
import { readBookingBranch } from './booking/read'
import { readServiceLines } from './booking/services'
import { lockBookingStaffKey } from './booking/transaction'
import { depositRecipientKey } from './deposits/payment-link'
import { normalizeGccPhone } from '@/lib/utils/phone'
import { toGccCountryCode } from '@/lib/utils/countries'

const common = { branchId: uuid, preferredDate: z.iso.date() }
export const waitlistQuery = z.strictObject(common)
export const waitlistJoinSchema = z.strictObject({ ...common, itemId: uuid, customerId: uuid.optional(),
  contactName: z.string().trim().max(200).optional(), phone: z.string().trim().max(40).optional(),
  email: z.email().max(254).optional() }).refine(v => !!(v.customerId || v.phone || v.email))
export const waitlistWithdrawSchema = z.strictObject({ entryId: uuid, version: z.number().int().positive() })
export const waitlistMatchSchema = z.strictObject({ ...common, staffUserId: uuid, scheduledDate: z.iso.date(),
  scheduledTime: z.string().regex(/^\d{2}:\d{2}$/), availableMinutes: z.coerce.number().int().positive().max(1440) })
export const waitlistPromoteSchema = z.strictObject({ version: z.number().int().positive(), confirmed: z.literal(true), booking: bookingCreateSchema })
export const waitlistMessageSchema = z.strictObject({ version: z.number().int().positive(), channel: z.enum(['sms','email','whatsapp']),
  locale: z.enum(['ar','en']) })

type Entry = typeof entries.$inferSelect
type Contact = { phone?: string | null; email?: string | null }
function phoneKey(value?: string | null) {
  const digits = value?.replace(/[\s()+-]/g, '') ?? ''
  return /^\d{8,15}$/.test(digits) ? digits.replace(/^00/, '') : null
}
async function countryPhone(tx: TenantDb, tenantId: string) {
  const [tenant] = await tx.select({ country: tenants.country }).from(tenants).where(eq(tenants.id, tenantId))
  const country = toGccCountryCode(tenant?.country)
  return (value?: string | null) => value ? normalizeGccPhone(value, country ?? undefined)?.slice(1) ?? null : null
}
function emailKey(value?: string | null) { return value?.trim().toLowerCase() || null }
function sharesContact(a: Contact, b: Contact) {
  return !!(phoneKey(a.phone) && phoneKey(a.phone) === phoneKey(b.phone) ||
    emailKey(a.email) && emailKey(a.email) === emailKey(b.email))
}
type WaitlistPerson = { id: string; name: string; phone: string | null; mobile: string | null; email: string | null }

const personColumns = {
  id: customers.id, name: customers.name, phone: customers.phone,
  mobile: customers.mobilePhone, email: customers.email,
}

/** The customer of the company with that identifier, read by its key. */
async function customerById(tx: TenantDb, tenantId: string, id: string): Promise<WaitlistPerson | null> {
  const normalize = await countryPhone(tx, tenantId)
  const [row] = await tx.select(personColumns).from(customers).where(and(
    eq(customers.tenantId, tenantId), eq(customers.id, id), isNull(customers.archivedAt)))
  return row ? { ...row, phone: normalize(row.phone), mobile: normalize(row.mobile) } : null
}

/** The customers of the company, read once for the request. */
async function companyCustomers(tx: TenantDb, tenantId: string): Promise<WaitlistPerson[]> {
  const normalize = await countryPhone(tx, tenantId)
  const rows = await tx.select(personColumns).from(customers)
    .where(and(eq(customers.tenantId, tenantId), isNull(customers.archivedAt)))
  return rows.map(row => ({ ...row, phone: normalize(row.phone), mobile: normalize(row.mobile) }))
}

/**
 * The customers of the company that the waitlist of a request needs.
 *
 * The customer an entry names is read by its identifier (the key of the row).
 * The entries that carry only a contact are matched against the customers of
 * the company, and that list is read ONCE for the request: a request that
 * walks twenty released appointments and fifteen waiting entries does not walk
 * the customers of the company twenty times.
 */
async function waitlistPeople(tx: TenantDb, tenantId: string, entries: Entry[]): Promise<WaitlistPerson[]> {
  const normalize = await countryPhone(tx, tenantId)
  const ids = [...new Set(entries.map(entry => entry.customerId).filter((id): id is string => !!id))]
  const named = ids.length
    ? await tx.select(personColumns).from(customers).where(and(
      eq(customers.tenantId, tenantId), isNull(customers.archivedAt), inArray(customers.id, ids)))
    : []
  const others = entries.some(entry => !entry.customerId)
    ? await companyCustomers(tx, tenantId)
    : []
  const rows = [...named, ...others.filter(row => !ids.includes(row.id))]
  return rows.map(row => ({ ...row, phone: normalize(row.phone), mobile: normalize(row.mobile) }))
}

export async function waitlistContact(tx: TenantDb, entry: Entry, people?: WaitlistPerson[]) {
  const rows = people ?? (entry.customerId
    ? [await customerById(tx, entry.tenantId, entry.customerId)].filter((row): row is WaitlistPerson => !!row)
    : await waitlistPeople(tx, entry.tenantId, [entry]))
  const candidates = entry.customerId ? rows.filter(row => row.id === entry.customerId) :
    rows.filter(row => sharesContact(entry, { phone: row.mobile || row.phone, email: row.email }))
  if (candidates.length > 1) return null
  const person = candidates[0]
  if (entry.customerId && !person) return null
  return { customerId: person?.id ?? null, name: person?.name ?? entry.contactName ?? '',
    phone: person ? person.mobile || person.phone : entry.phone, email: person ? person.email : entry.email }
}
async function queueLock(tx: TenantDb, tenantId: string) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${'service-waitlist:' + tenantId}, 0))`)
}
const byEntry = (tenantId: string, id: string) => and(eq(entries.tenantId, tenantId), eq(entries.id, id))
async function write(tx: TenantDb, session: TenantSessionContext, scope: BranchScope, branchId: string, key: string,
  action: string, intent: unknown, resource: Record<string,string>, handler: (actorId: string) => Promise<ReturnType<typeof bookingSuccess>>) {
  const tenantId = session.user.tenantId
  const access = await authorizeBooking(tx, session, branchId)
  if (!access) return bookingFailure('NOT_FOUND',404)
  await setBookingLockTimeout(tx)
  const operation = 'service-waitlist:' + action
  const response = await runIdempotentWrite(tx, { tenantId, key, scope: operation, userId: access.actor.id, membershipId: access.actor.membershipId,
    membershipActive: true, routeResources: resource, requestHash: hashRequest(operation, resource, intent) },
  async () => {
    const fresh = await authorizeBooking(tx,session,branchId)
    if (!fresh) return bookingFailure('NOT_FOUND',404)
    return handler(fresh.actor.id)
  }, { scope: access.scope, operationBranch: () => branchId,
    authorizeReplay: async evidence => evidence.branchId === branchId && await authorizeBooking(tx,session,branchId)
      ? null : bookingFailure('REPLAY_FORBIDDEN',403) })
  response.headers.set('Cache-Control', 'private, no-store')
  return response
}
async function audit(tx: TenantDb, tenantId: string, actorId: string, id: string, action: 'create' | 'update') {
  await logActivityTx(tx,{ tenantId,userId:actorId,entityType:'service-waitlist',entityId:id,action })
}
export async function joinWaitlist(tx: TenantDb, session: TenantSessionContext, scope: BranchScope, key: string, input: z.infer<typeof waitlistJoinSchema>) {
  const tenantId = session.user.tenantId
  return write(tx,session,scope,input.branchId,key,'join',input,{ branchId:input.branchId },async actor => {
    await queueLock(tx,tenantId)
    if (!await authorizeBooking(tx,session,input.branchId)) return bookingFailure('NOT_FOUND',404)
    const zone = await readBookingBranch(tx,tenantId,input.branchId)
    const now = await bookingClock(tx)
    if (!zone || input.preferredDate < bookingLocalDate(now,zone.branchZone) ||
      input.preferredDate > bookingDateWindow(now,zone.tenantZone).last ||
      !(await readServiceLines(tx,tenantId,[input.itemId]))) return bookingFailure('INVALID_INPUT',422)
    const people = input.customerId
      ? [await customerById(tx, tenantId, input.customerId)].filter((row): row is WaitlistPerson => !!row)
      : await companyCustomers(tx, tenantId)
    const normalize = await countryPhone(tx, tenantId)
    const submitted = { ...input, phone: normalize(input.phone) }
    const matched = people.filter(row => input.customerId ? row.id === input.customerId :
      sharesContact(submitted,{phone:row.mobile || row.phone,email:row.email}))
    if (matched.length > 1 || (input.customerId && !matched.length)) return bookingFailure('NOT_FOUND',404)
    const person = matched[0]
    const contact = person ? {phone:person.mobile || person.phone,email:person.email} : submitted
    if (!person && !phoneKey(contact.phone) && !emailKey(contact.email)) return bookingFailure('INVALID_INPUT',422)
    const identityKey = person ? 'customer:' + person.id : phoneKey(contact.phone) ? 'phone:' + phoneKey(contact.phone) : 'email:' + emailKey(contact.email)
    const waiting = await tx.select().from(entries).where(and(eq(entries.tenantId,tenantId),eq(entries.itemId,input.itemId),
      eq(entries.preferredDate,input.preferredDate),eq(entries.state,'waiting')))
    const duplicate = waiting.find(row => row.identityKey === identityKey || (person && row.customerId === person.id) || sharesContact(row,contact))
    if (duplicate) {
      if (duplicate.branchId !== input.branchId) return bookingFailure('WAITLIST_CONFLICT',409)
      return bookingSuccess({id:duplicate.id,version:duplicate.version,state:duplicate.state})
    }
    const [row] = await tx.insert(entries).values({ tenantId,branchId:input.branchId,itemId:input.itemId,
      preferredDate:input.preferredDate,customerId:person?.id,createdBy:actor,contactName:person?.name ?? input.contactName,
      phone:phoneKey(contact.phone),email:emailKey(contact.email),identityKey,state:'waiting' }).returning()
    await audit(tx,tenantId,actor,row.id,'create')
    return bookingSuccess({id:row.id,version:row.version,state:row.state},201)
  })
}
export async function listWaitlist(tx: TenantDb, session: TenantSessionContext, scope: BranchScope, input: z.infer<typeof waitlistQuery>,
  people?: WaitlistPerson[]) {
  const tenantId = session.user.tenantId
  if (!await authorizeBooking(tx,session,input.branchId)) return bookingFailure('NOT_FOUND',404)
  const rows = await tx.select().from(entries).where(and(eq(entries.tenantId,tenantId),eq(entries.branchId,input.branchId),
    branchFilter(scope,entries.branchId),eq(entries.preferredDate,input.preferredDate),eq(entries.state,'waiting'))).orderBy(asc(entries.joinedAt),asc(entries.id))
  const loaded = people ?? await waitlistPeople(tx, tenantId, rows)
  return bookingSuccess({ rows: await Promise.all(rows.map(async row => {
    const [work] = await tx.select({ state: serviceDepositWork.state }).from(serviceDepositWork)
      .where(and(eq(serviceDepositWork.tenantId, tenantId),eq(serviceDepositWork.waitlistId,row.id)))
      .orderBy(sql`${serviceDepositWork.createdAt} desc`,sql`${serviceDepositWork.id} desc`).limit(1)
    const service = (await readServiceLines(tx, tenantId, [row.itemId]))?.[0]
    return {id:row.id,version:row.version,itemId:row.itemId,serviceName:service?.serviceName,
      joinedAt:row.joinedAt,contact:await waitlistContact(tx,row,loaded),delivery:work?.state}
  })) })
}
export async function withdrawWaitlist(tx: TenantDb, session: TenantSessionContext,scope:BranchScope,key:string,input:z.infer<typeof waitlistWithdrawSchema>) {
  const where=byEntry(session.user.tenantId,input.entryId)
  const [hint]=await tx.select().from(entries).where(where)
  if (!hint||!visibleRow(scope,hint)) return bookingFailure('NOT_FOUND',404)
  return write(tx,session,scope,hint.branchId,key,'withdraw',input,{entryId:hint.id},async actor=>{
    await queueLock(tx,hint.tenantId)
    if (!await authorizeBooking(tx,session,hint.branchId)) return bookingFailure('NOT_FOUND',404)
    const [row]=await tx.update(entries).set({state:'withdrawn',version:input.version+1,updatedAt:new Date()})
      .where(and(where,eq(entries.version,input.version),eq(entries.state,'waiting'))).returning()
    if (!row) return bookingFailure('WAITLIST_CHANGED',409)
    await audit(tx,hint.tenantId,actor,row.id,'update')
    return bookingSuccess({id:row.id,state:row.state,version:row.version})
  })
}
export async function matchWaitlist(tx: TenantDb,session:TenantSessionContext,scope:BranchScope,input:z.infer<typeof waitlistMatchSchema>,
  people?: WaitlistPerson[]) {
  const tenantId=session.user.tenantId
  const list=await listWaitlist(tx,session,scope,input,people)
  if (!list.ok) return list
  const {rows}=await list.json() as { rows: {id:string;version:number;itemId:string;joinedAt:string;contact:Awaited<ReturnType<typeof waitlistContact>>}[] }
  const result=[]
  for(const row of rows){
    if(!row.contact) continue
    const intent={branchId:input.branchId,staffUserId:input.staffUserId,scheduledDate:input.scheduledDate,
      scheduledTime:input.scheduledTime,customerId:row.contact.customerId ?? row.id,serviceItemIds:[row.itemId]}
    const plan=await prepareBooking(tx,tenantId,intent)
    if(plan.response || plan.timing.startsAt<=await bookingClock(tx) ||
      bookingLocalDate(plan.timing.startsAt,plan.interval.branchZone)!==input.preferredDate ||
      plan.times.durationMinutes+plan.times.bufferMinutes>input.availableMinutes ||
      !await checkBookingCalendar(tx,tenantId,plan.interval)) continue
    result.push({...row,slot: { ...intent, customerId: row.contact.customerId ?? '' },
      booking:row.contact.customerId ? {...intent,previewRevision:plan.previewRevision}:null})
  }
  return bookingSuccess({rows:result})
}
export async function promoteWaitlist(tx:TenantDb,session:TenantSessionContext,scope:BranchScope,id:string,key:string,input:z.infer<typeof waitlistPromoteSchema>){
  const tenantId=session.user.tenantId
  const where=byEntry(tenantId,id)
  const [hint]=await tx.select().from(entries).where(where)
  if(!hint||!visibleRow(scope,hint)) return bookingFailure('NOT_FOUND',404)
  return write(tx,session,scope,hint.branchId,key,'promote',input,{entryId:id},async actor=>{
    await lockBookingStaffKey(tx,tenantId,input.booking.staffUserId)
    await queueLock(tx,tenantId)
    const [row]=await tx.select().from(entries).where(where)
    if(!row || row.state!=='waiting' || row.version!==input.version) return bookingFailure('WAITLIST_CHANGED',409)
    const contact=await waitlistContact(tx,row)
    const person=await customerById(tx,tenantId,input.booking.customerId)
    if(!person || (contact?.customerId ? contact.customerId!==person.id : !sharesContact(row,{phone:person.mobile||person.phone,email:person.email})) ||
      input.booking.branchId!==row.branchId || input.booking.serviceItemIds.length!==1 || input.booking.serviceItemIds[0]!==row.itemId)
      return bookingFailure('WAITLIST_CHANGED',409)
    const plan=await prepareBooking(tx,tenantId,input.booking)
    if(plan.response || bookingLocalDate(plan.timing.startsAt,plan.interval.branchZone)!==row.preferredDate)
      return bookingFailure('WAITLIST_CHANGED',409)
    const access=await authorizeBooking(tx,session,row.branchId)
    if(!access) return bookingFailure('NOT_FOUND',404)
    const response=await createBooking(tx,session,access.scope,key,input.booking)
    if(!response.ok) throw new AbortWrite(response)
    const booking=await response.json() as {id:string}
    await tx.execute(sql`select set_config('app.waitlist_appointment_id', ${booking.id}, true)`)
    const [updated]=await tx.update(entries).set({state:'booked',version:row.version+1,updatedAt:new Date()})
      .where(and(where,eq(entries.state,'waiting'),eq(entries.version,input.version))).returning()
    if(!updated || updated.appointmentId!==booking.id) throw new AbortWrite(bookingFailure('WAITLIST_CHANGED',409))
    await audit(tx,tenantId,actor,id,'update')
    return bookingSuccess({id,appointmentId:booking.id,state:'booked',version:updated.version},201)
  })
}
export async function messageWaitlist(tx:TenantDb,session:TenantSessionContext,scope:BranchScope,id:string,key:string,input:z.infer<typeof waitlistMessageSchema>){
  const tenantId=session.user.tenantId
  const where=byEntry(tenantId,id)
  const [hint]=await tx.select().from(entries).where(where)
  if(!hint||!visibleRow(scope,hint)) return bookingFailure('NOT_FOUND',404)
  return write(tx,session,scope,hint.branchId,key,'message',input,{entryId:id},async actor=>{
    await queueLock(tx,tenantId)
    if (!await authorizeBooking(tx,session,hint.branchId)) return bookingFailure('NOT_FOUND',404)
    const [row]=await tx.select().from(entries).where(where)
    if(!row || row.state!=='waiting' || row.version!==input.version) return bookingFailure('WAITLIST_CHANGED',409)
    const contact=await waitlistContact(tx,row)
    const recipient=input.channel==='email'?emailKey(contact?.email):phoneKey(contact?.phone)
    if(!recipient) return bookingFailure('DEPOSIT_CONTACT_REQUIRED',422)
    if(input.channel==='whatsapp') return bookingSuccess({id,url:'https://wa.me/'+recipient+'?text='+encodeURIComponent(waitlistMessage(input.locale))})
    await tx.insert(serviceDepositWork).values({tenantId,branchId:row.branchId,operationId:key,requestedBy:actor,
      waitlistId:id,kind:input.channel,locale:input.locale,recipientKey:depositRecipientKey(recipient),
      state:'pending',availableAt:new Date()}).onConflictDoNothing()
    await audit(tx,tenantId,actor,id,'update')
    return bookingSuccess({id,state:'queued'},202)
  })
}
export function waitlistMessage(locale:string|null){return locale==='ar'?'يتوفر موعد محتمل. يرجى التواصل مع الاستقبال لتأكيد الحجز.':'An appointment may be available. Please contact reception to confirm your booking.'}
export function waitlistRecipient(channel:string,contact:Awaited<ReturnType<typeof waitlistContact>>){
  return channel==='email'?emailKey(contact?.email):phoneKey(contact?.phone)
}

/** Derive released intervals from the existing appointment history. Never reserve them. */
export async function suggestReleasedWaitlist(tx:TenantDb,session:TenantSessionContext,scope:BranchScope,input:z.infer<typeof waitlistQuery>){
  if(!await authorizeBooking(tx,session,input.branchId))return bookingFailure('NOT_FOUND',404)
  const tenantId=session.user.tenantId
  const zone=await readBookingBranch(tx,tenantId,input.branchId)
  if(!zone)return bookingFailure('NOT_FOUND',404)
  const now=await bookingClock(tx)
  const events=await tx.select().from(serviceAppointmentEvents).where(and(eq(serviceAppointmentEvents.tenantId,tenantId),
    sql`((${serviceAppointmentEvents.kind} in ('cancelled','no_show') AND
      ${serviceAppointmentEvents.branchId} = ${input.branchId} AND ${serviceAppointmentEvents.blockedUntil} > ${now.toISOString()}) OR
      (${serviceAppointmentEvents.kind} = 'moved' AND EXISTS (
        SELECT 1 FROM service_appointment_events prior WHERE prior.tenant_id = ${serviceAppointmentEvents.tenantId}
        AND prior.appointment_id = ${serviceAppointmentEvents.appointmentId} AND prior.version = ${serviceAppointmentEvents.version} - 1
        AND prior.branch_id = ${input.branchId} AND prior.blocked_until > ${now.toISOString()})))`))
    .orderBy(asc(serviceAppointmentEvents.recordedAt)).limit(100)
  const results=new Map<string,{id:string;joinedAt:string}>()
  // The customers of the company are read ONCE for the request: the walk of
  // the released appointments does not read them again for every event.
  const waiting=await tx.select().from(entries).where(and(eq(entries.tenantId,tenantId),
    eq(entries.branchId,input.branchId),eq(entries.preferredDate,input.preferredDate),eq(entries.state,'waiting')))
  const people=await waitlistPeople(tx,tenantId,waiting)
  for(const event of events){
    const [prior]=event.kind==='moved'?await tx.select().from(serviceAppointmentEvents).where(and(
      eq(serviceAppointmentEvents.tenantId,tenantId),eq(serviceAppointmentEvents.appointmentId,event.appointmentId),
      eq(serviceAppointmentEvents.version,event.version-1))):[event]
    if(!prior || prior.branchId!==input.branchId || bookingLocalDate(prior.startsAt,zone.branchZone)!==input.preferredDate)continue
    const start=new Date(Math.max(prior.startsAt.getTime(), Math.ceil((now.getTime()+1000)/60000)*60000))
    const availableMinutes=Math.floor((prior.blockedUntil.getTime()-start.getTime())/60000)
    if(availableMinutes<=0)continue
    const parts=new Intl.DateTimeFormat('en-GB',{timeZone:zone.tenantZone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(start)
    const response=await matchWaitlist(tx,session,scope,{...input,staffUserId:prior.staffUserId,
      scheduledDate:bookingLocalDate(start,zone.tenantZone),scheduledTime:parts,availableMinutes},people)
    if(!response.ok)continue
    const {rows}=await response.json() as {rows:{id:string;joinedAt:string}[]}
    for(const row of rows)if(!results.has(row.id))results.set(row.id,row)
  }
  return bookingSuccess({rows:[...results.values()].sort((a,b)=>a.joinedAt.localeCompare(b.joinedAt)||a.id.localeCompare(b.id))})
}
