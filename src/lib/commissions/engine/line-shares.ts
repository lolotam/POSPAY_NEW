import type { LinePerformerShare } from './commission-types';

/**
 * Distributes the net of the line in minor units with a floor per share and the remainder
 * by ascending identity, so the total equals the net exactly.
 *
 * @param net The non-negative net; a slot value for a service sold in a package
 * @param performers The performers with unique identities and shares summing to 10000 bps
 * @returns The shares in minor units ordered by employee identity, without touching the inputs
 */
export function allocateLineShares(
  net: bigint,
  performers: readonly LinePerformerShare[],
): Map<string, bigint> {
  const tenThousand = BigInt(10000);
  const zero = BigInt(0);
  const one = BigInt(1);
  const ordered = [...performers].sort((a, b) =>
    a.employeeId < b.employeeId ? -1 : a.employeeId > b.employeeId ? 1 : 0,
  );
  const shares = new Map(
    ordered.map((performer) => [performer.employeeId, (net * performer.shareBps) / tenThousand]),
  );
  let remainder =
    net - [...shares.values()].reduce((sum, share) => sum + share, zero);
  for (const performer of ordered) {
    if (remainder === zero) break;
    shares.set(performer.employeeId, (shares.get(performer.employeeId) ?? zero) + one);
    remainder -= one;
  }
  return shares;
}
