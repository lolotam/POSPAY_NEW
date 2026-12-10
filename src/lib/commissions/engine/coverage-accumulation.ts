import type { CoverageComparison } from './coverage-comparison';

/** A list with a cap: the full count, the shown items and whether it was cut. */
export interface CappedList<T> {
  readonly total: number;
  readonly items: readonly T[];
  readonly truncated: boolean;
}

/** The coverage totals of the lines: the number checked and the missing and stale lists. */
export interface CoverageTotals {
  readonly checked: number;
  readonly missing: CappedList<string>;
  readonly stale: CappedList<string>;
}

/** The totals of the unconsumed events: the number checked and the capped list. */
export interface UnmarkedTotals<T> {
  readonly checked: number;
  readonly unmarked: CappedList<T>;
}

/**
 * An empty capped list, the base the pages accumulate on.
 *
 * @returns An empty list with a zero count and no truncation
 */
export function emptyCappedList<T>(): CappedList<T> {
  return { total: 0, items: [], truncated: false };
}

/**
 * Adds items to a capped list; the cap cuts what is shown without hiding the full count.
 *
 * @param list The current list
 * @param additions The new items
 * @param limit The maximum number of items shown in the list
 * @returns A new list with the full count and the truncated items
 */
export function appendCapped<T>(
  list: CappedList<T>,
  additions: readonly T[],
  limit: number,
): CappedList<T> {
  const items = [...list.items, ...additions];
  return {
    total: list.total + additions.length,
    items: items.slice(0, limit),
    truncated: list.truncated || items.length > limit,
  };
}

/**
 * Empty coverage totals, the base the source and the projection comparisons accumulate on.
 *
 * @returns Zero totals with two empty lists
 */
export function emptyCoverageTotals(): CoverageTotals {
  return {
    checked: 0,
    missing: emptyCappedList<string>(),
    stale: emptyCappedList<string>(),
  };
}

/**
 * Adds one comparison to the coverage totals without changing the totals that were
 * passed in.
 *
 * @param totals The current totals
 * @param comparison The comparison of the page with the projection
 * @param limit The maximum number of identities shown in each list
 * @returns New totals with the checked count and the two capped lists
 */
export function addComparison(
  totals: CoverageTotals,
  comparison: CoverageComparison,
  limit: number,
): CoverageTotals {
  return {
    checked: totals.checked + comparison.checked,
    missing: appendCapped(totals.missing, comparison.missing, limit),
    stale: appendCapped(totals.stale, comparison.stale, limit),
  };
}

/**
 * Empty unconsumed event totals, the base the retained event pages accumulate on.
 *
 * @returns Zero totals with an empty list
 */
export function emptyUnmarkedTotals<T>(): UnmarkedTotals<T> {
  return { checked: 0, unmarked: emptyCappedList<T>() };
}

/**
 * Adds a page of retained events to the unconsumed totals without changing the
 * totals that were passed in.
 *
 * @param totals The current totals
 * @param checkedInPage The number of events checked in the page
 * @param unmarked The unconsumed events of the page
 * @param limit The maximum number of events shown in the list
 * @returns New totals with the checked count and the capped list
 */
export function addUnmarkedPage<T>(
  totals: UnmarkedTotals<T>,
  checkedInPage: number,
  unmarked: readonly T[],
  limit: number,
): UnmarkedTotals<T> {
  return {
    checked: totals.checked + checkedInPage,
    unmarked: appendCapped(totals.unmarked, unmarked, limit),
  };
}
