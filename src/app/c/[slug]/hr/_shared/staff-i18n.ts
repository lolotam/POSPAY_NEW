'use client'

import { useTranslations } from 'next-intl'

export { useStaffMonths } from './staff-months'

/**
 * The caption of a stored status code. The code itself stays the payload and
 * is the fallback for a code this namespace does not know.
 */
export function useStaffStatusLabel() {
  const t = useTranslations('staff')

  const labels: Record<string, string> = {
    active: t('common.status.active'),
    inactive: t('common.status.inactive'),
    on_leave: t('common.status.onLeave'),
    suspended: t('common.status.suspended'),
    terminated: t('common.status.terminated'),
    resigned: t('common.status.resigned'),
    draft: t('common.status.draft'),
    submitted: t('common.status.submitted'),
    cancelled: t('common.status.cancelled'),
    processing: t('common.status.processing'),
    completed: t('common.status.completed'),
    failed: t('common.status.failed'),
    pending: t('common.status.pending'),
    pending_approval: t('common.status.pendingApproval'),
    approved: t('common.status.approved'),
    disbursed: t('common.status.disbursed'),
    partially_recovered: t('common.status.partiallyRecovered'),
    fully_recovered: t('common.status.fullyRecovered'),
    paid: t('common.status.paid'),
  }

  return (code: string) => labels[code] ?? code
}
