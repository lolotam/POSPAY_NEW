import { createFormatting } from '@/i18n/formatting'
import { resolvePrintLocale } from '@/lib/print/print-executor'
import { toAppLocale } from '@/i18n/config'
import type { PaperSize } from '@/lib/print/types'
import { labelWithValue } from '@/lib/utils/label'
import { quickPrint } from '@/hooks/usePrint'
import { returnReceiptSummary, salePresentationTotal, serviceChargePresentation } from '@/lib/sales/presentation-total'
import { receiptDeliveryFee } from '@/lib/sales/included-delivery-fee'
import { compareMoney, getCurrencySymbol } from '@/lib/money'
import { sortPerformersForDisplay } from '@/lib/sales/performers'
import { toast } from '@/components/ui/toast'
import type { useTranslations } from 'next-intl'
import type { Formatting } from '@/i18n/formatting'
import { exactAmount, inclusiveTax, publicNumber } from './documents'

const RECEIPT_PAYMENT_METHODS = [
  'cash',
  'card',
  'credit',
  'knet',
  'bank_transfer',
  'gift_card',
] as const

function escapeHtml(str: string): string {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

interface ReceiptOptions {
  locale:string
  copy:boolean
  t:(key:Parameters<ReturnType<typeof useTranslations<'posCheckout'>>>[0],values?:Record<string,string>)=>string
  formatting:Formatting
  fallbackCurrency:string
  profile?:{receiptPrintFormat:string,receiptHeader:string|null,receiptFooter:string|null}|null
  business?:{name:string,address?:string|null,phone?:string|null}|null
  registerBranchId?:string|null
  legacyInclusive?:boolean
}

interface ReceiptSale {
  branchId?:string|null
  invoiceNo:string
  createdAt:string
  restaurantAllocatedTip?:string
  restaurantAddedTip?:string
  serviceAmount?:string|null
  serviceRateBps?:number|null
  restaurantPartNo?:number
  restaurantPartCount?:number
  deliveryFeeCharged?:string|null
  restaurantDelivery?:{area:string|null;address:string|null;acceptedAt:string|null}
  restaurantDeliveryFee?:string
  restaurantReceiptEvidence?:{loyaltyReduction?:string;lines?:{id:string;numerator:string;denominator:string}[]}
  restaurantOrderNo?:string
  restaurantOrderType?:string
  restaurantTableName?:string
  restaurantServerName?:string
  taxBreakdown?:unknown
  customerName?:string
  isReturn?:boolean
  settledOutsideScope?:boolean
  subtotal:string
  taxAmount:string
  discountReason?:string|null
  discountAmount:string
  total:string
  changeAmount?:string
  appointmentAdvance?: string
  /** The money the salon still owes on the deposit of the sale. */
  depositRefundAmount?: string
  items:({ lineKind?:string|null; restaurantBillPartLineId?:string; restaurantModifiers?:{name:string}[]|null;restaurantNotes?:string|null;id: string; itemName: string; quantity: string; unitPrice: string; discount: string; total: string; serialNumberIds?: string[]; performers?: Array<{ userId: string; shareBps: number; user?: { id: string; fullName: string } | null }> })[]
  payments?:{id:string,method:string,amount:string}[]
  receipt?:{currency:string,profile?:ReceiptOptions['profile'],business?:ReceiptOptions['business'],payments:ReceiptSale['payments']}
}

export function receiptDocument(saleData:ReceiptSale,options:ReceiptOptions,serialMap:Map<string,string>,branchZone?:string|null){
  const {locale,copy,t,formatting,fallbackCurrency,business,profile,legacyInclusive}=options
  // An unknown tender keeps its raw code as its caption.
  const receiptTenderLabel = (method: string) =>
    (RECEIPT_PAYMENT_METHODS as readonly string[]).includes(method)
      ? t(`paymentMethods.receipt.${method}` as Parameters<typeof t>[0])
      : method
  // The language of the receipt is captured here, before the first wait, so
    // the document and the receipt it carries speak the same language, even
    // when the language of the screen changes while the sale is loaded.
  const printLocale = resolvePrintLocale(toAppLocale(locale))

  const currencyCode = saleData.receipt ? saleData.receipt.currency : fallbackCurrency
  const tenantInfo = saleData.receipt?.business ?? business
  const sameRegisterBranch = options.registerBranchId && options.registerBranchId === saleData.branchId
  const posProfile = !saleData.receipt || (sameRegisterBranch && profile) ? profile : saleData.receipt.profile
  const taxInclusive = saleData.receipt || saleData.taxBreakdown !== undefined
    ? inclusiveTax(saleData.taxBreakdown) : legacyInclusive
  const tenders = saleData.receipt?.payments ?? saleData.payments ?? []
  const delivery = saleData.restaurantDelivery
  const fee = saleData.deliveryFeeCharged === undefined ? saleData.restaurantDeliveryFee : saleData.deliveryFeeCharged
  if (fee != null) exactAmount(fee, currencyCode)
  const deliveryFee = receiptDeliveryFee(saleData, currencyCode)
  for (const value of [saleData.subtotal,saleData.total,saleData.discountAmount,saleData.taxAmount]) exactAmount(value,currencyCode)
  if (saleData.serviceAmount != null) exactAmount(saleData.serviceAmount,currencyCode)
  if (saleData.changeAmount != null) exactAmount(saleData.changeAmount,currencyCode)
  for(const line of saleData.items) {
    exactAmount(line.unitPrice,currencyCode)
    exactAmount(line.total,currencyCode)
    if(line.discount!=null)exactAmount(line.discount,currencyCode)
  }
  for (const tender of tenders) exactAmount(tender.amount,currencyCode)

  const receiptFormatting = createFormatting({
    ...formatting.context,
    locale: printLocale,
    currency: currencyCode,
    timeZone: branchZone ?? formatting.context.timeZone,
  })

  const businessName = escapeHtml(tenantInfo?.name || t('receipt.businessName'))
  const headerLines = [
    `<p class="font-bold text-sm">${businessName}</p>`,
    tenantInfo?.address ? `<p class="text-xs">${escapeHtml(tenantInfo.address)}</p>` : '',
    tenantInfo?.phone ? `<p class="text-xs"><bdi dir="ltr">${escapeHtml(tenantInfo.phone)}</bdi></p>` : '',
  ].filter(Boolean).join('\n')

  const customFooter = escapeHtml(posProfile?.receiptFooter || t('receipt.defaultFooter'))

  const serviceLabels:Record<string,string>={
    takeaway:t('service.takeaway'),delivery:t('service.delivery'),drive_through:t('service.driveThrough'),dine_in:t('service.dineIn'),
  }
  const serviceLines=[
    [t('service.order'),publicNumber(saleData.restaurantOrderNo)],
    [t('service.part'),saleData.restaurantPartNo ? saleData.restaurantPartNo+'/'+saleData.restaurantPartCount : undefined],
    [t('service.discountReason'),saleData.restaurantPartNo?saleData.discountReason:undefined],
    [t('service.originalTip'),saleData.restaurantAllocatedTip],
    [t('service.addedTip'),saleData.restaurantAddedTip],
    [t('service.redeemed'),saleData.restaurantReceiptEvidence?.loyaltyReduction],
    ...(saleData.restaurantPartNo && !saleData.isReturn && compareMoney(saleData.total,'0',currencyCode)===0
      ? [[t('service.zeroInvoice'), receiptFormatting.formatMoney(saleData.total, { symbol: false })]] : []),
    [t('service.type'),serviceLabels[saleData.restaurantOrderType ?? '']],
    [t('service.area'), delivery?.area],
    [t('service.address'), delivery?.address],
    [t('service.acceptedAt'), delivery?.acceptedAt ? receiptFormatting.formatDateTime(delivery.acceptedAt) : undefined],
    [t('service.table'),saleData.restaurantTableName],
    [t('service.server'),saleData.restaurantServerName],
  ].filter(([,value])=>typeof value==='string' && value).map(([label,value])=>
    '<div>'+escapeHtml(label!)+' <bdi>'+escapeHtml(value!)+'</bdi></div>').join('')
  // Station 5.2: a dedicated service sale line is a financial classification,
  // never a product row: it renders once as the service row of the totals.
  const receiptItems = saleData.items.filter(item => item.lineKind !== 'service_charge').map(item => {
    const share=saleData.restaurantReceiptEvidence?.lines?.find(l=>l.id===item.restaurantBillPartLineId)
    const serialNumbers = (item.serialNumberIds || []).map(id => serialMap.get(id)).filter(Boolean)
    const serialLine = serialNumbers.length > 0
      ? `<div style="font-size:9px;color:#666;margin-top:1px">${t('receipt.serialPrefix')}<bdi dir="ltr">${serialNumbers.map(s => escapeHtml(s!)).join(', ')}</bdi></div>`
      : ''
    // Station 4.3: the people who served the line, with their share when
    // the line was served by more than one person. They are shown with the
    // biggest share first, and two people with the same share by their
    // name.
    const performers = sortPerformersForDisplay(item.performers ?? [])
    const performerLine = performers.length > 0
      ? `<div style="font-size:9px;color:#666;margin-top:1px">${labelWithValue(escapeHtml(t('receipt.servedBy')), performers.map((performer) => {
          const name = escapeHtml(performer.user?.fullName ?? '')
          const share = performers.length > 1
            ? ` (${receiptFormatting.formatPercent(performer.shareBps / 100, { minimumFractionDigits: 2, maximumFractionDigits: 2 })})`
            : ''
          return `${name}${share}`
        }).join(', '))}</div>`
      : ''
    return `
    <div style="margin-bottom:4px">
      <div style="font-weight:500">${escapeHtml(item.itemName)}</div>
      <div style="display:flex;justify-content:space-between;font-size:10px">
        <span>${share?escapeHtml(share.numerator+'/'+share.denominator):receiptFormatting.formatQuantity(item.quantity)} x ${receiptFormatting.formatMoney(item.unitPrice, { symbol: false })}</span>
        <span>${receiptFormatting.formatMoney(item.total, { symbol: false })}</span>
      </div>
      ${compareMoney(item.discount || '0', '0', currencyCode) > 0 ? `<div style="display:flex;justify-content:space-between;font-size:10px;color:#666"><span>${t('receipt.discount')}</span><span><bdi dir="ltr">-${receiptFormatting.formatMoney(item.discount, { symbol: false })}</bdi></span></div>` : ''}
      ${(item.restaurantModifiers??[]).map(modifier=>'<div><bdi>'+escapeHtml(modifier.name)+'</bdi></div>').join('')}
      ${item.restaurantNotes?'<div><bdi>'+escapeHtml(item.restaurantNotes)+'</bdi></div>':''}
      ${performerLine}
      ${serialLine}
    </div>
  `
  }).join('')

  const payments = tenders.map((p: { id: string; method: string; amount: string }) => `
    <div style="display:flex;justify-content:space-between;font-size:10px">
      <span>${escapeHtml(receiptTenderLabel(p.method))}</span>
      <span>${receiptFormatting.formatMoney(p.amount, { symbol: false })}</span>
    </div>
  `).join('') + (compareMoney(saleData.appointmentAdvance ?? '0', '0', currencyCode) > 0
    ? labelWithValue(escapeHtml(t('receipt.appointmentAdvance')),
      receiptFormatting.formatMoney(saleData.appointmentAdvance!, { symbol: false })) : '')
    // The money the salon still owes on the deposit of the sale: every open
    // request of it, the one that was already open and the one of the excess.
    + (compareMoney(saleData.depositRefundAmount ?? '0', '0', currencyCode) > 0
      ? labelWithValue(escapeHtml(t('receipt.depositRefundPending')),
        receiptFormatting.formatMoney(saleData.depositRefundAmount!, { symbol: false })) : '')

  // The total of a return is a refund: the lines of the receipt are
  // negative, so the summary has to be negative too (RCPT). The label says
  // what the line is.
  const isReturnReceipt = Boolean(saleData.isReturn)
  const summary = isReturnReceipt
    ? returnReceiptSummary(saleData, currencyCode)
    : { ...saleData, total: salePresentationTotal(saleData.total, false, currencyCode) }
  const summarySign = isReturnReceipt ? -1 : 1
  // In Arabic the symbol and the signed amount are isolated separately, so a
  // sale and a return print the symbol on the same side and the minus stays
  // next to the number. The other languages print the symbol and the amount
  // together, in one left-to-right run.
  const receiptAmount = receiptFormatting.formatMoney(summary.total, { symbol: false })
  const receiptTotal = printLocale === 'ar'
    ? `<bdi dir="rtl">${getCurrencySymbol(currencyCode, printLocale)} <bdi dir="ltr">${receiptAmount}</bdi></bdi>`
    : `<bdi dir="ltr">${receiptFormatting.formatMoney(summary.total, { symbol: true })}</bdi>`
  const receiptTotalLabel = isReturnReceipt
    ? t('receipt.refundTotalLabel')
    : t('receipt.totalLabel')

  // Station 3.4 (decision D2): the change the cashier gave back is printed
  // on the receipt. The cash tender keeps the amount that was handed
  // over, so the two lines tell the customer what was paid and what came
  // back.
  const changeLine = compareMoney(summary.changeAmount || '0', '0', currencyCode) === summarySign
    ? `<div style="display:flex;justify-content:space-between;font-size:10px"><span>${t('payment.changeDue')}</span><span>${receiptFormatting.formatMoney(summary.changeAmount, { symbol: false })}</span></div>`
    : ''

  const discountSign = compareMoney(summary.discountAmount || '0', '0', currencyCode)
  const taxSign = compareMoney(summary.taxAmount || '0', '0', currencyCode)
  // Station 5.2: one financial service row from the saved evidence of the
  // invoice or the return. Internal reasons and accounting markers never reach
  // the guest receipt.
  const servicePresentation = serviceChargePresentation(
    saleData.serviceAmount,
    saleData.serviceRateBps,
    Boolean(saleData.isReturn),
    currencyCode,
  )
  const serviceLabel = servicePresentation
    ? servicePresentation.ratePercent
      ? t('service.serviceCharge', { rate: servicePresentation.ratePercent })
      : t('service.serviceChargeGeneric')
    : ''
  const serviceRow = servicePresentation
    ? `<div style="display:flex;justify-content:space-between"><span>${escapeHtml(serviceLabel)}</span><span>${receiptFormatting.formatMoney(servicePresentation.amount, { symbol: false })}</span></div>`
    : ''

  // The wrapper carries the language and the direction, so the print
  // document and the fallback window both read in the right direction.
  const html = `<div lang="${printLocale}" dir="${printLocale === 'ar' ? 'rtl' : 'ltr'}" style="max-width:100%;overflow-wrap:anywhere">
    ${copy ? '<strong>'+escapeHtml(t('printCopy.mark'))+'</strong>' : ''}
    <div style="text-align:center;margin-bottom:8px">${headerLines}</div>
    ${posProfile?.receiptHeader ? `<div style="text-align:center;font-size:10px;margin-bottom:8px">${escapeHtml(posProfile.receiptHeader)}</div>` : ''}
    <div style="border-top:1px dashed #999;margin:8px 0"></div>
    <div style="font-size:10px">
      <div style="display:flex;justify-content:space-between"><span>${t('receipt.receiptLabel')}</span><span style="font-weight:500"><bdi dir="ltr">${escapeHtml(publicNumber(saleData.invoiceNo))}</bdi></span></div>
      <div style="display:flex;justify-content:space-between"><span>${t('receipt.dateLabel')}</span><span>${escapeHtml(receiptFormatting.formatDateTime(saleData.createdAt))}</span></div>
      ${serviceLines}
      ${saleData.customerName ? `<div style="display:flex;justify-content:space-between"><span>${t('receipt.customerLabel')}</span><span>${escapeHtml(saleData.customerName)}</span></div>` : ''}
    </div>
    <div style="border-top:1px dashed #999;margin:8px 0"></div>
    <div style="font-size:11px">${receiptItems}</div>
    <div style="border-top:1px dashed #999;margin:8px 0"></div>
    <div style="font-size:10px">
      <div style="display:flex;justify-content:space-between"><span>${t('receipt.subtotalLabel')}</span><span>${receiptFormatting.formatMoney(summary.subtotal, { symbol: false })}</span></div>
      ${discountSign === summarySign ? `<div style="display:flex;justify-content:space-between"><span>${t('receipt.discountLabel')}</span><span><bdi dir="ltr">${isReturnReceipt ? '' : '-'}${receiptFormatting.formatMoney(summary.discountAmount, { symbol: false })}</bdi></span></div>` : ''}
      ${taxSign === summarySign ? `<div style="display:flex;justify-content:space-between"><span>${taxInclusive ? t('receipt.taxInclusiveLabel') : t('receipt.taxLabel')}</span><span>${receiptFormatting.formatMoney(summary.taxAmount, { symbol: false })}</span></div>` : ''}
      ${serviceRow}
      ${deliveryFee ? `<div style="display:flex;justify-content:space-between"><span>${t('service.deliveryFee')}</span><span>${receiptFormatting.formatMoney(deliveryFee, { symbol: false })}</span></div>` : ''}
      <div style="display:flex;justify-content:space-between;font-weight:bold;font-size:12px;margin-top:4px;padding-top:4px;border-top:1px solid #ccc"><span>${receiptTotalLabel}</span><span>${receiptTotal}</span></div>
    </div>
    <div style="border-top:1px dashed #999;margin:8px 0"></div>
    <div style="font-size:10px">${payments}${changeLine}${saleData.settledOutsideScope || (!tenders.length && compareMoney(summary.total, '0', currencyCode) > 0) ? escapeHtml(t('printCopy.limited')) : ''}</div>
    <div style="text-align:center;margin-top:16px;padding-top:8px;border-top:1px dashed #999;font-size:10px">
      <p>${customFooter}</p>
    </div>
  </div>`

  // Map POS profile receiptPrintFormat to PaperSize key
  const formatMap: Record<string, PaperSize> = {
    '58mm': 'thermal_58mm',
    '80mm': 'thermal_80mm',
    'A4': 'a4',
  }
  const paperSize = posProfile?.receiptPrintFormat
    ? formatMap[posProfile.receiptPrintFormat]
    : undefined

  return {html,paperSize,locale:printLocale,title:t('receipt.title',{invoiceNo:publicNumber(saleData.invoiceNo)})}
}

export async function printSavedReceipt(options:ReceiptOptions & {
  saleId:string,branchZones?:Record<string,string|null>,onRestaurant?:()=>void,current:()=>boolean
}):Promise<boolean>{
  const {saleId,t,branchZones={},current,onRestaurant}=options
  try {
    const res = await fetch(`/api/sales/${saleId}`)
    if (!res.ok) {
      toast.error(t('posPage.failedToLoadSaleForPrint'))
      return false
    }
    const saleData = await res.json()
    if (saleData.id !== saleId || saleData.status==='void') throw new Error('Unavailable sale')
    if(saleData.restaurantOrderNo || saleData.restaurantOrderId)onRestaurant?.()
    // The zone of the branch the sale happened at (station 2.7d, review round
    // 1, P2-8): the receipt prints the day and the hour of that branch. A
    // sale of a branch without a zone, or of a branch the register never
    // read, keeps the zone of the tenant.
    //
    // The context of the print is the one that was captured before the first
    // wait, so the receipt keeps the language and the settings of the screen
    // that asked for it; only the zone of the branch of the sale is added.
    const saleBranchId =
      typeof saleData.branchId === 'string' && saleData.branchId ? saleData.branchId : null
    const branchZone = res.headers?.get('X-PosPay-Branch-Timezone')
      ?? (saleBranchId ? branchZones[saleBranchId] ?? null : null)
    // Resolve serial numbers for receipt display
    const allSerialIds: string[] = []
    for (const item of (saleData.items || [])) {
      if (item.serialNumberIds?.length) {
        allSerialIds.push(...item.serialNumberIds)
      }
    }
    const serialMap = new Map<string, string>()
    for (let start=0;start<allSerialIds.length;start+=100) {
      try {
        const snRes = await fetch(`/api/serial-numbers/by-ids?ids=${allSerialIds.slice(start,start+100).map(encodeURIComponent).join(',')}`)
        if (snRes.ok) {
          const snData: { id: string; serialNumber: string }[] = await snRes.json()
          for (const sn of snData) serialMap.set(sn.id, sn.serialNumber)
        }
      } catch { /* non-critical */ }
    }


    const doc=receiptDocument(saleData,options,serialMap,branchZone)
    if(!current())return false
    return await quickPrint('receipt',doc.title,doc.html,{paperSize:doc.paperSize,locale:doc.locale},current)
  } catch {
    if(current())toast.error(t('posPage.failedToPrintReceipt'))
    return false
  }
}
