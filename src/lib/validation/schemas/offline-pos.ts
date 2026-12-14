import { z } from 'zod'

export const idleSettings = z.object({
  expectedRevision: z.string().regex(/^(0|[1-9]\d{0,18})$/),
  currency: z.enum(['KWD', 'BHD', 'OMR', 'SAR', 'AED', 'QAR']),
  idleMinutes: z.number().int().positive().max(2147483647),
  reason: z.string().trim().min(1).max(500),
}).strict()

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
export const grantRequest=proof.extend({deviceId:uuid,credentialId:uuid,signInProof:uuid})
export const downloadRequest=proof.extend({deviceId:uuid,grantId:uuid,grant:z.string().min(1).max(8192),openingId:uuid})
const counters=z.object({device:z.number().int().nonnegative().safe(),receipt:z.number().int().nonnegative().safe()}).strict()
export const readyRequest=downloadRequest.extend({manifest:z.string().min(1).max(8192),snapshotId:uuid,counters,
  checks:z.object({shell:z.literal(true),storage:z.literal(true),credential:z.literal(true),secure:z.literal(true)}).strict()})
export const gapRequest=z.object({gapId:uuid,decisionId:uuid,decision:z.enum(['retire','restore']),reason:z.string().trim().min(1).max(500),
  evidence:z.string().trim().min(1).max(2000),proof:proof.optional(),counters:counters.optional()}).strict()