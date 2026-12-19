# Specification Analysis Report — Restaurant customer display

**Station** 5.5  
**Date** 2026-12-19  
**Artifacts** Revised `spec.md`, `plan.md` and `tasks.md`  
**Constitution** `.specify/memory/constitution.md`, version 1.1.1  
**Tier** Heavy  
**Method** Read-only cross-artifact analysis and targeted repository inspection  
**Implementation evidence** None claimed

## 1. Executive assessment

The revised specification incorporates all eight dated owner answers.

The four material changes from the earlier draft are propagated into acceptance criteria, functional requirements, role behavior, technical integration and test tasks.

1. Each branch chooses any supported combination of the four restaurant order types.
2. The complete existing restaurant order number remains continuously blinking while Ready, with one short sound at each genuine Ready transition.
3. Existing effective `manageRestaurantOrders` controls display administration.
4. Cashiers explicitly record pickup with authenticated handing attribution. Existing KDS hand-over remains valid. No automatic collection timer exists.

The remaining answers are also integrated into unpaid publication, whole-order readiness, commercial corrections and offline recovery.

The specification is suitable for implementation preparation. Final collection-policy interpretation and several high-risk technical details require disposition before the affected code is considered ready for implementation.

This is a design assessment. It does not establish that any executable acceptance criterion has passed.

## 2. Method and repository baseline

The analysis compared:

- `specs/021-customer-display/spec.md` and its 2026-12-19 owner answers.
- `specs/019-service-charge/`.
- `specs/020-delivery-zones-hours/`.
- `.specify/memory/constitution.md`.
- `docs/pospay/PIPELINE.md`.
- `docs/pospay/LOCK_ORDER.md`.
- The requested local Spec Kit clarification, planning, task and analysis guidance.
- Existing restaurant, kitchen, sales, offline, permission, tenant, branch, printing and staff UI code.

The worktree branch reference and local `pospay/main` tracking reference both identified:

```text
a1aa0b0942c2dad41ad18890eb8f0ccbc9336b79
```

The station 019 and 020 reference documents were inspected in this worktree.

The older local `main` reference was not treated as the current `pospay/main` baseline.

The existing migration inventory inspected in this worktree ends at `0182` among the numbered SQL files. The 019 and 020 plans record their own PM assignments. Station 021 retains `0187` until the PM assigns its actual merge-order number.

No execution, file modification or migration validation was performed.

## 3. Findings and disposition

| ID | Severity | Category | Finding | Disposition |
|---|---|---|---|---|
| CD-001 | HIGH | Contradiction | The draft still described unanswered owner decisions after recording eight answers. | Resolved in revised specification. |
| CD-002 | HIGH | Contradiction | Takeaway-only publication contradicted the branch-selectable Q1 answer. | Resolved through FR-003 and AC-075–079. |
| CD-003 | HIGH | Contradiction | Temporary silent highlighting contradicted continuous blinking and one sound. | Resolved through FR-023, FR-074–076 and US7. |
| CD-004 | HIGH | Authorization | A proposed dedicated permission excluded default chef and waiter management. | Resolved through FR-008 and the existing effective permission system. |
| CD-005 | HIGH | Workflow | General cashier kitchen denial previously conflicted with the explicit cashier pickup action. | Resolved by separate collection authority and unchanged general KDS permissions. |
| CD-006 | HIGH | Accountability | The original lifecycle had no durable handing-user evidence. | Addressed by collection headers, allocation coverage and transactional audit. |
| CD-007 | HIGH | Commercial eligibility | Clearing `saleId` after a void can make a previously invoiced order look unpaid. | Addressed by historical sale and valid replacement evaluation. |
| CD-008 | HIGH | Quantity attribution | Partial monetary refunds cannot identify remaining preparation reliably. | Addressed by merchandise links, exact quantities and conservative withholding. |
| CD-009 | HIGH | Offline | `offlineDeliveryRequired` conflates several dispositions. | Addressed by explicit disposition and relevant review evaluation. |
| CD-010 | HIGH | Public data | Existing KDS responses include private information unsuitable for guests. | Addressed by a dedicated public response allow-list and separate authorization. |
| CD-011 | HIGH | Concurrency | Different cashier and KDS commands can race to attribute the same hand-over. | Designed parent serialization, coverage uniqueness and race evidence. Verification pending. |
| CD-012 | HIGH | Authorization | Browser execution must preserve one-branch RLS without a staff session. | Restricted context proposed. Requires implementation review. |
| CD-013 | HIGH | Product policy | Scope of the cashier action for custom roles and supervisors is not explicitly settled by Q6. | Owner interpretation O1 below if broader delegation is required. |
| CD-014 | HIGH | Product policy | Q4 requires checking payment but does not explicitly require a hard zero-balance block. | Owner interpretation O2 below. |
| CD-015 | HIGH | Lifecycle | Cashier removal and kitchen completion must avoid operational double hand-over. | Owner interpretation O3 below. Technical implementation depends on it. |
| CD-016 | HIGH | Transition evidence | Financial corrections can create genuine readiness without an ordinary kitchen status change. | Lock-safe maintenance strategy must be closed in T074. |
| CD-017 | MEDIUM | Audio | Browser autoplay policies can prevent sound without operator interaction. | Activation and audio test contract added. |
| CD-018 | MEDIUM | Presentation | Rotating overflow can starve older entries when the list changes continuously. | Deterministic capacity and rotation tests added. |
| CD-019 | MEDIUM | Compatibility | Existing historical orders have no persisted Ready transition history. | Silent baseline and deterministic ordering fallback proposed. |
| CD-020 | MEDIUM | Performance | Frequent full snapshots could be expensive with several displays. | Bulk projection and measured workload tasks added. |
| CD-021 | MEDIUM | Migration | Exact migration number is unassigned. | PM ownership preserved with `0187`. |
| CD-022 | MEDIUM | Commercial integration | Neighboring station documents may precede their implementation. | Integration-point verification required before coding. |

