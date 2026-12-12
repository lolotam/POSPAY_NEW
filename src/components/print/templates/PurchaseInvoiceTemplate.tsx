'use client'

import { PrintSettings } from '@/lib/print/types'
import { compareMoney, subMoney } from '@/lib/money'
import { DEFAULT_CURRENCY_CODE } from '@/lib/money/currencies'
import { quantityText, usePrintDocument } from './document-labels'

interface PurchaseItem {
  id: string
  itemId: string | null
  itemName: string
  itemSku: string | null
  quantity: string
  unitPrice: string
  tax: string | null
  total: string
}

interface PurchasePayment {
  id: string
  amount: string
  paymentMethod: string
  paymentReference: string | null
  notes: string | null
  paidAt: string
  createdByName: string | null
}

interface PurchaseData {
  purchaseNo: string
  purchaseOrderNo: string | null
  status: string
  supplierName: string | null
  warehouseName: string | null
  supplierInvoiceNo: string | null
  supplierBillDate: string | null
  paymentTerm: string
  subtotal: string
  taxAmount: string
  total: string
  paidAmount: string
  notes: string | null
  isReturn: boolean
  createdByName: string | null
  cancellationReason: string | null
  createdAt: string
  items: PurchaseItem[]
  payments: PurchasePayment[]
}

interface PurchaseInvoiceTemplateProps {
  purchase: PurchaseData
  settings: PrintSettings
  businessName: string
  businessAddress?: string
  businessPhone?: string
  businessEmail?: string
  currencyCode?: string
}

