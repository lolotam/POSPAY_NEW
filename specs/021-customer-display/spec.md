# Feature Specification: Restaurant customer display (station 5.5)

**Feature Branch** `spec/021-customer-display`  
**Created** 2026-12-19  
**Revised** 2026-12-19  
**Status** Revised specification incorporating owner decisions 5.5-Q1 through 5.5-Q8.  
**Delivery tier** Heavy — tenant isolation, public access, staff authorization, kitchen lifecycle, offline recovery and financial compatibility.

## 1. Purpose

Provide a browser-based customer display for restaurant branches. Guests identify their orders by the complete existing restaurant order number and follow preparation under two bilingual headings.

A Ready number continues blinking while it remains Ready. Each new Ready transition produces one short sound on an audio-enabled display.

Each branch chooses the restaurant order types it publishes. Staff manage displays through existing restaurant permissions. Cashiers can record collection through `تم الاستلام / Picked up`. Existing kitchen hand-over remains valid.

The display derives its information from accepted server records. It never creates a financial transaction or substitutes for the restaurant's preparation, payment or offline verification workflows.

## 2. Clarifications

### Session 2026-12-19 — owner answers via PM

| ID | Decision | Owner answer |
|---|---|---|
| 5.5-Q1 | Eligible order types | Each branch chooses which of `dine_in`, `takeaway`, `delivery` and `drive_through` its display shows. The default selection is takeaway only. |
| 5.5-Q2 | Public identity and announcement | Show the full existing restaurant order number. When Ready, the number flashes and keeps blinking while Ready. Play one short sound when it becomes Ready. No names or prices. |
| 5.5-Q3 | Administration | Anyone with effective `manageRestaurantOrders` may manage displays within their authorized branches. Chef and waiter hold this permission by default. Public displays remain read-only. |
| 5.5-Q4 | Payment eligibility | Publish from the first confirmed kitchen submission, including unpaid orders. The cashier communicates the number and checks payment before hand-over. |
| 5.5-Q5 | Whole-order readiness | One number represents the whole order. All remaining items must be ready. Any saved addition returns a published order to Preparing, including unsent additions. |
| 5.5-Q6 | Collection | The cashier presses `تم الاستلام / Picked up`. The number disappears and the logged-in handing user is recorded. KDS hand-over also remains valid. No automatic collection timer. |
| 5.5-Q7 | Cancellation, void and return | Full cancellation, invoice void and full return hide the number. A partial return preserves confirmed remaining items. After a void, wait for a valid replacement invoice. |
| 5.5-Q8 | Offline operation | Publish confirmed work only. Show a connection warning during interruption and clear numbers after 30 seconds without confirmation. Restore the current authorized state on recovery. Locally handed and uncertain kitchen work must not be announced automatically. |

The owner answers above govern all scenarios and requirements below.

### 2.1 Implementation interpretations

The following choices make the owner decisions executable without introducing additional commercial permissions or changing existing financial rules.

| ID | Interpretation |
|---|---|
| I01 | Publication is an explicit branch opt-in. An unconfigured branch has publication disabled and a stored or effective default selection of `takeaway`. |
| I02 | An enabled branch must have at least one selected type and a kitchen output supporting KDS. |
| I03 | Cashier collection is a dedicated authenticated order action. It does not grant general kitchen editing or display administration. |
| I04 | The cashier reviews the existing settlement information and explicitly confirms payment verification before recording collection. Existing authorized credit and payment arrangements retain their current meaning. |
| I05 | One sound means one sound per genuine Ready transition, per enabled browser. Initial loading, recovery and administrative changes do not replay past sounds. |
| I06 | Where returned quantities or preparation evidence cannot be associated reliably, withhold the affected order until its current state can be established. |
| I07 | A cashier collection covers the confirmed outstanding work at collection time. Later legitimate submissions can begin a new preparation cycle for the same order. |

These are implementation interpretations, not additional owner answers. Their implications are reviewed in `analyze.md`.

### Follow-up interpretations — delegated PM decisions, 2026-12-20

The PM adopted option 1 for decisions 08–10 under delegated authority. These interpretations supplement the eight original owner answers; they are not new owner cards.

| ID | Adopted interpretation |
|---|---|
| O1 | "تم الاستلام" is available to the effective cashier role and cashier-based custom roles with takeRestaurantOrders, plus owner/manager; chef and waiter keep KDS hand-over. |
| O2 | At pickup, show the authoritative outstanding amount and require explicit payment verification; keep existing credit/payment arrangements; no universal zero-balance block. |
| O3 | One shared final hand-over record: the guest number disappears and the KDS shows the work as collected; kitchen preparation history and the handing actor are preserved; no forced "served" transition. |

## 3. Scope and business definitions

### 3.1 Display scope

A customer display belongs to exactly one tenant and one restaurant branch.

The branch must be active, belong to an active restaurant activity, have publication enabled and use one of these kitchen outputs.

| Kitchen output | Display eligibility |
|---|---|
| `kds` | Eligible |
| `cashier_kds` | Eligible |
| `kitchen_pc` | Eligible |
| `cashier` | Ineligible |

Changing display settings must leave kitchen output, printers, available order types, user grants and payment configuration unchanged.

### 3.2 Public order number

The public number is the accepted `restaurantOrders.orderNo`.

For example, `RO-000042` must retain its complete prefix, separator, Latin digits and leading zeros.

The display must never substitute an invoice number, kitchen ticket identifier, table number, queue position, offline reference or generated pickup number.

### 3.3 Confirmed preparation

A portion is eligible preparation when it belongs to an accepted restaurant order and an eligible kitchen allocation with positive remaining quantity.

The calculation respects submitted quantities, legacy carriers, withdrawals, allocation status, ticket departure, offline disposition and confirmed return evidence.

An active allocation has remaining work in `pending`, `preparing` or `ready`.

Served, cancelled, departed, fully withdrawn, historically completed and already collected portions contribute no outstanding guest work.

### 3.4 Preparing and Ready

A published order belongs to exactly one list.

- **Preparing** applies when eligible active work exists and any outstanding portion is pending or preparing, or additional saved quantities remain unsent.
- **Ready** applies when at least one outstanding portion remains, every such portion is ready, no saved quantity is unsent and the preparation evidence is sufficiently confirmed.

The payment state does not determine preparation status.

### 3.5 Collection

Collection is the confirmed hand-over of the outstanding order to its recipient.

A cashier collection records the authenticated handing user and the preparation coverage accepted at that instant.

Existing KDS service and authorized ticket departure continue to remove completed guest work.

An offline kitchen handoff records delivery of preparation instructions to the kitchen. It is distinct from customer collection.

## 4. User scenarios and acceptance criteria

All monetary examples use KWD with three decimal places. They identify underlying transactions for verification. No monetary amount is delivered to the guest browser.

Unless otherwise stated, scenarios use an active restaurant branch, an enabled display, a selected order type, valid authorization and confirmed server records.

### User Story 1 — Find an order on the customer display (Priority P1)

As a guest, I want to recognize the number communicated by the cashier and see whether my order is Preparing or Ready.

**Why this priority**

This is the primary guest journey and establishes the public information boundary.

**Independent test**