### Severity interpretation

Resolved findings identify contradictions removed from the proposed documents.

Addressed findings identify requirements with a design and named implementation or evidence tasks.

Pending findings require implementation evidence, a technical disposition or a genuine product decision. Their presence does not reopen the eight original owner answers.

## 4. Owner decision traceability

| Owner decision | Specification | Plan | Test tasks |
|---|---|---|---|
| Q1 — branch type selection | FR-002–004, FR-071, AC-006, AC-075–079 | §§6.2, 8.1, 9.3 | T018, T021, T034 |
| Q2 — full number, blink and sound | FR-017–023, FR-074–076, AC-004, AC-063–066, AC-112–115 | §§9.4–9.8, 13.4–13.6 | T036, T044, T085–088 |
| Q3 — existing management permission | FR-008–016, FR-072, AC-022–024, AC-080–081 | §7 | T019–023 |
| Q4 — confirmed unpaid work and payment verification | FR-019, FR-039–042, FR-081 | §§8.3–8.4, 10.2 | T037, T052–053, T065 |
| Q5 — whole-order readiness and saved additions | FR-024–033, AC-009–017, AC-071–074 | §§9.1–9.6 | T043–046 |
| Q6 — explicit collection and actor | FR-034–037, FR-077–082, AC-086–097 | §§6.5–6.6, 8.3, 10.6–10.7 | T052–056 |
| Q7 — cancellation, void and returns | FR-043–046, FR-050, FR-083–084 | §§10.3–10.5 | T066–069 |
| Q8 — confirmed offline work and 30-second clearing | FR-051–061, FR-085 | §§9.8, 11 | T076–079 |

**Result**

All eight owner answers have explicit specification, design and verification coverage.

No former owner-decision placeholder remains in the revised specification.

## 5. Requirements coverage summary

| Requirement group | IDs | Count | Implementation tasks | Test tasks |
|---|---|---:|---|---|
| Eligibility and policy | FR-001–007, FR-071 | 8 | T012, T025–028 | T007, T018, T021 |
| Authority and administration | FR-008–016, FR-072–073 | 11 | T017, T024, T026–032 | T008, T019–023 |
| Identity and announcements | FR-017–023, FR-074–076 | 10 | T039–042, T089–093 | T035–037, T085–088 |
| Preparation | FR-024–033 | 10 | T016, T038, T047–051 | T010, T043–046 |
| Collection and hand-over | FR-034–038, FR-077–082 | 11 | T057–064 | T052–056 |
| Financial compatibility | FR-039–050, FR-083–084 | 14 | T070–075 | T065–069 |
| Offline and recovery | FR-051–061, FR-085 | 12 | T080–084 | T076–079 |
| Presentation | FR-062–070, FR-086 | 10 | T089–093 | T085–088, T096 |
| **Total** | **FR-001–086** | **86** | Covered | Covered |

Coverage is derived through the explicit FR-to-AC references in `spec.md` and the AC-to-test-task matrix in `tasks.md`.

No functional requirement relies solely on an implementation task without a corresponding verification path.

## 6. Acceptance and success criteria coverage

