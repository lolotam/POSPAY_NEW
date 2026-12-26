import { z } from 'zod'
import { discountTypeSchema } from './common'
import { validCap } from '@/lib/pos/offline/credit'
import { orderTypeValues } from './common'
import { withScheduledServiceGuard } from '@/lib/pos/delivery/scheduling'
import { validateStationPartition } from '@/lib/pos/offline/station-receipts'

export const idleSettings = z.object({
  expectedRevision: z.string().regex(/^(0|[1-9]\d{0,18})$/),
  currency: z.enum(['KWD', 'BHD', 'OMR', 'SAR', 'AED', 'QAR']),
  idleMinutes: z.number().int().positive().max(2147483647).optional(),
  credit: z.object({ customerCap: z.string(), deviceCap: z.string() }).strict().optional(),
  reason: z.string().trim().min(1).max(500),
}).strict().refine(input => input.idleMinutes !== undefined || input.credit !== undefined)

const uuid=z.string().uuid()
export const branchQuery=z.object({branchId:uuid}).strict()
export const deviceParam=z.object({deviceId:uuid}).strict()
export const credentialParam=z.object({credentialId:uuid}).strict()
const target=branchQuery.extend({posProfileId:uuid})
const encoded=z.string().regex(/^[A-Za-z0-9_-]+$/)
export const proof=z.object({challengeId:uuid,challenge:encoded.length(43),deviceProof:encoded.length(86)}).strict()
export const ceremony=z.discriminatedUnion('purpose',[
  target.extend({purpose:z.literal('enroll'),keyThumbprint:z.string().regex(/^[a-f0-9]{64}$/)}),
  deviceParam.extend({purpose:z.literal('credential_register'),replace:uuid.optional()}),
  deviceParam.extend({purpose:z.enum(['credential_assert','grant_issue','prepare','sync'])}),
])
export const enrollment=proof.extend({...target.shape,label:z.string().trim().min(1).max(100),
  publicKey:z.object({kty:z.literal('EC'),crv:z.literal('P-256'),x:encoded.length(43),y:encoded.length(43)}).strict()})
export const retirement=z.object({expectedGrantVersion:z.number().int().positive(),reason:z.string().trim().min(1).max(500)}).strict()
export const transition=retirement.extend({...target.shape,...proof.shape})
export const personal=proof.extend({deviceId:uuid,wrapVerified:z.literal(true).optional(),
  response:z.object({id:encoded.max(2048),rawId:encoded.max(2048),type:z.literal('public-key'),
    clientExtensionResults:z.object({prf:z.object({enabled:z.boolean()}).strict().optional()}).strict(),
    response:z.object({clientDataJSON:encoded.max(8192),attestationObject:encoded.max(65536).optional(),
      authenticatorData:encoded.max(8192).optional(),signature:encoded.max(256).optional(),userHandle:encoded.nullish()}).strict()}).strict()})
export const grantRequest=proof.extend({deviceId:uuid,credentialId:uuid,signInProof:uuid,orderEntry:z.literal(true).optional()})
export const downloadRequest=proof.extend({deviceId:uuid,grantId:uuid,grant:z.string().min(1).max(8192),openingId:uuid})
const counters=z.object({device:z.number().int().nonnegative().safe(),receipt:z.number().int().nonnegative().safe()}).strict()
export const readyRequest=downloadRequest.extend({manifest:z.string().min(1).max(8192),snapshotId:uuid,counters,
  checks:z.object({shell:z.literal(true),storage:z.literal(true),credential:z.literal(true),secure:z.literal(true)}).strict()})
export const gapRequest=z.object({gapId:uuid,decisionId:uuid,decision:z.enum(['retire','restore']),reason:z.string().trim().min(1).max(500),
  evidence:z.string().trim().min(1).max(2000),proof:proof.optional(),counters:counters.optional()}).strict()