Submit an unpaid takeaway, compare its number across staff and guest surfaces, prepare it, observe the announcement and reprint the receipt.

| AC | Given | When | Then |
|---|---|---|---|
| AC-001 | A cashier saves a KWD 3.750 takeaway `RO-000042` | No portion has been sent successfully | The number is absent from both lists. |
| AC-002 | The saved order | The cashier completes its first kitchen submission | `RO-000042` appears once under Preparing, including when the ticket is `pending`. |
| AC-003 | The submitted order | A chef starts preparation | The number remains under Preparing once. No sound plays. |
| AC-004 | All remaining portions are preparing | A chef completes the final Ready transition | The number moves to Ready once, starts blinking and produces one short sound on each audio-enabled display. |
| AC-005 | The Ready order | A cashier prints or reprints its receipt | Receipt, order details, kitchen and display carry the exact same order number. No additional sound or entry is created. |
| AC-006 | A branch with its default selection receives takeaway KWD 3.750, dine-in KWD 8.500, delivery KWD 5.250 and drive-through KWD 4.125 | All four orders reach the kitchen | Only the takeaway number appears. |
| AC-007 | An order contains a customer name, phone, address, private notes, modifiers and KWD 3.750 total | A guest inspects the display and its responses | Only the public number and permitted preparation representation are disclosed for that order. |
| AC-008 | A confirmed branch has no eligible work | The display loads | An intentional bilingual empty state appears without historical or sample numbers. |
| AC-068 | The cashier submits an unpaid KWD 3.750 order before a receipt exists | Submission succeeds | The cashier can read and communicate the complete accepted order number immediately. |
| AC-069 | A legacy order has a missing number, a UUID, unsafe text or an ambiguous duplicate number within the same branch | Its preparation becomes active | Affected entries remain withheld. No internal identifier or arbitrary replacement appears. |
| AC-070 | An accepted order number exceeds the usual six numeric digits | The order appears in both preparation states | Its complete accepted identifier is displayed without truncation or numeric conversion. |

### User Story 2 — Announce the entire order accurately (Priority P1)

As a kitchen employee, I want the announcement to reflect every outstanding portion of the order.

**Why this priority**

A premature Ready announcement can cause incomplete collection.

**Independent test**

Submit several batches, mix item states, withdraw quantities, add unsent items and perform partial and final service.

| AC | Given | When | Then |
|---|---|---|---|
| AC-009 | One KWD 6.500 order has food KWD 4.000 and drinks KWD 2.500 in separate batches | Drinks become ready while food is preparing | One number remains under Preparing. No Ready sound occurs. |
| AC-010 | The order in AC-009 | Food becomes ready | The whole order moves to Ready once and produces one sound. |
| AC-011 | A Ready unpaid KWD 6.500 order | A cashier saves another KWD 0.750 item without sending it | The number returns to Preparing and stops blinking. The accepted bill is KWD 7.250. |
| AC-012 | The order in AC-011 | The additional portion is submitted and becomes ready | The same number returns to Ready, begins blinking again and produces one new sound. |
| AC-013 | Three submitted portions cost KWD 1.250 each, two ready and one preparing | Authorized staff withdraw the preparing portion through the existing correction workflow | The remaining KWD 2.500 order becomes Ready if no other work remains. |
| AC-014 | An order has one ready portion and one preparing portion | The ready portion is served | The remaining order stays under Preparing. |
| AC-015 | One portion is served and one is ready | The kitchen refreshes | One number appears under Ready. The served portion does not block it. |
| AC-016 | A bulk `all_ready` operation updates one item and returns `KITCHEN_LINE_UPDATE_FAILED` for another | The partial transaction commits | Confirmed item outcomes determine the result. The order remains Preparing while unfinished work remains. |
| AC-017 | Two eligible batches remain | The first batch leaves KDS | The second batch and any saved unsent quantities determine the number's status. |
| AC-018 | A Ready order has one remaining active batch | Authorized KDS staff serve its remaining portions | The number disappears and the handing actor is recorded. |
| AC-019 | An order remains Ready for 20 minutes and crosses a shift or calendar boundary | No valid collection, final service, departure or exclusion occurs | It remains Ready and blinking. No automatic collection, expiry or repeat sound occurs. |
| AC-020 | An earlier service cycle ended and the order remains legitimately editable | New eligible work is submitted | The same order number appears for the new work. Earlier served or collected quantities remain excluded. |
| AC-071 | The final outstanding saved addition is removed through an authorized correction | All remaining confirmed portions are ready | The order returns to Ready once and receives one new announcement. |
| AC-072 | All active quantities are withdrawn or cancelled | The correction commits | The order disappears. An order with zero remaining quantities never qualifies as Ready. |
| AC-073 | A completed historical ticket or duplicate legacy allocation exists | The board is reconstructed | Historical work stays excluded and no portion is counted twice. |
| AC-074 | A rejected kitchen transition or rolled-back command attempts to finish the last portion | The display refreshes | Only the previous committed status remains visible. No announcement occurs. |

### User Story 3 — Configure and administer branch displays (Priority P1)

As an authorized restaurant employee, I want to select the published order types and manage individual guest browsers for my branch.

**Why this priority**

The display operates in a publicly accessible environment and must enforce tenant, branch and role boundaries.

**Independent test**

Use two tenants and two branches each. Configure different order-type selections, activate independent browsers, change permissions, reassign one browser and revoke another.

