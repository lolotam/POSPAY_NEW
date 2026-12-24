'use client'

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@ui-sdk/react/dialog'
import { button, primary } from '../attendance/presentation'
import { group } from './shared'

type Counts = { pendingLeaveCount: number; pendingOvertimeCount: number }
type Props = {
  run: { id: string; runNo: string; totalEmployees: number; salarySlips?: Array<{ status: string }> }
  onClose: () => void
  onConfirm: () => Promise<void>
}

export function PayrollPendingItems({ run, onClose, onConfirm }: Props) {
  const t = useTranslations('staff.payrollRunDetail')
  const [counts, setCounts] = useState<Counts | null>()
  const [busy, setBusy] = useState(false)
  const [reloadCount, setReloadCount] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const timer = window.setTimeout(() => { controller.abort(); setCounts(null) }, 15000)
    fetch(`/api/payroll-runs/${run.id}/pending-items`, { cache: 'no-store', signal }).then(async response => {
      if (!response.ok) throw Error('COUNTS_UNAVAILABLE')
      const data: Counts = await response.json()
      if (signal.aborted) return
      const valid = [data.pendingLeaveCount, data.pendingOvertimeCount].every(n => Number.isSafeInteger(n) && n >= 0)
      setCounts(valid ? data : null)
    }).catch(() => { if (!signal.aborted) setCounts(null) })
      .finally(() => window.clearTimeout(timer))
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [run.id, reloadCount])
  async function confirm() {
    if (busy || counts === undefined) return
    setBusy(true)
    try { await onConfirm() } finally { onClose() }
  }
  const draftSlipCount = Array.isArray(run.salarySlips) ? run.salarySlips.filter(s => s.status === 'draft').length : run.totalEmployees
  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose() }}>
    <DialogBackdrop className="fixed inset-0 z-50 bg-black/50" />
    <DialogContent className="fixed inset-0 z-50 m-auto grid h-fit max-h-[90dvh] w-[92vw] max-w-md gap-4 overflow-y-auto rounded-xl bg-pp-surface p-5 text-pp-fg break-words">
      <DialogTitle className="text-lg font-semibold">{t('confirmProcess.title')}</DialogTitle>
      <DialogDescription>{t('confirmProcess.message', { runNo: run.runNo, count: draftSlipCount })}</DialogDescription>
      <div aria-live="polite">
        {counts === undefined ? t('pendingItems.loading') : counts === null ? <>
          <p>{t('pendingItems.unavailable')}</p>
          <Button className={button} onClick={() => { setCounts(undefined); setReloadCount(c => c + 1) }}>
            {t('pendingItems.retry')}
          </Button>
        </> : <>
          <p>{t('pendingItems.leave', { count: String(counts.pendingLeaveCount) })}</p>
          <p>{t('pendingItems.overtime', { count: String(counts.pendingOvertimeCount) })}</p>
          {(counts.pendingLeaveCount > 0 || counts.pendingOvertimeCount > 0) &&
            <p role="alert" className="font-semibold">{t('pendingItems.warning')}</p>}
        </>}
      </div>
      <p>{t('pendingItems.guidance')}</p>
      <div className={group}>
        <DialogClose className={button} disabled={busy}>{t('pendingItems.back')}</DialogClose>
        <Button className={primary} disabled={busy || counts === undefined} onClick={confirm}
          data-agent-confirm={t('confirmProcess.title')}>{t('confirmProcess.confirm')}</Button>
      </div>
    </DialogContent>
  </Dialog>
}
