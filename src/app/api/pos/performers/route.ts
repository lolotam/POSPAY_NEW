import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { logError } from '@/lib/ai/error-logger'
import { uuidSchema } from '@/lib/validation/schemas/common'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { loadBranchStaff } from '@/lib/branches/staff'

// GET the people who may serve a line of a sale in a branch (station 4.3).
//
// The picker of the performers of the POS asks for the staff of the branch of
// the sale. The answer is the same set the server checks a line against (the
// helper of src/lib/branches/staff.ts), so the POS never offers a person the
// server refuses.
//
// The branch is required and has to be a branch of the company: the request
// never falls back to another list. A branch that does not exist, or that
// belongs to another company, answers with an empty list.
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // The permission of the sale of the POS: the picker only exists for a
    // person who may sell.
    const permError = requirePermission(session, 'createSales')
    if (permError) return permError

    const { searchParams } = new URL(request.url)
    const branchParam = searchParams.get('branchId')

    const parsedBranch = uuidSchema.safeParse((branchParam ?? '').trim())
    if (!parsedBranch.success) {
      return NextResponse.json({ error: 'A valid branchId is required' }, { status: 400 })
    }

    return await withTenant(session, async (db) => {
      // Station 1.9: the branch has to be inside the scope of the reader. A
      // person of one branch never sees the staff of another one.
      try {
        requireBranchAccess(scopeOf(session), parsedBranch.data)
      } catch (error) {
        const refusal = hierarchyErrorResponse(error)
        if (refusal) return refusal
        throw error
      }

      // The staff of the branch. The helper fails closed: a branch that does
      // not exist (or that belongs to another company) opens nobody.
      const staff = await loadBranchStaff(db, session.user.tenantId, parsedBranch.data)

      return NextResponse.json(staff.map((member) => ({
        id: member.id,
        name: member.fullName,
      })))
    })
  } catch (error) {
    logError('api/pos/performers', error)
    return NextResponse.json({ error: 'Failed to fetch the performers' }, { status: 500 })
  }
}
