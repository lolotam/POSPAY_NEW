# Feature Specification — Kitchen stations and item routing (station 5.4)

**Feature branch** `spec/022-kitchen-stations`

**Created** 2026-12-19

**Clarified** 2026-12-19

**Status** Owner decisions recorded. Ready for technical planning and implementation review.

**Delivery tier** Heavy

**Constitution** 1.1.1

## 1. Purpose

Allow a restaurant to divide preparation between kitchen stations such as Grill, Drinks and Desserts. Each submitted portion reaches exactly one responsible station with its modifiers and preparation instructions.

The restaurant retains one guest order, one financial obligation, one submission history and the existing settlement rules. Stations independently prepare and serve their portions, receive corrections, record offline delivery evidence and print their own kitchen documents.

## 2. Clarifications

### Session 2026-12-19 — owner answers via PM

| ID | Decision | Accepted answer |
|---|---|---|
| 5.4-Q1 | Configuration and routing | Each branch configures its stations independently. A category supplies the default destination, an item can override it, and each item reaches exactly one station with its modifiers. |
| 5.4-Q2 | Fallback and continuity | Keep a permanent General station. Send unmapped items there with a warning. Previously submitted work retains its destination. Prevent deactivation while work remains outstanding. |
| 5.4-Q3 | Permissions | Owners and managers configure stations through a dedicated permission. Chefs and waiters retain their existing operational powers and can switch stations within their authorized branches. Cashiers can view and send kitchen work. |
| 5.4-Q4 | Preparation, service and visibility | Each station prepares and serves its own items independently. Cashiers and waiters see station progress. The whole order becomes ready only when all applicable items are ready. Guests see no station details. Existing payment rules remain effective. |
| 5.4-Q5 | Corrections and cancellation | Cashiers and waiters may make eligible partial corrections or withdrawals with a reason. Cancelling an entire submitted order requires kitchen management authority. Each original station receives and acknowledges its own correction notice, including for prepared work. |
| 5.4-Q6 | Financial consequences | Stations organize preparation only. No station charge, tax change or GL change. Existing returns and invoice voids continue without automatic remakes. |
| 5.4-Q7 | Offline delivery | **Option 2.** Record delivery receipts independently for each station. On reconnect automatically send only to stations confirmed not to have received their work. Recovery is idempotent and never resends delivered work. |
| 5.4-Q8 | Kitchen printing | **Option 2.** Each station has its own original ticket containing only its items and no prices. A reprint carries COPY independently for that station. |

Q5 governs this feature where the earlier station 5.0 correction wording is broader than the current authorized correction workflow.

Q7 extends the offline handoff contract of `specs/006-offline-pos/spec.md`. Q8 extends the original-print identity of `specs/004-kitchen-ticket-printing/spec.md` for routed submissions.

## 3. Scope

### Included

- Restaurant branch station configuration and routing assignments.
- Existing restaurant order types and authorized submission paths.
- Independent station KDS operation and an All stations view.
- Station progress on authorized POS and Orders screens.
- Existing corrections, cancellation, preparation and settlement lifecycles.
- Per-station offline handoff evidence and selective automatic recovery.
- Per-station original kitchen tickets, COPY documents and VOID documents.
- Existing single-kitchen operation for branches leaving station routing disabled.
- Migration compatibility, access control, localization and recovery.

### Excluded

- Routing one submitted portion to multiple stations.
- Independent modifier preparation, recipe-component tickets or course firing.
- Workload balancing, employee scheduling or cross-branch fulfillment.
- Station-specific merchandise prices, fees, tax policies, commissions or GL accounts.
- New customer ordering or guest tracking channels.
- Automatic remakes following returns or invoice voids.
- Native printing agents, printer discovery, printer hardware management and automatic physical printer selection.
- Changes to payment eligibility, shift policy, delivery pricing or refund policy.

## 4. Business definitions

| Term | Definition |
|---|---|
| Station | A preparation destination owned by one restaurant branch. |
| General | The permanent fallback destination of an enabled branch. |
| Assignment | One branch-specific item override or category default. |
| Batch | One accepted submission of all eligible confirmed unsent portions of one order. |
| Allocation | The quantity of one order line submitted in one batch to one station. |
| Station portion | All allocations sharing one batch and one station. |
| Station receipt | The delivery evidence for one offline station portion. |
| Delivered | Physical handoff is confirmed or the station portion has already been dispatched through an accepted recovery operation. Physical handoff and server dispatch remain distinguishable in history. |
| Confirmed undelivered | Explicit reliable evidence that the station did not receive its portion. Absence of evidence cannot establish this condition. |
| Uncertain | Staff cannot establish whether the station received its portion. |
| Retraction | A recorded withdrawal against an original submitted allocation. |
| Original ticket | The first eligible kitchen preparation document for one batch and station. |
| COPY | An explicitly requested repeat or a document whose original-print status cannot safely be established. |
| VOID | A correction document identifying one recorded withdrawal and its original station. |

The station portion identity includes tenant, branch, batch and station. The same station in a subsequent batch receives a different portion.

## 5. User scenarios and acceptance criteria

All monetary examples use KWD with three decimal places. The standard example excludes additional discounts, taxes, tips and fees unless explicitly stated.

Branch A has General, Grill and Drinks. Branch B initially uses single-kitchen operation. An unrelated restaurant tenant has stations with identical display names.

Unless a scenario specifies a refusal, its actor has the required effective permissions, branch scope, open shift and valid order state.

### User Story 1 — Configure kitchen stations for a branch (P1)

As an owner or authorized manager, I can configure stations and assignments for each branch independently.

**Independent test** Configure two branches, exercise overlapping station names and assignment precedence, and attempt configuration with unauthorized identities.

| AC | Given | When | Then |
|---|---|---|---|
| AC-001 | An existing restaurant with routing disabled | A cashier submits a KWD 4.500 order | Existing single-kitchen preparation, printing and settlement remain available without configuration. |
| AC-002 | An owner enables routing for Branch A | The change commits | A has exactly one active General station. B remains unchanged. |
| AC-003 | An authorized manager in A | The manager creates Grill and Drinks with Arabic and English names | Both are selectable in A. Neither becomes a destination in B. |
| AC-004 | Grill exists in A | A manager submits an empty name or a duplicate differing by case or surrounding whitespace | The respective refusals are `400 KITCHEN_STATION_NAME_INVALID` and `409 KITCHEN_STATION_NAME_EXISTS`. |
| AC-005 | The Beverages category routes to Drinks | A manager assigns a specific hot beverage to Grill | That item routes to Grill. A different beverage routes to Drinks. Removing the override restores Drinks. |
| AC-006 | The same sandwich costs KWD 2.500 in A and B | A assigns Grill and B retains its single kitchen | Each branch follows its own configuration. Both prices remain KWD 2.500. |
| AC-007 | Routing is enabled | A manager attempts to deactivate or remove General | `409 KITCHEN_DEFAULT_STATION_REQUIRED`. General remains available. |
| AC-008 | A cashier, waiter or chef lacks `manageKitchenStations` | The actor attempts a station or assignment write | `403 KITCHEN_STATION_FORBIDDEN`. Nothing changes. |
| AC-009 | A branch-scoped manager | The manager references another tenant's station or an inaccessible branch | `404 KITCHEN_STATION_NOT_FOUND` for the concealed station resource. Neither branch changes. |
| AC-010 | A retail or salon company | Its owner attempts station configuration | `400 KITCHEN_STATION_INELIGIBLE`. No station configuration is created. |
| AC-011 | A successful station, assignment or enablement change | The owner examines activity history | It identifies tenant, actor, branch, time, affected identity, previous values and new values. |

