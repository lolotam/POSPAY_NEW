/** @jest-environment node */

/**
 * The refusal of the date of the incident of an insurance estimate (review
 * round 1, P2-3).
 *
 * The server refuses a date of the future in its own words. The refusal
 * carries the code of the outcome, so the display side translates it instead
 * of showing the sentence of the server or the sentence of a field that is
 * missing.
 */

import { errorContractHeaders } from '@/lib/errors/contract'
import { validateBody } from '@/lib/validation/helpers'
import { createInsuranceEstimateSchema } from '@/lib/validation/schemas/insurance'

const DRAFT = {
  estimateType: 'insurance',
  customerId: '0a000000-0000-4000-8000-000000000051',
  vehicleId: '0a000000-0000-4000-8000-000000000061',
  warehouseId: '0a000000-0000-4000-8000-000000000031',
  insuranceCompanyId: '0a000000-0000-4000-8000-000000000101',
  claimNumber: 'CL-2026-1',
  incidentDescription: 'Rear end at the traffic light',
  odometerIn: 45000,
}

function request(body: unknown): Request {
  return new Request('http://localhost/api/insurance-estimates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...errorContractHeaders() },
    body: JSON.stringify(body),
  })
}

/** The refusal of the validator, as the contract describes it. */
async function refusalOf(body: unknown): Promise<{
  fieldIssues: Array<{ field: string; code: string }>
}> {
  const result = await validateBody(request(body), createInsuranceEstimateSchema)
  expect(result.success).toBe(false)
  if (result.success) throw new Error('The validator accepted the request')
  const payload = (await result.response.json()) as {
    fieldIssues?: Array<{ field: string; code: string }>
  }
  return { fieldIssues: payload.fieldIssues ?? [] }
}

describe('the date of the incident of an insurance estimate', () => {
  it('refuses a date of the future with the code of the outcome', async () => {
    const refusal = await refusalOf({ ...DRAFT, incidentDate: '2999-01-01' })

    expect(refusal.fieldIssues).toEqual([
      { field: 'incidentDate', code: 'DATE_IN_FUTURE' },
    ])
  })

  it('accepts a date of the past', async () => {
    const result = await validateBody(
      request({ ...DRAFT, incidentDate: '2026-01-01' }),
      createInsuranceEstimateSchema,
    )

    expect(result.success).toBe(true)
  })

  it('refuses a date the server cannot read with the code of an invalid date', async () => {
    // A date that cannot be read is not a date of the future.
    const refusal = await refusalOf({ ...DRAFT, incidentDate: 'not-a-date' })

    expect(refusal.fieldIssues).toEqual([
      { field: 'incidentDate', code: 'INVALID_DATE' },
    ])
  })

  it('refuses a missing date with the code of a field that is required', async () => {
    const refusal = await refusalOf({ ...DRAFT, incidentDate: null })

    expect(refusal.fieldIssues).toEqual([
      { field: 'incidentDate', code: 'REQUIRED' },
    ])
  })

  it('refuses a missing insurer with the code of a field that is required', async () => {
    const refusal = await refusalOf({
      ...DRAFT,
      insuranceCompanyId: null,
      incidentDate: '2026-01-01',
    })

    expect(refusal.fieldIssues).toEqual([
      { field: 'insuranceCompanyId', code: 'REQUIRED' },
    ])
  })
})
