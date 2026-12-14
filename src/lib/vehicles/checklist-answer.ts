/**
 * The answer of a checklist item.
 *
 * The kind of the item decides what an answer is: a checkbox is answered by
 * the answer of the inspection (ok, concern, fail, na), and an item that
 * carries a value of its own (a choice, a text, a number) is answered by
 * that value. A value of a checkbox is not an answer of the checkbox.
 *
 * The rule lives in a file of its own, without the database, so the server
 * that refuses an inspection and the screen that counts its answers share
 * one rule.
 */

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
