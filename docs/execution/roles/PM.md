# PM · Project Manager / Technical Lead

[Start](../START-HERE.md) · [Timeline](../PROJECT-TIMELINE.html) · [Unit records](../execution-index.json) · [Evidence rules](../evidence/README.md)

[Authority and handoff](../../management/roles/PM.md) · [Seed and task branches](../../management/TEAM.md) · [Reservations](../../management/COORDINATION.md)

Seed `roles/PM` at `e6ee3682628fdd7e1646d637f10ced99fa511d3c` is behind this view. Do not run from it. PM must fast-forward clean acknowledged seeds to the approved integration SHA after CI, review and publication. Product comparison `6ab399e143d1f5a3d0221fd940b2cd7f77fa3851`. Run tests only on the assigned candidate SHA. Check ownership, tool grant, required approvals, budget and lease again after a head change.

## First five for screening · 0 eligible now

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `PM-DB-001` | P0 · PM | BACKLOG | — | 0192 committed for PLAT, no live application inferred. 0193 unassigned at pin. Preserve 0188/0189 and use NNNN until PM assignment for QR. |
| `PM-FIN-002` | P0 · PM | BACKLOG | — | Payment sandbox journey record exists (docs/pospay/qa/PAYMENT_SANDBOX_JOURNEY_2026-12-12.md) and specs/033 exists at 5db1a9a1, but no link/callback/refund/dispute/payout reconciliation evidence or t |
| `PM-OPS-001` | P0 · PM | BACKLOG | — | Unchanged at 5db1a9a1: health/route.ts returns constant status 'ok' with version fallback '1.0.0' while package.json is 1.0.7; railway.json sets healthcheckPath /api/health, so Railway liveness prov |
| `PM-OPS-003` | P0 · PM | BACKLOG | — | Docs exist at 5db1a9a1 (DEPLOY_DOKPLOY.md, PG18_UPGRADE_RUNBOOK.md and ATTACHMENTS_PRIVATE_ROLLOUT references), but the actual target, private delivery, restoration rehearsal and active-job evidence |
| `PM-SPEC-001` | P0 · PM | BACKLOG | — | 0192 and validation/refusal helpers landed. Branch configuration, manual intake, settlement and the supervised end-to-end path remain incomplete. |

Sorted by known holds, dependency depth, priority and ID. A row without predecessors can be scoped first. Any unmet input, missing permission, owner, review or checkout blocks admission. No implicit assignment.

## Procedure

- [ ] Open python -B -X utf8 docs/management/execution/context.py PM ID and the package below. Read original clauses, evidence limits and role policy.
- [ ] Check actual integrations, migrations, domain and path collisions before claiming one unit. No current write grant.
- [ ] Follow the task steps and negative control in its package. Record exact revision, expected vs actual, evidence and unresolved dependencies.
- [ ] Return defects to the implementing lane. Require an independent retest and exact-head review before closure. On interruptions preserve receipts, fence the previous session and escalate to PM.

## All proposed packages

[AI](../07-UNRESOLVED/AI/README.md) · [ATT](../04-DONE-UNTESTED/ATT/README.md) · [BATCH](../05-PARTIALLY-IMPLEMENTED/BATCH/README.md) · [BILL](../04-DONE-UNTESTED/BILL/README.md) · [BOOK](../04-DONE-UNTESTED/BOOK/README.md) · [BUY](../05-PARTIALLY-IMPLEMENTED/BUY/README.md) · [CAT](../05-PARTIALLY-IMPLEMENTED/CAT/README.md) · [CHECK](../03-DONE-TESTED/CHECK/README.md) · [CREDIT](../05-PARTIALLY-IMPLEMENTED/CREDIT/README.md) · [DEL](../04-DONE-UNTESTED/DEL/README.md) · [DEP](../04-DONE-UNTESTED/DEP/README.md) · [DISPLAY](../04-DONE-UNTESTED/DISPLAY/README.md) · [FEE](../04-DONE-UNTESTED/FEE/README.md) · [FIFO](../06-NOT-STARTED/FIFO/README.md) · [HOLD](../05-PARTIALLY-IMPLEMENTED/HOLD/README.md) · [HR](../04-DONE-UNTESTED/HR/README.md) · [ID](../04-DONE-UNTESTED/ID/README.md) · [KDS](../04-DONE-UNTESTED/KDS/README.md) · [LANG](../05-PARTIALLY-IMPLEMENTED/LANG/README.md) · [LEAVE](../04-DONE-UNTESTED/LEAVE/README.md) · [LEDGER](../06-NOT-STARTED/LEDGER/README.md) · [LOY](../04-DONE-UNTESTED/LOY/README.md) · [MONEY](../04-DONE-UNTESTED/MONEY/README.md) · [OFF](../04-DONE-UNTESTED/OFF/README.md) · [OPS](../05-PARTIALLY-IMPLEMENTED/OPS/README.md) · [PAY](../04-DONE-UNTESTED/PAY/README.md) · [PAYROLL](../04-DONE-UNTESTED/PAYROLL/README.md) · [PERF](../07-UNRESOLVED/PERF/README.md) · [PLAT](../05-PARTIALLY-IMPLEMENTED/PLAT/README.md) · [POS](../04-DONE-UNTESTED/POS/README.md) · [PRINT](../04-DONE-UNTESTED/PRINT/README.md) · [PROD](../06-NOT-STARTED/PROD/README.md) · [PROV](../07-UNRESOLVED/PROV/README.md) · [QR](../06-NOT-STARTED/QR/README.md) · [REPORT](../05-PARTIALLY-IMPLEMENTED/REPORT/README.md) · [REST](../04-DONE-UNTESTED/REST/README.md) · [RESTQA](../05-PARTIALLY-IMPLEMENTED/RESTQA/README.md) · [RET](../04-DONE-UNTESTED/RET/README.md) · [REV](../05-PARTIALLY-IMPLEMENTED/REV/README.md) · [SALE](../04-DONE-UNTESTED/SALE/README.md) · [SALON](../04-DONE-UNTESTED/SALON/README.md) · [SALQA](../04-DONE-UNTESTED/SALQA/README.md) · [SEC](../05-PARTIALLY-IMPLEMENTED/SEC/README.md) · [SPLIT](../04-DONE-UNTESTED/SPLIT/README.md) · [STATION](../05-PARTIALLY-IMPLEMENTED/STATION/README.md) · [STOREQA](../05-PARTIALLY-IMPLEMENTED/STOREQA/README.md) · [UNIT](../05-PARTIALLY-IMPLEMENTED/UNIT/README.md) · [UOFF](../06-NOT-STARTED/UOFF/README.md) · [VAR](../06-NOT-STARTED/VAR/README.md) · [WASTE](../05-PARTIALLY-IMPLEMENTED/WASTE/README.md) · [WEB](../04-DONE-UNTESTED/WEB/README.md) · [WORK](../04-DONE-UNTESTED/WORK/README.md)

