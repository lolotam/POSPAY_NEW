/**
 * The substitution of the variables of a template.
 *
 * The sender and the sample preview of the editor read a template the same
 * way: a `{{variable}}` tag with a value becomes that value, and a tag
 * without one keeps its tag. The preview used to show `[variable]` for an
 * unknown tag, which told the author something the sender would never send.
 *
 * A text message carries no markup, so its values are written as they are.
 * An HTML document carries markup, so the reading of a template is two
 * steps:
 *
 * - every value is written as text: each character that carries a meaning in
 *   a document is escaped, so a name that carries tags stays a name and a
 *   value can never end the attribute it sits in;
 * - the document that comes out of the substitution is cleaned by one list
 *   of what is allowed (`./sanitize-email`): the tags that are not on the
 *   list are removed, the attributes that are not on the list are removed,
 *   and an address that names another scheme than https, mailto and tel is
 *   dropped.
 *
 * The reader of a template is not a parser of HTML, and it does not have to
 * be: the values are written as text and the document is cleaned by the
 * list afterwards. A `<` that opens no tag is text, and a `<` that is
 * followed by a brace is text too: the name of a tag is never written from a
 * value, and the list of what is allowed reads the document that comes out
 * of the substitution.
 *
 * The same two steps are the steps of the preview of the editor, so the
 * preview shows the message that will be sent and not another one.
 */

import { sanitizeEmailHtml } from './sanitize-email'

/** The options of one substitution. */
export interface SubstituteOptions {
  /**
   * True when the template is an HTML document. The values that are put into
   * it are then escaped and the document is cleaned by the list of what is
   * allowed, so a name that carries tags stays a name and the document keeps
   * its own markup. The values of a text message are never escaped.
   */
  escapeHtml?: boolean
}

/**
 * Escape the characters that carry a meaning in an HTML document.
 *
 * The characters that close a tag, that close an attribute and that begin
 * an entity are escaped, and so are the two characters that carry a meaning
 * in a document of a browser that reads a value as a part of an address.
 *
 * The escape happens once: a value is written once, and the entities that
 * the author wrote in the template keep the form they were written in.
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
    .replace(/`/g, '&#96;')
    .replace(/=/g, '&#61;')
}

/**
 * The value of a variable, or undefined when the template has no such
 * variable.
 *
 * Only a variable the map really carries is a variable of the template: the
 * inherited properties of the object are not, so a tag such as
 * `{{constructor}}` keeps its tag like any other unknown one.
 */
function variableValue(
  variables: Record<string, string | undefined | null>,
  key: string,
): string | undefined {
  if (!Object.prototype.hasOwnProperty.call(variables, key)) return undefined

  const value = variables[key]
  if (value === undefined || value === null) return undefined

  return value
}

/**
 * Write the variables of a template.
 *
 * A tag that names a variable of the map becomes its value, and a tag that
 * names none keeps its tag. The value of an HTML document is written as
 * text, and the value of a text message is written as it is.
 *
 * @param template The text of the template.
 * @param variables The values of the variables, by name.
 * @param escape True when the template is an HTML document.
 */
function substituteVariables(
  template: string,
  variables: Record<string, string | undefined | null>,
  escape: boolean,
): string {
  return template.replace(/\{\{(\w+)\}\}/g, (match, key: string) => {
    const value = variableValue(variables, key)
    if (value === undefined) return match

    return escape ? escapeHtmlValue(value) : value
  })
}

/**
 * Replace the `{{variable}}` tags of a template with their values.
 *
 * Only a variable the map really carries is replaced: the inherited
 * properties of the object are not variables of the template, so a tag such
 * as `{{constructor}}` keeps its tag like any other unknown one.
 *
 * The body of an HTML document is cleaned by the list of what is allowed
 * after the substitution, so the document that comes out of this function is
 * the document that is sent.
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
  if (!options?.escapeHtml) {
    return substituteVariables(template, variables, false)
  }

  return sanitizeEmailHtml(substituteVariables(template, variables, true))
}
