import { z } from 'zod'
import { mobileUuid } from './account-schemas'

// Request shapes of the mobile print endpoints (037-G T044, FR-020). The
// presented capability of a claim restates the registration the device saw:
// the destination id, its transport, the 58/80 mm paper profile (null for the
// system and PDF transports) and the capability revision it read. The body is
// strict: an unknown field is a bad request, and paperMm must be explicit
// (null) rather than absent, so an older client cannot silently claim a
// profileless destination.

export const mobilePrintJobIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export const mobilePrintJobClaimSchema = z.strictObject({
  destinationId: mobileUuid,
  transport: z.enum(['lan', 'bluetooth', 'system', 'pdf']),
  paperMm: z.union([z.literal(58), z.literal(80)]).nullable(),
  capabilityRevision: z.number().int().min(1).max(2147483647),
  copy: z.boolean().optional(),
})

export type MobilePrintJobClaimInput = z.output<typeof mobilePrintJobClaimSchema>

export const mobilePrintJobOutcomeSchema = z.strictObject({
  state: z.enum(['not_sent', 'accepted', 'uncertain']),
})

export type MobilePrintJobOutcomeInput = z.output<typeof mobilePrintJobOutcomeSchema>

export const mobilePrintJobListSchema = z.strictObject({
  documentKind: z.enum(['receipt', 'kitchen']),
  documentId: mobileUuid,
})

export type MobilePrintJobListInput = z.output<typeof mobilePrintJobListSchema>

// The response bounds of the prepared output: a raster profile is bounded by
// its printable height and the decoded byte budget; a PDF carries no claimed
// dimensions. ENFORCED in print-output.ts.
export const MOBILE_PRINT_MAX_HEIGHT_DOTS = 8192
export const MOBILE_PRINT_MAX_DECODED_BYTES = 2 * 1024 * 1024

// The request bound of the print endpoints: the strict bodies are tiny.
export const MOBILE_PRINT_MAX_BODY_BYTES = 4096
