import { and, eq, inArray, isNull, or } from 'drizzle-orm'
import {
  inspectionCategories,
  inspectionChecklistItems,
  inspectionResponses,
} from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'

/**
 * The answers a completed inspection needs.
 *
 * An item of the checklist is answered when the answer carries a value or
 * when the value of the answer carries one. An item that is not required
 * never blocks the completion of the inspection.
 */
export function missingRequiredItemIds(
  requiredItemIds: readonly string[],
  responses: ReadonlyArray<{ checklistItemId: string; response: string | null; value: string | null }>,
): string[] {
  const answered = new Set<string>()
  for (const row of responses) {
    const hasResponse = typeof row.response === 'string' && row.response.length > 0
    const hasValue = typeof row.value === 'string' && row.value.trim().length > 0
    if (hasResponse || hasValue) answered.add(row.checklistItemId)
  }
  return requiredItemIds.filter((id) => !answered.has(id))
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
    columns: { id: true },
  })
  if (required.length === 0) return []

  const responses = await db.query.inspectionResponses.findMany({
    where: and(
      eq(inspectionResponses.inspectionId, inspectionId),
      eq(inspectionResponses.tenantId, tenantId),
    ),
    columns: { checklistItemId: true, response: true, value: true },
  })

  return missingRequiredItemIds(required.map((item) => item.id), responses)
}
