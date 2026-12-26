# Feature Specification: Production orders and service materials

**Feature Branch**: `inv/6.6-production-spec`

**Created**: 2026-12-19

**Status**: Owner-Decided (2026-12-26: Q7 Shortage Option 2, Q8 Partial Refund Option 1, Salon Interruption Option 3; /speckit-plan, /speckit-tasks, /speckit-analyze refresh required before implementation)

**Input**: Owner question pack `F:/Dev/Temp/pospay-handoffs/owner-questions/inventory-pack.md`, section 6.6, all options and examples, and the 2026-12-19 answers. Binding dependencies are listed in [the plan](plan.md).

A stock manager can explain what went into each finished unit. A technician can record actual supplies independently of the agreed price. Every physical share has one owner across booking, production, sale, cancellation and refund.

## Clarifications

### Session 2026-12-19 — owner (card)

| Question | Option | Decision |
|---|---|---|
| 6.6-Q1 | 1 | Choose the consumption method per item. Existing recipes keep consuming ingredients at sale. Selling pre-produced stock takes finished units only. No automatic switch or cashier override. |
| 6.6-Q2 | 1 | Draft from a recipe or by hand. One approval with `manageInventory` issues all inputs and receives all output together. No staged issue, partial receipt, separate approver or 1170 WIP. |
| 6.6-Q3 | 1 | Allocate actual material cost over good output. Lower yield alone raises unit cost. Record identified spoilage separately as waste. Exclude labour and overhead. |
| 6.6-Q4 | 1 | Issue and receive in one warehouse. Distribute afterwards by approved stock transfer. |
| 6.6-Q5 | 1 | Full reversal only, with permission, reason, all original output still present and physical recovery of all inputs possible. |
| 6.6-Q6 | 1 | Configure default quantities per service. An authorised technician can change actual use with a reason. No automatic charge for extra use. |
| 6.6-Q7 | 3 | Reserve when the appointment is confirmed. Reduce available-to-book immediately. Cancellation releases unused holds. Physically deduct at ServiceCompleted. |
| 6.6-Q8 | 2 | On cancellation or refund after use, return only recovered materials to stock. Reclassify unrecovered cost from 5100 to 5500 without another deduction. |

### Session 2026-12-26 — Owner Approval (Q7 Shortage, Q8 Partial Refund, Salon Interruption)

- **Q7 Shortage — Option 2 (NON-DEFAULT):** Confirm the appointment, reserve only available stock, and record a pending shortage deficit alert for manager replenishment before execution (e.g., reserve 40 ml and alert for 60 ml missing).
- **Q8 Partial Refund — Option 1:** Resolve the whole service occurrence’s material disposition once at the first accepted linked quantity refund; do not duplicate the 5100 to 5500 reclassification on subsequent refunds.
- **Salon Interruption — Option 3 (NON-DEFAULT):** Allow direct cancellation after `arrived`, returning 100% of reserved materials to stock by default; log any wasted or consumed portion manually later via 027.

## Decision boundary

The original 2026-12-19 answers are unchanged. The follow-up cards below govern this revision.

| Card | Approved rule and affected cases |
|---|---|
| Q7 Shortage | **Owner (Walid), 2026-12-26 — Option 2 (NON-DEFAULT).** Confirm the appointment, reserve only available stock, and record a pending shortage deficit alert for manager replenishment before execution (e.g., reserve 40 ml and alert for 60 ml missing). FR-013, AC-033, AC-034, AC-036, AC-081. |
| Q8 Partial Refund | **Owner (Walid), 2026-12-26 — Option 1.** Resolve the whole service occurrence’s material disposition once at the first accepted linked quantity refund; do not duplicate the 5100 to 5500 reclassification on subsequent refunds. AC-049. |
| Salon Interruption | **Owner (Walid), 2026-12-26 — Option 3 (NON-DEFAULT).** Allow direct cancellation after `arrived`, returning 100% of reserved materials to stock by default; log any wasted or consumed portion manually later via 027. AC-090. |

Refresh `/speckit-plan`, `/speckit-tasks`, and `/speckit-analyze` for Q7 Shortage Option 2 and Salon Interruption Option 3 before implementation.

## User Scenarios & Testing *(mandatory)*

Each story includes a direct scenario and cites its additional requirement scenarios by ID. Each scenario starts fresh with scoped access, applicable ordinary posting enabled, zero unrelated commitments and sufficient eligible stock unless stated. Quantities are base units unless labelled. All money is KWD to three decimals. Every refusal preserves all parent state, stock, holds, allocations, journal entries, receipts and notifications. Successful HTTP responses have no error code.

### User Story 1 - Choose one source at sale (Priority: P1)

As a restaurant manager I want each sale to consume either ingredients or ready stock so that my counts match the kitchen.

**Why this priority**: Prevents double issues from the first cutover.

**Independent Test**: Sell two jars against each mode from separate seeded balances.

**Acceptance Scenarios**

- **AC-064** **Given** a sale-time order for 2 jars from 2.000 kg at KWD 3.000/kg, **When** the kitchen has already issued 0.400 kg and both bills settle, **Then** HTTP 200 per bill, 1.600 kg remains and total COGS is KWD 1.200 once.
- Also verify FR-001 (AC-001, AC-002, AC-003, AC-004), FR-002 (AC-005, AC-006, AC-007, AC-070).

