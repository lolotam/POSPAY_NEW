import type {
  CommissionRuleLine,
  ServiceCommissionOverride,
  ServiceCommissionRule,
} from './commission-types';

/**
 * Picks the override of the employee and the service by business date; the latest
 * creation then the greatest identity wins, and otherwise the line snapshot is used.
 *
 * @param line The employee, the service, the decided local date and the rule snapshot
 * @param overrides The candidate overrides; their absence does not mean ZERO
 * @returns The selected rule; FOLLOW_PLAN leaves the plan pricing to the calling function
 */
export function resolveServiceCommissionRule(
  line: CommissionRuleLine,
  overrides: readonly ServiceCommissionOverride[],
): ServiceCommissionRule {
  let selected: ServiceCommissionOverride | undefined;
  for (const override of overrides) {
    if (
      override.employeeId !== line.employeeId ||
      override.serviceId !== line.serviceId ||
      override.effectiveFrom > line.businessDate
    )
      continue;
    if (
      selected === undefined ||
      override.createdAt > selected.createdAt ||
      (override.createdAt === selected.createdAt && override.id > selected.id)
    )
      selected = override;
  }
  return selected?.rule ?? line.ruleSnapshot;
}