| Story | Acceptance criteria | Count | Verification |
|---|---|---:|---|
| US1 | AC-001–008, AC-068–070 | 11 | T034–037 |
| US2 | AC-009–020, AC-071–074 | 16 | T043–046, T052, T054 |
| US3 | AC-021–032, AC-075–085 | 23 | T018–023, T056, T079 |
| US4 | AC-033–039, AC-086–097 | 19 | T052–056, T095 |
| US5 | AC-040–052, AC-098–104 | 20 | T065–069 |
| US6 | AC-053–061, AC-105–111 | 16 | T076–079 |
| US7 | AC-062–067, AC-112–120 | 15 | T085–088, T096, T099 |
| **Total** | **AC-001–120** | **120** | **120 mapped** |

| Metric | Result |
|---|---:|
| Acceptance criteria with a named test task | 120/120 |
| Functional requirements with acceptance references | 86/86 |
| Success criteria with verification tasks | 18/18 |
| Unmapped acceptance criteria | 0 |
| Unmapped functional requirements | 0 |
| Unmapped success criteria | 0 |

These are document traceability results. Actual test pass rates remain unknown.

## 7. Constrained-field coverage

The canonical proposed field definitions are embedded in `plan.md` §6. No separate `data-model.md` is required by the requested four-file deliverable.

| Canonical field | Definition | Constraint | Implementing tasks | Verification |
|---|---|---|---|---|
| `restaurantCustomerDisplayPolicies.enabled` | §6.2 | Default false | T012, T025 | T007, T018 |
| `restaurantCustomerDisplayPolicies.orderTypes` | §6.2 | Supported unique types, default takeaway | T012, T025 | T007, T018 |
| `restaurantCustomerDisplayPolicies.revision` | §6.2 | Monotonic positive persisted revision | T012, T025 | T018, T056 |
| `restaurantCustomerDisplayPolicies.authorizationGeneration` | §6.2 | Invalidation across disablement | T012, T025–026 | T020 |
| `restaurantCustomerDisplays.deviceRevision` | §6.3 | Monotonic device changes | T012, T026, T028 | T020, T056 |
| `restaurantCustomerDisplays.credentialDigest` | §6.3 | No plaintext persistence, unique live verifier | T012, T026 | T007, T020 |
| `restaurantCustomerDisplays.pairingDigest` | §6.3 | One-time activation | T012, T026, T029 | T020, T056 |
| `restaurantCustomerDisplays.pairingExpiresAt` | §6.3 | Required while pairing | T012, T026 | T020 |
| `restaurantCustomerDisplays.expiresAt` | §6.3 | Required for active authorization | T012, T026 | T020 |
| `restaurantCustomerDisplays.revokedAt` | §6.3 | Revocation lifecycle | T012, T026, T028 | T020 |
| `restaurantCustomerDisplayReadiness.preparationRevision` | §6.4 | Monotonic coverage revision | T013, T048 | T044, T052 |
| `restaurantCustomerDisplayReadiness.readyCycle` | §6.4 | New genuine Ready transition only | T013, T048 | T044, T088 |
| `restaurantCustomerDisplayReadiness.readySince` | §6.4 | Current Ready cycle only | T013, T048, T051 | T044, T087 |
| `restaurantCustomerDisplayReadiness.coverageDigest` | §6.4 | Server-derived current preparation evidence | T013, T048 | T044, T052 |
| `restaurantCustomerCollections.handedBy` | §6.5 | Authenticated tenant actor | T013, T057–060 | T052–054 |
| `restaurantCustomerCollections.handedAt` | §6.5 | Server-generated hand-over time | T013, T057 | T052 |
| `restaurantCustomerCollections.source` | §6.5 | `cashier` or `kds` | T013, T057, T060 | T052, T054 |
| `restaurantCustomerCollections.paymentChecked` | §6.5 | Required affirmation for cashier | T013, T057–058 | T052–053 |
| `restaurantCustomerCollections.coverageDigest` | §6.5 | Unique covered preparation within order | T013, T057 | T052, T056 |
| `restaurantCustomerCollectionItems.coveredQuantity` | §6.6 | Positive integer, immutable coverage | T013, T057, T061 | T007, T052 |
| Tenant, branch, order, display and allocation references | §§6.2–6.7 | Required scoped relationships | T012–014, T017 | T007–008 |
| `RecordRestaurantPickup.expectedPreparationRevision` | §8.3 | Current server preparation identity | T015, T058–059 | T009, T053 |
| `RecordRestaurantPickup.paymentChecked` | §8.3 | Literal true | T015, T058 | T009, T053 |
| `GuestBoardSnapshot` | §8.2 | Explicit minimal public representation | T015, T040, T091 | T009, T035, T088 |

### 7.1 Field-level cautions

The final schema review must verify all dependent composite key definitions against the merged database schema.

In particular:

- The order's existing `ro_branch_key` supports tenant, branch and order identity.
- Existing `kitchenOrders` has tenant and parent-order keys.
- Kitchen allocations require supporting relationships proving that an allocation belongs to the claimed batch and restaurant source.
- The proposed coverage uniqueness must prevent double hand-over without restricting genuinely new allocations.

