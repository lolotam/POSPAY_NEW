'use client'

import type { ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { useResolvedPermission } from '@/hooks/usePermission'

export function PayrollViewGate({ children }: { children: ReactNode }) {
  const allowed = useResolvedPermission('viewPayroll')
  const t = useTranslations('staff')
  if (!allowed) return <p role="alert" className="p-6 text-pp-fg-muted">{t('salarySlipDetail.accessDenied')}</p>
  return <>{children}</>
}
