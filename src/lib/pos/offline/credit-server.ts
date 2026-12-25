import {randomUUID} from 'node:crypto'
import {NextResponse} from 'next/server'
import {z} from 'zod'
import {and,eq,gt,inArray,isNull,sql,desc} from 'drizzle-orm'
import {customers,tenants,settings,posOfflineActions as actions,posOfflineCreditAllocations as allocations,
  posOfflineCreditDecisions as decisions,posOfflineDevices as devices,posOfflineGrants as grants} from '@/lib/db/schema'
import {requireCompanyScreen,scopeOf} from '@/lib/branches/scope'
import {creditCapacity} from '@/lib/customers/credit-limit'
import {compareMoney,subMoney,sumMoney,addMoney,roundMoney} from '@/lib/money'
import {capKeys,creditDefaults,validCap} from './credit'
import {type Context,locked,retry,fail,deviceWhere} from './device'

const uuid=z.string().uuid().toLowerCase()
const reason=z.string().trim().min(1).max(500)
const sequence=z.string().regex(/^(0|[1-9]\d{0,18})$/)
export const assignSchema=z.object({
  currency:z.string().length(3),settingsRevision:sequence,reason,grantId:uuid.optional(),
  allocations:z.array(z.object({customerId:uuid,amount:z.string().max(15)}).strict()).min(1).max(250),
}).strict()
export const reconcileSchema=z.object({
  generationId:uuid,expectedState:z.literal('active'),finalSequence:sequence,
  confirmedActions:z.array(uuid).max(10000),decisionId:uuid,reason,
}).strict()

export async function assign(c:Context,request:Request,deviceId:string,input:z.infer<typeof assignSchema>){
  requireCompanyScreen(scopeOf(c.session))
  const {db,tenantId,userId}=c
  const device=await locked(c,deviceId)
  const {branchId}=device
  return retry(c,request,'offline.credit.assign',branchId,{deviceId,input},async key=>{
    if(device.storageGap||device.activeGenerationId)return fail(409,'CREDIT_RECONCILIATION_REQUIRED')
    const {currency,settingsRevision}=input
    const defaults=creditDefaults(currency)
    const [company]=await db.select({revision:tenants.posOfflineSettingsRevision,currency:tenants.currency})
      .from(tenants).where(eq(tenants.id,tenantId)).for('share')
    if(!defaults||company?.currency!==currency||String(company.revision)!==settingsRevision)return fail(409)
    const [grant]=await db.select({id:grants.id}).from(grants).where(and(eq(grants.tenantId,tenantId),
      eq(grants.branchId,branchId),eq(grants.deviceId,deviceId),eq(grants.grantVersion,device.grantVersion),
      input.grantId?eq(grants.id,input.grantId):undefined,isNull(grants.revokedAt),gt(grants.expiresAt,new Date())))
      .orderBy(desc(grants.expiresAt),grants.id).limit(1).for('share')
    if(!grant)return fail(409,'GRANT_UNAVAILABLE')
    const caps=await db.select({key:settings.key,value:settings.value}).from(settings)
      .where(and(eq(settings.tenantId,tenantId),inArray(settings.key,Object.values(capKeys))))
    const configured=new Map(caps.map(row=>[row.key,row.value]))
    const customerCap=caps.length?configured.get(capKeys.customerCap):defaults.customerCap
    const deviceCap=caps.length?configured.get(capKeys.deviceCap):defaults.deviceCap
    if(!customerCap||!deviceCap||!validCap(currency,customerCap)||!validCap(currency,deviceCap))return fail(409)
    const amounts=new Map(input.allocations.map(row=>[row.customerId,row.amount]))
    if(amounts.size!==input.allocations.length||input.allocations.some(({amount})=>
      !validCap(currency,amount)||compareMoney(amount,'0',currency)<=0))return fail(422)
    const total=sumMoney([...amounts.values()],currency)
    if(compareMoney(total,deviceCap,currency)>0)return fail(409,'DEVICE_CAP_EXCEEDED')
    const buyers=await db.select({id:customers.id,limit:customers.creditLimit,status:customers.blockStatus}).from(customers)
      .where(and(eq(customers.tenantId,tenantId),inArray(customers.id,[...amounts.keys()]),isNull(customers.archivedAt)))
      .orderBy(customers.id).for('update')
    if(buyers.length!==amounts.size)return fail(409,'CUSTOMER_ARCHIVED')
    const generationId=randomUUID()
    const rows=[]
    for(const {id,limit,status} of buyers){
      if(status==='full')return fail(409,'CUSTOMER_FULLY_BLOCKED')
      if(status==='credit_only')return fail(409,'CUSTOMER_CREDIT_BLOCKED')
      const amount=amounts.get(id)!
      const room=await creditCapacity(db,{tenantId,customerId:id,currency,limit,increase:amount,mode:'allocation'})
      if(!room||room.remaining===null||compareMoney(addMoney(room.reserved,amount,currency),customerCap,currency)>0)
        return fail(409,'CREDIT_LIMIT_EXCEEDED')
      const available=addMoney(room.remaining,room.reserved,currency)
      rows.push({tenantId,deviceId,branchId,generationId,grantId:grant.id,customerId:id,currency,
        settingsRevision:BigInt(settingsRevision),assignedAmount:amount,assignedBy:userId,deviceCap,
        customerCap:compareMoney(available,customerCap,currency)<0?available:customerCap})
    }
    await db.update(devices).set({activeGenerationId:generationId,activeDeviceCap:deviceCap}).where(deviceWhere(c,deviceId))
    const saved=await db.insert(allocations).values(rows).returning({allocationId:allocations.id,
      customerId:allocations.customerId,customerCap:allocations.customerCap,amount:allocations.assignedAmount})
    await db.insert(decisions).values(saved.map(row=>({tenantId,branchId,deviceId,allocationId:row.allocationId,
      decisionId:'assign:'+key+':'+row.customerId,
      outcome:'assigned',actorId:userId,amount:row.amount,reason:input.reason})))
    return NextResponse.json({generationId,deviceCap,currency,settingsRevision,grantId:grant.id,
      consumed:roundMoney('0',currency),remaining:total,allocations:saved})
  })
}

