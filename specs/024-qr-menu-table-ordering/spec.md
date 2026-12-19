# Feature Specification — QR menu and table ordering

**Station** 5.9  
**Feature branch** `spec/024-qr-menu`  
**Created** 2026-12-19  
**Revised** 2026-12-19  
**Status** Revised specification incorporating owner answers 5.9-Q1 through 5.9-Q8.  
**Delivery tier** Heavy — anonymous commercial requests, tenant isolation, authorization, kitchen integrity, money and offline reconciliation.  
**Constitution** `.specify/memory/constitution.md`, version 1.1.1.

## 1. Purpose

Restaurants can publish selected menu items for each branch and print a QR code for each physical table.

Anyone possessing a valid table QR can browse its published menu. They can submit requests while staff have explicitly opened that table for QR ordering.

Every request requires an authenticated staff decision. Staff may refuse a request, including one suspected to originate outside the restaurant.

Approval adds the requested items to the table's single running dine-in bill and immediately submits those portions to the existing kitchen workflow. The guest can follow their own requests from their phone. Authorized staff handle payment through the existing restaurant checkout.

The feature preserves restaurant pricing, commercial documents, shift controls, inventory, accounting and offline-register rules.

## 2. Clarifications

### Session 2026-12-19 — owner answers via PM

The following decisions are authoritative.

| ID | Decision | Owner-approved behavior |
|---|---|---|
| 5.9-Q1 | Publication and administration | Owners and managers select published products per branch and control printing, disabling and replacing table QR codes. |
| 5.9-Q2 | Eligibility and review | Anyone possessing the table QR may submit while staff have opened the table. No per-seating code is required. Every request requires staff review. Staff may refuse a request, including a suspected outside order. |
| 5.9-Q3 | Reviewers and kitchen | Waiters, cashiers, managers and owners review and approve requests. Approval adds the items to the bill and sends them to the kitchen immediately. |
| 5.9-Q4 | Shared table | One running bill per table. Each guest sees only their own requests and preparation progress. Staff may split the bill at checkout. |
| 5.9-Q5 | Commercial policy | Existing POS pricing, tax, service and GL rules apply. No QR surcharge. Any increase before acceptance requires fresh guest confirmation. |
| 5.9-Q6 | Payment | Guests order and follow progress by phone. Cashiers and waiters with effective collection authority collect payment through existing checkout. |
| 5.9-Q7 | Cancellation and corrections | Guests may cancel their own requests before approval only. After approval, existing staff permissions, recorded reasons, corrections, returns and void rules apply. |
| 5.9-Q8 | Connectivity and expiry | QR submission and approval require online service. Unapproved requests expire after ten minutes. Existing POS offline operation continues under its existing rules. |

### 2.1 Interpretation of the open-table decision

`OPEN` is the restaurant's explicit permission to receive QR requests for the current use of a physical table.

It is distinct from the existing restaurant table occupancy status and from the status of a restaurant order.

- Scanning cannot open a table.
- An available table may be open for QR requests before its first accepted order.
- An occupied table may remain open for QR requests against its existing eligible bill.
- A copied or photographed QR can submit while the table is open.
- The system makes no assertion that the submitting person is physically present.
- Staff review is mandatory regardless of the apparent origin of the request.
- An anonymous browser identity protects private request history. It is issued automatically and requires no guest-entered credential.
- Closing and reopening the table establishes a new ordering period. An old request cannot be accepted into the new period.
- Possession of the permanent QR permits a fresh submission during a later open period, subject to the same controls and staff review.

### 2.2 Engineering defaults

The operational limits in section 8 and the per-branch QR inactivity switch-off (default 4h, PM 2026-12-19: switches off QR ordering only, never closes or touches the bill, order or money; pilot flag) are engineering defaults retained from the draft for validation. They are separate from the owner's ten-minute request expiry decision.

No engineering default may introduce a guest eligibility challenge, automatic approval, automatic payment or additional charge.

## 3. Scope

### 3.1 Included

- Restaurant-only, branch-specific menu publication.
- Explicit physical-table and branch binding.
- Printable, revocable and replaceable table references.
- Staff opening, extension and closure of QR ordering.
- Anonymous Arabic and English menu browsing.
- Product selections, modifiers, quantities, preparation notes and quotations.
- Mandatory whole-request acceptance or refusal.
- One running dine-in bill per table.
- Immediate kitchen dispatch of approved portions.
- Private guest status and pre-approval withdrawal.
- Existing settlement, splitting, correction, return and void integration.
- Distributed public request limits, isolation and operational evidence.
- Online QR operations and compatibility with existing offline POS operation.

### 3.2 Excluded

- Delivery, takeaway and drive-through ordering through table QR.
- Guest-entered seating codes, proximity checks and mandatory customer registration.
- Guest payment, payment links, deposits or card collection.
- Guest-operated splitting, credit, loyalty and gift-card operations.
- Guest editing of accepted restaurant lines.
- Automatic acceptance or automatic kitchen submission before approval.
- Automatic product substitution.
- Independent QR pricing, tender, surcharge, tax or revenue accounts.
- Independent guest offline command queues.
- New printer agents, restaurant hardware or kitchen workflows.
- Historical conversion of existing orders into QR requests.

## 4. Business definitions

| Term | Definition |
|---|---|
| Publication | An enabled relationship between a restaurant, branch, physical table and current public QR reference. |
| Published selection | A product explicitly selected for public presentation in a branch. |
| Ordering period | A staff-opened interval for one physical table and one branch. It may have zero or one associated running bill. |
| OPEN | The ordering period permits new requests, subject to publication, table, bill and availability checks. |
| Guest identity | An automatically established, private browser identity for identifying the guest's own requests within the ordering period. |
| Request | A guest-confirmed collection of requested food, choices, quantities, notes and quoted commercial terms. |
| Pending | Awaiting authenticated restaurant approval or refusal. |
| Confirmation required | Staff cannot approve because the current terms exceed the guest's confirmed quotation. |
| Accepted | The requested lines, bill changes and kitchen submission have committed together. |
| Rejected | An authorized staff member refused the request before acceptance. |
| Withdrawn | The originating guest cancelled an unresolved request. |
| Expired | The request reached its deadline or its ordering period ended before approval. |
| Running bill | The existing branch-bound restaurant order of type `dine_in`. |
| Preparation batch | The existing kitchen order and its allocations for the approved portions. |
| Quote | The expected amount for this guest's request under applicable current terms. It is distinct from the final table invoice. |
| Operation identity | A client-generated unique identifier reused for delivery retries of the same intended action. |

### 4.1 Request lifecycle

| Current state | Action or event | Result | Financial effect |
|---|---|---|---|
| Draft | Guest explicitly submits | Pending | None |
| Pending | Authorized staff approve | Accepted | Adds approved merchandise to the running bill |
| Pending | Authorized staff refuse | Rejected | None |
| Pending | Guest withdraws | Withdrawn | None |
| Pending | Applicable amount increases | Confirmation required | None |
| Confirmation required | Guest confirms revised terms | Pending, with a new quotation revision | None |
| Confirmation required | Guest withdraws | Withdrawn | None |
| Confirmation required | Authorized staff refuse | Rejected | None |
| Pending or confirmation required | Original deadline or ordering-period termination | Expired | None |
| Accepted | Authorized staff correct an unpaid bill | Accepted with linked correction evidence | Existing commercial rules |
| Accepted and settled | Authorized return or eligible void | Accepted with linked reversal evidence | Existing commercial rules |

Reconfirmation preserves the original request identity, previous quotations and original expiry deadline. It never constitutes staff approval.

A rejected, withdrawn or expired request cannot become pending again. A guest may explicitly create a new request.

## 5. User scenarios and acceptance criteria

All monetary examples use KWD with three decimal places. Unspecified discounts, tax, service and tips are KWD 0.000. Illustrative percentages apply only to the configured test scenarios.

Existing permission overrides, business eligibility, branch scope and order-type restrictions apply throughout.

### User Story 1 — Publish the menu and administer table QR codes (P1)

As a restaurant owner or manager, I want to control the menu and physical table references so that guests order from the intended restaurant and branch.

**Independent test** — Publish different selections for two branches, print two codes, rotate one and pause ordering.