The design currently assumes completed collection covers whole eligible allocations. Fractional return evidence that cannot be mapped to an unambiguous whole outstanding preparation must remain withheld.

## 8. Constitution alignment

### I. Tenant isolation

**Assessment** Designed, unverified.

The plan rejects a public dashboard session and unrestricted tenant lookup.

The most sensitive proposed addition is the display-specific tenant context.

`src/lib/db/tenant-context.ts` normally resolves a staff scope or a declared system context. The system context receives company-wide branch scope.

Therefore a generic system context followed only by an application-level branch comparison is insufficient for the intended display boundary.

The implementation must demonstrate actual application-role RLS behavior for:

- Two tenant IDs.
- Identical accepted numbers in different tenants.
- Two branches per tenant.
- Invalid authorization.
- Revoked authorization.
- A forged or stale branch selection.
- A branch grant change during administration.
- A commercial return recorded through another supported branch.

**Evidence** T008, T019–021, T035, T067, T097.

### II. Money correctness

**Assessment** Aligned at specification level.

All new operations have a KWD 0.000 financial effect.

The plan correctly separates kitchen preparation from the existing financial calculation.

The current kitchen `paid` value must not be substituted for `saleOutstanding`. This is especially important for partial settlement, receivables and existing completed-on-account workflows.

No new fee, service-charge rule, tax rule, cash movement or GL mapping is introduced.

**Evidence** T065–069, T095.

### III. Test-backed delivery

**Assessment** Test design complete. Execution pending.

Every acceptance criterion has at least one named verification task.

Persistence is assigned to PGlite instead of mocked query chains.

The independent concurrency suite is restricted to races that require real transaction isolation.

The existing four gates remain mandatory for the implementation phase.

**Evidence** T007–010, T018–023, T034–037, T043–046, T052–056, T065–069, T076–079, T085–088, T094–101.

### IV. Migration discipline

**Assessment** Aligned with a pending PM assignment.

`0187` is an intentional migration placeholder.

The migration must be contiguous, transactional and additive.

No historical kitchen work, hand-over identity or invoice state is inferred through a migration backfill.

There is no operational need to rewrite customer financial data.

**Evidence** T007–008, T011–014, T102.

### V. Arabic-first, responsive UI

**Assessment** Aligned with explicit verification targets.

The guest screen uses bilingual headings, Latin digits and directionally isolated identifiers.

Owner-requested continuous blinking is retained.

The staff activation flow includes audio enablement, which is necessary for unattended sound behavior.

All specified viewports, both directions, 44 px mobile touch targets and the television usability check have verification tasks.

**Evidence** T023, T037, T055, T085–087, T096, T099.

### VI. Production and secret safety

**Assessment** Aligned at design level.

No production access or deployment change was needed for drafting.

The proposed browser authorization must use reviewed application mechanisms, protected storage and operational logs without credentials.

One-time activation material must never enter ordinary audit metadata.

**Evidence** T020–021, T029–030, T035, T097.

### VII. Spec-driven delivery

**Assessment** Eight original owner answers resolved. Follow-up interpretation boundaries identified.

The station maintains the requested clarify, plan, tasks and analyze structure.

The plan embeds data model, contracts and quickstart guidance following the existing station convention.

Outstanding product interpretations should be settled before implementing the affected contracts. Technical choices remain with the PM.

The independent heavy review and delivery gates remain separate from this text analysis.

## 9. Detailed consistency review

### 9.1 Per-branch selection versus employee order rights

The default waiter can manage restaurant orders but may only take `dine_in` and `drive_through`.

The display policy concerns publication of branch work.

The waiter can therefore manage publication of takeaway and delivery without receiving permission to submit those order types.

This behavior is consistent with Q1 and Q3.

**Regression risk**

Using `useAllowedOrderTypes` to construct the display's configuration choices would incorrectly restrict the waiter to two types.

**Required implementation**

Use the complete `RESTAURANT_ORDER_TYPES` list for configuration choices. Use stored type restrictions only on the relevant employee order commands.

**Evidence** T018–019, T022–023.

### 9.2 Full number versus receipt identity

The existing counter uses `RO-` and six-place padding.

The display must not slice the final digits, generate a shorter queue number or convert the accepted identifier into a number.

The current `publicNumber` helper rejects embedded UUIDs but does not constitute a complete allow-list for guest-facing imported content.

**Required implementation**

Use a bounded restaurant-number validator and verify legitimate existing legacy formats.

Withhold unsafe or ambiguous numbers.

**Evidence** T036–037.

### 9.3 Whole-order status versus ticket aggregation

