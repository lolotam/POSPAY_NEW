import type { Metadata } from 'next'
import { connection } from 'next/server'
import { notFound } from 'next/navigation'

export const metadata: Metadata = {
  title: 'PosPay design system',
  robots: { index: false, follow: false },
}

export default async function DesignSystemLayout({ children }: { children: React.ReactNode }) {
  await connection()

  if (process.env.NODE_ENV === 'production' && process.env.DESIGN_SYSTEM_PREVIEW !== '1') {
    notFound()
  }

  return children
}
