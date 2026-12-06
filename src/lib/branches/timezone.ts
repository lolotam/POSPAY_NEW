/**
 * One rule for the time zone of a branch, used by the server and the client.
 *
 * The value has to be a time zone name the runtime knows (IANA), and it may
 * not be a numeric offset: "+03:00", "UTC+3" and "GMT-5" are offsets, not
 * zone names, and the column stores the zone.
 *
 * The module has no imports on purpose: the client bundle uses it too.
 */
export function isValidTimeZone(timeZone: string): boolean {
  if (/^[+-]\d/.test(timeZone)) return false
  if (/^(UTC|GMT)[+-]/i.test(timeZone)) return false
  try {
    new Intl.DateTimeFormat('en', { timeZone })
    return true
  } catch {
    return false
  }
}
