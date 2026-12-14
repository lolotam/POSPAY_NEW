# Station 5.3 implementation evidence

## Current scope and data change (T097)

> Data change — Adds `branches.kitchen_output` with default `kds` and nullable `kitchen_orders.printed_at` and `kitchen_orders.printed_by` for the first manual or automatic print request. Browser auto-print defaults off. Each browser profile stores its opt-in and up to 1,024 claimed batch IDs locally per tenant and branch (owner decision 2026-12-14). No bridge, print agent, print queue or drawer kick. No history backfill or changes to payments, preparation state or receipt preferences.

The single migration is `drizzle/0168_branch_kitchen_output.sql`. Journal index 168, timestamp 1797270001000, follows `0167_users_session_version`. The journal runs from 0000 through 0168 with 169 files. Replay checks preserve existing mode selections. Both altered tables retain their tenant policies and deletion lifecycle.

## Post-rebase verification by the lead

The lead reported 743/743 across 58 focused, ratchet and catalog suites on the rebased tree, K2 on real PostgreSQL 13/13 including competing claims, an empty drizzle generate result and contiguous numbering through 0168. These results are separate from the round 2 implementer runs.

## Browser behavior

The POS observer runs for cashier and cashier_kds. The kitchen PC observer runs for kitchen_pc. KDS filtering affects displayed tickets and controls. Orders offers manual printing. Each eligible screen requires local opt-in, shared Web Locks and a confirmed initial server-time boundary. A successful send or a later reconciliation can supply the batch identity. The server checks permission, tenant, branch, mode and active version before accepting an automatic claim. Only one request receives the original. An automatic repeat skips invocation. Manual repeats carry COPY. VOID has its own manual action.

**Accepted limitation.** The first claim precedes the print dialog. Cancelling that first dialog leaves the next manual request marked COPY. A lost response is uncertain and retains the local reservation. Physical output cannot be inferred from the browser call.

The prior isolated Chrome rehearsal passed both cashier and KDS cases with two tabs and an independent context. Per screen, 20 pre-existing batches produced no output and 100 new batches produced 100 originals plus one deliberate manual COPY. Browser calls were instrumented and API responses simulated. Physical kiosk, printer and iPad checks remain human work.

## Round 2

The initial focused run failed seven assertions in five suites. The fixed-last-entry check now finds 0167 by tag and verifies its predecessor and increasing time. The upgrade test checks for users.session_version before applying 0168 twice. No other fixed-last-migration assertion was found. An HTTP refusal releases only a newly reserved ID. Lost responses retain the ID. Successful snapshot reads clear the previous alert, with separate read and print messages. Filtering the board leaves the other kitchen PC observers running. The seven focused suites then passed 63/63.

### T090 and T093

Reviewed UI SDK controls and adapters in the kitchen board, cashier batches, receipt actions, Orders drawer, branch and profile settings and sale success. Retained existing component interfaces. The browser test locates controls by accessible name and exercises keyboard focus, Enter and Escape in branch settings.

Run `e2e/tests/ui-workflows/13-print-layout.spec.ts` in isolated Chrome with one worker, mocked API responses and the application CSS. Initial measurements found 38.5 px controls, a 17.5 px inactive-branch checkbox and clipped kitchen content. Explicit CSS pixel minimums and space for notes and withdrawals fixed these failures.

Final browser run passed 8/8 combinations of Arabic RTL and English LTR at 390, 820, 1024 and 1440 px. All 72 measurements passed page width checks. All 54 checks through 1024 px had no undersized targets. The phone branch table scrolls locally with 11 px headers and 12 px cells. Views include the KDS with a withdrawal, branch list and editor, POS batches, Orders drawer, ticket, VOID, COPY and receipt. These measurements do not verify physical devices.

[Summary and adjacent full-page PNGs](../../test-results/t093/summary.md) are local run artifacts. The sandbox rejected delivery to the sibling `restaurant-run/runs/5-3/t093` directory (`approval request failed`). A second copy is in `F:/Dev/Temp/t093-station-53`. All 72 files were checked against the local copy and their expected widths.

Final round 2 checks passed 102/102 tests in 15 targeted Jest suites with one worker. ESLint passed on the 17 touched TypeScript and TSX files. Full TypeScript verification remains with the lead.
