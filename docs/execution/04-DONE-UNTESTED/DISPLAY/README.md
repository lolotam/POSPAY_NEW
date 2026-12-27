# DISPLAY · شاشة العميل

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/customer-display/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `9e8c0d11beda7e934698e81ca4ceac25f2a5efc3` · original 02 → Existing workflows · T2 · milestone A · acceptance pending. No admission.

## Boundary

Present a minimal public pickup state and revoke or reassign a paired device safely.

Device pairing and public pickup projection

Customer display migration test changed. Device reconnect and privacy evidence pending.

Historical evidence only · No scoped pass credited here.

Original source · [specs/021-customer-display/spec.md](../../../../specs/021-customer-display/spec.md) · [specs/021-customer-display/plan.md](../../../../specs/021-customer-display/plan.md) · [specs/021-customer-display/tasks.md](../../../../specs/021-customer-display/tasks.md)

Input packages · [REST](../REST/README.md)

Decision IDs · 031:D3, G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order, Pickup access · Issues — · Gates B8

## Work contract

Verify redaction, revocation, reconnect and latency on unattended display



Read before proposing writes · [drizzle/0190_restaurant_customer_display.sql](../../../../drizzle/0190_restaurant_customer_display.sql) · [src/app/api/customer-display/activate/route.ts](../../../../src/app/api/customer-display/activate/route.ts) · [src/app/api/customer-display/snapshot/route.ts](../../../../src/app/api/customer-display/snapshot/route.ts) · [src/app/api/restaurant-customer-displays/(id)/pair/route.ts](../../../../src/app/api/restaurant-customer-displays/%5Bid%5D/pair/route.ts) · [src/app/api/restaurant-customer-displays/(id)/reassign/route.ts](../../../../src/app/api/restaurant-customer-displays/%5Bid%5D/reassign/route.ts) · [src/app/api/restaurant-customer-displays/(id)/revoke/route.ts](../../../../src/app/api/restaurant-customer-displays/%5Bid%5D/revoke/route.ts) · [src/app/api/restaurant-customer-displays/branches/route.ts](../../../../src/app/api/restaurant-customer-displays/branches/route.ts) · [src/app/api/restaurant-customer-displays/policy/route.ts](../../../../src/app/api/restaurant-customer-displays/policy/route.ts) · [src/app/api/restaurant-customer-displays/route.ts](../../../../src/app/api/restaurant-customer-displays/route.ts) · [src/app/c/(slug)/restaurant/customer-display/page.tsx](../../../../src/app/c/%5Bslug%5D/restaurant/customer-display/page.tsx) · [src/app/customer-display/page.tsx](../../../../src/app/customer-display/page.tsx) · [src/components/restaurant/customer-display/AudioSetup.tsx](../../../../src/components/restaurant/customer-display/AudioSetup.tsx) · [src/components/restaurant/customer-display/ConnectionState.tsx](../../../../src/components/restaurant/customer-display/ConnectionState.tsx) · [src/components/restaurant/customer-display/DisplayDevices.tsx](../../../../src/components/restaurant/customer-display/DisplayDevices.tsx) · [src/components/restaurant/customer-display/DisplaySettings.tsx](../../../../src/components/restaurant/customer-display/DisplaySettings.tsx) · [src/components/restaurant/customer-display/GuestBoard.tsx](../../../../src/components/restaurant/customer-display/GuestBoard.tsx) · [src/components/restaurant/customer-display/GuestOrderNumber.tsx](../../../../src/components/restaurant/customer-display/GuestOrderNumber.tsx) · [src/components/restaurant/customer-display/PairDisplay.tsx](../../../../src/components/restaurant/customer-display/PairDisplay.tsx) · [src/components/restaurant/customer-display/PickupAction.tsx](../../../../src/components/restaurant/customer-display/PickupAction.tsx) · [src/lib/db/test-support/customer-display-assertions.ts](../../../../src/lib/db/test-support/customer-display-assertions.ts) · [src/lib/db/test-support/customer-display-fixture.ts](../../../../src/lib/db/test-support/customer-display-fixture.ts) · [src/lib/navigation/customer-display.ts](../../../../src/lib/navigation/customer-display.ts) · [src/lib/restaurant/customer-display/authority.ts](../../../../src/lib/restaurant/customer-display/authority.ts) · [src/lib/restaurant/customer-display/authorization.ts](../../../../src/lib/restaurant/customer-display/authorization.ts) · [src/lib/restaurant/customer-display/collection.ts](../../../../src/lib/restaurant/customer-display/collection.ts) · [src/lib/restaurant/customer-display/contracts.ts](../../../../src/lib/restaurant/customer-display/contracts.ts) · [src/lib/restaurant/customer-display/device-command.ts](../../../../src/lib/restaurant/customer-display/device-command.ts) · [src/lib/restaurant/customer-display/evidence.ts](../../../../src/lib/restaurant/customer-display/evidence.ts) · [src/lib/restaurant/customer-display/pairing.ts](../../../../src/lib/restaurant/customer-display/pairing.ts) · [src/lib/restaurant/customer-display/policy.ts](../../../../src/lib/restaurant/customer-display/policy.ts) · [src/lib/restaurant/customer-display/projection.ts](../../../../src/lib/restaurant/customer-display/projection.ts) · [src/lib/restaurant/customer-display/readiness.ts](../../../../src/lib/restaurant/customer-display/readiness.ts) · [src/lib/restaurant/customer-display/rotation.ts](../../../../src/lib/restaurant/customer-display/rotation.ts) · [src/lib/restaurant/customer-display/snapshot.ts](../../../../src/lib/restaurant/customer-display/snapshot.ts) · [src/lib/validation/schemas/customer-display.ts](../../../../src/lib/validation/schemas/customer-display.ts)