import {preparedLine} from './restaurant'
import {offlineServiceRemoveBody} from './service-charge'
const header=z.object({orderType:z.enum(orderTypeValues),customerId:uuid.nullish(),tableId:uuid.nullish(),
  deliveryAddress:z.string().max(500).nullish(),deliveryPhone:z.string().max(20).nullish(),deliveryNotes:z.string().max(1000).nullish()}).strict()
const handoffState=z.enum(['unspecified','handed','not_handed','uncertain'])
const handoffEntry=z.object({revision:z.number().int().positive(),reportedAt:z.string().datetime(),disposition:handoffState}).strict()
const handoffHistory=z.array(handoffEntry).min(1).max(500)
const stationPrintEvidence=z.object({status:z.enum(['unclaimed','reserved','claimed']),updatedAt:z.string().datetime().optional()}).strict()
const stationLabel=z.string().min(1).refine(value=>value.trim().length>0)
const stationItem=z.object({restaurantOrderItemId:uuid,itemName:z.string(),quantity:z.number().int().positive(),
  notes:z.string().nullish(),modifiers:z.array(z.object({id:uuid,name:z.string().optional()}).strict())}).strict()
const stationPortion=z.object({stationId:uuid,stationName:stationLabel,stationNameAr:stationLabel,isGeneral:z.boolean(),
  routingSourceVersion:z.literal(1),routingRevision:z.number().int().nonnegative(),items:z.array(stationItem).min(1).max(500),
  history:handoffHistory,print:stationPrintEvidence}).strict()
const frozenStationPortion=z.object({stationId:uuid,stationName:stationLabel,stationNameAr:stationLabel,isGeneral:z.boolean(),
  routingSourceVersion:z.literal(1),routingRevision:z.number().int().nonnegative(),itemIds:z.array(uuid).min(1).max(500),
  frozenRevision:z.number().int().positive(),disposition:handoffState,history:handoffHistory,
  historyDigest:z.string().regex(/^[a-f0-9]{64}$/),print:stationPrintEvidence}).strict()
const frozenBatch=z.object({batchId:uuid,frozenRevision:z.number().int().positive(),disposition:handoffState,
 history:handoffHistory,historyDigest:z.string().regex(/^[a-f0-9]{64}$/),evidenceDigest:z.string().regex(/^[a-f0-9]{64}$/),
 routingVersion:z.literal(1).optional(),routingRevision:z.number().int().nonnegative().optional(),
 portions:z.array(frozenStationPortion).min(1).max(100).optional(),
 deviceSignature:encoded.length(86)}).strict().refine(value=>{
  const present=[value.routingVersion!==undefined,value.routingRevision!==undefined,value.portions!==undefined]
  if(!present.some(Boolean))return true
  if(!present.every(Boolean))return false
  const portions=value.portions!
  if(new Set(portions.map(portion=>portion.stationId.toLowerCase())).size!==portions.length)return false
  return portions.every(portion=>{
    const last=portion.history[portion.history.length-1]
    return !!last&&portion.frozenRevision===last.revision&&portion.disposition===last.disposition&&
      portion.routingRevision===value.routingRevision
  })
})
const submission=z.object({batchId:uuid,clientOrderId:uuid,submittedAt:z.string().datetime(),orderType:header.shape.orderType,
 tableName:z.string().nullish(),serverName:z.string().nullish(),history:handoffHistory,
 routingVersion:z.literal(1).optional(),routingRevision:z.number().int().nonnegative().optional(),
 portions:z.array(stationPortion).min(1).max(100).optional(),
 items:z.array(z.object({restaurantOrderItemId:uuid,itemName:z.string(),notes:z.string().nullish(),quantity:z.number().int().positive(),
 modifiers:z.array(z.object({id:uuid,name:z.string().optional()}).strict())}).strict()).min(1).max(500)}).strict().refine(value=>{
  const present=[value.routingVersion!==undefined,value.routingRevision!==undefined,value.portions!==undefined]
  if(!present.some(Boolean))return true
  if(!present.every(Boolean))return false
  return validateStationPartition({...value,tableName:value.tableName??undefined,
    serverName:value.serverName??undefined}).ok
})
const preparedBodyBase=z.discriminatedUnion('operation',[
 z.object({operation:z.literal('kitchen.send'),body:submission}),
 z.object({operation:z.literal('kitchen.handoff'),body:handoffEntry.extend({batchId:uuid,stationId:uuid.optional(),
   routingVersion:z.literal(1).optional()}).strict().refine(value=>(value.stationId===undefined)===(value.routingVersion===undefined))}),
 z.object({operation:z.literal('order.create'),body:header.extend({items:z.array(preparedLine).min(1).max(500)})}),
 z.object({operation:z.literal('order.update'),body:header.partial()}),
 z.object({operation:z.literal('line.add'),body:preparedLine}),
 z.object({operation:z.literal('line.update'),body:z.object({id:uuid,quantity:z.number().int().positive().max(2147483647)}).strict()}),
 z.object({operation:z.literal('line.remove'),body:z.object({id:uuid}).strict()}),
 // Preserve the signed reason until replay can record its specific domain refusal.
 z.object({operation:z.literal('service.remove'),body:offlineServiceRemoveBody.extend({reason:z.unknown().optional()})}),
])
export const preparedBody=withScheduledServiceGuard(preparedBodyBase)