| AC | Given | When | Then |
|---|---|---|---|
| AC-021 | An unconfigured restaurant branch | An employee reads its settings or a guest opens an unpaired browser | Publication is disabled, the default selection is `takeaway`, and no numbers are disclosed. |
| AC-022 | An authorized owner or manager for branch A | They enable publication and pair a browser | The browser shows only eligible A numbers without a staff dashboard or employee session. |
| AC-023 | Default owner, manager, chef and waiter accounts in branch A | Each configures, activates and revokes a display | Each succeeds through effective `manageRestaurantOrders`. A default cashier receives `403 CUSTOMER_DISPLAY_FORBIDDEN`. |
| AC-024 | A custom role holds effective `manageRestaurantOrders` in A | Its user manages A and attempts an explicit operation in B outside their scope | A succeeds. B returns `403 BRANCH_OUT_OF_SCOPE`. |
| AC-025 | Companies A and B both have `RO-000042` | Company A's display refreshes | Company B contributes no number, metadata or activity. |
| AC-026 | A company-wide manager can access several branches | The manager activates a display for A | Exactly one branch is bound. No company-wide guest list is created. |
| AC-027 | A display authorization is missing, invalid, expired or revoked | The browser requests a snapshot | `401 CUSTOMER_DISPLAY_UNAUTHORIZED` is returned. Numbers clear immediately and reactivation is required. |
| AC-028 | Two displays are active in A | An authorized user revokes one and later disables A | Revocation clears only the selected display. Disabling A stops both and invalidates their prior authority. |
| AC-029 | A guest holds display authorization only | The guest attempts to change kitchen status, inspect a bill, record collection or settle an order | Staff endpoints refuse access with `401 Unauthorized` or the applicable `403`. No operation commits. |
| AC-030 | A retail or salon activity owns the selected branch | An owner attempts activation | `400 CUSTOMER_DISPLAY_INELIGIBLE` is returned. |
| AC-031 | A restaurant branch uses kitchen output `cashier` | An authorized manager attempts activation | `409 CUSTOMER_DISPLAY_KDS_REQUIRED` is returned. Existing cashier printing remains operational. |
| AC-032 | A browser is bound to A and the managing employee is authorized for A and B | The employee reassigns it to B | The old authorization is invalidated. A's numbers clear before B's first authorized snapshot. Delayed A responses cannot restore them. |
| AC-075 | A selects all four types and B selects `delivery` and `drive_through` | Confirmed examples of all four types exist in each branch | A publishes all four. B publishes its two selected types only. |
| AC-076 | An authorized employee changes A from takeaway to dine-in and delivery | The setting commits | Existing eligible numbers are added or removed on the next confirmed snapshot. Existing Ready work introduced by the settings change produces no sound. |
| AC-077 | A management request contains an unsupported type, duplicates, malformed values or an empty enabled selection | The server validates it | `400 CUSTOMER_DISPLAY_INVALID_TYPES` is returned and the previous selection remains intact. |
| AC-078 | Activation lacks an explicit branch, references an inactive branch, or targets a disabled policy | An authorized employee submits the request | The respective response is `400 CUSTOMER_DISPLAY_BRANCH_REQUIRED`, `409 CUSTOMER_DISPLAY_BRANCH_INACTIVE` or `409 CUSTOMER_DISPLAY_DISABLED`. |
| AC-079 | Two managers edit the same policy revision | One saves first and the other submits the earlier revision | The second receives `409 CUSTOMER_DISPLAY_CONFIGURATION_CHANGED`. The first change is preserved. |
| AC-080 | A manager's grant is removed or a custom role override denies management | The user attempts another management operation, including replay of an earlier request | `403 CUSTOMER_DISPLAY_FORBIDDEN` is returned. Existing staff rights do not expand through cached authorization. |
| AC-081 | Staff permission information is loading, absent, stale or unavailable | The management UI renders or an operation is attempted | Protected reads and controls remain closed. An unavailable authoritative permission read returns `503` without a configuration change. |
| AC-082 | A valid pairing opportunity is consumed, expires or is revoked | A second browser attempts to use it | The attempt is refused. No second authorization is created from the same pairing opportunity. |
| AC-083 | An authorized employee changes configuration, pairs, reassigns or revokes a display | The operation commits | Activity history records tenant, branch, actor, action, time, applicable display and relevant changes without authorization secrets. |
| AC-084 | A scoped staff request refers to another tenant's display or a missing management record | The request is processed | `404 ROW_NOT_FOUND` is returned without revealing the record's existence. |
| AC-085 | An enabled branch is deactivated, its activity becomes inactive or its output changes to `cashier` | The display requests its next snapshot | Publication stops immediately on confirmation. The previous list is cleared and trading continues under the existing rules. |

### User Story 4 — Record collection and preserve staff responsibilities (Priority P1)

As a cashier, I want to record that I handed over a Ready order. As kitchen staff, I want existing hand-over actions to remain valid.

**Why this priority**

The owner requires explicit collection and accountability without automatic expiry or broader cashier kitchen privileges.

**Independent test**

Exercise cashier collection, KDS hand-over, duplicate delivery, permission refusal, payment verification and concurrent hand-over on the same order.

| AC | Given | When | Then |
|---|---|---|---|
| AC-033 | A default cashier holds `takeRestaurantOrders` and lacks `manageRestaurantOrders` | The cashier submits a KWD 4.250 takeaway | The cashier can identify its public number and use the authorized collection action when eligible. Direct KDS preparation and display administration remain refused with `403`. |
| AC-034 | A default waiter manages the display | The waiter attempts to create or send a takeaway | Existing `403 ORDER_TYPE_NOT_ALLOWED` applies. Management does not extend order-taking rights. |
| AC-035 | A waiter or chef holds effective `manageRestaurantOrders` | They perform an authorized KDS action | The guest status follows committed work without a separate publish action. |
| AC-036 | A chef lacks `createSales` | The chef marks a KWD 4.250 order ready and attempts payment collection | Readiness succeeds. Payment remains refused with `403 Insufficient permissions`. |
| AC-037 | A waiter's payment permission is disabled | The waiter performs authorized KDS preparation and display administration | Both authorized operations remain available. Payment remains unavailable. |
| AC-038 | A staff device holds an outdated item status or quantity | It submits a conflicting item change | Existing `409 Preparation changed` applies. The confirmed kitchen result remains authoritative. |
| AC-039 | A guest display becomes unavailable | Staff continue submission, payment, preparation, correction and hand-over | Existing operations remain usable without guest acknowledgement. |
| AC-086 | An authenticated cashier reviews the settlement of a Ready KWD 4.250 order and confirms verification | The cashier presses `تم الاستلام / Picked up` | The number disappears from every authorized display for that branch. Exactly one collection records the server-resolved handing user, time, order and covered work. |
| AC-087 | A Preparing order or an order with a saved unsent addition | A cashier requests collection | `409 CUSTOMER_DISPLAY_NOT_READY` is returned. No collection is recorded. |
| AC-088 | A cashier has not confirmed payment verification or the order has unresolved payment verification | Collection is requested | Missing confirmation returns `400 CUSTOMER_DISPLAY_PAYMENT_CHECK_REQUIRED`. An unresolved protected payment returns `409 PAYMENT_VERIFICATION_PENDING`. No payment or hand-over is fabricated. |
| AC-089 | A cashier's collection response is lost after commit | The identical authenticated request is retried using the same `Idempotency-Key` | The original success is returned. There is one collection and one handing actor. |
| AC-090 | A cashier and a chef attempt to hand over the same final work concurrently | Both transactions finish | There is one effective collection for that work. The first confirmed handing actor is preserved. A stale new cashier request receives `409 CUSTOMER_DISPLAY_ALREADY_PICKED_UP` or `409 CUSTOMER_DISPLAY_PREPARATION_CHANGED` as applicable. |
| AC-091 | A Ready order changes after a cashier opens the collection confirmation | The cashier submits the old preparation version | `409 CUSTOMER_DISPLAY_PREPARATION_CHANGED` is returned. The current preparation is reloaded and no stale collection is accepted. |
| AC-092 | A user lacks the required cashier authority, permitted stored order type or branch | The user submits a collection request | The applicable response is `403 CUSTOMER_DISPLAY_PICKUP_FORBIDDEN`, `403 ORDER_TYPE_NOT_ALLOWED`, `403 BRANCH_OUT_OF_SCOPE` or `404 ROW_NOT_FOUND`. No actor record is created. |
| AC-093 | A cashier submits another user's identifier or an arbitrary preparation coverage list | The server validates the request | `400 CUSTOMER_DISPLAY_INVALID_REQUEST` is returned. The authenticated user and authoritative coverage cannot be overridden. |
| AC-094 | An existing KDS `mark_served` operation partially succeeds | Some still-active portions remain | Only confirmed service is excluded. The number remains visible according to outstanding quantities and no false final hand-over is recorded. |
| AC-095 | A KDS employee attempts `bump` without its existing paid-ticket prerequisite, or prepares an inactive ticket | The operation is submitted | Existing `409 Paid ticket required` or `409 Ticket inactive` applies. No additional collection occurs. |
| AC-096 | Publication is disabled or no guest browser is connected | A cashier or authorized KDS employee completes a legitimate collection | The confirmed collection is retained. Enabling or reconnecting later does not resurrect the covered work. |
| AC-097 | A cashier retries the same key with a different request or omits the key | The server processes the command | Existing `422 Idempotency-Key reused with a different request` or `400 Idempotency-Key required` applies. No duplicate hand-over occurs. |

