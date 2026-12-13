/**
 * The body of a message is an HTML document, so it is cleaned by one list of
 * what is allowed.
 *
 * These tests pin the promises of that list: a frame never reaches the
 * reader of the message, an event handler never runs, an address never
 * names a program or another host, and a sign that opens no tag stays
 * text.
 */
import { previewTemplate } from '@/lib/notifications/templates/preview'
import { substituteTemplate } from '@/lib/notifications/templates/substitute'

/**
 * The document of a body, read by the parser of the browser.
 *
 * The parser reads the body the way the reader of the message reads it, so
 * the assertions are about the document and not about its text.
 */
function parse(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html')
}

/** The addresses of the document that name a program. */
function programAddresses(doc: Document): string[] {
  const addresses: string[] = []
  for (const anchor of Array.from(doc.querySelectorAll('a'))) {
    const href = anchor.getAttribute('href')
    if (href && /^\s*(javascript|data|vbscript):/i.test(href)) addresses.push(href)
  }
  return addresses
}

describe('the body of a message and the list of what is allowed', () => {
  it('drops a frame and the value that reached the content of the frame', () => {
    // The value of a frame is not written, and the value that follows it
    // must not fall into the frame.
    const template = '<iframe srcdoc={{x}} title="{{customer_name}}"></iframe><p>Hello</p>'

    const body = substituteTemplate(
      template,
      { x: '<script>alert(1)</script>', customer_name: 'SECRET-CUSTOMER' },
      { escapeHtml: true },
    )

    const doc = parse(body)

    expect(doc.querySelector('iframe')).toBeNull()
    expect(doc.querySelector('[srcdoc]')).toBeNull()
    expect(body).not.toContain('srcdoc')
    expect(body).not.toContain('SECRET-CUSTOMER')
    expect(doc.body.textContent).toContain('Hello')
  })

  it('drops the event handlers of a tag', () => {
    const template =
      '<p onclick="{{x}}" onerror="{{y}}" onmouseover="{{z}}" onload="{{w}}">Hello</p>'

    const body = substituteTemplate(
      template,
      { x: 'alert(1)', y: 'alert(2)', z: 'alert(3)', w: 'alert(4)' },
      { escapeHtml: true },
    )

    const doc = parse(body)

    expect(doc.querySelector('[onclick]')).toBeNull()
    expect(doc.querySelector('[onerror]')).toBeNull()
    expect(doc.querySelector('[onmouseover]')).toBeNull()
    expect(doc.querySelector('[onload]')).toBeNull()
    expect(body).not.toContain('onclick')
    expect(body).not.toContain('alert(')
    expect(doc.body.textContent).toBe('Hello')
  })

  it('drops a tag that is not on the list', () => {
    const body = substituteTemplate(
      '<button onclick="{{x}}">go</button><object data="x"></object><embed src="y">',
      { x: 'alert(1)' },
      { escapeHtml: true },
    )

    expect(body).not.toContain('<button')
    expect(body).not.toContain('<object')
    expect(body).not.toContain('<embed')
    expect(parse(body).body.textContent).toBe('go')
  })

  it('drops an address that names another host', () => {
    const template = '<a href="{{link}}">x</a>'
    const other = '/' + '/evil.example/x'

    const written = substituteTemplate(template, { link: other }, { escapeHtml: true })
    const authored = substituteTemplate(
      `<a href="${other}">x</a>`,
      {},
      { escapeHtml: true },
    )

    expect(parse(written).querySelector('a')?.getAttribute('href')).toBeNull()
    expect(parse(authored).querySelector('a')?.getAttribute('href')).toBeNull()
  })

  it('drops an address that names a program', () => {
    const payloads = [
      'javascript:alert(1)',
      'JaVaScRiPt:alert(1)',
      ' javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:alert(1)',
    ]

    for (const payload of payloads) {
      // The address is written by the author of the template.
      const authored = substituteTemplate(
        `<a href="${payload}">x</a>`,
        {},
        { escapeHtml: true },
      )

      // The address comes from a value of the data of a customer.
      const written = substituteTemplate(
        '<a href="{{link}}">x</a>',
        { link: payload },
        { escapeHtml: true },
      )

      // The attribute that carries the address is removed, and not emptied.
      expect(parse(authored).querySelector('a')?.hasAttribute('href')).toBe(false)
      expect(parse(written).querySelector('a')?.hasAttribute('href')).toBe(false)
      expect(programAddresses(parse(authored))).toEqual([])
      expect(programAddresses(parse(written))).toEqual([])
    }
  })

  it('drops an address that a character hides', () => {
    // A quote before the scheme, and an entity that writes the scheme, are
    // two ways to write an address that names a program.
    const quoted = substituteTemplate(
      '<a href="{{link}}">x</a>',
      { link: '" javascript:alert(1)' },
      { escapeHtml: true },
    )
    const entity = substituteTemplate(
      '<a href="{{link}}">x</a>',
      { link: '&#106;avascript:alert(1)' },
      { escapeHtml: true },
    )
    const authored = substituteTemplate(
      '<a href="&#106;avascript:alert(1)">x</a>',
      {},
      { escapeHtml: true },
    )

    // No address of the document names a program.
    expect(programAddresses(parse(quoted))).toEqual([])
    expect(programAddresses(parse(entity))).toEqual([])
    expect(programAddresses(parse(authored))).toEqual([])

    // The entity of the author is read as the scheme it writes, so the
    // address is dropped and not kept.
    expect(parse(authored).querySelector('a')?.hasAttribute('href')).toBe(false)
  })

  it('writes a sign that opens no tag as text', () => {
    const body = substituteTemplate(
      '<p>10 <{ 20, {{customer_name}}</p>',
      { customer_name: '<b>Ali</b>' },
      { escapeHtml: true },
    )

    expect(body).toContain('10 &lt;{ 20,')
    expect(body).toContain('&lt;b&gt;Ali&lt;/b&gt;')
    expect(parse(body).body.textContent).toBe('10 <{ 20, <b>Ali</b>')
  })

  it('writes a sign that opens no tag as text in a plain text', () => {
    const body = substituteTemplate('10 <{ 20, {{customer_name}}', { customer_name: 'Ali' })

    expect(body).toBe('10 <{ 20, Ali')
  })
})

