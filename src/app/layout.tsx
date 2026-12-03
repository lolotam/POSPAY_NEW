import type { Metadata } from "next"
import { Inter } from "next/font/google"
import { ThemeProvider } from "@/components/providers/ThemeProvider"
import { ErrorCaptureProvider } from "@/components/providers/ErrorCaptureProvider"
import { ProductThemeScope } from "@/components/providers/ProductThemeScope"
import {
  POSPAY_PHASE2_ENABLED,
  RESERVED_SUBDOMAINS,
  buildThemeBootScript,
  resolveBaseDomain,
} from "@/lib/navigation/product-theme"
import "./globals.css"

const inter = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-inter",
  display: "swap",
})
// Arabic text uses the "PosPay Arabic" face declared in pospay-theme.css.

export const metadata: Metadata = {
  metadataBase: new URL('https://www.retailsmarterp.com'),
  title: {
    default: 'RetailSmart ERP - AI-Powered POS & Business Management',
    template: '%s | RetailSmart ERP',
  },
  description: 'AI-powered cloud POS and ERP for retail, restaurants, supermarkets, and auto service. Unlimited users, unlimited transactions. Free to start.',
  keywords: ['POS system', 'point of sale', 'ERP software', 'retail management', 'restaurant POS', 'supermarket POS', 'auto service management', 'inventory management', 'AI business', 'cloud POS', 'free POS'],
  authors: [{ name: 'RetailSmart ERP' }],
  creator: 'RetailSmart ERP',
  publisher: 'RetailSmart ERP Pvt. Ltd.',
  formatDetection: { email: false, address: false, telephone: false },
  openGraph: {
    type: 'website',
    locale: 'en_US',
    url: 'https://www.retailsmarterp.com',
    siteName: 'RetailSmart ERP',
    title: 'RetailSmart ERP - AI-Powered POS & Business Management',
    description: 'AI-powered cloud POS and ERP. Unlimited users, unlimited transactions. All features on every plan. Free to start.',
    images: [{ url: '/og/home', width: 1200, height: 630, alt: 'RetailSmart ERP - AI-Powered POS & Business Management' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'RetailSmart ERP - AI-Powered POS & Business Management',
    description: 'AI-powered cloud POS and ERP. Unlimited users, unlimited transactions.',
    images: ['/og/home'],
  },
  robots: { index: true, follow: true, googleBot: { index: true, follow: true, 'max-video-preview': -1, 'max-image-preview': 'large' as const, 'max-snippet': -1 } },
  category: 'technology',
  verification: {
    google: '', // TODO: Add Google Search Console verification code
  },
  other: {
    'application-name': 'RetailSmart ERP',
    'subject': 'Business Management Software, Point of Sale, ERP',
    'classification': 'Business',
    'coverage': 'Worldwide',
    'distribution': 'Global',
  },
  icons: {
    icon: '/icons/icon-192.png',
    apple: '/icons/icon-512.png',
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

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en" className={inter.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        {process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID && (
          <>
            <script async src={`https://www.googletagmanager.com/gtag/js?id=${process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID}`} />
            <script dangerouslySetInnerHTML={{ __html: `
              window.dataLayer = window.dataLayer || [];
              function gtag(){dataLayer.push(arguments);}
              gtag('js', new Date());
              gtag('config', '${process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID}');
            `}} />
          </>
        )}
      </head>
      <body suppressHydrationWarning>
        <ThemeProvider>
          <ErrorCaptureProvider>
            <ProductThemeScope />
            {children}
          </ErrorCaptureProvider>
        </ThemeProvider>
      </body>
    </html>
  )
}
