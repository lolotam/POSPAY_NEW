import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant } from '@/lib/db'
import { letterHeads } from '@/lib/db/schema'
import { eq, and } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { requirePermission } from '@/lib/auth/roles'
import { validateParams } from '@/lib/validation'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const result = await withAuthTenant(async (session, db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return { _response: paramsParsed.response }
      const { id } = paramsParsed.data

      const permError = requirePermission(session, 'manageSettings')
      if (permError) return { error: permError }

      // Unset all defaults
      await db.update(letterHeads)
        .set({ isDefault: false })
        .where(eq(letterHeads.tenantId, session.user.tenantId))

      // Set this one as default
      const [updated] = await db.update(letterHeads)
        .set({ isDefault: true, updatedAt: new Date() })
        .where(and(eq(letterHeads.id, id), eq(letterHeads.tenantId, session.user.tenantId)))
        .returning()

      logAndBroadcast(session.user.tenantId, 'letter-head', 'updated', id, { userId: session.user.id })
      return updated || undefined
    })

    if (result === null) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    if (result && '_response' in result) {
      return (result as { _response: NextResponse })._response
    }
    if (!result) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }

    return NextResponse.json(result)
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }
}