UI · [src/app/customer-display/page.tsx](../../../../src/app/customer-display/page.tsx) · [src/app/c/(slug)/restaurant/customer-display/page.tsx](../../../../src/app/c/%5Bslug%5D/restaurant/customer-display/page.tsx)

API · [src/app/api/customer-display/activate/route.ts](../../../../src/app/api/customer-display/activate/route.ts) · [src/app/api/customer-display/snapshot/route.ts](../../../../src/app/api/customer-display/snapshot/route.ts) · [src/app/api/restaurant-customer-displays/route.ts](../../../../src/app/api/restaurant-customer-displays/route.ts) · [src/app/api/restaurant-customer-displays/policy/route.ts](../../../../src/app/api/restaurant-customer-displays/policy/route.ts) · [src/app/api/restaurant-customer-displays/branches/route.ts](../../../../src/app/api/restaurant-customer-displays/branches/route.ts) · [src/app/api/restaurant-customer-displays/(id)/pair/route.ts](../../../../src/app/api/restaurant-customer-displays/%5Bid%5D/pair/route.ts) · [src/app/api/restaurant-customer-displays/(id)/revoke/route.ts](../../../../src/app/api/restaurant-customer-displays/%5Bid%5D/revoke/route.ts) · [src/app/api/restaurant-customer-displays/(id)/reassign/route.ts](../../../../src/app/api/restaurant-customer-displays/%5Bid%5D/reassign/route.ts)

Data · restaurant_customer_collection_items, restaurant_customer_collections, restaurant_customer_display_policies, restaurant_customer_display_readiness, restaurant_customer_displays · history 0190_restaurant_customer_display. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · Kitchen. Proposed paths are review leads only. No write is permitted until a named task, exact file allowlist and lease are approved. Preserve caller compatibility, branch access and the original transaction lock order.

Candidate receipts · src/lib/db/__tests__/customer-display-migration.pglite.test.ts ('passed', {'passed': 5})

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks. paired device, disconnect/reconnect and physical evidence where applicable.

