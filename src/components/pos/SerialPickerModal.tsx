'use client'

import { useState, useEffect } from 'react'
import { Hash, Loader2, Check } from 'lucide-react'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { useTranslations } from 'next-intl'
import type { Item } from './types'

interface SerialNumber {
  id: string
  serialNumber: string
  warehouseId: string | null
}

interface SerialPickerModalProps {
  isOpen: boolean
  item: Item | null
  warehouseId: string | null
  quantity: number
  onClose: () => void
  onConfirm: (serialIds: string[]) => void
}

export function SerialPickerModal({ isOpen, item, warehouseId, quantity, onClose, onConfirm }: SerialPickerModalProps) {
  const t = useTranslations('pos')
  const [serials, setSerials] = useState<SerialNumber[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (isOpen && item) {
      setSelected(new Set())
      setError(null)
      fetchSerials()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, item?.id, warehouseId])

  async function fetchSerials() {
    if (!item) return
    setLoading(true)
    try {
      const params = new URLSearchParams({ status: 'available', all: 'true' })
      if (warehouseId) params.set('warehouseId', warehouseId)
      const res = await fetch(`/api/items/${item.id}/serial-numbers?${params}`)
      if (!res.ok) throw new Error(t('serial.loadError'))
      const data = await res.json()
      setSerials(Array.isArray(data) ? data : data.data || [])
    } catch {
      setError(t('serial.loadError'))
      setSerials([])
    } finally {
      setLoading(false)
    }
  }

  // Keep the last item while the parent clears it, so the Modal can play its
  // exit animation instead of unmounting abruptly.
  const [lastItem, setLastItem] = useState(item)
  if (item && item !== lastItem) {
    setLastItem(item)
  }
  const shownItem = item ?? lastItem

  if (!shownItem) return null

  function toggleSerial(id: string) {
    setSelected(prev => {
      const next = new Set(prev)
      if (next.has(id)) {
        next.delete(id)
      } else if (next.size < quantity) {
        next.add(id)
      }
      return next
    })
  }

  function handleConfirm() {
    if (selected.size !== quantity) return
    onConfirm(Array.from(selected))
  }

  return (
    <Modal
      isOpen={isOpen && !!item}
      onClose={onClose}
      title={
        <span className="flex items-center gap-2">
          <Hash size={20} className="text-pp-primary" aria-hidden="true" />
          <span className="font-bold text-lg">{t('serial.title')}</span>
        </span>
      }
      size="sm"
      footer={
        <div className="flex gap-3">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            className="h-auto min-h-[44px] xl:min-h-0 flex-1 py-3 bg-pp-surface-2 text-pp-fg-soft rounded-md font-medium hover:bg-pp-surface-3 transition-colors border-0 shadow-none active:bg-pp-surface-3 dark:bg-pp-surface-2 dark:text-pp-fg-soft dark:hover:bg-pp-surface-3"
          >
            {t('common.cancel')}
          </Button>
          <Button
            type="button"
            variant="default"
            onClick={handleConfirm}
            disabled={selected.size !== quantity}
            className="h-auto min-h-[44px] xl:min-h-0 flex-1 py-3 bg-pp-primary text-pp-primary-fg rounded-md font-bold hover:bg-pp-primary-hover transition-colors disabled:opacity-50 active:bg-pp-primary-hover"
          >
            {t('common.addToCart')}
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        {/* Item info */}
        <div className="bg-pp-surface-2 rounded-md p-3">
          <p className="font-semibold text-pp-fg">{shownItem.name}</p>
          <p className="text-sm text-pp-fg-muted mt-1">
            {t('serial.selected', { countText: String(selected.size), totalText: String(quantity) })}
          </p>
        </div>

        {/* Serial list */}
        <div>
          {loading ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 size={24} className="animate-spin text-pp-fg-muted" aria-hidden="true" />
            </div>
          ) : error ? (
            <p className="text-center text-pp-danger py-4 text-sm">{error}</p>
          ) : serials.length === 0 ? (
            <p className="text-center text-pp-fg-muted py-4 text-sm">{t('serial.empty')}</p>
          ) : (
            <div className="space-y-1">
              {serials.map(serial => {
                const isSelected = selected.has(serial.id)
                const isDisabled = !isSelected && selected.size >= quantity
                return (
                  <button
                    key={serial.id}
                    type="button"
                    onClick={() => toggleSerial(serial.id)}
                    disabled={isDisabled}
                    className={`min-h-[44px] w-full px-3 py-2.5 rounded-lg text-start transition-colors ${
                      isSelected
                        ? 'bg-pp-info-soft border border-pp-primary'
                        : isDisabled
                          ? 'opacity-40 cursor-not-allowed'
                          : 'hover:bg-pp-surface-2 border border-transparent'
                    }`}
                  >
                    <span className="flex w-full items-center gap-3">
                      <span className={`w-5 h-5 rounded border-2 flex items-center justify-center shrink-0 ${
                        isSelected ? 'bg-pp-primary border-pp-primary' : 'border-pp-border'
                      }`}>
                        {isSelected && <Check size={14} className="text-pp-primary-fg" aria-hidden="true" />}
                      </span>
                      <bdi dir="ltr" className="font-mono text-sm">{serial.serialNumber}</bdi>
                    </span>
                  </button>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </Modal>
  )
}