export async function reconcile(c:Context,request:Request,deviceId:string,input:z.infer<typeof reconcileSchema>){
  requireCompanyScreen(scopeOf(c.session))
  const {db,tenantId,userId}=c
  const device=await locked(c,deviceId)
  const {branchId}=device
  return retry(c,request,'offline.credit.reconcile',branchId,{deviceId,input},async()=>{
    const unresolved=()=>fail(409,'EXPOSURE_UNRESOLVED')
    if(device.storageGap||device.activeGenerationId!==input.generationId||String(device.lastReceivedSequence)!==input.finalSequence)return unresolved()
    const [evidence]=await db.select({
      count:sql<string>`count(distinct ${actions.deviceSequence})::text`,
      pending:sql<boolean>`bool_or(${actions.state} not in ('confirmed','resolved'))`,
    }).from(actions).innerJoin(devices,and(eq(devices.tenantId,tenantId),eq(devices.id,actions.deviceId),
      eq(devices.branchId,actions.branchId))).where(and(eq(actions.tenantId,tenantId),eq(devices.installationId,device.installationId)))
    if(evidence.pending||evidence.count!==input.finalSequence)return unresolved()
    const active=and(eq(allocations.tenantId,tenantId),eq(allocations.branchId,branchId),eq(allocations.deviceId,deviceId),
      eq(allocations.generationId,input.generationId),isNull(allocations.reconciledAt))
    const buyers=await db.select({id:allocations.customerId}).from(allocations).where(active)
    if(!buyers.length)return unresolved()
    await db.select({id:customers.id}).from(customers)
      .where(and(eq(customers.tenantId,tenantId),inArray(customers.id,buyers.map(row=>row.id))))
      .orderBy(customers.id).for('update')
    const rows=await db.select().from(allocations).where(active).orderBy(allocations.customerId).for('update')
    if(!rows.length)return unresolved()
    // The register freezes every local debit, including a manager's subsequent
    // rejection and any sibling assignment already retired with its grant.
    const posted=await db.select({id:actions.id,allocationId:actions.allocationId,amount:actions.amount,
      saleId:actions.saleId,state:actions.state}).from(actions).innerJoin(allocations,and(
        eq(allocations.tenantId,tenantId),eq(allocations.branchId,branchId),eq(allocations.deviceId,deviceId),
        eq(allocations.id,actions.allocationId),eq(allocations.generationId,input.generationId)))
      .where(and(eq(actions.tenantId,tenantId),eq(actions.branchId,branchId),eq(actions.deviceId,deviceId)))
    const ids=new Set(input.confirmedActions)
    if(posted.length!==ids.size||ids.size!==input.confirmedActions.length||
      posted.some(row=>!row.amount||!ids.has(row.id)||
        !(row.state==='confirmed'&&row.saleId||row.state==='resolved'&&!row.saleId)))return unresolved()
    const currency=rows[0].currency
    const changes=rows.map(row=>{
      const confirmed=sumMoney(posted.filter(p=>p.state==='confirmed'&&p.allocationId===row.id).map(p=>p.amount!),currency)
      if(compareMoney(confirmed,row.consumedAmount,currency)!==0)return unresolved()
      return {tenantId,branchId,deviceId,allocationId:row.id,actorId:userId,reason:input.reason,
        decisionId:'release:'+input.decisionId+':'+row.customerId,outcome:'released',
        amount:subMoney(row.assignedAmount,confirmed,currency)}
    })
    await db.insert(decisions).values(changes)
    await db.update(allocations).set({state:'released',releasedAmount:sql`assigned_amount-consumed_amount`,
      archivedBy:userId,archivedAt:sql`now()`,reconciledAt:sql`now()`}).where(active)
    await db.update(devices).set({activeGenerationId:null,activeDeviceCap:null}).where(deviceWhere(c,deviceId))
    return NextResponse.json({generationId:input.generationId,state:'released',currency,
      released:sumMoney(changes.map(row=>row.amount),currency),consumed:sumMoney(rows.map(row=>row.consumedAmount),currency),
      unresolved:roundMoney('0',currency)})
  })
}

