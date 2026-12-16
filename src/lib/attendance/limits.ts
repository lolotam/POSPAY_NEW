export const MAX_ROSTER_DAYS = 366
export const MAX_ROSTER_EMPLOYEES = 100
export const MAX_ROSTER_ASSIGNMENTS = 1_000
export const MAX_ATTENDANCE_PAGE_SIZE = 50
export const MAX_CORRECTION_REASON_LENGTH = 500

export const attendanceLimits = {
  ROSTER_DAY_LIMIT: MAX_ROSTER_DAYS,
  ROSTER_EMPLOYEE_LIMIT: MAX_ROSTER_EMPLOYEES,
  ROSTER_ASSIGNMENT_LIMIT: MAX_ROSTER_ASSIGNMENTS,
  ATTENDANCE_PAGE_SIZE_LIMIT: MAX_ATTENDANCE_PAGE_SIZE,
} as const

export function isAttendanceLimit(code: unknown): code is keyof typeof attendanceLimits {
  return typeof code === 'string' && Object.hasOwn(attendanceLimits, code)
}

export function exceedsRosterDays({ from, to }: { from: string; to: string }) {
  // Both endpoints count, even when only some weekdays will be assigned.
  return Date.parse(to) - Date.parse(from) >= MAX_ROSTER_DAYS * 86400000
}