### User Story 2 — Send a mixed order to the correct stations (P1)

As a cashier or waiter, I submit eligible unsent quantities once and the restaurant distributes them automatically.

**Independent test** Submit a mixed order, repeat the request, add an item, resume the order and compare kitchen allocations against the bill.

| AC | Given | When | Then |
|---|---|---|---|
| AC-012 | Two burgers at KWD 2.500 each and juice at KWD 1.250 | A cashier sends the bill | Grill receives two burgers and Drinks receives one juice. Both portions share one order, batch number, batch identity and submission time. Total KWD 6.250. |
| AC-013 | AC-012 is already submitted | The cashier sends again without changes | No batch, allocation, preparation notification or original print is created. POS reports nothing to send. |
| AC-014 | Batch 1 is submitted | A waiter adds water at KWD 0.750 and sends | Only Drinks receives water in batch 2. Total KWD 7.000. |
| AC-015 | Two burgers have different instructions | A waiter sends both | Grill shows separate instructions. Drinks receives neither. |
| AC-016 | A KWD 2.500 burger includes a KWD 0.250 cheese modifier | The waiter sends it | One Grill allocation includes cheese. No modifier allocation is created. Total KWD 2.750. |
| AC-017 | An eligible KWD 0.500 item has no valid assignment | A cashier sends it | General receives it once. POS shows the fallback warning. Configuration identifies the missing assignment. |
| AC-018 | A fully discounted item has KWD 0.000 payable | The cashier submits it | The confirmed preparation quantity reaches its station. |
| AC-019 | A bill contains sent and unsent quantities | A cashier parks and resumes it on another authorized device | Existing assignments and progress survive. Unsent quantities remain unsent. |
| AC-020 | An owner, manager, cashier or chef has ordinary order-taking authority | The actor sends each of `dine_in`, `takeaway`, `delivery` and `drive_through` | Each eligible order follows its branch routing rules. |
| AC-021 | A waiter has ordinary order-taking authority | The waiter sends dine-in and drive-through, then attempts takeaway and delivery | The first two succeed. The latter two return `403 ORDER_TYPE_NOT_ALLOWED` without preparation. |
| AC-022 | Another device changed the order | A cashier sends a stale `expectedUpdatedAt` | `409 CONFLICT`. No new allocation is created. |
| AC-023 | A mixed submission requires two destinations | Recording the second destination cannot complete safely | `409 KITCHEN_ROUTING_FAILED` for a recognized routing failure. The transaction rolls back every allocation and the batch. All quantities remain unsent. |
| AC-024 | A successful submission loses its response | The register retries the same request and receives duplicate events | The original batch and allocations are recovered. One creation notification is emitted at most. |

### User Story 3 — Work from a dedicated station KDS (P1)

As a kitchen operator, I can prepare and serve my station's work independently.

**Independent test** Open Grill, Drinks and All stations on separate screens. Exercise individual actions, bulk preparation, stale requests and station switching.

| AC | Given | When | Then |
|---|---|---|---|
| AC-025 | A batch contains two burgers and one juice | A chef selects Grill | Only two burgers appear with the Grill heading and original order and batch references. |
| AC-026 | The same batch | Another chef selects Drinks | Only the juice and its instructions appear. |
| AC-027 | The same batch | An authorized waiter selects All stations | One combined batch shows both station labels and exactly three units. |
| AC-028 | Several active batches with different service types | A chef opens the board | Cards retain order number, batch, type, available table and server, elapsed time, paid indication, quantities, modifiers, notes and preparation status. No financial or private contact fields appear. |
| AC-029 | A Grill burger is pending | A chef advances it through preparation | It progresses `pending`, `preparing`, `ready`, `served`. Drinks remains unchanged. |
| AC-030 | Grill has pending and preparing items while Drinks is pending | Grill selects All Ready | Only eligible Grill items reach ready. The combined batch remains in progress. |
| AC-031 | Grill is ready and Drinks is preparing | Grill selects Mark Served | Grill's ready items become served and leave its active board. Drinks remains active. |
| AC-032 | All applicable quantities are ready or served with at least one ready portion | The last preparing station confirms readiness | The combined batch is ready and authorized staff see it. |
| AC-033 | Two chefs loaded the same pending allocation | The first advances it and the second submits the old status or quantity | The second receives `409 Preparation changed`. Refresh shows the single committed transition. |
| AC-034 | A chef operates Grill | A request references a Drinks allocation under Grill | `409 KITCHEN_STATION_MISMATCH`. No Drinks allocation changes. |
| AC-035 | A station bulk action targets three eligible lines | Two updates succeed and one recognized line update fails | The response reports `partial`, two updated lines and one `KITCHEN_LINE_UPDATE_FAILED`. Retry affects only remaining eligible work. |
| AC-036 | A cashier has `takeRestaurantOrders` only | The cashier reads the board and attempts preparation, serving, dismissal, acknowledgment or delivery resolution | Reading succeeds. Each management command returns `403 Insufficient permissions`. |
| AC-037 | A chef selected Grill on this device | The screen reloads, then the identity or branch changes | The same authorized identity can recover Grill. The new context does not inherit previous work without revalidation. |
| AC-038 | Drinks has no active work | A waiter opens Drinks | The named empty state appears. No Grill work appears. |
| AC-039 | A device loses connectivity or authoritative permission information | An operator attempts preparation | The screen indicates unavailable status and prevents unconfirmed success. A fresh authorized read is required before actions resume. |

### User Story 4 — Coordinate service across stations (P1)

As front-of-house staff, I can identify outstanding station work without changing payment eligibility or exposing internal details to guests.

**Independent test** Prepare and serve a mixed bill out of order, add a later item, inspect payment eligibility and print guest documents.

| AC | Given | When | Then |
|---|---|---|---|
| AC-040 | A KWD 6.250 mixed order | Drinks becomes ready first | Cashier and waiter see Drinks ready and Grill outstanding. The whole order is not ready. |
| AC-041 | Drinks is served while Grill remains pending | A waiter reopens the bill | Drinks shows served. Grill remains pending. Payable remains KWD 6.250. |
| AC-042 | All submitted portions are ready and a KWD 0.750 item is unsent | A waiter checks the order | The unsent item is identified and the whole order is not ready. |
| AC-043 | Earlier batches are ready | A cashier submits another Grill item | The new pending portion prevents whole-order readiness. Earlier work retains its state. |
| AC-044 | A mixed order is still preparing | An authorized cashier opens payment | Existing payment eligibility applies. No preparation is implicitly served. |
| AC-045 | A guest receives a bill, receipt, receipt reprint or guest-facing order view | Three stations prepared the order | The guest sees approved order and financial information without station names, controls or internal notices. |
| AC-046 | A waiter has `takeRestaurantOrders` and the company revoked `createSales` | The waiter attempts collection after all stations become ready | Payment controls remain unavailable and the protected sale request returns `403 Insufficient permissions`. |

### User Story 5 — Correct or cancel submitted preparation (P1)

