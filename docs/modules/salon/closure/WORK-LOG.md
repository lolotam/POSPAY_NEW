# Salon checkpoint • 2026-12-28

Source main at 4a701e2c2acf4fe57953a9cdb2b7e7fad9e70672. PM used an isolated test database. No live access or customer data changes.

1. Compared source tasks and success criteria with registry and original files. Indexed 315 numbered scenarios. Cross-checked merged historical PR heads for 425, 448, 449, 467, 498, 549 and 550. No original pre-implementation debate established by an absent keyword.
2. Validated migration numbering. Ran drizzle-kit check and generation on a shadow copy. Verified no generated changes, retained warning disposition. No production migration.
3. Reproduced booking and leave harness failures. Updated only calendar.pg.test.ts, workorder-lock-inversion.pg.test.ts, leave-decisions.pg.test.ts and overtime.pg.test.ts. See [test ledger](SALON-TESTING.md). No runtime behavior inferred from a harness edit.
4. Reproduced gift-only discrepancy independently with PGlite. Escalated separate Heavy scope per handoff. No backfill.
5. Use PR metadata for commit and review status. This capture precedes final candidate, merge and rollout. Update evidence on changed scope only.

## Follow-up evidence

The initial fixture head 68b276e9 received independent review. Both reviewers found the fixture boundaries sound. Corrected the two timing populations, operator scope, stale queue, digest normalization and false persistence token. The separate af00b109 candidate passed scoped checks. Gift-inclusive tax, mapping consistency and additional coverage were returned for correction. Neither candidate is recorded as accepted or deployed.
