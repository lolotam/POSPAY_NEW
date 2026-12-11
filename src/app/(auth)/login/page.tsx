import type { Metadata } from 'next'
import { getTranslations } from 'next-intl/server'
import LoginClient from './LoginClient'

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('auth')

  return {
    title: t('meta.loginTitle'),
    description: t('meta.loginDescription'),
    openGraph: {
      title: t('meta.loginOgTitle'),
      description: t('meta.loginOgDescription'),
      images: [{ url: '/og-image.png', width: 1200, height: 630 }],
    },
  }
}

export default function LoginPage() {
  return <LoginClient />
}
