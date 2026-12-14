import { and, eq, inArray, isNull, or } from 'drizzle-orm'
import {
  inspectionCategories,
  inspectionChecklistItems,
  inspectionResponses,
} from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { isChecklistItemAnswered, type ChecklistItemAnswer } from './checklist-answer'

// The rule of an answer lives in a file of its own, so the screen that counts
// the answers of a checklist shares it with the server that refuses an
// inspection with an unanswered item.
export { isChecklistItemAnswered } from './checklist-answer'
export type { ChecklistItemAnswer } from './checklist-answer'

/**
 * The required items of a checklist that carry no answer.
 *
 * An item that is not required never blocks the completion of the inspection.
 */
export function missingRequiredItemIds(
  requiredItems: ReadonlyArray<{ id: string; itemType: string }>,
  responses: ReadonlyArray<{ checklistItemId: string } & ChecklistItemAnswer>,
): string[] {
  const answerOf = new Map(responses.map((row) => [row.checklistItemId, row]))
  return requiredItems
    .filter((item) => !isChecklistItemAnswered(item.itemType, answerOf.get(item.id)))
    .map((item) => item.id)
}

/**
 * The required items of the checklist of the template of an inspection that
 * are still unanswered.
 *
 * An inspection without a template has no checklist, so nothing blocks its
 * completion.
 */
export async function unansweredRequiredItemIds(
  db: TenantDb,
  options: { inspectionId: string; templateId: string | null; tenantId: string },
): Promise<string[]> {
  const { inspectionId, templateId, tenantId } = options
  if (!templateId) return []

  const categories = await db.query.inspectionCategories.findMany({
    where: and(
      eq(inspectionCategories.templateId, templateId),
      or(isNull(inspectionCategories.tenantId), eq(inspectionCategories.tenantId, tenantId)),
    ),
    columns: { id: true },
  })
  if (categories.length === 0) return []

  const required = await db.query.inspectionChecklistItems.findMany({
    where: and(
      inArray(
        inspectionChecklistItems.categoryId,
        categories.map((category) => category.id),
      ),
      eq(inspectionChecklistItems.isRequired, true),
      or(isNull(inspectionChecklistItems.tenantId), eq(inspectionChecklistItems.tenantId, tenantId)),
    ),
    columns: { id: true, itemType: true },
  })
  if (required.length === 0) return []

  const responses = await db.query.inspectionResponses.findMany({
    where: and(
      eq(inspectionResponses.inspectionId, inspectionId),
      eq(inspectionResponses.tenantId, tenantId),
    ),
    columns: { checklistItemId: true, response: true, value: true },
  })

  return missingRequiredItemIds(required, responses)
}
