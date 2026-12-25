// The staff navigation guard of the restaurant customer display (021 AC-081,
// FR-072): the entry opens only from a present, resolved and fresh map of the
// effective permissions of the company, and only when that map itself carries
// an own entry of manageRestaurantOrders with the literal true, like
// hasResolvedPermission in src/hooks/usePermission.ts. While the map is still
// loading, missing, stale after a failed refresh, or the newest read failed
// (failed), the gate fails closed; the other entries keep their existing
// behavior, including the defaults of the role.
import type { SidebarSection } from '@/lib/navigation/module-sidebar'

/** The sidebar href of the staff customer display screen, not the guest one. */
export const CUSTOMER_DISPLAY_ITEM_HREF = '/restaurant/customer-display'

/**
 * Applies the customer display guard to the sidebar sections before anything
 * renders from them, the active row and the breadcrumb included: unless the
 * map is present, resolved, fresh, not failed and carries an own
 * manageRestaurantOrders entry with the literal true, the entry is removed
 * and the sections it leaves empty go with it.
 */
export function applyCustomerDisplayNavigationGuard(
  sections: SidebarSection[],
  permissions: Record<string, boolean> | null,
  loading: boolean,
  stale: boolean,
  failed = false,
): SidebarSection[] {
  if (
    !failed &&
    !loading &&
    !stale &&
    permissions &&
    Object.prototype.hasOwnProperty.call(permissions, 'manageRestaurantOrders') &&
    permissions['manageRestaurantOrders'] === true
  ) {
    return sections
  }
  return sections
    .map((section) => ({
      ...section,
      items: section.items.filter((item) => item.href !== CUSTOMER_DISPLAY_ITEM_HREF),
    }))
    .filter((section) => section.items.length > 0)
}
