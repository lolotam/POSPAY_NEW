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
      default: return t('other')
    }
  }

  function reason(value: string) {
    switch (value) {
      case 'SHIFT_CLOSED':
      case 'Shift closed': return errors('OFFLINE_SHIFT_CLOSED')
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
      case 'Invalid customer':
      case 'CUSTOMER_ARCHIVED': return t('customerMissing')
      case 'Item not found': return t('itemMissing')
      case 'Restaurant order already invoiced':
      case 'Order already invoiced': return t('invoiced')
      case 'REGISTER_MISMATCH':
      case 'Register mismatch': return t('registerChanged')
      case 'Table required': return t('tableRequired')
      case 'Submitted portion protected': return t('protectedLine')
      case 'Table unavailable':
      case 'TABLE_UNAVAILABLE': return t('table')
      case 'PARENT_REJECTED': return t('parent')
      case 'INSUFFICIENT_STOCK': return t('stock')
      case 'PAYMENT_VERIFICATION_PENDING': return t('payment')
      default: return t('review')
    }
  }

  function action(value?: string) {
    switch (value) {
      case 'order.create': return t('create')
      case 'order.update': return t('update')
      case 'order.complete': return t('complete')
      case 'line.add': return t('add')
      case 'line.update': return t('edit')
      case 'line.remove': return t('remove')
      case 'kitchen.send': return t('send')
      case 'kitchen.handoff':
      case 'handoff': return t('handoff')
      case 'sale.create': return t('sale')
      case 'payment.verify': return t('verify')
      case 'received': return t('received')
      case 'price': return t('price')
      case 'terminal_match': return t('match')
      case 'terminal_capture': return t('capture')
      case 'late_sale_reconciled': return t('late')
      case 'parent_rejected': return t('parent')
      case 'resolved': return t('resolved')
      case 'confirmed': return t('confirmed')
      case 'queued': return states('queued')
      case 'uploading': return states('uploading')
      case 'unknown': return states('unknown')
      case 'blocked': return states('blocked')
      case 'rejected': return states('rejected')
      case 'conflict': return states('conflict')
      case 'quarantined': return states('quarantined')
      case 'retry': return states('retry')
      case 'prepared_uncertain': return t('payment')
      case 'approved': return t('approved')
      case 'declined': return t('declined')
      case 'open': return t('active')
      case 'paid': return t('paid')
      case 'cancelled': return t('cancelled')
      case 'preparing': return t('preparing')
      case 'ready': return t('ready')
      case 'served': return t('served')
      case 'cash': return t('cash')
      case 'card': return t('card')
      case 'knet': return 'KNET'
      default: return t('unknown')
    }
  }
  return { t, order, reason, action }
}

const translations = { ar: labels('ar'), en: labels('en') }
export function offlineLabels(locale: string) {
  return locale === 'ar' ? translations.ar : translations.en
}

export function shortRef(id?: string) {
  return id?.slice(0, 8)
}
