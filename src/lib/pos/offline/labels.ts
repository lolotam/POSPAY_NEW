import { createTranslator } from 'next-intl'
import en from '../../../../messages/en/pos.json'
import ar from '../../../../messages/ar/pos.json'
import errorsEn from '../../../../messages/en/errors.json'
import errorsAr from '../../../../messages/ar/errors.json'

// The standalone register and printed documents run outside NextIntlClientProvider.
function labels(locale: 'ar' | 'en') {
  const messages = locale === 'ar' ? ar : en
  const t = createTranslator({ locale, messages: messages.offlineLabels })
  const bill = createTranslator({ locale, messages: messages.offlineBills })
  const states = createTranslator({ locale, messages: messages.offlineQueue.states })
  const errors = createTranslator({ locale, messages: (locale === 'ar' ? errorsAr : errorsEn).codes })

  function order(value: string) {
    switch (value) {
      case 'dine_in': return bill('dine_in')
      case 'takeaway': return bill('takeaway')
      case 'delivery': return bill('delivery')
      case 'drive_through': return bill('drive_through')
      default: return t('other')
    }
  }

  function creditError(value: unknown) {
    switch (value instanceof Error ? value.message : value) {
      case 'CUSTOMER_ARCHIVED': return t('customerMissing')
      case 'CREDIT_LIMIT_EXCEEDED': return t('creditLimit')
      case 'EXPOSURE_UNRESOLVED': return t('exposure')
    }
  }
  function reason(value: string) {
    const codes=(locale==='ar'?errorsAr:errorsEn).codes
    if(value.startsWith('DELIVERY_')&&Object.hasOwn(codes,value))return codes[value as keyof typeof codes]
    switch (value) {
      case 'INVALID_OPENING':
      case 'SHIFT_CLOSED':
      case 'Shift closed': return errors('OFFLINE_SHIFT_CLOSED')
      case 'SHIFT_NOT_OPEN': return errors('SHIFT_NOT_OPEN')
      case 'PRICE_UNPROVEN': return errors('OFFLINE_PRICE_UNPROVEN')
      case 'Order changed':
      case 'Order has changed':
      case 'Order conflict':
      case 'Bill mismatch':
      case 'Line mismatch':
      case 'CHANGED':
      case 'ORDER_CONFLICT': return errors('OFFLINE_ORDER_CONFLICT')
      case 'EXPIRED': return errors('OFFLINE_EXPIRED')
      case 'DEPENDENCY': return errors('OFFLINE_DEPENDENCY')
      case 'Customer not found':
      case 'Invalid customer': return t('customerMissing')
      case 'Item not found': return t('itemMissing')
      case 'Restaurant order already invoiced':
      case 'Order already invoiced': return t('invoiced')
      case 'REGISTER_MISMATCH':
      case 'Register mismatch': return t('registerChanged')
      case 'Table required': return t('tableRequired')
      case 'Submitted portion protected': return t('protectedLine')
      case 'Table unavailable':
      case 'TABLE_UNAVAILABLE': return t('table')
      case 'Order type not allowed':
      case 'ORDER_TYPE_NOT_ALLOWED': return t('orderTypeNotAllowed')
      case 'SERVICE_CHARGE_REMOVAL_FORBIDDEN': return errors('SERVICE_CHARGE_REMOVAL_FORBIDDEN')
      case 'SERVICE_CHARGE_REASON_REQUIRED': return errors('SERVICE_CHARGE_REASON_REQUIRED')
      case 'SERVICE_CHARGE_REASON_INVALID': return errors('SERVICE_CHARGE_REASON_INVALID')
      case 'SERVICE_CHARGE_OFFLINE_UNAVAILABLE': return errors('SERVICE_CHARGE_OFFLINE_UNAVAILABLE')
      case 'SERVICE_CHARGE_REMOVAL_NOT_SAVED': return errors('SERVICE_CHARGE_REMOVAL_NOT_SAVED')
      case 'SERVICE_CHARGE_MISMATCH': return errors('SERVICE_CHARGE_MISMATCH')
      case 'SERVICE_CHARGE_BILL_CHANGED': return errors('SERVICE_CHARGE_BILL_CHANGED')
      case 'SERVICE_CHARGE_ALREADY_REMOVED': return errors('SERVICE_CHARGE_ALREADY_REMOVED')
      case 'SERVICE_CHARGE_SPLIT_ACTIVE': return errors('SERVICE_CHARGE_SPLIT_ACTIVE')
      case 'SERVICE_CHARGE_PAYMENT_STARTED': return errors('SERVICE_CHARGE_PAYMENT_STARTED')
      case 'SERVICE_CHARGE_BILL_CLOSED': return errors('SERVICE_CHARGE_BILL_CLOSED')
      case 'SERVICE_CHARGE_INELIGIBLE': return errors('SERVICE_CHARGE_INELIGIBLE')
      case 'SERVICE_CHARGE_NOT_APPLIED': return errors('SERVICE_CHARGE_NOT_APPLIED')
      case 'PARENT_REJECTED': return t('parent')
      case 'HANDOFF_SUPERSEDED': return t('handoffSuperseded')
      case 'INSUFFICIENT_STOCK': return t('stock')
      case 'PAYMENT_VERIFICATION_PENDING': return t('payment')
      case 'KITCHEN_ROUTING_UNPROVEN': return t('kitchenRoutingUnproven')
      case 'KITCHEN_ROUTING_REVIEW_REQUIRED': return t('kitchenRoutingReviewRequired')
      case 'KITCHEN_STATION_MISMATCH': return t('kitchenStationMismatch')
      case 'KITCHEN_STATION_INACTIVE': return t('kitchenStationInactive')
      default: return /^Insufficient stock\b/i.test(value) ? t('stock') : (creditError(value) ?? t('review'))
    }
  }

  type Vocabulary = Record<string, keyof typeof en.offlineLabels>
  function lookup(map: Vocabulary, value?: string) {
    return value && Object.hasOwn(map,value) ? t(map[value]) : t('unknown')
  }
  const operations: Vocabulary = {
    'order.create':'create', 'order.update':'update', 'order.complete':'complete',
    'line.add':'add', 'line.update':'edit', 'line.remove':'remove',
    'kitchen.send':'send', 'kitchen.handoff':'handoff', 'sale.create':'sale', 'payment.verify':'verify',
    'service.remove':'serviceRemove',
  }
  const events: Vocabulary = {
    terminal_approved:'terminalApproved', terminal_declined:'terminalDeclined', reauthorized:'reauthorized', intake:'intake',
    received:'received', price:'price', handoff:'handoff', terminal_match:'match',
    terminal_capture:'capture', late_sale_reconciled:'late', parent_rejected:'parent',
    decision:'decision', financial_decision:'financialDecision', late_sale_pending:'latePending',
    terminal_recovery:'terminalRecovery', terminal_report:'terminalReport', retry:'retryAttempt',
    recovered:'recovered', late_dependency:'lateDependency', resolved:'resolved', confirmed:'confirmed',
  }
  const statuses: Vocabulary = {
    resolved:'resolved', confirmed:'confirmed', prepared_uncertain:'payment', parent_rejected:'parent',
    approved:'approved', declined:'declined', open:'active', paid:'paid', cancelled:'cancelled',
    preparing:'preparing', ready:'ready', served:'served', closed:'closed', completed:'completed',
    received:'received',
  }
  const tenders: Vocabulary = {cash:'cash',card:'card',credit:'credit'}
  function state(value?: string) {
    if(value && Object.hasOwn(messages.offlineQueue.states,value))
      return states(value as keyof typeof messages.offlineQueue.states)
    return lookup(statuses,value)
  }
  return { t, order, reason, state, creditError,
    draft:messages.deliveryDraft,quote:messages.deliveryQuote,refusal:messages.deliveryRefusal,exception:messages.deliveryException,
    operation:(value:string)=>lookup(operations,value),
    event:(value:string)=>Object.hasOwn(events,value)?lookup(events,value):state(value),
    tender:(value:string)=>value==='knet'?'KNET':lookup(tenders,value),
  }
}

const translations: Partial<Record<'ar' | 'en', ReturnType<typeof labels>>> = {}
export function offlineLabels(locale: string) {
  const key = locale === 'ar' ? 'ar' : 'en'
  return (translations[key] ??= labels(key))
}

export function shortRef(id?: string) {
  return id?.slice(0, 8)
}
