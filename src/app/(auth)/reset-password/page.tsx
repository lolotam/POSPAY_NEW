import type { Metadata } from 'next'
import ResetPasswordClient from './ResetPasswordClient'

export const metadata: Metadata = {
  title: 'Reset Password - PosPay System',
  description: 'Set a new password for your PosPay System account.',
  openGraph: {
    title: 'Reset Password | PosPay System',
    description: 'Set a new password for your account.',
    images: [{ url: '/og-image.png', width: 1200, height: 630 }],
  },
}

export default function ResetPasswordPage() {
  return <ResetPasswordClient />
}
