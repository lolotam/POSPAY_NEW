/**
 * The reasons the modal of a cancellation offers.
 *
 * The value is the reason that reaches the document: it is stored in the
 * database and it is what the audit reads. The key is the caption of the
 * reason, and every language translates it. A screen that shows a stored
 * reason shows the caption of the reason when it is one of these, so a
 * reason is never read in English inside an Arabic screen (QA-047).
 */
export const BUILTIN_REASONS = {
  customerRequest: {
    value: 'Customer request',
    key: 'cancellation.builtin.customerRequest',
  },
  customerNoShow: {
    value: 'Customer no-show',
    key: 'cancellation.builtin.customerNoShow',
  },
  schedulingConflict: {
    value: 'Scheduling conflict',
    key: 'cancellation.builtin.schedulingConflict',
  },
  partsNotAvailable: {
    value: 'Parts not available',
    key: 'cancellation.builtin.partsNotAvailable',
  },
  serviceNoLongerNeeded: {
    value: 'Service no longer needed',
    key: 'cancellation.builtin.serviceNoLongerNeeded',
  },
  duplicateEntry: {
    value: 'Duplicate entry',
    key: 'cancellation.builtin.duplicateEntry',
  },
  errorInCreation: {
    value: 'Error in creation',
    key: 'cancellation.builtin.errorInCreation',
  },
} as const

/** The caption key of a built-in reason. */
export type BuiltinReasonKey =
  (typeof BUILTIN_REASONS)[keyof typeof BUILTIN_REASONS]['key']

/**
 * The caption key of a stored reason, when the reason is one of the built-in
 * ones. A reason the tenant typed keeps its own text: it is not a caption
 * this product knows.
 */
export function builtinReasonKey(
  value: string | null | undefined,
): BuiltinReasonKey | null {
  if (!value) return null
  for (const reason of Object.values(BUILTIN_REASONS)) {
    if (reason.value === value) return reason.key
  }
  return null
}