| AC | Given | When | Then |
|---|---|---|---|
| AC-001 | A restaurant with default settings | A visitor attempts QR access | No menu is published. The visitor receives `404 QR_UNAVAILABLE`. |
| AC-002 | An authorized company-wide manager and an active table | The manager selects branch A, publishes eligible products and issues a code | The printable QR identifies the restaurant, branch and table. Scanning opens the intended menu. |
| AC-003 | Branch A publishes a KWD 2.500 burger and branch B publishes a KWD 1.250 drink | Visitors scan the respective codes | Each sees only its branch's selected products and applicable prices. |
| AC-004 | A default cashier, waiter or chef | They attempt publication, printing, revocation or replacement | Each receives `403 QR_MANAGE_FORBIDDEN`. No publication changes. |
| AC-005 | A branch-restricted manager with management authority | They attempt company-wide table administration or binding | `403 COMPANY_SCOPE_REQUIRED` applies. |
| AC-006 | A valid printed code and an accepted KWD 5.500 order | An authorized manager replaces the code | The replacement works. The previous reference returns `404 QR_UNAVAILABLE`. The accepted bill remains KWD 5.500. |
| AC-007 | A published menu and an open ordering period | An authorized manager pauses ordering | Browsing remains available. New submissions and approvals receive `409 QR_ORDERING_PAUSED`. |
| AC-008 | A non-restaurant company | Its owner attempts publication | `400 QR_BUSINESS_INELIGIBLE` applies. No public menu is created. |

### User Story 2 — Browse and request food from a phone (P1)

As a guest, I want to scan the table QR, select food and confirm the expected amount without registering.

**Independent test** — Browse in Arabic and English, request two modified products and recover the submitted request after refreshing.

| AC | Given | When | Then |
|---|---|---|---|
| AC-009 | A valid published QR | An anonymous guest scans it | The page displays approved restaurant, branch and table identification, categories, products, prices and language selection without requiring an account or personal contact information. |
| AC-010 | A published menu and a table closed to QR ordering | A guest submits KWD 2.500 of food | Browsing remains available. Submission receives `409 QR_TABLE_NOT_OPEN`. No request is created. |
| AC-011 | Staff have opened the published table | A first-time guest scans and submits eligible food | The guest submits directly without entering a seating credential. One pending request is created. |
| AC-012 | A person outside the restaurant possesses a photograph of the valid QR and the table is open | They submit KWD 3.000 of eligible food | The request reaches staff as pending. The bill and kitchen remain unchanged until staff decide. Staff can refuse it. |
| AC-013 | A burger costs KWD 2.500 and cheese costs KWD 0.250 | The guest selects two burgers with cheese | The unit price is KWD 2.750 and the line total is KWD 5.500. |
| AC-014 | A required size group allows exactly one choice | The guest omits it, selects two sizes or repeats a modifier | Each case receives `400 QR_MODIFIER_INVALID`. No partial request is created. |
| AC-015 | A product has recorded dietary information, modifier allergens and preparation choices | The guest opens its details | Recorded information is shown accurately. Missing information is identified without a safety assurance. |
| AC-016 | A KWD 1.250 product reaches the end of its selling window | The guest submits the cart | `409 QR_ITEM_UNAVAILABLE` applies. The guest can remove the affected line. |
| AC-017 | An eligible cart with a valid note of “No onions” | The guest confirms the quotation | One pending request appears in the authorized inbox. The guest sees its reference, own items, quoted amount and awaiting-confirmation status. |
| AC-018 | A submission was committed and its response was lost | The guest retries the same operation or refreshes the page with their private identity intact | The original reference and current status are recovered without another request. |
| AC-019 | An empty cart or zero, negative or fractional portions | The guest submits | `400 QR_CART_INVALID` applies. No partial request is stored. |

### User Story 3 — Review requests and protect the running bill (P1)

As a waiter or cashier, I want to decide whether the restaurant should prepare each request before charging the table.

**Independent test** — Review requests from two phones, refuse an unwanted request, concurrently approve eligible requests and inspect the resulting bill.

| AC | Given | When | Then |
|---|---|---|---|
| AC-020 | A guest submits KWD 5.500 of food | A waiter opens the QR inbox | The waiter sees the branch, table, reference, submission time, elapsed time, selections, notes and quotation. The request contributes KWD 0.000 to the bill. |
| AC-021 | An open ordering period on an available table without a bill | An authorized company-wide waiter approves the first request | One branch-bound `dine_in` order is created, the table becomes occupied and the accepting employee is recorded. An eligible assigned server is retained. |
| AC-022 | An eligible running bill of KWD 8.000 | A cashier approves another KWD 2.500 request | The existing bill becomes KWD 10.500. No parallel order or invoice is created. |
| AC-023 | Two guests submit KWD 3.000 and KWD 4.000 requests for one table | Staff approve both using current bill versions | One bill contains KWD 7.000 of merchandise with both request references. |
| AC-024 | Two employees review the same pending request | They approve it concurrently | One acceptance, one set of lines and one preparation batch exist. The other operation recovers its original result or receives `409 QR_REQUEST_RESOLVED`. |
| AC-025 | A KWD 3.500 request appears to originate outside the restaurant | A waiter refuses it with the approved reason `suspected_outside_order` | The guest sees a safe refusal explanation. The bill, kitchen, inventory and financial records remain unchanged. The staff reason and actor are recorded. |
| AC-026 | A default chef holds `takeRestaurantOrders` and `manageRestaurantOrders` | The chef attempts QR review or approval | `403 QR_REVIEW_FORBIDDEN` applies. Existing kitchen authority is unchanged. |
| AC-027 | A branch-scoped cashier holds QR review authority | They approve a request against an eligible existing bill in their branch, then attempt first-bill creation | The eligible append succeeds. First-bill creation receives `403 COMPANY_SCOPE_REQUIRED`. |
| AC-028 | A reviewed bill changes before approval | Staff approve using the previous `expectedUpdatedAt` | `409 CONFLICT` applies. The latest bill and unresolved request can be reviewed again before expiry. |
| AC-029 | A bill has an active split, a protected payment attempt or pending offline verification | Staff attempt approval | `409 SPLIT_ALLOCATION_ACTIVE` or `409 PAYMENT_VERIFICATION_PENDING` applies as appropriate. No lines are added. |
| AC-030 | The associated order is closed, completed, cancelled, invoiced or otherwise ineligible | A guest submits or staff attempt an addition against that bill | `409 QR_BILL_NOT_EDITABLE` applies while the ordering period remains associated with that ineligible bill. No replacement bill is opened automatically. |
| AC-031 | An inactive, unavailable, grouped or unseated reserved table | Staff attempt to open QR ordering | `409 TABLE_UNAVAILABLE` applies. A guest scan cannot change table eligibility. |
| AC-032 | The branch has shift history and no eligible open shift | Staff approve a request that changes the running bill amount | `409 SHIFT_NOT_OPEN` applies. The request remains unresolved until its deadline. |

### User Story 4 — Send approved food to the correct kitchen (P1)

As a chef, I want approved QR portions to arrive through the existing kitchen process without duplicates or unrelated food.

**Independent test** — Approve a request on a bill containing sent meals and an unsent staff-entered dessert. Compare KDS, print evidence and subsequent settlement.

| AC | Given | When | Then |
|---|---|---|---|
| AC-033 | A request is pending or awaiting reconfirmation | The chef opens KDS or kitchen printing | No preparation batch or instruction exists for that request. |
| AC-034 | Staff approve two burgers with cheese and a preparation note | The kitchen receives the batch | One batch identifies the table, order, quantities, choices, notes and QR origin. It excludes monetary information and guest credentials. |
| AC-035 | Two meals were previously sent and a staff-entered dessert remains unsent | Staff approve a request for one drink | The new batch contains exactly one drink. The meals are not repeated and the dessert remains unsent. |
| AC-036 | The required kitchen allocation fails during approval | Staff approve the request | `503 QR_ACCEPT_UNAVAILABLE` applies. No accepted state, extra bill lines, table claim or partial batch remains. A retry is safe. |
| AC-037 | A branch uses `cashier`, `kds`, `cashier_kds` or `kitchen_pc` | A request is approved | The existing output mode, device auto-print controls, browser printing and KDS visibility rules apply. |
| AC-038 | A chef has effective station authority | They progress approved food through preparing, ready and served | Existing preparation transitions apply. Approval alone never marks food prepared or served. |
| AC-039 | A cashier holds QR review authority without `manageRestaurantOrders` | They attempt a protected kitchen action | Existing HTTP 403 permission refusal applies. QR review grants no station authority. |
| AC-040 | An approved batch's notification was missed or printing failed | KDS reconnects or staff recover the ticket | The original persisted batch is available once. Recovery does not create another preparation instruction. |
| AC-041 | Two guests share a table and their food has different progress | Each opens their status view | Each sees only their requests and applicable preparation progress. Neither sees the other's food or table balance. |