### User Story 2 - Make and distribute stock (Priority: P1)

As a stock manager I want to approve the actual yield and see where its cost went.

**Why this priority**: Makes finished stock available with a defensible cost.

**Independent Test**: Approve a draft with a yield shortfall, inspect the lot and ship part to a branch.

**Acceptance Scenarios**

- **AC-065** **Given** 5.000 kg worth KWD 6.000 and no loaves, **When** a recipe draft for 20 loaves is approved after its ingredient revision changes, **Then** HTTP 409 `PRODUCTION_CHANGED`, 5.000 kg remains and 0 loaves are received.
- Also verify FR-003 (AC-008, AC-009, AC-071), FR-004 (AC-010, AC-011, AC-012), FR-005 (AC-013, AC-014, AC-015, AC-077), FR-006 (AC-016, AC-017, AC-076), FR-007 (AC-018, AC-019), FR-008 (AC-020, AC-021), FR-009 (AC-022, AC-023, AC-072, AC-073, AC-074).

### User Story 3 - Undo an incorrect run (Priority: P2)

As a manager I want to reverse an intact run without inventing recoverable stock.

**Why this priority**: Protects historical values during correction.

**Independent Test**: Seed two posted runs, sell from one and try both reversals.

**Acceptance Scenarios**

- **AC-066** **Given** 10 jars worth KWD 6.000 made from 2.000 kg, **When** a manager reverses the intact run and retries the same key, **Then** HTTP 200 twice, 0 jars, 2.000 kg restored at KWD 6.000 only once.
- Also verify FR-010 (AC-024, AC-025, AC-026, AC-027), FR-011 (AC-028, AC-029, AC-075).

### User Story 4 - Promise available materials (Priority: P1)

As a scheduler I want confirmation to secure supplies across services and release them when no longer needed.

**Why this priority**: Avoids conflicting bookings.

**Independent Test**: Confirm two visits against 100 g, then cancel the first and retry.

**Acceptance Scenarios**

- **AC-067** **Given** 100 g worth KWD 3.000 and two service lines needing 30 g and 50 g, **When** the same confirmation is retried, **Then** HTTP 200 twice, 100 g on hand, 20 g free and KWD 0.000 issued.
- Also verify FR-012 (AC-030, AC-031, AC-032, AC-078, AC-079), FR-013 (AC-033, AC-034), FR-014 (AC-035, AC-036, AC-037, AC-080, AC-081).

### User Story 5 - Record actual use once (Priority: P1)

As a technician I want to explain extra use without changing the agreed bill.

**Why this priority**: Determines stock and gross profit at completion.

**Independent Test**: Complete a seeded visit and a workshop job, then invoice each.

**Acceptance Scenarios**

- **AC-068** **Given** 100 g worth KWD 3.000 with 60 g reserved, **When** the authorised performer records zero actual use with a reason, **Then** HTTP 200, all 100 g free and KWD 0.000 cost.
- Also verify FR-015 (AC-038, AC-039, AC-040), FR-016 (AC-041, AC-042, AC-043), FR-017 (AC-044, AC-045, AC-046, AC-082, AC-083).

### User Story 6 - Account for cancelled or refunded work (Priority: P2)

As an accountant I want to distinguish recoverable supplies from waste after use.

**Why this priority**: Keeps refund, inventory and expense totals reconcilable.

**Independent Test**: Seed one completed service and reconcile full loss, partial recovery and full recovery independently.

**Acceptance Scenarios**

- **AC-069** **Given** 100 g worth KWD 3.000 with 80 g held for an in_progress workshop job, **When** an authorised cancellation records interrupted use of 40 g with reason and no recovery, **Then** HTTP 200, 60 g free, 0 g held, KWD 1.200 waste and KWD 0.000 net COGS.
- Also verify FR-018 (AC-047, AC-048, AC-049, AC-090), FR-019 (AC-050, AC-051, AC-052, AC-053, AC-086, AC-087), FR-020 (AC-054, AC-055, AC-056).

### Edge Cases

- For every story apply the final three cross-cutting requirements as well. Any missing historical ownership blocks compensation with HTTP 409 `STOCK_LEDGER_INCONSISTENT`.
- A service refund means an accepted refund attributed to a service occurrence. Even a partial financial refund triggers disposition of that occurrence once. A price correction without a service refund, an unused deposit refund and unrelated goods returns have no material effect.
- Workshop `in_progress` interruption keeps its documented use-and-disposition path. Under Salon Interruption Option 3 (2026-12-26), an authorised salon cancellation after `arrived` releases 100% of reserved materials back to available stock by default; record any consumed or wasted portion separately later via 027 manual waste. Salon cancellation remains unavailable after `completed`. Parent no-show, payment and deposit rules remain in force.
- A lower yield with no identified spoilage is normal production. With no good output, use the separate waste workflow for actual loss.

## Requirements *(mandatory)*

### Functional Requirements

#### FR-001 · US1

The manager must select one method per item. Preserve legacy sale-time recipes and reject attempts to override the method on a sale.

