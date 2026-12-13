'use client'

import { Fragment, useState, useRef, useCallback, useEffect, KeyboardEvent } from 'react'
import { useTranslations } from 'next-intl'
import { Plus, Trash2, ChevronDown, ChevronRight, Save, RotateCcw, Check } from 'lucide-react'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui-sdk/react/select'
import { cn } from '@/lib/utils'
import { useFormatting } from '@/hooks/useFormatting'
import type { Formatting } from '@/i18n/formatting'
import { sumDecimals } from '@/lib/money'
import { displayAmount } from '@/lib/utils/money-values'
import { Button } from './button'
import { Input } from './input'
import { LinkField, LinkFieldOption } from './link-field'

// ============================================
// TYPES
// ============================================

export type ColumnType = 'text' | 'number' | 'currency' | 'select' | 'link' | 'readonly' | 'checkbox'

export interface ColumnDef<T> {
  key: keyof T | string
  label: string
  type: ColumnType
  width?: string
  minWidth?: string
  align?: 'left' | 'center' | 'right'
  editable?: boolean
  required?: boolean
  placeholder?: string
  // For select type
  options?: { value: string; label: string }[]
  // For link type (async search)
  fetchOptions?: (search: string) => Promise<LinkFieldOption[]>
  onCreateNew?: (name: string) => void
  createLabel?: string
  // For number/currency
  /** Keep committed numeric edits as decimal text for callers that store exact amounts. */
  decimalText?: boolean
  min?: number
  max?: number
  step?: number | 'any'
  precision?: number
  /** Reject an invalid numeric edit on commit while still allowing the cell to be cleared. */
  validateNumber?: (value: number) => boolean
  // Custom render
  render?: (value: unknown, row: T, rowIndex: number) => React.ReactNode
  // Calculated field
  calculate?: (row: T) => number | string
  // On change callback (option is passed for link type columns)
  onChange?: (value: unknown, row: T, rowIndex: number, option?: LinkFieldOption) => Partial<T> | void
  // Hidden column (used for data but not displayed)
  hidden?: boolean
}

export interface EditableGridProps<T extends Record<string, unknown>> {
  columns: ColumnDef<T>[]
  data: T[]
  onChange: (data: T[]) => void
  onRowAdd?: () => T | Promise<T>
  onRowDelete?: (row: T, index: number) => void | Promise<void>
  onRowChange?: (row: T, index: number, field: string, value: unknown, option?: LinkFieldOption) => void | Promise<void>
  emptyRow?: Partial<T>
  idField?: keyof T
  className?: string
  maxHeight?: string
  showRowNumbers?: boolean
  showDeleteButton?: boolean
  showAddButton?: boolean
  addButtonLabel?: string
  emptyMessage?: string
  disabled?: boolean
  loading?: boolean
  // Footer totals
  footerTotals?: { key: string; label?: string }[]
  // Row grouping (for bundles)
  groupBy?: keyof T
  groupHeader?: (groupValue: unknown, rows: T[]) => React.ReactNode
  isGroupCollapsible?: boolean
  // Highlight new rows
  highlightNewRows?: boolean
  // Manual save mode (no auto-save on blur)
  manualSave?: boolean
  // Callback when user wants to save all changes (manual save mode)
  // deletedRows contains rows marked for deletion (only saved rows, not temp rows)
  onSaveChanges?: (
    dirtyRows: { row: T; index: number; changes: Record<string, unknown> }[],
    deletedRows?: T[]
  ) => void | Promise<void>
  // External dirty state control
  dirtyRowIds?: Set<string>
  onDirtyChange?: (dirtyRowIds: Set<string>) => void
  // Business type for context-aware rendering
  businessType?: string
}

// ============================================
// EDITABLE CELL COMPONENT
// ============================================

interface EditableCellProps<T> {
  column: ColumnDef<T>
  value: unknown
  row: T
  rowIndex: number
  onChange: (value: unknown, option?: LinkFieldOption) => void
  onKeyDown: (e: KeyboardEvent<HTMLInputElement | HTMLButtonElement>) => void
  disabled?: boolean
  isEditing: boolean
  onStartEdit: () => void
  onEndEdit: () => void
  inputRef?: React.RefObject<HTMLInputElement | HTMLButtonElement | null>
  /**
   * The formatting of the screen.
   *
   * The grid builds it once and hands it to every cell, so a hundred rows
   * read one set of formatters and not a hundred of them.
   */
  formatting: Formatting
}

// Keep the numeric prefix accepted by older grid callers without rounding
// their decimal text through a JavaScript number.
const DECIMAL_PREFIX = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)/