### User Story 5 — Preserve pricing, checkout and accounting (P1)

As a cashier, I want approved QR items to behave like ordinary accepted dine-in items throughout checkout and financial reporting.

**Independent test** — Compare equivalent QR-origin and staff-entered bills through repricing, splitting, settlement, reprinting and accounting.

| AC | Given | When | Then |
|---|---|---|---|
| AC-042 | Two KWD 2.500 products each include a KWD 0.250 modifier | Staff approve the request | The accepted unit price is KWD 2.750 and merchandise totals KWD 5.500. |
| AC-043 | A guest confirmed KWD 2.500 and the applicable price becomes KWD 2.750 | Staff attempt approval | `409 QR_QUOTE_CHANGED` applies. The guest must confirm KWD 2.750 before another staff approval can succeed. No food is dispatched by reconfirmation. |
| AC-044 | A KWD 2.500 line has already been accepted | The catalogue price changes to KWD 2.750 | Settlement retains KWD 2.500 for that line. A new quotation uses KWD 2.750. |
| AC-045 | A guest presents a mismatched expected amount of KWD 0.001 for a KWD 2.500 item or supplies a discount | Submission is validated | The mismatched quotation receives `409 QR_QUOTE_CHANGED`. A forbidden commercial field receives `400 QR_FIELD_FORBIDDEN`. |
| AC-046 | KWD 10.000 food, an authorized KWD 2.000 discount, 10% service and 5% exclusive food tax | A cashier previews the bill under station 5.2 | Discounted food is KWD 8.000, service KWD 0.800, tax KWD 0.400 and payable KWD 9.200. |
| AC-047 | A running bill has a recorded authorized service removal | Staff approve KWD 2.000 additional food | The removal persists. Added service is KWD 0.000. |
| AC-048 | A KWD 0.005 taxable line has an illustrative 10% exclusive tax | The server calculates tax | Tax rounds half-up to KWD 0.001 and payable is KWD 0.006. |
| AC-049 | An accepted KWD 11.000 bill and a waiter whose effective `createSales` was revoked | The waiter attempts collection | Payment controls are unavailable and the server returns HTTP 403. Authorized order-taking remains available. |
| AC-050 | An accepted KWD 11.000 bill and an authorized cashier with an open shift | The cashier receives KWD 20.000 cash | Change is KWD 9.000. Exactly KWD 11.000 is retained in the drawer. |
| AC-051 | The same bill lacks an eligible cash shift | Staff attempt cash collection | Existing `400 OPEN_SHIFT_REQUIRED` or `409 SHIFT_NOT_OPEN` applies according to the checkout path. |
| AC-052 | A KWD 11.000 dine-in bill | Authorized staff split it equally | Two existing split parts of KWD 5.500 result. Guest phones gain no billing authority. |
| AC-053 | KWD 10.000 merchandise, KWD 1.000 service and KWD 0.500 exclusive food tax | Staff settle KWD 11.500 with `autoPostSales` enabled | The existing posting debits tender KWD 11.500 and credits merchandise KWD 10.000, typed service revenue KWD 1.000 and tax KWD 0.500. Service uses the existing sales revenue account under station 5.2. |
| AC-054 | The same transaction has automatic posting disabled | Staff settle | The invoice and tender are recorded normally. No automatic GL posting is generated by QR. |
| AC-055 | Pending, rejected, withdrawn and expired requests each quote KWD 5.500 | The manager checks sales, stock, shifts and GL | Each contributes KWD 0.000 and creates no stock movement or accounting entry. |
| AC-056 | A guest supplies payment, tip, customer, loyalty, credit, gift-card, splitting, service-removal or staff-assignment fields | Submission is processed | `400 QR_FIELD_FORBIDDEN` applies. Existing authorized staff workflows remain available. |

### User Story 6 — Correct mistakes and end an ordering period (P1)

As a guest or manager, I want clear cancellation rules and protection against requests reaching the next party using the same table.

**Independent test** — Withdraw a request, correct accepted food, return settled merchandise and reopen the table for a different party.

| AC | Given | When | Then |
|---|---|---|---|
| AC-057 | A guest owns an unresolved KWD 3.000 request | They withdraw it before approval | The request becomes withdrawn. No bill or kitchen change occurs. |
| AC-058 | Staff approval races guest withdrawal | Both operations arrive concurrently | One decision succeeds. The losing operation receives the current authorized result or the applicable `409 QR_REQUEST_RESOLVED` or `409 QR_ALREADY_ACCEPTED`. |
| AC-059 | A KWD 3.000 request has been accepted | The guest attempts cancellation or editing | `409 QR_ALREADY_ACCEPTED` applies. The guest is directed to staff. |
| AC-060 | An unpaid bill contains a sent KWD 3.000 line | An authorized employee withdraws it with a valid recorded reason | Existing correction, kitchen retraction, audit and shift-summary rules apply. The bill decreases by the recalculated amount. |
| AC-061 | A cashier lacks kitchen-management authority | They attempt to cancel an order already sent to the kitchen | Existing `403 INSUFFICIENT_PERMISSIONS` applies. No kitchen instruction is withdrawn. |
| AC-062 | A paid KWD 11.000 invoice contains KWD 10.000 food and KWD 1.000 service | An authorized manager returns KWD 4.000 of eligible food | The corresponding service reversal is KWD 0.400. Total refund is KWD 4.400 under station 5.2. |
| AC-063 | A sale collected KWD 3.000 cash and KWD 8.000 card | A manager requests a KWD 4.400 cash refund | `400 REFUND_SPLIT_OVER_CAP` applies. A cashier without `processReturns` receives HTTP 403. |
| AC-064 | An eligible paid unsplit invoice and an issued dine-in split invoice | An authorized manager attempts voids | The eligible unsplit void uses existing reversal rules. Repetition receives `400 SALE_ALREADY_VOIDED`. Issued dine-in split void receives `409 SPLIT_VOID`. |
| AC-065 | Checkout completed, the table was released and staff opened a new ordering period | The next party scans the same printed QR | The new period contains no previous requests, bill details or payment information. A stale submission from the previous period receives `409 QR_TABLE_NOT_OPEN`. A fresh request is permitted. |
| AC-066 | Payment succeeded but order completion was interrupted | A guest or staff member attempts another addition | The original paid bill remains protected. Recovery completes against the original sale without another collection or replacement bill. |
| AC-067 | An ordering period has unresolved requests | Staff end the period, cancel the associated order or complete and release the table | Unresolved requests expire. Later approval cannot attach them to another period. Accepted records remain intact. |

### User Story 7 — Protect public access and isolate restaurants (P1)

As an owner, I want anonymous ordering to remain usable without exposing private restaurant information or allowing uncontrolled business operations.

**Independent test** — Use two tenants, two branches, overlapping table names, distinct guest browsers and concurrent requests at each documented limit.

| AC | Given | When | Then |
|---|---|---|---|
| AC-068 | An unknown, malformed, revoked or unpublished reference | A visitor opens it | The same generic `404 QR_UNAVAILABLE` response is returned without private restaurant information. |
| AC-069 | A valid guest identity for restaurant A | The visitor submits an unpublished item, foreign modifier or resource from restaurant B | The request receives the applicable `409 QR_ITEM_UNAVAILABLE` or `400 QR_MODIFIER_INVALID`. No foreign data or cross-tenant write results. |
| AC-070 | Two guests share a table | One guest attempts to retrieve or withdraw the other's request using its displayed reference | `404 QR_REQUEST_NOT_FOUND` applies. |
| AC-071 | An employee is restricted to branch A | They read, decide, replay or export a branch B request | A scoped resource lookup receives a generic 404. An explicit unauthorized branch selection receives `403 BRANCH_OUT_OF_SCOPE`. No branch B data is returned. |
| AC-072 | A reviewer loses effective QR authority while the inbox is open | They attempt approval or recovery through the stale screen | Fresh server authorization refuses the action with `403 QR_REVIEW_FORBIDDEN`. No bill or kitchen change occurs. |
| AC-073 | A guest or network has exhausted an applicable budget | Another request arrives inside that window | `429 QR_RATE_LIMITED` and retry guidance are returned. No additional business request is created. |
| AC-074 | Five unresolved requests occupy table A's capacity | Another guest submits at table A and a guest submits at otherwise eligible table B | Table A receives `429 QR_TABLE_BUSY`. Table B remains independently usable. Existing requests remain reviewable. |
| AC-075 | The required admission-control decision cannot be made | A guest submits | `503 QR_ORDERING_UNAVAILABLE` applies. No business request is created. Authenticated ordinary restaurant operations continue independently. |
| AC-076 | Twenty guests share restaurant Wi-Fi across twenty eligible tables | Each browses and submits one ordinary request within the documented budgets | All twenty requests are eligible for staff review without a shared-network false refusal. |
| AC-077 | A guest enters an invalid or overlong preparation note | They submit it | `400 QR_NOTE_INVALID` applies. Valid notes remain plain text on guest, POS, KDS and print surfaces. |
| AC-078 | A previously committed submission identity is reused with changed quantities, selections or notes | The guest retries | `409 QR_IDEMPOTENCY_CONFLICT` applies. The original request remains unchanged. |