`aggregatePreparation` provides useful ticket semantics. It does not independently decide the status of an order across multiple batches, returns, saved additions and collection coverage.

For example:

| Batch A | Batch B | Saved unsent | Guest result |
|---|---|---:|---|
| Ready | Preparing | 0 | Preparing |
| Served | Ready | 0 | Ready |
| Ready | Ready | 1 | Preparing |
| Ready | Departed | 0 | Ready |
| Served | Departed | 0 | Hidden |
| Ready | Uncertain | 0 | Hidden |
| Ready | Manually handed | 0 | Ready from independently confirmed remaining work |
| Collected | Newly submitted pending | 0 | Preparing for the new work |

The proposed evaluation respects the existing `projectOrders` definition of submitted and unsent quantities.

**Risk**

Removing served quantities from the submitted baseline would recreate previously fulfilled work as unsent.

**Evidence** T043–046.

### 9.4 Continuous Ready indication versus one-time sound

These are different presentation responsibilities.

Blinking is state-driven and repeats while the number is Ready.

Sound is transition-driven and occurs once for each genuine Ready cycle.

| Event | Blink | Sound |
|---|---|---|
| First confirmed Preparing | No | No |
| Preparing becomes Ready | Yes | Once |
| Unchanged Ready refresh | Continues | No |
| Ready reappears on another rotation page | Continues | No |
| Existing Ready work on browser reload | Yes | No |
| Ready becomes Preparing after an addition | Stops | No |
| Additional work becomes Ready | Yes | Once |
| Ready entry removed | Stops | No |
| Existing Ready order introduced by selection change | Yes | No |
| Existing Ready work restored after disconnect | Yes | No |

**Risk**

Using only a set of previously seen order numbers would suppress a legitimate second Ready cycle of the same restaurant order.

Using only a visual component mount would repeat sounds during rotation.

**Required implementation**

Use a genuine preparation transition identity and browser continuity.

**Evidence** T044, T086, T088.

### 9.5 Cashier pickup versus existing KDS actions

The draft previously associated waiter or chef hand-over exclusively with KDS.

The owner now requires an explicit cashier action with the logged-in handing user.

The revised contract introduces one narrowly scoped cashier command while preserving existing KDS actions.

**Design risk**

A cashier collection can remove the guest number while leaving an apparently uncollected Ready ticket on the staff kitchen board.

This creates an operational risk of a second hand-over.

The implementation must reflect confirmed collection to authorized staff. The remaining difference between preserving underlying kitchen statuses and completing them through the cashier action is captured in O3.

**Evidence** T052–056, T060–063.

### 9.6 Commercial completion versus kitchen departure

The existing `settleKitchen` behavior is order-type dependent.

An existing dine-in batch can leave KDS during settlement. A newly submitted automatic batch can remain.

Changing the restaurant order's commercial status to `completed` cannot be used as a universal guest-removal rule.

Likewise, the display must not override an actual kitchen departure to keep a paid dine-in order visible.

**Evidence** T065, T068.

### 9.7 Void versus unpaid preparation

An unpaid order and an order reopened after a void may both have `saleId` equal to null.

They have different publication eligibility.

| Evidence | Result |
|---|---|
| No original invoice and confirmed kitchen submission | Eligible |
| Original invoice exists and remains valid | Eligible |
| Original invoice voided and no valid replacement | Hidden |
| Bill reopened after void | Hidden |
| Valid replacement invoice and outstanding eligible work | Eligible |
| Valid replacement invoice and earlier complete collection | Hidden |

The plan correctly requires original sale lineage and current live evidence.

**Evidence** T066, T068.

### 9.8 Partial return ambiguity

The original sold merchandise line may resolve to multiple kitchen batches with different preparation states.

Example:

- Two identical portions belong to one restaurant item.
- One portion is Ready.
- One portion is Preparing.
- One portion is returned without batch-level attribution.

The return amount and original product identity alone cannot establish which preparation remains.

Publishing Ready would be unsafe.

The conservative design withholds that order until preparation is unambiguous.

This follows Q7's requirement to preserve confirmed remaining work.

**Implementation risk**

A large volume of ambiguous legacy returns could cause temporary missing numbers. Instrument the exclusion count without exposing customer details and inspect representative fixtures before rollout.

**Evidence** T067.

### 9.9 Split replacement and service-charge compatibility

The existing split replacement path creates a new part for a voided delivery invoice.

Merely finding another valid invoice part is insufficient.

The display must verify that the affected replacement obligation has a valid settlement.

Station 019 introduces a service-charge classification contract. The display must identify merchandise through the established commercial identity and avoid pricing or preparing charge lines.

Station 020 must remain the authority for order acceptance and delivery governance when integrated.

The branch display selection does not reopen refused delivery work.

**Evidence** T068–069, T075.

