'use client'

import { Button } from '@ui-sdk/react/button'
import { useFormatting } from '@/hooks/useFormatting'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { Clock, Play, Trash2 } from 'lucide-react'
import { displayMoney } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { Modal } from '@/components/ui/modal'
import { useTranslations } from 'next-intl'
import type { HeldSale } from './types'

interface HeldSalesModalProps {
  isOpen: boolean
  onClose: () => void
  heldSales: HeldSale[]
  onRecall: (heldSale: HeldSale) => void
  onDelete: (id: string) => void
}

export function HeldSalesModal({ isOpen, onClose, heldSales, onRecall, onDelete }: HeldSalesModalProps) {
  const t = useTranslations('pos')
  const { currency: currencyCode } = useCurrency()
  const formatting = useFormatting()
  const moneyLocale = useMoneyLocale()

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={
        <span className="flex items-center gap-3">
          <span className="w-10 h-10 bg-pp-warning-soft rounded-md flex items-center justify-center">
            <Clock className="text-pp-warning" size={20} aria-hidden="true" />
          </span>
          <span className="text-lg font-bold text-pp-fg">{t('held.title')} ({formatting.formatCount(heldSales.length)})</span>
        </span>
      }
      size="md"
    >
      {heldSales.length === 0 ? (
        <div className="text-center py-12 text-pp-fg-muted">{t('held.empty')}</div>
      ) : (
        <div className="space-y-3">
          {heldSales.map(held => {
            const quantity = held.cartItems.reduce((sum, item) => sum + Number(item.quantity), 0)
            return (
              <div key={held.id} className="border-2 border-pp-border rounded-2xl p-4 hover:border-pp-warning transition-colors">
                <div className="flex justify-between items-start mb-3">
                  <div>
                    <div className="font-bold text-pp-warning"><bdi dir="ltr">{held.holdNumber}</bdi></div>
                    <div className="text-sm text-pp-fg-muted">{formatting.formatInstant(held.createdAt)}</div>
                  </div>
                  <div className="text-end">
                    <div className="text-lg font-bold">{displayMoney(held.subtotal, currencyCode, { symbol: true, locale: moneyLocale })}</div>
                    <div className="text-xs text-pp-fg-muted">{t('held.itemCount', { count: quantity, countText: formatting.formatQuantity(quantity) })}</div>
                  </div>
                </div>
                {(held.customer || held.vehicle) && (
                  <div className="text-sm text-pp-fg-soft mb-3">
                    {held.customer && <span>{held.customer.name}</span>}
                    {held.customer && held.vehicle && <span> &bull; </span>}
                    {held.vehicle && <span>{held.vehicle.make} {held.vehicle.model}</span>}
                  </div>
                )}
                <div className="flex gap-2">
                  <Button
                    type="button"
                    onClick={() => onRecall(held)}
                    className="min-h-[44px] flex-1 py-2.5 bg-pp-warning text-pp-primary-fg rounded-md font-medium hover:bg-pp-warning flex items-center justify-center gap-2"
                  >
                    <Play size={16} aria-hidden="true" />
                    {t('held.recall')}
                  </Button>
                  <Button
                    type="button"
                    onClick={() => onDelete(held.id)}
                    aria-label={t('held.delete')}
                    className="min-h-[44px] min-w-[44px] px-4 py-2.5 bg-transparent border-2 border-pp-danger text-pp-danger rounded-md hover:bg-pp-danger-soft"
                  >
                    <Trash2 size={16} aria-hidden="true" />
                  </Button>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </Modal>
  )
}
