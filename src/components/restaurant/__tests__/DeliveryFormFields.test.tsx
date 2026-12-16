import { fireEvent, render, screen } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import ar from '../../../../messages/ar/restaurant.json'
import en from '../../../../messages/en/restaurant.json'
import { DeliveryFormFields } from '../DeliveryFormFields'

jest.mock('@/hooks/useCurrency', () => ({ useCurrency: () => ({ currency: 'KWD' }) }))

it.each([
  { locale: 'ar' as const, restaurant: ar, heading: 'تفاصيل التوصيل' },
  { locale: 'en' as const, restaurant: en, heading: 'Delivery Details' },
])('localizes delivery and driver fields in $locale', ({ locale, restaurant, heading }) => {
  render(
    <NextIntlClientProvider locale={locale} messages={{ restaurant }} timeZone="Asia/Kuwait">
      <DeliveryFormFields
        address="" phone="" notes="" driverName="" driverPhone="" estimatedTime=""
        deliveryFee="" onChange={jest.fn()} showDriverFields
      />
    </NextIntlClientProvider>,
  )

  const { deliveryForm: form, deliveries } = restaurant
  expect(screen.getByRole('heading', { name: heading })).toBeVisible()
  expect(screen.getByRole('heading', { name: form.driverInfo })).toBeVisible()
  const address = screen.getByLabelText<HTMLTextAreaElement>(form.address)
  expect(address).toBeRequired()
  expect(address).toHaveAttribute('placeholder', form.addressPlaceholder)
  fireEvent.invalid(address)
  expect(address.validationMessage).toBe(form.addressRequired)
  expect(screen.getByLabelText(form.phone)).toHaveAttribute('placeholder', form.phonePlaceholder)
  expect(screen.getByLabelText(form.fee)).toHaveAttribute('placeholder', '0.000')
  expect(screen.getByLabelText(form.notes)).toHaveAttribute('placeholder', form.notesPlaceholder)
  expect(screen.getByLabelText(deliveries.driverName)).toHaveAttribute('placeholder', form.driverNamePlaceholder)
  expect(screen.getByLabelText(deliveries.driverPhone)).toHaveAttribute('placeholder', form.driverPhonePlaceholder)
  expect(screen.getByLabelText(deliveries.estimatedDeliveryTime)).toBeVisible()
})
