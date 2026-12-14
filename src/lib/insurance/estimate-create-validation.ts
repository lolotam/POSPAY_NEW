/**
 * The fields a new insurance estimate needs before it is sent to the server.
 *
 * The incident date is required for an estimate of an insurer: the claim of
 * the insurer starts at the incident, and the server refuses the estimate
 * without it.
 */

export type EstimateCreateField =
  | 'vehicleId'
  | 'customerId'
  | 'odometerIn'
  | 'warehouseId'
  | 'insuranceCompanyId'
  | 'incidentDate'

export interface EstimateCreateDraft {
  estimateType: string
  vehicleId: string
  customerId: string
  odometerIn: string
  insuranceCompanyId: string
  incidentDate: string
}

/** The first field of the draft that the server would refuse, or null. */
export function missingEstimateCreateField(
  draft: EstimateCreateDraft,
  warehouseId: string | null,
): EstimateCreateField | null {
  if (!draft.vehicleId) return 'vehicleId'
  if (!draft.customerId) return 'customerId'
  if (!draft.odometerIn || Number.parseInt(draft.odometerIn, 10) <= 0) return 'odometerIn'
  if (!warehouseId) return 'warehouseId'
  if (draft.estimateType === 'insurance') {
    if (!draft.insuranceCompanyId) return 'insuranceCompanyId'
    if (!draft.incidentDate) return 'incidentDate'
  }
  return null
}