- **AC-001** **Given** a legacy sauce recipe for 0.200 kg per jar and 2.000 kg at KWD 3.000/kg, **When** two jars sell for KWD 2.400 after upgrade, **Then** HTTP 200, 1.600 kg remains, COGS KWD 1.200 and zero finished issues.
- **AC-002** **Given** 10 ready jars worth KWD 6.000 and 2.000 kg raw, **When** two sell for KWD 2.400, **Then** HTTP 200, 8 jars worth KWD 4.800 and 2.000 kg raw remain, COGS KWD 1.200.
- **AC-003** **Given** 0 ready jars and 2.000 kg raw, **When** a cashier supplies a recipe override on a KWD 1.200 sale, **Then** HTTP 400 `VALIDATION_FAILED`, both counts unchanged. Without override and without negative authority return 400 `INSUFFICIENT_STOCK`.
- **AC-004** **Given** an eligible recipe item with 0 jars and 2.000 kg worth KWD 6.000, **When** a manager selects ready stock and a normal KWD 1.200 sale follows, **Then** HTTP 200 on change then 400 `INSUFFICIENT_STOCK`, 2.000 kg unchanged.

#### FR-002 · US1

Pin the method and applicable immutable recipe revision to demand through kitchen, split, settlement and return. Guard method, recipe, component and tracking writers against invalidating active demand or stranding stock.

- **AC-005** **Given** 10 ready jars worth KWD 6.000, **When** two split bills each settle one jar and one is physically returned, **Then** HTTP 200 per action, 9 jars worth KWD 5.400, net COGS KWD 0.600, 0 kg ingredients issued.
- **AC-006** **Given** 1 ready jar worth KWD 0.600 or an open split claiming it, **When** the manager selects sale-time consumption, **Then** HTTP 409 `PRODUCTION_MODE_IN_USE`, method unchanged, KWD 0.000 posted.
- **AC-007** **Given** 10 ready jars worth KWD 6.000, **When** one sent portion is marked made and discarded before issue, **Then** HTTP 200, 9 jars, KWD 0.600 waste, no ingredient issue.
- **AC-070** **Given** an open split pinned to 0.200 kg per jar, **When** staff change ingredients, detach, relink, disable or delete the recipe, change method or disable tracking, **Then** each returns 409 `PRODUCTION_MODE_IN_USE`. Settling two jars consumes 0.400 kg once. Missing pinned proof instead gives 409 `STOCK_LEDGER_INCONSISTENT`.

#### FR-003 · US2

Save editable manual or recipe drafts with expected yield and actuals. Only ready-stock outputs qualify. Drafts have no physical or financial effect. Managers can cancel an abandoned draft with version and reason, retaining history and freeing its method guard.

- **AC-008** **Given** 5.000 kg flour worth KWD 6.000 and zero loaves, **When** a manager drafts 20 loaves manually or scales a 10-loaf recipe by two, then edits the draft, **Then** HTTP 201 then 200, 5.000 kg free, zero loaves, KWD 0.000 posted.
- **AC-009** **Given** a sale-time recipe with 2.000 kg worth KWD 6.000, **When** a production draft targets that item, **Then** HTTP 409 `PRODUCTION_MODE_REQUIRED`, 2.000 kg remains.
- **AC-071** **Given** an unused draft blocking a method change, **When** a manager cancels with version and reason and retries the key, **Then** both responses are 200, one terminal cancellation, no posting, and the otherwise valid switch succeeds. A fresh approval of the cancelled version gives 409 `PRODUCTION_CHANGED`.

#### FR-004 · US2

Require manageInventory for production. Approve the entire draft once, with positive actual inputs and good output.

- **AC-010** **Given** a draft for 5.000 kg flour worth KWD 6.000, **When** the manager approves 20 good loaves, **Then** HTTP 200, 0.000 kg and 20 loaves worth KWD 6.000 on 1140, KWD 0.000 WIP.
- **AC-011** **Given** a draft requiring 5.000 kg worth KWD 6.000, **When** an operator without manageInventory approves, **Then** HTTP 403 `FORBIDDEN`, draft stays open and 0 loaves received.
- **AC-012** **Given** 5.000 kg worth KWD 6.000, **When** approval declares zero good output or a partial stage, **Then** HTTP 400 `VALIDATION_FAILED`, 5.000 kg remains.

#### FR-005 · US2

Convert exact quantities and aggregate compatible contributions before checking precision. Refuse unavailable inputs and forged costs.

- **AC-013** **Given** 1.000 kg at KWD 4.000/kg, **When** one 2.5000 g contribution is posted alone, **Then** HTTP 400 `UOM_QTY_NOT_REPRESENTABLE`, 1.000 kg remains. Together two such contributions give 200, 0.995 kg remains and KWD 0.020 enters output.
- **AC-014** **Given** 4.000 kg worth KWD 4.800, **When** approval needs 5.000 kg, **Then** HTTP 400 `INSUFFICIENT_STOCK`, 4.000 kg and 0 loaves remain.
- **AC-015** **Given** 5.000 kg worth KWD 6.000, **When** a client supplies KWD 7.000 as computed cost, **Then** HTTP 400 `STOCK_LEDGER_FIELDS_READ_ONLY`, 5.000 kg remains.
- **AC-077** **Given** an otherwise valid explicit physical posting, **When** a good is untracked, a direct ledger quantity or direct resulting balance exceeds 999999999.999, or 018 conversion or its cumulative quantity overflows, **Then** respectively 400 `STOCK_TRACKING_DISABLED`, 400 `STOCK_QUANTITY_OVERFLOW` or 400 `UOM_QTY_OVERFLOW`. No partial postings.