### User Story 5 — Preserve financial correctness through settlement and corrections (Priority P1)

As an owner, I want guest visibility to remain correct through settlement, voids, cancellations, partial returns and full returns.

**Why this priority**

Guest preparation must remain financially independent and must respect the evidence already established by the sale and return workflows.

**Independent test**

Compare authoritative transaction, stock, drawer, tax, receivable and GL records before and after display activity and commercial corrections.

| AC | Given | When | Then |
|---|---|---|---|
| AC-040 | An unpaid KWD 5.000 takeaway has confirmed kitchen work | Every remaining portion becomes ready | Ready appears with no paid indicator. KWD 5.000 remains outstanding. |
| AC-041 | A KWD 5.000 order is Preparing | A cashier settles it with KWD 10.000 cash | Change is KWD 5.000. Eligible kitchen work remains Preparing. |
| AC-042 | A KWD 5.000 takeaway has unsent portions | Settlement successfully performs the existing automatic kitchen submission | One number appears from confirmed work. No duplicate kitchen submission occurs. |
| AC-043 | Settlement requires automatic submission | Submission fails and the transaction rolls back | No new guest entry or kitchen work is created. Previously committed work is unchanged. |
| AC-044 | An authorized arrangement has collected KWD 4.000 of KWD 6.000 | The kitchen completes preparation | Ready may appear. The outstanding KWD 2.000 and all tender information remain private. |
| AC-045 | A submitted unpaid KWD 4.500 order | Authorized staff cancel it with the existing reason and audit requirements | The number disappears. Any kitchen retraction remains staff-only. |
| AC-046 | A cashier lacks permission to withdraw the final submitted line | The cashier attempts that cancellation | Existing `403 INSUFFICIENT_PERMISSIONS` applies. The confirmed guest state remains unchanged. |
| AC-047 | A paid KWD 7.500 order still has eligible work | Authorized staff void its invoice | The number disappears even if the order returns to `closed` and `saleId` becomes null. A valid replacement invoice can restore eligible work. Reopening alone cannot. |
| AC-048 | A KWD 7.500 order contains independently identifiable merchandise of KWD 5.000 and KWD 2.500 | The KWD 2.500 merchandise is returned in full | Only the KWD 5.000 merchandise contributes to preparation. No return number appears. |
| AC-049 | All merchandise of the original KWD 7.500 order has been returned through confirmed returns | The final return commits | The number disappears even if staff can still see a kitchen ticket. |
| AC-050 | An order was collected, cancelled or fully returned | A receipt is reprinted or a refund response is recovered | No removed number reappears from recovery alone. |
| AC-051 | Food KWD 10.000, discount KWD 1.000 and applicable tax KWD 0.450 produce KWD 9.450 payable | The order moves through Preparing, Ready and collection | Payable remains KWD 9.450. Display-originated financial movement is KWD 0.000. |
| AC-052 | An authorized existing workflow discounts a KWD 2.000 order to KWD 0.000 | Confirmed kitchen work reaches Ready | Preparation determines visibility. No artificial tender or minimum amount is introduced. |
| AC-098 | A partial return affects indistinguishable portions with different readiness states | Remaining preparation cannot be established uniquely | The affected order is withheld. No amount-based or arbitrary allocation produces a premature Ready announcement. |
| AC-099 | An enabled dine-in or delivery order is split into accepted invoice parts | Parts are issued or settled independently | One restaurant order number appears while eligible work exists. Invoice part numbers never appear. An unsupported split retains `409 SPLIT_INELIGIBLE`. |
| AC-100 | A paid delivery split part is voided and the existing workflow creates a replacement part | The replacement remains unissued, then receives a valid replacement invoice | Publication remains suspended while the void is unresolved. Eligible remaining preparation can return after valid replacement. |
| AC-101 | A dine-in settlement removes existing batches from KDS and preserves a newly submitted eligible batch | Settlement commits | Only actual remaining active work contributes. Completed historical dine-in batches stay absent. |
| AC-102 | An order includes existing tips, delivery fees or an applicable service charge | Staff perform display administration and collection | The accepted commercial components and their accounting treatments remain unchanged. No fee or non-merchandise line becomes a kitchen portion. |
| AC-103 | A confirmed return against the original invoice is subsequently voided through a supported workflow | The original merchandise again has valid outstanding preparation | Eligibility is recalculated from currently effective evidence. No collected or served work is recreated. |
| AC-104 | The restaurant order version is stale | A cashier attempts a protected existing bill change | Existing `409 CONFLICT` applies. A failed write cannot advance preparation or remove a guest entry. |

### User Story 6 — Recover safely from disconnection (Priority P1)

As a guest, I want stale information to disappear. As a cashier, I want offline work to recover without duplicating preparation or creating false announcements.

**Why this priority**

The display cannot establish current readiness from unsynchronized device state.

**Independent test**

Disconnect the register and customer display separately. Exercise accepted, manually handed, uncertain and reviewed kitchen submissions. Reconnect after changes and revocation.

| AC | Given | When | Then |
|---|---|---|---|
| AC-053 | A disconnected POS creates a KWD 3.125 takeaway and queues kitchen submission | The server has not accepted it | Neither the provisional number nor the command appears publicly. |
| AC-054 | The submission is accepted as `not_handed` and becomes eligible active work | The display obtains a confirmed snapshot | The final accepted order number appears once under Preparing. |
| AC-055 | A KWD 3.125 order was delivered manually to the kitchen | Synchronization records `handed` | The batch is excluded. No automatic announcement, second kitchen instruction or duplicate print occurs. |
| AC-056 | A batch is `uncertain`, `unspecified` or has an unresolved preparation-affecting review | Other portions become ready | The affected order is withheld until reliable current preparation is established. Staff retain their existing review workflow. |
| AC-057 | A display has confirmed Ready numbers | Connectivity fails | A bilingual connection warning appears. By 30 seconds after the last successful confirmation, numbers and blinking clear and the unavailable state appears. |
| AC-058 | Orders are served, cancelled or added while disconnected | Connectivity returns | A fresh authorized snapshot replaces prior state. No removed number returns and no historical sound plays. |
| AC-059 | One accepted submission is replayed repeatedly | The display receives duplicate confirmations | One number remains. No duplicate announcement, kitchen submission, receipt, invoice or GL movement occurs. |
| AC-060 | A disconnected browser is revoked before reconnection | It requests a new snapshot | Authorization fails before publication. Cached numbers are never restored. |
| AC-061 | An offline receipt carries a provisional reference | Server acceptance assigns the final order number | Authorized staff can communicate the accepted number. The provisional reference never substitutes for it publicly. |
| AC-105 | A manager resolves a kitchen handoff as `resolved` | The server confirms the disposition | That batch does not reappear as new preparation. Other independently confirmed work is reevaluated. |
| AC-106 | A display starts without a connection or receives `503 CUSTOMER_DISPLAY_UNAVAILABLE` | No fresh authorized result is available | It shows a neutral unavailable or reconnecting state. A failed attempt never extends the previous confirmation deadline. |
| AC-107 | Two snapshot requests return out of order | An older response arrives after a newer accepted state | The older response is discarded. It cannot restore a removed order, reset freshness or replay a sound. |
| AC-108 | A cashier is offline | The cashier attempts the new collection action | The action remains unavailable and no optimistic removal or unconfirmed collection is queued. Existing offline sale and kitchen commands remain usable. |
| AC-109 | The same order contains an accepted online batch and an uncertain offline batch | The online batch becomes Ready | The order remains withheld until the uncertainty is resolved. A confirmed manually handed batch never becomes active merely through synchronization. |
| AC-110 | The browser has been suspended beyond its freshness deadline | It resumes before a successful refresh | Stale numbers clear before presentation resumes. A current authorized snapshot is required. |
| AC-111 | A server restart or missed update interrupts ordinary refresh | The next reconciliation completes | Current authorized work is restored without historical announcements, duplicated preparation or client-side acknowledgement. |

