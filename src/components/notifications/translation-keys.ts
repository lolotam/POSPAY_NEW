import type { useTranslations } from 'next-intl'

/** The translator of the `notificationSettings` namespace. */
type Translator = ReturnType<typeof useTranslations<'notificationSettings'>>

/** A key of the namespace, when it is built at run time. */
export type NotificationSettingsKey = Parameters<Translator>[0]

/**
 * The sentence of a key that is built at run time.
 *
 * The status of a record and the name of a variable are values, not keys, so
 * the key is assembled where the value is read. The fallback keeps the
 * English value when the namespace has no such key, so a new status never
 * breaks the screen.
 *
 * @param t The translator of the namespace.
 * @param key The key of the sentence.
 * @param fallback The value to show when the namespace has no such key.
 */
export function translateDynamic(t: Translator, key: string, fallback: string): string {
  const typed = key as NotificationSettingsKey
  return t.has(typed) ? t(typed) : fallback
}
