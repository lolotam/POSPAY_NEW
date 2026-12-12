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
 * - in the value of an ordinary attribute the value is escaped for an
 *   attribute: it cannot end the attribute it sits in;
 * - in the value of an address (`href`, `src`, `action`, `formaction`)
 *   the address is composed first and read afterwards: the scheme of the
 *   composed address decides whether the address is written at all;
 * - in the value of an executable attribute (an event handler, a style, the
 *   content of a frame) nothing of a variable is written: a program never
 *   comes from the data of a customer;
 * - in the name of a tag or of an attribute nothing is written at all: only
 *   a text position carries the value of a variable.
 *
 * The template is read as markup, not as text: the reader tells a tag from
 * the text around it, so `10 < 20` stays text and the variable that follows
 * it is still written. The reader is a state machine of this file and not a
 * parser of a library, because the product declares no HTML parser as a
 * dependency: a parser that is not declared is not a dependency, and the
 * reader of a template must not depend on what a transitive dependency
 * happens to bring.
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
 * The scheme of an address, or null when the address names no scheme.
 *
 * The control characters and the spaces are removed before the address is
 * read, because `java\tscript:alert(1)` is the same address as
 * `javascript:alert(1)`.
 *
 * @param value The address of a link.
 */
function schemeOf(value: string): string | null {
  const cleaned = value.replace(/[\u0000-\u0020\u007f]/g, '')
  const colon = cleaned.indexOf(':')
  if (colon <= 0) return null

  const candidate = cleaned.slice(0, colon)
  if (!/^[A-Za-z][A-Za-z0-9+.-]*$/.test(candidate)) return null

  return `${candidate.toLowerCase()}:`
}

/**
 * True when the address names one of the allowed schemes.
 *
 * @param value The address of a link.
 */
export function isAllowedUrl(value: string): boolean {
  const scheme = schemeOf(value)
  return scheme !== null && ALLOWED_URL_SCHEMES.includes(scheme)
}

/**
 * True when the composed address may be written in a link.
 *
 * An address that names no scheme at all is a path of the site, so it is
 * kept. An address that names a scheme is kept only when the scheme is one
 * of the allowed ones: a scheme that is not one of them is a program.
 *
 * @param value The composed address of a link.
 */
function isSafeLinkTarget(value: string): boolean {
  const scheme = schemeOf(value)
  return scheme === null || ALLOWED_URL_SCHEMES.includes(scheme)
}

/** True when the attribute carries the address of something. */
function isUrlAttribute(name: string): boolean {
  const lower = name.toLowerCase()
  return lower === 'href' || lower === 'src' || lower === 'action' || lower === 'formaction'
}

/**
 * True when the attribute carries a program.
 *
 * An event handler runs what it holds, a style is read by the engine of the
 * document and the content of a frame is a document of its own, so a
 * variable never reaches them.
 */
function isExecutableAttribute(name: string): boolean {
  const lower = name.toLowerCase()
  return lower.startsWith('on') || lower === 'style' || lower === 'srcdoc'
}

/**
 * The characters that stay readable inside the address of a link.
 *
 * They are the characters of an address that carry no meaning of their own:
 * the letters, the digits, the marks of a word and the signs of a telephone
 * number or of a post address.
 */
