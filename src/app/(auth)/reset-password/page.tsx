import type { Metadata } from 'next'
import { cookies, headers } from 'next/headers'
import { readResetTokenCookie, resetContext } from '@/lib/auth/reset-token-cookie'
import { getTranslations } from 'next-intl/server'
import ResetPasswordClient from './ResetPasswordClient'

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('auth')

  return {
    title: t('meta.resetPasswordTitle'),
    description: t('meta.resetPasswordDescription'),
    openGraph: {
      title: t('meta.resetPasswordOgTitle'),
      description: t('meta.resetPasswordOgDescription'),
      images: [{ url: '/og-image.png', width: 1200, height: 630 }],
    },
  }
}

export default async function ResetPasswordPage() {
  const [cookieStore, requestHeaders] = await Promise.all([cookies(), headers()])
  const hasResetToken = Boolean(readResetTokenCookie(cookieStore, resetContext({ headers: requestHeaders })))
  return <ResetPasswordClient hasResetToken={hasResetToken} />
}
