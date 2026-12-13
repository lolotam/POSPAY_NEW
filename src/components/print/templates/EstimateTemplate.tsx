'use client'

import { PrintSettings } from '@/lib/print/types'
import { DEFAULT_CURRENCY_CODE } from '@/lib/money/currencies'
import { quantityText, usePrintDocument } from './document-labels'

interface EstimateItem {
  id: string
  itemType: 'service' | 'part'
  description: string | null
  hours: number | null
  rate: string | null
  partName: string | null
  quantity: number | null
  unitPrice: string | null
  originalAmount: string
  approvedAmount: string | null
  status: string
}

interface EstimateData {
  estimateNo: string
  estimateType: 'insurance' | 'direct'
  status: string
  createdAt: string
  incidentDate: string | null
  incidentDescription: string | null
  policyNumber: string | null
  claimNumber: string | null
  assessorName: string | null
  insuranceRemarks: string | null
  originalSubtotal: string
  originalTaxAmount: string
  originalTotal: string
  approvedSubtotal: string | null
  approvedTaxAmount: string | null
  approvedTotal: string | null
  customer: {
    name: string
    phone: string | null
    email: string | null
    address: string | null
  } | null
  vehicle: {
    make: string
    model: string
    year: number | null
    plateNumber: string
    color: string | null
    vin: string | null
  } | null
  insuranceCompany: {
    name: string
    shortName: string | null
  } | null
  items: EstimateItem[]
}

interface EstimateTemplateProps {
  estimate: EstimateData
  settings: PrintSettings
  businessName: string
  businessAddress?: string
  businessPhone?: string
  businessEmail?: string
  currencyCode?: string
}