### User Story 8 — Recover from connectivity loss (P1)

As a guest and cashier, I want accurate confirmation of whether the restaurant received an order without duplicated food or payments.

**Independent test** — Interrupt connectivity before submission, after submission, after approval and during synchronization of an existing offline register.

| AC | Given | When | Then |
|---|---|---|---|
| AC-079 | A guest loses connectivity before submitting | They tap Submit | The page identifies the draft as unsubmitted and displays `QR_ONLINE_REQUIRED`. No automatic future submission is scheduled. |
| AC-080 | The restaurant committed a KWD 6.000 request but the guest lost the response | The guest reconnects and explicitly retries or checks status | The original reference and current status are recovered. No duplicate food is requested. |
| AC-081 | A staff device is disconnected | Staff attempt opening, approval, refusal or another QR mutation | The action is unavailable with `QR_ONLINE_REQUIRED`. No QR command enters the offline register queue. |
| AC-082 | A request has received no approval for ten minutes | The original deadline is reached | It becomes expired immediately, including when no inbox is open. It has no financial or kitchen effect. |
| AC-083 | An approved QR bill is present in an eligible confirmed offline register snapshot | The register disconnects | Existing offline POS controls govern eligible staff actions. Pending QR requests and guest authority are absent. |
| AC-084 | A register holds unresolved local changes and the server accepts a separate QR addition | The register reconnects | Reconciliation preserves local evidence and the confirmed server bill. Conflicting changes enter existing review procedures without silent overwrite. |
| AC-085 | A register has existing handoff evidence for a kitchen action | Synchronization or recovery runs | Existing evidence prevents a duplicate original preparation instruction or automatic original print. |

### User Story 9 — Reconcile QR activity (P2)

As an authorized manager, I want to explain each request, approval and correction without confusing requested food with recognized sales.

**Independent test** — Reconcile ten distinct requests across two branches and compare their operational evidence with bills, kitchen records and financial reporting.

| AC | Given | When | Then |
|---|---|---|---|
| AC-086 | Ten requests comprise six accepted, two rejected, one withdrawn and one expired | A manager views activity for the applicable date and branch | Counts reconcile to ten distinct requests. Retries do not increase them. |
| AC-087 | A KWD 10.000 accepted request has a subsequent KWD 2.000 staff correction | The manager inspects history | The original KWD 10.000 acceptance, KWD 2.000 correction, responsible employees, reasons and current bill linkage remain distinguishable. |
| AC-088 | One request is pending, another accepted and unpaid, and another settled | A manager reviews sales reports | Only actual commercial settlement contributes to recognized sales under existing reporting rules. |
| AC-089 | A branch-scoped employee holds review and activity access | They inspect or export QR activity | Only authorized branch records are available. Public references, private guest credentials and sensitive admission-control data are excluded. |

### 5.1 Cross-story acceptance criteria

These criteria complete the lifecycle, financial, security and presentation obligations of the preceding stories.

| AC | Story | Given | When | Then |
|---|---|---|---|---|
| AC-090 | US1 | A manager changes a selection, prints, pauses, revokes or replaces a QR | Each action succeeds | One attributable management event records the applicable tenant, branch, table, action and time without a reusable QR credential. |
| AC-091 | US1 | An active table is renamed or reassigned to another branch | Staff save the change | A rename retains the physical identity. Reassignment requires a new explicit binding and invalidates old ordering access. An unresolved running bill cannot be silently transferred. |
| AC-092 | US2 | A published product is inactive, branch-ineligible, a service, gift-card issuance or requires an unsupported retail selection | A guest browses and attempts to submit it | It is not offered for ordering. Submission receives `409 QR_ITEM_UNAVAILABLE`. |
| AC-093 | US2 | A selling window spans 22:00–02:00 in the restaurant's time zone | The guest requests the product at 23:00, 01:00 and 03:00 local time | It is eligible at 23:00 and 01:00 and unavailable at 03:00, independently of the guest device's clock. |
| AC-094 | US2 | A guest has a draft containing quantities and paid modifiers | They change a choice, remove a line and change the language | The updated quotation, charges and expected amount remain accurate. No pending request exists until explicit submission. |
| AC-095 | US3 | Authorized staff open an eligible empty table | No guest request has been approved | The period is `OPEN`. No empty restaurant order, reservation, invoice, stock movement or kitchen batch exists. |
| AC-096 | US3 | Branch QR inactivity limit is 4h (default); a table bill of KWD 12.500 with accepted items is open; no staff activity on the table for 4h | A guest submits via QR, or staff look at the table | The guest gets `409 QR_TABLE_NOT_OPEN`; unresolved QR requests expire; the table stays open with the same bill (KWD 12.500), order lines, status and payments unchanged. Staff activity or explicit extension before the limit resets the window; a manager can set the branch limit (e.g. 2h). |
| AC-097 | US3 | An employee lacks applicable `dine_in` eligibility or the company has exhausted standard storage | They attempt the protected order creation or approval | The corresponding `403 ORDER_TYPE_NOT_ALLOWED` or `402 STORAGE_LIMIT` applies without partial business effects. |
| AC-098 | US3 | Staff create a normal table bill concurrently with first QR approval | Both operations finish | At most one running dine-in bill exists. Stale approval returns `409 CONFLICT` or `409 TABLE_UNAVAILABLE` and requires a fresh review. |
| AC-099 | US3 | A reviewer refuses without a valid reason, or attempts to accept only selected lines of one request | The operation is submitted | Missing or invalid refusal reason receives `400 QR_REASON_REQUIRED`. Partial approval receives `400 QR_FIELD_FORBIDDEN`. |
| AC-100 | US4 | A QR batch includes mixed pending, preparing, ready and served portions | A guest checks status | It is not described as wholly ready until every remaining relevant portion is ready or served. A printing attempt does not advance preparation status. |
| AC-101 | US4 | An approved batch exists alongside a held dessert | Staff send held portions and later settle the bill | The next send includes only outstanding portions. Settlement does not duplicate the QR preparation. Departed batches remain subject to existing KDS departure rules. |
| AC-102 | US5 | Changes in modifiers, tax or applicable service increase a KWD 5.500 quote to KWD 5.750 | Staff attempt approval and the guest subsequently confirms | Approval first receives `409 QR_QUOTE_CHANGED`. Reconfirmation preserves the original deadline. A separate valid staff decision accepts KWD 5.750. |
| AC-103 | US5 | A confirmed KWD 5.500 request falls to KWD 5.250 without a substitution | Staff approve it | The accepted amount is KWD 5.250. No higher amount is charged. Both quotations remain attributable. |
| AC-104 | US5 | A table has an existing discount, customer exemption or service removal | Another guest requests additional food | The server prices the bill using applicable saved rules. The guest receives only their own quotation and no private customer or bill information. |
| AC-105 | US5 | A KWD 7.001 eligible bill contains QR and staff-entered lines | Staff perform item and equal splitting in separate fixtures | Issued amounts reconcile exactly to KWD 7.001. Existing residual allocation rules apply. Active allocations prevent QR additions. |
| AC-106 | US5 | Equivalent QR and staff-entered bills are settled, retried and reprinted | Staff compare the results | Merchandise, discount, service, tax, invoice, stock, tender, receipt and GL effects agree to KWD 0.000. Each commercial effect occurs once. |
| AC-107 | US5 | A fully discounted eligible bill totals KWD 0.000 or a bill uses another supported GCC currency | Staff finish checkout | Existing zero-value rules create no fabricated cash movement. KWD, BHD and OMR use three decimals and SAR, AED and QAR use two. |
| AC-108 | US6 | A return concerns an issued split part, a partly refunded line or a service-bearing invoice with missing historical posting | Authorized staff return eligible remaining merchandise | Existing invoice boundaries, tender caps, stored service entitlement and station 5.2 exception reporting apply. No previously reversed amount is returned again. |
| AC-109 | US6 | A publication is disabled or revoked, a table is grouped or released, or the current period is closed | An old request or stale guest context is used | No new acceptance is possible against the invalidated period. Accepted history survives. A fresh scan cannot expose previous guest history. |
| AC-110 | US7 | The guest identity is missing, expired, revoked or belongs to another table | A visitor requests private history or attempts withdrawal | `404 QR_REQUEST_NOT_FOUND` applies. A fresh anonymous browser may still browse and submit a new request during an open period. |
| AC-111 | US7 | Guest and staff pages use shared infrastructure | Responses, caches, logs, print previews, errors and event subscriptions are inspected | No guest credentials, unapproved catalogue fields, private financial data, unrelated requests or authenticated event streams are exposed. |
| AC-112 | US7 | A request crosses the documented payload, line, portion, choice or note limit | The public endpoint processes the request | The applicable `413 QR_PAYLOAD_TOO_LARGE`, `400 QR_CART_INVALID`, `400 QR_MODIFIER_INVALID` or `400 QR_NOTE_INVALID` applies before any partial business mutation. |
| AC-113 | US7 | Multiple application instances receive concurrent traffic at a budget boundary | They process the final allowed operation, the next distinct operation and an identical committed replay | The boundary is enforced once across instances. A valid business replay consumes no additional distinct-order allowance. Transport protection still applies. |
| AC-114 | US7 | The client network address cannot be established or the permission service is unavailable | A public mutation or protected staff action is attempted | Public mutations retain mandatory protection or fail with `503 QR_ORDERING_UNAVAILABLE`. Staff actions fail closed without role-default authorization. |
| AC-115 | US8 | Approval committed but the reviewer lost the response | The same employee reconnects and replays the same approval | The same authorized outcome, order lines and batch are recovered. A changed operation identity payload receives `409 QR_IDEMPOTENCY_CONFLICT`. |
| AC-116 | US8 | A pending or reconfirmation-required request reaches 09:59.999 and then 10:00.000 from original submission | Approval is evaluated using server time at the protected transition | A valid approval before the deadline may succeed. At or after ten minutes it is refused with `409 QR_REQUEST_RESOLVED`. Reconfirmation does not extend the deadline. |
| AC-117 | US9 | Approval, refusal, withdrawal, expiry, correction and an intentionally rolled-back approval occur | An authorized manager reconciles the activity | Successful transitions have one attributable event each. A failed approval has no successful acceptance event. Expiry is counted once. |
| AC-118 | US1–US9 | Arabic RTL and English LTR are selected at 390, 820, 1024 and 1440 px | Users complete the applicable guest and staff journeys | All eight combinations have readable monetary values, localized statuses, Latin digits, Gregorian dates and no horizontal page overflow. Touch targets are at least 44 px below 1024 px. |
| AC-119 | US3, US7 | Effective permissions are loading, stale, missing, revoked or associated with a previous identity | A user opens QR management, inbox or activity | Protected controls, reads and actions remain closed until the current identity has an affirmative, current authorization decision. |
| AC-120 | US3, US8 | A pending request has no decision and staff pause ordering, then resume it before the deadline | Staff refresh the inbox | The request retains its original deadline. It can be reviewed again if still eligible. Pausing never extends the deadline or triggers automatic acceptance. |

