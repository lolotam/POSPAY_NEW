/**
 * The substitution of the variables of a template.
 *
 * The sender and the sample preview of the editor read a template the same
 * way: a `{{variable}}` tag with a value becomes that value, and a tag
 * without one keeps its tag. The preview used to show `[variable]` for an
 * unknown tag, which told the author something the sender would never send.
 *
 * A text message carries no markup, so its values are written as they are.
 * An HTML document carries markup, so the position of the tag decides how
 * the value is written:
 *
 * - in a text position the value is escaped: it stays text, and a name that
 *   carries tags stays a name;
 * - in the value of an attribute the value is escaped for an attribute: it
 *   cannot end the attribute it sits in, and the address of a link is
 *   checked before it is written;
 * - in the name of a tag or of an attribute nothing is written at all: only
 *   a text position carries the value of a variable.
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
 * Escape a value that is written inside an attribute.
 *
 * A quoted attribute ends at its own quote, so the quote and the characters
 * that start an entity are escaped. An unquoted attribute ends at the first
 * space, so the spaces and the characters that close it are escaped too: a
 * value can never reach past the attribute it sits in.
 *
 * @param value The text of a value.
 * @param options `quoted` is false for an attribute that is not quoted.
 * @returns The text that shows the same characters in the attribute.
 */
export function escapeAttributeValue(value: string, options?: { quoted?: boolean }): string {
  const escaped = escapeHtmlValue(value)
  if (options?.quoted !== false) return escaped
  return escaped.replace(/[\s=`]/g, (char) => `&#${char.charCodeAt(0)};`)
}

/**
 * The address schemes a link of a message may carry.
 *
 * An address that names another scheme is a program, not an address, so it
 * never reaches the document.
 */
const ALLOWED_URL_SCHEMES = ['http:', 'https:', 'mailto:', 'tel:']

/**
 * True when the address may be written in a link of a message.
 *
 * The control characters and the spaces are removed before the address is
 * read, because `java\tscript:alert(1)` is the same address as
 * `javascript:alert(1)`.
 *
 * @param value The address of a link.
 */
export function isAllowedUrl(value: string): boolean {
  const cleaned = value.replace(/[\u0000-\u0020\u007f]/g, '').toLowerCase()
  return ALLOWED_URL_SCHEMES.some((scheme) => cleaned.startsWith(scheme))
}

/** True when the attribute carries the address of something. */
function isLinkAttribute(name: string): boolean {
  const lower = name.toLowerCase()
  return lower === 'href' || lower === 'src'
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
 * Write the variables of a text message.
 *
 * The text of a message carries no markup, so the value of a variable is
 * written as it is.
 */
function substituteText(
  template: string,
  variables: Record<string, string | undefined | null>,
): string {
  return template.replace(/\{\{(\w+)\}\}/g, (match, key: string) => {
    const value = variableValue(variables, key)
    return value === undefined ? match : value
  })
}

/**
 * Write the variables of an HTML document.
 *
 * The document is read as it is written: the text between the tags, the
 * values of the attributes and the names of the tags are three different
 * places, and each of them takes the value in its own way.
 */
function substituteHtml(
  template: string,
  variables: Record<string, string | undefined | null>,
): string {
  let out = ''
  let index = 0
  const length = template.length

  while (index < length) {
    const char = template[index]

    if (char === '<') {
      // A comment carries no markup of its own: it is copied as it is.
      if (template.startsWith('<!--', index)) {
        const end = template.indexOf('-->', index + 4)
        const stop = end === -1 ? length : end + 3
        out += template.slice(index, stop)
        index = stop
        continue
      }

      const tag = readTag(template, index, variables)
      out += tag.text
      index = tag.next
      continue
    }

    if (char === '{' && template.startsWith('{{', index)) {
      const match = /^\{\{(\w+)\}\}/.exec(template.slice(index))
      if (match) {
        const value = variableValue(variables, match[1])
        if (value !== undefined) {
          out += escapeHtmlValue(value)
          index += match[0].length
          continue
        }
      }
    }

    out += char
    index++
  }

  return out
}

/**
 * Read one tag of a template and write it back.
 *
 * The name of the tag and the names of its attributes are copied as they
 * are: a variable is never written in them. The value of an attribute is
 * written with the rules of an attribute.
 *
 * @param template The whole template.
 * @param start The place of the `<` of the tag.
 * @param variables The values of the variables, by name.
 * @returns The text of the tag and the place after it.
 */
function readTag(
  template: string,
  start: number,
  variables: Record<string, string | undefined | null>,
): { text: string; next: number } {
  const length = template.length
  let out = '<'
  let index = start + 1

  // The name of the tag.
  while (index < length && !/[\s/>]/.test(template[index])) {
    out += template[index]
    index++
  }

  while (index < length) {
    const char = template[index]

    if (char === '>') {
      out += '>'
      index++
      break
    }

    if (char === '/' && template[index + 1] === '>') {
      out += '/>'
      index += 2
      break
    }

    if (/\s/.test(char)) {
      out += char
      index++
      continue
    }

    // The name of the attribute.
    const before = index
    let name = ''
    while (index < length && !/[\s=/>]/.test(template[index])) {
      name += template[index]
      index++
    }
    if (index === before) {
      // A character that names nothing is copied as it is, and the reader
      // always moves forward.
      out += template[index]
      index++
      continue
    }
    out += name

    // The spaces between the name of the attribute and its value.
    let after = index
    while (after < length && /\s/.test(template[after])) after++

    if (template[after] !== '=') {
      // An attribute without a value keeps its name, and the spaces that
      // separate it from the next one are kept too.
      out += template.slice(index, after)
      index = after
      continue
    }

    out += template.slice(index, after) + '='
    index = after + 1
    while (index < length && /\s/.test(template[index])) {
      out += template[index]
      index++
    }

    const quote = template[index]
    if (quote === '"' || quote === "'") {
      const end = template.indexOf(quote, index + 1)
      const raw = end === -1 ? template.slice(index + 1) : template.slice(index + 1, end)
      out += quote + attributeValue(raw, name, variables, true) + (end === -1 ? '' : quote)
      index = end === -1 ? length : end + 1
      continue
    }

    const valueStart = index
    while (index < length && !/[\s>]/.test(template[index])) index++
    out += attributeValue(template.slice(valueStart, index), name, variables, false)
  }

  return { text: out, next: index }
}

/**
 * The value of an attribute of a template.
 *
 * The variables of the value are written with the rules of an attribute, and
 * the address of a link is checked before it is written: only the addresses
 * of the allowed schemes reach the document, and the others are dropped.
 *
 * @param raw The value as the author wrote it.
 * @param name The name of the attribute.
 * @param variables The values of the variables, by name.
 * @param quoted True when the attribute is quoted.
 */
function attributeValue(
  raw: string,
  name: string,
  variables: Record<string, string | undefined | null>,
  quoted: boolean,
): string {
  const link = isLinkAttribute(name)
  let out = ''
  let index = 0

  while (index < raw.length) {
    const char = raw[index]

    if (char === '{' && raw.startsWith('{{', index)) {
      const match = /^\{\{(\w+)\}\}/.exec(raw.slice(index))
      if (match) {
        const value = variableValue(variables, match[1])
        if (value !== undefined) {
          out += link && !isAllowedUrl(value)
            ? ''
            : escapeAttributeValue(value, { quoted })
          index += match[0].length
          continue
        }
      }
    }

    out += char
    index++
  }

  return out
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
  return options?.escapeHtml
    ? substituteHtml(template, variables)
    : substituteText(template, variables)
}
