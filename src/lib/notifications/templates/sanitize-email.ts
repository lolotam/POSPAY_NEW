/**
 * The cleaning of the HTML body of a message.
 *
 * The body of an email is an HTML document, so it is cleaned in one place
 * with one list of what is allowed: the sender and the sample preview of the
 * editor read the same list, so the preview shows the message that will be
 * sent and not another one.
 *
 * The list is short on purpose. A body carries text, the few tags of a text,
 * the links of the message and its pictures. A frame, a program, an event
 * handler, a form and a style are never part of it, and an address that
 * names another scheme than https, mailto and tel is a program and not an
 * address: the attribute that carries it is dropped.
 *
 * The list is a list of tags and of attributes, never a pattern: a tag that
 * is not on the list is removed with everything it carries, and an attribute
 * that is not on the list is removed from the tag that carries it.
 */

import sanitizeHtml from 'sanitize-html'

/**
 * The tags a body of a message may carry.
 *
 * They are the tags a text is written with: the paragraphs, the lines, the
 * divisions, the spans, the marks of a text, the lists, the titles, the
 * tables and the rules.
 */
export const ALLOWED_EMAIL_TAGS: string[] = [
  'p',
  'br',
  'div',
  'span',
  'a',
  'img',
  'strong',
  'b',
  'em',
  'i',
  'u',
  'ul',
  'ol',
  'li',
  'h1',
  'h2',
  'h3',
  'h4',
  'table',
  'thead',
  'tbody',
  'tr',
  'td',
  'th',
  'hr',
  'blockquote',
]

/**
 * The attributes a tag of a body may carry.
 *
 * A link carries its address, and a picture carries its address, its
 * alternative text and its size. No other attribute is kept: a name of an
 * event handler, a style, a name of a frame and a class are not part of the
 * list, so they are removed from the document.
 */
export const ALLOWED_EMAIL_ATTRIBUTES: Record<string, string[]> = {
  a: ['href'],
  img: ['src', 'alt', 'width', 'height'],
}

/**
 * The schemes an address of a message may carry.
 *
 * A body is read by the reader of the message and not by the engine of the
 * product, so the address of a link is an address and never a program.
 */
export const ALLOWED_EMAIL_SCHEMES: string[] = ['https', 'mailto', 'tel']

/**
 * The attributes that carry an address.
 *
 * The scheme of an address is read in these attributes only: a name of an
 * attribute that carries no address has no scheme to read.
 */
const ADDRESS_ATTRIBUTES: string[] = ['href', 'src']

/**
 * Clean the HTML body of a message.
 *
 * The body that comes out of this function is the body that is sent: the
 * sender and the preview of the editor both go through it, so the preview
 * shows what the reader of the message will read.
 *
 * @param html The body of the message, as it was written.
 * @returns The body of the message, with the markup that is not allowed removed.
 */
export function sanitizeEmailHtml(html: string): string {
  if (!html) return ''

  return sanitizeHtml(html, {
    allowedTags: ALLOWED_EMAIL_TAGS,
    allowedAttributes: ALLOWED_EMAIL_ATTRIBUTES,
    allowedSchemes: ALLOWED_EMAIL_SCHEMES,
    // An address that starts with two slashes names another host, so it is
    // dropped like an address of another scheme.
    allowProtocolRelative: false,
    allowedSchemesAppliedToAttributes: ADDRESS_ATTRIBUTES,
    // A tag that is not on the list is removed with the text it carries: the
    // text of a program is not a text of a message.
    disallowedTagsMode: 'discard',
    // The document is read as a document and not as a fragment of a bigger
    // one: the body of a message is the whole document.
    enforceHtmlBoundary: false,
  })
}