function gridDecimal(value: unknown): string | number {
  if (typeof value === 'number') return Number.isFinite(value) ? displayAmount(value) : '0'
  return typeof value === 'string' ? DECIMAL_PREFIX.exec(value.trim())?.[0] ?? '0' : '0'
}

function EditableCell<T extends Record<string, unknown>>({
  column,
  value,
  row,
  rowIndex,
  onChange,
  onKeyDown,
  disabled,
  isEditing,
  onStartEdit,
  onEndEdit,
  inputRef,
  formatting,
}: EditableCellProps<T>) {
  const t = useTranslations('ui')
  const [localValue, setLocalValue] = useState(value)
  // For link columns, initialize displayValue from the current cell value (e.g. serviceName, itemName)
  // so that existing rows loaded from the API show their display text instead of the placeholder.
  const [linkDisplayValue, setLinkDisplayValue] = useState(
    column.type === 'link' ? String(value ?? '') : ''
  )

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLocalValue(value)
    // Keep linkDisplayValue in sync when value changes externally (e.g. after refetch)
    if (column.type === 'link') {
      setLinkDisplayValue(String(value ?? ''))
    }
  }, [value, column.type])

  const handleBlur = () => {
    const valid = typeof localValue !== 'number' || column.validateNumber?.(localValue) !== false
    if (!valid) {
      setLocalValue(value)
    } else if (localValue !== value) {
      onChange(column.decimalText && typeof localValue === 'string' && localValue !== ''
        ? sumDecimals([localValue])
        : localValue)
    }
    onEndEdit()
  }

  const handleKeyDownLocal = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      handleBlur()
    }
    onKeyDown(e)
  }

  // Render calculated or readonly
  if (column.type === 'readonly' || column.calculate) {
    const displayValue = column.calculate ? column.calculate(row) : value
    return (
      <div className={cn(
        'px-2 py-1.5 text-sm',
        column.align === 'right' && 'text-end',
        column.align === 'center' && 'text-center',
        'text-pp-fg-soft'
      )}>
        {column.render ? column.render(displayValue, row, rowIndex) : (
          column.type === 'currency'
            ? formatting.formatMoney(gridDecimal(displayValue), { symbol: false, decimals: column.precision || 2 })
            : column.type === 'readonly' && typeof displayValue === 'number'
            ? formatting.formatQuantity(displayValue, {
                minimumFractionDigits: column.precision || 2,
                maximumFractionDigits: column.precision || 2,
              })
            : String(displayValue ?? '')
        )}
      </div>
    )
  }

  // Custom render
  if (column.render && !isEditing) {
    return (
      <div
        className={cn(
          'px-2 py-1.5 text-sm cursor-pointer hover:bg-pp-surface-2 rounded min-h-[44px] xl:min-h-0',
          column.align === 'right' && 'text-end',
          column.align === 'center' && 'text-center',
        )}
        onClick={!disabled && column.editable !== false ? onStartEdit : undefined}
      >
        {column.render(value, row, rowIndex)}
      </div>
    )
  }

  // Checkbox — ui-sdk owns the checked state and the change contract. The box stays
  // 16px; the pseudo-element grows the hit area to 44x44 below xl without changing layout.
  if (column.type === 'checkbox') {
    return (
      <div className="flex justify-center items-center min-h-[44px] xl:min-h-0">
        <Checkbox
          checked={Boolean(value)}
          disabled={disabled || column.editable === false}
          onCheckedChange={(next) => onChange(next === true)}
          aria-label={column.label}
          className="size-[16px] relative after:content-[''] after:absolute after:-inset-[15px] xl:after:hidden"
        >
          <CheckboxIndicator>
            <Check aria-hidden="true" className="size-3" />
          </CheckboxIndicator>
        </Checkbox>
      </div>
    )
  }

  // Select dropdown
  if (column.type === 'select' && column.options) {
    const placeholder = column.placeholder || t('select.selectPlaceholder')
    const options = [{ value: '', label: placeholder }, ...column.options.filter(option => option.value !== '')]
    return (
      <Select
        value={String(localValue ?? '')}
        items={options}
        virtualFocus
        onValueChange={(next) => {
          if (next === null) return
          setLocalValue(next)
          onChange(next)
        }}
        disabled={disabled || column.editable === false}
      >
        <SelectTrigger
          ref={inputRef as React.RefObject<HTMLButtonElement>}
          aria-label={column.label}
          onBlur={onEndEdit}
          onKeyDown={onKeyDown}
          className="w-full min-h-[44px] xl:min-h-0 px-2 py-1.5 text-sm text-start bg-transparent text-pp-fg border-0 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pp-ring disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent className="z-50 max-h-[var(--available-height)] min-w-[var(--anchor-width)] overflow-auto rounded border border-pp-border bg-pp-surface shadow-pp-lg">
          {options.map(({ value, label }) => (
            <SelectItem key={value} value={value} className="flex min-h-[44px] xl:min-h-0 cursor-pointer items-center px-2 py-1.5 text-sm data-highlighted:bg-pp-surface-2">{label}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    )
  }

  // Link field (async search)
  if (column.type === 'link' && column.fetchOptions) {
    return (
      <LinkField
        value={String(localValue ?? '')}
        onChange={(val, option) => {
          setLocalValue(val)
          setLinkDisplayValue(option?.label || '')
          // Pass option through onChange for link fields
          onChange(val, option)
          // Also trigger column-level onChange if defined (pass option for link fields)
          if (column.onChange) {
            column.onChange(val, row, rowIndex, option)
          }
        }}
        fetchOptions={column.fetchOptions}
        onCreateNew={column.onCreateNew}
        createLabel={column.createLabel}
        placeholder={column.placeholder}
        displayValue={linkDisplayValue}
        disabled={disabled || column.editable === false}
      />
    )
  }

  // Number or currency input
  if (column.type === 'number' || column.type === 'currency') {
    if (!isEditing) {
      return (
        <div
          className={cn(
            'px-2 py-1.5 text-sm cursor-pointer hover:bg-pp-surface-2 rounded min-h-[44px] xl:min-h-0',
            column.align === 'right' ? 'text-end' : column.align === 'center' ? 'text-center' : 'text-start',
            'text-pp-fg'
          )}
          onClick={!disabled && column.editable !== false ? onStartEdit : undefined}
        >
          {column.type === 'currency'
            ? formatting.formatMoney(gridDecimal(value), {
                symbol: false,
                decimals: column.precision || 2,
              })
            : formatting.formatQuantity(typeof value === 'number' ? value : Number.parseFloat(String(value)) || 0, {
                minimumFractionDigits: 0,
                maximumFractionDigits: column.precision || 3,
              })
          }
        </div>
      )
    }

    return (
      <Input
        ref={inputRef as React.RefObject<HTMLInputElement>}
        type="number"
        value={localValue !== undefined && localValue !== null ? String(localValue) : ''}
        onChange={(e) => {
          const entered = e.target.value
          if (column.decimalText) {
            if (entered === '' || DECIMAL_PREFIX.exec(entered)?.[0] === entered) setLocalValue(entered)
          } else {
            setLocalValue(entered === '' ? '' : Number(entered))
          }
        }}
        onBlur={handleBlur}
        onKeyDown={handleKeyDownLocal}
        min={column.min}
        max={column.max}
        step={column.step || 'any'}
        disabled={disabled || column.editable === false}
        placeholder={column.placeholder}
        className={cn(
          'min-h-[44px] xl:min-h-0 border-pp-ring bg-pp-surface text-pp-fg focus-visible:ring-pp-ring',
          column.align === 'right' && 'text-end',
          disabled && 'opacity-50 cursor-not-allowed'
        )}
        autoFocus
      />
    )
  }

  // Text input
  if (!isEditing) {
    return (
      <div
        className={cn(
          'px-2 py-1.5 text-sm cursor-pointer hover:bg-pp-surface-2 rounded min-h-[44px] xl:min-h-0',
          column.align === 'right' ? 'text-end' : column.align === 'center' ? 'text-center' : 'text-start',
          'text-pp-fg'
        )}
        onClick={!disabled && column.editable !== false ? onStartEdit : undefined}
      >
        {String(value ?? '') || <span className="text-pp-fg-muted">{column.placeholder || '-'}</span>}
      </div>
    )
  }

  return (
    <Input
      ref={inputRef as React.RefObject<HTMLInputElement>}
      type="text"
      value={String(localValue ?? '')}
      onChange={(e) => setLocalValue(e.target.value)}
      onBlur={handleBlur}
      onKeyDown={handleKeyDownLocal}
      disabled={disabled || column.editable === false}
      placeholder={column.placeholder}
      className={cn(
        'min-h-[44px] xl:min-h-0 border-pp-ring bg-pp-surface text-pp-fg focus-visible:ring-pp-ring',
        column.align === 'right' && 'text-end',
        disabled && 'opacity-50 cursor-not-allowed'
      )}
      autoFocus
    />
  )
}

// ============================================
// EDITABLE GRID COMPONENT
// ============================================

export function EditableGrid<T extends Record<string, unknown>>({
  columns,
  data,
  onChange,
  onRowAdd,
  onRowDelete,
  onRowChange,
  emptyRow,
  idField = 'id' as keyof T,
  className,
  maxHeight = '400px',
  showRowNumbers = true,
  showDeleteButton = true,
  showAddButton = true,
  addButtonLabel,
  emptyMessage,
  disabled = false,
  loading = false,
  footerTotals,
  groupBy,
  groupHeader,
  isGroupCollapsible = true,
  highlightNewRows = true,
  manualSave = false,
  onSaveChanges,
  dirtyRowIds: externalDirtyRowIds,
  onDirtyChange,
  businessType: _businessType,
}: EditableGridProps<T>) {
  const t = useTranslations('ui')
  // The formatting of the screen, built once for the whole grid: every row
  // and every cell of the grid read the same formatters.
  const formatting = useFormatting()
  const resolvedAddButtonLabel = addButtonLabel ?? t('grid.addRow')
  const resolvedEmptyMessage = emptyMessage ?? t('grid.emptyMessage')
  const [editingCell, setEditingCell] = useState<{ row: number; col: number } | null>(null)
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set())
  const [newRowIds, setNewRowIds] = useState<Set<string>>(new Set())
  // Internal dirty tracking for manual save mode
  const [internalDirtyRowIds, setInternalDirtyRowIds] = useState<Set<string>>(new Set())
  const [pendingChanges, setPendingChanges] = useState<Map<string, Record<string, unknown>>>(new Map())
  // Track rows marked for deletion (in manual save mode)
  const [pendingDeletions, setPendingDeletions] = useState<Set<string>>(new Set())
  const inputRef = useRef<HTMLInputElement | HTMLButtonElement | null>(null)
  const tableRef = useRef<HTMLTableElement>(null)

  // Use external or internal dirty state
  const dirtyRowIds = externalDirtyRowIds ?? internalDirtyRowIds
  const setDirtyRowIds = onDirtyChange ?? setInternalDirtyRowIds
  // Include pending deletions in dirty count so Save button appears
  const hasDirtyRows = dirtyRowIds.size > 0 || pendingDeletions.size > 0

  const visibleColumns = columns.filter(col => !col.hidden)

  // Focus input when editing starts
  useEffect(() => {
    if (editingCell && inputRef.current) {
      inputRef.current.focus()
      if (inputRef.current instanceof HTMLInputElement) {
        inputRef.current.select()
      }
    }
  }, [editingCell])

  // Track new rows for highlight animation
  useEffect(() => {
    if (highlightNewRows && newRowIds.size > 0) {
      const timer = setTimeout(() => {
        setNewRowIds(new Set())
      }, 2000)
      return () => clearTimeout(timer)
    }
  }, [newRowIds, highlightNewRows])

  const handleCellChange = useCallback((rowIndex: number, columnKey: string, value: unknown, option?: LinkFieldOption) => {
    const column = columns.find(c => c.key === columnKey)
    const row = data[rowIndex]
    const rowId = String(row[idField])

    // Apply column-level onChange if exists (pass option for link fields)
    let updates: Partial<T> = { [columnKey]: value } as Partial<T>
    if (column?.onChange) {
      const extraUpdates = column.onChange(value, row, rowIndex, option)
      if (extraUpdates) {
        updates = { ...updates, ...extraUpdates }
      }
    }

    // Update local data
    const newData = [...data]
    newData[rowIndex] = { ...row, ...updates }
    onChange(newData)

    // In manual save mode, track dirty rows instead of calling onRowChange
    if (manualSave) {
      // Mark row as dirty
      const newDirtyIds = new Set(dirtyRowIds)
      newDirtyIds.add(rowId)
      setDirtyRowIds(newDirtyIds)

      // Track changes for this row
      setPendingChanges(prev => {
        const newMap = new Map(prev)
        const existingChanges = newMap.get(rowId) || {}
        newMap.set(rowId, { ...existingChanges, [columnKey]: value })
        return newMap
      })

      // For link fields, still call onRowChange so parent can populate related fields
      // (e.g., itemName, itemSku, unitPrice when itemId is selected)
      if (column?.type === 'link' && onRowChange && option) {
        onRowChange(newData[rowIndex], rowIndex, columnKey, value, option)
      }
    } else {
      // Auto-save mode: call external handler immediately
      if (onRowChange) {
        onRowChange(newData[rowIndex], rowIndex, columnKey, value, option)
      }
    }
  }, [data, columns, onChange, onRowChange, manualSave, idField, dirtyRowIds, setDirtyRowIds])

  const handleAddRow = useCallback(async () => {
    let newRow: T
    if (onRowAdd) {
      newRow = await onRowAdd()
    } else if (emptyRow) {
      newRow = { ...emptyRow, [idField]: `temp-${Date.now()}` } as T
    } else {
      newRow = { [idField]: `temp-${Date.now()}` } as T
    }

    const newData = [...data, newRow]
    onChange(newData)

    // Track for highlight
    if (highlightNewRows) {
      setNewRowIds(new Set([String(newRow[idField])]))
    }

    // Start editing first editable cell in new row
    const firstEditableCol = visibleColumns.findIndex(col => col.editable !== false && col.type !== 'readonly' && !col.calculate)
    if (firstEditableCol >= 0) {
      setTimeout(() => {
        setEditingCell({ row: newData.length - 1, col: firstEditableCol })
      }, 50)
    }
  }, [data, onChange, onRowAdd, emptyRow, idField, visibleColumns, highlightNewRows])

  const handleDeleteRow = useCallback(async (rowIndex: number) => {
    const row = data[rowIndex]
    const rowId = String(row[idField])
    const isNewRow = rowId.startsWith('temp-') || (row as Record<string, unknown>).isNew

    // In manual save mode, defer deletion for saved rows
    if (manualSave && !isNewRow) {
      // Mark row for deletion - will be deleted when Save is clicked
      setPendingDeletions(prev => new Set(prev).add(rowId))
      // Remove from dirty tracking (changes don't matter if being deleted)
      const newDirtyIds = new Set(dirtyRowIds)
      newDirtyIds.delete(rowId)
      setDirtyRowIds(newDirtyIds)
      setPendingChanges(prev => {
        const newMap = new Map(prev)
        newMap.delete(rowId)
        return newMap
      })
      return // Don't remove from data yet - show with strikethrough
    }

    // For new/temp rows or non-manual-save mode, delete immediately
    if (onRowDelete && !isNewRow) {
      await onRowDelete(row, rowIndex)
    }
    const newData = data.filter((_, i) => i !== rowIndex)
    onChange(newData)

    // Remove from dirty tracking
    if (manualSave) {
      const newDirtyIds = new Set(dirtyRowIds)
      newDirtyIds.delete(rowId)
      setDirtyRowIds(newDirtyIds)
      setPendingChanges(prev => {
        const newMap = new Map(prev)
        newMap.delete(rowId)
        return newMap
      })
    }
  }, [data, onChange, onRowDelete, manualSave, idField, dirtyRowIds, setDirtyRowIds])

  // Handle saving all changes (manual save mode)
  const handleSaveChanges = useCallback(async () => {
    if (!onSaveChanges || (dirtyRowIds.size === 0 && pendingDeletions.size === 0)) return

    const dirtyRows = data
      .map((row, index) => ({
        row,
        index,
        changes: pendingChanges.get(String(row[idField])) || {},
      }))
      .filter(({ row }) => dirtyRowIds.has(String(row[idField])))

    // Get rows marked for deletion
    const deletedRows = data.filter(row => pendingDeletions.has(String(row[idField])))

    await onSaveChanges(dirtyRows, deletedRows.length > 0 ? deletedRows : undefined)

    // Clear dirty state after successful save
    setDirtyRowIds(new Set())
    setPendingChanges(new Map())
    // Clear pending deletions - parent should remove them from data after API calls
    setPendingDeletions(new Set())
  }, [data, dirtyRowIds, pendingDeletions, pendingChanges, onSaveChanges, idField, setDirtyRowIds])

  // Discard all changes (manual save mode)
  const handleDiscardChanges = useCallback(() => {
    setDirtyRowIds(new Set())
    setPendingChanges(new Map())
    setPendingDeletions(new Set())
    // Note: This doesn't revert data - parent should handle that if needed
  }, [setDirtyRowIds])

  const handleKeyDown = useCallback((e: KeyboardEvent<HTMLInputElement | HTMLButtonElement>, rowIndex: number, colIndex: number) => {
    if (e.key === 'Tab') {
      e.preventDefault()
      const nextCol = e.shiftKey ? colIndex - 1 : colIndex + 1

      if (nextCol >= 0 && nextCol < visibleColumns.length) {
        // Check if next column is editable
        const nextColumn = visibleColumns[nextCol]
        if (nextColumn.editable !== false && nextColumn.type !== 'readonly' && !nextColumn.calculate) {
          setEditingCell({ row: rowIndex, col: nextCol })
        } else {
          // Find next editable column
          const direction = e.shiftKey ? -1 : 1
          let searchCol = nextCol + direction
          while (searchCol >= 0 && searchCol < visibleColumns.length) {
            const col = visibleColumns[searchCol]
            if (col.editable !== false && col.type !== 'readonly' && !col.calculate) {
              setEditingCell({ row: rowIndex, col: searchCol })
              return
            }
            searchCol += direction
          }
          // Move to next/prev row
          const nextRow = e.shiftKey ? rowIndex - 1 : rowIndex + 1
          if (nextRow >= 0 && nextRow < data.length) {
            const firstEditableIdx = e.shiftKey
              ? visibleColumns.length - 1 - [...visibleColumns].reverse().findIndex(col => col.editable !== false && col.type !== 'readonly' && !col.calculate)
              : visibleColumns.findIndex(col => col.editable !== false && col.type !== 'readonly' && !col.calculate)
            if (firstEditableIdx >= 0) {
              setEditingCell({ row: nextRow, col: firstEditableIdx })
            }
          }
        }
      }
    } else if (e.key === 'Escape') {
      setEditingCell(null)
    } else if (e.key === 'ArrowDown' && e.altKey) {
      e.preventDefault()
      if (rowIndex < data.length - 1) {
        setEditingCell({ row: rowIndex + 1, col: colIndex })
      }
    } else if (e.key === 'ArrowUp' && e.altKey) {
      e.preventDefault()
      if (rowIndex > 0) {
        setEditingCell({ row: rowIndex - 1, col: colIndex })
      }
    }
  }, [visibleColumns, data.length])

  const toggleGroup = (groupValue: string) => {
    setCollapsedGroups(prev => {
      const newSet = new Set(prev)
      if (newSet.has(groupValue)) {
        newSet.delete(groupValue)
      } else {
        newSet.add(groupValue)
      }
      return newSet
    })
  }

  // Group data if groupBy is specified
  const groupedData = groupBy
    ? data.reduce((acc, row, index) => {
        const groupValue = String(row[groupBy] ?? '__ungrouped__')
        if (!acc[groupValue]) {
          acc[groupValue] = []
        }
        acc[groupValue].push({ row, originalIndex: index })
        return acc
      }, {} as Record<string, { row: T; originalIndex: number }[]>)
    : null

  // Calculate footer totals.
  //
  // The total is an exact sum of decimals: the money module adds them, so a
  // total is never the sum of floats, and the presentation rounds it once,
  // at the precision of its column.
  const totals = footerTotals?.reduce((acc, { key }) => {
    const column = columns.find(c => c.key === key)
    const values = data.map((row) => {
      const value = column?.calculate ? column.calculate(row) : row[key as keyof T]
      if (column?.type === 'currency') return gridDecimal(value)
      const numeric = typeof value === 'number' ? value : Number.parseFloat(String(value)) || 0
      return displayAmount(numeric)
    })
    acc[key] = sumDecimals(values)
    return acc
  }, {} as Record<string, string>)

  return (
    <div className={cn('border border-pp-border rounded overflow-hidden', className)}>
      <div className="overflow-auto" style={{ maxHeight }}>
        <table ref={tableRef} className="w-full text-sm">
          <thead className="bg-pp-surface-2 sticky top-0 z-10">
            <tr>
              {showRowNumbers && (
                <th className="w-10 px-2 py-2 text-center text-xs font-medium text-pp-fg-muted border-b border-pp-border">
                  #
                </th>
              )}
              {visibleColumns.map((col) => (
                <th
                  key={String(col.key)}
                  className={cn(
                    'px-2 py-2 text-xs font-medium text-pp-fg-muted border-b border-pp-border',
                    col.align === 'right' ? 'text-end' : col.align === 'center' ? 'text-center' : 'text-start'
                  )}
                  style={{ width: col.width, minWidth: col.minWidth }}
                >
                  {col.label}
                  {col.required && <span className="text-pp-danger ms-0.5">*</span>}
                </th>
              ))}
              {showDeleteButton && (
                <th className="w-10 px-2 py-2 text-center text-xs font-medium text-pp-fg-muted border-b border-pp-border">

                </th>
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-pp-border">
            {data.length === 0 ? (
              <tr>
                <td
                  colSpan={visibleColumns.length + (showRowNumbers ? 1 : 0) + (showDeleteButton ? 1 : 0)}
                  className="px-4 py-8 text-center text-pp-fg-muted"
                >
                  {resolvedEmptyMessage}
                </td>
              </tr>
            ) : groupedData ? (
              // Render grouped data
              Object.entries(groupedData).map(([groupValue, rows]) => {
                const isCollapsed = collapsedGroups.has(groupValue)
                const isUngrouped = groupValue === '__ungrouped__'

                return (
                  <Fragment key={groupValue}>
                    {!isUngrouped && (
                      <tr className="bg-pp-accent-soft">
                        <td
                          colSpan={visibleColumns.length + (showRowNumbers ? 1 : 0) + (showDeleteButton ? 1 : 0)}
                          className="px-2 py-2"
                        >
                          <Button
                            type="button"
                            variant="ghost"
                            onClick={() => isGroupCollapsible && toggleGroup(groupValue)}
                            className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 px-2 text-sm font-medium text-pp-accent-soft-fg hover:bg-pp-accent-soft hover:text-pp-accent-soft-fg"
                          >
                            {isGroupCollapsible && (
                              isCollapsed ? <ChevronRight size={16} aria-hidden="true" className="rtl:-scale-x-100" /> : <ChevronDown size={16} aria-hidden="true" />
                            )}
                            {groupHeader ? groupHeader(groupValue, rows.map(r => r.row)) : groupValue}
                            <span className="text-xs text-pp-fg-muted">
                              ({t('grid.groupItemCount', { count: rows.length, countText: formatting.formatQuantity(rows.length) })})
                            </span>
                          </Button>
                        </td>
                      </tr>
                    )}
                    {!isCollapsed && rows.map(({ row, originalIndex }) => (
                      <tr
                        key={String(row[idField]) || originalIndex}
                        className={cn(
                          'hover:bg-pp-surface-2 transition-colors',
                          !isUngrouped && 'bg-pp-accent-soft/30',
                          highlightNewRows && newRowIds.has(String(row[idField])) && 'animate-pulse bg-pp-success-soft'
                        )}
                      >
                        {showRowNumbers && (
                          <td className="px-2 py-1 text-center text-xs text-pp-fg-muted">
                            {originalIndex + 1}
                          </td>
                        )}
                        {visibleColumns.map((col, colIdx) => (
                          <td
                            key={String(col.key)}
                            className={cn(
                              'px-1 py-0.5',
                              col.align === 'right' ? 'text-end' : col.align === 'center' ? 'text-center' : 'text-start'
                            )}
                          >
                            <EditableCell
                              formatting={formatting}
                              column={col}
                              value={row[col.key as keyof T]}
                              row={row}
                              rowIndex={originalIndex}
                              onChange={(value, option) => handleCellChange(originalIndex, String(col.key), value, option)}
                              onKeyDown={(e) => handleKeyDown(e, originalIndex, colIdx)}
                              disabled={disabled || loading}
                              isEditing={editingCell?.row === originalIndex && editingCell?.col === colIdx}
                              onStartEdit={() => setEditingCell({ row: originalIndex, col: colIdx })}
                              onEndEdit={() => setEditingCell(null)}
                              inputRef={editingCell?.row === originalIndex && editingCell?.col === colIdx ? inputRef : undefined}
                            />
                          </td>
                        ))}
                        {showDeleteButton && (
                          <td className="px-1 py-0.5 text-center">
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              onClick={() => handleDeleteRow(originalIndex)}
                              disabled={disabled || loading}
                              aria-label={t('grid.deleteRow')}
                              title={t('grid.deleteRow')}
                              className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 text-pp-fg-muted hover:text-pp-danger hover:bg-pp-danger-soft"
                            >
                              <Trash2 size={14} aria-hidden="true" />
                            </Button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </Fragment>
                )
              })
            ) : (
              // Render flat data
              data.map((row, rowIndex) => {
                const rowId = String(row[idField])
                const isDirty = manualSave && dirtyRowIds.has(rowId)
                const isPendingDeletion = manualSave && pendingDeletions.has(rowId)
                return (
                <tr
                  key={rowId || String(rowIndex)}
                  className={cn(
                    'hover:bg-pp-surface-2 transition-colors',
                    highlightNewRows && newRowIds.has(rowId) && 'animate-pulse bg-pp-success-soft',
                    isDirty && !isPendingDeletion && 'bg-pp-warning-soft border-s-2 border-s-pp-warning',
                    isPendingDeletion && 'bg-pp-danger-soft opacity-60 border-s-2 border-s-pp-danger'
                  )}
                >
                  {showRowNumbers && (
                    <td className={cn(
                      "px-2 py-1 text-center text-xs text-pp-fg-muted",
                      isPendingDeletion && 'line-through'
                    )}>
                      {rowIndex + 1}
                    </td>
                  )}
                  {visibleColumns.map((col, colIdx) => (
                    <td
                      key={String(col.key)}
                      className={cn(
                        'px-1 py-0.5',
                        col.align === 'right' ? 'text-end' : col.align === 'center' ? 'text-center' : 'text-start',
                        isPendingDeletion && 'line-through text-pp-fg-muted'
                      )}
                    >
                      <EditableCell
                        formatting={formatting}
                        column={col}
                        value={row[col.key as keyof T]}
                        row={row}
                        rowIndex={rowIndex}
                        onChange={(value, option) => handleCellChange(rowIndex, String(col.key), value, option)}
                        onKeyDown={(e) => handleKeyDown(e, rowIndex, colIdx)}
                        disabled={disabled || loading || isPendingDeletion}
                        isEditing={editingCell?.row === rowIndex && editingCell?.col === colIdx}
                        onStartEdit={() => setEditingCell({ row: rowIndex, col: colIdx })}
                        onEndEdit={() => setEditingCell(null)}
                        inputRef={editingCell?.row === rowIndex && editingCell?.col === colIdx ? inputRef : undefined}
                      />
                    </td>
                  ))}
                  {showDeleteButton && (
                    <td className="px-1 py-0.5 text-center">
                      {!isPendingDeletion && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={() => handleDeleteRow(rowIndex)}
                          disabled={disabled || loading}
                          aria-label={t('grid.deleteRow')}
                          title={t('grid.deleteRow')}
                          className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 text-pp-fg-muted hover:text-pp-danger hover:bg-pp-danger-soft"
                        >
                          <Trash2 size={14} aria-hidden="true" />
                        </Button>
                      )}
                    </td>
                  )}
                </tr>
              )})
            )}
          </tbody>
          {/* Footer totals */}
          {footerTotals && totals && data.length > 0 && (
            <tfoot className="bg-pp-surface-2 border-t border-pp-border">
              <tr>
                {showRowNumbers && <td className="px-2 py-2"></td>}
                {visibleColumns.map((col) => {
                  const totalConfig = footerTotals.find(t => t.key === col.key)
                  const totalValue = totals[String(col.key)]
                  return (
                    <td
                      key={String(col.key)}
                      className={cn(
                        'px-2 py-2 text-sm font-medium',
                        col.align === 'right' ? 'text-end' : col.align === 'center' ? 'text-center' : 'text-start',
                        'text-pp-fg'
                      )}
                    >
                      {totalConfig ? (
                        totalValue !== undefined ? (
                          col.type === 'currency'
                            ? formatting.formatMoney(totalValue, {
                                symbol: false,
                                decimals: col.precision || 2,
                              })
                            : col.type === 'number'
                              ? formatting.formatQuantity(totalValue, {
                                  minimumFractionDigits: col.precision || 2,
                                  maximumFractionDigits: col.precision || 2,
                                })
                              : totalValue
                        ) : (totalConfig.label || '')
                      ) : ''}
                    </td>
                  )
                })}
                {showDeleteButton && <td className="px-2 py-2"></td>}
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {/* Footer: Add row button and Save Changes (manual save mode) */}
      {(showAddButton || (manualSave && hasDirtyRows)) && (
        <div className="px-2 py-2 bg-pp-surface-2 border-t border-pp-border flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            {showAddButton && (
              <Button
                type="button"
                variant="ghost"
                onClick={handleAddRow}
                disabled={disabled || loading}
                className="min-h-[44px] xl:min-h-0 px-3 text-sm text-pp-accent hover:bg-pp-accent-soft hover:text-pp-accent"
              >
                <Plus size={16} aria-hidden="true" />
                {resolvedAddButtonLabel}
              </Button>
            )}
          </div>

          {/* Manual Save Mode: Save/Discard buttons */}
          {manualSave && hasDirtyRows && (
            <div className="flex items-center gap-2">
              <span className="text-xs text-pp-warning">
                {dirtyRowIds.size > 0 && t('grid.unsavedChanges', { count: dirtyRowIds.size, countText: String(dirtyRowIds.size) })}
                {dirtyRowIds.size > 0 && pendingDeletions.size > 0 && ', '}
                {pendingDeletions.size > 0 && (
                  <span className="text-pp-danger">
                    {t('grid.pendingDeletions', { count: pendingDeletions.size, countText: String(pendingDeletions.size) })}
                  </span>
                )}
              </span>
              <Button
                type="button"
                variant="ghost"
                onClick={handleDiscardChanges}
                disabled={disabled || loading}
                className="min-h-[44px] xl:min-h-0 px-3 text-sm text-pp-fg-soft hover:bg-pp-surface-3 hover:text-pp-fg"
              >
                <RotateCcw size={14} aria-hidden="true" />
                {t('grid.discard')}
              </Button>
              <Button
                type="button"
                variant="success"
                onClick={handleSaveChanges}
                disabled={disabled || loading}
                className="min-h-[44px] xl:min-h-0 px-3 text-sm"
              >
                <Save size={14} aria-hidden="true" />
                {t('grid.saveChanges')}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
