# SAL-P02-CAT · TESTING

## 2026-12-29 - Main 6b789bd3

The offline build and local browser component check passed on the 93dd8a3c projection. See the [browser evidence and limitations](../../SALON-TESTING.md). The database-backed journey remains open.

On 91979775, a successful payment followed by exhausted refresh attempts left old rows actionable. A poll 500 ms later removed the timeout before fresh data. One hanging customer fetch or JSON body hid three completed sections. Independent probes failed 4/6 with two controls. On the files committed as 93dd8a3c, unchanged probes passed 6/6 and permanent suites passed 41/41. Counts overlap. Retry issued a GET only, with one synthetic payment POST. These are local Jest checks. See the [test ledger](../../SALON-TESTING.md).

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

02.01–02.03 in the [field guide](../../SALON-TESTING-AND-FIXING.md). 10 suites, 75 passes for service and customer boundaries. The generic customer run timed out waiting for dashboard before setup. After setup customers2 returned 2/3. CUST-001 could not find the English generic customer button. The other two allow conditional checks, so this is not evidence of persisted CRUD. The dedicated English client suite passed create, search and details. Edit initially missed the collapsed Contact tab. After reload, a new search and opening Contact, the stored phone matched. All four passed in 32.1 s and again with fixture guards in 40.2 s. See `executionEvidence.phases.SAL-P02-CAT` in the trace for matching receipts. File overlap does not prove manual cases.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

Path evidence 5/5 (100.0%) across earlier runs. Every phase path has at least one historical pass. This does not establish correctness on an integrated candidate. [Run boundaries](../../SALON-TESTING.md).

Test inactive service, unavailable staff, foreign customer and cross-branch access in list, edit and checkout.

setup02 and setupServiceAccess on 56d90481 exercise catalog flags, authorization, request replay and customer policies. Browser privacy still open.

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

[Scoped receipt](../../SALON-TESTING.md#2026-12-28-scoped-rechecks) — setup02, setupServiceAccess. Count only applicable cases. Browser and phase acceptance remain open.
