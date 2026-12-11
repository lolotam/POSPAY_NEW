/** The identity of a coverage entry with the latest known revision of it. */
export interface CoverageRow {
  readonly key: string;
  readonly revision: number;
}

/** The result of comparing the source with the projection: the count and the missing or stale keys. */
export interface CoverageComparison {
  readonly checked: number;
  readonly missing: readonly string[];
  readonly stale: readonly string[];
}

function highestRevisions(rows: readonly CoverageRow[]): Map<string, number> {
  const revisions = new Map<string, number>();
  for (const row of rows) {
    const current = revisions.get(row.key);
    if (current === undefined || row.revision > current) revisions.set(row.key, row.revision);
  }
  return revisions;
}

function ascending(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

/**
 * Compares the revisions of the source with the revisions of the projection per
 * CM-20b; a newer projection revision covers the source, the extra keys of the
 * projection do not change the result, and the highest revision wins when a key is
 * repeated.
 *
 * @param source The reference rows of the source with their identities and revisions
 * @param projection The matching projection rows, which may be missing, stale or ahead
 * @returns The number of unique source keys and the missing and stale key lists sorted ascending
 */
export function compareCoverage(
  source: readonly CoverageRow[],
  projection: readonly CoverageRow[],
): CoverageComparison {
  const sources = highestRevisions(source);
  const projected = highestRevisions(projection);
  const missing: string[] = [];
  const stale: string[] = [];
  for (const [key, revision] of sources) {
    const projectedRevision = projected.get(key);
    if (projectedRevision === undefined) missing.push(key);
    else if (projectedRevision < revision) stale.push(key);
  }
  missing.sort(ascending);
  stale.sort(ascending);
  return { checked: sources.size, missing, stale };
}

/**
 * Extracts the retained events that the consumer did not consume, without repeating
 * an identifier in the report.
 *
 * @param retainedEventIds The identifiers of the retained events in the order they were read
 * @param markedEventIds The identifiers of the events that carry the consumption mark
 * @returns The unmarked identifiers in their original order, each identifier once
 */
export function findUnmarkedEventIds(
  retainedEventIds: readonly string[],
  markedEventIds: ReadonlySet<string>,
): string[] {
  const unmarked = new Set<string>();
  for (const eventId of retainedEventIds) {
    if (!markedEventIds.has(eventId)) unmarked.add(eventId);
  }
  return [...unmarked];
}

/**
 * Builds a stable composite identity for the coverage without changing any part, and
 * prevents the ambiguity that an empty part or the separator would cause.
 *
 * @param parts The parts of the identity in order, for example the employee and the effective date
 * @returns The parts joined with a | separator, without changing the letter case or any other conversion
 */
export function coverageKey(...parts: readonly string[]): string {
  for (const part of parts) {
    if (part.length === 0 || part.includes('|')) {
      throw new RangeError('COVERAGE_KEY_PART_INVALID');
    }
  }
  return parts.join('|');
}