As authorized order-taking staff, I can correct eligible quantities while each affected station receives a durable notice.

**Independent test** Reduce an order across unsent and sent portions, replace instructions, cancel submitted work, and acknowledge notices independently.

| AC | Given | When | Then |
|---|---|---|---|
| AC-047 | Three KWD 2.500 burgers, two sent and one unsent | A cashier reduces quantity to two | The unsent unit is removed first. No retraction is generated. Total KWD 5.000. |
| AC-048 | Two KWD 2.500 burgers sent to Grill | A cashier reduces quantity to one with a valid reason | Grill receives one retraction. Recorded withdrawn value KWD 2.500. Remaining bill KWD 2.500. |
| AC-049 | An eligible submitted quantity | A waiter submits a withdrawal without a reason or with a disallowed reason | The respective responses are `400 Withdrawal reason required` and `400 Invalid withdrawal reason`. No bill or preparation change. |
| AC-050 | A sent burger says “no onion” | A waiter replaces it with “no cheese” using a valid reason | Grill receives a withdrawal for the old instruction. The replacement remains unsent until an eligible submission. |
| AC-051 | A submitted burger belongs to Grill and its assignment changes to Hot Kitchen | A cashier withdraws the original and sends a replacement | Grill receives the notice. Hot Kitchen receives the replacement once. |
| AC-052 | An order line was sent in two batches to different stations | A waiter reduces sent quantity across the batches | The newest eligible allocations are consumed first. Each station receives only its own withdrawal. |
| AC-053 | Drinks marked juice served on an eligible unpaid order that also contains another item | An authorized waiter withdraws the juice | Drinks receives a notice. Served history survives. No preparation is recreated. |
| AC-054 | A cashier lacks `manageRestaurantOrders` | The cashier cancels a submitted order or removes its final billable line | `403 INSUFFICIENT_PERMISSIONS`. The original bill and allocations remain intact. |
| AC-055 | An authorized manager cancels an unpaid KWD 6.250 mixed order with a valid reason | Cancellation commits | Grill and Drinks receive separate notices. Active preparation leaves the displays. Existing table release rules apply. No invoice is created. |
| AC-056 | Grill and Drinks have unacknowledged notices | A Grill chef acknowledges one Grill notice | Only that notice is acknowledged. Drinks remains outstanding. |
| AC-057 | A successful acknowledgment loses its response | The chef retries | The original actor and acknowledgment time survive. No duplicate notice or withdrawal appears. |
| AC-058 | A protected payment, issued invoice or restricted split prevents a correction | A cashier attempts a sent-line edit | The applicable existing `409 PAYMENT_VERIFICATION_PENDING`, `409 Order already invoiced` or `409 SPLIT_ALLOCATION_ACTIVE` applies. No notice is emitted. |

### User Story 6 — Change arrangements without losing work (P1)

As an authorized manager, I can change future routing while preserving existing responsibilities.

**Independent test** Change routing and station names during service, attempt deactivation, and enable routing on a branch containing legacy work.

| AC | Given | When | Then |
|---|---|---|---|
| AC-059 | Grill has pending burgers | A manager changes future burger routing to Hot Kitchen | Existing portions remain on Grill. Subsequent submissions reach Hot Kitchen. |
| AC-060 | An unsent KWD 2.500 burger | Its assignment changes before the first online send | The accepted submission uses the current valid assignment. Price remains KWD 2.500. |
| AC-061 | Grill has active preparation, an unacknowledged notice or a known unresolved delivery | A manager deactivates it | `409 KITCHEN_STATION_BUSY`. Authorized staff can identify the blocking work. |
| AC-062 | Grill has no blocking work | A manager deactivates it | Affected assignments are identified. Future submissions use the next valid category destination or General with a warning where no valid assignment remains. |
| AC-063 | Grill is renamed after submission | Staff inspect current work and historical documents | The original identity survives. Historical evidence retains the name recorded at submission. |
| AC-064 | A selected station is deactivated elsewhere | Its KDS refreshes | The selection becomes unavailable. A new preparation command receives `409 KITCHEN_STATION_INACTIVE`. No unrelated board is selected silently. |
| AC-065 | Legacy batches remain active when routing is enabled | A chef opens General | Each legacy allocation appears once with unchanged quantity and status. No new submission or original print is generated. |
| AC-066 | A branch has station-specific outstanding work or notices | A manager disables routing | `409 KITCHEN_STATION_BUSY`. After all blocking work is resolved, disabling succeeds and history remains accessible. |

### User Story 7 — Settle, split, return and void bills safely (P1)

As authorized financial staff, I can settle and correct the financial obligation without duplicating or losing kitchen work.

**Independent test** Compare routed and single-kitchen bills through settlement, split payments, rollback, returns and invoice voids.

| AC | Given | When | Then |
|---|---|---|---|
| AC-067 | KWD 5.000 Grill food and KWD 1.250 Drinks | A cashier receives KWD 10.000 cash | One KWD 6.250 invoice, KWD 3.750 change and KWD 6.250 retained cash. No station-specific movement. |
| AC-068 | KWD 10.000 merchandise, KWD 2.000 discount, KWD 0.800 applicable service, KWD 0.400 tax and KWD 0.500 tip | A cashier settles work routed across three stations | Total KWD 9.700 with the existing component classifications and accounting. |
| AC-069 | KWD 6.250 merchandise and KWD 0.750 delivery fee | Two stations finish at different times | Payable remains KWD 7.000. Delivery fee is applied once. |
| AC-070 | KWD 6.250 split equally with unsent quantities | The first guest pays KWD 3.125 | All eligible remaining original quantities are submitted once in one routed batch. No guest-specific duplicate kitchen work. |
| AC-071 | The first split part is paid | The second guest pays KWD 3.125 | Combined invoice total KWD 6.250. Existing final settlement departure rules apply without another submission. |
| AC-072 | A dine-in bill has earlier preparation and additional unsent quantities | Full settlement commits | Earlier eligible batches depart under existing rules. The automatic settlement batch remains available at its stations. No served event is invented. |
| AC-073 | A takeaway, delivery or drive-through bill has unfinished work | Payment commits | Eligible outstanding portions remain available with paid indication. |
| AC-074 | A paid eligible automatic dine-in batch contains Grill and Drinks portions | A Grill chef dismisses Grill | Only Grill departs. Drinks stays active. No additional sale or served event. |
| AC-075 | Settlement of KWD 6.250 requires automatic submission | A destination write fails | The settlement transaction rolls back invoice, tenders, stock, drawer, ledger and kitchen writes together. |
| AC-076 | A manager returns KWD 1.250 of an eligible paid sale | The return commits | Existing tender limits, tax, service, stock and accounting rules apply. No remake or kitchen retraction is generated. |
| AC-077 | A manager voids an eligible KWD 6.250 invoice | The restored obligation is subsequently collected | Existing submitted quantities and preparation history survive. No completed work reappears and no submitted quantity is resent. |
| AC-078 | An eligible split delivery invoice is voided | A manager replaces the issued part | The original financial obligation is corrected under existing split rules. Station allocations remain unchanged. |
| AC-079 | A chef has kitchen authority without financial permissions | The chef attempts sale creation, return and invoice void | Each protected request returns `403 Insufficient permissions`. |

### User Story 8 — Continue kitchen operations during an outage (P1)

