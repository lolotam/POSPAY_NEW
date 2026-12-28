import { readRequestLocale } from '@/i18n/request-locale'
import { dirOf } from '@/i18n/config'
import type { Metadata } from "next"
import { Inter } from "next/font/google"
import { ThemeProvider } from "@/components/providers/ThemeProvider"
import { ErrorCaptureProvider } from "@/components/providers/ErrorCaptureProvider"
import { ProductThemeScope } from "@/components/providers/ProductThemeScope"
import { AnalyticsConsent } from "@/components/consent/AnalyticsConsent"
import { NO_ANALYTICS_REQUEST_HEADER } from "@/lib/navigation/reset-token-paths"
import {
  POSPAY_PHASE2_ENABLED,
  RESERVED_SUBDOMAINS,
  buildThemeBootScript,
  resolveBaseDomain,
  resolveLandingHost,
  DEFAULT_BASE_DOMAIN,
  THEME_REQUEST_HEADER,
  LANDING_LOCALE_HEADER,
} from "@/lib/navigation/product-theme"
import { GUEST_DISPLAY_REQUEST_HEADER } from "@/lib/navigation/guest-display"
import { effectiveHost } from "@/lib/http/tenant-host"
import { headers } from "next/headers"
import "./globals.css"

const inter = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-inter",
  display: "swap",
})
// Arabic text uses the "PosPay Arabic" face declared in pospay-theme.css.
const ARABIC_FONT_PRELOAD_HREFS = [
  '/fonts/ibm-plex-sans-arabic/ibm-plex-sans-arabic-arabic-400.woff2',
  '/fonts/ibm-plex-sans-arabic/ibm-plex-sans-arabic-arabic-600.woff2',
] as const

export const metadata: Metadata = {
  metadataBase: new URL('https://pospay.systems'),
  title: {
    default: 'PosPay System - AI-Powered POS & Business Management',
    template: '%s | PosPay System',
  },
  description: 'AI-powered cloud POS and ERP for retail, restaurants, supermarkets, and auto service. Unlimited users, unlimited transactions. Try it free for one month.',
  keywords: ['POS system', 'point of sale', 'ERP software', 'retail management', 'restaurant POS', 'supermarket POS', 'auto service management', 'inventory management', 'AI business', 'cloud POS', 'free POS'],
  authors: [{ name: 'PosPay System' }],
  creator: 'PosPay System',
  publisher: 'PosPay System',
  formatDetection: { email: false, address: false, telephone: false },
  openGraph: {
    type: 'website',
    locale: 'en_US',
    url: 'https://pospay.systems',
    siteName: 'PosPay System',
    title: 'PosPay System - AI-Powered POS & Business Management',
    description: 'AI-powered cloud POS and ERP. Unlimited users, unlimited transactions. All features on every plan. Try it free for one month.',
    images: [{ url: '/og-image.png', width: 1200, height: 630, alt: 'PosPay System - AI-Powered POS & Business Management' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'PosPay System - AI-Powered POS & Business Management',
    description: 'AI-powered cloud POS and ERP. Unlimited users, unlimited transactions.',
    images: ['/og-image.png'],
  },
  robots: { index: true, follow: true, googleBot: { index: true, follow: true, 'max-video-preview': -1, 'max-image-preview': 'large' as const, 'max-snippet': -1 } },
  category: 'technology',
  verification: {
    google: '', // TODO: Add Google Search Console verification code
  },
  other: {
    'application-name': 'PosPay System',
    'subject': 'Business Management Software, Point of Sale, ERP',
    'classification': 'Business',
    'coverage': 'Worldwide',
    'distribution': 'Global',
    'msapplication-config': '/browserconfig.xml',
    'msapplication-TileColor': '#FBF9F5',
  },
  icons: {
    icon: [
      { url: '/favicon-16x16.png', sizes: '16x16', type: 'image/png' },
      { url: '/favicon-32x32.png', sizes: '32x32', type: 'image/png' },
      { url: '/favicon-96x96.png', sizes: '96x96', type: 'image/png' },
    ],
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
}

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  minimumScale: 1,
  viewportFit: 'cover',
  userScalable: true,
}

// Script to prevent flash of wrong theme (FOUC) and to apply the PosPay scope
// before the first paint.
const themeScript = buildThemeBootScript({
  enabled: POSPAY_PHASE2_ENABLED,
  baseDomain: resolveBaseDomain(),
  reservedSubdomains: RESERVED_SUBDOMAINS,
})

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  // The product scope is rendered by the server, so the first paint never
  // depends on client JavaScript: the font and the link reset both hang on
  // `html[data-theme="pospay"]`. The boot script and ProductThemeScope stay
  // as reconcilers.
  const requestHeaders = await headers()
  // The middleware owns this marker: it strips any browser-supplied value and
  // sets `1` only on its own guest-display pass-through, so a spoofed header
  // can never isolate a staff or reset page.
  const isGuestDisplay = requestHeaders.get(GUEST_DISPLAY_REQUEST_HEADER) === '1'
  const analyticsAllowed = !isGuestDisplay && requestHeaders.get(NO_ANALYTICS_REQUEST_HEADER) !== '1'
  const landingLocale = requestHeaders.get(LANDING_LOCALE_HEADER)
  const hasLandingLocale = landingLocale === 'en' || landingLocale === 'ar'
  const locale = hasLandingLocale
    ? landingLocale
    : await readRequestLocale(isGuestDisplay ? { accountId: null } : undefined)
  const requestHost = effectiveHost({ headers: requestHeaders }, resolveBaseDomain())
  const normalizedRequestHost = requestHost.split(':')[0].toLowerCase()
  const landingHost = (resolveLandingHost() ?? `www.${DEFAULT_BASE_DOMAIN}`).toLowerCase()
  const isPublicLandingHost = normalizedRequestHost === landingHost
  // /pay belongs to the product, not the landing site: on the public landing
  // host it still needs the resolved application locale for the consent banner.
  const pathname = requestHeaders.get('x-pathname') ?? ''
  const isPayPath = pathname === '/pay' || pathname.startsWith('/pay/')
  const useAppLocale = isPayPath || (!hasLandingLocale && !isPublicLandingHost)
  const dataTheme = requestHeaders.get(THEME_REQUEST_HEADER) === 'pospay' ? 'pospay' : undefined
  const preloadArabicFont = dataTheme === 'pospay' && locale === 'ar'

  return (
    <html lang={locale} dir={dirOf(locale)} className={inter.variable} data-theme={dataTheme} suppressHydrationWarning>
      <head>
        {preloadArabicFont &&
          ARABIC_FONT_PRELOAD_HREFS.map((href) => (
            <link
              key={href}
              rel="preload"
              href={href}
              as="font"
              type="font/woff2"
              crossOrigin="anonymous"
            />
          ))}
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body suppressHydrationWarning>
        <ThemeProvider>
          {isGuestDisplay ? (
            <>
              <ProductThemeScope />
              {children}
            </>
          ) : (
            <ErrorCaptureProvider>
              <ProductThemeScope />
              {children}
            </ErrorCaptureProvider>
          )}
          {analyticsAllowed && process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID && (
            <AnalyticsConsent
              measurementId={process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID}
              appLocale={useAppLocale ? locale : undefined}
            />
          )}
        </ThemeProvider>
      </body>
    </html>
  )
}
