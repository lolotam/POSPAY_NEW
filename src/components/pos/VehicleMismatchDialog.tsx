'use client'

import { AlertCircle } from 'lucide-react'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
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
  if (!mismatchInfo || !pendingVehicle) return null

  return (
    <Modal
      isOpen={isOpen}
      onClose={onCancel}
      title={
        <span className="flex items-center gap-3">
          <span className="w-12 h-12 bg-pp-warning-soft rounded-md flex items-center justify-center">
            <AlertCircle className="text-pp-warning" size={24} aria-hidden="true" />
          </span>
          <span className="text-lg font-bold text-pp-fg">Vehicle Ownership</span>
        </span>
      }
      size="sm"
    >
      <p className="text-pp-fg-soft mb-6">
        This vehicle belongs to <strong>{mismatchInfo.vehicleOwnerName}</strong>, not the selected customer.
      </p>
      <div className="space-y-2">
        <Button
          type="button"
          variant="default"
          onClick={onKeepCustomer}
          className="min-h-[44px] xl:min-h-0 w-full py-3 bg-pp-warning text-pp-primary-fg rounded-md font-medium hover:bg-pp-warning"
        >
          Keep Selected Customer
        </Button>
        <Button
          type="button"
          variant="default"
          onClick={onUseVehicleOwner}
          className="min-h-[44px] xl:min-h-0 w-full py-3 bg-pp-primary text-pp-primary-fg rounded-md font-medium hover:bg-pp-primary-hover"
        >
          Use Vehicle Owner
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={onCancel}
          className="min-h-[44px] xl:min-h-0 w-full py-3 border-2 border-pp-border rounded-md font-medium hover:bg-pp-surface-2"
        >
          Cancel
        </Button>
      </div>
    </Modal>
  )
}