As a prepared-register operator, I can preserve station-specific delivery evidence and recover only work that did not reach its destination.

**Independent test** Disconnect a prepared register, record different outcomes for Grill and Drinks, restart it, reconnect twice and inspect work and print evidence on both stations.

| AC | Given | When | Then |
|---|---|---|---|
| AC-080 | A prepared register has valid Grill and Drinks routing | A cashier submits KWD 6.250 offline | One durable local batch contains both station portions, original quantities, instructions, timestamp and destination labels. Each portion has its own receipt. |
| AC-081 | A local batch has no server confirmation | The cashier examines status | Local acceptance, each physical handoff status and server confirmation are distinguishable. No disconnected KDS receipt is asserted. |
| AC-082 | Both stations are explicitly `handed` | The register reconnects twice | Both receipts synchronize once. Neither station receives another preparation instruction or automatic original print. |
| AC-083 | Both stations are explicitly `not_handed` and still eligible | Synchronization succeeds | Grill and Drinks automatically receive their respective portions once. Retries create no further dispatch. |
| AC-084 | Grill is `handed` and Drinks is `not_handed` | The register reconnects | Only Drinks automatically receives preparation. Grill retains its delivered evidence and receives no new original. |
| AC-085 | Grill is `uncertain` and Drinks is `not_handed` | Synchronization succeeds | Drinks receives preparation once. Grill remains verification-required. Resolving Grill as already delivered generates no preparation. |
| AC-086 | Offline work records an original destination that is subsequently deactivated | A cashier synchronizes | Handed evidence survives. Undelivered or uncertain work requiring an unavailable destination enters `KITCHEN_ROUTING_REVIEW_REQUIRED` without silent reassignment or duplicate dispatch. |
| AC-087 | A valid older prepared snapshot contains no station configuration | A cashier submits offline | Existing single-kitchen handoff remains usable as one legacy destination. The register invents no specific station. Recovery preserves original delivery evidence. |
| AC-088 | The register is disconnected | Staff attempt station configuration or corrections requiring current server authorization | Both actions are unavailable with a connectivity explanation. Submitted quantities remain protected. |
| AC-089 | Offline cash, credit or eligible terminal settlement requires automatic preparation | Durable recording of payment, portions or receipts fails | No successful collection or submission indication is produced. Existing uncertain-payment recovery remains available. |
| AC-090 | A rejected or quarantined action includes offline station preparation | An authorized reviewer inspects it and repeats recovery | Original station evidence, instructions, actor and receipt history survive. No additional sale or batch is created. |

### User Story 9 — Print independent kitchen tickets (P2)

As an authorized printing operator, I can print the responsible station's instructions and distinguish every reprint.

**Independent test** Exercise all four output modes with a mixed batch, two simultaneous printing screens, repeated manual requests and a correction.

| AC | Given | When | Then |
|---|---|---|---|
| AC-091 | Output mode `kds` | A cashier sends a mixed order | Eligible station boards receive work. No connected kitchen print action is offered. A prohibited claim returns `409 Ticket unavailable`. |
| AC-092 | Output mode `cashier` | The cashier prints both station portions | Two separate original tickets are available, one for Grill and one for Drinks. Neither contains the other's items or any prices. Active KDS presentation remains excluded. |
| AC-093 | Output mode `cashier_kds` | The cashier prints both portions | Independent station originals are produced and each station displays only its own preparation. |
| AC-094 | Output mode `kitchen_pc`, automatic printing enabled on competing screens | The screens observe a new eligible mixed batch | At most one original invocation occurs for Grill and at most one for Drinks across all screens. Under normal operation both eligible originals are produced. |
| AC-095 | Grill has claimed its original and Drinks has not | An authorized operator reprints Grill and then prints Drinks | Grill carries COPY. Drinks remains independently eligible for its first original subject to baseline safeguards. |
| AC-096 | A KWD 1.250 juice is withdrawn after submission | An authorized operator prints its withdrawal | A VOID document identifies Drinks, order, batch, original juice instructions and quantity. No price or Grill instruction appears. |
| AC-097 | An Arabic ticket includes English station labels, modifiers and long notes | Staff preview 58 mm and 80 mm documents in both languages | All quantities and instructions wrap legibly. No merchandise prices, financial amounts, tender details or private contact information appear. |
| AC-098 | Existing portions were observed before a reload, reconnect, configuration change or selection change | A screen recovers | No historical portion receives another automatic original invocation. |

### Additional acceptance scenarios

The following scenarios complete the cross-story contracts.

| AC | Story | Given | When | Then |
|---|---|---|---|---|
| AC-099 | US1 | Two managers load the same configuration revision | One saves before the other | The stale write receives `409 KITCHEN_STATION_CHANGED`. The first revision remains intact. |
| AC-100 | US1 | An effective custom-role grant or revocation changes station configuration authority | The user refreshes or submits a command | The effective grant governs. A revoked grant returns `403 KITCHEN_STATION_FORBIDDEN`. Unavailable authoritative overrides return `503 Permissions are temporarily unavailable` where applicable. |
| AC-101 | US1 | A manager supplies a foreign item, category, duplicate assignment or unsupported destination | The manager attempts to save | Invalid references receive the applicable concealed-resource refusal or `400 KITCHEN_STATION_ASSIGNMENT_INVALID`. No partial assignment change. |
| AC-102 | US2 | A cashier supplies a destination override in a normal send or sends without a dine-in table | The server validates the request | Unsupported destination input is rejected with `400`. A missing required table returns `400 Table required`. No preparation is created. |
| AC-103 | US2 | A manager changes routing during a send and another device repeats the send | Requests overlap | One complete configuration governs the accepted batch. Each quantity appears once. Reuse of the same idempotency key with different input returns `422 Idempotency-Key reused with a different request`. |
| AC-104 | US3 | A chef cancels eligible pending, preparing or ready work | The chef subsequently attempts a terminal-state transition | Eligible cancellation removes preparation without changing the KWD 6.250 bill. Served and cancelled remain terminal. An invalid transition receives `400 Invalid transition` or a stale-state refusal. |
| AC-105 | US3 | An authorized operator opens All stations | The operator requests a whole-batch action | Confirmation names the affected scope. Only the explicitly confirmed eligible portions change. An ambiguous routed action is rejected. |
| AC-106 | US3 | An unpaid portion, departed portion or absent allocation | A chef attempts an ineligible command | The applicable refusal is `409 Paid ticket required`, `409 Ticket inactive`, `404 Allocation not found` or `404 Ticket not found`. No sibling changes. |
| AC-107 | US3 | Connected screens observe a mixed batch, a station-only departure and a lost notification | Reconciliation runs | Normal work appears within 2 seconds, ordinary missed changes within 20 seconds and late commits within 60 seconds of commit. Departed portions disappear without removing active siblings. |
| AC-108 | US3 | A user changes branch, tenant or role during an outstanding read or action | The old response arrives | Previous cards, selections, pending actions and print candidates cannot populate the new context. A user with neither read permission receives `403 Insufficient permissions`. |
| AC-109 | US5 | A named station has already departed or been deactivated and a historically eligible correction arrives | An authorized actor withdraws the original portion | The original station remains identifiable in the notice queue. Its notice can be acknowledged without reactivating preparation. A mismatched station receives `409 KITCHEN_STATION_MISMATCH`. |
| AC-110 | US7 | An unpaid KWD 6.250 split is created, redistributed or undone before settlement | A manager performs the split changes | No kitchen submission, withdrawal, departure or served event occurs. Intermediate payment does not dismiss an earlier batch. |
| AC-111 | US7 | Orders completion, linked completion, protected payment retry or a closed shift | Settlement or correction is requested | Eligible automatic submission occurs once. Linked completion reuses existing work. Closed-shift writes receive the existing `409 SHIFT_NOT_OPEN` or `409 Shift closed` as applicable. |
| AC-112 | US8 | Grill is `handed`, Drinks `not_handed` and General `unspecified` | The register reconnects and loses the response after commit | Only Drinks is automatically dispatched. Retry returns the same outcome. General remains unresolved and Grill stays suppressed. |
| AC-113 | US8 | An uncertain station portion has revision 3 | An authorized operator verifies non-receipt with a reason, while another submits revision 3 | One resolution dispatches the original portion once. The stale resolution receives `409 Delivery changed`. Delivery resolution creates no served event. |
| AC-114 | US8 | A receipt changes while a batch is being frozen or retried | The device restarts or a second tab synchronizes | A stale freeze cannot overwrite newer evidence. Already delivered work cannot regress to automatic eligibility. One durable dispatch exists per recovered station. |
| AC-115 | US8 | A prepared action contains missing, duplicate or altered station evidence | Replay validates the original supply of portions | Invalid evidence is refused or quarantined under the existing offline review contract. No unverified station receives preparation. |
| AC-116 | US9 | Grill's original print invocation or claim response is uncertain | Another screen retries and the operator requests a repeat | No automatic repeat. Explicit repeat carries COPY. Drinks' print eligibility is unaffected. |
| AC-117 | US9 | Grill was printed locally offline while Drinks was not handed or printed | Reconnect and online print reconciliation complete | Grill retains its original evidence. Drinks alone may receive an eligible original. A later Grill print is COPY. |
| AC-118 | US1–US9 | Arabic RTL and English LTR screens at 390, 820, 1024 and 1440 px | Staff inspect configuration, POS, Orders, KDS, recovery and printing | No horizontal page scrolling. Targets below 1024 px measure at least 44 × 44 px. Phone tables preserve columns with internal scrolling. Long text remains accessible. |
| AC-119 | US3–US4 | The board is empty, loading, stale, denied or unavailable | Staff switch selections or encounter a refresh failure | Text identifies the current state without relying solely on color. Failed reads cannot imply an empty board or successful preparation. |
| AC-120 | US1, US6, US8, US9 | Two tenants have legacy active, completed, printed, unprinted and unresolved kitchen records | Station support is introduced and one branch enables routing | No cross-tenant reads or writes, invented original claims, duplicate preparation, altered financial records or discarded offline evidence. |

