/**
 * The copy of the reminder of the expiry of the staff file (station 4.13, T054).
 *
 * The record of the inbox stores the KEYS of the words, never the words: the
 * title and the message are rendered at read time, in the language the
 * recipient saved at that moment. A record that carries anything else than
 * the approved descriptor fails closed to a safe generic reminder.
 */

import { DEFAULT_LOCALE, type AppLocale } from '@/i18n/config'
import { loadNamespace } from '@/i18n/messages'

/** The key of the title of the reminder. */
export const STAFF_DOCUMENT_REMINDER_TITLE_KEY = 'staff.documents.expiryReminder.title'

/** The key of the message of the reminder. */
export const STAFF_DOCUMENT_REMINDER_MESSAGE_KEY = 'staff.documents.expiryReminder.message'

/** The largest number of characters of one parameter. */
const MAX_PARAMETER_LENGTH = 500

/** The windows the parameter of the reminder may name. */
const APPROVED_THRESHOLDS = ['30', '7']

/** The words of the reminder of the staff file. */
interface StaffReminderResources {
  expiryReminder: {
    title: string
    message: string
    fallback: { title: string; message: string }
  }
}

async function loadStaffResources(locale: AppLocale): Promise<StaffReminderResources> {
  try {
    const staff = await loadNamespace(locale, 'staff')
    return staff.documents as unknown as StaffReminderResources
  } catch {
    // The Arabic of the product is the fallback of the last resort.
    const staff = await loadNamespace(DEFAULT_LOCALE, 'staff')
    return staff.documents as unknown as StaffReminderResources
  }
}

/**
 * The window that the stored parameter of a reminder names.
 *
 * The parameter is accepted only when it is the object of the contract: one
 * property, a string, a window of the station and at most 500 characters.
 *
 * @param metadata - The stored parameter of the reminder
 * @returns The window, or null when the parameter is not the approved one
 */
export function staffReminderThreshold(metadata: unknown): string | null {
  if (typeof metadata !== 'object' || metadata === null || Array.isArray(metadata)) return null

  const record = metadata as Record<string, unknown>
  const keys = Object.keys(record)
  if (keys.length !== 1 || keys[0] !== 'thresholdDays') return null

  const value = record.thresholdDays
  if (typeof value !== 'string') return null
  if (value.length < 1 || value.length > MAX_PARAMETER_LENGTH) return null
  if (!APPROVED_THRESHOLDS.includes(value)) return null

  return value
}

/** The words of a reminder, and the parameters that the answer may carry. */
export interface StaffReminderCopy {
  title: string
  message: string
  metadata: Record<string, string>
}

/**
 * Renders the words of a reminder of the staff file, at read time.
 *
 * @param locale - The language the recipient saved
 * @param descriptor - The stored title, message and parameter
 * @returns The words of the reminder and the safe parameter of the answer
 */
export async function renderStaffReminderCopy(
  locale: AppLocale | null,
  descriptor: { title: string | null; message: string | null; metadata: unknown },
): Promise<StaffReminderCopy> {
  const resources = await loadStaffResources(locale ?? DEFAULT_LOCALE)

  const approved =
    descriptor.title === STAFF_DOCUMENT_REMINDER_TITLE_KEY &&
    descriptor.message === STAFF_DOCUMENT_REMINDER_MESSAGE_KEY

  const threshold = approved ? staffReminderThreshold(descriptor.metadata) : null

  if (threshold === null) {
    // The record is not the approved descriptor: the answer is a safe generic
    // reminder, and the diagnostic carries no content of the record.
    console.warn(
      '[staff-documents] the descriptor of a reminder of the staff file is not the approved one',
    )
    return {
      title: resources.expiryReminder.fallback.title,
      message: resources.expiryReminder.fallback.message,
      metadata: {},
    }
  }

  return {
    title: resources.expiryReminder.title,
    message: resources.expiryReminder.message.replace('{thresholdDays}', threshold),
    metadata: { thresholdDays: threshold },
  }
}

/** The destination of a reminder of the staff file. */
export const STAFF_REMINDER_DESTINATION = 'staff-documents'

/**
 * The protected entry of the staff file that a reminder may carry.
 *
 * The link of a reminder carries the routing of the company and nothing else:
 * no person, no document, no key and no credential.
 *
 * @param slug - The slug of the company
 * @param company - The identity of the company
 */
export function staffReminderLink(slug: string, company: string): string {
  return `/c/${slug}/login?destination=${STAFF_REMINDER_DESTINATION}&company=${company}`
}

/**
 * True when the link of a reminder is the protected entry of the staff file.
 *
 * @param link - The link of the record
 */
export function isStaffReminderLink(link: string | null | undefined): boolean {
  if (typeof link !== 'string') return false
  const match = /^\/c\/([a-z0-9-]+)\/login\?destination=staff-documents&company=([0-9a-f-]{36})$/i.exec(
    link,
  )
  return match !== null
}
