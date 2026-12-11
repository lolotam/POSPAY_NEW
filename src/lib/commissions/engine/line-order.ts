import type { CommissionLineOrder } from './commission-types';

/**
 * Sorts the lines by service time, then by recording time, then by identity, because
 * a late line changes its position and not its recording date.
 *
 * @param lines The period lines with unified UTC times in microseconds
 * @returns A sorted copy that leaves the input list untouched
 */
export function orderCommissionLines<T extends CommissionLineOrder>(lines: readonly T[]): T[] {
  return [...lines].sort((a, b) => {
    if (a.occurredAt !== b.occurredAt) return a.occurredAt < b.occurredAt ? -1 : 1;
    if (a.recordedAt !== b.recordedAt) return a.recordedAt < b.recordedAt ? -1 : 1;
    return a.lineId < b.lineId ? -1 : a.lineId > b.lineId ? 1 : 0;
  });
}