// Validate the original envelope before reserving its sequence. Apply this
// narrower contract only inside the replay savepoint so later uploads proceed.
export const writableOrder=preparedBody.refine(cmd=>
 (cmd.operation!=='order.create'&&cmd.operation!=='order.update')||cmd.body.orderType!=='delivery',
 'DELIVERY_REQUIRES_ONLINE')
export const draftEnvelope=proof.extend({grantId:uuid,grant:z.string().min(1).max(8192),
 currency:z.enum(['KWD','BHD','OMR','SAR','AED','QAR']),draft:z.record(z.string(),z.unknown())})

const sequence=z.string().regex(/^[1-9]\d{0,15}$/).refine(s=>Number.isSafeInteger(Number(s)))
const digest=z.string().regex(/^[a-f0-9]{64}$/)
const cashAmount=z.string().regex(/^\d{1,11}(\.\d{1,3})?$/)
const cashBodyBase=z.object({
 allocationId:uuid.optional(),generationId:uuid.optional(),
 automatic:submission.optional(),
 request:z.record(z.string(),z.unknown()),currency:z.enum(['KWD','AED','BHD','OMR','QAR','SAR']),
 amount:cashAmount,cashRetained:cashAmount,cashTendered:cashAmount,change:cashAmount,
 status:z.enum(['received','prepared_uncertain']),offlineReceiptNo:z.string().max(64).regex(/^OFF-[A-F0-9]{8}-[0-9]{8,}$/),
 checkoutId:uuid,startedAt:z.number().int().nonnegative(),method:z.literal('POST'),endpoint:z.literal('/api/sales')
}).strict()
export const cashBody=withScheduledServiceGuard(cashBodyBase)
export const completionBody=z.object({saleId:uuid,status:z.literal('completed'),skipSaleCreation:z.literal(true),expectedUpdatedAt:z.string().datetime()}).strict()
const terminalFields = z.object({
  method: z.enum(['card','knet']),
  terminalId: z.string().regex(/^[A-Z0-9._/-]{1,100}$/),
  businessDate: z.string().date(),
  currency: z.enum(['KWD','BHD','OMR','SAR','AED','QAR']),
  amount: cashAmount,
}).strict()
const exactTerminalAmount = (facts:z.infer<typeof terminalFields>) =>
  validCap(facts.currency,facts.amount) && /[1-9]/.test(facts.amount)
