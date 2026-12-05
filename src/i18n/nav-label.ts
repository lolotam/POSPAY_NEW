import type { useTranslations } from 'next-intl'

/** The translator of the `nav` namespace. */
type NavTranslator = ReturnType<typeof useTranslations<'nav'>>

/**
 * Sidebar and module-tab labels are defined in English in
 * `src/lib/navigation/module-sidebar.ts` and `src/lib/terminology.ts`, where
 * the business-type logic picks them. They are translated where they are
 * drawn: the English text maps to a stable key under `nav.labels`.
 *
 * `Barcode & Labels` becomes `barcodeAndLabels`, `Trade-In Valuations`
 * becomes `tradeInValuations`.
 */
export function navLabelKey(english: string): string {
  const words = english
    .replace(/&/g, ' and ')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
  return words
    .map((word, i) => {
      const lower = word.toLowerCase()
      return i === 0 ? lower : lower.charAt(0).toUpperCase() + lower.slice(1)
    })
    .join('')
}

/**
 * The translated label, or the English text when no key exists yet (a label
 * added later shows in English instead of breaking the menu).
 */
export function translateNavLabel(t: NavTranslator, english: string): string {
  // The key is built at run time; `has` guards it before the lookup.
  const key = `labels.${navLabelKey(english)}` as Parameters<NavTranslator['has']>[0]
  return t.has(key) ? t(key) : english
}
