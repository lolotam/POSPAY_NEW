# SAL-P02-CAT · TESTING

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

Setup and /items source, legacy salon baseline. No fresh browser receipt.

Use [controlled environments](../../SALON-TESTING.md). Seed separate disposable companies A and B with restricted staff, owner and revoked user. Exercise `src/app/c/[slug]/items/page.tsx`.

1. Create a timed service and customer in A. Check buffer, assigned staff, exact displayed price and repeated search before booking.
2. Inactive service, unavailable staff and B-only customer must not enter A. Reopen stale price before save.
3. Compare read-back, persisted records and audit before and after. Attach sanitized input, expected and actual results with SHA. Repeat affected browser workflows in both directions. Never count a skipped suite.

## Related test leads

Use the applicable command in the testing index after checking each fixture guard. Full package associations live in TRACEABILITY.json.

- `src/app/api/__tests__/service-appointment-changes.pglite.test.ts`
- `src/app/api/__tests__/service-appointment-pos.pglite.test.ts`
- `src/app/api/appointments/__tests__/service-center-only.test.ts`
- `src/components/appointments/__tests__/ServiceAppointments.test.tsx`
- `src/lib/commissions/engine/__tests__/service-rule.test.ts`
