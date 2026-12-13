/**
 * The substitution of the variables of a template.
 *
 * Only a variable the map really carries is a variable of the template: the
 * inherited properties of the object are not, and a tag that names one of
 * them keeps its tag like any other unknown one.
 *
 * The values of an HTML document are written as text, and the document that
 * comes out of the substitution is cleaned by the list of what is allowed.
 * The values of a text message are written as they are.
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

  it('keeps the markup of the document and writes the value in the text only', () => {
    const template = '<p>Hi {{customer_name}}, see <a href="/terms">the terms</a>.</p>'

    expect(substituteTemplate(template, { customer_name: 'Ali' }, { escapeHtml: true })).toBe(
      '<p>Hi Ali, see <a href="/terms">the terms</a>.</p>',
    )
  })

  it('drops the attributes that are not on the list', () => {
    const template = '<p class="greeting" style="color:red">Hi</p>'

    expect(substituteTemplate(template, {}, { escapeHtml: true })).toBe('<p>Hi</p>')
  })

  it('writes a value of an attribute so that it cannot end the attribute', () => {
    expect(
      substituteTemplate(
        '<img alt="{{note}}" src="/a.png">',
        { note: 'a "b" c' },
        { escapeHtml: true },
      ),
    ).toBe('<img alt="a &quot;b&quot; c" src="/a.png" />')
  })

  it('writes a value of an unquoted attribute so that it cannot reach the next attribute', () => {
    const body = substituteTemplate(
      '<img alt={{note}} src="/a.png">',
      { note: 'a b" onerror=alert(1)' },
      { escapeHtml: true },
    )

    expect(body).not.toContain('onerror')
    expect(body).not.toContain('alert(')
    expect(body).toContain('src="/a.png"')
  })

  it('writes the value of a tag as a text', () => {
    // The value is written as a text, so it cannot carry a tag of its own:
    // the list of what is allowed decides what the document carries.
    expect(
      substituteTemplate(
        '<{{tag}} class="{{class}}">x</{{tag}}>',
        { tag: 'b', class: 'greeting' },
        { escapeHtml: true },
      ),
    ).toBe('<b>x</b>')
  })

  it('keeps the address of a link only when it is one of the allowed ones', () => {
    const template = '<a href="{{link}}">x</a>'

    expect(
      substituteTemplate(template, { link: 'https://example.com/a' }, { escapeHtml: true }),
    ).toBe('<a href="https://example.com/a">x</a>')
    expect(
      substituteTemplate(template, { link: 'mailto:a@example.com' }, { escapeHtml: true }),
    ).toBe('<a href="mailto:a@example.com">x</a>')
    expect(
      substituteTemplate(template, { link: 'tel:+96550000000' }, { escapeHtml: true }),
    ).toBe('<a href="tel:+96550000000">x</a>')
  })

  it('drops the address of a link that names another scheme', () => {
    const template = '<a href="{{link}}">x</a>'

    expect(
      substituteTemplate(template, { link: 'javascript:alert(1)' }, { escapeHtml: true }),
    ).toBe('<a>x</a>')
    expect(
      substituteTemplate(template, { link: 'java\tscript:alert(1)' }, { escapeHtml: true }),
    ).toBe('<a>x</a>')
    expect(
      substituteTemplate(template, { link: 'data:text/html,<script>' }, { escapeHtml: true }),
    ).toBe('<a>x</a>')
  })

  it('drops the address of a picture that names another scheme', () => {
    expect(
      substituteTemplate(
        '<img src="{{picture}}" alt="x">',
        { picture: 'javascript:alert(1)' },
        { escapeHtml: true },
      ),
    ).toBe('<img alt="x" />')
  })

  it('keeps the number of a telephone link', () => {
    expect(
      substituteTemplate(
        '<a href="tel:{{customer_phone}}">call</a>',
        { customer_phone: '+96550000000' },
        { escapeHtml: true },
      ),
    ).toBe('<a href="tel:+96550000000">call</a>')
  })

  it('keeps the number of an order inside the path of a link', () => {
    expect(
      substituteTemplate(
        '<a href="https://x/orders/{{order_no}}">order</a>',
        { order_no: 'ORD-2024-001' },
        { escapeHtml: true },
      ),
    ).toBe('<a href="https://x/orders/ORD-2024-001">order</a>')
  })

  it('keeps the address of a post inside a mail link', () => {
    expect(
      substituteTemplate(
        '<a href="mailto:{{customer_email}}">mail</a>',
        { customer_email: 'ali@example.com' },
        { escapeHtml: true },
      ),
    ).toBe('<a href="mailto:ali@example.com">mail</a>')
  })

  it('drops the event handler of a tag', () => {
    expect(
      substituteTemplate(
        '<p onclick="{{x}}">go</p>',
        { x: 'alert(1)' },
        { escapeHtml: true },
      ),
    ).toBe('<p>go</p>')
  })

  it('drops a style and a frame', () => {
    expect(
      substituteTemplate('<p style="color:{{x}}">a</p>', { x: 'red' }, { escapeHtml: true }),
    ).toBe('<p>a</p>')
    expect(
      substituteTemplate(
        '<iframe srcdoc="{{x}}"></iframe>',
        { x: '<script>alert(1)</script>' },
        { escapeHtml: true },
      ),
    ).toBe('')
  })

  it('reads a sign that opens no tag as text', () => {
    expect(
      substituteTemplate(
        '<p>10 < 20, {{customer_name}}</p>',
        { customer_name: '<b>Ali</b>' },
        { escapeHtml: true },
      ),
    ).toBe('<p>10 &lt; 20, &lt;b&gt;Ali&lt;/b&gt;</p>')
  })

  it('drops an address that names a program', () => {
    expect(
      substituteTemplate(
        '<a href="javascript:{{x}}">x</a>',
        { x: 'alert(1)' },
        { escapeHtml: true },
      ),
    ).toBe('<a>x</a>')
    expect(
      substituteTemplate(
        '<form action="{{x}}"><button>go</button></form>',
        { x: 'javascript:alert(1)' },
        { escapeHtml: true },
      ),
    ).toBe('go')
  })

  it('writes the values of a text message as they are', () => {
    const template = '<a href="{{link}}">{{name}}</a>'

    expect(substituteTemplate(template, { link: 'javascript:alert(1)', name: '<b>Ali</b>' })).toBe(
      '<a href="javascript:alert(1)"><b>Ali</b></a>',
    )
  })

  it('escapes the characters that carry a meaning in a document', () => {
    const backtick = String.fromCharCode(96)

    expect(escapeHtmlValue('a & b < c > d " e \' f ' + backtick + ' g = h')).toBe(
      'a &amp; b &lt; c &gt; d &quot; e &#39; f &#96; g &#61; h',
    )
  })
})

it('substitutes machine values once and preserves token spelling and authored text', () => {
  expect(substituteTemplate('Tenant ١٢: {{otp}} | {{reset_token}} | {{unknown_token}}', {
    otp: '001234', reset_token: 'a+%2F{{otp}}',
  })).toBe('Tenant ١٢: 001234 | a+%2F{{otp}} | {{unknown_token}}')
})