export function PurchaseInvoiceTemplate({
  purchase,
  settings,
  businessName,
  businessAddress,
  businessPhone,
  businessEmail,
  currencyCode
}: PurchaseInvoiceTemplateProps) {
  // The document reads the captured context of the print (station 2.7h).
  const { t, locale, dir, statusLabel, paymentMethodLabel, formatting } = usePrintDocument()

  // The currency of the document is the currency of the tenant, unless the
  // document names one of its own.
  const currency = currencyCode || formatting.context.currency || DEFAULT_CURRENCY_CODE

  /**
   * The amount of the invoice.
   *
   * The value is the exact text of the document; the presentation rounds it
   * once, at the minor unit of the currency, and the amount itself is never
   * changed by it.
   */
  const formatAmount = (value: string | null) =>
    formatting.formatMoney(value, { currency })

  /** The day of the document, in the pattern of the tenant. */
  const formatDate = (date: string | null) =>
    date ? formatting.formatCivilDate(date) : '-'

  /** The instant of the document, in the zone and in the clock of the tenant. */
  const formatDateTime = (date: string | null) =>
    date ? formatting.formatDateTime(date) : '-'

  /** The quantity of a line, with the grouping of the language. */
  const formatQuantity = (value: string) =>
    formatting.formatQuantity(quantityText(value))

  /**
   * The balance of the invoice.
   *
   * The balance is the exact difference of the two stored amounts, at the
   * minor unit of the currency (the money module, not a float), and the
   * display is applied to that result afterwards. The rounded text of the
   * total never becomes an input of the calculation.
   */
  const balanceDue = subMoney(purchase.total, purchase.paidAmount, currency)
  const hasBalance = compareMoney(balanceDue, '0', currency) > 0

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
        <h2 className="text-xl font-bold">
          {purchase.isReturn
            ? t('documents.purchaseInvoice.returnTitle')
            : t('documents.purchaseInvoice.title')}
        </h2>
        <p className="text-lg font-semibold">{purchase.purchaseNo}</p>
        <div className="flex justify-center gap-4 text-sm mt-2">
          <span className="px-2 py-1 bg-gray-100 rounded">
            {t('labels.status')}: {statusLabel(purchase.status)}
          </span>
          {purchase.purchaseOrderNo && (
            <span className="px-2 py-1 bg-blue-100 rounded">
              {t('labels.purchaseOrderRef')}: {purchase.purchaseOrderNo}
            </span>
          )}
        </div>
      </div>

      {/* Dates */}
      <div className="grid grid-cols-3 gap-4 mb-4 text-sm">
        <div>
          <span className="text-gray-600">{t('labels.created')}:</span>{' '}
          <span className="font-medium">{formatDateTime(purchase.createdAt)}</span>
        </div>
        {purchase.supplierBillDate && (
          <div>
            <span className="text-gray-600">{t('labels.supplierBillDate')}:</span>{' '}
            <span className="font-medium">{formatDate(purchase.supplierBillDate)}</span>
          </div>
        )}
        {purchase.supplierInvoiceNo && (
          <div>
            <span className="text-gray-600">{t('labels.supplierInvoiceNo')}:</span>{' '}
            <span className="font-medium">{purchase.supplierInvoiceNo}</span>
          </div>
        )}
      </div>

      {/* Supplier & Warehouse Info */}
      <div className="grid grid-cols-2 gap-4 mb-4">
        <div className="border rounded p-3">
          <h3 className="font-semibold text-sm mb-2 border-b pb-1">{t('labels.supplier')}</h3>
          {purchase.supplierName ? (
            <>
              <p className="font-medium">{purchase.supplierName}</p>
              <p className="text-sm text-gray-600">{t('labels.paymentTerm')}: {purchase.paymentTerm}</p>
            </>
          ) : (
            <p className="text-gray-500 text-sm">{t('labels.noSupplier')}</p>
          )}
        </div>
        <div className="border rounded p-3">
          <h3 className="font-semibold text-sm mb-2 border-b pb-1">{t('labels.receivedAt')}</h3>
          {purchase.warehouseName ? (
            <p className="font-medium">{purchase.warehouseName}</p>
          ) : (
            <p className="text-gray-500 text-sm">{t('labels.noWarehouse')}</p>
          )}
        </div>
      </div>

      {/* Purchase Items */}
      {purchase.items.length > 0 && (
        <div className="mb-4">
          <h3 className="font-semibold text-sm mb-2">{t('labels.items')}</h3>
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-gray-100">
                <th className="text-start py-2 px-2">#</th>
                <th className="text-start py-2 px-2">{t('labels.item')}</th>
                <th className="text-start py-2 px-2">{t('labels.sku')}</th>
                <th className="text-end py-2 px-2">{t('labels.qty')}</th>
                <th className="text-end py-2 px-2">{t('labels.unitPrice')}</th>
                <th className="text-end py-2 px-2">{t('labels.tax')}</th>
                <th className="text-end py-2 px-2">{t('labels.total')}</th>
              </tr>
            </thead>
            <tbody>
              {purchase.items.map((item, index) => (
                <tr key={item.id} className="border-b">
                  <td className="py-2 px-2">{index + 1}</td>
                  <td className="py-2 px-2">{item.itemName}</td>
                  <td className="py-2 px-2"><bdi>{item.itemSku || '-'}</bdi></td>
                  <td className="text-end py-2 px-2">{formatQuantity(item.quantity)}</td>
                  <td className="text-end py-2 px-2">{formatAmount(item.unitPrice)}</td>
                  <td className="text-end py-2 px-2">{item.tax ? formatAmount(item.tax) : '-'}</td>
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
              <span>{formatAmount(purchase.subtotal)}</span>
            </div>
            <div className="flex justify-between text-sm mb-1">
              <span className="text-gray-600">{t('labels.tax')}:</span>
              <span>{formatAmount(purchase.taxAmount)}</span>
            </div>
            <div className="flex justify-between font-bold text-lg border-t pt-2">
              <span>{t('labels.total')}:</span>
              <span>{formatAmount(purchase.total)}</span>
            </div>
            <div className="flex justify-between text-sm mt-2 text-green-600">
              <span>{t('labels.paid')}:</span>
              <span>{formatAmount(purchase.paidAmount)}</span>
            </div>
            {hasBalance && (
              <div className="flex justify-between text-sm font-medium text-red-600">
                <span>{t('labels.balanceDue')}:</span>
                <span>{formatAmount(balanceDue)}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Payment History */}
      {purchase.payments.length > 0 && (
        <div className="mt-4">
          <h3 className="font-semibold text-sm mb-2">{t('labels.paymentHistory')}</h3>
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-gray-100">
                <th className="text-start py-2 px-2">{t('labels.date')}</th>
                <th className="text-start py-2 px-2">{t('labels.method')}</th>
                <th className="text-start py-2 px-2">{t('labels.reference')}</th>
                <th className="text-end py-2 px-2">{t('labels.amount')}</th>
                <th className="text-start py-2 px-2">{t('labels.recordedBy')}</th>
              </tr>
            </thead>
            <tbody>
              {purchase.payments.map((payment) => (
                <tr key={payment.id} className="border-b">
                  <td className="py-2 px-2">{formatDateTime(payment.paidAt)}</td>
                  <td className="py-2 px-2">{paymentMethodLabel(payment.paymentMethod)}</td>
                  <td className="py-2 px-2"><bdi>{payment.paymentReference || '-'}</bdi></td>
                  <td className="text-end py-2 px-2">{formatAmount(payment.amount)}</td>
                  <td className="py-2 px-2">{payment.createdByName || '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Notes */}
      {purchase.notes && (
        <div className="border rounded p-3 mt-4">
          <h3 className="font-semibold text-sm mb-2">{t('labels.notes')}</h3>
          <p className="text-sm whitespace-pre-wrap">{purchase.notes}</p>
        </div>
      )}

      {/* Cancellation Reason */}
      {purchase.status === 'cancelled' && purchase.cancellationReason && (
        <div className="border border-red-200 bg-red-50 rounded p-3 mt-4">
          <h3 className="font-semibold text-sm mb-2 text-red-700">{t('labels.cancellationReason')}</h3>
          <p className="text-sm text-red-600 whitespace-pre-wrap">{purchase.cancellationReason}</p>
        </div>
      )}

      {/* Signature Areas */}
      <div className="grid grid-cols-2 gap-8 mt-8 pt-4">
        <div className="border-t pt-2">
          <p className="text-sm text-gray-600 mb-8">{t('labels.receivedBy')}</p>
          <div className="border-b border-gray-400 mb-1"></div>
          <p className="text-xs text-gray-500">{purchase.createdByName || t('labels.notAvailable')}</p>
        </div>
        <div className="border-t pt-2">
          <p className="text-sm text-gray-600 mb-8">{t('labels.verifiedBy')}</p>
          <div className="border-b border-gray-400 mb-1"></div>
          <p className="text-xs text-gray-500">{t('labels.date')}: _______________</p>
        </div>
      </div>

      {/* Footer */}
      {settings.showFooter && (
        <div className="text-center mt-8 pt-4 border-t text-sm text-gray-600">
          <p>{t('labels.computerGenerated')}</p>
          <p className="text-xs mt-1">{t('labels.contactAccounts')}</p>
        </div>
      )}
    </div>
  )
}
