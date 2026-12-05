'use client'

import { useState } from 'react'
import { AlertCircle } from 'lucide-react'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { useTranslations } from 'next-intl'
import type { Vehicle } from './types'

interface VehicleMismatchDialogProps {
  isOpen: boolean
  mismatchInfo: { vehicleOwnerName: string; vehicleOwnerId: string } | null
  pendingVehicle: Vehicle | null
  onKeepCustomer: () => void
  onUseVehicleOwner: () => void
  onCancel: () => void
}

export function VehicleMismatchDialog({
  isOpen,
  mismatchInfo,
  pendingVehicle,
  onKeepCustomer,
  onUseVehicleOwner,
  onCancel,
}: VehicleMismatchDialogProps) {
  const t = useTranslations('pos')

  // Keep the last values while the parent clears them, so the Modal can play
  // its exit animation instead of unmounting abruptly.
  const [lastMismatchInfo, setLastMismatchInfo] = useState(mismatchInfo)
  if (mismatchInfo && mismatchInfo !== lastMismatchInfo) {
    setLastMismatchInfo(mismatchInfo)
  }
  const shownMismatchInfo = mismatchInfo ?? lastMismatchInfo
  const [lastPendingVehicle, setLastPendingVehicle] = useState(pendingVehicle)
  if (pendingVehicle && pendingVehicle !== lastPendingVehicle) {
    setLastPendingVehicle(pendingVehicle)
  }
  const shownPendingVehicle = pendingVehicle ?? lastPendingVehicle

  if (!shownMismatchInfo || !shownPendingVehicle) return null

  return (
    <Modal
      isOpen={isOpen && !!mismatchInfo && !!pendingVehicle}
      onClose={onCancel}
      title={
        <span className="flex items-center gap-3">
          <span className="w-12 h-12 bg-pp-warning-soft rounded-md flex items-center justify-center">
            <AlertCircle className="text-pp-warning" size={24} aria-hidden="true" />
          </span>
          <span className="text-lg font-bold text-pp-fg">{t('vehicleMismatch.title')}</span>
        </span>
      }
      size="sm"
    >
      <p className="text-pp-fg-soft mb-6">
        {t.rich('vehicleMismatch.body', {
          ownerName: shownMismatchInfo.vehicleOwnerName,
          strong: (chunks) => <strong>{chunks}</strong>,
        })}
      </p>
      <div className="space-y-2">
        <button
          type="button"
          onClick={onKeepCustomer}
          className="min-h-[44px] w-full py-3 bg-pp-warning text-pp-primary-fg rounded-md font-medium hover:bg-pp-warning active:bg-pp-warning"
        >
          {t('vehicleMismatch.keepCustomer')}
        </button>
        <Button
          type="button"
          variant="default"
          onClick={onUseVehicleOwner}
          className="h-auto min-h-[44px] xl:min-h-0 w-full py-3 bg-pp-primary text-pp-primary-fg rounded-md font-medium hover:bg-pp-primary-hover active:bg-pp-primary-hover"
        >
          {t('vehicleMismatch.useOwner')}
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={onCancel}
          className="h-auto min-h-[44px] xl:min-h-0 w-full py-3 border-2 border-pp-border rounded-md font-medium hover:bg-pp-surface-2 bg-transparent text-pp-fg-soft shadow-none active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2"
        >
          {t('common.cancel')}
        </Button>
      </div>
    </Modal>
  )
}