## 6. Functional requirements

Each requirement is normative. The acceptance references define observable verification obligations.

### 6.1 Publication and table association

| ID | Requirement | AC |
|---|---|---|
| FR-001 | Restrict QR ordering to eligible restaurant tenants and disable it by default. | 001, 008 |
| FR-002 | Require effective `manageQrOrdering` for publication, management and printing. Grant it to owners and managers by default. | 002, 004, 119 |
| FR-003 | Preserve company-scope requirements for company-wide table administration. | 005 |
| FR-004 | Bind every current QR publication to exactly one tenant, branch and physical table. | 002, 003, 091 |
| FR-005 | Resolve the branch from the validated publication. Never infer it from guest fields, a default branch or the reviewing employee. | 003, 021, 069 |
| FR-006 | Support publishing, pausing, resuming, unpublishing, issuing, printing, revoking and replacing codes. | 002, 006, 007, 090, 120 |
| FR-007 | Invalidate superseded references and their ordering authority without rewriting accepted commercial history. | 006, 109 |
| FR-008 | Include restaurant, branch and table labels on the printable QR. | 002 |
| FR-009 | Require explicit per-branch product publication. Never expose the full internal catalogue by enabling QR. | 003, 092 |
| FR-010 | Record successful publication and code lifecycle actions with actor, scope and time. | 090 |

### 6.2 Public menu and guest identity

| ID | Requirement | AC |
|---|---|---|
| FR-011 | Permit anonymous browsing without an account, application installation, phone number or email. | 009, 011 |
| FR-012 | Restrict public presentation to approved identity, table label, menu content, selling prices, choices and applicable dietary data. | 009, 015, 111 |
| FR-013 | Exclude costs, margins, supplier data, unnecessary internal identifiers, precise stock, employee details, other guests and private financial records. | 041, 104, 111 |
| FR-014 | Exclude inactive, unpublished and unsupported products, including service-only selections and gift-card issuance. | 016, 069, 092 |
| FR-015 | Enforce publication, active state, branch restrictions, availability and tenant-local selling windows. | 016, 092, 093 |
| FR-016 | Validate modifier ownership, active groups, required choices, minimums, maximums and uniqueness. | 014, 069, 112 |
| FR-017 | Show modifier price effects and safe availability information before confirmation. | 013, 016, 094 |
| FR-018 | Permit guest revision and removal of draft quantities and choices. | 094 |
| FR-019 | Carry plain-text preparation notes of up to 200 Unicode characters per line to authorized preparation surfaces. | 017, 034, 077 |
| FR-020 | Present recorded dietary and allergen information without inferring safety guarantees. | 015 |

### 6.3 Opening and ordering-period lifecycle

| ID | Requirement | AC |
|---|---|---|
| FR-021 | Require an authorized employee to explicitly open an eligible table before submission. | 010, 011, 095 |
| FR-022 | Opening alone must not create an empty bill, reservation, kitchen ticket, inventory movement or financial document. | 095 |
| FR-023 | Permit anyone possessing the valid QR to submit while the table is open. Require no per-seating credential, registration or evidence of physical presence. | 011, 012 |
| FR-024 | Automatically distinguish private guest histories on different browsers without creating customer accounts. | 041, 070, 110 |
| FR-025 | Bind requests and private history to their original tenant, branch, physical table and ordering period. | 065, 069, 109 |
| FR-026 | Permit staff to close empty periods. Invalidate the applicable period on completion, cancellation, release or reassignment. | 065, 067, 109 |
| FR-027 | QR ordering on a table switches off after 4 hours with no staff activity on that table (configurable per branch; default 4h; flagged for pilot). It only disables new QR submissions and expires unresolved QR requests; it NEVER closes, changes or settles the table, its bill, its order lines or any money. Any staff activity on the table, or an explicit extension, resets the window. | 096 |
| FR-028 | Prevent anonymous seating, reservation activation, table grouping decisions or occupancy changes. | 031, 095 |
| FR-029 | Revalidate current publication, period, table and applicable bill eligibility at protected transitions. | 007, 028–032, 109, 120 |

### 6.4 Submission and mandatory staff review

