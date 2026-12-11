/**
 * The substitution of the variables of a template.
 *
 * Only a variable the map really carries is a variable of the template: the
 * inherited properties of the object are not, and a tag that names one of
 * them keeps its tag like any other unknown one.
 *
 * The values of an HTML document are escaped, so a name that carries tags
 * stays a name. The values of a text message are not.
 */
import { escapeHtmlValue, substituteTemplate } from '@/lib/notifications/templates/substitute'

describe('the substitution of the variables of a template', () => {
  it('replaces a tag that names a variable of the map', () => {
    expect(substituteTemplate('Hi {{customer_name}}!', { customer_name: 'Ali' })).toBe('Hi Ali!')
  })

  it('keeps a tag that names no variable of the map', () => {
    expect(substituteTemplate('Hi {{customer_name}}!', { other: 'Ali' })).toBe('Hi {{customer_name}}!')
  })

  it('keeps a tag that names an inherited property of the map', () => {
    const variables: Record<string, string> = { customer_name: 'Ali' }

    expect(substituteTemplate('{{constructor}}', variables)).toBe('{{constructor}}')
    expect(substituteTemplate('{{toString}}', variables)).toBe('{{toString}}')
    expect(substituteTemplate('{{__proto__}}', variables)).toBe('{{__proto__}}')
    expect(substituteTemplate('{{hasOwnProperty}}', variables)).toBe('{{hasOwnProperty}}')
  })

  it('keeps a tag whose value is empty', () => {
    expect(substituteTemplate('{{a}}-{{b}}', { a: undefined, b: null })).toBe('{{a}}-{{b}}')
  })

  it('escapes the values of an HTML document only', () => {
    const template = '<p>{{customer_name}}</p>'
    const variables = { customer_name: '<script>alert(1)</script>' }

    expect(substituteTemplate(template, variables)).toBe('<p><script>alert(1)</script></p>')
    expect(substituteTemplate(template, variables, { escapeHtml: true })).toBe(
      '<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>',
    )
  })

  it('escapes the characters that carry a meaning in a document', () => {
    expect(escapeHtmlValue('a & b < c > d " e \' f')).toBe(
      'a &amp; b &lt; c &gt; d &quot; e &#39; f',
    )
  })
})