#### FR-006 · US2

Allocate actual productive cost to good output only. Post identified waste once with its reason and typed parent evidence. Enforce source control across production, services and ready-stock losses.

- **AC-016** **Given** 2.000 kg worth KWD 8.000 and expected yield 10, **When** 8 good jars result without recorded spoilage, **Then** HTTP 200, 0.000 kg remains, 8 jars at KWD 1.000 each, KWD 0.000 waste.
- **AC-017** **Given** 2.000 kg worth KWD 8.000, **When** 1.750 kg goes into 7 jars and 0.250 kg is separately declared spoiled, **Then** HTTP 200, 0.000 kg remains, KWD 7.000 output plus KWD 1.000 on 5500, one disposal.
- **AC-076** **Given** production spoilage, included service loss, or ready stock discarded before or after issue, each worth KWD 1.000 with posting enabled, **When** reported and independently reversed, **Then** each fixture reports one loss and one 5500 debit of 1.000, one total outbound issue, and 409 `WASTE_SOURCE_CONTROLLED` on reversal. Reclassification adds no movement.

#### FR-007 · US2

Keep all legs in the same warehouse and preserve the normal transfer approval and receipt process.

- **AC-018** **Given** 5.000 kg worth KWD 10.000 at Central, **When** approval targets another warehouse, **Then** HTTP 400 `VALIDATION_FAILED` for the forbidden `targetWarehouseId`, 5.000 kg stays at Central, branch receives 0.
- **AC-019** **Given** 20 jars worth KWD 10.000 produced at Central, **When** an approved transfer ships and the branch receives 8, **Then** HTTP 200 per transition, Central 12 worth KWD 6.000, branch 8 worth KWD 4.000.

#### FR-008 · US2

Pick eligible lots by FEFO and cost independently by FIFO. Record tracked output identities and trace them to all input shares.

- **AC-020** **Given** older lot A of 1.000 kg for KWD 2.000 and earlier-expiring newer B of 1.000 kg for KWD 3.000, **When** 1.000 kg makes 2 tracked jars in dated lot C, **Then** HTTP 200, B empty, A physically intact, C links to B and carries KWD 2.000, remaining input cost KWD 3.000.
- **AC-021** **Given** only 1.000 kg expired worth KWD 2.000, **When** approval requests that lot, **Then** HTTP 409 `BATCH_EXPIRED`, 1.000 kg remains and 0 jars received.

#### FR-009 · US2

Preserve exact acquisition value through indivisible yields. Apply dedicated physical rounding per movement even if ordinary posting is suppressed. Settle existing FIFO deficits oldest first under 028 §3.8, separating ordinary price adjustments, monetary settlement and physical rounding.

- **AC-022** **Given** 1 unit costing KWD 10.000 with zero input rounding, **When** 24 units are produced, **Then** HTTP 200, 0 inputs, 24 outputs carry KWD 10.000, display KWD 0.417 each, Inventory debit and 5910 credit KWD 0.008 once.
- **AC-023** **Given** the same 1 unit worth KWD 10.000 with no valid 5910 mapping, **When** 24 units are requested, **Then** HTTP 409 `STOCK_ROUNDING_ACCOUNT_UNAVAILABLE`, 1 input remains, 0 outputs.
- **AC-072** **Given** a posted deficit of 24 units at KWD 0.400 each, **When** approval receives 24 for KWD 10.000 (V 10.008), **Then** 200 leaves zero units and zero finished Inventory. Post Dr 5100 Cr 1140 for 0.400 additional sale cost and separately 0.008 settlement. Only receipt D credits 5910 by 0.008 against 1140. With suppressed sale COGS omit only the 0.400 pair. At actual 9.600 instead, both corrections and receipt D are zero.
- **AC-073** **Given** the same deficit, **When** 12 units arrive for KWD 4.200 instead, **Then** 200 leaves −12, KWD 4.800 provisional cost open, Dr 1140 Cr 5100 for 0.600, zero 5910. Conversely receiving 24 for 10.000 against −12 leaves 12 free with A 5.000 and V 5.004, additional COGS 0.200 and settlement debit 0.004.
- **AC-074** **Given** AC-072 with required settlement accounts unusable or match evidence unresolved, **When** approval runs, **Then** respectively 409 `FIFO_SETTLEMENT_ACCOUNT_UNAVAILABLE` or 409 `FIFO_COST_ADJUSTMENT_UNRESOLVED` retains −24, KWD 9.600 provisional cost, inputs and draft. Zero corrections require no settlement mapping.

#### FR-010 · US3

Require manageInventory, a reason and verified full recovery. Reverse the original movements, costs and rounding once.

- **AC-024** **Given** all 24 original units from KWD 10.000 of recoverable material, **When** a manager confirms recovery with a reason, **Then** HTTP 200, 0 outputs, 1 input restored at KWD 10.000, Dr 5910 Cr Inventory KWD 0.008.
- **AC-025** **Given** 10 jars worth KWD 6.000, **When** a manager omits the reason or requests reversal of 8, **Then** HTTP 400 `VALIDATION_FAILED`, 10 jars remain.
- **AC-026** **Given** 10 jars worth KWD 6.000, **When** a manager cannot recover every input or the run includes irreversible spoilage, **Then** HTTP 409 `PRODUCTION_INPUT_NOT_RECOVERABLE`, 10 jars remain.
- **AC-027** **Given** 10 intact jars worth KWD 6.000, **When** a user lacking manageInventory submits a complete reversal, **Then** HTTP 403 `FORBIDDEN`, 10 jars remain.