Existing or adjacent suite leads · [src/__tests__/customer-display-routing.test.ts](../../../../src/__tests__/customer-display-routing.test.ts) · [src/app/__tests__/customer-display-layout.test.tsx](../../../../src/app/__tests__/customer-display-layout.test.tsx) · [src/hooks/__tests__/customer-display-audio.test.tsx](../../../../src/hooks/__tests__/customer-display-audio.test.tsx) · [src/hooks/__tests__/customer-display-access.test.tsx](../../../../src/hooks/__tests__/customer-display-access.test.tsx) · [src/hooks/__tests__/customer-display-snapshot.test.tsx](../../../../src/hooks/__tests__/customer-display-snapshot.test.tsx) · [src/app/api/__tests__/customer-display-policy.pglite.test.ts](../../../../src/app/api/__tests__/customer-display-policy.pglite.test.ts) · [src/app/api/__tests__/customer-display-devices.pglite.test.ts](../../../../src/app/api/__tests__/customer-display-devices.pglite.test.ts) · [src/lib/pos/__tests__/customer-display-concurrency.pg.test.ts](../../../../src/lib/pos/__tests__/customer-display-concurrency.pg.test.ts) · [src/app/api/__tests__/customer-display-handover.pglite.test.ts](../../../../src/app/api/__tests__/customer-display-handover.pglite.test.ts) · [src/app/api/__tests__/customer-display-recovery.pglite.test.ts](../../../../src/app/api/__tests__/customer-display-recovery.pglite.test.ts) · [src/app/api/__tests__/customer-display-snapshot.pglite.test.ts](../../../../src/app/api/__tests__/customer-display-snapshot.pglite.test.ts) · [src/lib/db/__tests__/customer-display-isolation.pglite.test.ts](../../../../src/lib/db/__tests__/customer-display-isolation.pglite.test.ts) · [src/lib/db/__tests__/customer-display-migration.pglite.test.ts](../../../../src/lib/db/__tests__/customer-display-migration.pglite.test.ts) · [src/lib/restaurant/customer-display/__tests__/identity.test.ts](../../../../src/lib/restaurant/customer-display/__tests__/identity.test.ts) · [src/lib/restaurant/customer-display/__tests__/rotation.test.ts](../../../../src/lib/restaurant/customer-display/__tests__/rotation.test.ts) · [src/app/api/__tests__/customer-display-activation.pglite.test.ts](../../../../src/app/api/__tests__/customer-display-activation.pglite.test.ts) · [src/app/api/__tests__/customer-display-management.pglite.test.ts](../../../../src/app/api/__tests__/customer-display-management.pglite.test.ts) · [src/app/api/__tests__/customer-display-regression.pglite.test.ts](../../../../src/app/api/__tests__/customer-display-regression.pglite.test.ts) · [src/lib/restaurant/customer-display/__tests__/projection.test.ts](../../../../src/lib/restaurant/customer-display/__tests__/projection.test.ts) · [src/lib/restaurant/customer-display/__tests__/split.pglite.test.ts](../../../../src/lib/restaurant/customer-display/__tests__/split.pglite.test.ts) · [src/lib/restaurant/customer-display/__tests__/voids.pglite.test.ts](../../../../src/lib/restaurant/customer-display/__tests__/voids.pglite.test.ts) · [src/app/api/__tests__/customer-display-announcements.pglite.test.ts](../../../../src/app/api/__tests__/customer-display-announcements.pglite.test.ts) · [src/lib/restaurant/customer-display/__tests__/policy.pglite.test.ts](../../../../src/lib/restaurant/customer-display/__tests__/policy.pglite.test.ts) · [src/components/pospay/__tests__/customer-display-navigation.test.tsx](../../../../src/components/pospay/__tests__/customer-display-navigation.test.tsx) · [src/lib/restaurant/customer-display/__tests__/finance.pglite.test.ts](../../../../src/lib/restaurant/customer-display/__tests__/finance.pglite.test.ts) · [src/lib/restaurant/customer-display/__tests__/offline.pglite.test.ts](../../../../src/lib/restaurant/customer-display/__tests__/offline.pglite.test.ts) · [src/lib/restaurant/customer-display/__tests__/returns.pglite.test.ts](../../../../src/lib/restaurant/customer-display/__tests__/returns.pglite.test.ts) · [src/app/c/(slug)/pos/__tests__/customer-display-order-number.test.tsx](../../../../src/app/c/%5Bslug%5D/pos/__tests__/customer-display-order-number.test.tsx) · [src/lib/restaurant/customer-display/__tests__/workload.pglite.test.ts](../../../../src/lib/restaurant/customer-display/__tests__/workload.pglite.test.ts) · [src/lib/restaurant/customer-display/__tests__/authority.pglite.test.ts](../../../../src/lib/restaurant/customer-display/__tests__/authority.pglite.test.ts) · [src/lib/restaurant/customer-display/__tests__/readiness.pglite.test.ts](../../../../src/lib/restaurant/customer-display/__tests__/readiness.pglite.test.ts) · [src/lib/restaurant/customer-display/__tests__/collection.pglite.test.ts](../../../../src/lib/restaurant/customer-display/__tests__/collection.pglite.test.ts) · [src/lib/restaurant/customer-display/__tests__/projection.pglite.test.ts](../../../../src/lib/restaurant/customer-display/__tests__/projection.pglite.test.ts) · [src/lib/validation/schemas/__tests__/customer-display-contracts.test.ts](../../../../src/lib/validation/schemas/__tests__/customer-display-contracts.test.ts) · [src/components/restaurant/customer-display/__tests__/GuestBoard.test.tsx](../../../../src/components/restaurant/customer-display/__tests__/GuestBoard.test.tsx) · [src/components/restaurant/customer-display/__tests__/OrderNumber.test.tsx](../../../../src/components/restaurant/customer-display/__tests__/OrderNumber.test.tsx) · [src/components/restaurant/customer-display/__tests__/PickupAction.test.tsx](../../../../src/components/restaurant/customer-display/__tests__/PickupAction.test.tsx) · [src/lib/restaurant/customer-display/__tests__/authorization.pglite.test.ts](../../../../src/lib/restaurant/customer-display/__tests__/authorization.pglite.test.ts) · [src/lib/pos/__tests__/customer-display-offline-compatibility.pglite.test.ts](../../../../src/lib/pos/__tests__/customer-display-offline-compatibility.pglite.test.ts) · [src/components/restaurant/customer-display/__tests__/DisplaySettings.test.tsx](../../../../src/components/restaurant/customer-display/__tests__/DisplaySettings.test.tsx) · [src/lib/restaurant/customer-display/__tests__/financial-invariants.pglite.test.ts](../../../../src/lib/restaurant/customer-display/__tests__/financial-invariants.pglite.test.ts)

