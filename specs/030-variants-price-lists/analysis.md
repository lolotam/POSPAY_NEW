# Specification Analysis Report — 030 / station 6.7

**2026-12-19 · speckit-analyze baseline; 2026-12-26 owner decisions recorded. Final analysis confirmation pending.**

The [resolution table](critique.md#resolution) accounts for all 20 findings. The five critical, eight of ten high and five medium findings are resolved in the draft. At the 2026-12-19 baseline, the two remaining high findings (C12, C14) counted as critical readiness blockers under [Constitution VII](../../.specify/memory/constitution.md) until owner confirmation; Walid approved Option 1 for both on 2026-12-26, leaving a final `/speckit-analyze` confirmation before implementation. These are the same two issues, counted once.

## Findings

| ID | Category | Severity | Location(s) | Summary | Recommendation |
| --- | --- | --- | --- | --- | --- |
| C12 | Constitution VII | Decision closed | [Decision record](spec.md#interim-decisions--2026-12-19) | Owner-approved (Walid), 2026-12-26 — Option 1. Allow a unit or factor edit, automatically invalidate affected published price-list rows, and apply Q5 pricing to new sales until republication. Preserve accepted invoices and offline snapshots. | Confirm in a final `/speckit-analyze` pass before implementation. |
| C14 | Constitution VII | Decision closed | [Decision record](spec.md#interim-decisions--2026-12-19) | Owner-approved (Walid), 2026-12-26 — Option 1. Correct via a subsequent return or exchange on the replacement item. No atomic paired reversal; the original return stays closed. | Confirm in a final `/speckit-analyze` pass before implementation. |

## Scope and metrics

The Spec Kit prerequisite check `--json --require-spec --require-tasks --include-tasks` selected `specs/030-variants-price-lists` and returned `data-model.md`, `contracts/` and `tasks.md`. Reviewed [spec](spec.md), [plan](plan.md), [model](data-model.md), [catalogue](contracts/catalogue.md), [checkout](contracts/checkout.md) and [tasks](tasks.md). The original eight answers in [Clarifications](spec.md#clarifications) are unchanged.

| Metric | Result |
| --- | --- |
| Total requirements | 25 (20 FR and 5 buildable SC), across 5 stories |
| Total tasks | 47 including 18 named test tasks |
| Planned requirement coverage | 25/25 (100%) |
| Acceptance IDs assigned to named tests | 81/81 (10 story and 71 FR), no unknown IDs |
| Constrained fields with implementing citations | 58/58, zero unresolved or conflicting |
| Unmapped tasks / duplications | 0 / 0 |
| Unsettled policy choices / other ambiguities (2026-12-19 baseline) | 2 / 0 (0 owner choices open as of 2026-12-26) |
| Analysis findings by severity (2026-12-19 baseline) | 2 critical, 0 high, 0 medium, 0 low (C12/C14 closed 2026-12-26) |

These counts measure documented assignments and consistency. No product tests, migrations, implementation gates, review or deployment ran. The draft does not establish runtime correctness.

## Detection passes

- **Duplication and ambiguity.** Q1–Q8 remain authoritative. Story tests exercise journeys, FR tests isolate rules, and repeated ACs in T032 and T044 exercise the actual UI and race boundaries. The two owner-approved C12/C14 choices appear separately above. NNNN denotes PM migration numbering.
- **Underspecification and consistency.** Compared the operation-specific errors against 018, HTTP and stock conflict handling against 028, and linked waste against 027/028. Checked early profile protection, sorted counters, multi-warehouse union, FIFO before serials and accounting last. Checked old versus fresh mapping and price evidence, one accepted line versus independent additions, and payment rights versus externally moved money.
- **Money checks.** For one 1.001 KWD line the first half receives 0.501 and the residual 0.500. Reversing the first leaves 0.500 active and restores 0.501. For the three journal examples, internal application plus collection equals sale payable, and application plus payout equals transferable credit. In the mixed example two refunds each use 2.500 card and 0.750 cash. The credited 1.000 remains outside both ceilings.
- **Coverage and dependencies.** Compared AC identifiers with test tasks and reviewed expected effects against the assigned writers below. Schema citations resolve to the field definitions in the model. Prepare T043–T044 alongside T002 before affected changes. Recheck the combined 018, 019 (0184), 025–028 interfaces and 5910 availability at T001. Restaurant lead retains the sales route.
- **Constitution alignment.** I requires scoped tenant transactions, explicit predicates, RLS and two-tenant tests. II requires exact money, posting and tender reconciliation. III requires failing reproductions, PGlite and the four gates, with disposable Postgres limited to real races. IV reserves migration numbering and transaction-safe DDL. V requires both locales and all four widths. VI excludes production changes. I–VI have planned controls and await implementation evidence. Walid approved C12 and C14 (Option 1) on 2026-12-26; VII now awaits final `/speckit-analyze` confirmation before implementation.

## Behavioral coverage of the eight gaps in finding 20

Test filenames below refer to the executable suites assigned in [tasks](tasks.md). Each is planned. The implementation column identifies the writer responsible for the observed result.

| Behavior and AC | Planned test | Implementation owner and observable result |
| --- | --- | --- |
| Retained barcode, AC-FR-008.3 | T023 `scan.pglite.test.ts`, T032 `AcceptedCart.test.tsx` | Catalogue and POS, T015/T027/T033. Retained item consumes 1, carton consumes 24. |
| Partial fulfillment, AC-FR-013.3 | T029 `accepted-lines.pglite.test.ts` | Order invoicing, T034–T035. Reissue only the reversed share and retire cancellations. |
| Replacement refunds, AC-FR-019.5 | T040 `settlement.pglite.test.ts` | Finance, T008/T041. Exhaust card and cash across generations once. |
| Independent void, AC-FR-018.4 | T039 `exchange.pglite.test.ts` | Sales lifecycle, T041–T042. Reject voids, preserve history and allow a replacement return under C14. |
| Profile rebinding, AC-FR-009.4 | T044 `races.pglite.test.ts` and concurrency-only `races.pg.test.ts` | Context and profile writers, T011/T019/T026/T036. One coherent rate or scoped refusal. |
| Offline mixed batch, AC-FR-015.3 | T031 `variant-prices.pglite.test.ts` | Offline picker and sync client, T037. Persist success once and block its failed sibling's dependents across restart. |
| Rate versus total, AC-FR-014.2–5 | T029–T030 `accepted-lines.pglite.test.ts` and `checkout.pglite.test.ts`, T032 `AcceptedCart.test.tsx` | POS and restaurant leads, T033/T036. Check saved evidence, then authority, then totals including weight and modifiers. |
| Suppressed waste, AC-FR-017.3–4 | T038 `returns.pglite.test.ts` | Inventory and finance, T041. Keep measured cost and required 5910 pairs without ordinary disposal or a 5500 requirement. |

## Coverage summary table

| Requirement key | Has task? | Test IDs | Implementation IDs | Notes |
| --- | --- | --- | --- | --- |
| FR-001 | Yes | T012 | T005, T014–T015, T020, T041 | Eligibility on every writer and exchange leg |
| FR-002 | Yes | T004, T012, T044 | T005, T009, T014, T016 | Conversion, zero initialization and rollback |
| FR-003 | Yes | T013 | T005, T014–T015, T028 | Namespace, identity and independent issue |
| FR-004 | Yes | T003 | T005, T010–T011, T014–T015, T042 | Scope and endpoint precedence |
| FR-005 | Yes | T017 | T006, T019–T022 | Separate publisher grant and history |
| FR-006 | Yes | T017, T044 | T006, T020, T022, T026 | Generation and mapping checks, C12 Option 1 approved (2026-12-26) |
| FR-007 | Yes | T018 | T006, T021–T022, T036 | Publication estimate and actual loss |
| FR-008 | Yes | T023, T032 | T015, T027–T028, T033 | Selection and physical deductions |
| FR-009 | Yes | T024, T044 | T019, T026, T036 | Scope ranking and binding race |
| FR-010 | Yes | T024 | T026–T028 | Fallback, physical precision and query counts |
| FR-011 | Yes | T025, T044 | T011, T028, T036 | Reservations, FEFO and FIFO |
| FR-012 | Yes | T025 | T028, T036, T041 | Valuation, correction and waste classification |
| FR-013 | Yes | T029, T032, T044 | T007, T033–T036 | Command identity, custody and conserved shares |
| FR-014 | Yes | T029, T030, T032 | T007, T033–T036 | Overrides, saved evidence and totals |
| FR-015 | Yes | T031 | T037 | Offline evidence and ordered reconciliation |
| FR-016 | Yes | T030 | T035–T036 | Goods, service and reprints |
| FR-017 | Yes | T038 | T041 | Historical entitlement, waste and rounding |
| FR-018 | Yes | T039, T044 | T008, T011, T041–T042 | Atomic pair and corrections, C14 Option 1 approved (2026-12-26) |
| FR-019 | Yes | T040, T044 | T008, T034, T041–T042 | Funding, counterparty accounts, shifts and retries |
| FR-020 | Yes | T043 | T016, T022, T028, T033–T034, T037, T042, T045 | Localization, accessibility and layout |
| SC-001 | Yes | T004, T012–T013 | T005, T009, T014–T016 | Identity and balance comparison |
| SC-002 | Yes | T023–T024, T044 | T026–T028 | All eight ranks and defaults |
| SC-003 | Yes | T029–T032, T040 | T033–T037, T041 | Reopen, retry and reconcile once |
| SC-004 | Yes | T038–T040, T044 | T008, T041–T042 | Settlement and rollback |
| SC-005 | Yes | T003, T043 | T010–T011, T045 | Scope and viewport matrix |

**Unmapped tasks.** None. T001 establishes prerequisites for all stories, T002 supplies their fixtures, T046 verifies all success criteria and T047 covers delivery governance for the station.

## Constrained-field coverage

“Matches” means the implementing task explicitly cites the canonical model field and states no contradictory constraint. It does not certify database enforcement.

| Field | Canonical location | Implementing task | Consistency |
| --- | --- | --- | --- |
| `Owned.tenantId` | data-model.md:L11 | T005 | Matches |
| `Family.name` | data-model.md:L19 | T005 | Matches |
| `Family.barcode` | data-model.md:L20 | T005 | Matches |
| `Item.familyId` | data-model.md:L21 | T005 | Matches |
| `Item.variantLabel` | data-model.md:L22 | T005 | Matches |
| `Item.sku` | data-model.md:L23 | T005 | Matches |
| `Item.barcode` | data-model.md:L24 | T005 | Matches |
| `Channel.name` | data-model.md:L25 | T005 | Matches |
| `Profile.channelId` | data-model.md:L26 | T005 | Matches |
| `Source.channelId` | data-model.md:L27 | T005 | Matches |
| `Scope.dimensions` | data-model.md:L37 | T006 | Matches |
| `Scope.generation` | data-model.md:L38 | T006 | Matches |
| `Revision.expectedGeneration` | data-model.md:L39 | T006 | Matches |
| `Revision.branchId` | data-model.md:L40 | T006 | Matches |
| `Revision.channelId` | data-model.md:L41 | T006 | Matches |
| `Revision.orderType` | data-model.md:L42 | T006 | Matches |
| `Revision.currency` | data-model.md:L43 | T006 | Matches |
| `Revision.state` | data-model.md:L44 | T006 | Matches |
| `Revision.predecessorId` | data-model.md:L45 | T006 | Matches |
| `Price.revisionId` | data-model.md:L46 | T006 | Matches |
| `Price.itemId` | data-model.md:L47 | T006 | Matches |
| `Price.itemUnitId` | data-model.md:L48 | T006 | Matches |
| `Mapping.saleRevision` | data-model.md:L49 | T006 | Matches |
| `Price.mappingEvidence` | data-model.md:L50 | T006 | Matches |
| `Price.amount` | data-model.md:L51 | T006 | Matches |
| `Event.action` | data-model.md:L52 | T006 | Matches |
| `Event.actorId` | data-model.md:L53 | T006 | Matches |
| `Event.reason` | data-model.md:L54 | T006 | Matches |
| `Event.evidence` | data-model.md:L55 | T006 | Matches |
| `Command.key` | data-model.md:L67 | T007 | Matches |
| `Command.binding` | data-model.md:L68 | T007 | Matches |
| `Command.outcome` | data-model.md:L69 | T007 | Matches |
| `Line.source` | data-model.md:L70 | T007 | Matches |
| `Line.itemId` | data-model.md:L71 | T007 | Matches |
| `Line.itemUnitId` | data-model.md:L72 | T007 | Matches |
| `Line.quantity` | data-model.md:L73 | T007 | Matches |
| `Line.remaining` | data-model.md:L74 | T007 | Matches |
| `Line.context` | data-model.md:L75 | T007 | Matches |
| `Line.origin` | data-model.md:L76 | T007 | Matches |
| `Line.priceId` | data-model.md:L77 | T007 | Matches |
| `Line.rate` | data-model.md:L78 | T007 | Matches |
| `Line.override` | data-model.md:L79 | T007 | Matches |
| `Line.components` | data-model.md:L80 | T007 | Matches |
| `Allocation.lineId` | data-model.md:L81 | T007 | Matches |
| `Allocation.quantity` | data-model.md:L82 | T007 | Matches |
| `Allocation.kind` | data-model.md:L83 | T007 | Matches |
| `Allocation.components` | data-model.md:L84 | T007 | Matches |
| `Exchange.key` | data-model.md:L92 | T008 | Matches |
| `Exchange.requestDigest` | data-model.md:L93 | T008 | Matches |
| `Exchange.returnId` | data-model.md:L94 | T008 | Matches |
| `Exchange.saleId` | data-model.md:L95 | T008 | Matches |
| `Exchange.difference` | data-model.md:L96 | T008 | Matches |
| `Exchange.applied` | data-model.md:L97 | T008 | Matches |
| `Exchange.posting` | data-model.md:L98 | T008 | Matches |
| `Funding.root` | data-model.md:L99 | T008 | Matches |
| `Funding.parentId` | data-model.md:L100 | T008 | Matches |
| `Funding.destination` | data-model.md:L101 | T008 | Matches |
| `Funding.amount` | data-model.md:L102 | T008 | Matches |

## Next actions

Confirm the 2026-12-26 rules in a final `/speckit-analyze` pass before implementation.

- **C12 · Owner-approved (Walid), 2026-12-26 — Option 1.** Allow a unit or factor edit, automatically invalidate affected published price-list rows, and apply Q5 pricing to new sales until republication. Preserve accepted invoices and offline snapshots.
- **C14 · Owner-approved (Walid), 2026-12-26 — Option 1.** Correct via a subsequent return or exchange on the replacement item. No atomic paired reversal; the original return stays closed.