#### FR-011 · US3

Require proof that the original output is intact and uncommitted. Equal replacement stock cannot satisfy a reversal.

- **AC-028** **Given** 10 jars worth KWD 6.000, **When** 2 sell, ship or feed another recipe before reversal, **Then** HTTP 409 `PRODUCTION_OUTPUT_UNAVAILABLE`, 8 remain worth KWD 4.800. Adding 2 unrelated jars does not restore eligibility.
- **AC-029** **Given** 10 jars worth KWD 6.000 with 1 reserved, **When** reversal is attempted, **Then** HTTP 409 `PRODUCTION_OUTPUT_UNAVAILABLE`, 10 on hand, 9 free.
- **AC-075** **Given** a full or partial deficit match from AC-072 or AC-073, **When** reversal is requested even after replenishment, **Then** 409 `PRODUCTION_OUTPUT_UNAVAILABLE` preserves all matches and remaining stock.

#### FR-012 · US4

Configure default material quantities per service. Snapshot them at confirmation, select the first active site by creation time then ID in that branch and count the hold once in every availability check. Require exact base scale per independently actionable occurrence before pooling availability.

- **AC-030** **Given** 100 g dye worth KWD 3.000 and a KWD 12.000 appointment needing 80 g, **When** staff save the default, schedule, then confirm, **Then** HTTP 200 on save, 201 on booking with 100 g free, 200 on confirmation with 20 g free, 100 g on hand and KWD 0.000 posted.
- **AC-031** **Given** 100 g with 80 g reserved for a KWD 12.000 visit, **When** the default changes to 60 g and a sale requests 30 g without negative authority, **Then** HTTP 200 on edit then 400 `INSUFFICIENT_STOCK`, 80 g still held, 20 g free.
- **AC-032** **Given** a service without defaults, 100 g worth KWD 3.000, **When** staff confirm and complete the KWD 12.000 visit, **Then** HTTP 200 per transition, 100 g free throughout and KWD 0.000 cost.
- **AC-078** **Given** A holds the tenant default and B has an older inactive site and two active sites tied on creation time, **When** each branch confirms an 80 g visit, **Then** 200 holds only in the respective first active sites by creation time then ID. No active site gives 400 `WAREHOUSE_REQUIRED`. Deactivating B's pinned site before use gives 404 `WAREHOUSE_NOT_FOUND` and preserves the hold.
- **AC-079** **Given** two separately removable services needing 2.5000 g each of a kg-based item, **When** confirmed together, **Then** 400 `UOM_QTY_NOT_REPRESENTABLE` and no holds. Confirm two 5.0000 g lines instead (200, 0.010 kg held). In separate fixtures replacing one with 2.5000 g or completing with that actual and reason gives the same 400 and keeps both holds. A permitted removal of one valid line leaves exactly 0.005 kg held.

#### FR-013 · US4

Under Q7 Shortage Option 2 (NON-DEFAULT), confirmation or replacement succeeds on valid demand even when supply is short. Reserve only currently eligible available stock (`min(required, available)`, never negative), and record a pending deficit alert (`required`, `reserved`, `missing`) for manager replenishment before execution. For 100 ml required and 40 ml available, confirm, reserve 40 ml and alert for 60 ml missing. Serialize competing claims so combined reservations never exceed eligible supply. `ServiceCompleted` (FR-016) still enforces physical availability (`INSUFFICIENT_STOCK`).

- **AC-033** **Given** 60 g available and a KWD 12.000 visit needing 80 g plus 1 available glove, **When** staff confirm, **Then** HTTP 200 confirms the appointment, reserves 60 g (0 g free) and 1 glove, records a pending shortage deficit alert for 20 g missing for manager replenishment, and posts KWD 0.000.
- **AC-034** **Given** 100 g and two KWD 12.000 visits needing 80 g each, **When** confirmed concurrently, **Then** both return HTTP 200 in serialized order: first reserves 80 g with no shortage, second reserves the remaining 20 g (0 g free) and records a pending deficit alert for 60 g missing. Total held is 100 g; KWD 0.000 posted.

#### FR-014 · US4

Release unused holds on valid cancellation or no-show. Move confirmed demand atomically and transfer ownership to the linked workshop job once. Refit service and part claims atomically on creation and all edits. Preserve historical parents and release or hand back unused holds before deletion.