### User Story 7 — Read and hear announcements during busy service (Priority P2)

As a guest, I want to recognize my number from a distance in Arabic or English, including when more orders exist than fit on screen.

**Why this priority**

The display must work unattended in a busy restaurant.

**Independent test**

Populate 60 eligible orders, observe overflow, sound and continuous blinking, then verify supported staff and guest viewports in both directions.

| AC | Given | When | Then |
|---|---|---|---|
| AC-062 | Preparing and Ready orders exist | The guest display renders | Separate headings read `قيد التحضير / Preparing` and `جاهز للاستلام / Ready`. Layout and text identify status without depending on color. |
| AC-063 | The accepted number is `RO-000042` | The display operates in Arabic RTL and English LTR | The complete identifier retains its left-to-right sequence and Latin digits. |
| AC-064 | Sixty eligible numbers exceed simultaneous capacity at 1920 × 1080 | The browser operates unattended | Every eligible number is presented within each 30-second rotation cycle. |
| AC-065 | Several orders become Ready together | Their confirmed changes arrive | Every number appears once, each receives its own continuous Ready indication and each genuine transition receives one short sound without overlapping unintelligibly. |
| AC-066 | A display reloads with existing Ready work | Its first confirmed snapshot is rendered | Ready numbers blink continuously. No historical Ready sound plays. |
| AC-067 | Staff and guest screens run at 390, 820, 1024 and 1440 px | Both language directions are exercised | Complete identifiers and headings remain readable without horizontal page scroll or overlapping content. Staff touch targets are at least 44 px below 1024 px. |
| AC-112 | An order remains Ready for several minutes across multiple refreshes and rotations | Its number is visible | The Ready indication continues blinking during every visible interval. It stops immediately when the entry leaves Ready. No repeated sound occurs. |
| AC-113 | A Ready order enters an overflow page | The current rotation advances | Its visual announcement is presented at the next available opportunity. Page rotation never creates additional sounds. |
| AC-114 | Browser audio is blocked before user interaction | Staff activate the browser and enable audio | The setup provides an explicit audio-enablement interaction and an audible test. After successful enablement, each new Ready transition produces one short sound. |
| AC-115 | Browser playback becomes unavailable | A new Ready transition arrives | Visual readiness remains operational. Staff can identify the audio issue and restore playback. Blocked sounds are not replayed later as stale announcements. |
| AC-116 | Several orders share their ordering timestamp | Refresh or rotation occurs | Ready uses the oldest current Ready transition first. Preparing uses the earliest outstanding submission first. Equal timestamps retain deterministic order. |
| AC-117 | The browser is loading, confirmed empty, reconnecting, unavailable or revoked | Its state changes | Each state has a distinct translated representation without raw errors or staff links. |
| AC-118 | Two independently authorized browsers represent A | An order becomes Ready and one browser is revoked | Both enabled browsers announce the transition once. Revocation clears only the targeted browser. |
| AC-119 | Guests stand three metres from a 1920 × 1080 display | Their numbers are presented | At least 9 of 10 participants correctly identify their number and preparation status within five seconds of presentation. |
| AC-120 | A browser enters fullscreen and continues unattended | New work arrives and a refresh occurs | The display continues rendering without guest interaction, staff navigation or interruption of active rotation. |

## 5. Functional requirements

Acceptance references in this section are normative. Each requirement inherits the complete Given/When/Then scenario identified in its acceptance column.

### 5.1 Eligibility and configuration

| ID | Requirement | Acceptance |
|---|---|---|
| FR-001 | Publication MUST be available only to active restaurant activities and eligible branches. | AC-030, AC-078, AC-085 |
| FR-002 | Publication MUST be disabled by default and independently configurable per branch. | AC-021, AC-075 |
| FR-003 | A branch MUST support any nonempty subset of the four existing order types, defaulting to `takeaway`. | AC-006, AC-075–077 |
| FR-004 | `kds`, `cashier_kds` and `kitchen_pc` MUST qualify. `cashier` MUST prevent activation and continued publication. | AC-031, AC-085 |
| FR-005 | Configuration MUST preserve routing, printing, order-taking rights, payment permissions and existing shift rules. | AC-031, AC-034, AC-039 |
| FR-006 | Each active display MUST represent exactly one authorized tenant and branch. | AC-025–026, AC-032 |
| FR-007 | Disabling publication MUST stop every display of that branch and invalidate prior authorizations. | AC-028, AC-085 |
| FR-071 | Policy updates MUST validate the full type selection and protect concurrent edits using an expected revision. | AC-076–079 |

### 5.2 Authorization and accountability

| ID | Requirement | Acceptance |
|---|---|---|
| FR-008 | Effective `manageRestaurantOrders` MUST govern configuration, pairing, reassignment and revocation. | AC-022–024, AC-080 |
| FR-009 | Active membership, effective permissions, custom roles, overrides and branch restrictions MUST govern each staff operation. | AC-024, AC-080–081, AC-092 |
| FR-010 | Display administration MUST grant no additional kitchen, payment, order-type or refund rights. | AC-033–037 |
| FR-011 | The guest browser MUST operate without exposing staff sessions, dashboard navigation or employee credentials. | AC-022, AC-029 |
| FR-012 | A display authorization MUST permit only its bound customer-display read operation. | AC-025–029 |
| FR-013 | Revocation and reassignment MUST invalidate prior authority and clear previous information. | AC-027–028, AC-032 |
| FR-014 | Authorized staff MUST identify and revoke individual displays independently. | AC-028, AC-118 |
| FR-015 | Administration MUST record transactional activity with tenant, branch, actor, time, action and applicable display. | AC-083 |
| FR-016 | Existing `takeRestaurantOrders`, `manageRestaurantOrders`, `createSales`, `processReturns` and stored-order-type restrictions MUST remain authoritative. | AC-033–037, AC-046, AC-092 |
| FR-072 | Management and collection UI MUST fail closed until effective permissions and applicable order-type authority are resolved. | AC-081, AC-092 |
| FR-073 | Pairing MUST be time-limited and single-use. Reuse MUST NOT create another active authorization. | AC-082 |