/** Called inside the original checkout transaction, after locking the buyer and before INV. */
export async function consumeReservation(db:Context['db'],{tenantId,actorId,credit,customerId,amount,currency}:{
  tenantId:string,actorId:string,credit:import('./settlement').ReservedCredit,customerId:string,amount:string,currency:string
}){
  if(credit.customerId!==customerId||credit.currency!==currency||!validCap(currency,credit.amount)||
    compareMoney(credit.amount,amount,currency)!==0)return false
  const {branchId,deviceId,generationId,allocationId,actionId}=credit
  const where=and(eq(allocations.tenantId,tenantId),eq(allocations.branchId,branchId),
    eq(allocations.deviceId,deviceId),eq(allocations.generationId,generationId),eq(allocations.id,allocationId),
    eq(allocations.customerId,customerId),eq(allocations.currency,currency),isNull(allocations.reconciledAt))
  const [row]=await db.select().from(allocations).where(where).for('update')
  if(!row)return false
  const used=addMoney(row.consumedAmount,amount,currency)
  if(compareMoney(used,row.assignedAmount,currency)>0)return false
  await db.insert(decisions).values({tenantId,branchId,deviceId,allocationId,actorId,amount,
    decisionId:'consume:'+actionId,outcome:'consumed',reason:'Original offline sale'})
  await db.update(allocations).set({consumedAmount:used}).where(where)
  return true
}
