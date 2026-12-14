'use client'

import { useTranslations } from 'next-intl'
import type { AppMessages } from '@/i18n/messages'

type EntityLabelKey = keyof AppMessages['staff']['activityLog']['entityTypes']

export function useActivityEntityLabel() {
  const t = useTranslations('staff.activityLog.entityTypes')

  return (entityType: string) => {
    const key = entityType.replace(/-/g, '_') as EntityLabelKey
    return t.has(key) ? t(key) : key.replace(/_/g, ' ')
  }
}