export function EstimateTemplate({
  estimate,
  settings,
  businessName,
  businessAddress,
  businessPhone,
  businessEmail,
  currencyCode
}: EstimateTemplateProps) {
  // The document reads the captured context of the print (station 2.7h).
  const { t, locale, dir, statusLabel, formatting } = usePrintDocument()

  // The currency of the document is the currency of the tenant, unless the
  // document names one of its own.
  const currency = currencyCode || formatting.context.currency || DEFAULT_CURRENCY_CODE
  const isInsurance = estimate.estimateType === 'insurance'
  const showApproved = ['approved', 'partially_approved', 'work_order_created'].includes(estimate.status)
  const services = estimate.items.filter(i => i.itemType === 'service')
  const parts = estimate.items.filter(i => i.itemType === 'part')

  /**
   * The amount of the estimate.
   *
   * The value is the exact text of the document; the presentation rounds it
   * once, at the minor unit of the currency, and the amount itself is never
   * changed by it.
   */
  const formatAmount = (value: string | null) =>
    formatting.formatMoney(value, { currency, symbol: true })

  /** The day of the document, in the pattern of the tenant. */
  const formatDate = (date: string | null) =>
    date ? formatting.formatCivilDate(date) : '-'

  /** The quantity of a line, with the grouping of the language. */
  const formatQuantity = (value: number | string | null) =>
    value === null || value === undefined || value === ''
      ? '-'
      : formatting.formatQuantity(quantityText(value))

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
          {isInsurance ? t('documents.estimate.insuranceTitle') : t('documents.estimate.title')}
        </h2>
        <p className="text-lg font-semibold">{estimate.estimateNo}</p>
        <p className="text-sm text-gray-600">{t('labels.date')}: {formatDate(estimate.createdAt)}</p>
      </div>

      {/* Customer & Vehicle Info */}
      <div className="grid grid-cols-2 gap-4 mb-4">
        <div className="border rounded p-3">
          <h3 className="font-semibold text-sm mb-2 border-b pb-1">{t('labels.customer')}</h3>
          {estimate.customer ? (
            <>
              <p className="font-medium">{estimate.customer.name}</p>
              {estimate.customer.phone && <p className="text-sm">{estimate.customer.phone}</p>}
              {estimate.customer.email && <p className="text-sm">{estimate.customer.email}</p>}
              {estimate.customer.address && <p className="text-sm">{estimate.customer.address}</p>}
            </>
          ) : (
            <p className="text-gray-500 text-sm">{t('labels.noCustomer')}</p>
          )}
        </div>
        <div className="border rounded p-3">
          <h3 className="font-semibold text-sm mb-2 border-b pb-1">{t('labels.vehicle')}</h3>
          {estimate.vehicle ? (
            <>
              <p className="font-medium">{estimate.vehicle.make} {estimate.vehicle.model}</p>
              <p className="text-sm">{t('labels.plate')}: <bdi>{estimate.vehicle.plateNumber}</bdi></p>
              {estimate.vehicle.year && <p className="text-sm">{t('labels.year')}: {estimate.vehicle.year}</p>}
              {estimate.vehicle.color && <p className="text-sm">{t('labels.color')}: {estimate.vehicle.color}</p>}
              {estimate.vehicle.vin && <p className="text-sm">{t('labels.vin')}: {estimate.vehicle.vin}</p>}
            </>
          ) : (
            <p className="text-gray-500 text-sm">{t('labels.noVehicle')}</p>
          )}
        </div>
      </div>

      {/* Insurance Info (only for insurance estimates) */}
      {isInsurance && estimate.insuranceCompany && (
        <div className="border rounded p-3 mb-4">
          <h3 className="font-semibold text-sm mb-2 border-b pb-1">{t('labels.insuranceDetails')}</h3>
          <div className="grid grid-cols-2 gap-2 text-sm">
            <div>
              <span className="text-gray-600">{t('labels.company')}:</span>{' '}
              <span className="font-medium">{estimate.insuranceCompany.name}</span>
            </div>
            {estimate.policyNumber && (
              <div>
                <span className="text-gray-600">{t('labels.policyNo')}:</span>{' '}
                <bdi className="font-medium">{estimate.policyNumber}</bdi>
              </div>
            )}
            {estimate.claimNumber && (
              <div>
                <span className="text-gray-600">{t('labels.claimNo')}:</span>{' '}
                <bdi className="font-medium">{estimate.claimNumber}</bdi>
              </div>
            )}
            {estimate.assessorName && (
              <div>
                <span className="text-gray-600">{t('labels.assessor')}:</span>{' '}
                <span className="font-medium">{estimate.assessorName}</span>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Incident Info */}
      {(estimate.incidentDate || estimate.incidentDescription) && (
        <div className="border rounded p-3 mb-4">
          <h3 className="font-semibold text-sm mb-2 border-b pb-1">{t('labels.incidentDetails')}</h3>
          {estimate.incidentDate && (
            <p className="text-sm">
              <span className="text-gray-600">{t('labels.date')}:</span> {formatDate(estimate.incidentDate)}
            </p>
          )}
          {estimate.incidentDescription && (
            <p className="text-sm mt-1">{estimate.incidentDescription}</p>
          )}
        </div>
      )}

      {/* Services */}
      {services.length > 0 && (
        <div className="mb-4">
          <h3 className="font-semibold text-sm mb-2">{t('labels.services')}</h3>
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-gray-100">
                <th className="text-start py-2 px-2">{t('labels.description')}</th>
                <th className="text-end py-2 px-2">{t('labels.hours')}</th>
                <th className="text-end py-2 px-2">{t('labels.rate')}</th>
                <th className="text-end py-2 px-2">{t('labels.amount')}</th>
                {showApproved && (
                  <>
                    <th className="text-center py-2 px-2">{t('labels.status')}</th>
                    <th className="text-end py-2 px-2">{t('labels.approved')}</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {services.map((item) => (
                <tr key={item.id} className="border-b">
                  <td className="py-2 px-2">{item.description || '-'}</td>
                  <td className="text-end py-2 px-2">{formatQuantity(item.hours)}</td>
                  <td className="text-end py-2 px-2">{formatAmount(item.rate)}</td>
                  <td className="text-end py-2 px-2">{formatAmount(item.originalAmount)}</td>
                  {showApproved && (
                    <>
                      <td className="text-center py-2 px-2">{statusLabel(item.status)}</td>
                      <td className="text-end py-2 px-2">
                        {item.status === 'rejected' ? '-' : formatAmount(item.approvedAmount)}
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Parts */}
      {parts.length > 0 && (
        <div className="mb-4">
          <h3 className="font-semibold text-sm mb-2">{t('labels.parts')}</h3>
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-gray-100">
                <th className="text-start py-2 px-2">{t('labels.part')}</th>
                <th className="text-end py-2 px-2">{t('labels.qty')}</th>
                <th className="text-end py-2 px-2">{t('labels.unitPrice')}</th>
                <th className="text-end py-2 px-2">{t('labels.amount')}</th>
                {showApproved && (
                  <>
                    <th className="text-center py-2 px-2">{t('labels.status')}</th>
                    <th className="text-end py-2 px-2">{t('labels.approved')}</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {parts.map((item) => (
                <tr key={item.id} className="border-b">
                  <td className="py-2 px-2">{item.partName || '-'}</td>
                  <td className="text-end py-2 px-2">{formatQuantity(item.quantity)}</td>
                  <td className="text-end py-2 px-2">{formatAmount(item.unitPrice)}</td>
                  <td className="text-end py-2 px-2">{formatAmount(item.originalAmount)}</td>
                  {showApproved && (
                    <>
                      <td className="text-center py-2 px-2">{statusLabel(item.status)}</td>
                      <td className="text-end py-2 px-2">
                        {item.status === 'rejected' ? '-' : formatAmount(item.approvedAmount)}
                      </td>
                    </>
                  )}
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
            {showApproved ? (
              <>
                <div className="flex justify-between text-sm mb-1">
                  <span className="text-gray-600">{t('labels.originalSubtotal')}:</span>
                  <span>{formatAmount(estimate.originalSubtotal)}</span>
                </div>
                <div className="flex justify-between text-sm mb-1">
                  <span className="text-gray-600">{t('labels.originalTax')}:</span>
                  <span>{formatAmount(estimate.originalTaxAmount)}</span>
                </div>
                <div className="flex justify-between text-sm mb-2 pb-2 border-b">
                  <span className="text-gray-600">{t('labels.originalTotal')}:</span>
                  <span>{formatAmount(estimate.originalTotal)}</span>
                </div>
                <div className="flex justify-between text-sm mb-1">
                  <span className="text-gray-600">{t('labels.approvedSubtotal')}:</span>
                  <span className="font-medium">{formatAmount(estimate.approvedSubtotal)}</span>
                </div>
                <div className="flex justify-between text-sm mb-1">
                  <span className="text-gray-600">{t('labels.approvedTax')}:</span>
                  <span className="font-medium">{formatAmount(estimate.approvedTaxAmount)}</span>
                </div>
                <div className="flex justify-between font-bold text-lg border-t pt-2">
                  <span>{t('labels.approvedTotal')}:</span>
                  <span>{formatAmount(estimate.approvedTotal)}</span>
                </div>
              </>
            ) : (
              <>
                <div className="flex justify-between text-sm mb-1">
                  <span className="text-gray-600">{t('labels.subtotal')}:</span>
                  <span>{formatAmount(estimate.originalSubtotal)}</span>
                </div>
                <div className="flex justify-between text-sm mb-1">
                  <span className="text-gray-600">{t('labels.tax')}:</span>
                  <span>{formatAmount(estimate.originalTaxAmount)}</span>
                </div>
                <div className="flex justify-between font-bold text-lg border-t pt-2">
                  <span>{t('labels.total')}:</span>
                  <span>{formatAmount(estimate.originalTotal)}</span>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Insurance Remarks */}
      {isInsurance && estimate.insuranceRemarks && (
        <div className="border rounded p-3 mt-4">
          <h3 className="font-semibold text-sm mb-2">{t('labels.insuranceRemarks')}</h3>
          <p className="text-sm">{estimate.insuranceRemarks}</p>
        </div>
      )}

      {/* Footer */}
      {settings.showFooter && (
        <div className="text-center mt-8 pt-4 border-t text-sm text-gray-600">
          <p>{t('labels.thankYouBusiness')}</p>
          <p className="text-xs mt-1">{t('labels.estimateValidity')}</p>
        </div>
      )}
    </div>
  )
}
