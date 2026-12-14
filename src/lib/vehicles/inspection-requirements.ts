import { and, eq, inArray, isNull, or } from 'drizzle-orm'
import {
  inspectionCategories,
  inspectionChecklistItems,
  inspectionResponses,
} from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'

/** An item of a checklist and the answer the inspection carries for it. */
export interface ChecklistItemAnswer {
  /** The answer of the inspection: ok, concern, fail or na. */
  response: string | null
  /** The value of the item: the choice, the text or the number. */
  value: string | null
}

/**
 * True when the item of the checklist carries an answer.
 *
 * The kind of the item decides what an answer is: a checkbox is answered by
 * the answer of the inspection (ok, concern, fail, na), and an item that
 * carries a value of its own (a choice, a text, a number) is answered by that
 * value. A value of a checkbox is not an answer of the checkbox.
 */
export function isChecklistItemAnswered(
  itemType: string,
  answer: ChecklistItemAnswer | undefined | null,
): boolean {
  if (!answer) return false
  const hasResponse = typeof answer.response === 'string' && answer.response.length > 0
  const hasValue = typeof answer.value === 'string' && answer.value.trim().length > 0

  switch (itemType) {
    case 'checkbox':
      return hasResponse
    case 'select':
    case 'text':
    case 'number':
      return hasValue
    default:
      return hasResponse || hasValue
  }
}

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
