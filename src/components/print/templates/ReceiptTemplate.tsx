'use client'

import { PrintSettings } from '@/lib/print/types'
import { compareMoney } from '@/lib/money'
import { DEFAULT_CURRENCY_CODE, getCurrencySymbol } from '@/lib/money/currencies'
import { receiptDeliveryFee } from '@/lib/sales/included-delivery-fee'
import { isPositiveAmount, quantityText, usePrintDocument } from './document-labels'
import { serviceChargePresentation } from '@/lib/sales/presentation-total'

interface SaleItem {
  id: string
  lineKind?: string | null
  quantity: number | string
  unitPrice: string
  totalPrice: string
  discount: string
  item: {
    name: string
    sku: string | null
  }
}

interface Payment {
  id: string
  method: string
  amount: string
  reference: string | null
}

interface SaleData {
  saleNo: string
  status: string
  createdAt: string
  subtotal: string
  taxAmount: string
  discountAmount: string
  total: string
  isReturn?: boolean
  deliveryFeeCharged?: string | null
  restaurantDeliveryFee?: string
  paidAmount: string
  changeAmount: string
  serviceAmount?: string | null
  serviceRateBps?: number | null
  notes: string | null
  customer: {
    name: string
    phone: string | null
    email: string | null
  } | null
  items: SaleItem[]
  payments: Payment[]
  cashier: {
    name: string
  } | null
}

interface ReceiptTemplateProps {
  sale: SaleData
  settings: PrintSettings
  businessName: string
  businessAddress?: string
  businessPhone?: string
  businessEmail?: string
  taxId?: string
  currencyCode?: string
  receiptHeader?: string
  receiptFooter?: string
}

