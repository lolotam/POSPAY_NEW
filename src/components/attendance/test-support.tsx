import { NextIntlClientProvider } from 'next-intl'
import { render } from '@testing-library/react'
import en from '../../../messages/en/staff.json'
import ar from '../../../messages/ar/staff.json'

export const branch = { id: 'shop', name: 'Shop', nameAr: 'متجر', code: 'R1' }
export function mount(child: React.ReactNode, locale: 'ar' | 'en' = 'en') {
  return render(<NextIntlClientProvider locale={locale} messages={{ staff: locale === 'ar' ? ar : en }} timeZone="UTC">
    <div dir={locale === 'ar' ? 'rtl' : 'ltr'}>{child}</div>
  </NextIntlClientProvider>)
}
export function camera() {
  const stop = jest.fn()
  const getUserMedia = jest.fn().mockResolvedValue({ getTracks: () => [{ stop }] })
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } })
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
  jest.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  const detect = jest.fn().mockResolvedValue([])
  Object.assign(window, {
    BarcodeDetector: class {
      static async getSupportedFormats(): Promise<string[]> { return ['qr_code'] }
      detect = detect
    }
  })
  return { stop, getUserMedia, detect }
}
export const reply = (data: unknown, status = 200) => ({ ok: status === 200, status, json: async () => data }) as Response