### 5.3 Public identification and content

| ID | Requirement | Acceptance |
|---|---|---|
| FR-017 | The display MUST use the accepted restaurant order number shared by existing staff and receipt surfaces. | AC-002, AC-005, AC-068 |
| FR-018 | The complete prefix, digits and leading zeros MUST be preserved without a separate number sequence. | AC-063, AC-070 |
| FR-019 | The cashier MUST be able to communicate the accepted public number immediately after successful submission, including before payment. | AC-068, AC-061 |
| FR-020 | Public content MUST be limited to permitted branch identification, public numbers, status headings and neutral operational messages. | AC-007, AC-117 |
| FR-021 | Names, contact information, addresses, tables, staff, customer identifiers, invoice identifiers, prices, payments, items, quantities, modifiers, instructions and internal record identifiers MUST remain absent from public responses and presentation. | AC-007, AC-025, AC-029 |
| FR-022 | Missing, unsafe or ambiguous identifiers MUST be withheld. | AC-069 |
| FR-023 | Both Arabic and English status headings MUST appear. Each current Ready number MUST continue blinking while displayed. | AC-004, AC-062, AC-112 |
| FR-074 | Each genuine new Ready transition MUST produce one short sound on each successfully audio-enabled browser. | AC-004, AC-010, AC-012, AC-065 |
| FR-075 | Refresh, reconnection, settings changes, repeated observations, reprints and rotation MUST NOT replay Ready sounds. | AC-005, AC-058–059, AC-066, AC-076, AC-113 |
| FR-076 | Browser activation MUST provide an audio-enablement and test interaction. Audio failure MUST leave visual operation available and MUST NOT queue historical playback. | AC-114–115 |

### 5.4 Preparation and collection

| ID | Requirement | Acceptance |
|---|---|---|
| FR-024 | Publication MUST follow accepted restaurant orders and committed kitchen preparation. | AC-002–004, AC-074 |
| FR-025 | A saved order with no confirmed eligible submission MUST remain hidden. | AC-001, AC-053 |
| FR-026 | One restaurant order MUST appear at most once across both lists. | AC-009–010, AC-099 |
| FR-027 | All eligible outstanding batches of the order MUST be combined. | AC-009–017 |
| FR-028 | Withdrawn, served, cancelled, departed, collected and historical portions MUST be excluded. | AC-013–018, AC-072–073, AC-086 |
| FR-029 | A published order with pending, preparing or additional unsent work MUST be Preparing. | AC-002–003, AC-009, AC-011 |
| FR-030 | Ready MUST require positive outstanding work, all remaining work ready, no unsent quantity and confirmed evidence. | AC-004, AC-010, AC-056, AC-072 |
| FR-031 | Accepted additions and corrections MUST reevaluate the entire order. | AC-011–013, AC-071 |
| FR-032 | Rejected or uncommitted operations MUST NOT advance preparation. | AC-038, AC-074, AC-104 |
| FR-033 | Partial bulk outcomes MUST preserve the actual committed state of each allocation. | AC-016, AC-094 |
| FR-034 | Final collection, service, valid departure or cancellation MUST remove the number. | AC-018, AC-045, AC-086 |
| FR-035 | Elapsed time MUST NOT serve, collect, cancel or expire otherwise eligible work. | AC-019, AC-112 |
| FR-036 | The public display MUST expose no preparation, collection, cancellation or payment command. | AC-029 |
| FR-037 | Existing KDS actions MUST retain their current permissions and preconditions. | AC-035, AC-038, AC-094–095 |
| FR-038 | Printing, payment recovery and browser reload MUST NOT manufacture kitchen work. | AC-005, AC-050, AC-066 |
| FR-077 | Authorized cashiers MUST have an explicit `تم الاستلام / Picked up` action for current eligible Ready work. | AC-033, AC-086–088 |
| FR-078 | Collection MUST record the authenticated handing user, tenant, branch, order, time, source and covered work. Client-supplied actors MUST be rejected. | AC-018, AC-086, AC-093 |
| FR-079 | Collection MUST be idempotent, serialized against changes to the same work and protected against stale preparation evidence. | AC-089–091, AC-097 |
| FR-080 | An accepted collection MUST exclude only the preparation it covers. New eligible submissions MUST remain publishable. | AC-020, AC-096 |
| FR-081 | Cashier verification MUST use existing settlement information and require explicit confirmation. Protected payment verification MUST remain effective. | AC-040, AC-044, AC-088 |
| FR-082 | Cashier and KDS hand-over MUST converge on one effective final collection for the same outstanding work. | AC-018, AC-090, AC-094 |

### 5.5 Status decision table

Evaluate display authorization before evaluating orders. Evaluate the following conditions in order.

| Precedence | Condition | Result |
|---|---|---|
| 1 | Authorization refused, revoked or expired | Clear immediately and require activation |
| 2 | Branch disabled, inactive, no longer restaurant or incompatible output | Clear immediately after confirmation |
| 3 | No current confirmation and freshness deadline reached | Clear and show unavailable |
| 4 | Branch mismatch or unselected order type | Hidden |
| 5 | Cancelled order, unresolved invoice void or complete merchandise return | Hidden |
| 6 | Unsafe or ambiguous public identity | Hidden |
| 7 | Uncertain preparation, unresolved relevant review or ambiguous remaining merchandise | Hidden |
| 8 | No active confirmed work after service, departure, withdrawal and collection | Hidden |
| 9 | Active work exists and saved outstanding quantities are unsent | Preparing |
| 10 | Any eligible outstanding portion is pending or preparing | Preparing |
| 11 | Every outstanding portion is ready and at least one exists | Ready |

An existing Ready order that becomes eligible solely through browser activation, recovery, selection changes or restoration of authorization receives the continuous Ready indication without a historical sound.

### 5.6 Payments, returns and accounting

| ID | Requirement | Acceptance |
|---|---|---|
| FR-039 | Confirmed preparation MUST qualify regardless of unpaid, partially settled or fully paid status. | AC-040–044 |
| FR-040 | Ready MUST describe preparation only. Cashiers MUST review payment before customer hand-over. | AC-040, AC-044, AC-088 |
| FR-041 | Settlement MUST preserve active eligible work under the existing kitchen lifecycle. | AC-041, AC-101 |
| FR-042 | Automatic kitchen submission during settlement MUST follow the same publication rules, transaction boundaries and duplicate protections. | AC-042–043 |
| FR-043 | Confirmed cancellation MUST remove the entry and retain existing cancellation permissions, reasons and audit rules. | AC-045–046 |
| FR-044 | A voided linked invoice MUST suspend publication until a valid replacement invoice covers the affected settlement. | AC-047, AC-100 |
| FR-045 | Complete merchandise returns MUST remove the order. Partial returns MUST preserve only reliably identifiable remaining preparation. Monetary equality alone is insufficient. | AC-048–049, AC-098, AC-103 |
| FR-046 | Return and void documents MUST NOT create guest entries. | AC-047–050 |
| FR-047 | Display operations and collection MUST NOT modify accepted money, discounts, fees, tax, tips, loyalty, payments, returns, stock, shifts, drawers, receivables or GL. | AC-051–052, AC-102 |
| FR-048 | Existing KWD amounts MUST remain exact to three decimal places. No monetary recalculation is required for display rendering. | AC-041, AC-044, AC-051 |
| FR-049 | No new fee, tax policy, GL account, posting, tender or revenue category may result from this feature. | AC-051–052, AC-102 |
| FR-050 | Split eligibility and existing invoice-part identities MUST be preserved. Guest identity remains the restaurant order. | AC-099–100 |
| FR-083 | Current valid return and void evidence MUST be reevaluated after recovery or supported reversal of a return. | AC-050, AC-103 |
| FR-084 | Non-merchandise charges MUST NOT be interpreted as kitchen preparation or returned portions. | AC-102 |