### 9.10 Offline disposition and collection semantics

The repository uses kitchen handoff evidence to express whether preparation instructions were delivered to the kitchen.

Cashier pickup identifies the final hand-over to the recipient.

These are separate facts.

`handed` does not prove the customer collected the order.

`resolved` does not prove a new kitchen batch should be displayed.

`not_handed` can qualify after confirmed server acceptance.

`uncertain` and relevant `unspecified` states prevent publication despite other known Ready work.

The proposed design preserves the existing command history and avoids adding guest acknowledgements.

**Evidence** T076–079.

### 9.11 Freshness and delayed responses

A two-second polling design should support the owner-required responsiveness under an appropriate workload.

However, elapsed timer callbacks alone cannot guarantee clearing after browser suspension.

The client must compare the actual current time against the last accepted confirmation before resuming presentation.

A successful but superseded response cannot extend freshness.

A confirmed authorization refusal has immediate clearing precedence over the 30-second grace period.

**Evidence** T077, T079, T099.

## 10. Plan critique and implementation risks

### 10.1 HIGH — Readiness timing consistency

A preparation transition table is justified by repeated Ready cycles and accurate ordering.

Its correctness depends on covering every transition-causing path.

Relevant changes include:

- Final KDS allocation readiness.
- Withdrawal of the last preparing allocation.
- Removal of a final unsent addition.
- Partial service.
- Partial return eliminating outstanding non-ready merchandise.
- New accepted kitchen work.
- Offline disposition resolution.
- Commercial replacement restoration.

A projection that recomputes current eligibility accurately but leaves the Ready cycle unchanged can miss a legitimate new sound.

Conversely, updating the cycle after every commercial correction can create false sounds.

**Required disposition**

Define a single shared preparation transition predicate. Associate actual changes in preparation readiness with a new cycle. Treat administrative reappearance and financial restoration of unchanged existing preparation as silent baselines.

For finance paths without the parent order lock, settle the exact synchronization design before implementing T074.

Do not introduce a late parent-order lock.

### 10.2 HIGH — Guest execution and branch isolation

A dedicated browser authorization requires a narrow, reviewed integration with tenant execution.

The principal risk is resolving a branch credential and subsequently using company-wide tenant authority.

**Required disposition**

Require a restricted display context and explicit branch filtering at every evidence boundary.

Ensure no generic public endpoint accepts arbitrary branch or order identifiers.

Validate guest routes with database-backed isolation tests.

### 10.3 HIGH — Cross-branch commercial evidence

A guest browser should see one branch, while a valid return may be recorded by a different permitted branch under existing business behavior.

Strict guest branch visibility can hide the relevant return record from a naïve evidence query.

**Required disposition**

Use an internally controlled original-invoice relationship to derive the applicable return effect.

Do not expose broader branch data to the guest client.

If complete evidence cannot be established safely, withhold the affected order and provide a staff-only diagnostic.

### 10.4 HIGH — Collection coverage uniqueness

The proposed `coverageDigest` prevents identical coverage being collected twice.

It does not by itself prevent partially overlapping coverage sets.

The collection-item constraints must prevent overlapping active allocations from being included in multiple effective collections.

The implementation must also preserve earlier valid collection if KDS later receives a duplicate service command.

**Required disposition**

Enforce allocation-level uniqueness and parent-order serialization. Verify transactions with different command keys.

### 10.5 HIGH — Mandatory audit and operational reliability

The handing actor is part of the owner requirement.

An asynchronous best-effort activity write is insufficient.

`src/lib/utils/activity-log.ts` provides `logActivityTx`, whose failure participates in the surrounding transaction.

**Required disposition**

Persist collection, allocation coverage and mandatory activity together.

Keep display network operations and optional guest notifications outside this transaction.

A failed guest browser must never prevent normal trading.

### 10.6 MEDIUM — Browser sound limitations

A browser may block sound without user interaction, suspend background tabs or lose access to its audio device.

A software test cannot prove that a physical television is audible.

**Required disposition**

Require an operator audio test at activation and retain an explicit recovery state.

Use automated playback-attempt tests plus an actual browser and hardware usability check.

Do not claim exactly-once physical sound delivery during hardware failure or browser termination.

### 10.7 MEDIUM — Full snapshot cost

Two-second refreshes from multiple browsers can amplify query load.

Heavy joins across orders, kitchen allocations, return evidence and offline reviews must be bounded.

**Mitigation**

- Restrict candidates early.
- Select minimal columns.
- Use set-based evidence loading.
- Avoid loading historical completed preparation unnecessarily.
- Measure actual query counts and durations.
- Preserve authorization checks even when caching safe derived results becomes necessary.

Do not introduce an unrestricted guest WebSocket as a shortcut.

