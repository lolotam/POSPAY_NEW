'use client'

import { RegisterChoice } from './RegisterChoice'
import { useTranslations } from 'next-intl'
import type { RestaurantTable } from './types'

interface TableSelectorProps {
  tables: RestaurantTable[]
  selectedTableId: string | null
  onOccupied?:(id:string)=>void
  onSelect: (tableId: string) => void
  disabled?: boolean
}

const STATUS_COLORS: Record<string, { bg: string; border: string; text: string }> = {
  available: { bg: 'bg-pp-success-soft', border: 'border-pp-success', text: 'text-pp-success' },
  occupied: { bg: 'bg-pp-danger-soft', border: 'border-pp-danger', text: 'text-pp-danger' },
  reserved: { bg: 'bg-pp-warning-soft', border: 'border-pp-warning', text: 'text-pp-warning' },
}

export function TableSelector({ tables, selectedTableId, onSelect, onOccupied, disabled }: TableSelectorProps) {
  const t = useTranslations('pos')

  if (tables.length === 0) {
    return (
      <p className="text-xs text-pp-fg-muted text-center py-2">{t('table.noTables')}</p>
    )
  }

  return (
    <div className="grid grid-cols-5 gap-1.5">
      {tables.map(table => {
        const isSelected = table.id === selectedTableId
        const isAvailable = table.status === 'available' || table.status === 'reserved'
        const colors = STATUS_COLORS[table.status] || STATUS_COLORS.available

        return (
          <RegisterChoice aria-pressed={isSelected}
            key={table.id} data-table-id={table.id} data-table-status={table.status}
            onClick={() => table.status==='occupied' && onOccupied ? onOccupied(table.id) : onSelect(table.id)}
            disabled={disabled || (!isAvailable && !isSelected && !(table.status==='occupied' && onOccupied))}
            className={`relative min-h-11 min-w-11 py-2 px-1 rounded border-2 text-center transition-all ${
              isSelected
                ? 'border-pp-primary bg-pp-info-soft ring-2 ring-pp-ring'
                : `${colors.bg} ${colors.border} ${isAvailable ? 'hover:ring-2 hover:ring-pp-ring' : onOccupied && table.status==='occupied' ? 'cursor-pointer' : 'opacity-60 cursor-not-allowed'}`
            }`}
          >
            <span className={`text-xs font-bold ${isSelected ? 'text-pp-primary' : colors.text}`}>
              {table.name}
              {table.status==='occupied' && onOccupied && <span className="sr-only"> {t('running.title')}</span>}
            </span>
            {table.capacity > 0 && (
              <span className="block text-[10px] text-pp-fg-muted">{t('table.capacity', { countText: String(table.capacity) })}</span>
            )}
          </RegisterChoice>
        )
      })}
    </div>
  )
}
