import {
  Alexandria,
  Cairo,
  IBM_Plex_Mono,
  Outfit,
  Plus_Jakarta_Sans,
  Space_Grotesk,
  Tajawal,
} from 'next/font/google'

/**
 * The faces of the four non-default account designs, named in the approved
 * reference. next/font self-hosts every file at build time, so nothing is
 * fetched at runtime; preload is off because the account area sits behind a
 * session and the faces are only needed once a design is picked.
 */

/** Obsidian Vault — Arabic. */
export const accountCairo = Cairo({
  subsets: ['arabic', 'latin'],
  weight: ['400', '500', '600', '700', '800'],
  preload: false,
  variable: '--font-account-cairo',
  display: 'swap',
})

/** Obsidian Vault — Latin. */
export const accountJakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  preload: false,
  variable: '--font-account-jakarta',
  display: 'swap',
})

/** Aura Glass — Arabic. */
export const accountTajawal = Tajawal({
  subsets: ['arabic', 'latin'],
  weight: ['400', '500', '700', '800'],
  preload: false,
  variable: '--font-account-tajawal',
  display: 'swap',
})

/** Aura Glass — Latin. */
export const accountOutfit = Outfit({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  preload: false,
  variable: '--font-account-outfit',
  display: 'swap',
})

/** Zest Studio — Arabic. */
export const accountAlexandria = Alexandria({
  subsets: ['arabic', 'latin'],
  weight: ['400', '500', '600', '700', '800'],
  preload: false,
  variable: '--font-account-alexandria',
  display: 'swap',
})

/** Zest Studio — Latin. */
export const accountSpaceGrotesk = Space_Grotesk({
  subsets: ['latin'],
  weight: ['500', '600', '700'],
  preload: false,
  variable: '--font-account-space-grotesk',
  display: 'swap',
})

/** Ledger Pro — figures and data. */
export const accountPlexMono = IBM_Plex_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  preload: false,
  variable: '--font-account-plex-mono',
  display: 'swap',
})

/** The variable classes the account wrapper carries. */
export const accountFontVars = [
  accountCairo.variable,
  accountJakarta.variable,
  accountTajawal.variable,
  accountOutfit.variable,
  accountAlexandria.variable,
  accountSpaceGrotesk.variable,
  accountPlexMono.variable,
].join(' ')
