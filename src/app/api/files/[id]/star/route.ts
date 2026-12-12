import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { files } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

// POST toggle star/unstar on a file
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'uploadFiles')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const file = await db.query.files.findFirst({
        where: eq(files.id, id),
        columns: { id: true, isStarred: true },
      })

      if (!file) {
        return NextResponse.json({ error: 'File not found' }, { status: 404 })
      }

      // Station 1.9c.iv (review round 2, finding 4): the answer is bounded to
      // what the toggle changed. `returning()` without a column list answered
      // the whole row, and with it the stored url of the object of an
      // attachment of a branch document.
      const [updated] = await db.update(files)
        .set({
          isStarred: !file.isStarred,
          updatedAt: new Date(),
        })
        .where(eq(files.id, id))
        .returning({
          id: files.id,
          fileName: files.fileName,
          isStarred: files.isStarred,
          updatedAt: files.updatedAt,
        })

      logAndBroadcast(session.user.tenantId, 'file', 'updated', id)

      return NextResponse.json(updated)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/files/[id]/star', error)
    return NextResponse.json({ error: 'Failed to toggle star' }, { status: 500 })
  }
}