- **AC-035** **Given** 100 g with 80 g held for a KWD 12.000 appointment, **When** the appointment is cancelled or marked no-show under parent rules, **Then** HTTP 200, 100 g free, 0 g held, KWD 0.000 material cost.
- **AC-036** **Given** 80 g held from 100 g at A for KWD 12.000 and 60 g free at B, **When** a confirmed visit moves to B under a permitted parent branch change, **Then** HTTP 200 releases A’s 80 g hold (100 g free), reserves B’s available 60 g (0 g free), and records a 20 g pending deficit alert at B. After replenishing B to 90 g on hand, replenishment and completion proceed subject to FR-016.
- **AC-037** **Given** 5 L with 4 L held for a KWD 20.000 workshop visit, **When** staff convert to a work order, **Then** HTTP 200, 4 L held once, 1 L free, KWD 0.000 issued.
- **AC-080** **Given** a converted draft owning 4 L for a confirmed appointment, **When** authorised deletion succeeds, **Then** 200 restores exactly that 4 L hold to the appointment and retains the retired job link. Deleting an eligible recurring series with two 1 L holds releases 2 L with history intact. One consumed child instead gives 409 `RESOURCE_HAS_HISTORY` with no detach or release.
- **AC-081** **Given** 5 L and a converted job holding 4 L across an unchanged 2 L booked service and an added 2 L service, **When** staff replace the added line with a 1 L service, **Then** 200 leaves 2 L free. Replacing the added line with a 6 L service gives HTTP 200, reserves only the eligible stock (3 L in this fixture) and records a 3 L pending shortage deficit alert. Conflicting part claims on creation or edit give 409 `MATERIAL_OWNERSHIP_CONFLICT`. After completion service and part changes or removal give 409 `RESOURCE_HAS_HISTORY`.

#### FR-015 · US5

Use the snapshot by default. Permit only authorised technicians to change actual quantities with a reason. Keep price and commission basis unchanged.

- **AC-038** **Given** 100 g at KWD 0.030/g with 60 g held for KWD 15.000, **When** the authorised performer completes using 80 g with a reason, **Then** HTTP 200, 20 g remain, 0 g held, Dr 5100 Cr 1140 KWD 2.400, bill KWD 15.000.
- **AC-039** **Given** 100 g with 60 g held for KWD 15.000, **When** 80 g is submitted without authority or independently without a reason, **Then** HTTP 403 `FORBIDDEN` for missing authority or 400 `MATERIAL_REASON_REQUIRED` for missing reason, 100 g remains and 60 g stays held.
- **AC-040** **Given** 100 g with 60 g held at KWD 0.030/g, **When** completion accepts defaults or records 40 g with a reason, **Then** HTTP 200, respectively 40 g free and KWD 1.800 cost or 60 g free and KWD 1.200 cost. Both release the entire hold.

#### FR-016 · US5

Revalidate physical eligibility at ServiceCompleted, credit only the owned hold and keep the previous state on failure. Arrival and payment alone cannot consume supplies.

- **AC-041** **Given** 100 g with 60 g held for this KWD 15.000 visit and 30 g for another, **When** staff arrive and request 80 g at completion, **Then** HTTP 200 on arrival with 100 g intact then 400 `INSUFFICIENT_STOCK`, both holds remain and KWD 0.000 cost.
- **AC-042** **Given** 100 g with 60 g reserved for a KWD 15.000 service, **When** the only lot expires before completion of 60 g, **Then** HTTP 409 `BATCH_EXPIRED`, 100 g retained, 60 g still held, KWD 0.000 cost.
- **AC-043** **Given** 100 g at KWD 0.030/g and an arrived KWD 15.000 visit using 80 g, **When** checkout occurs before completion then completion succeeds, **Then** HTTP 200 per action, 100 g then 20 g on hand, KWD 2.400 cost once.

#### FR-017 · US5

