import {
  missingEstimateCreateField,
  type EstimateCreateDraft,
} from '@/lib/insurance/estimate-create-validation'
import { fieldIssueOf } from '@/lib/errors/field-issues'

const WAREHOUSE = '0a000000-0000-4000-8000-000000000601'

function draft(overrides: Partial<EstimateCreateDraft> = {}): EstimateCreateDraft {
  return {
    estimateType: 'insurance',
    vehicleId: 'vehicle-1',
    customerId: 'customer-1',
    odometerIn: '45000',
    insuranceCompanyId: 'insurer-1',
    incidentDate: '2026-01-01',
    ...overrides,
  }
}

describe('the fields a new estimate needs', () => {
  it('accepts a complete draft of an insurer', () => {
    expect(missingEstimateCreateField(draft(), WAREHOUSE)).toBeNull()
  })

  it('names the incident date when an estimate of an insurer has none', () => {
    expect(missingEstimateCreateField(draft({ incidentDate: '' }), WAREHOUSE)).toBe('incidentDate')
  })

  it('does not ask for the incident date of an estimate that is not of an insurer', () => {
    expect(missingEstimateCreateField(draft({ estimateType: 'direct', incidentDate: '' }), WAREHOUSE)).toBeNull()
  })

  it('names the other fields that the server refuses, in the order of the form', () => {
    expect(missingEstimateCreateField(draft({ vehicleId: '' }), WAREHOUSE)).toBe('vehicleId')
    expect(missingEstimateCreateField(draft({ customerId: '' }), WAREHOUSE)).toBe('customerId')
    expect(missingEstimateCreateField(draft({ odometerIn: '0' }), WAREHOUSE)).toBe('odometerIn')
    expect(missingEstimateCreateField(draft(), null)).toBe('warehouseId')
    expect(missingEstimateCreateField(draft({ insuranceCompanyId: '' }), WAREHOUSE)).toBe('insuranceCompanyId')
  })
})

describe('the refusal of a field of a request', () => {
  it('reads the field the validator refused', () => {
    const body = {
      error: 'Validation failed',
      issue: { code: 'VALIDATION_FAILED' },
      fieldIssues: [{ field: 'incidentDate', code: 'REQUIRED' }],
    }

    expect(fieldIssueOf(body, 'incidentDate')).toEqual({ field: 'incidentDate', code: 'REQUIRED' })
    expect(fieldIssueOf(body, 'claimNumber')).toBeNull()
  })

  it('reads nothing from a body that names no field', () => {
    expect(fieldIssueOf({ error: 'Validation failed' }, 'incidentDate')).toBeNull()
    expect(fieldIssueOf(null, 'incidentDate')).toBeNull()
    expect(fieldIssueOf('Validation failed', 'incidentDate')).toBeNull()
  })
})