| ID | Requirement | AC |
|---|---|---|
| FR-030 | Persist one identifiable pending request with immutable submitted selections, notes, quantities, quote, currency, original timestamp and period association. | 017, 018, 042 |
| FR-031 | A pending request must not occupy a table, create order lines, reserve stock, dispatch preparation or generate financial effects. | 012, 020, 033, 055 |
| FR-032 | Show a recognizable reference and distinguish awaiting confirmation from acceptance. | 017, 079, 080 |
| FR-033 | Provide a branch-scoped inbox in restaurant POS and Orders with counts, elapsed time, table, selections, notes and quoted amounts. | 020, 071 |
| FR-034 | Require effective `reviewQrOrders`, `takeRestaurantOrders` and `dine_in` eligibility for review decisions. | 026, 072, 097, 119 |
| FR-035 | Default reviewers are owners, managers, cashiers and waiters. Existing chef permissions alone must never authorize QR review. | 020–027 |
| FR-036 | Preserve branch access and company-wide table assignment restrictions. | 005, 027, 071 |
| FR-037 | Require an explicit whole-request approval or refusal. Record a valid refusal reason and provide a safe guest explanation. | 012, 025, 099 |
| FR-038 | First approval creates one eligible restaurant order under the accepting employee, retaining an eligible assigned server. | 021, 098 |
| FR-039 | Subsequent approvals append to the existing eligible running bill. | 022, 023, 098 |
| FR-040 | Validate bill version, branch, table ownership, status, payment protection, split state, shift eligibility and current authority. | 027–032, 066, 072 |
| FR-041 | Preserve storage quota and order-type restrictions for commercial creation and acceptance. | 097 |
| FR-042 | Reject guest-supplied commercial overrides, staff assignments, customer identity, tenancy, branch, table reassignment and order-type fields. | 045, 056 |
| FR-043 | Make submission, withdrawal, approval, refusal and confirmation retry-safe. | 018, 024, 058, 080, 115 |
| FR-044 | Reject operation-identity reuse with materially different content. | 078, 115 |
| FR-045 | Give each request exactly one terminal review result. Replays cannot resurrect resolved requests. | 024, 058, 067, 116 |
| FR-046 | Expire every unapproved request ten minutes after original submission, including requests awaiting revised confirmation. | 082, 102, 116, 120 |
| FR-047 | Keep accepted request provenance visible alongside the resulting bill lines without identifying the guest as an employee or customer. | 021, 023, 087 |

### 6.5 Kitchen and guest status

| ID | Requirement | AC |
|---|---|---|
| FR-048 | Commit approval, accepted lines, bill changes and preparation batch atomically. | 034, 036 |
| FR-049 | Submit exactly the newly approved QR portions without dispatching unrelated held portions. | 035 |
| FR-050 | Subsequent kitchen sends and settlement must recognize previously approved QR portions as submitted. | 101 |
| FR-051 | Identify table, order, batch, QR origin, products, quantities, choices and preparation notes on kitchen output. | 034 |
| FR-052 | Exclude prices, discounts, payment data, guest credentials and financial adjustment reasons from preparation documents. | 034, 111 |
| FR-053 | Preserve branch output modes, browser printing, automatic printing, reprinting and KDS visibility. | 037, 040 |
| FR-054 | Preserve existing preparation transitions, withdrawal permissions, retraction acknowledgement and station controls. | 038, 039, 060, 061 |
| FR-055 | Distinguish pending, confirmation required, accepted, preparing, ready, served, rejected, withdrawn and expired where supported by evidence. | 017, 025, 038, 041, 057, 082, 102 |
| FR-056 | Do not describe partially prepared remaining portions as wholly ready. | 100 |
| FR-057 | Approval, notification or printing cannot establish physical preparation or service. | 038, 100 |
| FR-058 | Return only the original guest's authorized request history and applicable progress. | 041, 065, 070, 110 |
| FR-059 | Preserve normal dine-in batch departure and settlement behavior. Guest status must not reopen departed batches. | 101 |

### 6.6 Pricing and financial integrity

| ID | Requirement | AC |
|---|---|---|
| FR-060 | Derive prices and totals from authoritative restaurant pricing and validated modifiers. | 013, 042, 045 |
| FR-061 | Compute with exact minor units and currency-specific per-line half-up rounding. | 048, 107 |
| FR-062 | Show merchandise, applicable quoted tax, service and expected request total before submission. | 013, 046, 094 |
| FR-063 | Use ordinary dine-in terms without exposing another customer's financial conditions or bill history. | 041, 104 |
| FR-064 | Require fresh guest confirmation for every applicable increase before acceptance. Never approve a higher substitution silently. | 043, 102, 103 |
| FR-065 | Preserve accepted selling price and modifier evidence after catalogue changes. | 042, 044 |
| FR-066 | Preserve existing bill discounts, tax templates, exemptions, service snapshots, service removal and voluntary tip policy. | 046, 047, 104 |
| FR-067 | Follow station 5.2 service calculations, removal persistence, proportional reversal, historical posting and typed revenue rules. | 046, 047, 053, 062, 108 |
| FR-068 | Introduce no automatic QR fee, compulsory tip, separate tender, tax category or revenue account. | 046, 053, 106 |
| FR-069 | Requests do not independently create invoices, receivables or recognized obligations. | 020, 055, 088 |
| FR-070 | Require existing effective restaurant collection authority, shift eligibility and tender rules. | 049–051 |
| FR-071 | Reserve permitted discounts, tips, customer associations, loyalty, credit, gift-card redemption, splitting and service removal for authorized staff. | 047, 056 |
| FR-072 | Preserve equal and item splitting and protect active allocations and issued parts from additions. | 029, 052, 105 |
| FR-073 | Use existing checkout and settlement paths exactly once for invoices, tenders, drawer, inventory and applicable accounting. | 050, 053, 106 |
| FR-074 | Observe `autoPostSales`. Applicable cash movements post at most once and exactly once when enabled. | 053, 054, 106 |
| FR-075 | Keep operational QR provenance separate from financial recognition based on commercial documents. | 055, 088 |
| FR-076 | Preserve receipt, reprint and linked return agreement with accepted commercial records. | 062, 106, 108 |

### 6.7 Corrections and returns

| ID | Requirement | AC |
|---|---|---|
| FR-077 | Permit a guest to withdraw only their own unresolved request. | 057, 058, 070 |
| FR-078 | End guest editing and withdrawal authority immediately upon acceptance. | 059 |
| FR-079 | Preserve staff permissions, order versions, sent quantities, valid reasons and kitchen retractions for corrections. | 060, 061 |
| FR-080 | Preserve applicable sent-item withdrawals in existing shift-close and daily-summary evidence. | 060, 087 |
| FR-081 | Use existing linked return and eligible sale-void workflows for paid merchandise. | 062–064 |
| FR-082 | Respect original tender caps, split boundaries, historical prices and remaining reversal entitlement. | 063, 108 |
| FR-083 | Keep original QR history after cancellation or reversal. Never restore expired ordering authority. | 064, 065, 087, 109 |

### 6.8 Public protection and isolation

| ID | Requirement | AC |
|---|---|---|
| FR-084 | Carry tenant ownership on every tenant-owned QR record and original branch on branch-dependent records. | 069, 071, 089 |
| FR-085 | Use established tenant transactions, RLS and explicit tenant filters for every tenant-data operation. | 068, 069, 071 |
| FR-086 | Validate ownership of publications, periods, requests, products, choices, bills and kitchen references. | 069, 070, 109 |
| FR-087 | Use opaque, independently revocable public references and private guest identities. | 006, 068, 110 |
| FR-088 | A displayed request reference cannot authorize private access or cancellation. | 070 |
| FR-089 | Return consistent generic public failures without disclosing tenant existence, internal policy or private status. | 068, 069, 110 |
| FR-090 | Enforce separate budgets for menu access, quotations, submissions, private status and guest mutations. | 073, 113 |
| FR-091 | Apply mutation limits across guest, table, ordering-period and network dimensions while accommodating ordinary shared Wi-Fi. | 074, 076 |
| FR-092 | Enforce limits under concurrent requests across application instances. | 113 |
| FR-093 | Fail closed when mandatory public mutation protection cannot be established. Unknown network identity must not disable protection. | 075, 114 |
| FR-094 | Bound request size, quantities, selections and notes before partial business effects. | 019, 077, 112 |
| FR-095 | Handle all guest text as untrusted plain text throughout guest, staff and printing surfaces. | 077, 111 |
| FR-096 | Prevent shared-cache disclosure of private identities, request history or unauthorized catalogue and restaurant data. | 111 |
| FR-097 | Recheck current membership, effective permissions and branch scope for review, replay, reporting and export. | 071, 072, 089, 119 |
| FR-098 | Scope staff notifications by tenant and branch. Public guests must not receive authenticated restaurant event streams. | 041, 111 |
| FR-099 | Public QR operations must grant no authenticated order, table, kitchen, inventory, customer, accounting or offline-register authority. | 056, 070, 111 |
| FR-100 | Distinguish input failures, protection refusals, staff refusals, expiry and successful decisions without reusable guest credentials. | 025, 090, 111, 117 |