### 10.8 MEDIUM — Credential lifetime and operational continuity

The proposed five-minute pairing and 30-day browser authorization are technical defaults.

A short session can disrupt unattended operation. Unlimited credentials make lost devices harder to control.

**Mitigation**

Expose expiry and reactivation guidance to authorized staff.

Treat credential expiry separately from customer order visibility. No authorization deadline is an automatic collection event.

### 10.9 MEDIUM — Legacy public number formats

A rigid validator can hide legitimate imported restaurant identifiers.

A permissive validator can disclose arbitrary imported text.

**Mitigation**

Verify accepted historical formats from repository fixtures and approved examples before finalizing the allow-list.

Never fall back to internal identity.

### 10.10 MEDIUM — Storage complexity

The proposed five tables address separate current responsibilities.

| Table | Justification |
|---|---|
| Policy | Independent branch configuration |
| Display | Independent browser authority |
| Readiness | Genuine transition identity and ordering |
| Collection | Handing accountability |
| Collection items | Exact preparation coverage |

The principal simplification opportunity is readiness evidence. If an implementation proves equivalent transition semantics using existing durable records, it may avoid the additional readiness table.

Such a simplification must preserve repeated Ready cycles, deterministic ordering, missed-update recovery and accurate sound suppression.

## 11. Remaining owner decisions

The original eight questions are answered. None should be resubmitted.

Three narrower product interpretations remain relevant if the implementation must establish behavior beyond the owner's exact wording.

### O1 — Who may use the dedicated cashier pickup action?

Q3 settles display administration. Q6 names the cashier as the person pressing `تم الاستلام`.

The existing permission model does not separately identify collection authority. A waiter or chef can also hold `takeRestaurantOrders`.

**Recommended interpretation**

Permit the effective cashier role and cashier-based custom roles with effective `takeRestaurantOrders`, plus authorized owner or manager supervision. Chef and waiter retain existing KDS hand-over.

**Alternative**

Permit every holder of effective `takeRestaurantOrders` for their allowed stored order types.

**Why this is an owner decision**

The alternative expands the dedicated collection action beyond the cashier workflow.

**Affected artifacts**

`spec.md` I03, FR-077, AC-092. `plan.md` §§7.1–7.4. Tasks T019, T024, T031 and T053.

### O2 — Is explicit payment verification sufficient when a balance remains?

Q4 requires the cashier to check payment before handing over the order.

The repository supports invoices with outstanding balances and authorized payment arrangements.

**Recommended interpretation**

Display the authoritative outstanding amount to authorized staff and require explicit verification. Preserve existing permitted credit and payment arrangements. Do not introduce a universal zero-balance rule.

**Alternative**

Block cashier pickup whenever a positive balance remains, with a separately defined exception for approved credit arrangements.

**Why this is an owner decision**

A hard balance gate changes commercial hand-over behavior and can prevent existing authorized credit workflows.

**Affected artifacts**

`spec.md` I04, AC-044, AC-088 and FR-081. `plan.md` §§8.3, 10.6 and 13.2. Tasks T052–053, T055 and T058–059.

### O3 — What should happen to the active KDS ticket after cashier pickup?

Q6 requires removal of the customer number and recording the logged-in handing user. It also preserves KDS hand-over.

The answer does not explicitly state whether cashier pickup completes the underlying kitchen preparation records.

**Recommended interpretation**

Record one shared final hand-over that immediately suppresses the guest number and clearly removes or marks the corresponding work as collected for kitchen staff. Preserve existing kitchen preparation history and the authenticated handing actor.

**Alternative**

Have the cashier command additionally transition every covered Ready allocation to the existing `served` state using a narrowly authorized server-side operation.

**Why this is an owner decision**

The second option expands the cashier command into a kitchen-state mutation. The first preserves existing preparation history but requires the staff board to respect confirmed collection coverage.

**Affected artifacts**

`spec.md` I03, FR-078–082, AC-086, AC-090 and AC-094. `plan.md` §§10.6–10.7 and 13.3. Tasks T054, T057 and T060–063.

### Decision handling

These questions do not prevent the independent implementation of branch policy, browser authorization, public response isolation, projection fixtures or freshness behavior.

The lead should settle the affected business semantics before finalizing the cashier command and its authorization contract.

No additional owner decision is required about:

- The four selectable order types.
- The default takeaway selection.
- Full order number presentation.
- Continuous Ready blinking.
- One short Ready sound.
- `manageRestaurantOrders` administration.
- Unpaid preparation visibility.
- New saved additions.
- The presence of an explicit collection action.
- The absence of an automatic collection timer.
- Cancellation, void and full-return exclusion.
- The 30-second freshness deadline.

## 12. Technical decisions for PM