export const terminalPreparation = terminalFields.refine(exactTerminalAmount)
const terminalCheckout = z.object({
  customerId:uuid.optional(),
  restaurantOrderId:uuid.optional(),expectedUpdatedAt:z.string().datetime().optional(),
  orderType:header.shape.orderType,warehouseId:uuid,posOpeningEntryId:uuid,
  total:cashAmount,subtotal:cashAmount,discount:cashAmount,tax:cashAmount,tipAmount:cashAmount,
  discountType:discountTypeSchema.optional(),discountReason:z.string().max(500).optional(),
  serviceAmount:cashAmount.optional(),serviceBase:cashAmount.optional(),serviceRateBps:z.number().int().min(0).max(10000).optional(),
  servicePolicyRevision:z.string().regex(/^(0|[1-9]\d{0,18})$/).optional(),serviceRemovalId:uuid.optional(),serviceRemovalActionId:uuid.optional(),
  payments:z.array(z.never()).max(0),
  cartItems:z.array(z.object({
    restaurantOrderItemId:uuid,itemId:uuid,name:z.string().max(500),quantity:z.number().int().positive(),
    unitPrice:cashAmount,total:cashAmount,discount:cashAmount,taxAmount:cashAmount,notes:z.string().max(1000).optional(),
    modifiers:z.array(z.object({id:uuid}).strict()).max(100),
  }).strict()).min(1).max(500),
}).strict()
export const terminalBody = terminalFields.extend({automatic:submission.optional(),request:terminalCheckout.optional()}).refine(exactTerminalAmount)
const captured = terminalFields.extend({
  reference:z.string().regex(/^[A-Za-z0-9._/-]{1,255}$/), approvalShown:z.boolean(),
  approvalCode:z.string().regex(/^[A-Za-z0-9-]{1,32}$/).optional(),
})
const validCapture = (facts:z.infer<typeof captured>) =>
  exactTerminalAmount(facts) && facts.approvalShown === (facts.approvalCode !== undefined)
export const terminalCapture = captured.refine(validCapture)
const captureProof = captured.extend({ capturedAt:z.string().datetime(), signature:encoded.length(86) }).refine(validCapture)
export type TerminalPreparation = z.infer<typeof terminalPreparation>
export type TerminalCapture = z.infer<typeof terminalCapture>
export type CaptureProof = z.infer<typeof captureProof>
export const commandSchema=z.object({
 formatVersion:z.literal(1),actionId:uuid,idempotencyKey:uuid,deviceId:uuid,installationId:uuid,deviceSequence:sequence,
 scope:z.object({tenantId:uuid,branchId:uuid,deviceId:uuid,activityId:uuid,posProfileId:uuid,openingId:uuid,
   userId:uuid,membershipId:uuid.nullable(),warehouseId:uuid}).strict(),
 grantId:uuid,snapshotId:uuid,clientOrderId:uuid,restaurantOrderId:uuid.optional(),
 operation:z.enum(['order.create','order.update','line.add','line.update','line.remove','kitchen.send','kitchen.handoff','sale.create','payment.verify','order.complete','service.remove']),origin:z.enum(['online','offline']),
 dependsOn:z.array(uuid).max(50),baseVersion:z.string().datetime().optional(),capturedAt:z.string().datetime(),
 capture:captureProof.optional(),
 collection:z.object({receivedAt:z.string().datetime(),signature:encoded.length(86)}).strict().optional(),frozen:frozenBatch.optional(),body:z.record(z.string(),z.unknown()),evidence:z.object({manifest:z.string(),prices:z.string()}).strict(),
 commandDigest:digest,deviceProof:encoded.length(86)
}).strict().refine(v=>Buffer.byteLength(JSON.stringify(v))<=262144&&
 (v.operation==='payment.verify' ? !v.collection && terminalBody.safeParse(v.body).success :
 !v.capture && (v.operation==='sale.create'?cashBody.safeParse(v.body).success:v.operation==='order.complete'?completionBody.safeParse(v.body).success:preparedBody.safeParse(v).success)))
