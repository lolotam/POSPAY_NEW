/**
 * The substitution of the variables of a template.
 *
 * The sender and the sample preview of the editor read a template the same
 * way: a `{{variable}}` tag with a value becomes that value, and a tag
 * without one keeps its tag. The preview used to show `[variable]` for an
 * unknown tag, which told the author something the sender would never send.
 */

/**
 * Replace the `{{variable}}` tags of a template with their values.
 *
 * @param template The text of the template.
 * @param variables The values of the variables, by name.
 * @returns The text with the known tags replaced.
 */
export function substituteTemplate(
  template: string,
  variables: Record<string, string | undefined | null>,
): string {
  return template.replace(/\{\{(\w+)\}\}/g, (match, key: string) => {
    const value = variables[key]
    return value === undefined || value === null ? match : value
  })
}