The following are engineering decisions and should not be escalated as owner product questions.

| ID | Decision | Recommended disposition |
|---|---|---|
| PM-01 | Migration number | Assign `0187` in actual merge order. |
| PM-02 | Guest authorization implementation | Use a dedicated browser verifier and reviewed single-branch tenant context. |
| PM-03 | Pairing and browser expiration | Start with bounded five-minute pairing and 30-day authorization, then validate operational suitability. |
| PM-04 | Refresh transport | Start with two-second complete snapshots and measure performance. |
| PM-05 | Durable Ready-cycle evidence | Retain minimal transition persistence unless existing evidence proves equivalent. |
| PM-06 | Financial correction lock order | Select the lock-safe strategy before T074. Preserve global ordering. |
| PM-07 | Cross-branch return evidence | Derive through original invoice identity using a narrowly reviewed internal read. |
| PM-08 | Legacy number validation | Establish accepted historical formats and a bounded public allow-list. |
| PM-09 | Audio presentation | Short local chime, restrained continuous blink and explicit operator audio enablement. |
| PM-10 | Integration baseline | Verify actual station 019 and 020 code availability before referencing their new schema fields or lock slots. |

## 13. Unmapped tasks

No implementation task is intentionally unrelated to the station.

| Task group | Traceability |
|---|---|
| T001–006 | Owner interpretation, constitution, existing-file research and mandatory fixtures |
| T007–017 | Schema, isolation, validation and shared preparation |
| T018–033 | US3 |
| T034–042 | US1 |
| T043–051 | US2 |
| T052–064 | US4 |
| T065–075 | US5 |
| T076–084 | US6 |
| T085–093 | US7 |
| T094–102 | Success criteria, integration proof, constitutional gates and release discipline |

Setup and release tasks support the applicable constitutional obligations and do not require artificial customer-facing acceptance criteria.

## 14. Clarification coverage

| Taxonomy category | Status | Basis |
|---|---|---|
| Functional scope | Resolved | All eight owner answers incorporated |
| Domain model | Resolved | Branch policy, display, preparation and collection defined |
| Interaction and UX | Resolved | Staff activation, guest presentation, continuous blink and sound |
| Authorization | Partial | Dedicated cashier delegation requires O1 disposition |
| Commercial behavior | Partial | Payment-verification enforcement requires O2 disposition |
| Kitchen lifecycle | Partial | Cashier impact on active KDS work requires O3 disposition |
| Non-functional targets | Defined | 18 measurable success criteria |
| Integration | Defined | Explicit repository paths and neighboring station compatibility |
| Offline recovery | Resolved | Publication matrix and 30-second freshness contract |
| Edge cases | Defined | Partial outcomes, voids, returns, duplicates, stale responses and withdrawal coverage |
| Constraints | Defined | Tenant isolation, exact money, immutable audit and lock order |
| Terminology | Resolved | Guest collection is distinct from offline kitchen handoff |
| Completion signals | Defined | AC-to-test and success-criterion mappings |
| Placeholder review | Intentional | Only the PM-assigned migration number remains a planned placeholder |

No existing `specs/021-customer-display/checklists/requirements.md` was present in the inspected worktree.

## 15. Metrics

| Metric | Result |
|---|---:|
| User stories | 7 |
| Priority P1 stories | 6 |
| Priority P2 stories | 1 |
| Owner answers incorporated | 8/8 |
| Functional requirements | 86 |
| Acceptance criteria | 120 |
| Acceptance criteria mapped to test tasks | 120 |
| Success criteria | 18 |
| Planned tasks | 102 |
| Original owner-decision placeholders remaining | 0 |
| Intentional migration placeholders | 1 |
| Follow-up product interpretations identified | 3 |
| Unmapped functional requirements | 0 |
| Unmapped acceptance criteria | 0 |
| Tests executed during drafting | 0 |
| Files modified during drafting | 0 |

## 16. Recommended next actions

1. Preserve the eight dated owner answers without reopening the earlier defaults.
2. Dispose of O1–O3 before finalizing the affected collection behavior.
3. Have the PM resolve the guest context, readiness evidence and financial correction lock strategy.
4. Obtain the actual migration number in merge order.
5. Begin test-first implementation with T001–T017.
6. Complete the seven story phases and cross-cutting verification.
7. Run the required constitutional gates and independent heavy review on the implementation head.

**Final assessment**

The revised documents provide complete planned acceptance traceability and remove the contradictory draft defaults. Collection-policy interpretation, public authorization isolation, financial correction synchronization and concurrency remain the principal areas requiring disposition or executable proof.

The deliverable is text only. No files were edited, no external implementation agents were invoked, and no Jest, TypeScript, build, database or migration commands were run.