### 6.9 Connectivity, audit and accessibility

| ID | Requirement | AC |
|---|---|---|
| FR-101 | Require live server confirmation for opening, submission, reconfirmation, withdrawal and staff decisions. | 079, 081 |
| FR-102 | Permit an unsubmitted draft during disconnection without automatic future submission. | 079 |
| FR-103 | Recover uncertain submission and acceptance outcomes using their original operation identities. | 080, 115 |
| FR-104 | Exclude unresolved QR requests and QR decisions from the authenticated offline POS queue. | 081, 083 |
| FR-105 | Permit confirmed accepted restaurant lines to follow existing eligible offline snapshot rules. | 083 |
| FR-106 | Preserve unresolved register evidence, protected payments, kitchen handoff history and current bills during reconciliation. | 084, 085 |
| FR-107 | Record successful business transitions exactly once. A rollback must never generate a successful acceptance event. | 090, 117 |
| FR-108 | Retain scoped references, original and accepted values, decision evidence, responsible employees and linked commercial records. | 087, 117 |
| FR-109 | Permit authorized reconciliation of request counts by branch and tenant-local date. | 086, 089 |
| FR-110 | Require no guest contact details or customer profile for ordinary QR ordering. | 009, 011 |
| FR-111 | Support Arabic RTL and English LTR for all changed guest and staff interactions. | 094, 118 |
| FR-112 | Support 390, 820, 1024 and 1440 px without page overflow and with required touch targets. | 118 |
| FR-113 | Use Latin digits, supported currency precision, Gregorian dates and tenant-local time. | 093, 107, 118 |
| FR-114 | Distinguish pending, accepted, quoted, settled and uncertain connectivity states using text and accessible cues independent of color. | 017, 079, 080, 100, 118 |

## 7. Permission matrix

The matrix describes default grants. Existing effective permission overrides, custom-role inheritance, module access, order-type eligibility and scope remain authoritative.

| Action | Owner | Manager | Cashier | Waiter | Chef | Guest |
|---|---|---|---|---|---|---|
| Publish, print, disable or replace QR | Yes | Yes | No | No | No | No |
| Open, extend or close QR ordering | Yes | Yes | Yes | Yes | No | No |
| Read QR inbox and decide requests | Yes | Yes | Yes | Yes | No | No |
| Create first table-bound bill | Company scope | Company scope | Company scope | Company scope | No default QR grant | No |
| Append to eligible branch bill | Yes | Yes | Yes | Yes | No default QR grant | No |
| Manage preparation | Yes | Yes | No | Yes | Yes | No |
| Collect payment | Existing grants | Existing grants | Existing grants | Effective collection grants | No by default | No |
| Return or void eligible sales | Existing grants | Existing grants | No by default | No by default | No by default | No |
| View QR activity | Existing activity authority | Existing activity authority | No by default | No by default | No by default | No |
| Withdraw own unresolved request | No impersonation | No impersonation | No impersonation | No impersonation | No impersonation | Yes |

Opening and operating a QR period uses the dedicated review authority and applicable restaurant access. Company-wide table administration and first table assignment retain their existing scope restrictions.

A branch-scoped reviewer may operate against an established eligible bill without receiving the full company table list.

A dedicated grant never implicitly grants payment, refund, void, station-management or company-wide administration permissions.

## 8. Operational limits

Initial engineering limits for the heavy-tier implementation.

| Control | Limit | Refusal |
|---|---|---|
| Public menu reads | 120 per trusted network identity per minute | `429 QR_RATE_LIMITED` |
| Quotation requests | 30 per guest per minute and 240 per network per minute | `429 QR_RATE_LIMITED` |
| Distinct submissions per guest | 3 per five minutes | `429 QR_RATE_LIMITED` |
| Distinct submissions per physical table | 12 per five minutes | `429 QR_RATE_LIMITED` |
| Distinct submissions per ordering period | 12 per five minutes | `429 QR_RATE_LIMITED` |
| Distinct submissions per network | 120 per five minutes | `429 QR_RATE_LIMITED` |
| Outstanding requests per table | 5 pending or confirmation-required requests | `429 QR_TABLE_BUSY` |
| Private status reads | 30 per guest per minute and 1,200 per network per minute | `429 QR_RATE_LIMITED` |
| Withdrawal and reconfirmation | 12 per guest per minute and 240 per network per minute | `429 QR_RATE_LIMITED` |
| Decoded request body | 32 KiB | `413 QR_PAYLOAD_TOO_LARGE` |
| Cart | 1–20 lines | `400 QR_CART_INVALID` |
| Quantity | 1–10 whole portions per line and 50 per request | `400 QR_CART_INVALID` |
| Modifier selections | Maximum 20 distinct choices per line, subject to stricter group rules | `400 QR_MODIFIER_INVALID` |
| Preparation note | 200 Unicode characters per line | `400 QR_NOTE_INVALID` |
| Unapproved request lifetime | 10 minutes from original server submission time | `409 QR_REQUEST_RESOLVED` on late decisions |
| QR inactivity switch-off | 4 hours of no staff activity on the table (per-branch setting, pilot flag); disables QR ordering only, never touches the bill or money | `409 QR_TABLE_NOT_OPEN` |

Limits apply across application instances. The table budget survives reopening within its current five-minute window.

A committed identical replay does not consume another distinct-submission allowance. Transport-level protection remains applicable.

Responses include `Retry-After` for time-based limits. A full pending capacity response advises the guest to wait or contact staff.

## 9. Refusal contract and precedence

The following `QR_*` codes are introduced by station 5.9. Existing restaurant refusal contracts retain their established HTTP status, code, reason or issue representation.

| HTTP | Code | Meaning |
|---|---|---|
| 400 | `QR_BUSINESS_INELIGIBLE` | Company cannot publish restaurant QR ordering |
| 400 | `QR_CART_INVALID` | Invalid cart structure or quantity |
| 400 | `QR_MODIFIER_INVALID` | Missing, invalid, duplicated or excessive choices |
| 400 | `QR_NOTE_INVALID` | Invalid preparation note |
| 400 | `QR_FIELD_FORBIDDEN` | Unsupported or privileged field or partial decision |
| 400 | `QR_REASON_REQUIRED` | Missing or unsupported refusal reason |
| 402 | `STORAGE_LIMIT` | Existing standard storage quota refusal |
| 403 | `QR_MANAGE_FORBIDDEN` | Effective publication authority missing |
| 403 | `QR_REVIEW_FORBIDDEN` | Effective QR review authority missing |
| 403 | `ORDER_TYPE_NOT_ALLOWED` | Existing restaurant order-type restriction |
| 403 | `COMPANY_SCOPE_REQUIRED` | Existing company-wide table requirement |
| 403 | `BRANCH_OUT_OF_SCOPE` | Explicit branch selection is outside current authority |
| 404 | `QR_UNAVAILABLE` | Public reference unavailable |
| 404 | `QR_REQUEST_NOT_FOUND` | Private request unavailable to this guest |
| 409 | `QR_ORDERING_PAUSED` | Published menu currently accepts no new ordering decisions |
| 409 | `QR_TABLE_NOT_OPEN` | No eligible current opening, or stale ordering period |
| 409 | `QR_ITEM_UNAVAILABLE` | Requested product is unavailable |
| 409 | `QR_QUOTE_CHANGED` | Current terms require fresh confirmation |
| 409 | `QR_REQUEST_RESOLVED` | Request already resolved or expired |
| 409 | `QR_ALREADY_ACCEPTED` | Guest modification or cancellation is no longer permitted |
| 409 | `QR_BILL_NOT_EDITABLE` | Associated bill cannot receive additions |
| 409 | `QR_IDEMPOTENCY_CONFLICT` | Operation identity reused with changed material content |
| 409 | `QR_ONLINE_REQUIRED` | Live QR operation required |
| 409 | `TABLE_UNAVAILABLE` | Existing table conflict |
| 409 | `CONFLICT` | Restaurant bill version changed |
| 409 | `SHIFT_NOT_OPEN` | Existing shift protection |
| 409 | `SPLIT_ALLOCATION_ACTIVE` | Split allocation prevents additions |
| 409 | `PAYMENT_VERIFICATION_PENDING` | Protected payment prevents changes |
| 413 | `QR_PAYLOAD_TOO_LARGE` | Decoded request exceeds the body limit |
| 429 | `QR_RATE_LIMITED` | Applicable request budget exhausted |
| 429 | `QR_TABLE_BUSY` | Outstanding-request capacity exhausted |
| 503 | `QR_ORDERING_UNAVAILABLE` | Mandatory public ordering protection unavailable |
| 503 | `QR_ACCEPT_UNAVAILABLE` | Required acceptance transaction could not complete safely |

