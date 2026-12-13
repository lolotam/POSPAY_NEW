import { z } from 'zod'
import { uuidSchema, supportedCurrencySchema } from './common'

// ==================== SALON COMMISSION STATEMENTS (station 4.6) ====================

/** The attribution month of a statement: a Gregorian `YYYY-MM`. */
export const salonStatementMonthSchema = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Month must be in YYYY-MM format')

/** The lifecycle of a statement, as the API speaks it. */
export const salonStatementStateSchema = z.enum(['DRAFT', 'APPROVED', 'PAID'])

/** The pagination of the statement screens: 1-100 rows, 25 by default. */
const salonStatementPagination = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
}

// GET /api/salon-statements/staff
export const salonStatementStaffSchema = z.object({
  search: z.string().max(200).optional().default(''),
  ...salonStatementPagination,
})

// GET /api/salon-statements
export const salonStatementsListSchema = z.object({
  userId: uuidSchema.optional(),
  month: salonStatementMonthSchema.optional(),
  currency: supportedCurrencySchema.optional(),
  status: salonStatementStateSchema.optional(),
  ...salonStatementPagination,
})

// GET /api/salon-statements/{id}
export const salonStatementDetailSchema = z.object({
  ...salonStatementPagination,
})

// GET /api/salon-statements/payable
//
// The settlement queue follows the filters of the history (contracts/api.md
// section 8): the attribution month and the currency of the statement.
export const salonStatementsPayableSchema = z.object({
  month: salonStatementMonthSchema.optional(),
  currency: supportedCurrencySchema.optional(),
  ...salonStatementPagination,
})

// POST /api/salon-statements
//
// The request carries the facts of the statement and nothing else: no actor,
// no number, no edition, no events, no totals and no timestamps. Unknown fields
// are refused (contracts/api.md section 1).
export const prepareSalonStatementSchema = z
  .object({
    userId: uuidSchema,
    month: salonStatementMonthSchema,
    currency: supportedCurrencySchema,
  })
  .strict()

// POST /api/salon-statements/{id}/approve
//
// The request carries the digest of the evidence the actor reviewed and nothing
// else: no actor, no instant, no state, no disposition, no amount, no membership
// and no identifier of the statement. The digest is the 64 lowercase
// hexadecimal characters of data-model.md section 6.
export const approveSalonStatementSchema = z
  .object({
    reviewDigest: z
      .string()
      .regex(/^[0-9a-f]{64}$/, 'The review digest must be 64 lowercase hexadecimal characters'),
  })
  .strict()

// POST /api/salon-statements/{id}/pay
//
// The request carries the facts of the transfer and nothing else: no amount, no
// currency, no payer, no instant, no account, no posting outcome and no fiscal
// year (contracts/api.md section 9). Unknown fields are refused. The two fields
// stay optional here so the route answers with the code of the error table: an
// unsupported method and a missing or blank reference are not the same refusal.
export const paySalonStatementSchema = z
  .object({
    paymentMethod: z.string().max(50).optional(),
    paymentReference: z.string().max(255).optional(),
  })
  .strict()