describe('the links of a message', () => {
  it('keeps the number of a telephone link', () => {
    const body = substituteTemplate(
      '<a href="tel:{{customer_phone}}">call</a>',
      { customer_phone: '+96550000000' },
      { escapeHtml: true },
    )

    expect(parse(body).querySelector('a')?.getAttribute('href')).toBe('tel:+96550000000')
  })

  it('keeps the address of a post inside a mail link', () => {
    const body = substituteTemplate(
      '<a href="mailto:{{customer_email}}">mail</a>',
      { customer_email: 'ali@example.com' },
      { escapeHtml: true },
    )

    expect(parse(body).querySelector('a')?.getAttribute('href')).toBe('mailto:ali@example.com')
  })

  it('keeps the parameter of a link that the author wrote as an entity', () => {
    const body = substituteTemplate(
      '<a href="https://x/o/{{order_no}}?a=1&amp;print=1">order</a>',
      { order_no: 'ORD-1' },
      { escapeHtml: true },
    )

    const href = parse(body).querySelector('a')?.getAttribute('href')

    expect(href).toBe('https://x/o/ORD-1?a=1&print=1')
    expect(body).toContain('&amp;print=1')
    expect(body).not.toContain('&amp;amp;')
  })
})

describe('the preview of the editor and the sender', () => {
  it('cleans the body of the preview the way the sender cleans it', () => {
    const template = '<iframe srcdoc={{x}} title="{{customer_name}}"></iframe><p>Hello</p>'
    const variables = { x: '<script>alert(1)</script>', customer_name: 'Ali' }

    const preview = previewTemplate(template, 'KWD', variables, { escapeHtml: true })
    const sent = substituteTemplate(template, variables, { escapeHtml: true })

    expect(preview).toBe(sent)
    expect(preview).not.toContain('iframe')
    expect(preview).not.toContain('srcdoc')
  })
})

it('preserves an authored link destination while escaping a substituted text value', () => {
  const markup = '<a href="https://example.com/reset?t=00%2B&amp;step=2">{{customer_name}}</a>'
  expect(previewTemplate(markup, 'KWD', { customer_name: 'A & <B>' }, { escapeHtml: true })).toBe(
    '<a href="https://example.com/reset?t=00%2B&amp;step=2">A &amp; &lt;B&gt;</a>',
  )
})
