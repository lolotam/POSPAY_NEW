'use client'

import { ClipboardCheck, AlertTriangle, Camera, Fuel, Clock, CheckCircle2, Pencil, Trash2 } from 'lucide-react'

interface Inspection {
  id: string
  inspectionType: 'check_in' | 'check_out'
  status: 'draft' | 'completed'
  fuelLevel: number | null
  odometerReading: string | null
  startedAt: string
  completedAt: string | null
  _count?: {
    responses: number
    damageMarks: number
    photos: number
  }
}

interface Props {
  inspection: Inspection
  workOrderId: string
  totalChecklistItems?: number
  canModify?: boolean
  onView?: () => void
  onEdit?: () => void
  onDelete?: () => void
}

export function InspectionSummaryCard({
  inspection,
  totalChecklistItems = 0,
  canModify = false,
  onView,
  onEdit,
  onDelete
}: Props) {
  const responseCount = inspection._count?.responses || 0
  const damageCount = inspection._count?.damageMarks || 0
  const photoCount = inspection._count?.photos || 0

  const progressPercent = totalChecklistItems > 0
    ? Math.round((responseCount / totalChecklistItems) * 100)
    : 0

  return (
    <div className={`bg-pp-surface border rounded-md p-4 ${inspection.status === 'completed' ? 'border-pp-success' : 'border-pp-warning'}`}>
      <div className="flex items-start justify-between gap-2 mb-3">
        <div className="flex items-center gap-2 min-w-0">
          <div className={`p-2 rounded ${
            inspection.inspectionType === 'check_in'
              ? 'bg-pp-success-soft'
              : 'bg-pp-info-soft'
          }`}>
            <ClipboardCheck size={20} className={
              inspection.inspectionType === 'check_in'
                ? 'text-pp-success'
                : 'text-pp-info'
            } />
          </div>
          <div className="min-w-0">
            <h3 className="font-medium text-pp-fg">
              {inspection.inspectionType === 'check_in' ? 'Check-in Inspection' : 'Check-out Inspection'}
            </h3>
            <p className="text-xs text-pp-fg-muted">
              {inspection.status === 'completed' ? (
                <>Completed {inspection.completedAt && new Date(inspection.completedAt).toLocaleDateString()}</>
              ) : (
                <>Started {new Date(inspection.startedAt).toLocaleDateString()}</>
              )}
            </p>
          </div>
        </div>
        <span className={`px-2 py-1 text-xs font-medium rounded-full shrink-0 ${
          inspection.status === 'completed'
            ? 'bg-pp-success-soft text-pp-success'
            : 'bg-pp-warning-soft text-pp-warning'
        }`}>
          {inspection.status === 'completed' ? 'Completed' : 'In Progress'}
        </span>
      </div>

      {/* Progress bar */}
      {inspection.status === 'draft' && totalChecklistItems > 0 && (
        <div className="mb-3">
          <div className="flex justify-between text-xs text-pp-fg-muted mb-1">
            <span>Checklist progress</span>
            <span>{responseCount}/{totalChecklistItems}</span>
          </div>
          <div className="h-2 bg-pp-surface-3 rounded-full overflow-hidden">
            <div
              className="h-full bg-pp-accent transition-all"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        </div>
      )}

      {/* Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-3">
        <div className="text-center p-2 bg-pp-surface-2 rounded">
          <CheckCircle2 size={16} className="mx-auto mb-1 text-pp-success" />
          <div className="text-sm font-medium text-pp-fg">{responseCount}</div>
          <div className="text-xs text-pp-fg-muted">Items</div>
        </div>
        <div className="text-center p-2 bg-pp-surface-2 rounded">
          <AlertTriangle size={16} className="mx-auto mb-1 text-pp-warning" />
          <div className="text-sm font-medium text-pp-fg">{damageCount}</div>
          <div className="text-xs text-pp-fg-muted">Damage</div>
        </div>
        <div className="text-center p-2 bg-pp-surface-2 rounded">
          <Camera size={16} className="mx-auto mb-1 text-pp-info" />
          <div className="text-sm font-medium text-pp-fg">{photoCount}</div>
          <div className="text-xs text-pp-fg-muted">Photos</div>
        </div>
        <div className="text-center p-2 bg-pp-surface-2 rounded">
          <Fuel size={16} className="mx-auto mb-1 text-pp-fg-soft" />
          <div className="text-sm font-medium text-pp-fg">{inspection.fuelLevel ?? '-'}%</div>
          <div className="text-xs text-pp-fg-muted">Fuel</div>
        </div>
      </div>

      {/* Odometer */}
      {inspection.odometerReading && (
        <div className="text-sm text-pp-fg-soft mb-3">
          <Clock size={14} className="inline me-1" />
          Odometer: <bdi>{parseFloat(inspection.odometerReading).toLocaleString()}</bdi> km
        </div>
      )}

      {/* Action buttons */}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={onView || onEdit}
          className={`min-h-[44px] xl:min-h-0 flex-1 text-center py-2 px-3 rounded font-medium transition-colors ${
            inspection.status === 'completed'
              ? 'bg-pp-surface-2 text-pp-fg-soft hover:bg-pp-surface-3'
              : 'bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover'
          }`}
        >
          {inspection.status === 'completed' ? 'View Inspection' : 'Continue Inspection'}
        </button>

        {/* Edit button - only show for completed inspections when canModify is true */}
        {canModify && inspection.status === 'completed' && onEdit && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onEdit()
            }}
            className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center px-3 py-2 bg-pp-info-soft text-pp-info rounded hover:bg-pp-surface-3 transition-colors"
            title="Edit Inspection"
            aria-label="Edit Inspection"
          >
            <Pencil size={16} />
          </button>
        )}

        {/* Delete button - only show when canModify is true and inspection is draft */}
        {canModify && inspection.status === 'draft' && onDelete && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onDelete()
            }}
            className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center px-3 py-2 bg-pp-danger-soft text-pp-danger rounded hover:bg-pp-danger/20 transition-colors"
            title="Delete Inspection"
            aria-label="Delete Inspection"
          >
            <Trash2 size={16} />
          </button>
        )}
      </div>
    </div>
  )
}
