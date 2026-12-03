import { IBM_Plex_Sans_Arabic } from 'next/font/google'
import { DesignSystemPreview } from '@/components/design-system/DesignSystemPreview'

const plexArabic = IBM_Plex_Sans_Arabic({
  subsets: ['arabic'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-plex-arabic',
  display: 'swap',
})

export default function DesignSystemPage() {
  return <DesignSystemPreview fontClassName={plexArabic.variable} />
}