### 5.7 Offline operation and recovery

| ID | Requirement | Acceptance |
|---|---|---|
| FR-051 | Only confirmed server preparation MUST be published. | AC-053–054 |
| FR-052 | Accepted `not_handed` work MUST qualify when active under the existing kitchen workflow. | AC-054 |
| FR-053 | `handed` and `resolved` work MUST NOT be republished automatically as new preparation. | AC-055, AC-105 |
| FR-054 | An unresolved preparation conflict, `uncertain` or relevant `unspecified` disposition MUST prevent unsafe publication of the affected order. | AC-056, AC-109 |
| FR-055 | Existing offline identities, queue order, verification, review, synchronization and recovery responsibilities MUST remain intact. | AC-053–061, AC-105, AC-108 |
| FR-056 | Connection loss MUST be indicated and all numbers MUST clear no later than 30 seconds after the last successful confirmation. | AC-057, AC-106, AC-110 |
| FR-057 | Confirmed authorization denial MUST clear numbers immediately. | AC-027–028, AC-060 |
| FR-058 | Recovery MUST obtain a fresh authorized snapshot before restoring numbers. | AC-058, AC-060, AC-110 |
| FR-059 | Duplicate, delayed or replayed observations MUST NOT duplicate entries, regress current state or repeat announcements. | AC-059, AC-107, AC-111 |
| FR-060 | The guest display MUST NOT acknowledge, retry or resolve kitchen delivery, payment or offline commands. | AC-029, AC-055–056 |
| FR-061 | Existing online and offline trading MUST remain available independently of guest-display availability. | AC-039, AC-096, AC-108 |
| FR-085 | Cashier collection MUST require current server confirmation and MUST NOT create an offline queue operation. | AC-108 |

### 5.8 Presentation and operation

| ID | Requirement | Acceptance |
|---|---|---|
| FR-062 | The customer display MUST operate unattended in a fullscreen-capable browser. | AC-120 |
| FR-063 | Preparing and Ready MUST remain distinguishable through bilingual headings and layout independently of color. | AC-062 |
| FR-064 | Ready MUST use the oldest current Ready transition first. Preparing MUST use the earliest outstanding submission first. Ties MUST be deterministic. | AC-116 |
| FR-065 | Overflow MUST rotate automatically without dropping eligible numbers. | AC-064, AC-113 |
| FR-066 | New Ready entries MUST receive the visual announcement at the next available presentation opportunity. | AC-065, AC-113 |
| FR-067 | Loading, empty, reconnecting, unavailable and revoked states MUST be distinguishable and translated. | AC-008, AC-117 |
| FR-068 | Arabic RTL and English LTR MUST preserve Latin digits and complete left-to-right public identifiers. | AC-063, AC-070 |
| FR-069 | Changed staff and guest surfaces MUST support 390, 820, 1024 and 1440 px without horizontal page overflow. | AC-067 |
| FR-070 | Multiple displays MUST be independently authorized and revoked without changing kitchen operations. | AC-028, AC-118 |
| FR-086 | The guest layout MUST meet the specified viewing-distance usability target. | AC-119 |

## 6. Refusal and recovery contract

New `CUSTOMER_DISPLAY_*` codes belong to this station. Existing restaurant errors retain their present response conventions, including existing message-only responses.

| HTTP | Code or existing error | Condition | Acceptance |
|---|---|---|---|
| 400 | `CUSTOMER_DISPLAY_INELIGIBLE` | Unsupported activity | AC-030 |
| 400 | `CUSTOMER_DISPLAY_BRANCH_REQUIRED` | Missing explicit management branch | AC-078 |
| 400 | `CUSTOMER_DISPLAY_INVALID_TYPES` | Invalid selection | AC-077 |
| 400 | `CUSTOMER_DISPLAY_INVALID_REQUEST` | Prohibited or malformed command fields | AC-093 |
| 400 | `CUSTOMER_DISPLAY_PAYMENT_CHECK_REQUIRED` | Cashier verification not confirmed | AC-088 |
| 400 | `Idempotency-Key required` | Missing command key | AC-097 |
| 401 | `Unauthorized` | Missing authenticated staff session | AC-029 |
| 401 | `CUSTOMER_DISPLAY_UNAUTHORIZED` | Invalid display or pairing authority | AC-027, AC-082 |
| 403 | `CUSTOMER_DISPLAY_FORBIDDEN` | Display management denied | AC-023, AC-080 |
| 403 | `CUSTOMER_DISPLAY_PICKUP_FORBIDDEN` | Cashier collection denied | AC-092 |
| 403 | `BRANCH_OUT_OF_SCOPE` | Explicit out-of-scope branch | AC-024, AC-092 |
| 403 | `ORDER_TYPE_NOT_ALLOWED` | Existing stored order type restriction | AC-034, AC-092 |
| 403 | `INSUFFICIENT_PERMISSIONS` | Existing protected cancellation | AC-046 |
| 403 | `Insufficient permissions` | Existing protected staff operation | AC-033, AC-036 |
| 404 | `ROW_NOT_FOUND` | Missing or inaccessible scoped record | AC-084, AC-092 |
| 409 | `CUSTOMER_DISPLAY_DISABLED` | Activation while disabled | AC-078 |
| 409 | `CUSTOMER_DISPLAY_KDS_REQUIRED` | Incompatible kitchen output | AC-031 |
| 409 | `CUSTOMER_DISPLAY_BRANCH_INACTIVE` | Inactive branch or activity | AC-078 |
| 409 | `CUSTOMER_DISPLAY_CONFIGURATION_CHANGED` | Stale configuration revision | AC-079 |
| 409 | `CUSTOMER_DISPLAY_NOT_READY` | Current order is ineligible for collection | AC-087 |
| 409 | `CUSTOMER_DISPLAY_PREPARATION_CHANGED` | Stale collection coverage | AC-090–091 |
| 409 | `CUSTOMER_DISPLAY_ALREADY_PICKED_UP` | A different command already collected the same work | AC-090 |
| 409 | `PAYMENT_VERIFICATION_PENDING` | Protected unresolved payment | AC-088 |
| 409 | `CONFLICT` | Existing stale restaurant order version | AC-104 |
| 409 | `Preparation changed` | Existing stale KDS item operation | AC-038 |
| 409 | `Ticket inactive` | Existing inactive kitchen ticket | AC-095 |
| 409 | `Paid ticket required` | Existing protected ticket departure | AC-095 |
| 409 | `SPLIT_INELIGIBLE` | Existing unsupported split | AC-099 |
| 422 | `Idempotency-Key reused with a different request` | Changed request under an existing key | AC-097 |
| 503 | `CUSTOMER_DISPLAY_UNAVAILABLE` | Current authorized projection unavailable | AC-106 |
| 503 | `Permissions are temporarily unavailable` | Authoritative permission data unavailable | AC-081 |

