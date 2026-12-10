import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant } from '@/lib/db'
import { documentComments } from '@/lib/db/schema'
import { eq, and } from 'drizzle-orm'
import { logError } from '@/lib/ai/error-logger'
import { validateParams } from '@/lib/validation/helpers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { scopeOf } from '@/lib/branches/scope'
import { assertDocumentInScope, documentBranches, documentEntityType } from '@/lib/branches/document-scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

// DELETE /api/comments/[id]
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    const result = await withAuthTenant(async (session, db) => {
      // Station 1.9b, disposition P: a comment carries no branch, so the
      // document it belongs to is loaded first and a scoped person who may not
      // reach that document is refused before anything is deleted.
      // The document of the comment is loaded in both modes: the scope check
      // needs it for a scoped person, and the broadcast needs its branches for
      // every person (review round 2, finding 5).
      const scope = scopeOf(session)
      const [comment] = await db
        .select({
          documentType: documentComments.documentType,
          documentId: documentComments.documentId,
        })
        .from(documentComments)
        .where(eq(documentComments.id, id))
      if (!comment) {
        return { error: NextResponse.json({ error: 'Comment not found or you are not the author' }, { status: 404 }) }
      }
      const document = await documentBranches(db, comment.documentType, comment.documentId)
      assertDocumentInScope(scope, document)

      // Only the comment author can delete their own comment
      const [deleted] = await db
        .delete(documentComments)
        .where(
          and(
            eq(documentComments.id, id),
            eq(documentComments.userId, session.user.id)
          )
        )
        .returning()

      if (!deleted) {
        return { error: NextResponse.json({ error: 'Comment not found or you are not the author' }, { status: 404 }) }
      }

      // Broadcast so other users see the comment removed in real-time.
      //
      // Station 1.9b, review round 2 (finding 5): the event carries the
      // branches of the document and publishes under the entity type of that
      // document, so the scoped listeners of that branch receive it (B17).
      logAndBroadcast(session.user.tenantId, documentEntityType(deleted.documentType), 'updated', deleted.documentId, {
        userId: session.user.id,
        branchIds: document?.branchIds ?? [],
      })

      return { data: deleted }
    })

    if (!result) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    if ('error' in result) {
      return result.error instanceof NextResponse ? result.error : NextResponse.json({ error: 'Failed' }, { status: 500 })
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/comments/[id]/DELETE', error)
    return NextResponse.json({ error: 'Failed to delete comment' }, { status: 500 })
  }
}
