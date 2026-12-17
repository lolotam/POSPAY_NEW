import { getTranslations } from 'next-intl/server'
export default function AdminAuthLayout({
  children,
}: {
  children: React.ReactNode
}) {
  // No authentication check for auth pages
  return <>{children}</>
}

export async function generateMetadata() {
  const t = await getTranslations('sysControl')
  return { title: t('adminAccess') }
}
