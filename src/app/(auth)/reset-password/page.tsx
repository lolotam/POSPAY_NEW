import type { Metadata } from 'next'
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

export default function ResetPasswordPage() {
  return <ResetPasswordClient />
}
