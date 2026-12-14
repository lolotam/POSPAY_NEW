'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { useTranslations } from 'next-intl'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select'
import { Warehouse, ChevronDown, Check, Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'

interface WarehouseOption {
  id: string
  name: string
  // The purpose branch of the endpoint answers with the name and the branch
  // only (OD-7), so the code and the flags are optional here.
  code?: string
  isDefault?: boolean
  isActive?: boolean
}

interface WarehouseSelectorProps {
  value: string | null
  onChange: (warehouseId: string | null) => void
  userOnly?: boolean // Only show warehouses assigned to current user
  // Station 1.9b, OD-7: a named read of the endpoint. A purpose answers with
  // the active warehouses of every branch of the company, so the dropdown
  // parameters (all, activeOnly) are not sent with it.
  purpose?: 'transfer-destination'
  className?: string
  placeholder?: string
  disabled?: boolean
  required?: boolean
  showCode?: boolean
  size?: 'sm' | 'md' | 'lg'
}

const NONE_VALUE = '__pp_warehouse_none__'

/**
 * QA #226: the reads of the warehouse list that are in flight right now, by
 * URL. A screen that mounts the selector more than once at the same moment
 * (New Estimate asked four times on load) waits for the one read in flight
 * instead of asking again. Nothing is kept once the read is answered, so a
 * later mount always reads the list of now, with the cookie of now.
 */
const readsInFlight = new Map<string, Promise<{ ok: boolean; status: number; data: unknown }>>()

type WarehouseRead = { ok: boolean; status: number; data: unknown }

async function fetchWarehouseList(url: string): Promise<WarehouseRead> {
  const res = await fetch(url)
  return { ok: res.ok, status: res.status, data: res.ok ? await res.json() : null }
}

async function readWarehouses(url: string): Promise<WarehouseRead> {
  const inFlight = readsInFlight.get(url)
  if (inFlight) {
    // A caller that joined a read which then failed reads on its own once:
    // the failure of another caller is not handed to it (review of #242).
    try {
      const shared = await inFlight
      if (shared.ok) return shared
    } catch {
      // the read of the other caller failed: read on its own below
    }
    return fetchWarehouseList(url)
  }
  const read = fetchWarehouseList(url).finally(() => readsInFlight.delete(url))
  readsInFlight.set(url, read)
  return read
}

export function WarehouseSelector({
  value,
  onChange,
  userOnly = false,
  purpose,
  className = '',
  placeholder,
  disabled = false,
  required = false,
  showCode = true,
  size = 'md',
}: WarehouseSelectorProps) {
  const t = useTranslations('ui')
  const resolvedPlaceholder = placeholder ?? t('warehouse.placeholder')
  const [warehouses, setWarehouses] = useState<WarehouseOption[]>([])
  const [loading, setLoading] = useState(true)
  const [open, setOpen] = useState(false)

  const fetchIdRef = useRef(0)
  // The warehouse id this component already auto-selected for the current empty
  // value, so the same state never calls onChange twice.
  const autoSelectedRef = useRef<string | null>(null)

  const fetchWarehouses = useCallback(async () => {
    const requestId = ++fetchIdRef.current
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (purpose) {
        // A purpose read answers with its own list, so the dropdown
        // parameters do not go with it (and userOnly does not apply to it:
        // the answer is every active warehouse of the company).
        params.set('purpose', purpose)
      } else {
        params.set('all', 'true')
        params.set('activeOnly', 'true')
        if (userOnly) params.set('userOnly', 'true')
      }

      const res = await readWarehouses(`/api/warehouses?${params}`)
      if (requestId !== fetchIdRef.current) return

      if (res.ok) {
        setWarehouses(res.data as WarehouseOption[])
      } else {
        // The list of another read (another purpose, userOnly) may not stay
        // selectable when this read fails.
        setWarehouses([])
        console.error(`Error fetching warehouses (${res.status})`)
      }
    } catch (err) {
      if (requestId === fetchIdRef.current) {
        setWarehouses([])
        console.error('Error fetching warehouses:', err)
      }
    } finally {
      if (requestId === fetchIdRef.current) {
        setLoading(false)
      }
    }
  }, [purpose, userOnly])

  useEffect(() => {
    fetchWarehouses()
    return () => {
      fetchIdRef.current += 1
    }
  }, [fetchWarehouses])

  // Auto-select the only warehouse when required. Derived from the latest value,
  // required flag and loaded list, so it also runs when the caller sets value back
  // to null after the list has loaded, and never twice for the same state.
  useEffect(() => {
    if (value) {
      autoSelectedRef.current = null
      return
    }
    if (loading || !required || warehouses.length !== 1) return
    const onlyId = warehouses[0].id
    if (autoSelectedRef.current === onlyId) return
    autoSelectedRef.current = onlyId
    onChange(onlyId)
  }, [value, required, loading, warehouses, onChange])

  const selectedWarehouse = warehouses.find((w) => w.id === value)

  const sizeClasses = {
    sm: 'px-2 py-1 text-pp-sm min-h-[44px] xl:min-h-0',
    md: 'px-3 py-2 text-pp-sm min-h-[44px] xl:min-h-0',
    lg: 'px-4 py-3 text-pp-lg min-h-[44px] xl:min-h-0',
  }

  // If only one warehouse and not required, show simplified view
  // If required, always show the dropdown so user can see their selection
  if (warehouses.length === 1 && !loading && !required) {
    const warehouse = warehouses[0]
    return (
      <div className={cn('flex items-center gap-2 text-pp-fg-soft', className)}>
        <Warehouse size={size === 'sm' ? 14 : size === 'lg' ? 20 : 16} aria-hidden="true" />
        <span className={size === 'sm' ? 'text-pp-sm' : undefined}>
          {warehouse.name}
          {showCode && warehouse.code && (
            <span className="text-pp-fg-muted ms-1">
              <bdi dir="ltr">({warehouse.code})</bdi>
            </span>
          )}
        </span>
      </div>
    )
  }

  const itemToLabel = (id: string) =>
    warehouses.find((w) => w.id === id)?.name ?? id

  return (
    <div className={cn('relative', className)}>
      <Select<string>
        value={value}
        open={open}
        onOpenChange={(nextOpen) => setOpen(nextOpen)}
        disabled={disabled || loading}
        placeholder={resolvedPlaceholder}
        itemToLabel={itemToLabel}
        onValueChange={(nextValue, details) => {
          if (nextValue === NONE_VALUE) {
            details.cancel()
            onChange(null)
            return
          }
          onChange(nextValue)
        }}
      >
        <SelectTrigger
          disabled={disabled || loading}
          aria-label={resolvedPlaceholder}
          aria-required={required || undefined}
          className={cn(
            'w-full flex items-center justify-between gap-2 border rounded-pp-md transition-all text-start',
            sizeClasses[size],
            disabled || loading
              ? 'bg-pp-surface-2 cursor-not-allowed text-pp-fg-muted border-pp-border opacity-60'
              : 'bg-pp-surface hover:border-pp-fg-muted text-pp-fg border-pp-border-strong',
            open && !disabled && !loading && 'ring-2 ring-pp-ring border-pp-ring',
          )}
        >
          <div className="flex items-center gap-2 min-w-0">
            {loading ? (
              <Loader2 size={16} className="animate-spin text-pp-fg-muted flex-shrink-0" aria-hidden="true" />
            ) : (
              <Warehouse size={16} className="text-pp-fg-muted flex-shrink-0" aria-hidden="true" />
            )}
            <SelectValue className="truncate">
              {() =>
                selectedWarehouse ? (
                  <span className="truncate">
                    {selectedWarehouse.name}
                    {showCode && selectedWarehouse.code && (
                      <span className="text-pp-fg-muted ms-1">
                        <bdi dir="ltr">({selectedWarehouse.code})</bdi>
                      </span>
                    )}
                  </span>
                ) : (
                  <span className="text-pp-fg-muted">{resolvedPlaceholder}</span>
                )
              }
            </SelectValue>
          </div>
          <ChevronDown
            size={16}
            className={cn(
              'text-pp-fg-muted flex-shrink-0 transition-transform',
              open && 'rotate-180',
            )}
            aria-hidden="true"
          />
        </SelectTrigger>

        <SelectContent
          side="bottom"
          align="start"
          sideOffset={4}
          className="z-50 min-w-[var(--anchor-width)] max-w-[calc(100dvw-1rem)] [--list-h:var(--available-height)] max-h-[min(var(--list-h,15rem),15rem)] overflow-y-auto bg-pp-surface border border-pp-border rounded-pp-lg shadow-pp-md text-pp-fg"
        >
          {!required && (
            <SelectItem
              value={NONE_VALUE}
              label={t('warehouse.none')}
              className={cn(
                'w-full px-3 py-2 min-h-[44px] xl:min-h-0 text-start flex items-center gap-2 cursor-pointer outline-none transition-colors',
                'data-highlighted:bg-pp-surface-2',
                !value && 'bg-pp-accent-soft text-pp-accent-soft-fg',
              )}
            >
              <span className="w-4 flex-shrink-0" />
              <span className="text-pp-fg-muted">{t('warehouse.none')}</span>
            </SelectItem>
          )}
          {warehouses.map((warehouse) => (
            <SelectItem
              key={warehouse.id}
              value={warehouse.id}
              label={warehouse.name}
              onClick={() => {
                if (warehouse.id === value) {
                  onChange(warehouse.id)
                }
              }}
              onKeyDown={(e) => {
                if ((e.key === 'Enter' || e.key === ' ') && warehouse.id === value) {
                  onChange(warehouse.id)
                }
              }}
              className={cn(
                'w-full px-3 py-2 min-h-[44px] xl:min-h-0 text-start flex items-center gap-2 cursor-pointer outline-none transition-colors',
                'data-highlighted:bg-pp-surface-2',
                value === warehouse.id && 'bg-pp-accent-soft text-pp-accent-soft-fg',
              )}
            >
              <span className="w-4 flex-shrink-0">
                <SelectItemIndicator className="text-pp-accent">
                  <Check size={16} aria-hidden="true" />
                </SelectItemIndicator>
              </span>
              <Warehouse size={16} className="text-pp-fg-muted flex-shrink-0" aria-hidden="true" />
              <span className="flex-1 truncate">
                {warehouse.name}
                {showCode && warehouse.code && (
                  <span className="text-pp-fg-muted ms-1">
                    <bdi dir="ltr">({warehouse.code})</bdi>
                  </span>
                )}
              </span>
              {warehouse.isDefault && (
                <span className="text-pp-xs bg-pp-info-soft text-pp-info px-1.5 py-0.5 rounded-pp-sm flex-shrink-0">
                  {t('warehouse.default')}
                </span>
              )}
            </SelectItem>
          ))}
          {warehouses.length === 0 && (
            <div className="px-3 py-4 text-center text-pp-fg-muted text-pp-sm">
              {t('warehouse.empty')}
            </div>
          )}
        </SelectContent>
      </Select>
    </div>
  )
}

