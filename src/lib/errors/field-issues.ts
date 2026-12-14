import type { FieldIssue } from './contract'

/**
 * The refusal of one field of a request.
 *
 * The body of a refusal names the fields the validator refused when the
 * request asked for the new representation of the contract. The display side
 * reads the field it cares about and shows its own sentence for it.
 */
export function fieldIssueOf(body: unknown, field: string): FieldIssue | null {
  if (typeof body !== 'object' || body === null) return null
  const issues = (body as { fieldIssues?: unknown }).fieldIssues
  if (!Array.isArray(issues)) return null
  for (const issue of issues) {
    if (typeof issue !== 'object' || issue === null) continue
    const candidate = issue as FieldIssue
    if (candidate.field === field) return candidate
  }
  return null
}
