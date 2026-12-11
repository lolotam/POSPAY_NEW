/**
 * A label and the text that follows it.
 *
 * The Arabic label of the performers carries its colon already
 * ("المنفّذ:"), and the English one does not ("Served by"): the separator is
 * added only when the label does not end with a colon, so a label never shows
 * two colons and never loses its own.
 *
 * @param label - The label, already escaped when it goes into an HTML text
 * @param value - The text that follows the label
 */
export function labelWithValue(label: string, value: string): string {
  return `${label}${label.trimEnd().endsWith(':') ? ' ' : ': '}${value}`
}
