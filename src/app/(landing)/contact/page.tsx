import type { Metadata } from 'next'
import { pageMetadata } from '@/components/landing/i18n'
import { ContactPage } from '@/components/landing/pages/ContactPage'

export const metadata: Metadata = pageMetadata('ar', 'contact')

export default function Contact() {
  return <ContactPage locale="ar" />
}
