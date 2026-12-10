// The branch scope of the report routes (station 1.9b, B4 and B5).
//
// A report is filtered on the branch the request names, and the scope of the
// person limits that branch to the branches they may see. The scope of the
// read is therefore the scope of the person, narrowed to the branch the
// request chose: a person who chose one branch reads that branch only, a
// person who chose nothing reads the branches of their own scope, and a
// company-wide person reads every branch.

import type { BranchScope } from '@/lib/branches/scope'

/**
 * The scope of a read that filters on a branch parameter.
 *
 * @param scope - The scope of the person
 * @param branchIds - The branches the read may return: `null` for every
 *   branch of the company, otherwise the ids to filter on
 */
export function scopeForBranchParam(scope: BranchScope, branchIds: string[] | null): BranchScope {
  if (!branchIds) return scope
  return { mode: 'scoped', branchIds: [...branchIds] }
}
