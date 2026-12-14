'use client'

import { PrintSettings } from '@/lib/print/types'
import { DEFAULT_CURRENCY_CODE } from '@/lib/money/currencies'
import { isPositiveAmount, quantityText, usePrintDocument } from './document-labels'

interface SalesOrderItem {
  id: string
  itemId: string | null
  itemName: string
  itemSku: string | null
  quantity: string
  fulfilledQuantity: string
  unitPrice: string
  discount: string
  tax: string
  total: string
}

interface SalesOrderData {
  orderNo: string
  status: string
  customerName: string | null
  warehouseName: string | null
  deliveryDate: string | null
  subtotal: string
  taxAmount: string
  discountAmount: string
  total: string
  notes: string | null
  createdByName: string | null
  cancellationReason: string | null
  createdAt: string
  items: SalesOrderItem[]
}

interface SalesOrderTemplateProps {
  salesOrder: SalesOrderData
  settings: PrintSettings
  businessName: string
  businessAddress?: string
  businessPhone?: string
  businessEmail?: string
  currencyCode?: string
}

export function SalesOrderTemplate({
  salesOrder,
  settings,
  businessName,
  businessAddress,
  businessPhone,
  businessEmail,
  currencyCode
}: SalesOrderTemplateProps) {
  // The document reads the captured context of the print (station 2.7h).
  const { t, locale, dir, statusLabel, formatting } = usePrintDocument()

  // The currency of the document is the currency of the tenant, unless the
  // document names one of its own.
  const currency = currencyCode || formatting.context.currency || DEFAULT_CURRENCY_CODE

  /**
   * The amount of the order.
   *
   * The value is the exact text of the document; the presentation rounds it
   * once, at the minor unit of the currency, and the amount itself is never
   * changed by it.
   */
  const formatAmount = (value: string | null) =>
    formatting.formatMoney(value, { currency, symbol: true })

  /** The instant of the document, in the zone and in the clock of the tenant. */
  const formatDateTime = (date: string | null) =>
    date ? formatting.formatDateTime(date) : '-'

  /** The day of the document, in the pattern of the tenant. */
  const formatDate = (date: string | null) =>
    date ? formatting.formatCivilDate(date) : '-'

  /** The quantity of a line, with the grouping of the language. */
  const formatQuantity = (value: string) =>
    formatting.formatQuantity(quantityText(value))

  return (
    <div className="print-content" dir={dir} lang={locale}>
      {/* Header */}
      {settings.showHeader && (
        <div className="text-center mb-4 border-b pb-4">
          <h1 className="text-2xl font-bold">{businessName}</h1>
          {businessAddress && <p className="text-sm text-gray-600">{businessAddress}</p>}
          <div className="text-sm text-gray-600">
            {businessPhone && <span>{businessPhone}</span>}
            {businessPhone && businessEmail && <span> | </span>}
            {businessEmail && <span>{businessEmail}</span>}
          </div>
        </div>
      )}

      {/* Document Title */}
      <div className="text-center mb-4">
        <h2 className="text-xl font-bold">{t('documents.salesOrder.title')}</h2>
        <p className="text-lg font-semibold">{salesOrder.orderNo}</p>
        <div className="flex justify-center gap-4 text-sm mt-2">
          <span className="px-2 py-1 bg-gray-100 rounded">
            {t('labels.status')}: {statusLabel(salesOrder.status)}
          </span>
        </div>
      </div>

      {/* Dates */}
      <div className="grid grid-cols-2 gap-4 mb-4 text-sm">
        <div>
          <span className="text-gray-600">{t('labels.created')}:</span>{' '}
          <span className="font-medium">{formatDateTime(salesOrder.createdAt)}</span>
        </div>
        {salesOrder.deliveryDate && (
          <div>
            <span className="text-gray-600">{t('labels.deliveryDate')}:</span>{' '}
            <span className="font-medium">{formatDate(salesOrder.deliveryDate)}</span>
          </div>
        )}
      </div>

      {/* Customer & Warehouse Info */}
      <div className="grid grid-cols-2 gap-4 mb-4">
        <div className="border rounded p-3">
          <h3 className="font-semibold text-sm mb-2 border-b pb-1">{t('labels.customer')}</h3>
          {salesOrder.customerName ? (
            <p className="font-medium">{salesOrder.customerName}</p>
          ) : (
            <p className="text-gray-500 text-sm">{t('labels.noCustomer')}</p>
          )}
        </div>
        <div className="border rounded p-3">
          <h3 className="font-semibold text-sm mb-2 border-b pb-1">{t('labels.warehouse')}</h3>
          {salesOrder.warehouseName ? (
            <p className="font-medium">{salesOrder.warehouseName}</p>
          ) : (
            <p className="text-gray-500 text-sm">{t('labels.noWarehouse')}</p>
          )}
        </div>
      </div>

      {/* Order Items */}
      {salesOrder.items.length > 0 && (
        <div className="mb-4">
          <h3 className="font-semibold text-sm mb-2">{t('labels.orderItems')}</h3>
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-gray-100">
                <th className="text-start py-2 px-2">#</th>
                <th className="text-start py-2 px-2">{t('labels.item')}</th>
                <th className="text-start py-2 px-2">{t('labels.sku')}</th>
                <th className="text-end py-2 px-2">{t('labels.qty')}</th>
                <th className="text-end py-2 px-2">{t('labels.fulfilled')}</th>
                <th className="text-end py-2 px-2">{t('labels.unitPrice')}</th>
                <th className="text-end py-2 px-2">{t('labels.discount')}</th>
                <th className="text-end py-2 px-2">{t('labels.tax')}</th>
                <th className="text-end py-2 px-2">{t('labels.total')}</th>
              </tr>
            </thead>
            <tbody>
              {salesOrder.items.map((item, index) => (
                <tr key={item.id} className="border-b">
                  <td className="py-2 px-2">{index + 1}</td>
                  <td className="py-2 px-2">{item.itemName}</td>
                  <td className="py-2 px-2"><bdi>{item.itemSku || '-'}</bdi></td>
                  <td className="text-end py-2 px-2">{formatQuantity(item.quantity)}</td>
                  <td className="text-end py-2 px-2">{formatQuantity(item.fulfilledQuantity)}</td>
                  <td className="text-end py-2 px-2">{formatAmount(item.unitPrice)}</td>
                  <td className="text-end py-2 px-2">{isPositiveAmount(item.discount, currency) ? formatAmount(item.discount) : '-'}</td>
                  <td className="text-end py-2 px-2">{isPositiveAmount(item.tax, currency) ? formatAmount(item.tax) : '-'}</td>
                  <td className="text-end py-2 px-2">{formatAmount(item.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Totals */}
      <div className="border-t pt-4 mt-4">
        <div className="flex justify-end">
          <div className="w-64">
            <div className="flex justify-between text-sm mb-1">
              <span className="text-gray-600">{t('labels.subtotal')}:</span>
              <span>{formatAmount(salesOrder.subtotal)}</span>
            </div>
            {isPositiveAmount(salesOrder.discountAmount, currency) && (
              <div className="flex justify-between text-sm mb-1">
                <span className="text-gray-600">{t('labels.discount')}:</span>
                <span>-{formatAmount(salesOrder.discountAmount)}</span>
              </div>
            )}
            <div className="flex justify-between text-sm mb-1">
              <span className="text-gray-600">{t('labels.tax')}:</span>
              <span>{formatAmount(salesOrder.taxAmount)}</span>
            </div>
            <div className="flex justify-between font-bold text-lg border-t pt-2">
              <span>{t('labels.total')}:</span>
              <span>{formatAmount(salesOrder.total)}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Notes */}
      {salesOrder.notes && (
        <div className="border rounded p-3 mt-4">
          <h3 className="font-semibold text-sm mb-2">{t('labels.notes')}</h3>
          <p className="text-sm whitespace-pre-wrap">{salesOrder.notes}</p>
        </div>
      )}

      {/* Cancellation Reason */}
      {salesOrder.status === 'cancelled' && salesOrder.cancellationReason && (
        <div className="border border-red-200 bg-red-50 rounded p-3 mt-4">
          <h3 className="font-semibold text-sm mb-2 text-red-700">{t('labels.cancellationReason')}</h3>
          <p className="text-sm text-red-600 whitespace-pre-wrap">{salesOrder.cancellationReason}</p>
        </div>
      )}

      {/* Signature Areas */}
      <div className="grid grid-cols-3 gap-8 mt-8 pt-4">
        <div className="border-t pt-2">
          <p className="text-sm text-gray-600 mb-8">{t('labels.createdBy')}</p>
          <div className="border-b border-gray-400 mb-1"></div>
          <p className="text-xs text-gray-500">{salesOrder.createdByName || t('labels.notAvailable')}</p>
        </div>
        <div className="border-t pt-2">
          <p className="text-sm text-gray-600 mb-8">{t('labels.approvedBy')}</p>
          <div className="border-b border-gray-400 mb-1"></div>
          <p className="text-xs text-gray-500">{t('labels.date')}: _______________</p>
        </div>
        <div className="border-t pt-2">
          <p className="text-sm text-gray-600 mb-8">{t('labels.customerAcknowledgment')}</p>
          <div className="border-b border-gray-400 mb-1"></div>
          <p className="text-xs text-gray-500">{t('labels.date')}: _______________</p>
        </div>
      </div>

      {/* Footer */}
      {settings.showFooter && (
        <div className="text-center mt-8 pt-4 border-t text-sm text-gray-600">
          <p>{t('labels.computerGenerated')}</p>
          <p className="text-xs mt-1">{t('labels.thankYouBusinessShort')}</p>
        </div>
      )}
    </div>
  )
}
