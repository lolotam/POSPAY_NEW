import { useTranslations } from 'next-intl'

export function ReceiptPreferenceNote({restaurant}:{restaurant:boolean}) {
  const t=useTranslations('settings')
  return restaurant ? <p className="text-sm">{t('restaurantReceipt')}</p> : null
}