## 6. Functional requirements

Each requirement is mandatory. The AC references establish its observable acceptance contract.

### 6.1 Station configuration and routing

| ID | Requirement | AC |
|---|---|---|
| FR-001 | Restrict station configuration to restaurants. | 010 |
| FR-002 | Keep routing independent per branch and disabled by default for existing operations. | 001, 002, 006 |
| FR-003 | Maintain exactly one permanent active General destination for each enabled branch. | 002, 007 |
| FR-004 | Support authorized creation, bilingual naming, renaming, activation and deactivation. | 003, 062–064 |
| FR-005 | Reject empty and duplicate localized station names within the branch. | 004 |
| FR-006 | Preserve historical identity and submitted labels after configuration changes. | 063, 109, 120 |
| FR-007 | Support at most one item override and one category assignment for each branch and reference. | 005, 101 |
| FR-008 | Resolve the first valid destination in item, category, General order. | 005, 017, 062 |
| FR-009 | Assign every submitted portion to exactly one station. | 012, 018, 103 |
| FR-010 | Preserve parent modifiers and distinct preparation instructions. | 015, 016 |
| FR-011 | Derive destinations from authoritative order, branch and eligible catalogue references. | 006, 101, 102 |
| FR-012 | Warn on fallback and reject inaccessible references. | 009, 017, 101 |
| FR-013 | Identify unmapped items and assignments affected by configuration changes. | 017, 062 |
| FR-014 | Apply new configuration prospectively using one consistent revision per accepted submission. | 059, 060, 099, 103 |
| FR-015 | Prevent disabling affected stations or routing while active work, outstanding notices or known unresolved delivery evidence remain. | 061, 066 |
| FR-016 | Record configuration activity with actor, tenant, branch, time and before/after values. | 011, 099 |

### 6.2 Submission integrity

| ID | Requirement | AC |
|---|---|---|
| FR-017 | Create one batch per successful non-empty submission of all eligible confirmed unsent portions. | 012–014 |
| FR-018 | Preserve shared order, batch identity, ordinal and submission time across station portions. | 012, 080 |
| FR-019 | Deliver each station only its responsible allocations. | 012, 025, 026 |
| FR-020 | Empty sends create no kitchen or printing effects. | 013 |
| FR-021 | Editing, parking and resuming alone do not submit work. | 019, 050 |
| FR-022 | Persist the complete routing decision atomically. | 023, 075 |
| FR-023 | Prevent duplicate batches and allocations across retries and concurrent sends. | 024, 103 |
| FR-024 | Preserve routing and quantity integrity across explicit, automatic and recovered submissions. | 070, 072, 083, 111 |
| FR-025 | Retain one creation event per accepted batch at most and reconcile independently on applicable station boards. | 024, 107 |
| FR-026 | Retain order-type, table, shift, version, payment and split restrictions. | 020–022, 058, 102, 111 |

### 6.3 Station displays and preparation

| ID | Requirement | AC |
|---|---|---|
| FR-027 | Support authorized branch and station selection, including All stations. | 025–027 |
| FR-028 | Filter dedicated station preparation and notices to the selected destination. | 025, 026, 056 |
| FR-029 | Combine original batches without duplicate quantities in All stations. | 027 |
| FR-030 | Revalidate remembered station selections against current identity and scope. | 037, 064, 108 |
| FR-031 | Retain operational card fields and preparation instructions. | 028 |
| FR-032 | Exclude prices, tender information and unrelated personal details from kitchen presentation and responses. | 028, 097 |
| FR-033 | Start new preparation pending and preserve normal preparation transitions. | 029 |
| FR-034 | Preserve eligible cancellation transitions and terminal served/cancelled states. | 104 |
| FR-035 | Preparation cancellation does not alter financial quantities. | 104 |
| FR-036 | Restrict station commands to their explicitly selected allocations. | 030, 031, 034 |
| FR-037 | All Ready advances pending/preparing work. Mark Served advances ready work. | 030, 031 |
| FR-038 | Report individual bulk outcomes and retry only remaining eligible work. | 035 |
| FR-039 | Remove a station card when its portion has no remaining active preparation. | 031, 055, 074, 104 |
| FR-040 | A station departure preserves active siblings. | 031, 074, 107 |
| FR-041 | Derive combined preparation from all applicable remaining non-cancelled quantities. | 032, 040–043 |
| FR-042 | Limit eligible paid dismissal to its selected scope. | 074, 106 |
| FR-043 | Require explicit confirmation for whole-batch actions on All stations. | 105 |
| FR-044 | Refuse paid dismissal of an unpaid ticket. | 106 |
| FR-045 | Never manufacture a served event through dismissal or settlement departure. | 072, 074 |
| FR-046 | Show authorized front-of-house users unsent, preparing, ready and served progress by station. | 040–043 |
| FR-047 | Include all applicable batches and unsent quantities in whole-order readiness. Fully served or cancelled work is never newly ready. | 031, 032, 042, 043, 104 |
| FR-048 | Preparation alone does not change payment, table occupancy, delivery fulfillment or invoice status. | 041, 044, 104 |
| FR-049 | Exclude station details from guest-facing views and documents. | 045 |
| FR-050 | Recover confirmed changes and departures without manual reload or duplication. | 039, 107, 108, 119 |

