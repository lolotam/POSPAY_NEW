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
export const fix = { latitude: 1, longitude: 2, accuracyM: 7, observedAt: '2026-12-12T20:05:00.000Z' }
export const position = { timestamp: Date.parse(fix.observedAt), coords: { latitude: 1, longitude: 2, accuracy: 7 } }
export function camera() {
  const watchPosition = jest.fn(success => {
    queueMicrotask(() => success(position))
    return 42
  })
  const clearWatch = jest.fn()
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { watchPosition, clearWatch } })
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
  return { stop, getUserMedia, detect, watchPosition, clearWatch }
}
export const reply = (data: unknown, status = 200) => ({ ok: status === 200, status, json: async () => data }) as Response

export function assertTouchTargets() {
  const controls = Array.from(document.querySelectorAll('button,input,textarea,select,[role="switch"]'))
    .filter(el => el.getAttribute('type') !== 'hidden' && !el.matches('[aria-hidden="true"][tabindex="-1"]:is([data-slot="select-form-input"],[data-slot="switch-input"])'))
  expect(controls.length).toBeGreaterThan(0)
  const undersized = controls.filter(el => {
    const dateInput = el.matches('[role="spinbutton"]') && el.closest('[data-slot="date-input"]')
    if (dateInput) {
      return !dateInput.classList.contains('[&_[role=spinbutton]]:min-h-[44px]') ||
        !dateInput.classList.contains('[&_[role=spinbutton]]:min-w-[44px]')
    }
    return !el.classList.contains('min-h-[44px]') || !el.classList.contains('min-w-[44px]')
  })
  expect(undersized.map(el => el.outerHTML.slice(0, 200))).toEqual([])
}