// Hook to get user's default/POS warehouse
export function useUserWarehouse() {
  const t = useTranslations('ui')
  const [warehouse, setWarehouse] = useState<WarehouseOption | null>(null)
  const [loading, setLoading] = useState(true)
  const [needsSetup, setNeedsSetup] = useState(false)
  const [availableWarehouses, setAvailableWarehouses] = useState<WarehouseOption[]>([])

  const fetchPosProfile = useCallback(async () => {
    try {
      const res = await fetch('/api/pos-profiles')
      if (res.ok) {
        const data = await res.json()
        if (data.profile?.warehouse) {
          setWarehouse(data.profile.warehouse)
          setNeedsSetup(false)
        } else {
          setNeedsSetup(data.needsSetup)
          setAvailableWarehouses(data.availableWarehouses || [])
        }
      } else {
        console.error(`Error fetching POS profile (${res.status})`)
      }
    } catch (err) {
      console.error('Error fetching POS profile:', err)
    } finally {
      setLoading(false)
    }
  }, [])

  const selectWarehouse = useCallback(async (warehouseId: string): Promise<{ success: boolean; error?: string }> => {
    try {
      const res = await fetch('/api/pos-profiles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ warehouseId }),
      })

      const data = await res.json()

      if (res.ok) {
        if (data.profile?.warehouse) {
          setWarehouse(data.profile.warehouse)
          setNeedsSetup(false)
        }
        return { success: true }
      }

      // Return the actual error message from API
      return { success: false, error: data.error || t('warehouse.setFailed') }
    } catch (err) {
      console.error('Error setting warehouse:', err)
      return { success: false, error: t('warehouse.networkError') }
    }
  }, [t])

  useEffect(() => {
    fetchPosProfile()
  }, [fetchPosProfile])

  return {
    warehouse,
    loading,
    needsSetup,
    availableWarehouses,
    selectWarehouse,
    refresh: fetchPosProfile,
  }
}