### 6.4 Corrections and retractions

| ID | Requirement | AC |
|---|---|---|
| FR-051 | Consume unsent quantities first, then newest eligible submitted allocations. | 047, 052 |
| FR-052 | Record original order, batch, station, allocation, quantity, value, actor, time and reason. | 048, 049 |
| FR-053 | Notify the original responsible station despite later routing changes. | 051, 109 |
| FR-054 | Retract submitted instructions or modifiers before creating an unsent replacement. | 050 |
| FR-055 | Route replacements at their subsequent submission. | 051 |
| FR-056 | Keep withdrawals distinguishable from preparation and exclude them from active quantities. | 048, 053, 055 |
| FR-057 | Preserve each notice until authorized individual acknowledgment. | 056, 109 |
| FR-058 | Preserve served history and issue the required original-station notice. | 053 |
| FR-059 | Retract all remaining submitted portions on authorized eligible cancellation. Preserve existing table and cancellation behavior. | 054, 055 |
| FR-060 | Make corrections and acknowledgments idempotent. | 048, 057 |
| FR-061 | Rejected financial edits produce no preparation correction. | 049, 058, 111 |

### 6.5 Permissions and isolation

| ID | Requirement | AC |
|---|---|---|
| FR-062 | Register `manageKitchenStations` with owner and manager defaults. | 003, 008, 100 |
| FR-063 | Require effective `takeRestaurantOrders` or `manageRestaurantOrders` for ordinary kitchen reads. | 036, 108 |
| FR-064 | Require `takeRestaurantOrders` and applicable order-type authority for sends. | 020, 021 |
| FR-065 | Require `manageRestaurantOrders` for preparation, serving, dismissal, protected retraction access, acknowledgment and delivery resolution. | 036, 056, 113 |
| FR-066 | Preserve ordinary correction authority. Require additional kitchen management authority to cancel a submitted order or remove its final billable line. | 048, 050, 054, 055 |
| FR-067 | Station authority grants no financial permission. | 046, 079 |
| FR-068 | Isolate configuration, allocations, history, offline actions, notices and print evidence by tenant and branch. | 009, 108, 120 |
| FR-069 | Validate all supplied item, category, station, branch, order, batch, notice and allocation references. | 009, 034, 101, 106, 109, 115 |
| FR-070 | Respect effective overrides and fail closed without authoritative permission information. | 039, 100, 108 |
| FR-071 | Clear unauthorized selections and results after identity, role or branch changes. | 037, 108 |

### 6.6 Settlement and financial integrity

| ID | Requirement | AC |
|---|---|---|
| FR-072 | Preserve merchandise, modifiers, discounts, tax, tips, service, delivery fees, loyalty and payable amounts. | 016, 067–069 |
| FR-073 | Kitchen activity creates no independent invoice, tender, stock deduction, commission, revenue, cash movement or GL entry. | 044, 067, 074, 104 |
| FR-074 | Preserve automatic submission of all eligible unsent quantities from POS and Orders. | 070, 072, 111 |
| FR-075 | Roll back associated settlement on failed automatic routing. | 075 |
| FR-076 | Preserve dine-in departures and automatic-batch eligibility across stations. | 072, 074 |
| FR-077 | Preserve non-dine-in paid preparation until its existing departure condition. | 073 |
| FR-078 | Split creation, redistribution and undo alone do not submit or dismiss work. | 110 |
| FR-079 | Preserve first, intermediate and final split settlement rules. | 070, 071, 110 |
| FR-080 | Returns and invoice voids preserve preparation evidence without automatic remakes. | 076–078 |
| FR-081 | Recollecting a restored obligation does not resend submitted quantities. | 077, 078 |
| FR-082 | Preserve existing tender refund limits, tax treatment, service adjustments and delivery allocations. | 076, 078 |
| FR-083 | Apply Constitution II, exact minor-unit arithmetic and KWD three-decimal examples. | 048, 067–071, 075–078 |

### 6.7 Offline operation and recovery

| ID | Requirement | AC |
|---|---|---|
| FR-084 | Prepared registers retain authorized routing information sufficient to determine each local destination. | 080, 087 |
| FR-085 | Preserve one offline batch identity with original quantities, instructions, time, destination snapshots and an independent receipt history for every station portion. | 080, 112 |
| FR-086 | Distinguish local acceptance, physical handoff, uncertainty, server acceptance and dispatch. | 081, 084 |
| FR-087 | Preserve independent `handed`, `not_handed`, `uncertain`, `unspecified` and resolved evidence for each station. | 082–085, 112, 113 |
| FR-088 | Delivered portions never generate another preparation instruction or automatic original. | 082, 084, 117 |
| FR-089 | Automatically dispatch only confirmed undelivered eligible portions. Uncertain or unspecified siblings require verification without blocking independently eligible recovery. | 083–085, 112 |
| FR-090 | Preserve unavailable original destinations and require explicit review without silent reassignment. | 086 |
| FR-091 | Deduplicate recovery by original batch and station across retries, restarts, concurrent synchronization and lost responses. | 083, 112–114 |
| FR-092 | Record resolution actor, station, revision, reason, time and outcome without manufacturing preparation or service. | 085, 113 |
| FR-093 | Preserve settlement, its required batch and all station receipts together before reporting local success. | 089 |
| FR-094 | Retain station evidence across rejection, quarantine, review and recovery. | 090, 115 |
| FR-095 | Require connectivity for station administration and protected submitted-order corrections. | 088 |
| FR-096 | Support older authorized prepared snapshots using one legacy destination and conservative recovery of existing evidence. | 087, 120 |

### 6.8 Kitchen printing

| ID | Requirement | AC |
|---|---|---|
| FR-097 | Preserve connected `kds`, `cashier`, `cashier_kds` and `kitchen_pc` eligibility and the existing outage printing workflow. | 091–094, 117 |
| FR-098 | Establish an independent original-ticket identity for every eligible batch and station. | 092–095 |
| FR-099 | Include only that station's original submitted quantities, applicable withdrawals, remaining quantities, modifiers, notes and order references. | 092, 093, 096, 097 |
| FR-100 | Require `takeRestaurantOrders` on cashier printing and `manageRestaurantOrders` on kitchen printing. | 036, 091–094 |
| FR-101 | Apply automatic baseline, reservation, duplicate suppression and server claim independently to each station portion. | 094, 098, 116 |
| FR-102 | Mark every kitchen reprint COPY. Mark a withdrawal VOID and identify the original station. | 095, 096, 116, 117 |
| FR-103 | Identify the selected station before printing. Printing multiple stations produces separate documents and independent claims. | 092–095 |
| FR-104 | Configuration changes, refresh, selection changes and reconnect alone never generate another original for existing work. | 098, 116, 117 |
| FR-105 | Exclude kitchen prices and private customer details. Preserve approved guest receipt financial information. | 045, 097 |