const URL_SAFE_CHARACTER = /^[A-Za-z0-9\-_.~!$'()*+,@]$/

/**
 * Write a value as one part of an address.
 *
 * The value is written as a part of an address, so a space, a quote, a
 * colon or a slash of the value cannot change the meaning of the address.
 * The digits, the sign of a telephone number and the sign of a post address
 * stay readable, because a reader of the message has to be able to read
 * them.
 *
 * @param value The value of a variable.
 */
function encodeUrlPart(value: string): string {
  let out = ''
  for (const char of value) {
    out += URL_SAFE_CHARACTER.test(char) ? char : encodeURIComponent(char)
  }
  return out
}

/**
 * The characters that stay readable inside a whole address.
 *
 * They are the characters that carry the shape of an address: its scheme,
 * its slashes, its query and its fragment.
 */
const WHOLE_URL_SAFE_CHARACTER = /^[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]$/

/**
 * Write a value inside the address of a link.
 *
 * A value that is an address of its own keeps the shape of an address: its
 * scheme, its slashes and its query stay readable. Any other value is
 * written as one part of an address.
 *
 * @param value The value of a variable.
 */
function encodeUrlValue(value: string): string {
  const trimmed = value.trim()

  const isWholeAddress = ALLOWED_URL_SCHEMES.some((scheme) =>
    trimmed.toLowerCase().startsWith(scheme),
  )
  if (!isWholeAddress) return encodeUrlPart(value)

  // A whole address: only the characters that would break it are written in
  // their encoded form.
  let out = ''
  for (const char of trimmed) {
    out += WHOLE_URL_SAFE_CHARACTER.test(char) ? char : encodeURIComponent(char)
  }
  return out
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
 * The tag of a variable, or null when the text does not open one.
 */
function variableTag(text: string): { key: string; length: number } | null {
  const match = /^\{\{(\w+)\}\}/.exec(text)
  if (!match) return null
  return { key: match[1], length: match[0].length }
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
 * True when the character opens a tag.
 *
 * A `<` that is followed by anything else is a sign of the text: `10 < 20`
 * is a comparison, and not the beginning of a tag.
 *
 * A `<` that is followed by a brace opens a tag as well: the name of that
 * tag is a variable, and the name of a tag is never written from a
 * variable.
 */
function opensTag(char: string | undefined): boolean {
  if (!char) return false
  return /[A-Za-z/{!?]/.test(char)
}

/**
 * Write the variables of an HTML document.
 *
 * The document is read as markup: the reader tells a tag from the text
 * around it, and every part of a tag is written in its own way.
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

      if (opensTag(template[index + 1])) {
        const tag = readTag(template, index, variables)
        out += tag.text
        index = tag.next
        continue
      }
    }

    if (char === '{' && template.startsWith('{{', index)) {
      const tag = variableTag(template.slice(index))
      if (tag) {
        const value = variableValue(variables, tag.key)
        if (value !== undefined) {
          out += escapeHtmlValue(value)
          index += tag.length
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
 * written with the rules of its own kind of attribute.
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
 * The value of an executable attribute carries no variable at all, the
 * value of an address is composed before it is read, and the value of any
 * other attribute is written as text.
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
  // A program never comes from the data of a customer: the tags of the
  // variables are removed and the rest of the value stays as it is.
  if (isExecutableAttribute(name)) {
    return raw.replace(/\{\{\w*\}\}/g, '')
  }

  // The address of a link is composed first and read afterwards.
  if (isUrlAttribute(name)) {
    return urlAttributeValue(raw, variables, quoted)
  }

  return substituteAttributeText(raw, variables, (value) =>
    escapeAttributeValue(value, { quoted }),
  )
}

/**
 * The value of an attribute that carries an address.
 *
 * The address is composed twice: once with the values as they are, to read
 * the scheme of the address, and once with the values written as parts of an
 * address, to be written in the document. The scheme of the composed
 * address decides whether the address is written at all, and an address
 * that names another scheme is dropped.
 *
 * @param raw The value as the author wrote it.
 * @param variables The values of the variables, by name.
 * @param quoted True when the attribute is quoted.
 */
function urlAttributeValue(
  raw: string,
  variables: Record<string, string | undefined | null>,
  quoted: boolean,
): string {
  let plain = ''
  let address = ''
  let index = 0

  while (index < raw.length) {
    const char = raw[index]

    if (char === '{' && raw.startsWith('{{', index)) {
      const tag = variableTag(raw.slice(index))
      if (tag) {
        const value = variableValue(variables, tag.key)
        if (value !== undefined) {
          plain += value
          address += encodeUrlValue(value)
          index += tag.length
          continue
        }
      }
    }

    plain += char
    address += char
    index++
  }

  if (!isSafeLinkTarget(plain)) return ''

  return escapeAttributeValue(address, { quoted })
}

/**
 * Write the variables of the value of an attribute.
 *
 * @param raw The value as the author wrote it.
 * @param variables The values of the variables, by name.
 * @param write The way one value is written.
 */
function substituteAttributeText(
  raw: string,
  variables: Record<string, string | undefined | null>,
  write: (value: string) => string,
): string {
  let out = ''
  let index = 0

  while (index < raw.length) {
    const char = raw[index]

    if (char === '{' && raw.startsWith('{{', index)) {
      const tag = variableTag(raw.slice(index))
      if (tag) {
        const value = variableValue(variables, tag.key)
        if (value !== undefined) {
          out += write(value)
          index += tag.length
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