## 525 units · planning only

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `PM-DB-001` | P0 · PM | BACKLOG | — | 0192 committed for PLAT, no live application inferred. 0193 unassigned at pin. Preserve 0188/0189 and use NNNN until PM assignment for QR. |
| `PM-FIN-002` | P0 · PM | BACKLOG | — | Payment sandbox journey record exists (docs/pospay/qa/PAYMENT_SANDBOX_JOURNEY_2026-12-12.md) and specs/033 exists at 5db1a9a1, but no link/callback/refund/dispute/payout reconciliation evidence or t |
| `PM-OPS-001` | P0 · PM | BACKLOG | — | Unchanged at 5db1a9a1: health/route.ts returns constant status 'ok' with version fallback '1.0.0' while package.json is 1.0.7; railway.json sets healthcheckPath /api/health, so Railway liveness prov |
| `PM-OPS-003` | P0 · PM | BACKLOG | — | Docs exist at 5db1a9a1 (DEPLOY_DOKPLOY.md, PG18_UPGRADE_RUNBOOK.md and ATTACHMENTS_PRIVATE_ROLLOUT references), but the actual target, private delivery, restoration rehearsal and active-job evidence |
| `PM-SPEC-001` | P0 · PM | BACKLOG | — | 0192 and validation/refusal helpers landed. Branch configuration, manual intake, settlement and the supervised end-to-end path remain incomplete. |
| `PM-SPEC-002` | P0 · PM | BACKLOG | — | Upstream corrected QR integration boundaries only. Revocable guest publication and order admission remain missing. |
| `PM-SPEC-003` | P0 · PM | BACKLOG | — | G3 is still frozen. Structured hold activation remains excluded pending disposition. |
| `PM-SPEC-004` | P0 · PM | BACKLOG | — | Variance locking landed. Stock ledger, costing, material consumption and integrated 035 evidence are incomplete. |
| `PM-SPEC-005` | P0 · PM | BACKLOG | — | Original print paths exist. AC-092/093 and AC-023 fixture checks passed locally. Integrated device and duplicate-claim evidence remains outstanding. Activation must still return 409. |
| `PM-TEN-001` | P0 · PM | BACKLOG | — | Tenant/privileged split is hardened in code at 5db1a9a1: pool.ts documents a non-superuser tenant role, refuses production startup when DATABASE_PRIVILEGED_URL is missing or equals the tenant URL (p |
| `PM-TEST-002` | P0 · PM | BACKLOG | — | 033 upstream recorded 112/118 closed. Remaining T033, T069, T100, T116–118 require adoption evidence here. |
| `PM-TEST-003` | P0 · PM | BACKLOG | — | UTC wall time now explicitly projected by the raw test fixture. No production timestamp change. Physical kitchen acceptance remains open. |
| `ADD-OFF-006-FR-007a` | P1 · PM | BACKLOG | — | Resolve 006:FR-007a, 006:FR-007b, 006:FR-044a |
| `ADD-OFF-006-FR-044b` | P1 · PM | BACKLOG | — | Resolve 006:FR-044b |
| `ADD-REST-002-FR-022a` | P1 · PM | BACKLOG | — | Resolve 002:FR-022a, 002:FR-035a, 002:FR-041a |
| `ADD-REST-002-FR-050a` | P1 · PM | BACKLOG | — | Resolve 002:FR-050a, 002:FR-050b |
| `LEDGER-025-T001` | P1 · PM | BACKLOG | — | investigate · Phase 1 — Setup · 025:T001 |
| `PERF-ASSESS` | P1 · PM | BACKLOG | — | Reconcile evidence. Measure present navigation, memory and p95 against a reproducible fixture before deciding fixes |
| `PM-AI-001` | P1 · PM | BACKLOG | — | Routing precedence is clear in G4. Separate owner-ratified constitution wording alignment remains. |
| `PM-AI-002` | P1 · PM | BACKLOG | — | The protected CLAUDE adapter imports AGENTS. The repeated binding table is absent in both. Documentation scope only. |
| `PM-AI-003` | P1 · PM | BACKLOG | — | Unified policy exists (docs/delivery-pipeline.md, G4/G8 ratified 2026-12-25, tiers at lines 15-23 and review rules at 35-52) but trigger definitions for when new-station/full Spec Kit requirements a |
| `PM-ARCH-001` | P1 · PM | BACKLOG | — | Sales, POS and returns share transaction ownership. Concentration does not establish a runtime failure. |
| `PM-DOC-001` | P1 · PM | BACKLOG | — | Old conflicting login paragraphs are absent from the protected short entry points. Verify current split login instructions against a disposable environment. |
| `PM-FIN-001` | P1 · PM | BACKLOG | — | Boundary unchanged at 5db1a9a1: sales/route.ts derives idempotencyKey at :1027, reserves only when a key exists (:1303), and branches on !idempotencyKey at :1194; unkeyed ordinary sales have no rese |
| `PM-PERF-002` | P1 · PM | BACKLOG | — | Mitigation has evolved at 5db1a9a1: ci.yml documents the OOM history (default ~4GB OOMed 2026-12-13 PR #191 raised to 6144; 6144 OOMed at 191s on Draft PR #447) and now typechecks with NODE_OPTIONS |
| `PM-SEC-001` | P1 · PM | BACKLOG | — | Confirmed per-process design at 5db1a9a1: forgot-password-attempts.ts header states 'The counter lives in the memory of the process' with FORGOT_PASSWORD_LIMIT=3 per hour; a scaled deployment would |
| `PROV-ASSESS` | P1 · PM | BACKLOG | — | Reconcile evidence. Obtain enabled-provider inventory and exact callback to refund ledger traces before classification |
| `REQ-ATT-011-FR-001` | P1 · PM | BACKLOG | — | Resolve 011:FR-001, 011:FR-002, 011:FR-003, 011:FR-004, 011:FR-005, 011:FR-006 |
| `REQ-ATT-011-FR-007` | P1 · PM | BACKLOG | — | Resolve 011:FR-007, 011:FR-008, 011:FR-009, 011:FR-010, 011:FR-011, 011:FR-012 |
| `REQ-ATT-011-FR-013` | P1 · PM | BACKLOG | — | Resolve 011:FR-013, 011:FR-014, 011:FR-015, 011:FR-016, 011:FR-017, 011:FR-018 |
| `REQ-ATT-011-FR-019` | P1 · PM | BACKLOG | — | Resolve 011:FR-019, 011:FR-020, 011:FR-021, 011:FR-022, 011:FR-023, 011:FR-024 |
| `REQ-ATT-011-FR-025` | P1 · PM | BACKLOG | — | Resolve 011:FR-025, 011:FR-026, 011:FR-027, 011:FR-028, 011:FR-029, 011:FR-030 |
| `REQ-ATT-011-FR-031` | P1 · PM | BACKLOG | — | Resolve 011:FR-031, 011:FR-032, 011:FR-033, 011:FR-034, 011:FR-035, 011:FR-036 |
| `REQ-ATT-011-FR-037` | P1 · PM | BACKLOG | — | Resolve 011:FR-037, 011:FR-038, 011:FR-039, 011:FR-040, 011:FR-041, 011:FR-042 |
| `REQ-ATT-011-FR-043` | P1 · PM | BACKLOG | — | Resolve 011:FR-043, 011:FR-044, 011:FR-045, 011:FR-046, 011:FR-047, 011:FR-048 |
| `REQ-ATT-011-FR-049` | P1 · PM | BACKLOG | — | Resolve 011:FR-049, 011:FR-050, 011:FR-051, 011:FR-052, 011:FR-053, 011:FR-055 |
| `REQ-ATT-011-FR-056` | P1 · PM | BACKLOG | — | Resolve 011:FR-056, 011:FR-057, 011:FR-058, 011:FR-059, 011:FR-060, 011:FR-061 |
| `REQ-ATT-011-FR-062` | P1 · PM | BACKLOG | — | Resolve 011:FR-062, 011:FR-063, 011:FR-064, 011:FR-065, 011:FR-066, 011:FR-067 |
| `REQ-ATT-011-FR-068` | P1 · PM | BACKLOG | — | Resolve 011:FR-068, 011:SC-001, 011:SC-002, 011:SC-003, 011:SC-004, 011:SC-005 |
| `REQ-ATT-011-SC-006` | P1 · PM | BACKLOG | — | Resolve 011:SC-006, 011:SC-007, 011:SC-008, 011:SC-009, 011:SC-010, 011:SC-011 |
| `REQ-ATT-011-SC-012` | P1 · PM | BACKLOG | — | Resolve 011:SC-012, 011:SC-013, 011:SC-014, 011:SC-015, 011:SC-016, 011:SC-017 |
| `REQ-ATT-011-SC-018` | P1 · PM | BACKLOG | — | Resolve 011:SC-018, 011:SC-019 |
| `REQ-ATT-012-FR-001` | P1 · PM | BACKLOG | — | Resolve 012:FR-001, 012:FR-002, 012:FR-003, 012:FR-004, 012:FR-005, 012:FR-006 |
| `REQ-ATT-012-FR-007` | P1 · PM | BACKLOG | — | Resolve 012:FR-007, 012:FR-008, 012:FR-009, 012:FR-010, 012:FR-011, 012:FR-012 |
| `REQ-ATT-012-FR-013` | P1 · PM | BACKLOG | — | Resolve 012:FR-013, 012:FR-014, 012:FR-015, 012:FR-016, 012:FR-017, 012:FR-018 |
| `REQ-ATT-012-FR-019` | P1 · PM | BACKLOG | — | Resolve 012:FR-019, 012:FR-020, 012:FR-021, 012:FR-022, 012:FR-023, 012:FR-024 |
| `REQ-ATT-012-FR-025` | P1 · PM | BACKLOG | — | Resolve 012:FR-025, 012:FR-026, 012:FR-027, 012:FR-028, 012:FR-029, 012:FR-030 |
| `REQ-ATT-012-FR-031` | P1 · PM | BACKLOG | — | Resolve 012:FR-031, 012:FR-032, 012:FR-033, 012:FR-034, 012:FR-035, 012:FR-036 |
| `REQ-ATT-012-FR-037` | P1 · PM | BACKLOG | — | Resolve 012:FR-037, 012:FR-038, 012:FR-039, 012:FR-040, 012:FR-041, 012:FR-042 |
| `REQ-ATT-012-SC-001` | P1 · PM | BACKLOG | — | Resolve 012:SC-001, 012:SC-002, 012:SC-003, 012:SC-004, 012:SC-005, 012:SC-006 |
| `REQ-ATT-012-SC-007` | P1 · PM | BACKLOG | — | Resolve 012:SC-007, 012:SC-008, 012:SC-009, 012:SC-010 |
| `REQ-BATCH-026-FR-001` | P1 · PM | BACKLOG | — | Resolve 026:FR-001, 026:FR-002, 026:FR-003, 026:FR-004, 026:FR-005, 026:FR-006 |
| `REQ-BATCH-026-FR-007` | P1 · PM | BACKLOG | — | Resolve 026:FR-007, 026:FR-008, 026:FR-009, 026:FR-010, 026:FR-011, 026:FR-012 |
| `REQ-BATCH-026-FR-013` | P1 · PM | BACKLOG | — | Resolve 026:FR-013, 026:FR-014, 026:FR-015, 026:FR-016, 026:FR-017, 026:FR-018 |
| `REQ-BATCH-026-FR-019` | P1 · PM | BACKLOG | — | Resolve 026:FR-019, 026:FR-020, 026:FR-021, 026:FR-022, 026:FR-023, 026:FR-024 |
| `REQ-BATCH-026-FR-025` | P1 · PM | BACKLOG | — | Resolve 026:FR-025, 026:FR-026, 026:FR-027, 026:FR-028, 026:FR-029, 026:FR-030 |
| `REQ-BATCH-026-FR-031` | P1 · PM | BACKLOG | — | Resolve 026:FR-031, 026:FR-032, 026:FR-033, 026:FR-034, 026:FR-035, 026:FR-036 |
| `REQ-BATCH-026-FR-037` | P1 · PM | BACKLOG | — | Resolve 026:FR-037, 026:FR-038, 026:FR-039, 026:FR-040, 026:FR-041, 026:FR-042 |
| `REQ-BATCH-026-FR-043` | P1 · PM | BACKLOG | — | Resolve 026:FR-043, 026:FR-044, 026:FR-045, 026:FR-046, 026:FR-047, 026:FR-048 |
| `REQ-BATCH-026-FR-049` | P1 · PM | BACKLOG | — | Resolve 026:FR-049, 026:FR-050, 026:FR-051, 026:FR-052, 026:FR-053, 026:FR-054 |
| `REQ-BATCH-026-FR-055` | P1 · PM | BACKLOG | — | Resolve 026:FR-055, 026:SC-001, 026:SC-002, 026:SC-003, 026:SC-004, 026:SC-005 |
| `REQ-BATCH-026-SC-006` | P1 · PM | BACKLOG | — | Resolve 026:SC-006, 026:SC-007, 026:SC-008, 026:SC-009, 026:SC-010, 026:SC-011 |
| `REQ-BATCH-026-SC-012` | P1 · PM | BACKLOG | — | Resolve 026:SC-012, 026:SC-013, 026:SC-014, 026:SC-015 |
| `REQ-BOOK-015-FR-001` | P1 · PM | BACKLOG | — | Resolve 015:FR-001, 015:FR-002, 015:FR-003, 015:FR-004, 015:FR-005, 015:FR-006 |
| `REQ-BOOK-015-FR-008` | P1 · PM | BACKLOG | — | Resolve 015:FR-008, 015:FR-009, 015:FR-010, 015:FR-013, 015:FR-014, 015:SC-001 |
| `REQ-BOOK-015-SC-002` | P1 · PM | BACKLOG | — | Resolve 015:SC-002, 015:SC-003, 015:SC-004, 015:SC-005, 015:SC-006 |
| `REQ-BUY-018-FR-003` | P1 · PM | BACKLOG | — | Resolve 018:FR-003, 018:FR-022, 018:FR-024, 018:FR-026, 018:FR-027, 018:FR-031 |
| `REQ-BUY-018-FR-059` | P1 · PM | BACKLOG | — | Resolve 018:FR-059, 018:FR-062, 018:FR-063, 018:FR-064, 018:FR-076, 018:SC-001 |
| `REQ-BUY-018-SC-003` | P1 · PM | BACKLOG | — | Resolve 018:SC-003 |
| `REQ-CHECK-018-FR-035` | P1 · PM | BACKLOG | — | Resolve 018:FR-035, 018:FR-060, 018:FR-068, 018:SC-004, 018:SC-010 |
| `REQ-CREDIT-031-FR-002` | P1 · PM | BACKLOG | — | Resolve 031:FR-002, 031:FR-003 |
| `REQ-CREDIT-031-FR-006` | P1 · PM | BACKLOG | — | Resolve 031:FR-006, 031:FR-007, 031:FR-010, 031:FR-011, 031:FR-013, 031:FR-014 |
| `REQ-CREDIT-031-FR-016` | P1 · PM | BACKLOG | — | Resolve 031:FR-016, 031:FR-017, 031:FR-018, 031:FR-019, 031:FR-025, 031:SC-001 |
| `REQ-CREDIT-031-SC-002` | P1 · PM | BACKLOG | — | Resolve 031:SC-002, 031:SC-003, 031:SC-004 |
| `REQ-DEL-020-FR-001` | P1 · PM | BACKLOG | — | Resolve 020:FR-001, 020:FR-002, 020:FR-003, 020:FR-004, 020:FR-005, 020:FR-006 |
| `REQ-DEL-020-FR-007` | P1 · PM | BACKLOG | — | Resolve 020:FR-007, 020:FR-008, 020:FR-009, 020:FR-010, 020:FR-011, 020:FR-012 |
| `REQ-DEL-020-FR-013` | P1 · PM | BACKLOG | — | Resolve 020:FR-013, 020:FR-014, 020:FR-015, 020:FR-016, 020:FR-017, 020:FR-018 |
| `REQ-DEL-020-FR-019` | P1 · PM | BACKLOG | — | Resolve 020:FR-019, 020:FR-020, 020:FR-021, 020:FR-022, 020:FR-024, 020:FR-025 |
| `REQ-DEL-020-FR-023` | P1 · PM | BACKLOG | — | Resolve 020:FR-023, 020:FR-026, 020:FR-034 |
| `REQ-DEL-020-FR-027` | P1 · PM | BACKLOG | — | Resolve 020:FR-027, 020:FR-028, 020:FR-029, 020:FR-030, 020:FR-031, 020:FR-032 |
| `REQ-DEL-020-FR-033` | P1 · PM | BACKLOG | — | Resolve 020:FR-033, 020:FR-035, 020:FR-036, 020:FR-037, 020:FR-038, 020:FR-039 |
| `REQ-DEL-020-FR-040` | P1 · PM | BACKLOG | — | Resolve 020:FR-040, 020:FR-041, 020:SC-001, 020:SC-002, 020:SC-003, 020:SC-004 |
| `REQ-DEL-020-SC-005` | P1 · PM | BACKLOG | — | Resolve 020:SC-005, 020:SC-006, 020:SC-007, 020:SC-008, 020:SC-009, 020:SC-010 |
| `REQ-DEL-020-SC-011` | P1 · PM | BACKLOG | — | Resolve 020:SC-011, 020:SC-012, 020:SC-013, 020:SC-014, 020:SC-015, 020:SC-016 |
| `REQ-DEL-020-SC-017` | P1 · PM | BACKLOG | — | Resolve 020:SC-017 |
| `REQ-DEP-016-FR-001` | P1 · PM | BACKLOG | — | Resolve 016:FR-001, 016:FR-003, 016:FR-004, 016:FR-006, 016:FR-007, 016:FR-008 |
| `REQ-DEP-016-FR-015` | P1 · PM | BACKLOG | — | Resolve 016:FR-015, 016:FR-016, 016:FR-017, 016:FR-021, 016:FR-029, 016:SC-001 |
| `REQ-DEP-016-SC-002` | P1 · PM | BACKLOG | — | Resolve 016:SC-002, 016:SC-003, 016:SC-004, 016:SC-005, 016:SC-006, 016:SC-007 |
| `REQ-DEP-016-SC-008` | P1 · PM | BACKLOG | — | Resolve 016:SC-008, 016:SC-009 |
| `REQ-DISPLAY-021-FR-001` | P1 · PM | BACKLOG | — | Resolve 021:FR-001, 021:FR-003, 021:FR-004, 021:FR-005, 021:FR-006, 021:FR-007 |
| `REQ-DISPLAY-021-FR-013` | P1 · PM | BACKLOG | — | Resolve 021:FR-013, 021:FR-014, 021:FR-015, 021:FR-016, 021:FR-072, 021:FR-073 |
| `REQ-DISPLAY-021-FR-017` | P1 · PM | BACKLOG | — | Resolve 021:FR-017, 021:FR-018, 021:FR-019, 021:FR-020, 021:FR-021, 021:FR-022 |
| `REQ-DISPLAY-021-FR-023` | P1 · PM | BACKLOG | — | Resolve 021:FR-023, 021:FR-074, 021:FR-075, 021:FR-076, 021:FR-024, 021:FR-025 |
| `REQ-DISPLAY-021-FR-026` | P1 · PM | BACKLOG | — | Resolve 021:FR-026, 021:FR-027, 021:FR-028, 021:FR-029, 021:FR-030, 021:FR-031 |
| `REQ-DISPLAY-021-FR-032` | P1 · PM | BACKLOG | — | Resolve 021:FR-032, 021:FR-033, 021:FR-034, 021:FR-035, 021:FR-036, 021:FR-037 |
| `REQ-DISPLAY-021-FR-038` | P1 · PM | BACKLOG | — | Resolve 021:FR-038, 021:FR-077, 021:FR-078, 021:FR-079, 021:FR-080, 021:FR-081 |
| `REQ-DISPLAY-021-FR-044` | P1 · PM | BACKLOG | — | Resolve 021:FR-044, 021:FR-045, 021:FR-046, 021:FR-047, 021:FR-048, 021:FR-049 |
| `REQ-DISPLAY-021-FR-050` | P1 · PM | BACKLOG | — | Resolve 021:FR-050, 021:FR-083, 021:FR-084, 021:FR-051, 021:FR-052, 021:FR-053 |
| `REQ-DISPLAY-021-FR-054` | P1 · PM | BACKLOG | — | Resolve 021:FR-054, 021:FR-055, 021:FR-056, 021:FR-057, 021:FR-058, 021:FR-059 |
| `REQ-DISPLAY-021-FR-060` | P1 · PM | BACKLOG | — | Resolve 021:FR-060, 021:FR-061, 021:FR-085, 021:FR-062, 021:FR-063, 021:FR-064 |
| `REQ-DISPLAY-021-FR-065` | P1 · PM | BACKLOG | — | Resolve 021:FR-065, 021:FR-066, 021:FR-067, 021:FR-068, 021:FR-069, 021:FR-070 |
| `REQ-DISPLAY-021-FR-071` | P1 · PM | BACKLOG | — | Resolve 021:FR-071, 021:FR-008, 021:FR-009, 021:FR-010, 021:FR-011, 021:FR-012 |
| `REQ-DISPLAY-021-FR-082` | P1 · PM | BACKLOG | — | Resolve 021:FR-082, 021:FR-039, 021:FR-040, 021:FR-041, 021:FR-042, 021:FR-043 |
| `REQ-DISPLAY-021-FR-086` | P1 · PM | BACKLOG | — | Resolve 021:FR-086, 021:SC-001, 021:SC-002, 021:SC-003, 021:SC-004, 021:SC-005 |
| `REQ-DISPLAY-021-SC-006` | P1 · PM | BACKLOG | — | Resolve 021:SC-006, 021:SC-007, 021:SC-008, 021:SC-009, 021:SC-010, 021:SC-011 |
| `REQ-DISPLAY-021-SC-012` | P1 · PM | BACKLOG | — | Resolve 021:SC-012, 021:SC-013, 021:SC-014, 021:SC-015, 021:SC-016, 021:SC-017 |
| `REQ-DISPLAY-021-SC-018` | P1 · PM | BACKLOG | — | Resolve 021:SC-018 |
| `REQ-FEE-019-FR-001` | P1 · PM | BACKLOG | — | Resolve 019:FR-001, 019:FR-002 |
| `REQ-FEE-019-FR-003` | P1 · PM | BACKLOG | — | Resolve 019:FR-003, 019:FR-004, 019:FR-005, 019:FR-006, 019:FR-007, 019:FR-008 |
| `REQ-FEE-019-FR-009` | P1 · PM | BACKLOG | — | Resolve 019:FR-009, 019:FR-010, 019:FR-011, 019:FR-012, 019:FR-013, 019:FR-014 |
| `REQ-FEE-019-FR-015` | P1 · PM | BACKLOG | — | Resolve 019:FR-015, 019:FR-016, 019:FR-017, 019:FR-018, 019:FR-019, 019:FR-020 |
| `REQ-FEE-019-FR-021` | P1 · PM | BACKLOG | — | Resolve 019:FR-021, 019:FR-022, 019:FR-023, 019:FR-024, 019:FR-025, 019:FR-026 |
| `REQ-FEE-019-FR-027` | P1 · PM | BACKLOG | — | Resolve 019:FR-027, 019:FR-028, 019:FR-029, 019:FR-030, 019:FR-031, 019:FR-032 |
| `REQ-FEE-019-FR-033` | P1 · PM | BACKLOG | — | Resolve 019:FR-033, 019:FR-034, 019:FR-035, 019:FR-036, 019:FR-037, 019:FR-038 |
| `REQ-FEE-019-FR-039` | P1 · PM | BACKLOG | — | Resolve 019:FR-039, 019:FR-040, 019:FR-041, 019:FR-042, 019:FR-043, 019:FR-044 |
| `REQ-FEE-019-FR-045` | P1 · PM | BACKLOG | — | Resolve 019:FR-045, 019:FR-046, 019:FR-047, 019:FR-048, 019:FR-049, 019:FR-050 |
| `REQ-FEE-019-SC-001` | P1 · PM | BACKLOG | — | Resolve 019:SC-001, 019:SC-002, 019:SC-003, 019:SC-004, 019:SC-005, 019:SC-006 |
| `REQ-FEE-019-SC-007` | P1 · PM | BACKLOG | — | Resolve 019:SC-007, 019:SC-008, 019:SC-009, 019:SC-010, 019:SC-011, 019:SC-012 |
| `REQ-FEE-019-SC-013` | P1 · PM | BACKLOG | — | Resolve 019:SC-013 |
| `REQ-FIFO-028-FR-006` | P1 · PM | BACKLOG | — | Resolve 028:FR-006, 028:FR-007, 028:FR-008, 028:FR-009, 028:FR-010, 028:FR-011 |
| `REQ-FIFO-028-FR-012` | P1 · PM | BACKLOG | — | Resolve 028:FR-012, 028:FR-013, 028:FR-015, 028:FR-016, 028:FR-019, 028:FR-020 |
| `REQ-FIFO-028-FR-021` | P1 · PM | BACKLOG | — | Resolve 028:FR-021, 028:FR-022, 028:FR-024, 028:FR-025, 028:FR-030, 028:FR-032 |
| `REQ-FIFO-028-FR-033` | P1 · PM | BACKLOG | — | Resolve 028:FR-033, 028:FR-034, 028:FR-035, 028:FR-037, 028:FR-038, 028:FR-039 |
| `REQ-FIFO-028-FR-040` | P1 · PM | BACKLOG | — | Resolve 028:FR-040, 028:FR-041, 028:FR-043, 028:FR-047, 028:FR-056, 028:FR-057 |
| `REQ-FIFO-028-FR-058` | P1 · PM | BACKLOG | — | Resolve 028:FR-058, 028:FR-059, 028:FR-061, 028:FR-062, 028:FR-064, 028:FR-065 |
| `REQ-FIFO-028-FR-067` | P1 · PM | BACKLOG | — | Resolve 028:FR-067, 028:FR-068, 028:FR-071, 028:SC-001, 028:SC-002, 028:SC-003 |
| `REQ-FIFO-028-SC-004` | P1 · PM | BACKLOG | — | Resolve 028:SC-004, 028:SC-005, 028:SC-006, 028:SC-007, 028:SC-008, 028:SC-009 |
| `REQ-FIFO-028-SC-010` | P1 · PM | BACKLOG | — | Resolve 028:SC-010, 028:SC-011, 028:SC-012, 028:SC-013, 028:SC-014, 028:SC-015 |
| `REQ-FIFO-028-SC-016` | P1 · PM | BACKLOG | — | Resolve 028:SC-016, 028:SC-017, 028:SC-018, 028:SC-019, 028:SC-020, 028:SC-021 |
| `REQ-FIFO-028-SC-022` | P1 · PM | BACKLOG | — | Resolve 028:SC-022, 028:SC-023, 028:SC-024 |
| `REQ-HOLD-018-FR-014` | P1 · PM | BACKLOG | — | Resolve 018:FR-014, 018:FR-043, 018:FR-044, 018:FR-049, 018:SC-005 |
| `REQ-HR-010-FR-001` | P1 · PM | BACKLOG | — | Resolve 010:FR-001, 010:FR-002, 010:FR-003, 010:FR-004, 010:FR-005, 010:FR-006 |
| `REQ-HR-010-FR-007` | P1 · PM | BACKLOG | — | Resolve 010:FR-007, 010:FR-008, 010:FR-009, 010:FR-010, 010:FR-011, 010:FR-012 |
| `REQ-HR-010-FR-013` | P1 · PM | BACKLOG | — | Resolve 010:FR-013, 010:FR-014, 010:FR-015, 010:FR-016, 010:FR-017, 010:FR-018 |
| `REQ-HR-010-FR-019` | P1 · PM | BACKLOG | — | Resolve 010:FR-019, 010:FR-020, 010:FR-021, 010:FR-022, 010:FR-023, 010:FR-024 |
| `REQ-HR-010-FR-025` | P1 · PM | BACKLOG | — | Resolve 010:FR-025, 010:FR-027, 010:FR-028, 010:FR-030, 010:FR-033, 010:FR-034 |
| `REQ-HR-010-FR-026` | P1 · PM | BACKLOG | — | Resolve 010:FR-026, 010:FR-029 |
| `REQ-HR-010-FR-031` | P1 · PM | BACKLOG | — | Resolve 010:FR-031, 010:FR-032, 010:FR-047 |
| `REQ-HR-010-FR-035` | P1 · PM | BACKLOG | — | Resolve 010:FR-035, 010:FR-036, 010:FR-037, 010:FR-038, 010:FR-039, 010:FR-040 |
| `REQ-HR-010-FR-041` | P1 · PM | BACKLOG | — | Resolve 010:FR-041, 010:FR-042, 010:FR-043, 010:FR-044, 010:FR-045, 010:FR-046 |
| `REQ-HR-010-FR-048` | P1 · PM | BACKLOG | — | Resolve 010:FR-048, 010:FR-049, 010:FR-050, 010:FR-051, 010:FR-052, 010:FR-053 |
| `REQ-HR-010-FR-054` | P1 · PM | BACKLOG | — | Resolve 010:FR-054, 010:FR-055, 010:FR-056, 010:FR-057, 010:FR-058, 010:FR-059 |
| `REQ-HR-010-FR-060` | P1 · PM | BACKLOG | — | Resolve 010:FR-060, 010:FR-061, 010:FR-062, 010:SC-001, 010:SC-002, 010:SC-003 |
| `REQ-HR-010-SC-004` | P1 · PM | BACKLOG | — | Resolve 010:SC-004, 010:SC-005, 010:SC-006, 010:SC-007, 010:SC-008, 010:SC-009 |
| `REQ-HR-010-SC-010` | P1 · PM | BACKLOG | — | Resolve 010:SC-010, 010:SC-011 |
| `REQ-ID-005-FR-001` | P1 · PM | BACKLOG | — | Resolve 005:FR-001, 005:FR-002, 005:FR-003, 005:FR-004, 005:FR-005, 005:FR-006 |
| `REQ-ID-005-FR-007` | P1 · PM | BACKLOG | — | Resolve 005:FR-007, 005:FR-008, 005:FR-013, 005:FR-014 |
| `REQ-ID-005-FR-009` | P1 · PM | BACKLOG | — | Resolve 005:FR-009, 005:FR-010, 005:FR-011, 005:FR-012, 005:SC-001, 005:SC-002 |
| `REQ-ID-005-SC-003` | P1 · PM | BACKLOG | — | Resolve 005:SC-003, 005:SC-004, 005:SC-005, 005:SC-006, 005:SC-007 |
| `REQ-KDS-004-FR-002` | P1 · PM | BACKLOG | — | Resolve 004:FR-002, 004:FR-003, 004:FR-004, 004:FR-005, 004:FR-006, 004:FR-007 |
| `REQ-KDS-004-FR-008` | P1 · PM | BACKLOG | — | Resolve 004:FR-008, 004:FR-009, 004:FR-010, 004:FR-011, 004:FR-012, 004:FR-013 |
| `REQ-KDS-004-FR-014` | P1 · PM | BACKLOG | — | Resolve 004:FR-014, 004:FR-016, 004:FR-017, 004:FR-018, 004:FR-019, 004:FR-020 |
| `REQ-KDS-004-FR-021` | P1 · PM | BACKLOG | — | Resolve 004:FR-021, 004:FR-022, 004:FR-023, 004:FR-024, 004:FR-025, 004:SC-002 |
| `REQ-KDS-004-SC-003` | P1 · PM | BACKLOG | — | Resolve 004:SC-003, 004:SC-004, 004:SC-005, 004:SC-006, 004:SC-007, 004:SC-008 |
| `REQ-KDS-004-SC-009` | P1 · PM | BACKLOG | — | Resolve 004:SC-009, 004:SC-010 |
| `REQ-LANG-i18n-2-7-formatting-FR-008` | P1 · PM | BACKLOG | — | Resolve i18n-2-7-formatting:FR-008, i18n-2-7-formatting:FR-009, i18n-2-7-formatting:FR-010, i18n-2-7-formatting:FR-011, i18n-2-7-formatting:FR-016, i18n-2-7-formatting:FR-017 |
| `REQ-LANG-i18n-2-7-formatting-FR-018` | P1 · PM | BACKLOG | — | Resolve i18n-2-7-formatting:FR-018, i18n-2-7-formatting:SC-001, i18n-2-7-formatting:SC-002, i18n-2-7-formatting:SC-003, i18n-2-7-formatting:SC-004, i18n-2-7-formatting:SC-005 |
| `REQ-LANG-i18n-2-7-formatting-SC-006` | P1 · PM | BACKLOG | — | Resolve i18n-2-7-formatting:SC-006, i18n-2-7-formatting:SC-007, i18n-2-7-formatting:SC-008, i18n-2-7-formatting:SC-009, i18n-2-7-formatting:SC-010, i18n-2-7-formatting:SC-011 |
| `REQ-LEAVE-013-FR-001` | P1 · PM | BACKLOG | — | Resolve 013:FR-001, 013:FR-002, 013:FR-003, 013:FR-004, 013:FR-005, 013:FR-006 |
| `REQ-LEAVE-013-FR-007` | P1 · PM | BACKLOG | — | Resolve 013:FR-007, 013:FR-008, 013:FR-009, 013:FR-010, 013:FR-011, 013:FR-012 |
| `REQ-LEAVE-013-FR-013` | P1 · PM | BACKLOG | — | Resolve 013:FR-013, 013:FR-014, 013:FR-015, 013:FR-016, 013:FR-017, 013:FR-018 |
| `REQ-LEAVE-013-FR-019` | P1 · PM | BACKLOG | — | Resolve 013:FR-019, 013:FR-020, 013:FR-021, 013:FR-022, 013:FR-023, 013:FR-024 |
| `REQ-LEAVE-013-FR-025` | P1 · PM | BACKLOG | — | Resolve 013:FR-025, 013:FR-026, 013:FR-027, 013:FR-028, 013:FR-029, 013:FR-030 |
| `REQ-LEAVE-013-FR-031` | P1 · PM | BACKLOG | — | Resolve 013:FR-031, 013:FR-032, 013:FR-033, 013:FR-034, 013:FR-035, 013:FR-036 |
| `REQ-LEAVE-013-FR-037` | P1 · PM | BACKLOG | — | Resolve 013:FR-037, 013:FR-038, 013:FR-039, 013:FR-040, 013:FR-041, 013:FR-042 |
| `REQ-LEAVE-013-FR-043` | P1 · PM | BACKLOG | — | Resolve 013:FR-043, 013:FR-044, 013:FR-045, 013:FR-046, 013:SC-001, 013:SC-002 |
| `REQ-LEAVE-013-SC-003` | P1 · PM | BACKLOG | — | Resolve 013:SC-003, 013:SC-004, 013:SC-005, 013:SC-006, 013:SC-007, 013:SC-008 |
| `REQ-LEAVE-013-SC-009` | P1 · PM | BACKLOG | — | Resolve 013:SC-009, 013:SC-010 |
| `REQ-LEDGER-025-FR-003` | P1 · PM | BACKLOG | — | Resolve 025:FR-003, 025:FR-005, 025:FR-006, 025:FR-007, 025:FR-008, 025:FR-009 |
| `REQ-LEDGER-025-FR-010` | P1 · PM | BACKLOG | — | Resolve 025:FR-010, 025:FR-011, 025:FR-012, 025:FR-013, 025:FR-014, 025:FR-015 |
| `REQ-LEDGER-025-FR-016` | P1 · PM | BACKLOG | — | Resolve 025:FR-016, 025:FR-017, 025:FR-018, 025:FR-019, 025:FR-020, 025:FR-021 |
| `REQ-LEDGER-025-FR-022` | P1 · PM | BACKLOG | — | Resolve 025:FR-022, 025:FR-023, 025:FR-024, 025:FR-025, 025:FR-026, 025:FR-027 |
| `REQ-LEDGER-025-FR-028` | P1 · PM | BACKLOG | — | Resolve 025:FR-028, 025:FR-029, 025:FR-030, 025:FR-031, 025:FR-032, 025:FR-033 |
| `REQ-LEDGER-025-FR-034` | P1 · PM | BACKLOG | — | Resolve 025:FR-034, 025:FR-035, 025:FR-036, 025:FR-037, 025:FR-038, 025:FR-039 |
| `REQ-LEDGER-025-FR-040` | P1 · PM | BACKLOG | — | Resolve 025:FR-040, 025:FR-041, 025:FR-042, 025:FR-043, 025:FR-044, 025:FR-045 |
| `REQ-LEDGER-025-FR-046` | P1 · PM | BACKLOG | — | Resolve 025:FR-046, 025:FR-047, 025:FR-048, 025:FR-049, 025:FR-050, 025:FR-051 |
| `REQ-LEDGER-025-FR-052` | P1 · PM | BACKLOG | — | Resolve 025:FR-052, 025:FR-053, 025:FR-054, 025:FR-055, 025:FR-056, 025:FR-057 |
| `REQ-LEDGER-025-FR-058` | P1 · PM | BACKLOG | — | Resolve 025:FR-058, 025:FR-059, 025:FR-060, 025:FR-061, 025:FR-062, 025:FR-063 |
| `REQ-LEDGER-025-FR-064` | P1 · PM | BACKLOG | — | Resolve 025:FR-064, 025:FR-065, 025:FR-066, 025:FR-067, 025:FR-068, 025:FR-069 |
| `REQ-LEDGER-025-FR-070` | P1 · PM | BACKLOG | — | Resolve 025:FR-070, 025:FR-071, 025:FR-072, 025:FR-073, 025:FR-074, 025:FR-075 |
| `REQ-LEDGER-025-FR-076` | P1 · PM | BACKLOG | — | Resolve 025:FR-076, 025:FR-077, 025:FR-078, 025:FR-079, 025:FR-080, 025:FR-081 |
| `REQ-LEDGER-025-FR-082` | P1 · PM | BACKLOG | — | Resolve 025:FR-082, 025:SC-001, 025:SC-002, 025:SC-003, 025:SC-004, 025:SC-005 |
| `REQ-LEDGER-025-SC-006` | P1 · PM | BACKLOG | — | Resolve 025:SC-006, 025:SC-007, 025:SC-008, 025:SC-009, 025:SC-010, 025:SC-011 |
| `REQ-LEDGER-025-SC-012` | P1 · PM | BACKLOG | — | Resolve 025:SC-012, 025:SC-013, 025:SC-014, 025:SC-015, 025:SC-016, 025:SC-017 |
| `REQ-LEDGER-025-SC-018` | P1 · PM | BACKLOG | — | Resolve 025:SC-018, 025:SC-019, 025:SC-020, 025:SC-021 |
| `REQ-LOY-014-R2` | P1 · PM | BACKLOG | — | Resolve 014:R2 |
| `REQ-MONEY-money-3dp-FR-001` | P1 · PM | BACKLOG | — | Resolve money-3dp:FR-001, money-3dp:FR-002, money-3dp:FR-003, money-3dp:FR-004, money-3dp:FR-005, money-3dp:FR-007 |
| `REQ-MONEY-money-3dp-FR-006` | P1 · PM | BACKLOG | — | Resolve money-3dp:FR-006 |
| `REQ-MONEY-money-3dp-FR-008` | P1 · PM | BACKLOG | — | Resolve money-3dp:FR-008, money-3dp:FR-009, money-3dp:FR-010, money-3dp:FR-011, money-3dp:FR-012, money-3dp:FR-013 |
| `REQ-MONEY-money-3dp-FR-014` | P1 · PM | BACKLOG | — | Resolve money-3dp:FR-014, money-3dp:FR-015, money-3dp:FR-016, money-3dp:FR-017, money-3dp:FR-018, money-3dp:FR-019 |
| `REQ-MONEY-money-3dp-FR-020` | P1 · PM | BACKLOG | — | Resolve money-3dp:FR-020, money-3dp:FR-021, money-3dp:FR-022, money-3dp:SC-001, money-3dp:SC-002, money-3dp:SC-003 |
| `REQ-MONEY-money-3dp-SC-004` | P1 · PM | BACKLOG | — | Resolve money-3dp:SC-004, money-3dp:SC-005, money-3dp:SC-006, money-3dp:SC-007, money-3dp:SC-008, money-3dp:SC-009 |
| `REQ-OFF-006-FR-013` | P1 · PM | BACKLOG | — | Resolve 006:FR-013, 006:FR-015, 006:FR-041, 006:FR-043, 006:FR-052, 006:FR-109 |
| `REQ-OFF-006-SC-001` | P1 · PM | BACKLOG | — | Resolve 006:SC-001, 006:SC-002, 006:SC-003, 006:SC-004, 006:SC-005, 006:SC-006 |
| `REQ-OFF-006-SC-007` | P1 · PM | BACKLOG | — | Resolve 006:SC-007, 006:SC-008, 006:SC-009, 006:SC-010, 006:SC-011, 006:SC-012 |
| `REQ-OFF-006-SC-013` | P1 · PM | BACKLOG | — | Resolve 006:SC-013, 006:SC-014, 006:SC-015, 006:SC-016, 006:SC-017, 006:SC-018 |
| `REQ-PAY-017-FR-A1` | P1 · PM | BACKLOG | — | Resolve 017:FR-A1, 017:FR-A2, 017:FR-A3, 017:FR-B1, 017:FR-B2, 017:FR-B4 |
| `REQ-PAY-017-FR-A4` | P1 · PM | BACKLOG | — | Resolve 017:FR-A4, 017:FR-A5, 017:FR-A6 |
| `REQ-PAY-017-FR-B3` | P1 · PM | BACKLOG | — | Resolve 017:FR-B3, 017:FR-C1, 017:FR-C2, 017:FR-C3, 017:FR-D1, 017:FR-D2 |
| `REQ-PAY-017-FR-D3` | P1 · PM | BACKLOG | — | Resolve 017:FR-D3, 017:FR-D4, 017:FR-D5, 017:FR-D6, 017:FR-D7, 017:FR-D8 |
| `REQ-PAY-017-FR-E1` | P1 · PM | BACKLOG | — | Resolve 017:FR-E1, 017:FR-E2, 017:FR-E3 |
| `REQ-PAYROLL-032-FR-001` | P1 · PM | BACKLOG | — | Resolve 032:FR-001, 032:FR-002, 032:FR-003, 032:FR-004, 032:FR-005, 032:FR-006 |
| `REQ-PAYROLL-032-FR-007` | P1 · PM | BACKLOG | — | Resolve 032:FR-007, 032:FR-008, 032:FR-009, 032:FR-010, 032:FR-011, 032:FR-012 |
| `REQ-PAYROLL-032-FR-013` | P1 · PM | BACKLOG | — | Resolve 032:FR-013, 032:FR-014, 032:SC-001, 032:SC-002, 032:SC-003, 032:SC-004 |
| `REQ-PAYROLL-032-SC-005` | P1 · PM | BACKLOG | — | Resolve 032:SC-005 |
| `REQ-PLAT-023-FR-007` | P1 · PM | BACKLOG | — | Resolve 023:FR-007, 023:FR-008, 023:FR-009, 023:FR-012, 023:FR-014, 023:FR-015 |
| `REQ-PLAT-023-FR-016` | P1 · PM | BACKLOG | — | Resolve 023:FR-016, 023:FR-018, 023:FR-020, 023:FR-022, 023:FR-024, 023:FR-026 |
| `REQ-PLAT-023-FR-028` | P1 · PM | BACKLOG | — | Resolve 023:FR-028, 023:FR-030, 023:FR-031, 023:FR-033, 023:FR-036, 023:FR-037 |
| `REQ-PLAT-023-FR-038` | P1 · PM | BACKLOG | — | Resolve 023:FR-038, 023:FR-039, 023:FR-042, 023:FR-048, 023:FR-050, 023:FR-052 |
| `REQ-PLAT-023-FR-053` | P1 · PM | BACKLOG | — | Resolve 023:FR-053, 023:FR-054, 023:FR-055, 023:FR-056, 023:FR-057, 023:FR-058 |
| `REQ-PLAT-023-FR-059` | P1 · PM | BACKLOG | — | Resolve 023:FR-059, 023:FR-060, 023:FR-061, 023:FR-062, 023:FR-063, 023:FR-064 |
| `REQ-PLAT-023-FR-066` | P1 · PM | BACKLOG | — | Resolve 023:FR-066, 023:FR-067, 023:FR-068, 023:FR-069, 023:FR-071, 023:FR-073 |
| `REQ-PLAT-023-FR-074` | P1 · PM | BACKLOG | — | Resolve 023:FR-074, 023:FR-075, 023:FR-077, 023:FR-079, 023:FR-080, 023:FR-081 |
| `REQ-PLAT-023-FR-082` | P1 · PM | BACKLOG | — | Resolve 023:FR-082, 023:FR-083, 023:FR-085, 023:FR-088, 023:FR-089, 023:FR-090 |
| `REQ-PLAT-023-FR-091` | P1 · PM | BACKLOG | — | Resolve 023:FR-091, 023:FR-092, 023:FR-094, 023:FR-095, 023:FR-096, 023:FR-100 |
| `REQ-PLAT-023-FR-102` | P1 · PM | BACKLOG | — | Resolve 023:FR-102, 023:FR-103, 023:FR-104, 023:FR-105, 023:FR-106, 023:FR-108 |
| `REQ-PLAT-023-FR-110` | P1 · PM | BACKLOG | — | Resolve 023:FR-110, 023:FR-111, 023:FR-112, 023:FR-113, 023:FR-114, 023:FR-115 |
| `REQ-PLAT-023-SC-001` | P1 · PM | BACKLOG | — | Resolve 023:SC-001, 023:SC-002, 023:SC-003, 023:SC-004, 023:SC-005, 023:SC-006 |
| `REQ-PLAT-023-SC-007` | P1 · PM | BACKLOG | — | Resolve 023:SC-007, 023:SC-008, 023:SC-009, 023:SC-010, 023:SC-011, 023:SC-012 |
| `REQ-POS-008-FR-001` | P1 · PM | BACKLOG | — | Resolve 008:FR-001, 008:FR-002, 008:FR-003, 008:FR-004, 008:FR-005, 008:FR-006 |
| `REQ-POS-008-FR-007` | P1 · PM | BACKLOG | — | Resolve 008:FR-007, 008:FR-008, 008:FR-009, 008:FR-010, 008:FR-011, 008:FR-012 |
| `REQ-POS-008-FR-013` | P1 · PM | BACKLOG | — | Resolve 008:FR-013, 008:FR-014, 008:SC-001, 008:SC-002, 008:SC-003, 008:SC-004 |
| `REQ-POS-008-SC-005` | P1 · PM | BACKLOG | — | Resolve 008:SC-005, 008:SC-006 |
| `REQ-PRINT-004-SC-001` | P1 · PM | BACKLOG | — | Resolve 004:SC-001 |
| `REQ-PROD-029-FR-004` | P1 · PM | BACKLOG | — | Resolve 029:FR-004 |
| `REQ-PROD-029-FR-006` | P1 · PM | BACKLOG | — | Resolve 029:FR-006, 029:FR-007, 029:FR-010, 029:FR-013, 029:FR-017, 029:FR-018 |
| `REQ-PROD-029-FR-020` | P1 · PM | BACKLOG | — | Resolve 029:FR-020, 029:FR-021, 029:FR-022, 029:SC-001, 029:SC-002, 029:SC-003 |
| `REQ-PROD-029-SC-004` | P1 · PM | BACKLOG | — | Resolve 029:SC-004, 029:SC-005, 029:SC-006 |
| `REQ-QR-024-FR-003` | P1 · PM | BACKLOG | — | Resolve 024:FR-003, 024:FR-007, 024:FR-011, 024:FR-012, 024:FR-013, 024:FR-014 |
| `REQ-QR-024-FR-016` | P1 · PM | BACKLOG | — | Resolve 024:FR-016, 024:FR-017, 024:FR-018, 024:FR-019, 024:FR-020, 024:FR-021 |
| `REQ-QR-024-FR-022` | P1 · PM | BACKLOG | — | Resolve 024:FR-022, 024:FR-024, 024:FR-025, 024:FR-026, 024:FR-028, 024:FR-030 |
| `REQ-QR-024-FR-031` | P1 · PM | BACKLOG | — | Resolve 024:FR-031, 024:FR-032, 024:FR-033, 024:FR-034, 024:FR-036, 024:FR-037 |
| `REQ-QR-024-FR-038` | P1 · PM | BACKLOG | — | Resolve 024:FR-038, 024:FR-039, 024:FR-040, 024:FR-041, 024:FR-042, 024:FR-043 |
| `REQ-QR-024-FR-044` | P1 · PM | BACKLOG | — | Resolve 024:FR-044, 024:FR-045, 024:FR-046, 024:FR-047, 024:FR-048, 024:FR-052 |
| `REQ-QR-024-FR-053` | P1 · PM | BACKLOG | — | Resolve 024:FR-053, 024:FR-054, 024:FR-055, 024:FR-056, 024:FR-057, 024:FR-058 |
| `REQ-QR-024-FR-059` | P1 · PM | BACKLOG | — | Resolve 024:FR-059, 024:FR-060, 024:FR-061, 024:FR-062, 024:FR-063, 024:FR-064 |
| `REQ-QR-024-FR-065` | P1 · PM | BACKLOG | — | Resolve 024:FR-065, 024:FR-066, 024:FR-067, 024:FR-069, 024:FR-070, 024:FR-071 |
| `REQ-QR-024-FR-072` | P1 · PM | BACKLOG | — | Resolve 024:FR-072, 024:FR-073, 024:FR-074, 024:FR-076, 024:FR-077, 024:FR-078 |
| `REQ-QR-024-FR-079` | P1 · PM | BACKLOG | — | Resolve 024:FR-079, 024:FR-080, 024:FR-081, 024:FR-082, 024:FR-085, 024:FR-086 |
| `REQ-QR-024-FR-087` | P1 · PM | BACKLOG | — | Resolve 024:FR-087, 024:FR-088, 024:FR-089, 024:FR-090, 024:FR-091, 024:FR-092 |
| `REQ-QR-024-FR-093` | P1 · PM | BACKLOG | — | Resolve 024:FR-093, 024:FR-094, 024:FR-095, 024:FR-096, 024:FR-097, 024:FR-098 |
| `REQ-QR-024-FR-100` | P1 · PM | BACKLOG | — | Resolve 024:FR-100, 024:FR-101, 024:FR-102, 024:FR-103, 024:FR-105, 024:FR-106 |
| `REQ-QR-024-FR-107` | P1 · PM | BACKLOG | — | Resolve 024:FR-107, 024:FR-108, 024:FR-109, 024:FR-111, 024:FR-112, 024:FR-113 |
| `REQ-QR-024-FR-114` | P1 · PM | BACKLOG | — | Resolve 024:FR-114, 024:SC-001, 024:SC-002, 024:SC-003, 024:SC-004, 024:SC-005 |
| `REQ-QR-024-SC-006` | P1 · PM | BACKLOG | — | Resolve 024:SC-006, 024:SC-007, 024:SC-008, 024:SC-009, 024:SC-010, 024:SC-011 |
| `REQ-QR-024-SC-012` | P1 · PM | BACKLOG | — | Resolve 024:SC-012, 024:SC-013 |
| `REQ-REPORT-018-FR-042` | P1 · PM | BACKLOG | — | Resolve 018:FR-042, 018:FR-108, 018:FR-109 |
| `REQ-REST-002-FR-005` | P1 · PM | BACKLOG | — | Resolve 002:FR-005, 002:FR-023, 002:FR-024, 002:FR-029, 002:FR-046, 002:FR-047 |
| `REQ-REST-002-FR-056` | P1 · PM | BACKLOG | — | Resolve 002:FR-056, 002:FR-059, 002:FR-060, 002:SC-001, 002:SC-002, 002:SC-003 |
| `REQ-REST-002-SC-004` | P1 · PM | BACKLOG | — | Resolve 002:SC-004, 002:SC-005, 002:SC-006, 002:SC-007, 002:SC-008, 002:SC-009 |
| `REQ-REST-002-SC-010` | P1 · PM | BACKLOG | — | Resolve 002:SC-010, 002:SC-011, 002:SC-012, 002:SC-013, 002:SC-014 |
| `REQ-RESTQA-034-FR-002` | P1 · PM | BACKLOG | — | Resolve 034:FR-002, 034:FR-004, 034:FR-005, 034:FR-006, 034:FR-007, 034:FR-008 |
| `REQ-RESTQA-034-FR-009` | P1 · PM | BACKLOG | — | Resolve 034:FR-009, 034:FR-010, 034:FR-011, 034:FR-012, 034:FR-013, 034:FR-014 |
| `REQ-RESTQA-034-FR-018` | P1 · PM | BACKLOG | — | Resolve 034:FR-018, 034:FR-019, 034:FR-020, 034:FR-022, 034:FR-029, 034:FR-031 |
| `REQ-RESTQA-034-FR-032` | P1 · PM | BACKLOG | — | Resolve 034:FR-032, 034:FR-034, 034:FR-036, 034:FR-037, 034:FR-038, 034:FR-039 |
| `REQ-RESTQA-034-SC-001` | P1 · PM | BACKLOG | — | Resolve 034:SC-001, 034:SC-002, 034:SC-003, 034:SC-004, 034:SC-005, 034:SC-006 |
| `REQ-RESTQA-034-SC-007` | P1 · PM | BACKLOG | — | Resolve 034:SC-007, 034:SC-008, 034:SC-009, 034:SC-010, 034:SC-011, 034:SC-012 |
| `REQ-RESTQA-034-SC-013` | P1 · PM | BACKLOG | — | Resolve 034:SC-013, 034:SC-014, 034:SC-015, 034:SC-016, 034:SC-017, 034:SC-018 |
| `REQ-RET-014-R1` | P1 · PM | BACKLOG | — | Resolve 014:R1, 014:R3 |
| `REQ-REV-018-FR-029` | P1 · PM | BACKLOG | — | Resolve 018:FR-029, 018:FR-047, 018:FR-050, 018:FR-051, 018:FR-052, 018:FR-053 |
| `REQ-REV-018-FR-055` | P1 · PM | BACKLOG | — | Resolve 018:FR-055, 018:FR-056, 018:FR-057, 018:SC-006, 018:SC-007, 018:SC-014 |
| `REQ-SALON-003-FR-001` | P1 · PM | BACKLOG | — | Resolve 003:FR-001, 003:FR-002, 003:FR-003, 003:FR-004, 003:FR-005, 003:FR-006 |
| `REQ-SALON-003-FR-007` | P1 · PM | BACKLOG | — | Resolve 003:FR-007, 003:FR-008, 003:FR-009, 003:FR-010, 003:FR-011, 003:FR-012 |
| `REQ-SALON-003-FR-013` | P1 · PM | BACKLOG | — | Resolve 003:FR-013, 003:FR-014, 003:FR-015, 003:FR-016, 003:FR-017, 003:FR-018 |
| `REQ-SALON-003-FR-019` | P1 · PM | BACKLOG | — | Resolve 003:FR-019, 003:FR-020, 003:FR-021, 003:FR-022, 003:FR-023, 003:FR-024 |
| `REQ-SALON-003-FR-025` | P1 · PM | BACKLOG | — | Resolve 003:FR-025, 003:FR-026, 003:FR-027, 003:FR-028, 003:FR-029, 003:FR-030 |
| `REQ-SALON-003-FR-031` | P1 · PM | BACKLOG | — | Resolve 003:FR-031, 003:FR-032, 003:FR-033, 003:FR-034, 003:FR-035, 003:FR-036 |
| `REQ-SALON-003-FR-037` | P1 · PM | BACKLOG | — | Resolve 003:FR-037, 003:FR-038, 003:FR-039, 003:FR-040, 003:FR-041, 003:FR-042 |
| `REQ-SALON-003-FR-043` | P1 · PM | BACKLOG | — | Resolve 003:FR-043, 003:FR-044, 003:FR-045, 003:FR-046, 003:FR-047, 003:SC-001 |
| `REQ-SALON-003-SC-002` | P1 · PM | BACKLOG | — | Resolve 003:SC-002, 003:SC-003, 003:SC-004, 003:SC-005, 003:SC-006, 003:SC-007 |
| `REQ-SALON-003-SC-008` | P1 · PM | BACKLOG | — | Resolve 003:SC-008, 003:SC-009, 003:SC-010, 003:SC-011, 003:SC-012 |
| `REQ-SALQA-033-FR-005` | P1 · PM | BACKLOG | — | Resolve 033:FR-005, 033:FR-006, 033:FR-007, 033:FR-008, 033:FR-009, 033:FR-010 |
| `REQ-SALQA-033-FR-011` | P1 · PM | BACKLOG | — | Resolve 033:FR-011, 033:FR-012, 033:FR-013, 033:FR-014, 033:FR-016, 033:FR-017 |
| `REQ-SALQA-033-FR-018` | P1 · PM | BACKLOG | — | Resolve 033:FR-018, 033:FR-020, 033:FR-023, 033:SC-001, 033:SC-002, 033:SC-003 |
| `REQ-SALQA-033-SC-004` | P1 · PM | BACKLOG | — | Resolve 033:SC-004, 033:SC-005, 033:SC-006, 033:SC-007, 033:SC-008, 033:SC-009 |
| `REQ-SALQA-033-SC-010` | P1 · PM | BACKLOG | — | Resolve 033:SC-010, 033:SC-011, 033:SC-012 |
| `REQ-SEC-007-FR-001` | P1 · PM | BACKLOG | — | Resolve 007:FR-001, 007:FR-002, 007:FR-003, 007:FR-004, 007:FR-005, 007:FR-006 |
| `REQ-SEC-007-FR-007` | P1 · PM | BACKLOG | — | Resolve 007:FR-007, 007:FR-008, 007:FR-009, 007:FR-010, 007:FR-011, 007:FR-012 |
| `REQ-SEC-007-FR-013` | P1 · PM | BACKLOG | — | Resolve 007:FR-013, 007:FR-014, 007:FR-015, 007:FR-016, 007:FR-017, 007:FR-018 |
| `REQ-SEC-007-FR-019` | P1 · PM | BACKLOG | — | Resolve 007:FR-019, 007:FR-020, 007:FR-021, 007:FR-022, 007:FR-023, 007:FR-024 |
| `REQ-SEC-007-FR-025` | P1 · PM | BACKLOG | — | Resolve 007:FR-025, 007:FR-026, 007:FR-027, 007:FR-028, 007:FR-029, 007:FR-030 |
| `REQ-SEC-007-FR-031` | P1 · PM | BACKLOG | — | Resolve 007:FR-031, 007:SC-001, 007:SC-002, 007:SC-003, 007:SC-004, 007:SC-005 |
| `REQ-SEC-007-SC-006` | P1 · PM | BACKLOG | — | Resolve 007:SC-006, 007:SC-007, 007:SC-008, 007:SC-009, 007:SC-010, 007:SC-011 |
| `REQ-SPLIT-009-FR-014` | P1 · PM | BACKLOG | — | Resolve 009:FR-014, 009:FR-017, 009:FR-019, 009:FR-049, 009:FR-052, 009:FR-053 |
| `REQ-SPLIT-009-FR-065` | P1 · PM | BACKLOG | — | Resolve 009:FR-065, 009:FR-069, 009:FR-072, 009:SC-001, 009:SC-002, 009:SC-003 |
| `REQ-SPLIT-009-SC-004` | P1 · PM | BACKLOG | — | Resolve 009:SC-004, 009:SC-005, 009:SC-006, 009:SC-007, 009:SC-008, 009:SC-009 |
| `REQ-SPLIT-009-SC-010` | P1 · PM | BACKLOG | — | Resolve 009:SC-010, 009:SC-011, 009:SC-012, 009:SC-013, 009:SC-014, 009:SC-015 |
| `REQ-STATION-022-FR-001` | P1 · PM | BACKLOG | — | Resolve 022:FR-001, 022:FR-005, 022:FR-006, 022:FR-007, 022:FR-008, 022:FR-009 |
| `REQ-STATION-022-FR-010` | P1 · PM | BACKLOG | — | Resolve 022:FR-010, 022:FR-011, 022:FR-012, 022:FR-013, 022:FR-014, 022:FR-015 |
| `REQ-STATION-022-FR-016` | P1 · PM | BACKLOG | — | Resolve 022:FR-016, 022:FR-017, 022:FR-018, 022:FR-019, 022:FR-020, 022:FR-021 |
| `REQ-STATION-022-FR-022` | P1 · PM | BACKLOG | — | Resolve 022:FR-022, 022:FR-023, 022:FR-024, 022:FR-025, 022:FR-026, 022:FR-027 |
| `REQ-STATION-022-FR-028` | P1 · PM | BACKLOG | — | Resolve 022:FR-028, 022:FR-029, 022:FR-030, 022:FR-031, 022:FR-032, 022:FR-033 |
| `REQ-STATION-022-FR-034` | P1 · PM | BACKLOG | — | Resolve 022:FR-034, 022:FR-035, 022:FR-036, 022:FR-037, 022:FR-038, 022:FR-039 |
| `REQ-STATION-022-FR-040` | P1 · PM | BACKLOG | — | Resolve 022:FR-040, 022:FR-041, 022:FR-042, 022:FR-043, 022:FR-044, 022:FR-045 |
| `REQ-STATION-022-FR-046` | P1 · PM | BACKLOG | — | Resolve 022:FR-046, 022:FR-047, 022:FR-048, 022:FR-049, 022:FR-050, 022:FR-051 |
| `REQ-STATION-022-FR-052` | P1 · PM | BACKLOG | — | Resolve 022:FR-052, 022:FR-053, 022:FR-054, 022:FR-055, 022:FR-056, 022:FR-057 |
| `REQ-STATION-022-FR-058` | P1 · PM | BACKLOG | — | Resolve 022:FR-058, 022:FR-059, 022:FR-060, 022:FR-061, 022:FR-062, 022:FR-063 |
| `REQ-STATION-022-FR-064` | P1 · PM | BACKLOG | — | Resolve 022:FR-064, 022:FR-065, 022:FR-066, 022:FR-067, 022:FR-068, 022:FR-069 |
| `REQ-STATION-022-FR-070` | P1 · PM | BACKLOG | — | Resolve 022:FR-070, 022:FR-071, 022:FR-072, 022:FR-073, 022:FR-074, 022:FR-075 |
| `REQ-STATION-022-FR-076` | P1 · PM | BACKLOG | — | Resolve 022:FR-076, 022:FR-077, 022:FR-078, 022:FR-079, 022:FR-080, 022:FR-081 |
| `REQ-STATION-022-FR-082` | P1 · PM | BACKLOG | — | Resolve 022:FR-082, 022:FR-083, 022:FR-084, 022:FR-085, 022:FR-086, 022:FR-087 |
| `REQ-STATION-022-FR-088` | P1 · PM | BACKLOG | — | Resolve 022:FR-088, 022:FR-089, 022:FR-090, 022:FR-091, 022:FR-092, 022:FR-093 |
| `REQ-STATION-022-FR-094` | P1 · PM | BACKLOG | — | Resolve 022:FR-094, 022:FR-095, 022:FR-096, 022:FR-097, 022:FR-098, 022:FR-099 |
| `REQ-STATION-022-FR-100` | P1 · PM | BACKLOG | — | Resolve 022:FR-100, 022:FR-101, 022:FR-102, 022:FR-103, 022:FR-104, 022:FR-105 |
| `REQ-STATION-022-FR-106` | P1 · PM | BACKLOG | — | Resolve 022:FR-106, 022:FR-107, 022:FR-108, 022:FR-109, 022:FR-110, 022:FR-111 |
| `REQ-STATION-022-FR-112` | P1 · PM | BACKLOG | — | Resolve 022:FR-112, 022:SC-001, 022:SC-002, 022:SC-003, 022:SC-004, 022:SC-005 |
| `REQ-STATION-022-SC-006` | P1 · PM | BACKLOG | — | Resolve 022:SC-006, 022:SC-007, 022:SC-008, 022:SC-009, 022:SC-010, 022:SC-011 |
| `REQ-STATION-022-SC-012` | P1 · PM | BACKLOG | — | Resolve 022:SC-012, 022:SC-013, 022:SC-014, 022:SC-015 |
| `REQ-STOREQA-035-FR-001` | P1 · PM | BACKLOG | — | Resolve 035:FR-001, 035:FR-002, 035:FR-003, 035:FR-004, 035:FR-005, 035:FR-006 |
| `REQ-STOREQA-035-FR-007` | P1 · PM | BACKLOG | — | Resolve 035:FR-007, 035:FR-008, 035:FR-009, 035:FR-010, 035:FR-011, 035:FR-012 |
| `REQ-STOREQA-035-FR-013` | P1 · PM | BACKLOG | — | Resolve 035:FR-013, 035:FR-014, 035:FR-015, 035:FR-016, 035:FR-017, 035:FR-018 |
| `REQ-STOREQA-035-FR-019` | P1 · PM | BACKLOG | — | Resolve 035:FR-019, 035:FR-020, 035:FR-021, 035:FR-022, 035:FR-023, 035:FR-024 |
| `REQ-STOREQA-035-FR-025` | P1 · PM | BACKLOG | — | Resolve 035:FR-025, 035:FR-026, 035:FR-027, 035:FR-028, 035:FR-029, 035:FR-030 |
| `REQ-STOREQA-035-SC-001` | P1 · PM | BACKLOG | — | Resolve 035:SC-001, 035:SC-002, 035:SC-003, 035:SC-004, 035:SC-005, 035:SC-006 |
| `REQ-STOREQA-035-SC-007` | P1 · PM | BACKLOG | — | Resolve 035:SC-007, 035:SC-008, 035:SC-009, 035:SC-010, 035:SC-011, 035:SC-012 |
| `REQ-UNIT-018-FR-001` | P1 · PM | BACKLOG | — | Resolve 018:FR-001, 018:FR-002, 018:FR-004, 018:FR-005, 018:FR-006, 018:FR-007 |
| `REQ-UNIT-018-FR-008` | P1 · PM | BACKLOG | — | Resolve 018:FR-008, 018:FR-009, 018:FR-010, 018:FR-011, 018:FR-012, 018:FR-013 |
| `REQ-UNIT-018-FR-015` | P1 · PM | BACKLOG | — | Resolve 018:FR-015, 018:FR-016, 018:FR-017, 018:FR-018, 018:FR-019, 018:FR-020 |
| `REQ-UNIT-018-FR-021` | P1 · PM | BACKLOG | — | Resolve 018:FR-021, 018:FR-023, 018:FR-025, 018:FR-028, 018:FR-030, 018:FR-032 |
| `REQ-UNIT-018-FR-033` | P1 · PM | BACKLOG | — | Resolve 018:FR-033, 018:FR-036, 018:FR-039, 018:FR-046, 018:FR-048, 018:FR-054 |
| `REQ-UNIT-018-FR-058` | P1 · PM | BACKLOG | — | Resolve 018:FR-058, 018:FR-061, 018:FR-066, 018:FR-067, 018:FR-069, 018:FR-070 |
| `REQ-UNIT-018-FR-071` | P1 · PM | BACKLOG | — | Resolve 018:FR-071, 018:FR-072, 018:FR-073, 018:FR-074, 018:FR-075, 018:FR-077 |
| `REQ-UNIT-018-FR-078` | P1 · PM | BACKLOG | — | Resolve 018:FR-078, 018:FR-079, 018:FR-080, 018:FR-081, 018:FR-082, 018:FR-083 |
| `REQ-UNIT-018-FR-084` | P1 · PM | BACKLOG | — | Resolve 018:FR-084, 018:FR-085, 018:FR-086, 018:FR-087, 018:FR-088, 018:FR-089 |
| `REQ-UNIT-018-FR-090` | P1 · PM | BACKLOG | — | Resolve 018:FR-090, 018:FR-091, 018:FR-092, 018:FR-093, 018:FR-094, 018:FR-095 |
| `REQ-UNIT-018-FR-096` | P1 · PM | BACKLOG | — | Resolve 018:FR-096, 018:FR-097, 018:FR-098, 018:FR-099, 018:FR-100, 018:FR-101 |
| `REQ-UNIT-018-FR-102` | P1 · PM | BACKLOG | — | Resolve 018:FR-102, 018:FR-103, 018:FR-104, 018:FR-106, 018:FR-107, 018:FR-110 |
| `REQ-UNIT-018-FR-111` | P1 · PM | BACKLOG | — | Resolve 018:FR-111, 018:FR-112, 018:SC-002, 018:SC-008, 018:SC-009, 018:SC-011 |
| `REQ-UNIT-018-SC-012` | P1 · PM | BACKLOG | — | Resolve 018:SC-012, 018:SC-013, 018:SC-015, 018:SC-016, 018:SC-017, 018:SC-018 |
| `REQ-UOFF-018-FR-105` | P1 · PM | BACKLOG | — | Resolve 018:FR-105 |
| `REQ-VAR-030-FR-001` | P1 · PM | BACKLOG | — | Resolve 030:FR-001, 030:FR-004, 030:FR-006, 030:FR-007, 030:FR-008, 030:FR-009 |
| `REQ-VAR-030-FR-010` | P1 · PM | BACKLOG | — | Resolve 030:FR-010, 030:FR-011, 030:FR-012, 030:FR-013, 030:FR-014, 030:FR-015 |
| `REQ-VAR-030-FR-016` | P1 · PM | BACKLOG | — | Resolve 030:FR-016, 030:FR-017, 030:FR-018, 030:FR-019, 030:FR-020, 030:SC-001 |
| `REQ-VAR-030-SC-002` | P1 · PM | BACKLOG | — | Resolve 030:SC-002, 030:SC-003, 030:SC-004, 030:SC-005 |
| `REQ-WASTE-027-FR-001` | P1 · PM | BACKLOG | — | Resolve 027:FR-001, 027:FR-002, 027:FR-003, 027:FR-004, 027:FR-005, 027:FR-006 |
| `REQ-WASTE-027-FR-007` | P1 · PM | BACKLOG | — | Resolve 027:FR-007, 027:FR-008, 027:FR-009, 027:FR-010, 027:FR-011, 027:FR-012 |
| `REQ-WASTE-027-FR-013` | P1 · PM | BACKLOG | — | Resolve 027:FR-013, 027:FR-014, 027:FR-015, 027:FR-016, 027:FR-017, 027:FR-018 |
| `REQ-WASTE-027-FR-019` | P1 · PM | BACKLOG | — | Resolve 027:FR-019, 027:FR-020, 027:FR-021, 027:FR-022, 027:FR-023, 027:FR-024 |
| `REQ-WASTE-027-FR-025` | P1 · PM | BACKLOG | — | Resolve 027:FR-025, 027:FR-026, 027:FR-027, 027:FR-028, 027:FR-029, 027:FR-030 |
| `REQ-WASTE-027-FR-031` | P1 · PM | BACKLOG | — | Resolve 027:FR-031, 027:FR-032, 027:FR-034, 027:FR-035, 027:FR-036, 027:FR-037 |
| `REQ-WASTE-027-FR-038` | P1 · PM | BACKLOG | — | Resolve 027:FR-038, 027:FR-039, 027:FR-040, 027:FR-041, 027:FR-042, 027:FR-043 |
| `REQ-WASTE-027-FR-044` | P1 · PM | BACKLOG | — | Resolve 027:FR-044, 027:FR-045, 027:FR-046, 027:FR-048, 027:FR-049, 027:FR-050 |
| `REQ-WASTE-027-FR-051` | P1 · PM | BACKLOG | — | Resolve 027:FR-051, 027:FR-053, 027:FR-054, 027:FR-055, 027:FR-056, 027:FR-057 |
| `REQ-WASTE-027-FR-058` | P1 · PM | BACKLOG | — | Resolve 027:FR-058, 027:FR-059, 027:FR-060, 027:SC-001, 027:SC-002, 027:SC-003 |
| `REQ-WASTE-027-SC-004` | P1 · PM | BACKLOG | — | Resolve 027:SC-004, 027:SC-005, 027:SC-006, 027:SC-007, 027:SC-008, 027:SC-009 |
| `REQ-WASTE-027-SC-010` | P1 · PM | BACKLOG | — | Resolve 027:SC-010, 027:SC-011, 027:SC-012, 027:SC-013, 027:SC-014, 027:SC-015 |
| `REQ-WASTE-027-SC-016` | P1 · PM | BACKLOG | — | Resolve 027:SC-016, 027:SC-017, 027:SC-018, 027:SC-019, 027:SC-020 |
| `SUITE-001` | P1 · PM | BACKLOG | — | Confirm scope and independent reviewer for submitted tests SUITE-001 |
| `SUITE-006` | P1 · PM | BACKLOG | — | Confirm scope and independent reviewer for submitted tests SUITE-006 |
| `SUITE-011` | P1 · PM | BACKLOG | — | Confirm scope and independent reviewer for submitted tests SUITE-011 |
| `SUITE-016` | P1 · PM | BACKLOG | — | Confirm scope and independent reviewer for submitted tests SUITE-016 |
| `SUITE-021` | P1 · PM | BACKLOG | — | Confirm scope and independent reviewer for submitted tests SUITE-021 |
| `SUITE-026` | P1 · PM | BACKLOG | — | Confirm scope and independent reviewer for submitted tests SUITE-026 |
| `SUITE-031` | P1 · PM | BACKLOG | — | Confirm scope and independent reviewer for submitted tests SUITE-031 |
| `SUITE-036` | P1 · PM | BACKLOG | — | Confirm scope and independent reviewer for submitted tests SUITE-036 |
| `SUITE-041` | P1 · PM | BACKLOG | — | Confirm scope and independent reviewer for submitted tests SUITE-041 |
| `SUITE-046` | P1 · PM | BACKLOG | — | Confirm scope and independent reviewer for submitted tests SUITE-046 |
| `SUITE-051` | P1 · PM | BACKLOG | — | Confirm scope and independent reviewer for submitted tests SUITE-051 |
| `X-ATT-011-T001` | P1 · PM | BACKLOG | — | investigate · Phase 1 — Setup · 011:T001 |
| `X-ATT-011-T013` | P1 · PM | BACKLOG | — | investigate · Tests first · 011:T013 |
| `X-ATT-011-T026` | P1 · PM | BACKLOG | — | investigate · Implementation · 011:T026 |
| `X-ATT-011-T033` | P1 · PM | BACKLOG | — | investigate · Tests first · 011:T033 |
| `X-ATT-011-T044` | P1 · PM | BACKLOG | — | investigate · Implementation · 011:T044 |
| `X-ATT-011-T048` | P1 · PM | BACKLOG | — | investigate · Tests first · 011:T048 |
| `X-ATT-011-T053` | P1 · PM | BACKLOG | — | investigate · Implementation · 011:T053 |
| `X-ATT-011-T059` | P1 · PM | BACKLOG | — | investigate · Tests first · 011:T059 |
| `X-ATT-011-T069` | P1 · PM | BACKLOG | — | investigate · Implementation · 011:T069 |
| `X-ATT-011-T074` | P1 · PM | BACKLOG | — | investigate · Tests first · 011:T074 |
| `X-ATT-011-T078` | P1 · PM | BACKLOG | — | investigate · Implementation · 011:T078 |
| `X-ATT-011-T082` | P1 · PM | BACKLOG | — | investigate · Tests first · 011:T082 |
| `X-ATT-011-T087` | P1 · PM | BACKLOG | — | investigate · Implementation · 011:T087 |
| `X-ATT-011-T091` | P1 · PM | BACKLOG | — | investigate · Cross-cutting tests first · 011:T091 |
| `X-ATT-011-T098` | P1 · PM | BACKLOG | — | investigate · Integration and verification · 011:T098, 011:T099 |
| `X-ATT-011-T100` | P1 · PM | BACKLOG | — | investigate · Integration and verification · 011:T100 |
| `X-ATT-011-T111` | P1 · PM | BACKLOG | — | investigate · Tests first · 011:T111 |
| `X-ATT-011-T120` | P1 · PM | BACKLOG | — | investigate · Implementation · 011:T120 |
| `X-ATT-012-T060` | P1 · PM | BACKLOG | — | investigate · Delivery · 012:T060 |
| `X-BOOK-015-T034` | P1 · PM | BACKLOG | — | investigate · Phase 5 — User Story 3 — Protect the calendar (P1) · 015:T034 |
| `X-BOOK-015-T040` | P1 · PM | BACKLOG | — | investigate · Integration and release — requires Q5, Q7 and Q9 disposition · 015:T040 |
| `X-DEL-020-T003` | P1 · PM | BACKLOG | — | investigate · Phase 1 — Setup and implementation boundaries · 020:T003 |
| `X-DEL-020-T091` | P1 · PM | BACKLOG | — | investigate · Phase 12 — Cross-cutting verification and release preparation · 020:T091 |
| `X-DEL-020-T094` | P1 · PM | BACKLOG | — | investigate · Phase 12 — Cross-cutting verification and release preparation · 020:T094, 020:T095 |
| `X-DISPLAY-021-T004` | P1 · PM | BACKLOG | — | investigate · Phase 1 — Setup and decision closure · 021:T004 |
| `X-DISPLAY-021-T098` | P1 · PM | BACKLOG | — | investigate · Phase 10 — Cross-cutting verification and delivery · 021:T098, 021:T099 |
| `X-DISPLAY-021-T101` | P1 · PM | BACKLOG | — | investigate · Phase 10 — Cross-cutting verification and delivery · 021:T101 |
| `X-FEE-019-T003` | P1 · PM | BACKLOG | — | investigate · Phase 1 — Setup and decision closure · 019:T003 |
| `X-HR-010-T001` | P1 · PM | BACKLOG | — | investigate · Phase 1 — Setup · 010:T001, 010:T002 |
| `X-HR-010-T016` | P1 · PM | BACKLOG | — | investigate · Implementation · 010:T016 |
| `X-HR-010-T037` | P1 · PM | BACKLOG | — | investigate · Implementation · 010:T037 |
| `X-HR-010-T046` | P1 · PM | BACKLOG | — | investigate · Implementation · 010:T046 |
| `X-HR-010-T058` | P1 · PM | BACKLOG | — | investigate · Implementation · 010:T058 |
| `X-HR-010-T075` | P1 · PM | BACKLOG | — | investigate · Implementation · 010:T075 |
| `X-HR-010-T076` | P1 · PM | BACKLOG | — | investigate · Phase 7 — Polish and cross-cutting verification · 010:T076 |
| `X-HR-010-T080` | P1 · PM | BACKLOG | — | investigate · Phase 7 — Polish and cross-cutting verification · 010:T080, 010:T081 |
| `X-HR-010-T082` | P1 · PM | BACKLOG | — | investigate · Phase 7 — Polish and cross-cutting verification · 010:T082 |
| `X-KDS-004-T001` | P1 · PM | BACKLOG | — | investigate · Phase 1: Setup · 004:T001, 004:T002 |
| `X-KDS-004-T003` | P1 · PM | BACKLOG | — | investigate · Phase 1: Setup · 004:T003, 004:T004 |
| `X-KDS-004-T009` | P1 · PM | BACKLOG | — | investigate · Tests first · 004:T009 |
| `X-KDS-004-T021` | P1 · PM | BACKLOG | — | investigate · Tests first · 004:T021 |
| `X-KDS-004-T039` | P1 · PM | BACKLOG | — | investigate · Tests first · 004:T039 |
| `X-KDS-004-T057` | P1 · PM | BACKLOG | — | investigate · Tests first · 004:T057 |
| `X-KDS-004-T077` | P1 · PM | BACKLOG | — | investigate · Tests first · 004:T077 |
| `X-KDS-004-T098` | P1 · PM | BACKLOG | — | investigate · Final gates and review · 004:T098 |
| `X-KDS-004-T101` | P1 · PM | BACKLOG | — | investigate · Final gates and review · 004:T101, 004:T102 |
| `X-KDS-004-T104` | P1 · PM | BACKLOG | — | investigate · Final gates and review · 004:T104 |
| `X-KDS-004-T106` | P1 · PM | BACKLOG | — | investigate · Final gates and review · 004:T106, 004:T107 |
| `X-LANG-i18n-2-7-formatting-T017` | P1 · PM | BACKLOG | — | investigate · Implementation · i18n-2-7-formatting:T017 |
| `X-LANG-i18n-2-7-formatting-T026` | P1 · PM | BACKLOG | — | investigate · Implementation · i18n-2-7-formatting:T026 |
| `X-LANG-i18n-2-7-formatting-T054` | P1 · PM | BACKLOG | — | investigate · Implementation · i18n-2-7-formatting:T054 |
| `X-LANG-i18n-2-7-formatting-T063` | P1 · PM | BACKLOG | — | investigate · Implementation · i18n-2-7-formatting:T063 |
| `X-LANG-i18n-2-7-formatting-T103` | P1 · PM | BACKLOG | — | investigate · Phase 11 — Integration and delivery (2.7j) · i18n-2-7-formatting:T103 |
| `X-LANG-i18n-2-7-formatting-T111` | P1 · PM | BACKLOG | — | investigate · Phase 11 — Integration and delivery (2.7j) · i18n-2-7-formatting:T111, i18n-2-7-formatting:T112 |
| `X-LANG-i18n-2-7-formatting-T114` | P1 · PM | BACKLOG | — | investigate · Phase 11 — Integration and delivery (2.7j) · i18n-2-7-formatting:T114, i18n-2-7-formatting:T115 |
| `X-LANG-i18n-2-7-formatting-T117` | P1 · PM | BACKLOG | — | investigate · Phase 11 — Integration and delivery (2.7j) · i18n-2-7-formatting:T117, i18n-2-7-formatting:T113 |
| `X-LEAVE-013-T062` | P1 · PM | BACKLOG | — | investigate · Delivery · 013:T062 |
| `X-OFF-006-T002` | P1 · PM | BACKLOG | — | investigate · Phase 1 — Setup and prerequisite verification · 006:T002, 006:T003 |
| `X-OFF-006-T029` | P1 · PM | BACKLOG | — | investigate · Phase 6 — Final validation and heavy review · 006:T029 |
| `X-OFF-006-T067` | P1 · PM | BACKLOG | — | investigate · Phase 13 — Final validation and heavy review · 006:T067 |
| `X-OFF-006-T087` | P1 · PM | BACKLOG | — | investigate · Phase 17 — Final validation and heavy review · 006:T087 |
| `X-OFF-006-T138` | P1 · PM | BACKLOG | — | investigate · Phase 26 — Final validation and heavy review · 006:T138 |
| `X-OFF-006-T172` | P1 · PM | BACKLOG | — | investigate · Phase 31 — Final validation, pilot evidence and heavy review · 006:T172 |
| `X-PLAT-023-T001` | P1 · PM | BACKLOG | — | investigate · Phase 1 — Setup and integration inventory · 023:T001, 023:T002 |
| `X-PLAT-023-T003` | P1 · PM | BACKLOG | — | investigate · Phase 1 — Setup and integration inventory · 023:T003 |
| `X-PLAT-023-T012` | P1 · PM | BACKLOG | — | investigate · Phase 2 — Foundational schema, contracts and transaction discipline · 023:T012 |
| `X-QR-024-T001` | P1 · PM | BACKLOG | — | investigate · Phase 1 — Setup and integration boundaries · 024:T001, 024:T002 |
| `X-QR-024-T003` | P1 · PM | BACKLOG | — | investigate · Phase 1 — Setup and integration boundaries · 024:T003, 024:T004 |
| `X-REST-002-T085` | P1 · PM | BACKLOG | — | investigate · Phase 7: PR 1 polish, validation and heavy review · 002:T085, 002:T086 |
| `X-REST-002-T087` | P1 · PM | BACKLOG | — | investigate · Phase 7: PR 1 polish, validation and heavy review · 002:T087, 002:T088 |
| `X-REST-002-T119` | P1 · PM | BACKLOG | — | investigate · Phase 11: PR 2 polish, validation and heavy review · 002:T119, 002:T120 |
| `X-REST-002-T121` | P1 · PM | BACKLOG | — | investigate · Phase 11: PR 2 polish, validation and heavy review · 002:T121, 002:T122 |
| `X-REST-002-T157` | P1 · PM | BACKLOG | — | investigate · Phase 15: PR 3 polish, station acceptance and heavy review · 002:T157, 002:T158 |
| `X-REST-002-T159` | P1 · PM | BACKLOG | — | investigate · Phase 15: PR 3 polish, station acceptance and heavy review · 002:T159, 002:T160 |
| `X-REST-002-T161` | P1 · PM | BACKLOG | — | investigate · Phase 15: PR 3 polish, station acceptance and heavy review · 002:T161, 002:T162 |
| `X-REST-002-T163` | P1 · PM | BACKLOG | — | investigate · Phase 15: PR 3 polish, station acceptance and heavy review · 002:T163, 002:T164 |
| `X-REST-002-T165` | P1 · PM | BACKLOG | — | investigate · Phase 15: PR 3 polish, station acceptance and heavy review · 002:T165, 002:T166 |
| `X-RESTQA-034-T002` | P1 · PM | BACKLOG | — | investigate · Phase 1 · Setup and pre-execution owner gates · 034:T002, 034:T003 |
| `X-RESTQA-034-T005` | P1 · PM | BACKLOG | — | investigate · Phase 1 · Setup and pre-execution owner gates · 034:T005 |
| `X-RESTQA-034-T020` | P1 · PM | BACKLOG | — | investigate · Phase 3 · US2 · 019 service charge recovery and closure · 034:T020 |
| `X-RESTQA-034-T031` | P1 · PM | BACKLOG | — | investigate · Phase 3 · US2 · 019 service charge recovery and closure · 034:T031, 034:T032 |
| `X-RESTQA-034-T067` | P1 · PM | BACKLOG | — | investigate · Phase 5 · US4 · 021 customer display · 034:T067 |
| `X-RESTQA-034-T092` | P1 · PM | BACKLOG | — | investigate · Phase 7 · US6 · 023 delivery platforms P1 · 034:T092 |
| `X-RESTQA-034-T117` | P1 · PM | BACKLOG | — | investigate · Phase 8 · US7 · 024 QR menu and table ordering · 034:T117 |
| `X-SALON-003-T001` | P1 · PM | BACKLOG | — | investigate · Phase 1: Setup (Shared Infrastructure) · 003:T001, 003:T002 |
| `X-SALON-003-T052` | P1 · PM | BACKLOG | — | investigate · Phase 8: Polish and Cross-Cutting Concerns · 003:T052, 003:T053 |
| `X-SALON-003-T054` | P1 · PM | BACKLOG | — | investigate · Phase 8: Polish and Cross-Cutting Concerns · 003:T054, 003:T055 |
| `X-SALON-003-T056` | P1 · PM | BACKLOG | — | investigate · Phase 8: Polish and Cross-Cutting Concerns · 003:T056, 003:T057 |
| `X-SALQA-033-T117` | P1 · PM | BACKLOG | — | investigate · Phase 8 — Polish and cross-cutting gates · 033:T117 |
| `X-SEC-007-T002` | P1 · PM | BACKLOG | — | investigate · Phase 1: Setup (Shared Infrastructure) · 007:T002 |
| `X-SEC-007-T006` | P1 · PM | BACKLOG | — | investigate · Phase 1: Setup (Shared Infrastructure) · 007:T006 |
| `X-SEC-007-T085` | P1 · PM | BACKLOG | — | investigate · Implementation for Slice 2 · 007:T085 |
| `X-SPLIT-009-T005` | P1 · PM | BACKLOG | — | investigate · Phase 1: Setup · 009:T005 |
| `X-SPLIT-009-T092` | P1 · PM | BACKLOG | — | investigate · Phase 9: Integrated verification and delivery · 009:T092, 009:T093 |
| `X-SPLIT-009-T095` | P1 · PM | BACKLOG | — | investigate · Phase 9: Integrated verification and delivery · 009:T095, 009:T096 |
| `X-SPLIT-009-T099` | P1 · PM | BACKLOG | — | investigate · Phase 9: Integrated verification and delivery · 009:T099 |
| `X-SPLIT-009-T101` | P1 · PM | BACKLOG | — | investigate · Phase 1: Setup · 009:T101, 009:T102 |
| `X-SPLIT-009-T103` | P1 · PM | BACKLOG | — | investigate · Phase 1: Setup · 009:T103 |
| `X-STATION-022-T001` | P1 · PM | BACKLOG | — | investigate · Phase 1 — Setup and integration boundaries · 022:T001 |
| `X-STATION-022-T004` | P1 · PM | BACKLOG | — | investigate · Phase 1 — Setup and integration boundaries · 022:T004, 022:T005 |
| `X-STATION-022-T125` | P1 · PM | BACKLOG | — | investigate · Phase 12 — Cross-cutting verification and delivery · 022:T125, 022:T126 |
| `X-STOREQA-035-T010` | P1 · PM | BACKLOG | — | investigate · Phase 2: Foundational Recovery, Overlap Triage & Shared-Surface Prerequisites · 035:T010 |
| `X-STOREQA-035-T012` | P1 · PM | BACKLOG | — | investigate · Phase 2: Foundational Recovery, Overlap Triage & Shared-Surface Prerequisites · 035:T012 |
| `X-UNIT-018-T131` | P1 · PM | BACKLOG | — | investigate · Shared controls · 018:T131 |
| `PM-DB-002` | P2 · PM | BACKLOG | — | drizzle/0188_customer_credit_tags_block.sql:9 at 5db1a9a1 adds customer_limit_range CHECK (credit_limit &gt;= 0 AND credit_limit &lt; 'NaN') NOT VALID; no later validation migration exists and no legacy-r |
| `PM-OPS-002` | P2 · PM | BACKLOG | — | Confirmed at 5db1a9a1: server.ts runs a serial 5s deposit sweep with generic '(Server) Deposit worker failed' logging (lines ~442-449); ordered bounded tenant scans and generic failure logging can o |
| `PM-PERF-001` | P2 · PM | BACKLOG | — | PERFORMANCE_AUDIT.md exists at 5db1a9a1 recording repeated navigation delays (audit lines 12-22 per registry); current latency on the 5db1a9a1 tree is unknown and no reprofile results were found. |
| `PM-TEST-001` | P2 · PM | BACKLOG | — | Recheck fixture ownership and dependency cleanup in isolated PostgreSQL. A missing direct cleanup string does not prove a foreign-key failure. |
| `PM-UI-001` | P2 · PM | BACKLOG | — | Confirmed at 5db1a9a1: items/route.ts silently caps all=true at 1000 ('const limit = all ? 1000 : ...') with no pagination metadata, and src/app/c/(slug)/stock/departments/page.tsx fetches '/api/ite |
| `PM-UX-001` | P2 · PM | BACKLOG | — | Design-history item: the cited 004-spec KDS image (T093, dense control stack above orders at 390px) corresponds to the specs/004-kitchen-ticket-printing and restaurant stations journey images that e |
| `X-CREDIT-031-T001` | P2 · PM | BACKLOG | — | investigate · Phase 1: Setup · 031:T001 |
| `X-LEDGER-025-T004` | P1 · PM | BACKLOG | S-LEDGER-025-T003 | investigate · Phase 1 — Setup · 025:T004 |
| `X-FEE-019-T073` | P1 · PM | BACKLOG | X-FEE-019-T067, X-FEE-019-T078, X-FEE-019-T079, X-FEE-019-T085 | investigate · Phase 10 — Cross-cutting verification and delivery · 019:T073, 019:T074 |
| `X-FEE-019-T075` | P1 · PM | BACKLOG | X-FEE-019-T067, X-FEE-019-T078, X-FEE-019-T079, X-FEE-019-T085 | investigate · Phase 10 — Cross-cutting verification and delivery · 019:T075 |
| `INF-01` | P0 · PM | HELD | — | Capture canonical scope |
| `X-PLAT-023-T110` | P0 · PM | HELD | — | hold · Phase 11 — Cross-cutting verification and release preparation · 023:T110 |
| `S-QR-024-T125` | P1 · PM | HELD | — | hold · Phase 12 — Cross-cutting verification and delivery · 024:T125 |
| `FIFO-028-T001` | P2 · PM | HELD | — | hold · Phase 0 — Entry · 028:T001 |
| `PROD-029-T001` | P2 · PM | HELD | — | hold · Phase 1 — Setup · 029:T001 |
| `WASTE-027-T001` | P2 · PM | HELD | — | hold · Phase 1 — Setup · 027:T001 |
| `X-BATCH-026-T071` | P2 · PM | HELD | — | hold · Phase 11 — Integration and delivery · 026:T071 |
| `AI-ASSESS` | P3 · PM | HELD | — | Reconcile evidence. Obtain provider scope, retention and expected safe error output before deciding readiness |
| `PM-DOC-002` | P3 · PM | HELD | — | Protected README refers to the pinned .nvmrc and setup guide. Repeat clean onboarding and role preflight. |
| `INF-02` | P0 · PM | HELD | INF-01 | Version identity map |
| `INF-06` | P0 · PM | HELD | INF-01 | Persistent state |
| `INF-07` | P0 · PM | HELD | INF-06 | Identity and permissions |
| `INF-03` | P1 · PM | HELD | INF-02 | Project field adapter |
| `INF-04` | P1 · PM | HELD | INF-02 | Issue publisher |
| `INF-08` | P0 · PM | HELD | INF-06, INF-07 | Atomic claim |
| `INF-05` | P1 · PM | HELD | INF-03, INF-04 | Outbox and reconciliation |
| `INF-15` | P1 · PM | HELD | INF-06, INF-07 | Audit log |
| `INF-12` | P0 · PM | HELD | INF-08 | Renewal and fencing |
| `INF-09` | P1 · PM | HELD | INF-08 | File and domain exclusion |
| `INF-16` | P1 · PM | HELD | INF-05, INF-15 | Retry and quotas |
| `INF-17` | P1 · PM | HELD | INF-07, INF-15 | Budget admission |
| `INF-10` | P1 · PM | HELD | INF-09 | Migration lease |
| `INF-13` | P1 · PM | HELD | INF-12 | Recovery |
| `INF-11` | P0 · PM | HELD | INF-09, INF-10 | Conflict-aware selection |
| `SEC-007-T096` | P1 · PM | HELD | SEC-007-T095 | hold · Slice 2 Verification and PR Boundary · 007:T096 |
| `INF-14` | P1 · PM | HELD | INF-05, INF-07, INF-11, INF-12 | Authenticated MCP |
| `INF-18` | P1 · PM | HELD | INF-13, INF-14, INF-16, INF-17 | Isolated runner |
| `INF-19` | P1 · PM | HELD | INF-18 | Pause and cancellation |
| `INF-20` | P1 · PM | HELD | INF-18 | Independent review |
| `INF-21` | P1 · PM | HELD | INF-20 | Test handoff |
| `SEC-007-T124` | P1 · PM | HELD | SEC-007-T123 | hold · Slice 3 Verification and PR Boundary · 007:T124 |
| `INF-22` | P1 · PM | HELD | INF-21 | Defect cycle |
| `INF-23` | P1 · PM | HELD | INF-20, INF-22 | PR and CI adapter |
| `INF-24` | P1 · PM | HELD | INF-19, INF-23 | Recovery rehearsal |
| `CREDIT-031-T034` | P2 · PM | HELD | CREDIT-031-T033 | hold · Phase 9: Cross-cutting checks · 031:T034 |
| `S-PROD-029-T047` | P2 · PM | HELD | PROD-029-T046 | hold · Phase 9 — Polish and cross-cutting checks · 029:T047 |
| `INF-25` | P1 · PM | HELD | INF-24 | Controlled pilot |
| `SEC-007-T157` | P1 · PM | HELD | SEC-007-T156 | hold · Slice 4 Verification and PR Boundary · 007:T157 |
| `X-LEDGER-025-T095` | P1 · PM | HELD | X-LEDGER-025-T089, S-LEDGER-025-T090, S-LEDGER-025-T092, X-LEDGER-025-T093, X-LEDGER-025-T091 | hold · Phase 8 — Polish, integration and delivery · 025:T095, 025:T096 |
| `LEDGER-025-T097` | P1 · PM | HELD | X-LEDGER-025-T095 | hold · Phase 8 — Polish, integration and delivery · 025:T097 |
| `S-FIFO-028-T033` | P2 · PM | HELD | FIFO-028-T032 | hold · Phase 4 — Presentation, verification and handoff · 028:T033 |
| `X-SEC-007-T199` | P1 · PM | HELD | SEC-007-T189 | hold · Phase 8: Polish & Cross-Cutting Concerns · 007:T199 |
| `S-WASTE-027-T057` | P2 · PM | HELD | S-WASTE-027-T055, X-WASTE-027-T056 | hold · Phase 9 — Integration and release evidence · 027:T057 |
| `PM-B5` | P0 · PM | HELD | ACC-ACCEPT, ACL-ACCEPT, ADMIN-ACCEPT, AUDIT-ACCEPT, BR-ACCEPT, CUS-ACCEPT, DATA-ACCEPT, FILE-ACCEPT, ID-ACCEPT, MSG-ACCEPT, ORG-ACCEPT, PM-TEN-001, SEC-ACCEPT, SUP-ACCEPT | SEC · Tenant boundary |
| `PM-B6` | P0 · PM | HELD | BILL-ACCEPT, GL-ACCEPT, LOY-ACCEPT, MONEY-ACCEPT, PAY-ACCEPT, PM-FIN-002, PROV-ASSESS, RET-ACCEPT, SALE-ACCEPT | PAY · Money and provider proof |
| `PM-B9` | P0 · PM | HELD | OPS-ACCEPT, PERF-ASSESS, PM-OPS-001, PM-OPS-003, WORK-ACCEPT | OPS · Operational acceptance |
| `PM-B3` | P0 · PM | HELD | HOLD-ACCEPT, PM-SPEC-003 | HOLD · G3 |
| `PM-B7` | P0 · PM | HELD | ATT-ACCEPT, BOOK-ACCEPT, COMM-ACCEPT, DEP-ACCEPT, HR-ACCEPT, LEAVE-ACCEPT, PAYROLL-ACCEPT, PM-TEST-002, SALON-ACCEPT, SALQA-ACCEPT | SALQA · Salon |
| `PM-B10` | P0 · PM | HELD | HAND-ACCEPT, PM-SPEC-005, STATION-ACCEPT | STATION · Activation |
| `PM-B1` | P0 · PM | HELD | PLAT-ACCEPT, PM-DB-001, PM-SPEC-001 | PLAT · Manual delivery intake |
| `PM-B2` | P0 · PM | HELD | PM-DB-001, PM-SPEC-002, QR-ACCEPT | QR · Guest ordering |
| `PM-B8` | P0 · PM | HELD | DEL-ACCEPT, DISPLAY-ACCEPT, FEE-ACCEPT, KDS-ACCEPT, LANG-ACCEPT, OFF-ACCEPT, PM-TEST-003, POS-ACCEPT, PRINT-ACCEPT, REST-ACCEPT, RESTQA-ACCEPT, SPLIT-ACCEPT | RESTQA · Restaurant |
| `PM-B4` | P0 · PM | HELD | BATCH-ACCEPT, BUY-ACCEPT, CAT-ACCEPT, CHECK-ACCEPT, CREDIT-ACCEPT, FIFO-ACCEPT, LAY-ACCEPT, LEDGER-ACCEPT, PM-SPEC-004, PROD-ACCEPT, REPORT-ACCEPT, REV-ACCEPT, STOCK-ACCEPT, STOREQA-ACCEPT, UNIT-ACCEPT, UOFF-ACCEPT, VAR-ACCEPT, WASTE-ACCEPT, WH-ACCEPT | STOREQA · Stock and costs |