### 6.9 Presentation and accessibility

| ID | Requirement | AC |
|---|---|---|
| FR-106 | Localize changed screens, labels, confirmations and refusals in Arabic and English. | 097, 118 |
| FR-107 | Identify stations and statuses through text independently of color. | 118, 119 |
| FR-108 | Support 390, 820, 1024 and 1440 px without horizontal page overflow. | 118 |
| FR-109 | Maintain touch targets of at least 44 × 44 px below 1024 px. | 118 |
| FR-110 | Preserve all phone table columns with internal scrolling and appropriate compact text. | 118 |
| FR-111 | Distinguish active, empty, loading, denied, unavailable and failed-refresh states. | 038, 039, 119 |
| FR-112 | Preserve readable long bilingual names, notes and quantities without covering controls. | 097, 118 |

## 7. Refusal contract and precedence

New station refusals use stable machine-readable codes and localized client explanations. Existing error messages and codes retain their established response shapes.

| HTTP | Code or existing message | Condition |
|---|---|---|
| 400 | `KITCHEN_STATION_INELIGIBLE` | Configuration outside restaurant scope. |
| 400 | `KITCHEN_STATION_NAME_INVALID` | Missing or invalid localized name. |
| 400 | `KITCHEN_STATION_ASSIGNMENT_INVALID` | Invalid or ambiguous assignment or station selection. |
| 400 | `Table required` | Existing dine-in requirement. |
| 400 | `Withdrawal reason required` | A submitted withdrawal lacks a reason. |
| 400 | `Invalid withdrawal reason` | Reason violates the existing cancellation policy. |
| 400 | `Invalid transition` | Ineligible preparation transition. |
| 400 | `Idempotency-Key required` | Existing command contract requires a key. |
| 401 | `Unauthorized` | Authentication is absent. |
| 403 | `KITCHEN_STATION_FORBIDDEN` | Effective configuration permission denied. |
| 403 | `Insufficient permissions` | Existing protected read, operational or financial permission denied. |
| 403 | `ORDER_TYPE_NOT_ALLOWED` | Actor cannot take the stored service type. |
| 403 | `INSUFFICIENT_PERMISSIONS` | Submitted-order cancellation or final-line removal without management authority. |
| 404 | `KITCHEN_STATION_NOT_FOUND` | Missing or concealed branch station resource. |
| 404 | `Restaurant order not found` | Missing or inaccessible order. |
| 404 | `Ticket not found` | Missing or inaccessible kitchen batch. |
| 404 | `Allocation not found` | Allocation does not belong to the specified batch. |
| 404 | `Withdrawal not found` | Missing or inaccessible withdrawal. |
| 409 | `KITCHEN_STATION_NAME_EXISTS` | Duplicate localized branch name. |
| 409 | `KITCHEN_DEFAULT_STATION_REQUIRED` | General would be removed or disabled. |
| 409 | `KITCHEN_STATION_BUSY` | Outstanding work, notices or known unresolved delivery. |
| 409 | `KITCHEN_STATION_INACTIVE` | Inactive station selected for a new operational action. |
| 409 | `KITCHEN_STATION_MISMATCH` | Accessible resource belongs to another station within the authorized context. |
| 409 | `KITCHEN_STATION_CHANGED` | Stale configuration revision. |
| 409 | `KITCHEN_ROUTING_FAILED` | A complete safe routing decision cannot be recorded. |
| 409 | `KITCHEN_ROUTING_REVIEW_REQUIRED` | A historical offline destination needs intervention. |
| 409 | `CONFLICT` | Stale restaurant order version. |
| 409 | `Preparation changed` | Stale preparation state or remaining quantity. |
| 409 | `Ticket inactive` | Ineligible departed ticket. |
| 409 | `Paid ticket required` | Attempted unpaid dismissal. |
| 409 | `Delivery changed` | Stale station receipt revision. |
| 409 | `Ticket changed` | Stale automatic print request. |
| 409 | `Ticket unavailable` | Output mode, document or print eligibility refusal. |
| 409 | `SHIFT_NOT_OPEN` / `Shift closed` | Existing shift protection. |
| 409 | `SPLIT_ALLOCATION_ACTIVE` | Existing protected split. |
| 409 | `PAYMENT_VERIFICATION_PENDING` | Existing protected payment attempt. |
| 409 | `Order already invoiced` | Existing correction protection. |
| 422 | `Idempotency-Key reused with a different request` | Existing idempotency request mismatch. |
| 503 | `Permissions are temporarily unavailable` | Authoritative effective permission resolution is unavailable. |

Retain existing hierarchy, malformed-input, offline evidence, protected payment and review refusals.

Apply authentication and permission checks before resource disclosure. Establish tenant and branch scope before reporting station mismatch or business conflicts. Recheck current state under the applicable transaction locks.

A station routing failure during normal submission rolls back the command. A trustworthy offline receipt requiring operational review can be retained as a review outcome without invalidating independently safe station outcomes. Untrusted or incomplete submissions never create partial financial commitments.

A recognized bulk preparation failure retains the established per-line outcome contract. Unexpected infrastructure failures roll back the command.

## 8. Default authorization matrix

| Action | Owner | Manager | Cashier | Waiter | Chef |
|---|---|---|---|---|---|
| Configure stations and assignments | Yes | Yes | No | No | No |
| Read authorized kitchen boards | Yes | Yes | Yes | Yes | Yes |
| Select an authorized station | Yes | Yes | Yes | Yes | Yes |
| Send dine-in and drive-through | Yes | Yes | Yes | Yes | Yes |
| Send takeaway and delivery | Yes | Yes | Yes | No | Yes |
| Prepare, serve or dismiss eligible work | Yes | Yes | No | Yes | Yes |
| Read protected notices and acknowledge them | Yes | Yes | No | Yes | Yes |
| Correct eligible non-final quantities | Yes | Yes | Yes | Yes | Yes |
| Cancel an eligible submitted order | Yes | Yes | No | Yes | Yes |
| Record local handoff on an authorized register | Yes | Yes | Yes | Yes | Yes |
| Resolve server-side delivery uncertainty | Yes | Yes | No | Yes | Yes |
| Print on eligible cashier screens | Yes | Yes | Yes | Yes | Yes |
| Print on eligible kitchen screens | Yes | Yes | No | Yes | Yes |

Defaults remain subject to effective tenant and custom-role permissions, activity and branch scope, applicable service types, register authorization and module access.

Station selection conveys no additional authority. `manageKitchenStations` confers no preparation, order-taking or financial power by itself.

The company's waiter collection decision remains represented by effective sales authority. Sale creation, returns, voids and split management retain their existing independent checks.

## 9. Quantity and financial invariants

