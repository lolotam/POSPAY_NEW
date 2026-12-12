import type { Metadata } from 'next'
import { getTranslations } from 'next-intl/server'
import ForgotPasswordClient from './ForgotPasswordClient'

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('auth')

  return {
    title: t('meta.forgotPasswordTitle'),
    description: t('meta.forgotPasswordDescription'),
    openGraph: {
      title: t('meta.forgotPasswordOgTitle'),
      description: t('meta.forgotPasswordOgDescription'),
      images: [{ url: '/og-image.png', width: 1200, height: 630 }],
    },
  }
}

export default function ForgotPasswordPage() {
  return <ForgotPasswordClient />
}