Missing proof · Inspect linked assertions and supplement missing journey coverage before execution. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Revoke a paired display during an order and reconnect it. Observe stale data removal, no customer details and latency from committed change to visible pickup state.
- [ ] Integration · Verify redaction, revocation, reconnect and latency on unattended display Check inputs REST against the same revision.
- [ ] Isolation · Repeat the primary request with a foreign tenant ID, wrong branch and revoked permission. Expect denial and no foreign changes.
- [ ] Failure · Reject an invalid boundary and simulate interruption. Re-read state and prove no partial write or private error disclosure.
- [ ] Regression · Repeat the original behavior with a clean session and the affected downstream consumer. Compare with approved reference evidence.
- [ ] Where applicable · issue duplicate requests and a linked reversal. Match minor units, physical stock and journals exactly once. Prove rollback under contention.

Observed result · unaccepted. Capture actual values, environment, revision, fixture and redacted receipt separately. Preserve a failing reproduction in the linked PM issue or submit a bounded defect to the owning developer. Retest a new head independently.

## Definition of done

- [ ] Implementation or scope disposition
- [ ] Developer verification
- [ ] Independent review
- [ ] Independent testing
- [ ] Bug correction or evidenced N/A
- [ ] Retest or evidenced N/A
- [ ] Integration
- [ ] Acceptance

DoD · Verify redaction, revocation, reconnect and latency on unattended display All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

