'use client'

import { AlertCircle } from 'lucide-react'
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
  if (!isOpen || !mismatchInfo || !pendingVehicle) return null

  return (
    <div className="fixed inset-0 bg-[var(--pp-overlay)] backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="bg-pp-surface rounded-2xl p-6 max-w-md w-full shadow-pp-lg">
        <div className="flex items-center gap-3 mb-4">
          <div className="w-12 h-12 bg-pp-warning-soft rounded-md flex items-center justify-center">
            <AlertCircle className="text-pp-warning" size={24} />
          </div>
          <h3 className="text-lg font-bold text-pp-fg">Vehicle Ownership</h3>
        </div>
        <p className="text-pp-fg-soft mb-6">
          This vehicle belongs to <strong>{mismatchInfo.vehicleOwnerName}</strong>, not the selected customer.
        </p>
        <div className="space-y-2">
          <button
            onClick={onKeepCustomer}
            className="w-full py-3 bg-pp-warning text-pp-primary-fg rounded-md font-medium hover:bg-pp-warning"
          >
            Keep Selected Customer
          </button>
          <button
            onClick={onUseVehicleOwner}
            className="w-full py-3 bg-pp-primary text-pp-primary-fg rounded-md font-medium hover:bg-pp-primary-hover"
          >
            Use Vehicle Owner
          </button>
          <button
            onClick={onCancel}
            className="w-full py-3 border-2 border-pp-border rounded-md font-medium hover:bg-pp-surface-2"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  )
}
