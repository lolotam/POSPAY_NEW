export interface TimezoneOption {
  value: string
  label: string
}

/**
 * The timezone options of the preferences form.
 *
 * A saved timezone that is not on the list (a legacy value such as
 * `Asia/Colombo`) is added as an extra option. Without it the field would
 * show the first entry of the list while the form still holds the old value,
 * so the visitor would see UTC and save `Asia/Colombo` without noticing.
 */
export function withSavedTimezone(
  options: TimezoneOption[],
  saved: string | null | undefined,
): TimezoneOption[] {
  if (!saved) return options
  if (options.some((option) => option.value === saved)) return options

  return [...options, { value: saved, label: saved }]
}
