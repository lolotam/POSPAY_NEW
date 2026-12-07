import { getTranslations } from 'next-intl/server'
import { getTerms, type TerminologyMap } from '@/lib/terminology'

/**
 * The salon terms in the request's language. The English words stay in
 * `TERMINOLOGY.salon`; each one has a key under `settings.salonTerms`.
 * Owner decision S3 (salon station 4.1): only the salon terms are translated
 * now, the other business types keep their English terms.
 */
export async function getSalonTerms(): Promise<TerminologyMap> {
  const t = await getTranslations('settings.salonTerms')
  const english = getTerms('salon')
  const keys = Object.keys(english) as (keyof TerminologyMap)[]
  return Object.fromEntries(keys.map((key) => [key, t(key)])) as unknown as TerminologyMap
}
