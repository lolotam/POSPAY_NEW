'use client'

import { useEffect, useState, type FormEvent } from 'react'
import { Button } from '@ui-sdk/react/button'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select'
import { Textarea } from '@ui-sdk/react/textarea'
import { getDictionary } from '@/components/landing/i18n'
import type { LandingLocale } from '@/components/landing/i18n/types'

/** What the visitor writes; the endpoint takes exactly these five fields. */
interface ContactMessage {
  name: string
  email: string
  company: string
  businessType: string
  message: string
}

const EMPTY_MESSAGE: ContactMessage = {
  name: '',
  email: '',
  company: '',
  businessType: '',
  message: '',
}

/** Where the form is: nothing sent yet, on its way, delivered, or refused. */
type SendState = 'idle' | 'sending' | 'sent' | 'failed'

/**
 * The form of the contact page.
 *
 * It posts the same five fields to the same endpoint the page has always used,
 * and says whether the message went out.
 */
export function ContactForm({ locale }: { locale: LandingLocale }) {
  const dictionary = getDictionary(locale)
  const [message, setMessage] = useState(EMPTY_MESSAGE)
  const [state, setState] = useState<SendState>('idle')
  const [hydrated, setHydrated] = useState(false)

  // The submit button stays off until the client has taken over, so an Enter
  // pressed before hydration can never send the fields as a native submission.
  useEffect(() => setHydrated(true), [])

  function setField(field: keyof ContactMessage, value: string) {
    setMessage((current) => ({ ...current, [field]: value }))
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setState('sending')

    try {
      const response = await fetch('/api/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(message),
      })
      if (!response.ok) {
        throw new Error(`The contact endpoint answered ${response.status}`)
      }
      setState('sent')
    } catch {
      setState('failed')
    }
  }

  if (state === 'sent') {
    return (
      <div className="lp-contact__sent" role="status">
        <h3 className="lp-h3">{dictionary.contact.successTitle}</h3>
        <p className="lp-section__lead">{dictionary.contact.successBody}</p>
      </div>
    )
  }

  return (
    <form className="lp-form" method="post" onSubmit={send}>
      <div className="lp-form__row">
        <Field>
          <FieldLabel>{dictionary.contact.fields.name}</FieldLabel>
          <Input
            name="name"
            required
            autoComplete="name"
            placeholder={dictionary.contact.placeholders.name}
            value={message.name}
            onValueChange={(value) => setField('name', value)}
          />
        </Field>

        <Field>
          <FieldLabel>{dictionary.contact.fields.email}</FieldLabel>
          <Input
            name="email"
            type="email"
            required
            autoComplete="email"
            placeholder={dictionary.contact.placeholders.email}
            value={message.email}
            onValueChange={(value) => setField('email', value)}
          />
        </Field>
      </div>

      <div className="lp-form__row">
        <Field>
          <FieldLabel>{dictionary.contact.fields.company}</FieldLabel>
          <Input
            name="company"
            autoComplete="organization"
            placeholder={dictionary.contact.placeholders.company}
            value={message.company}
            onValueChange={(value) => setField('company', value)}
          />
        </Field>

        <Field>
          <FieldLabel>{dictionary.contact.fields.businessType}</FieldLabel>
          <Select
            name="businessType"
            items={dictionary.contact.businessTypes}
            value={message.businessType || null}
            onValueChange={(value) => setField('businessType', value ?? '')}
            placeholder={dictionary.contact.businessTypePlaceholder}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {dictionary.contact.businessTypes.map((type) => (
                <SelectItem key={type.value} value={type.value}>
                  {type.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>

      <Field>
        <FieldLabel>{dictionary.contact.fields.message}</FieldLabel>
        <Textarea
          name="message"
          required
          rows={5}
          placeholder={dictionary.contact.placeholders.message}
          value={message.message}
          onValueChange={(value) => setField('message', value)}
        />
      </Field>

      {state === 'failed' ? (
        <p className="lp-form__error" role="alert">
          {dictionary.contact.error}
        </p>
      ) : null}

      <Button
        type="submit"
        data-variant="accent"
        data-size="lg"
        disabled={!hydrated || state === 'sending'}
      >
        {state === 'sending' ? dictionary.contact.submitting : dictionary.contact.submit}
      </Button>
    </form>
  )
}

export default ContactForm
