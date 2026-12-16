/**
 * The version of the list of the open table bills (B8).
 *
 * The confirmation of an approver is bound to the list he READ, and not only
 * to the ids of the bills of that list: a bill whose amount or whose status
 * changed after the list was read is a bill nobody confirmed (fix round 3,
 * MEDIUM-1).
 *
 * The version is a HASH of the list: the sha256 of the sorted list of the
 * (id, amount, status) of every bill, as 64 hex characters.
 *
 * The version used to be the list itself, written out. That text grows with
 * the number of bills, and the schema of the close takes at most 500 of them:
 * a long list could not be confirmed at all, and the confirmation of the
 * approver was refused by the schema before the server could compare it
 * (fix round 4). The hash has one length for every list, so the
 * confirmation of a list of 500 bills fits like the confirmation of one bill.
 *
 * The hash is not a secret and it never leaves the company: it only says that
 * the two lists are the same list.
 *
 * The module is free of any server import, so the screen and the server can
 * share it.
 */

import { sha256Hex } from '@/lib/utils/sha256'

/** One bill of the list, as the screen shows it. */
export interface OpenBillVersionEntry {
  id: string
  splitVersion?: string
  /** The amount the screen shows for the bill. */
  total: string
  /** The status the screen shows for the bill. */
  status?: string | null
}

/**
 * The version of a list of open bills.
 *
 * The order of the bills does not matter (the list is sorted by its id), so
 * the version of a list is the version of the same list in any order.
 */
export function openBillsVersion(bills: readonly OpenBillVersionEntry[]): string {
  const canonical = [...bills]
    .map((bill) => `${bill.id}|${bill.total}|${bill.status ?? ''}${bill.splitVersion ? '|'+bill.splitVersion : ''}`)
    .sort()
    .join('\n')
  return sha256Hex(canonical)
}
