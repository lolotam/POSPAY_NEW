import type { AppMessages } from '@/i18n/messages'

// The 14px root makes Tailwind's min-h-11 only 38.5px.
export const touchTarget = 'min-h-[44px] min-w-[44px]'
export const button = touchTarget + ' rounded-lg border border-slate-500 px-4 py-2 font-medium focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-60'
export const primary = button + ' bg-teal-800 text-white hover:bg-teal-900'
export type Branch = { id: string; name: string; nameAr: string | null; code: string }

export function branchLabel(branch: Pick<Branch, 'name' | 'nameAr' | 'code'>, locale: string) {
  return (locale === 'ar' && branch.nameAr || branch.name) + ' · ' + branch.code
}

type AttendanceMessages = AppMessages['staff']['attendance']

/**
 * Every message path of a namespace whose leaf holds a string, nested paths
 * included. It mirrors the key type of `next-intl`, so a map written against
 * it cannot name a message that the catalogue does not have.
 */
type NestedPaths<T> = {
  [K in keyof T & string]: T[K] extends string ? K : `${K}.${NestedPaths<T[K]>}`
}[keyof T & string]

/** The keys `t()` accepts inside `staff.attendance` and its children. */
export type AttendanceKey = NestedPaths<AttendanceMessages>
/** The keys `t()` accepts inside `staff.attendance.roster`. */
export type RosterKey = NestedPaths<AttendanceMessages['roster']>

/** The batch limits of the API, mapped to their keys under `staff.attendance`. */
export const limitKeys = {
  ROSTER_DAY_LIMIT: 'limits.ROSTER_DAY_LIMIT',
  ROSTER_EMPLOYEE_LIMIT: 'limits.ROSTER_EMPLOYEE_LIMIT',
  ROSTER_ASSIGNMENT_LIMIT: 'limits.ROSTER_ASSIGNMENT_LIMIT',
  ATTENDANCE_PAGE_SIZE_LIMIT: 'limits.ATTENDANCE_PAGE_SIZE_LIMIT',
} as const satisfies Record<keyof typeof import('@/lib/attendance/limits').attendanceLimits, AttendanceKey>
