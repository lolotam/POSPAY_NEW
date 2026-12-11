import type { Metadata } from 'next'
import { getTranslations } from 'next-intl/server'
import RegisterClient from './RegisterClient'

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('auth')

  return {
    title: t('meta.registerTitle'),
    keywords: ['register', 'create account', 'free POS', 'PosPay System', 'sign up'],
    description: t('meta.registerDescription'),
    openGraph: {
      title: t('meta.registerOgTitle'),
      description: t('meta.registerOgDescription'),
      images: [{ url: '/og-image.png', width: 1200, height: 630 }],
    },
  }
}

export default function RegisterPage() {
  return <RegisterClient />
}
