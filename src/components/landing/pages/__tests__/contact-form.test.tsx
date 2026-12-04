import { render, screen } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { ContactForm } from '@/components/landing/pages/ContactForm'
import { en } from '@/components/landing/i18n/en'

// jsdom does not implement the performance entries the ui-sdk select reads
// while it positions its list, so they are stubbed here.
if (typeof performance.getEntriesByType !== 'function') {
  Object.defineProperty(performance, 'getEntriesByType', {
    configurable: true,
    value: () => [],
  })
}

describe('ContactForm', () => {
  it('posts natively, so a submission without scripts never puts the fields in the URL', () => {
    const { container } = render(<ContactForm locale="en" />)
    const form = container.querySelector('form')

    expect(form).not.toBeNull()
    expect(form).toHaveAttribute('method', 'post')
  })

  it('sends the form as a POST in the markup the server renders', () => {
    const html = renderToString(<ContactForm locale="en" />)

    expect(html).toContain('method="post"')
  })

  it('keeps the submit button off until the client has taken over', () => {
    const html = renderToString(<ContactForm locale="en" />)

    expect(html).toMatch(/<button[^>]*\sdisabled/)
  })

  it('enables the submit button once the page is hydrated', () => {
    render(<ContactForm locale="en" />)

    expect(screen.getByRole('button', { name: en.contact.submit })).toBeEnabled()
  })
})