### 9.1 Precedence

1. Enforce transport size and mandatory admission protection.
2. Authenticate staff and establish current effective authority where required.
3. Resolve public or private ownership without resource enumeration.
4. Recover an authorized identical committed replay before creating a new business effect.
5. Reject an operation identity reused with changed content.
6. Evaluate terminal state and original expiry.
7. Evaluate publication, ordering period, table and branch eligibility.
8. Validate cart, product and modifier eligibility.
9. Apply protected payment, split, bill-version, quota, shift and applicable commercial controls.
10. Require fresh guest confirmation for an increase.
11. Perform the authorized transition atomically.

Public responses translate internal financial or authorization details into safe guest-facing explanations.

A disconnected client displays `QR_ONLINE_REQUIRED` locally when no HTTP response exists. It must not fabricate a server refusal or successful result.

## 10. Edge cases and financial invariants

| Situation | Required behavior |
|---|---|
| Photograph of the printed QR | Submission is permitted during an eligible opening. Review remains mandatory. |
| Same food from two different guests | Distinct confirmed operations remain independent requests. |
| Browser storage is cleared | No previous private history is revealed. The guest may place a fresh eligible request. |
| Bill exists before the opening | Bind only an eligible bill for the same tenant, branch and physical table. |
| Staff refuse one guest after approving another | Preserve the other guest's accepted lines and preparation evidence. |
| Product becomes unavailable after submission | Refuse approval without a substitution. The guest may withdraw and submit a revised cart. |
| Price falls before acceptance | Apply the lower authoritative amount and retain original evidence. |
| Bill already has a service removal | New food does not restore service. |
| Branch has never operated a cash shift | Preserve existing table-bill eligibility. Cash collection still requires an eligible shift. |
| Restaurant pauses ordering | Preserve unresolved evidence until decision, expiry or invalidation. Block new submissions and approval while paused. |
| Restaurant revokes publication | Close associated ordering authority and expire unresolved requests. Preserve accepted bills. |
| Reservation or grouping changes | Suspend or close incompatible ordering access before another acceptance. |
| Printer fails after commit | Recover the existing batch through the normal printing controls. |
| A transaction rolls back | No successful acceptance event, bill addition or kitchen allocation survives. |
| Payment succeeded before completion failed | Recover the original sale and finish the existing order. |
| Guest requests an allergy-related substitution | Carry the note accurately and direct the guest to staff. Never guarantee suitability. |

The following invariants apply throughout the feature.

1. An unresolved or unsuccessful request contributes KWD 0.000 to recognized sales, drawer cash and GL.
2. One successful approval contributes each accepted quantity once to one running bill.
3. Each accepted portion has exactly one original preparation allocation.
4. A QR approval never dispatches unrelated held portions.
5. Existing accepted prices survive ordinary catalogue changes.
6. Equivalent restaurant transactions reconcile to KWD 0.000 across their commercial outcomes.
7. QR origin never changes settlement authority.
8. Refunds stay within each tender's remaining entitlement.
9. Duplicate delivery cannot generate a second business effect.
10. A public guest cannot create or modify a financial document directly.

## 11. Key entities

| Entity | Required evidence |
|---|---|
| Branch publication settings | Tenant, branch, enabled and paused states, current revision |
| Published product | Tenant, branch, product, public selection and presentation |
| Table publication | Tenant, branch, physical table, current opaque reference identity and issue history |
| Ordering period | Tenant, branch, table, opening employee, opening time, extension, closure and associated bill |
| Guest identity | Automatic private identity, original scope, validity and revocation |
| QR request | Original operation, guest, period, quotation, timestamps, deadline and lifecycle |
| Request line | Product, selected choices, quantity, note and original monetary evidence |
| Quotation revision | Previous and current terms, reason and guest confirmation time |
| Review decision | Reviewer, outcome, reason, time and commercial links |
| Restaurant order | Existing branch-bound dine-in bill, assigned server, accepted lines and version |
| Kitchen batch | Existing preparation identity and approved line allocations |
| Commercial records | Existing invoice, split parts, tenders, inventory, GL and reversals |
| Operational activity | Scoped, attributable transitions and safe refusal evidence |

## 12. Success criteria

| ID | Measurable outcome |
|---|---|
| SC-001 | At least 19 of 20 first-time guests complete a two-item submission including a modifier within 90 seconds of opening an eligible menu, without entering a seating credential. |
| SC-002 | At 100 simultaneous guest sessions, at least 95% of published menus become usable within three seconds on the documented pilot mobile connection. |
| SC-003 | Under normal connectivity, at least 95% of committed requests appear in the authorized inbox within five seconds. Approved batches become available to configured kitchen output within five seconds. |
| SC-004 | At least 60 equivalent QR and staff-entered bills reconcile merchandise, discounts, tax, service, tips and payable amounts to KWD 0.000. |
| SC-005 | At least 30 duplicate, concurrency and lost-response scenarios produce one business result per successful distinct operation. |
| SC-006 | At least 20 mixed kitchen scenarios submit every approved QR portion once without unrelated held portions. |
| SC-007 | At least 20 split, correction, return, void and accounting scenarios reconcile exactly under existing tender and posting rules. |
| SC-008 | All tested tenant, branch, guest, revoked-access and effective-permission violations produce zero unauthorized disclosures and zero unauthorized business mutations. |
| SC-009 | Every configured admission boundary is enforced under concurrency. Twenty ordinary guests on shared restaurant Wi-Fi can browse and submit within their independent allowances. |
| SC-010 | At least 20 outage and synchronization scenarios produce no false confirmation, duplicate preparation, duplicate collection or silently lost register evidence. |
| SC-011 | Every tested unanswered request becomes ineligible at its original deadline. Turnover prevents old requests from reaching a new ordering period. |
| SC-012 | Every successful approval can be traced to its request, authenticated reviewer, restaurant order, accepted lines and preparation batch. |
| SC-013 | Every changed guest and staff screen passes all eight required viewport-language combinations. |

## 13. Dependencies and compatibility

- Station 5.0 supplies accepted restaurant bills, kitchen allocations, corrections and settlement behavior.
- Station 5.1 supplies equal and item splitting.
- Station 5.2 supplies service-charge policy, removal, historical reversal and accounting behavior. See `specs/019-service-charge/`.
- Station 5.3 supplies browser kitchen printing and branch output configuration.
- Station 006 supplies authenticated offline registers, local commands, protected handoffs and reconciliation.
- Payments stage 3 supplies protected attempts, tender restrictions and payment recovery.
- Station 5.10 delivery zones and branch opening hours do not impose delivery-hour restrictions on dine-in QR requests. See `specs/020-delivery-zones-hours/`.
- Existing restaurant tables are company-wide. Restaurant orders are branch-bound.
- Existing general public-read limits are insufficient as the sole protection for anonymous commercial requests.
- Existing kitchen sending submits all outstanding portions. Station 5.9 requires a narrower atomic dispatch operation.

Dependencies describe required integration behavior. They do not assert that independently specified stations are implemented in this worktree.

## 14. Constitution check

| Principle | Commitment |
|---|---|
| I. Tenant isolation | Explicit tenant predicates, restricted tenant transactions, branch validation, private guest ownership and two-tenant PGlite coverage |
| II. Money correctness | Exact minor units, historical amounts, existing service and tax rules, tender caps and balanced postings |
| III. Test-backed delivery | Numbered acceptance criteria, persistence tests, real concurrency proofs where necessary and mandatory implementation gates |
| IV. Migration discipline | Additive PM-numbered migration, journal consistency and no historical financial rewrite |
| V. Arabic-first responsive UI | Arabic RTL, English LTR, four viewports, 44 px touch targets and ui-sdk adoption on touched components |
| VI. Production safety | No production operation, credential exposure or live customer-data requirement |
| VII. Spec-driven delivery | Eight dated owner decisions incorporated, heavy-tier independent review and debate required |

