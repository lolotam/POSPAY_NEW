# Contract: Leave decision notices

## Producer

In the [leave decision transaction](leave.md) produce exactly one claim for each approved, rejected or cancelled event if the subject has a verified active account link. No notice on previews, submission, withdrawal, replay or overtime. A local-only employee reads the decision in My Leave. Never guess an account. An inactive membership fails eligibility. If the global account is disabled, skip the claim and inbox publication while retaining the decision and the employee's My Leave history.

Follow `drizzle/0165_salon_staff_documents.sql` and `src/lib/staff-documents/notification-copy.ts` without reusing their document-specific trigger or policy. `account_notifications` is account-wide and restricted by `drizzle/0138_tenant_login_and_app_user_grants.sql`. Never add any grant on this or another existing or global table. Use a dedicated AFTER INSERT publication trigger on `leave_decision_notices` in `drizzle/0176_salon_leave_overtime.sql`. Exercise the publishing write under `SET ROLE app_user`.

- Restrict the privileged trigger to its intended table and operation. Pin search path, schema-qualify objects, revoke direct execution from PUBLIC and `app_user`. Match transaction tenant, event, request, actual subject, current account, active membership and current event state. Do not accept caller-selected content or routes.
- Derive an inbox ID from the unique claim. Insert that UUID, account ID, type `salon_leave_decision`, generic translation keys, company-only link and tenant identifier for routing. No subject, reason, type of leave, dates, balances, result, payroll or document data. A collision other than a recognised replay aborts the transaction. Use no external delivery or background retry worker.
- Commit event, balances, claim, inbox, audit and retry evidence together. Fail the whole change if publication fails. Once the recipient deletes the inbox item, replay must never recreate it.

## Reader and lifecycle

Render in `src/app/api/account/notifications/route.ts` using the recipient locale and typed `ar`/`en` keys. Reserve this station type against client-created generic notifications. Use a company link to `/c/[slug]/leave`. Verify company identity, current session, `isAttendanceEnabledFor` and branch access on arrival, including after sign-in. No direct action from the inbox. A changed membership must never expose details.

Normal deletion removes the exact linked item by ID, account, station type and tenant metadata before deleting claims. Match verified claim ownership even if the slug has changed. Keep other notices for a shared account. Verify both deletion paths, rollback and already-dismissed items. No generic delete by account or title.