1. One submitted restaurant order retains one financial obligation.
2. For each billable line, current quantity equals unsent quantity plus the sum of remaining submitted allocations.
3. For each accepted batch, the sum of original station allocation quantities equals the original submitted quantity.
4. A submitted allocation belongs to exactly one original destination.
5. Remaining allocation quantity equals original submitted quantity less recorded withdrawals.
6. No allocation can have negative remaining quantity.
7. Preparation cancellation, serving, dismissal, receipt recording and printing never independently change billable quantities.
8. Corrections preserve the existing monetary valuation of submitted withdrawals.
9. A KWD 6.250 bill remains KWD 6.250 across one or multiple stations.
10. Station-only activity creates KWD 0.000 additional tax, KWD 0.000 additional revenue and KWD 0.000 additional cash movement.
11. Each accepted offline station portion has at most one dispatch and at most one eligible original print claim.
12. A physical handoff, server dispatch, preparation, serving and financial settlement are distinct facts.

## 10. Edge cases and recovery rules

| Situation | Required behavior |
|---|---|
| Menu item without a category | Use its valid override or General. |
| Inactive item override | Use the next valid category assignment, otherwise General. Identify the affected configuration. |
| Combination sold as one restaurant line | Route the entire line together. Separately recorded component lines follow their own assignments. |
| Explicit assignment to General | Treat it as intentional. Unmapped fallback warnings apply to missing or unusable routing. |
| Multiple stations with the same name in different branches | Preserve separate identities and scope. |
| Station changes during a pending action | Apply the response only to its original request context and reload the new selection. |
| One station finishes before another device observes the batch | Recover its confirmed departure without reintroducing it as active. |
| All preparation withdrawn or cancelled | Remove empty cards. Preserve outstanding notices. |
| Repeated correction request | Recover the existing correction result. |
| Output mode changes during service | Preserve routing, claims and preparation evidence. Reevaluate output eligibility. |
| Late offline evidence arrives after station deactivation | Preserve original destination. Block unsafe dispatch and expose review. |
| One station has uncertain receipt evidence | Suppress only that portion. Recover independently confirmed undelivered siblings. |
| Receipt missing from a station-aware submission | Reject incomplete evidence for review. Never infer non-receipt. |
| Locally printed document with uncertain physical delivery | Preserve print evidence separately. Require delivery verification before a new preparation instruction. |
| Local storage or browser print coordination unavailable | Disable automatic original printing visibly. Keep safe manual COPY available where authorized. |
| Legacy printed ticket after routing activation | Preserve its previous claim. Do not create newly eligible originals. |
| Unauthorized station selection | Clear exposed work before loading another selection. |

## 11. Key entities

| Entity | Required information |
|---|---|
| Branch station configuration | Branch, enabled state, revision and permanent fallback identity. |
| Kitchen station | Tenant, branch, identity, bilingual names, General designation and active state. |
| Routing assignment | Branch, menu item or category, destination and current configuration revision. |
| Kitchen batch | Existing order, batch identifier, ordinal and submission time. |
| Station portion | Batch, original station identity and label, preparation visibility, dispatch and original-print evidence. |
| Preparation allocation | Existing source line, batch, station, submitted quantity, withdrawal history and state. |
| Retraction | Existing correction, original allocation, responsible station, quantity, value, actor, reason and acknowledgment. |
| Station receipt | Original batch and station, disposition, revision, timestamps, actor and resolution evidence. |
| Configuration activity | Before/after values, actor, tenant, branch and time. |

## 12. Success criteria

| ID | Measurable target |
|---|---|
| SC-001 | Across 100 successful non-empty sends covering all four service types, every submitted portion reaches exactly one destination. Zero missing or duplicate allocations. |
| SC-002 | Across 60 mixed orders involving at least three stations, confirmed work appears within 2 seconds under station 5.0 normal connected conditions. Ordinary lost notifications or responses recover within 20 seconds. Applicable late commits recover within 60 seconds of commit. |
| SC-003 | Across 30 routing cases covering overrides, categories, fallback, modifiers, complimentary items and combinations, 100% follow the routing precedence. |
| SC-004 | Across 30 station-specific preparation commands, zero unrelated station changes and every partial result is accurately reported. |
| SC-005 | Across 30 correction cases, every affected allocation reaches its original destination as a notice and no withdrawn quantity remains active. |
| SC-006 | Across 20 configuration changes during service, zero previously submitted allocations move, disappear or become new preparation. |
| SC-007 | Across 20 lifecycle scenarios covering all service types, POS, Orders, splits, linked completion and rollback, automatic submission and departure match the established rules. |
| SC-008 | Across 60 equivalent routed and single-kitchen financial scenarios, invoice, tax, service, delivery, discounts, tips, loyalty, stock, drawer and GL discrepancies total KWD 0.000. |
| SC-009 | Across 20 returns and eligible invoice voids, zero remakes, duplicate preparation or exceeded refund limits. |
| SC-010 | Across 30 offline batches covering mixed receipts, repeated synchronization, changed destinations and uncertain delivery, every station has traceable evidence. Zero delivered portions are resent. Every valid confirmed-undelivered portion is dispatched exactly once. |
| SC-011 | Across four output modes, 100 eligible mixed-batch print observations and competing devices, each eligible station portion receives at most one original invocation. Normal eligible cases produce the expected independent originals. Every repeat carries COPY. |
| SC-012 | Two tenants with two branches each demonstrate zero unauthorized configuration, reads, preparation, delivery resolution, retraction or print claims. |
| SC-013 | All changed screens pass both languages at the four required widths. Touch and overflow requirements are satisfied. |
| SC-014 | A cashier sends one mixed order, two chefs work independently and a waiter identifies partial and complete readiness without creating another order. |
| SC-015 | A restaurant retaining disabled routing completes the existing single-kitchen journey without extra configuration or preparation steps. |

## 13. Dependencies and compatibility

- `specs/002-order-to-kitchen-integrity/spec.md` supplies trusted batch identity, quantity reconciliation, preparation, correction evidence and live recovery.
- `specs/004-kitchen-ticket-printing/spec.md` supplies output modes, browser printing, baseline safety and historical document safeguards.
- `specs/006-offline-pos/spec.md` supplies prepared-register authority, durable action ordering, evidence, financial recovery and review.
- `specs/007-tenant-scoped-references/spec.md` supplies reference validation requirements.
- `specs/009-bill-split/spec.md` supplies original-bill split and settlement behavior.
- `specs/019-service-charge/spec.md` defines service-charge compatibility when available.
- `specs/020-delivery-zones-hours/spec.md` defines delivery commitments and register-local draft compatibility when available.

An unaccepted delivery draft under station 5.5 cannot create kitchen work. Once its authorized acceptance creates preparation, that preparation follows the same routing contract.

Neither service charging nor delivery policy configuration is required to use station routing.

## 14. Constitution check

| Principle | Compliance obligation |
|---|---|
| I. Tenant isolation | Explicit tenant and branch checks, scoped references and two-tenant persistence tests. |
| II. Money correctness | No new financial component. Existing exact arithmetic, refund, drawer and ledger invariants remain effective. |
| III. Test-backed delivery | Every AC maps to a test task. Persistence behavior uses PGlite and genuine concurrency uses isolated PostgreSQL where necessary. |
| IV. Migration discipline | PM-numbered transactional migration preserving historical orders, prints, withdrawals and offline evidence. |
| V. Arabic-first responsive UI | Arabic RTL, English LTR, four widths, accessible controls and project UI SDK requirements. |
| VI. Production and secret safety | No production access or data movement is required for specification or validation. |
| VII. Spec-driven delivery | Q1–Q8 recorded with their date. Heavy delivery and independent review remain required. |

