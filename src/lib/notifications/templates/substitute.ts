/**
 * The substitution of the variables of a template.
 *
 * The sender and the sample preview of the editor read a template the same
 * way: a `{{variable}}` tag with a value becomes that value, and a tag
 * without one keeps its tag. The preview used to show `[variable]` for an
 * unknown tag, which told the author something the sender would never send.
 */

/** The options of one substitution. */
export interface SubstituteOptions {
  /**
   * True when the template is an HTML document. The values that are put into
   * it are then escaped, so a name that carries tags stays a name and the
   * document keeps its own markup. The values of a text message are never
   * escaped.
   */
  escapeHtml?: boolean
}

/**
 * Escape the characters that carry a meaning in an HTML document.
 *
 * @param value The text of a value.
 * @returns The text that shows the same characters in a document.
 */
export function escapeHtmlValue(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * Replace the `{{variable}}` tags of a template with their values.
 *
 * Only a variable the map really carries is replaced: the inherited
 * properties of the object are not variables of the template, so a tag such
 * as `{{constructor}}` keeps its tag like any other unknown one.
 *
 * @param template The text of the template.
 * @param variables The values of the variables, by name.
 * @param options The options of the substitution.
 * @returns The text with the known tags replaced.
 */
export function substituteTemplate(
  template: string,
  variables: Record<string, string | undefined | null>,
  options?: SubstituteOptions,
): string {
  return template.replace(/\{\{(\w+)\}\}/g, (match, key: string) => {
    if (!Object.prototype.hasOwnProperty.call(variables, key)) return match

    const value = variables[key]
    if (value === undefined || value === null) return match

    return options?.escapeHtml ? escapeHtmlValue(value) : value
  })
}
