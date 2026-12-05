import type { Metadata } from 'next'
import RegisterClient from './RegisterClient'

export const metadata: Metadata = {
  title: 'Create Account - PosPay System',
  description: 'Create your PosPay System account. AI-powered POS & business management with unlimited users. Try it free for one month, then subscribe — no credit card needed to start.',
  keywords: ['register', 'create account', 'free POS', 'PosPay System', 'sign up'],
  openGraph: {
    title: 'Start Your Free Month | PosPay System',
    description: 'Try your first company free for one month, then subscribe. AI-powered POS with unlimited users, all features included. No credit card needed to start.',
    images: [{ url: '/og-image.png', width: 1200, height: 630 }],
  },
}

export default function RegisterPage() {
  return <RegisterClient />
}
