export const button = 'min-h-11 min-w-11 rounded-lg border border-slate-500 px-4 py-2 font-medium focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-60'
export const primary = button + ' bg-teal-800 text-white hover:bg-teal-900'
export type Branch = { id: string; name: string; nameAr: string | null; code: string }

export function branchLabel(branch: Pick<Branch, 'name' | 'nameAr' | 'code'>, locale: string) {
  return (locale === 'ar' && branch.nameAr || branch.name) + ' · ' + branch.code
}