Distinguish included service supplies from billed workshop parts. Direct jobs and unbooked service sales must complete once without requiring an appointment. Preserve occurrence identity through billing and return. Both workshop invoice paths complete unfinished work under the [same matrix](contracts/services.md#completion-and-billing).

- **AC-044** **Given** 5 L costing KWD 10.000 for a workshop job, **When** completion uses 4 L included, then invoicing collects KWD 20.000, **Then** HTTP 200 per step, 1 L remains, KWD 8.000 direct COGS once, KWD 0.000 WIP or parts charge.
- **AC-045** **Given** 5 L worth KWD 10.000, **When** the same 4 L claim appears as included material and billed work_order_parts, **Then** HTTP 409 `MATERIAL_OWNERSHIP_CONFLICT`, 5 L unchanged, KWD 0.000 issued.
- **AC-046** **Given** 100 g worth KWD 3.000, **When** an unbooked KWD 15.000 service completes at final sale with 60 g default, **Then** HTTP 200, 40 g remain and KWD 1.800 COGS once.
- **AC-082** **Given** an arrived salon appointment with two identical KWD 15.000 services for one customer, no deposit, two distinct positions using 20 g each at KWD 0.030/g, **When** POS bills before completion, staff complete and the customer returns only the second line with no recovery, **Then** 200 at each step, zero checkout issue, 40 g issued once, KWD 0.600 retained COGS and 0.600 waste. Duplicate or swapped occurrence IDs give 409 `MATERIAL_OWNERSHIP_CONFLICT`.
- **AC-083** **Given** a workshop service with null invoice item ID using 4 L worth KWD 8.000, **When** either invoice route accepts draft, confirmed, in_progress or completed, **Then** 200 links the exact job line, ends invoiced and records one lifetime issue and KWD 8.000 COGS. Only the first three perform completion. Missing required completion authority gives 403 `FORBIDDEN` without sale or issue.

#### FR-018 · US6

On a post-use cancellation or service refund, reclassify unrecovered historical cost once, separately from tender settlement.

- **AC-047** **Given** 20 g left after 80 g used for KWD 2.400, **When** a KWD 15.000 completed workshop job is validly cancelled or a completed service is fully refunded with 0 g recovered, **Then** HTTP 200, 20 g remain, Dr 5500 Cr 5100 KWD 2.400, zero stock movements and KWD 0.000 new rounding.
- **AC-048** **Given** an invoiced job cancelled with its sale voided, 20 g left and KWD 2.400 already reclassified, **When** a later KWD 15.000 return is attempted, **Then** HTTP 400 `Cannot process return against a voided sale`, 20 g remain, waste still KWD 2.400, KWD 0.000 further refund or cost entries.
- **AC-049** **Given** 20 g left after one service (quantity 1.000, fully paid at KWD 15.000 on one tender without discounts or tax) used 80 g costing KWD 2.400, **When** the first linked service refund returns 0.500 for KWD 7.500 and none is recovered, **Then** HTTP 200, 20 g left, classify KWD 2.400 once. Under owner-approved Q8 Partial Refund Option 1 (2026-12-26), the remaining 0.500 returns KWD 7.500 and adds KWD 0.000 waste. Total refund is capped at KWD 15.000, with commission reversed cumulatively by the parent.
- **AC-090** **Given** an arrived salon appointment with 80 g held from 100 g before completion, **When** authorised staff cancel directly after arrival, **Then** HTTP 200 cancels the appointment and releases 100% of the hold (80 g), leaving 100 g free, 0 g held and KWD 0.000 automatic COGS or waste. Log any actually wasted or consumed portion (e.g., 40 g) manually later via 027. After `completed`, cancellation still returns 409 `APPOINTMENT_CHANGED`; disposition follows a permitted linked refund or void.

#### FR-019 · US6

Restore only documented physical returns at the original cost. Allocate financial entitlement cumulatively per original movement under 025 FR-082 and 028 §3.6 independently of returned lots. Restore original priority on true full void and front priority on restock. Split recovery and waste by saved entitlement and cap the cumulative disposition.

- **AC-050** **Given** 20 g left after 80 g used for KWD 2.400, **When** 20 g physically returns on refund and 60 g is lost, **Then** HTTP 200, 40 g remain, Dr 1140 KWD 0.600 and Dr 5500 KWD 1.800 against Cr 5100 KWD 2.400.
- **AC-051** **Given** 20 g left after use of 80 g for KWD 2.400, **When** all 80 g physically returns after the current price doubles, **Then** HTTP 200, 100 g on hand, KWD 2.400 restored and KWD 0.000 waste.
- **AC-052** **Given** 20 g left after use of 80 g for KWD 2.400, **When** 81 g is claimed back, **Then** HTTP 400 `RETURN_ITEM_OVER_QUANTITY`, 20 g remain and KWD 0.000 refunded.
- **AC-053** **Given** 20 g left after use of 80 g for KWD 2.400, **When** an unrelated product is refunded on the same bill, **Then** HTTP 200, 20 g remain, KWD 2.400 service COGS retained.
- **AC-086** **Given** 4 units issued from two FIFO layers (2 for KWD 1.001 with V 1.002 and 2 for 3.000 with V 3.000), **When** two units physically return from the last FEFO lot first, **Then** 200 restores A 2.001 and V 2.002 at the FIFO front, Dr 1140 Cr 5910 for 0.001, with 2.000 lost. Reversing physical lot choice preserves money. A true full void instead restores A 4.001, V 4.002 at original priorities.
- **AC-087** **Given** 80 g issued across A 20 g and B 60 g, **When** recovery requests 21 g from A, a foreign batch or 81 g overall, **Then** respectively 400 `BATCH_RETURN_OVER_QUANTITY`, 400 `BATCH_REFERENCE_INVALID` or 400 `RETURN_ITEM_OVER_QUANTITY`. Line excess takes priority over lot excess. Preview and commit agree.

#### FR-020 · US6

Preserve posting policy and historical accounts. Roll back the whole parent operation on missing required mappings or posting failure.

- **AC-054** **Given** 20 g left after 80 g used for KWD 2.400 with ordinary posting suppressed, **When** a refund records no recovery after posting is enabled, **Then** HTTP 200, 20 g remain, KWD 2.400 measured waste and KWD 0.000 ordinary GL.
- **AC-055** **Given** 20 g left and posted KWD 2.400 COGS, **When** a refund with loss lacks a valid 5500 mapping, **Then** HTTP 409 `STOCK_ADJUSTMENT_ACCOUNT_UNAVAILABLE`, 20 g remain, KWD 2.400 COGS intact.
- **AC-056** **Given** 20 g left after KWD 2.400 of use, **When** the final required voucher fails during a refund returning 20 g, **Then** HTTP 500 `GL_POSTING_FAILED`, 20 g remain, KWD 0.000 refunded.

#### FR-021 · All stories

Isolate every operation, replay and read by tenant and authorised company, business and branch. Restrict costs independently. Freeze both historical endpoints and permit protected deletion only through scoped tenant erasure.

- **AC-057** **Given** tenant A has 100 g worth KWD 3.000, **When** tenant B requests A’s order or supplies A’s material ID, **Then** HTTP 404 `ROW_NOT_FOUND` on the new source route or 404 `ITEM_NOT_FOUND` on material lookup, A keeps 100 g, no disclosure.
- **AC-058** **Given** 100 g worth KWD 3.000, **When** an operator requests a forbidden branch or reads an allowed order without viewReports, **Then** HTTP 403 `BRANCH_OUT_OF_SCOPE` for explicit branch or 200 for allowed detail with quantities only, 100 g unchanged, cost absent.
- **AC-088** **Given** a salon move or stock transfer from A to B, **When** an actor lacks either branch, **Then** the salon move gives 404 `NOT_FOUND` and an explicit forbidden stock branch gives 403 `BRANCH_OUT_OF_SCOPE`. Both grants allow the move. Revocation blocks replay under the parent concealment rules. Reassigning B's warehouse to C preserves B history, grants C no historical rows and conflicting new postings give 409 `BRANCH_MISMATCH`.
- **AC-089** **Given** isolated tenants T1 and T2 with 10 units worth KWD 10.000 and 20.000 respectively, **When** direct cross-tenant references and unscoped reads are attempted, **Then** composite FKs reject the writes and forced RLS exposes no foreign rows. Privileged fixture erasure of T1 removes every T1 dependant while T2 retains 10 units, KWD 20.000 and all links.

#### FR-022 · All stories

Make commands replay-safe across retries and simultaneous state changes. Require durable uniqueness by tenant, operation scope and key, actor and membership binding, and a full intent fingerprint. Follow the [global lock order](plan.md#phase-1--transaction-design), reject stale writes and roll back every leg on failure.

- **AC-059** **Given** 5.000 kg worth KWD 6.000, **When** approval of 20 loaves is retried with the same key and body, **Then** HTTP 200 both times, 0.000 kg and 20 loaves, KWD 6.000 once. A changed body gives 422 `IDEMPOTENCY_CONFLICT`.
- **AC-060** **Given** 5.000 kg worth KWD 6.000, **When** two distinct keys approve the same version, **Then** HTTP 200 for one and HTTP 409 for the other with `PRODUCTION_CHANGED`, 20 loaves and KWD 6.000 once.
- **AC-061** **Given** 5.000 kg worth KWD 6.000, **When** receipt persistence fails after issue preparation, **Then** HTTP 500 `STOCK_POSTING_FAILED`, draft, 5.000 kg, 0 loaves and KWD 0.000 committed.
- **AC-084** **Given** two independent connections and a linked job, **When** each side goes first in conversion versus booking change, job cancellation versus invoice, parts edit versus completion, POS versus direct invoice versus normal completion (each pair), or funded return versus deposit action, **Then** each result matches a serial order, no deadlock or lock timeout, at most one invoice, one issue per completed occurrence and no stranded hold. A losing stale write or invalid transition retains its parent refusal.
- **AC-085** **Given** an accepted workshop write and expired HTTP cache, **When** retried under the same key, **Then** exact replay returns the saved status and IDs without posting. Changing body, resource or version independently gives 422 `IDEMPOTENCY_CONFLICT`. Another actor or membership gets 403 `FORBIDDEN`. Missing key on a required write gives 400 `VALIDATION_FAILED`.

#### FR-023 · All stories

Show scoped history, audit links and net costs without duplicating split shares. Support both interface directions on all changed screens.

- **AC-062** **Given** 20 g left after KWD 2.400 lost across two lots, **When** a permitted analyst reads waste and profit reports, **Then** HTTP 200, one KWD 2.400 waste expense, KWD 0.000 remaining service COGS, 20 g unchanged.
- **AC-063** **Given** 10 jars worth KWD 6.000, **When** an authorised manager opens history at 390, 820, 1024 and 1440 px in Arabic and English, **Then** HTTP 200, all 10 jars and KWD 6.000 visible with Latin digits, no page overflow, table columns accessible and targets at least 44 px below 1024 px.

### Key Entities

- Item method, versioned recipe or manual draft, production order, productive input, separate spoilage, good output lot and reversal evidence.
- Service material default, service occurrence, immutable billing and return links, appointment commitment, actual use and recovery or loss decision.
- Existing scoped movements, batches, serials, transfer documents, cost allocations, waste events, vouchers and command receipts link to the responsible operation.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001** Every tested sale consumes exactly one source. Reconcile 10 jars made and 2 sold to 8 remaining and KWD 1.200 cost of sales.
- **SC-002** In every run, productive cost plus separate waste equals actual input cost to the last fils. Every eligible full reversal restores original quantities and value.
- **SC-003** No two confirmations promise the same supplies. Every unused cancellation restores the full reserved quantity.
- **SC-004** Every completed service in the test matrix incurs its actual cost once. No material overrun changes the agreed bill.
- **SC-005** Every refunded occurrence reconciles returned value plus waste to saved cost, with zero additional outbound quantity.
- **SC-006** All refusal and replay cases preserve isolation and totals. All changed screens pass all eight width and direction combinations.

## Assumptions

Use one finished item per order, explicit productive and discarded quantities, conservative proof of untouched output and completion at final fulfilment for unbooked work. See the [decision boundary](#decision-boundary) for the owner-approved 2026-12-26 follow-up rules (plan/tasks/analysis refresh required before implementation). The [contracts](contracts/services.md) distinguish operational completion from payment. No new labour costing, new service prices, recursive production, retroactive issues, stock-to-stock branch shortcuts or new negative-stock authority. Existing confirmed visits without material snapshots retain their original terms. New rules start on the first applicable confirmation or direct fulfilment after activation.