- [ ] [021:AC-001](../../../../specs/021-customer-display/spec.md) · L136
- [ ] [021:AC-002](../../../../specs/021-customer-display/spec.md) · L137
- [ ] [021:AC-003](../../../../specs/021-customer-display/spec.md) · L138
- [ ] [021:AC-004](../../../../specs/021-customer-display/spec.md) · L139
- [ ] [021:AC-005](../../../../specs/021-customer-display/spec.md) · L140
- [ ] [021:AC-006](../../../../specs/021-customer-display/spec.md) · L141
- [ ] [021:AC-007](../../../../specs/021-customer-display/spec.md) · L142
- [ ] [021:AC-008](../../../../specs/021-customer-display/spec.md) · L143
- [ ] [021:AC-009](../../../../specs/021-customer-display/spec.md) · L162
- [ ] [021:AC-010](../../../../specs/021-customer-display/spec.md) · L163
- [ ] [021:AC-011](../../../../specs/021-customer-display/spec.md) · L164
- [ ] [021:AC-012](../../../../specs/021-customer-display/spec.md) · L165
- [ ] [021:AC-013](../../../../specs/021-customer-display/spec.md) · L166
- [ ] [021:AC-014](../../../../specs/021-customer-display/spec.md) · L167
- [ ] [021:AC-015](../../../../specs/021-customer-display/spec.md) · L168
- [ ] [021:AC-016](../../../../specs/021-customer-display/spec.md) · L169
- [ ] [021:AC-017](../../../../specs/021-customer-display/spec.md) · L170
- [ ] [021:AC-018](../../../../specs/021-customer-display/spec.md) · L171
- [ ] [021:AC-019](../../../../specs/021-customer-display/spec.md) · L172
- [ ] [021:AC-020](../../../../specs/021-customer-display/spec.md) · L173
- [ ] [021:AC-021](../../../../specs/021-customer-display/spec.md) · L193
- [ ] [021:AC-022](../../../../specs/021-customer-display/spec.md) · L194
- [ ] [021:AC-023](../../../../specs/021-customer-display/spec.md) · L195
- [ ] [021:AC-024](../../../../specs/021-customer-display/spec.md) · L196
- [ ] [021:AC-025](../../../../specs/021-customer-display/spec.md) · L197
- [ ] [021:AC-026](../../../../specs/021-customer-display/spec.md) · L198
- [ ] [021:AC-027](../../../../specs/021-customer-display/spec.md) · L199
- [ ] [021:AC-028](../../../../specs/021-customer-display/spec.md) · L200
- [ ] [021:AC-029](../../../../specs/021-customer-display/spec.md) · L201
- [ ] [021:AC-030](../../../../specs/021-customer-display/spec.md) · L202
- [ ] [021:AC-031](../../../../specs/021-customer-display/spec.md) · L203
- [ ] [021:AC-032](../../../../specs/021-customer-display/spec.md) · L204
- [ ] [021:AC-033](../../../../specs/021-customer-display/spec.md) · L231
- [ ] [021:AC-034](../../../../specs/021-customer-display/spec.md) · L232
- [ ] [021:AC-035](../../../../specs/021-customer-display/spec.md) · L233
- [ ] [021:AC-036](../../../../specs/021-customer-display/spec.md) · L234
- [ ] [021:AC-037](../../../../specs/021-customer-display/spec.md) · L235
- [ ] [021:AC-038](../../../../specs/021-customer-display/spec.md) · L236
- [ ] [021:AC-039](../../../../specs/021-customer-display/spec.md) · L237
- [ ] [021:AC-040](../../../../specs/021-customer-display/spec.md) · L265
- [ ] [021:AC-041](../../../../specs/021-customer-display/spec.md) · L266
- [ ] [021:AC-042](../../../../specs/021-customer-display/spec.md) · L267
- [ ] [021:AC-043](../../../../specs/021-customer-display/spec.md) · L268
- [ ] [021:AC-044](../../../../specs/021-customer-display/spec.md) · L269
- [ ] [021:AC-045](../../../../specs/021-customer-display/spec.md) · L270
- [ ] [021:AC-046](../../../../specs/021-customer-display/spec.md) · L271
- [ ] [021:AC-047](../../../../specs/021-customer-display/spec.md) · L272
- [ ] [021:AC-048](../../../../specs/021-customer-display/spec.md) · L273
- [ ] [021:AC-049](../../../../specs/021-customer-display/spec.md) · L274
- [ ] [021:AC-050](../../../../specs/021-customer-display/spec.md) · L275
- [ ] [021:AC-051](../../../../specs/021-customer-display/spec.md) · L276
- [ ] [021:AC-052](../../../../specs/021-customer-display/spec.md) · L277
- [ ] [021:AC-053](../../../../specs/021-customer-display/spec.md) · L300
- [ ] [021:AC-054](../../../../specs/021-customer-display/spec.md) · L301
- [ ] [021:AC-055](../../../../specs/021-customer-display/spec.md) · L302
- [ ] [021:AC-056](../../../../specs/021-customer-display/spec.md) · L303
- [ ] [021:AC-057](../../../../specs/021-customer-display/spec.md) · L304
- [ ] [021:AC-058](../../../../specs/021-customer-display/spec.md) · L305
- [ ] [021:AC-059](../../../../specs/021-customer-display/spec.md) · L306
- [ ] [021:AC-060](../../../../specs/021-customer-display/spec.md) · L307
- [ ] [021:AC-061](../../../../specs/021-customer-display/spec.md) · L308
- [ ] [021:AC-062](../../../../specs/021-customer-display/spec.md) · L331
- [ ] [021:AC-063](../../../../specs/021-customer-display/spec.md) · L332
- [ ] [021:AC-064](../../../../specs/021-customer-display/spec.md) · L333
- [ ] [021:AC-065](../../../../specs/021-customer-display/spec.md) · L334
- [ ] [021:AC-066](../../../../specs/021-customer-display/spec.md) · L335
- [ ] [021:AC-067](../../../../specs/021-customer-display/spec.md) · L336
- [ ] [021:AC-068](../../../../specs/021-customer-display/spec.md) · L144
- [ ] [021:AC-069](../../../../specs/021-customer-display/spec.md) · L145
- [ ] [021:AC-070](../../../../specs/021-customer-display/spec.md) · L146
- [ ] [021:AC-071](../../../../specs/021-customer-display/spec.md) · L174
- [ ] [021:AC-072](../../../../specs/021-customer-display/spec.md) · L175
- [ ] [021:AC-073](../../../../specs/021-customer-display/spec.md) · L176
- [ ] [021:AC-074](../../../../specs/021-customer-display/spec.md) · L177
- [ ] [021:AC-075](../../../../specs/021-customer-display/spec.md) · L205
- [ ] [021:AC-076](../../../../specs/021-customer-display/spec.md) · L206
- [ ] [021:AC-077](../../../../specs/021-customer-display/spec.md) · L207
- [ ] [021:AC-078](../../../../specs/021-customer-display/spec.md) · L208
- [ ] [021:AC-079](../../../../specs/021-customer-display/spec.md) · L209
- [ ] [021:AC-080](../../../../specs/021-customer-display/spec.md) · L210
- [ ] [021:AC-081](../../../../specs/021-customer-display/spec.md) · L211
- [ ] [021:AC-082](../../../../specs/021-customer-display/spec.md) · L212
- [ ] [021:AC-083](../../../../specs/021-customer-display/spec.md) · L213
- [ ] [021:AC-084](../../../../specs/021-customer-display/spec.md) · L214
- [ ] [021:AC-085](../../../../specs/021-customer-display/spec.md) · L215
- [ ] [021:AC-086](../../../../specs/021-customer-display/spec.md) · L238
- [ ] [021:AC-087](../../../../specs/021-customer-display/spec.md) · L239
- [ ] [021:AC-088](../../../../specs/021-customer-display/spec.md) · L240
- [ ] [021:AC-089](../../../../specs/021-customer-display/spec.md) · L241
- [ ] [021:AC-090](../../../../specs/021-customer-display/spec.md) · L242
- [ ] [021:AC-091](../../../../specs/021-customer-display/spec.md) · L243
- [ ] [021:AC-092](../../../../specs/021-customer-display/spec.md) · L244
- [ ] [021:AC-093](../../../../specs/021-customer-display/spec.md) · L245
- [ ] [021:AC-094](../../../../specs/021-customer-display/spec.md) · L246
- [ ] [021:AC-095](../../../../specs/021-customer-display/spec.md) · L247
- [ ] [021:AC-096](../../../../specs/021-customer-display/spec.md) · L248
- [ ] [021:AC-097](../../../../specs/021-customer-display/spec.md) · L249
- [ ] [021:AC-098](../../../../specs/021-customer-display/spec.md) · L278
- [ ] [021:AC-099](../../../../specs/021-customer-display/spec.md) · L279
- [ ] [021:AC-100](../../../../specs/021-customer-display/spec.md) · L280
- [ ] [021:AC-101](../../../../specs/021-customer-display/spec.md) · L281
- [ ] [021:AC-102](../../../../specs/021-customer-display/spec.md) · L282
- [ ] [021:AC-103](../../../../specs/021-customer-display/spec.md) · L283
- [ ] [021:AC-104](../../../../specs/021-customer-display/spec.md) · L284
- [ ] [021:AC-105](../../../../specs/021-customer-display/spec.md) · L309
- [ ] [021:AC-106](../../../../specs/021-customer-display/spec.md) · L310
- [ ] [021:AC-107](../../../../specs/021-customer-display/spec.md) · L311
- [ ] [021:AC-108](../../../../specs/021-customer-display/spec.md) · L312
- [ ] [021:AC-109](../../../../specs/021-customer-display/spec.md) · L313
- [ ] [021:AC-110](../../../../specs/021-customer-display/spec.md) · L314
- [ ] [021:AC-111](../../../../specs/021-customer-display/spec.md) · L315
- [ ] [021:AC-112](../../../../specs/021-customer-display/spec.md) · L337
- [ ] [021:AC-113](../../../../specs/021-customer-display/spec.md) · L338
- [ ] [021:AC-114](../../../../specs/021-customer-display/spec.md) · L339
- [ ] [021:AC-115](../../../../specs/021-customer-display/spec.md) · L340
- [ ] [021:AC-116](../../../../specs/021-customer-display/spec.md) · L341
- [ ] [021:AC-117](../../../../specs/021-customer-display/spec.md) · L342
- [ ] [021:AC-118](../../../../specs/021-customer-display/spec.md) · L343
- [ ] [021:AC-119](../../../../specs/021-customer-display/spec.md) · L344
- [ ] [021:AC-120](../../../../specs/021-customer-display/spec.md) · L345

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 60 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `X-DISPLAY-021-T001` | P1 · T2 | BACKLOG | — | investigate · Phase 1 — Setup and decision closure · 021:T001, 021:T002 |
| `X-DISPLAY-021-T003` | P1 · T2 | BACKLOG | — | investigate · Phase 1 — Setup and decision closure · 021:T003 |
| `X-DISPLAY-021-T004` | P1 · PM | BACKLOG | — | investigate · Phase 1 — Setup and decision closure · 021:T004 |
| `X-DISPLAY-021-T005` | P2 · T2 | BACKLOG | — | verify · Phase 1 — Setup and decision closure · 021:T005, 021:T006 |
| `DISPLAY-021-T007` | P2 · T2 | BACKLOG | — | verify · Tests first · 021:T007, 021:T008, 021:T009, 021:T010 |
| `X-DISPLAY-021-T011` | P2 · T2 | BACKLOG | — | verify · Implementation · 021:T011 |
| `X-DISPLAY-021-T012` | P2 · T2 | BACKLOG | — | verify · Implementation · 021:T012, 021:T013, 021:T014, 021:T015 |
| `X-DISPLAY-021-T016` | P2 · T2 | BACKLOG | — | verify · Implementation · 021:T016, 021:T017 |
| `X-DISPLAY-021-T018` | P2 · T2 | BACKLOG | — | verify · Tests first · 021:T018, 021:T019, 021:T020, 021:T021 |
| `X-DISPLAY-021-T022` | P2 · T2 | BACKLOG | — | verify · Tests first · 021:T022, 021:T023 |
| `X-DISPLAY-021-T024` | P2 · T2 | BACKLOG | — | verify · Implementation · 021:T024, 021:T025, 021:T026, 021:T027 |
| `X-DISPLAY-021-T028` | P2 · T2 | BACKLOG | — | verify · Implementation · 021:T028, 021:T029, 021:T030, 021:T031 |
| `DISPLAY-021-T032` | P2 · T2 | BACKLOG | — | verify · Implementation · 021:T032, 021:T033 |
| `DISPLAY-021-T034` | P2 · T2 | BACKLOG | — | verify · Tests first · 021:T034, 021:T035, 021:T036, 021:T037 |
| `X-DISPLAY-021-T038` | P2 · T2 | BACKLOG | — | verify · Implementation · 021:T038, 021:T039, 021:T040, 021:T041 |
| `X-DISPLAY-021-T042` | P2 · T2 | BACKLOG | — | verify · Implementation · 021:T042 |
| `X-DISPLAY-021-T043` | P1 · T2 | BACKLOG | — | investigate · Tests first · 021:T043 |
| `X-DISPLAY-021-T044` | P2 · T2 | BACKLOG | — | verify · Tests first · 021:T044 |
| `X-DISPLAY-021-T045` | P1 · T2 | BACKLOG | — | investigate · Tests first · 021:T045, 021:T046 |
| `X-DISPLAY-021-T047` | P2 · T2 | BACKLOG | — | verify · Implementation · 021:T047, 021:T048, 021:T049, 021:T050 |
| `X-DISPLAY-021-T051` | P2 · T2 | BACKLOG | — | verify · Implementation · 021:T051 |
| `X-DISPLAY-021-T052` | P2 · T2 | BACKLOG | — | verify · Tests first · 021:T052, 021:T053, 021:T054, 021:T055 |
| `X-DISPLAY-021-T056` | P2 · T2 | BACKLOG | — | verify · Tests first · 021:T056 |
| `X-DISPLAY-021-T057` | P2 · T2 | BACKLOG | — | verify · Implementation · 021:T057, 021:T058, 021:T059, 021:T060 |
| `X-DISPLAY-021-T061` | P2 · T2 | BACKLOG | — | verify · Implementation · 021:T061, 021:T062, 021:T063, 021:T064 |
| `X-DISPLAY-021-T065` | P2 · T2 | BACKLOG | — | verify · Tests first · 021:T065, 021:T066, 021:T067, 021:T068 |
| `X-DISPLAY-021-T069` | P2 · T2 | BACKLOG | — | verify · Tests first · 021:T069 |
| `X-DISPLAY-021-T070` | P2 · T2 | BACKLOG | — | verify · Implementation · 021:T070, 021:T071, 021:T072, 021:T073 |
| `X-DISPLAY-021-T074` | P2 · T2 | BACKLOG | — | verify · Implementation · 021:T074, 021:T075 |
| `DISPLAY-021-T076` | P2 · T2 | BACKLOG | — | verify · Tests first · 021:T076, 021:T077, 021:T078, 021:T079 |
| `X-DISPLAY-021-T080` | P2 · T2 | BACKLOG | — | verify · Implementation · 021:T080, 021:T081, 021:T082, 021:T083 |
| `X-DISPLAY-021-T084` | P2 · T2 | BACKLOG | — | verify · Implementation · 021:T084 |
| `DISPLAY-021-T085` | P2 · T2 | BACKLOG | — | verify · Tests first · 021:T085, 021:T086, 021:T087, 021:T088 |
| `X-DISPLAY-021-T089` | P2 · T2 | BACKLOG | — | verify · Implementation · 021:T089, 021:T090, 021:T091, 021:T092 |
| `X-DISPLAY-021-T093` | P2 · T2 | BACKLOG | — | verify · Implementation · 021:T093 |
| `X-DISPLAY-021-T094` | P2 · T2 | BACKLOG | — | verify · Phase 10 — Cross-cutting verification and delivery · 021:T094, 021:T095, 021:T096 |
| `X-DISPLAY-021-T097` | P1 · T2 | BACKLOG | — | investigate · Phase 10 — Cross-cutting verification and delivery · 021:T097 |
| `X-DISPLAY-021-T098` | P1 · PM | BACKLOG | — | investigate · Phase 10 — Cross-cutting verification and delivery · 021:T098, 021:T099 |
| `X-DISPLAY-021-T100` | P1 · T2 | BACKLOG | — | investigate · Phase 10 — Cross-cutting verification and delivery · 021:T100 |
| `X-DISPLAY-021-T101` | P1 · PM | BACKLOG | — | investigate · Phase 10 — Cross-cutting verification and delivery · 021:T101 |
| `X-DISPLAY-021-T102` | P1 · T2 | BACKLOG | — | investigate · Phase 10 — Cross-cutting verification and delivery · 021:T102 |
| `REQ-DISPLAY-021-FR-001` | P1 · PM | BACKLOG | — | Resolve 021:FR-001, 021:FR-003, 021:FR-004, 021:FR-005, 021:FR-006, 021:FR-007 |
| `REQ-DISPLAY-021-FR-071` | P1 · PM | BACKLOG | — | Resolve 021:FR-071, 021:FR-008, 021:FR-009, 021:FR-010, 021:FR-011, 021:FR-012 |
| `REQ-DISPLAY-021-FR-013` | P1 · PM | BACKLOG | — | Resolve 021:FR-013, 021:FR-014, 021:FR-015, 021:FR-016, 021:FR-072, 021:FR-073 |
| `REQ-DISPLAY-021-FR-017` | P1 · PM | BACKLOG | — | Resolve 021:FR-017, 021:FR-018, 021:FR-019, 021:FR-020, 021:FR-021, 021:FR-022 |
| `REQ-DISPLAY-021-FR-023` | P1 · PM | BACKLOG | — | Resolve 021:FR-023, 021:FR-074, 021:FR-075, 021:FR-076, 021:FR-024, 021:FR-025 |
| `REQ-DISPLAY-021-FR-026` | P1 · PM | BACKLOG | — | Resolve 021:FR-026, 021:FR-027, 021:FR-028, 021:FR-029, 021:FR-030, 021:FR-031 |
| `REQ-DISPLAY-021-FR-032` | P1 · PM | BACKLOG | — | Resolve 021:FR-032, 021:FR-033, 021:FR-034, 021:FR-035, 021:FR-036, 021:FR-037 |
| `REQ-DISPLAY-021-FR-038` | P1 · PM | BACKLOG | — | Resolve 021:FR-038, 021:FR-077, 021:FR-078, 021:FR-079, 021:FR-080, 021:FR-081 |
| `REQ-DISPLAY-021-FR-082` | P1 · PM | BACKLOG | — | Resolve 021:FR-082, 021:FR-039, 021:FR-040, 021:FR-041, 021:FR-042, 021:FR-043 |
| `REQ-DISPLAY-021-FR-044` | P1 · PM | BACKLOG | — | Resolve 021:FR-044, 021:FR-045, 021:FR-046, 021:FR-047, 021:FR-048, 021:FR-049 |
| `REQ-DISPLAY-021-FR-050` | P1 · PM | BACKLOG | — | Resolve 021:FR-050, 021:FR-083, 021:FR-084, 021:FR-051, 021:FR-052, 021:FR-053 |
| `REQ-DISPLAY-021-FR-054` | P1 · PM | BACKLOG | — | Resolve 021:FR-054, 021:FR-055, 021:FR-056, 021:FR-057, 021:FR-058, 021:FR-059 |
| `REQ-DISPLAY-021-FR-060` | P1 · PM | BACKLOG | — | Resolve 021:FR-060, 021:FR-061, 021:FR-085, 021:FR-062, 021:FR-063, 021:FR-064 |
| `REQ-DISPLAY-021-FR-065` | P1 · PM | BACKLOG | — | Resolve 021:FR-065, 021:FR-066, 021:FR-067, 021:FR-068, 021:FR-069, 021:FR-070 |
| `REQ-DISPLAY-021-FR-086` | P1 · PM | BACKLOG | — | Resolve 021:FR-086, 021:SC-001, 021:SC-002, 021:SC-003, 021:SC-004, 021:SC-005 |
| `REQ-DISPLAY-021-SC-006` | P1 · PM | BACKLOG | — | Resolve 021:SC-006, 021:SC-007, 021:SC-008, 021:SC-009, 021:SC-010, 021:SC-011 |
| `REQ-DISPLAY-021-SC-012` | P1 · PM | BACKLOG | — | Resolve 021:SC-012, 021:SC-013, 021:SC-014, 021:SC-015, 021:SC-016, 021:SC-017 |
| `REQ-DISPLAY-021-SC-018` | P1 · PM | BACKLOG | — | Resolve 021:SC-018 |
| `DISPLAY-ACCEPT` | P2 · T2 | HELD | DISPLAY-021-T007, DISPLAY-021-T032, DISPLAY-021-T034, DISPLAY-021-T076, DISPLAY-021-T085, REQ-DISPLAY-021-FR-001, REQ-DISPLAY-021-FR-013, REQ-DISPLAY-021-FR-017, REQ-DISPLAY-021-FR-023, REQ-DISPLAY-021-FR-026, REQ-DISPLAY-021-FR-032, REQ-DISPLAY-021-FR-038, REQ-DISPLAY-021-FR-044, REQ-DISPLAY-021-FR-050, REQ-DISPLAY-021-FR-054, REQ-DISPLAY-021-FR-060, REQ-DISPLAY-021-FR-065, REQ-DISPLAY-021-FR-071, REQ-DISPLAY-021-FR-082, REQ-DISPLAY-021-FR-086, REQ-DISPLAY-021-SC-006, REQ-DISPLAY-021-SC-012, REQ-DISPLAY-021-SC-018, REST-ACCEPT, X-DISPLAY-021-T001, X-DISPLAY-021-T003, X-DISPLAY-021-T004, X-DISPLAY-021-T005, X-DISPLAY-021-T011, X-DISPLAY-021-T012, X-DISPLAY-021-T016, X-DISPLAY-021-T018, X-DISPLAY-021-T022, X-DISPLAY-021-T024, X-DISPLAY-021-T028, X-DISPLAY-021-T038, X-DISPLAY-021-T042, X-DISPLAY-021-T043, X-DISPLAY-021-T044, X-DISPLAY-021-T045, X-DISPLAY-021-T047, X-DISPLAY-021-T051, X-DISPLAY-021-T052, X-DISPLAY-021-T056, X-DISPLAY-021-T057, X-DISPLAY-021-T061, X-DISPLAY-021-T065, X-DISPLAY-021-T069, X-DISPLAY-021-T070, X-DISPLAY-021-T074, X-DISPLAY-021-T080, X-DISPLAY-021-T084, X-DISPLAY-021-T089, X-DISPLAY-021-T093, X-DISPLAY-021-T094, X-DISPLAY-021-T097, X-DISPLAY-021-T098, X-DISPLAY-021-T100, X-DISPLAY-021-T101, X-DISPLAY-021-T102 | Verify redaction, revocation, reconnect and latency on unattended display |