export function ReceiptTemplate({
  sale,
  settings,
  businessName,
  businessAddress,
  businessPhone,
  businessEmail,
  taxId,
  currencyCode,
  receiptHeader,
  receiptFooter,
}: ReceiptTemplateProps) {
  // The document reads the captured context of the print (station 2.7h): the
  // language, the date pattern, the clock, the zone and the currency of the
  // document are the ones it was captured with.
  const { t, locale, dir, paymentMethodLabel, formatting } = usePrintDocument()

  // The currency of the document is the currency of the tenant, unless the
  // document names one of its own.
  const currency = currencyCode || formatting.context.currency || DEFAULT_CURRENCY_CODE
  const isThermal = settings.paperSize.startsWith('thermal')
  const deliveryFee = receiptDeliveryFee(sale, currency)
  const discountSign = compareMoney(sale.discountAmount || '0', '0', currency)
  const hasChange = compareMoney(sale.changeAmount || '0', '0', currency) !== 0
  // Station 5.2: one financial service row from the saved evidence. Dedicated
  // service sale lines are never rendered as ordinary products.
  const visibleItems = sale.items.filter((item) => item.lineKind !== 'service_charge')
  const servicePresentation = serviceChargePresentation(
    sale.serviceAmount,
    sale.serviceRateBps,
    Boolean(sale.isReturn),
    currency,
  )
  const serviceLabel = servicePresentation
    ? servicePresentation.ratePercent
      ? t('labels.serviceCharge', { rate: servicePresentation.ratePercent })
      : t('labels.serviceChargeGeneric')
    : ''

  /**
   * The amount of the receipt.
   *
   * The value is the exact text of the document; the presentation rounds it
   * once, at the minor unit of the currency, and the amount itself is never
   * changed by it.
   */
  const formatAmount = (value: string | null) =>
    formatting.formatMoney(value, { currency, symbol: true })

  // Keep the Latin number and its sign in an LTR run beside the currency symbol.
  const formatThermalAmount = (value: string) =>
    formatAmount(value).replace(/ (?=-?\d)/, ' \u200e')

  /** The amount of the document without its symbol. */
  const formatAmountWithoutSymbol = (value: string | null) =>
    formatting.formatMoney(value, { currency, symbol: false })

  /**
   * The amount of a total line.
   *
   * The symbol and the number are isolated from each other, the way the POS
   * receipt prints them: the symbol stands on the side of the language of the
   * document and the number keeps its own direction, so the sign of a refund
   * stays next to the number and no mark of the direction is needed (2.7-gap
   * item 4).
   */
  const formatTotalAmount = (value: string) => (
    <bdi dir={dir} className="whitespace-nowrap ms-auto" data-total-amount="">
      {getCurrencySymbol(currency, locale)} <bdi dir="ltr">{formatAmountWithoutSymbol(value)}</bdi>
    </bdi>
  )

  /** The instant of the receipt, in the zone and in the clock of the document. */
  const formatDateTime = (date: string) => formatting.formatDateTime(date)

  /** The quantity of a line, with the grouping of the language. */
  const formatQuantity = (value: number | string) =>
    formatting.formatQuantity(quantityText(value))

  // Thermal receipt layout (narrow)
  if (isThermal) {
    return (
      <div className="print-content" dir={dir} lang={locale} style={{ fontSize: '11px' }}>
        {/* Header */}
        {settings.showHeader && (
          <div className="text-center mb-2">
            <p className="font-bold text-sm">{businessName}</p>
            {businessAddress && <p className="text-xs">{businessAddress}</p>}
            {businessPhone && <p className="text-xs">{businessPhone}</p>}
            {taxId && <p className="text-xs">{t('labels.taxId')}: {taxId}</p>}
          </div>
        )}

        <div className="border-t border-dashed border-gray-400 my-2"></div>

        {/* Receipt Info */}
        <div className="text-xs mb-2">
          <div className="flex justify-between">
            <span>{t('labels.receiptNumber')}:</span>
            <bdi className="font-medium">{sale.saleNo}</bdi>
          </div>
          <div className="flex justify-between">
            <span>{t('labels.date')}:</span>
            <span>{formatDateTime(sale.createdAt)}</span>
          </div>
          {sale.cashier && (
            <div className="flex justify-between">
              <span>{t('labels.cashier')}:</span>
              <span>{sale.cashier.name}</span>
            </div>
          )}
          {sale.customer && (
            <div className="flex justify-between">
              <span>{t('labels.customer')}:</span>
              <span>{sale.customer.name}</span>
            </div>
          )}
        </div>

        <div className="border-t border-dashed border-gray-400 my-2"></div>

        {/* Items */}
        <div className="mb-2">
          {visibleItems.map((item) => (
            <div key={item.id} className="mb-1">
              <div className="font-medium truncate">{item.item.name}</div>
              <div className="flex flex-wrap justify-between gap-x-2 text-xs">
                <bdi dir="ltr" className="whitespace-nowrap">{formatQuantity(item.quantity)} x <bdi dir={dir}>{formatThermalAmount(item.unitPrice)}</bdi></bdi>
                <bdi dir={dir} className="whitespace-nowrap ms-auto">{formatThermalAmount(item.totalPrice)}</bdi>
              </div>
              {isPositiveAmount(item.discount, currency) && (
                <div className="flex flex-wrap justify-between gap-x-2 text-xs text-gray-600">
                  <span>{t('labels.discount')}</span>
                  <bdi dir={dir} className="whitespace-nowrap ms-auto">{formatThermalAmount(`-${item.discount}`)}</bdi>
                </div>
              )}
            </div>
          ))}
        </div>

        <div className="border-t border-dashed border-gray-400 my-2"></div>

        {/* Totals */}
        <div className="text-xs">
          <div className="flex flex-wrap justify-between gap-x-2">
            <span>{t('labels.subtotal')}:</span>
            {formatTotalAmount(sale.subtotal)}
          </div>
          {discountSign !== 0 && (
            <div className="flex flex-wrap justify-between gap-x-2">
              <span>{t('labels.discount')}:</span>
              {formatTotalAmount(discountSign > 0 ? `-${sale.discountAmount}` : sale.discountAmount)}
            </div>
          )}
          <div className="flex flex-wrap justify-between gap-x-2">
            <span>{t('labels.tax')}:</span>
            {formatTotalAmount(sale.taxAmount)}
          </div>
          {servicePresentation && (
            <div className="flex flex-wrap justify-between gap-x-2">
              <span>{serviceLabel}:</span>
              {formatTotalAmount(servicePresentation.amount)}
            </div>
          )}
          {deliveryFee != null && <div className="flex flex-wrap justify-between gap-x-2">
            <span>{t('labels.deliveryFee')}</span>
            {formatTotalAmount(deliveryFee)}
          </div>}
          <div className="flex flex-wrap justify-between gap-x-2 font-bold text-sm mt-1 pt-1 border-t">
            <span>{t('labels.total')}:</span>
            {formatTotalAmount(sale.total)}
          </div>
        </div>

        <div className="border-t border-dashed border-gray-400 my-2"></div>

        {/* Payments */}
        <div className="text-xs mb-2">
          <p className="font-medium mb-1">{t('labels.payment')}:</p>
          {sale.payments.map((payment) => (
            <div key={payment.id} className="flex flex-wrap justify-between gap-x-2">
              <span>{paymentMethodLabel(payment.method)}</span>
              <bdi dir={dir} className="whitespace-nowrap ms-auto">{formatThermalAmount(payment.amount)}</bdi>
            </div>
          ))}
          {hasChange && (
            <div className="flex justify-between font-medium mt-1">
              <span>{t('labels.change')}:</span>
              <span>{formatAmount(sale.changeAmount)}</span>
            </div>
          )}
        </div>

        {/* Custom Header Message */}
        {receiptHeader && (
          <div className="text-center text-xs mt-2 mb-1">{receiptHeader}</div>
        )}

        {/* Footer */}
        {settings.showFooter && (
          <div className="text-center mt-4 pt-2 border-t border-dashed border-gray-400">
            <p className="text-xs">{receiptFooter || t('labels.thankYouPurchase')}</p>
            {!receiptFooter && <p className="text-xs mt-1">{t('labels.keepReceipt')}</p>}
          </div>
        )}
      </div>
    )
  }

  // Standard paper layout (A4, Letter, etc.)
  return (
    <div className="print-content" dir={dir} lang={locale}>
      {/* Header */}
      {settings.showHeader && (
        <div className="text-center mb-6 border-b pb-4">
          <h1 className="text-2xl font-bold">{businessName}</h1>
          {businessAddress && <p className="text-sm text-gray-600">{businessAddress}</p>}
          <div className="text-sm text-gray-600">
            {businessPhone && <span>{businessPhone}</span>}
            {businessPhone && businessEmail && <span> | </span>}
            {businessEmail && <span>{businessEmail}</span>}
          </div>
          {taxId && <p className="text-sm text-gray-600">{t('labels.taxId')}: {taxId}</p>}
        </div>
      )}

      {/* Document Title */}
      <div className="text-center mb-4">
        <h2 className="text-xl font-bold">{t('documents.receipt.title')}</h2>
        <p className="text-lg font-semibold">{sale.saleNo}</p>
        <p className="text-sm text-gray-600">{formatDateTime(sale.createdAt)}</p>
      </div>

      {/* Customer & Transaction Info */}
      <div className="grid grid-cols-2 gap-4 mb-4 text-sm">
        <div>
          {sale.customer && (
            <>
              <p className="text-gray-600">{t('labels.customer')}:</p>
              <p className="font-medium">{sale.customer.name}</p>
              {sale.customer.phone && <p>{sale.customer.phone}</p>}
            </>
          )}
        </div>
        <div className="text-end">
          {sale.cashier && (
            <>
              <p className="text-gray-600">{t('labels.servedBy')}:</p>
              <p className="font-medium">{sale.cashier.name}</p>
            </>
          )}
        </div>
      </div>

      {/* Items */}
      <table className="w-full text-sm mb-4">
        <thead>
          <tr className="bg-gray-100">
            <th className="text-start py-2 px-3">{t('labels.item')}</th>
            <th className="text-start py-2 px-3">{t('labels.sku')}</th>
            <th className="text-end py-2 px-3">{t('labels.qty')}</th>
            <th className="text-end py-2 px-3">{t('labels.price')}</th>
            <th className="text-end py-2 px-3">{t('labels.discount')}</th>
            <th className="text-end py-2 px-3">{t('labels.total')}</th>
          </tr>
        </thead>
        <tbody>
          {visibleItems.map((item) => (
            <tr key={item.id} className="border-b">
              <td className="py-2 px-3">{item.item.name}</td>
              <td className="py-2 px-3"><bdi>{item.item.sku || '-'}</bdi></td>
              <td className="text-end py-2 px-3">{formatQuantity(item.quantity)}</td>
              <td className="text-end py-2 px-3">{formatAmount(item.unitPrice)}</td>
              <td className="text-end py-2 px-3">
                {isPositiveAmount(item.discount, currency)
                  ? `-${formatAmount(item.discount)}`
                  : '-'}
              </td>
              <td className="text-end py-2 px-3">{formatAmount(item.totalPrice)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* Totals */}
      <div className="flex justify-end mb-4">
        <div className="w-64">
          <div className="flex justify-between text-sm mb-1">
            <span className="text-gray-600">{t('labels.subtotal')}:</span>
            <span>{formatAmount(sale.subtotal)}</span>
          </div>
          {discountSign !== 0 && (
            <div className="flex justify-between text-sm mb-1">
              <span className="text-gray-600">{t('labels.discount')}:</span>
              <span>{discountSign > 0 ? '-' : ''}{formatAmount(sale.discountAmount)}</span>
            </div>
          )}
          <div className="flex justify-between text-sm mb-1">
            <span className="text-gray-600">{t('labels.tax')}:</span>
            <span>{formatAmount(sale.taxAmount)}</span>
          </div>
          {servicePresentation && (
            <div className="flex justify-between text-sm mb-1">
              <span className="text-gray-600">{serviceLabel}:</span>
              <span>{formatAmount(servicePresentation.amount)}</span>
            </div>
          )}
          {deliveryFee != null && <div className="flex justify-between text-sm mb-1">
            <span className="text-gray-600">{t('labels.deliveryFee')}</span>
            <span>{formatAmount(deliveryFee)}</span>
          </div>}
          <div className="flex justify-between font-bold text-lg border-t pt-2">
            <span>{t('labels.total')}:</span>
            <span>{formatAmount(sale.total)}</span>
          </div>
        </div>
      </div>

      {/* Payments */}
      <div className="border rounded p-3 mb-4">
        <h3 className="font-semibold text-sm mb-2">{t('labels.paymentDetails')}</h3>
        <div className="space-y-1 text-sm">
          {sale.payments.map((payment) => (
            <div key={payment.id} className="flex justify-between">
              <span>{paymentMethodLabel(payment.method)}</span>
              <span>{formatAmount(payment.amount)}</span>
            </div>
          ))}
          {hasChange && (
            <div className="flex justify-between font-medium pt-2 border-t mt-2">
              <span>{t('labels.changeGiven')}:</span>
              <span>{formatAmount(sale.changeAmount)}</span>
            </div>
          )}
        </div>
      </div>

      {/* Notes */}
      {sale.notes && (
        <div className="border rounded p-3 mb-4">
          <h3 className="font-semibold text-sm mb-1">{t('labels.notes')}</h3>
          <p className="text-sm">{sale.notes}</p>
        </div>
      )}

      {/* Footer */}
      {settings.showFooter && (
        <div className="text-center mt-8 pt-4 border-t text-sm text-gray-600">
          <p>{receiptFooter || t('labels.thankYouPurchase')}</p>
          {!receiptFooter && (
            <>
              <p className="text-xs mt-1">{t('labels.keepReceipt')}</p>
              <p className="text-xs">{t('labels.returnsPolicy')}</p>
            </>
          )}
        </div>
      )}
    </div>
  )
}