export type PreparedCommand=z.infer<typeof commandSchema>
export const directBody=z.object({prepared:commandSchema}).strict()
export const actionQuery=deviceParam.extend({cursor:sequence.optional(),limit:z.coerce.number().int().min(1).max(100).default(50)})
export const batch=proof.extend({deviceId:uuid,currentGrantId:uuid,formatVersion:z.literal(1),actions:z.array(commandSchema).min(1).max(50),
 chains:z.array(z.object({clientOrderId:uuid,deviceId:uuid,installationId:uuid,openingId:uuid,userId:uuid,branchId:uuid,tenantId:uuid,
 firstSequence:sequence,lastSequence:sequence,entries:z.array(z.object({id:uuid,digest,dependsOn:z.array(uuid)}).strict()).min(1).max(10000),
 digest,signature:encoded.length(86)}).strict()).min(1).max(50)})

export const reviewParams=z.object({reviewId:uuid}).strict()
export const reviewQuery=z.object({terminalReference:z.string().trim().min(1).max(255).toUpperCase().optional(),clientOrderId:uuid.optional(),receipt:z.string().trim().min(1).max(100).optional(),branchId:uuid.optional(),cursor:uuid.optional(),limit:z.coerce.number().int().min(1).max(100).default(50),
 deviceId:uuid.optional(),state:z.string().max(32).optional(),category:z.string().max(32).optional(),openingId:uuid.optional(),
 userId:uuid.optional(),from:z.string().datetime().optional(),to:z.string().datetime().optional()}).strict()
export const decision=z.object({decisionId:uuid,expectedReviewVersion:sequence,reason:z.string().trim().min(1).max(500),
 decision:z.enum(['accept_valid_action','correct_association','reject','keep','transfer','cancel','approve','still_uncertain','cash_received','no_cash','terminal_operated','refund','original_settlement']).optional(),
 knownTerminalFacts:captured.pick({reference:true,amount:true,approvalCode:true}).partial().strict().optional(),
 terminalCapture:terminalCapture.optional(),actionId:uuid.optional(),amount:cashAmount.optional(),currency:z.string().regex(/^[A-Z]{3}$/).optional(),
 evidence:z.string().trim().min(1).max(500).optional(),referenceId:uuid.optional(),
 targetOpeningId:uuid.optional(),chainDigest:digest.optional(),expectedUpdatedAt:z.string().datetime().optional(),
 association:z.object({tableId:uuid.nullish(),customerId:uuid.nullish()}).strict().optional()}).strict()

export const lateDecision=z.object({decisionId:uuid,expectedReviewVersion:sequence,chainDigest:digest,
 openingEntryId:uuid,closingEntryId:uuid,cashAlreadyCounted:cashAmount,cashReceivedSeparately:cashAmount,
 currency:z.string().regex(/^[A-Z]{3}$/),evidenceReference:z.string().trim().min(1).max(255),reason:z.string().trim().min(1).max(500)}).strict()

const terminalToken = z.string().trim().min(1).max(255).regex(/^[A-Za-z0-9._/-]+$/).toUpperCase()
const terminalEntry = z.object({
  reference: terminalToken,
  method: z.enum(['card', 'knet']),
  amount: cashAmount,
  currency: z.enum(['KWD','BHD','OMR','SAR','AED','QAR']),
  outcome: z.enum(['approved', 'declined']),
}).strict()
export const terminalDecision = terminalEntry.extend({
  decisionId:uuid,expectedReviewVersion:sequence,reportEventId:uuid,reason:z.string().trim().min(1).max(500),
}).refine(input=>validCap(input.currency,input.amount))
export const terminalReport = z.object({
  decisionId: uuid, branchId: uuid, terminalId: z.string().trim().min(1).max(100).regex(/^[A-Za-z0-9._/-]+$/).toUpperCase(),
  businessDate: z.string().date(), reportReference: terminalToken,
  coverageFrom: z.string().datetime({offset:true}), coverageTo: z.string().datetime({offset:true}),
  completeCoverageConfirmed: z.literal(true),
  reviews: z.array(z.object({reviewId:uuid,expectedReviewVersion:sequence}).strict()).max(500),
  entries: z.array(terminalEntry).max(1000),
  reason: z.string().trim().min(1).max(500),
}).strict().refine(input => Date.parse(input.coverageFrom) < Date.parse(input.coverageTo))
export type TerminalReport = z.infer<typeof terminalReport>