### 6.1 Precedence

1. Authenticate staff or validate display authority.
2. Validate the request shape.
3. Verify effective staff authority where applicable.
4. Resolve tenant and branch scope.
5. Check branch eligibility and configuration.
6. Resolve idempotent replay with renewed authorization.
7. Lock and revalidate the current command target.
8. Apply the command or return the relevant refusal.

A public endpoint must never use detailed staff refusals to disclose the existence of another tenant, branch, order or display.

A refused command creates no collection, preparation, payment, receipt, stock movement, drawer movement or accounting entry.

## 7. Key entities

| Entity | Purpose | Relevant attributes |
|---|---|---|
| Restaurant branch | Physical scope of publication | Tenant, activity, branch, active status, kitchen output |
| Display policy | Branch publication choice | Enabled, selected order types, revision |
| Customer display | Independently authorized browser | Tenant, branch, identity, authorization generation, status, activation, expiration, revocation |
| Pairing opportunity | One-time browser activation | Display, expiry, consumed state |
| Restaurant order | Existing guest identity | Order ID, `orderNo`, branch, order type, lifecycle, settlement |
| Restaurant order item | Accepted order quantities | Quantity, submitted, withdrawn and unsent quantities |
| Kitchen batch | Confirmed submission | Order, batch, active state, departure, offline disposition |
| Kitchen allocation | Confirmed portion | Source item, remaining quantity and preparation state |
| Collection | Effective handing event | Tenant, branch, order, actor, source, time and covered preparation |
| Readiness evidence | Current preparation transition | Order, readiness revision and transition time |
| Sale and return evidence | Commercial eligibility | Original invoice, replacement, merchandise links, current returns and split parts |
| Guest entry | Derived presentation | Public number and Preparing or Ready membership |
| Activity history | Staff accountability | Actor, action, tenant, branch, target and time |

The display never becomes a separate authority for kitchen readiness or money.

## 8. Success criteria

| ID | Measurable outcome |
|---|---|
| SC-001 | Under the documented restaurant workload, 95% of ordinary committed preparation changes appear on a connected display within 3 seconds and 99% within 5 seconds. |
| SC-002 | Missed ordinary updates reconcile within 20 seconds. A late committed change missed by normal reconciliation is recovered within 60 seconds. |
| SC-003 | Across 100 representative multi-batch orders, zero numbers appear in both sections or twice in one section. |
| SC-004 | Across tested preparation, correction, service, return and offline combinations, zero orders announce Ready prematurely. |
| SC-005 | Across two tenants and at least two branches per tenant, zero unauthorized numbers or staff details reach a guest browser. |
| SC-006 | Every confirmed authorization refusal clears numbers immediately. Every freshness failure clears them within 30 seconds of the last successful confirmation. |
| SC-007 | After restored connectivity and authorization, current work appears within 10 seconds under normal operating conditions. |
| SC-008 | With 60 eligible orders on a 1920 × 1080 display, every number is visible at least once per 30-second rotation. |
| SC-009 | At least 9 of 10 participants identify their number and status within 5 seconds of presentation from 3 metres. |
| SC-010 | Both language directions and all four supported widths preserve complete numbers and readable headings without horizontal page scrolling. |
| SC-011 | Across 100 refreshes, reconnects and repeated observations, display-originated financial differences remain KWD 0.000 and operational duplication remains zero. |
| SC-012 | All unauthorized configuration, activation, reassignment, revocation and collection attempts are refused without changing protected state. |
| SC-013 | Every eligible guest number exactly matches the accepted restaurant number on corresponding authorized order and receipt surfaces. |
| SC-014 | Existing submission, settlement, correction, preparation, offline recovery and device printing journeys remain operational with publication disabled, revoked or unavailable. |
| SC-015 | Each observed genuine Ready transition produces exactly one sound per successfully audio-enabled browser. Replays, recovery and settings changes produce zero additional sounds. |
| SC-016 | Every continuously visible Ready number retains its blinking indication until it leaves Ready, including after 20 minutes and repeated rotation. |
| SC-017 | Across concurrent collection and retry scenarios, each covered preparation cycle has one effective final collection and the correct authenticated handing actor. |
| SC-018 | All 15 nonempty combinations of the four order types are configurable independently for eligible branches. |

## 9. Dependencies and compatibility

- Station 002 supplies restaurant orders, submitted quantities, kitchen allocations, corrections, withdrawals and preparation.
- Station 004 supplies receipt identity and kitchen output behavior.
- Station 006 supplies offline storage, accepted kitchen work, handoff disposition and staff review.
- Station 008 supplies restaurant role and order-type behavior.
- Station 009 supplies split-bill allocation, checkout, return and replacement behavior.
- Station 019 supplies the service-charge contract when integrated. Its charge must remain outside kitchen merchandise.
- Station 020 supplies delivery-area and hours behavior when integrated. Customer-display selection does not authorize delivery acceptance or override its commercial restrictions.
- Existing tenant isolation, activity eligibility, branch grants and effective permissions remain authoritative.
- The restaurant supplies the browser, display hardware, connectivity and working audio output.

## 10. Out of scope

- Guest ordering, checkout, payment collection and payment authorization.
- Public tracking links, QR ordering and personal-device order tracking.
- Customer-facing cart or invoice presentation.
- SMS, WhatsApp, push notifications and spoken order announcements.
- Advertising, menu boards, promotions and estimated preparation times.
- New order-number sequences or invoice-number changes.
- Changes to waiter order-taking rights, general cashier kitchen privileges or payment grants.
- New kitchen preparation statuses.
- Automatic collection or expiry of active orders.
- New offline collection, refund or preparation command families.
- New accounting policies, taxes, fees, payment methods or GL mappings.
- Historical preparation backfill.
- Native kiosk applications and dedicated television hardware integration.

## 11. Constitution check

| Principle | Commitment |
|---|---|
| I. Tenant isolation | Explicit tenant and branch boundaries, independently authorized displays, two-tenant persistence verification |
| II. Money correctness | Exact three-decimal KWD examples and KWD 0.000 display-originated impact |
| III. Test-backed delivery | Stable acceptance identifiers, PGlite storage tests, Jest behavior tests and isolated race verification |
| IV. Migration discipline | PM-assigned migration, transactional additive changes and no historical financial backfill |
| V. Arabic-first UI | Bilingual guest presentation, translated controls, Latin identifiers and responsive verification |
| VI. Production safety | No production operation or credential handling required by this specification |
| VII. Spec-driven delivery | All eight dated owner answers incorporated. Implementation interpretations and remaining decision risks are identified separately. |

