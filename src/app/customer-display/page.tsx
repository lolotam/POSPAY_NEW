import { cookies } from 'next/headers'
import { NextIntlClientProvider } from 'next-intl'
import { GuestBoard } from '@/components/restaurant/customer-display/GuestBoard'
import { LOCALE_COOKIE, resolveLocale } from '@/i18n/config'
import { loadNamespace } from '@/i18n/messages'

// The standalone guest board route (station 021, T041, plan §13.4): one exact
// uncached path outside the staff shell, served without any staff session or
// tenant lookup — middleware answers it directly on every host. The page
// never reads an account record: its language comes from the locale cookie
// alone, and every order fact reaches the browser only through the guest
// snapshot API with its own display credential.
export const dynamic = 'force-dynamic'

export default async function CustomerDisplayPage() {
  const store = await cookies()
  const locale = resolveLocale(store.get(LOCALE_COOKIE)?.value, null)
  const { customerDisplay } = await loadNamespace(locale, 'restaurant')

  return (
    // Only the guest strings of the namespace are handed to the browser: the
    // public page carries no staff management labels beyond the two pairing
    // words the operator needs, and no data at all.
    <NextIntlClientProvider
      locale={locale}
      messages={{
        restaurant: {
          customerDisplay: {
            pairingCode: customerDisplay.pairingCode,
            pairDisplay: customerDisplay.pairDisplay,
            guest: customerDisplay.guest,
          },
        },
      }}
    >
      <GuestBoard />
    </NextIntlClientProvider>
  )
}
