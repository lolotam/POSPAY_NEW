# Feature Specification: Restaurant delivery platforms — Phase 1 (station 5.8 part 1)

**Feature Branch**: `spec/023-delivery-platforms-p1`

**Created**: 2026-12-19

**Revised**: 2026-12-19

**Status**: Revised specification incorporating owner decisions 5.8-Q1–Q8.

**Delivery**: Heavy tier. Constitution 1.1.1 applies.

**Input**: Allow restaurants to record orders received through external delivery platforms such as Talabat and Deliveroo, prepare them through the existing restaurant workflow, recognize their financial contribution and report performance by platform. Phase 1 supports manual entry only. Preserve a stable external order identity suitable for future connectors.

## Clarifications

### Session 2026-12-19 — owner answers via PM

The owner selected Option 1, the recommended option, for all eight decisions. These answers supersede the earlier draft.

| ID | Decision | Owner answer |
|---|---|---|
| 5.8-Q1 | Authority | المالك يضبط المنصات والفروع والعمولات، والمالك والمدير والكاشير يسجّلوا الطلبات، والمطبخ يجهّز، وتقارير العمولات للمالك والمدير بس |
| 5.8-Q2 | Identity | نطلب رقم الطلب الكامل، ونمنع تكراره لنفس المنصة والفرع حتى بعد الإلغاء، ونفتح الطلب القديم للكاشير |
| 5.8-Q3 | Prices and promotions | نسجّل سعر البيع الفعلي على المنصة بصلاحية تغيير السعر، ونخصم بس الجزء اللي المطعم بيتحمّله، ونستبعد توصيل المنصة وبقشيش السائق |
| 5.8-Q4 | Collection | ندعم الطلبات اللي المنصة مسؤولة عن تحصيلها بس، والكاشير يؤكد التحصيل ويصدر الفاتورة، والمبلغ يبقى مستحق على المنصة، من غير Split أو تحصيل تاني |
| 5.8-Q5 | Commission, tax and accounting | نحسب عمولة تقديرية بنسبة لكل منصة وفرع على الأكل بعد خصم المطعم وقبل الضريبة، ونطبّق ضريبة المطعم المعتادة، ونسجّل كامل المستحق على المنصة في GL، والعمولة التقديرية في التقرير بس |
| 5.8-Q6 | Fulfilment and visibility | سائق المنصة يوصّل، والكاشير يشوف تفاصيل الطلب وأسعاره، والـKDS وتذكرة المطبخ يظهر عليهم اسم المنصة ورقم الطلب والأصناف بس، وإيصال العميل يظهر فاتورة المطعم والدفع عبر المنصة، من غير عنوان أو عمولة أو QR للدفع |
| 5.8-Q7 | Corrections and reversals | الكاشير يلغي قبل الإرسال، وبعده الإلغاء بصلاحية إدارة الطلبات وسبب، وبعد الفاتورة المدير يسجّل Refund مؤكد من المنصة أو Void لفاتورة اتسجّلت بالغلط، والعمولة التقديرية ترجع بنسبة المرتجع، والأكل التالف يتسجّل هالك |
| 5.8-Q8 | Offline operation | طلبات المنصات تشتغل Online بس، ولو الاتصال قطع أثناء الحفظ نسترجع نتيجة العملية لما يرجع، والطلبات العادية تفضل شغالة Offline |

### Interpretation of the approved decisions

- A platform order remains a restaurant delivery order throughout its lifetime.
- The platform supplies the rider and is responsible for guest collection. An operator records external collection explicitly. PosPay does not contact the platform.
- An external reference is the full identifier displayed by the platform. It remains independent of restaurant order, kitchen batch and invoice numbers.
- Owner-only configuration and owner/manager-only commercial reporting are eligibility boundaries. Effective permissions, custom-role resolution, module access, branch scope and existing restaurant restrictions also apply.
- A cashier can cancel an unpaid order before its first kitchen submission. After any submission, cancellation requires effective restaurant management authority and a reason. Withdrawing every portion does not erase submission history.
- A platform refund records a refund already confirmed by the platform. An erroneous invoice may instead be voided by an authorized manager or owner. Neither operation sends money to a guest.
- Commission is an estimate available through authorized commercial reporting only.
- A platform order is online-only, including orders with a zero delivery fee. Recovery of an interrupted online submission is permitted.

## User Scenarios & Testing

All eight stories belong to Phase 1 and have priority P1.

All monetary examples use KWD expressed to three decimal places. Rates and tax examples are illustrative. Unless a scenario states otherwise, the actor has the required current permissions, the restaurant is active, the branch is accessible, the register satisfies the applicable trading requirements and no protected attempt is outstanding.

A refusal leaves the previously committed state intact. It creates no successful activity, new invoice, payment, stock movement, kitchen submission, commission recognition or accounting entry.

### User Story 1 — Configure delivery platforms (Priority P1)

As a restaurant owner, I want to configure named platforms and their branch-specific commissions so that staff select the correct source and commercial terms.

**Independent test**: Configure two platforms across two branches, change rates, disable one platform and complete an existing order.

| AC | Given | When | Then |
|---|---|---|---|
| AC-001 | A restaurant without enabled platforms | A cashier opens Delivery | Existing direct delivery remains available without an additional mandatory selection. |
| AC-002 | An owner with branches A and B | The owner enables Talabat at 20% in A and 22.50% in B and Deliveroo at 15% in A | A offers both platforms. B offers Talabat only. Each branch retains its own rate. |
| AC-003 | A manager, cashier, chef, waiter or system manager | The actor changes platform configuration or reads its commercial settings | `403 PLATFORM_SETTINGS_FORBIDDEN` applies, including when a general settings permission is granted. |
| AC-004 | An owner configuring a branch rate | The owner submits 0%, 20%, 22.50%, 100%, −1%, 100.01% and 1.001% | The first four succeed. The other values receive `400 PLATFORM_RATE_INVALID`. |
| AC-005 | A platform named Talabat exists | The owner creates ` talabat ` | `409 PLATFORM_ALREADY_EXISTS` applies. |
| AC-006 | A saved KWD 10.000 order at 20% | The owner changes the applicable rate to 25% | The saved order retains an estimated KWD 2.000 commission. An equivalent new order estimates KWD 2.500. |
| AC-007 | An enabled platform has an open order | The owner disables its branch assignment or the platform | New entry receives `409 PLATFORM_INACTIVE`. Existing orders remain available for authorized completion, correction, cancellation and reporting. |
| AC-008 | A non-restaurant business | Its owner attempts platform configuration | `400 PLATFORM_INELIGIBLE` applies. |
| AC-080 | An owner changes a platform name, rate and branch availability | The changes commit | Audit evidence contains tenant, affected branches, actor, time and previous and accepted values. Historical documents retain the saved name. |
| AC-081 | Two owner sessions read the same configuration revision | Both submit different changes | The first succeeds. The stale change receives `409 CONFLICT` and cannot overwrite accepted values. |
| AC-082 | A cashier, an owner and a manager open their permitted surfaces | Each reads available platforms | Cashier options contain identity and availability only. Settings remain owner-only. The manager sees commission information exclusively through authorized commercial reports. |

### User Story 2 — Record an external order manually (Priority P1)

As an order-taking cashier, I want to enter the order displayed on the platform tablet and retrieve it later without creating duplicate preparation work.

**Independent test**: Enter through POS and Orders, park and resume the order, search by reference and race two registers against the same reference.

| AC | Given | When | Then |
|---|---|---|---|
| AC-009 | An authorized cashier in branch A | The cashier selects Delivery, Talabat and `TB-008451`, then enters KWD 6.000 food and KWD 0.500 modifiers | One delivery order is saved with its own restaurant number, platform identity, full reference, manual origin, actor, time and KWD 6.500 merchandise subtotal. |
| AC-010 | A selected platform | The cashier submits an absent or whitespace-only reference, or a reference containing invalid control characters | Missing or blank receives `400 PLATFORM_REFERENCE_REQUIRED`. Malformed receives `400 PLATFORM_REFERENCE_INVALID`. No order or ticket is created. |
| AC-011 | A valid platform order without customer name, telephone, address, table or driver | The cashier saves | The order succeeds without a customer record, table assignment, driver assignment or delivery-zone requirement. |
| AC-012 | Talabat `TB-008451` exists in branch A | Another cashier submits ` TB-008451 ` in A | `409 PLATFORM_ORDER_DUPLICATE` applies. The authorized cashier is offered the existing order and can open it directly. |
| AC-013 | Two registers submit the same new business identity concurrently | Both requests finish | Exactly one order exists. A different submission receives the duplicate result. A replay of the winning submission recovers its original result. |
| AC-014 | Talabat reference `8451` exists in A | An authorized cashier enters Deliveroo `8451` in A and Talabat `8451` in B | Both succeed as separate orders. |
| AC-015 | A cancelled, completed, fully refunded or voided platform order exists | A cashier attempts to reuse its identity on a later date | `409 PLATFORM_ORDER_DUPLICATE` applies. The existing record remains accessible within scope. |
| AC-016 | A waiter with `createSales` and restaurant order-taking access | The waiter creates, edits, resumes, sends, cancels or settles a platform delivery | `403 ORDER_TYPE_NOT_ALLOWED` applies even when the submitted order type is changed. |
| AC-017 | A chef who can take ordinary restaurant orders | The chef attempts manual platform entry or commercial editing | `403 PLATFORM_ORDER_FORBIDDEN` applies. Kitchen preparation remains available. |
| AC-018 | A saved direct delivery or platform order | An operator attempts to change the saved source, branch, platform, reference or acquisition origin | `409 PLATFORM_IDENTITY_LOCKED` applies. |
| AC-019 | A cashier parks a saved open platform order | Another authorized cashier resumes it through running bills | Identity, accepted prices, discounts, sent quantities and the commercial basis survive unchanged. |
| AC-020 | Another register changed or closed the order | The original cashier submits an outdated version | `409 CONFLICT` applies to a stale editable order. A financially completed order receives `409 PLATFORM_ALREADY_SETTLED` where applicable. The current state is offered for review. |
| AC-083 | References `00084`, `84`, `TB-84`, `tb-84` and a mixed Arabic/Latin reference | The cashier saves and searches them | Leading zeros, case, punctuation and mixed-language text are preserved. Only surrounding whitespace is ignored for duplicate identity. |
| AC-084 | Equivalent orders entered through POS and Orders | An authorized user searches by full reference, restaurant number, platform and state | Both entry points use identical validation. Open and historical records are discoverable across both screens within authorized branches. |
| AC-085 | A previously saved platform order has no remaining items | An operator attempts deletion or supplies an API acquisition origin | Deletion receives `409 PLATFORM_IDENTITY_LOCKED`. Unsupported acquisition receives `400 PLATFORM_ORIGIN_INVALID`. The reserved identity survives. |

### User Story 3 — Match platform prices and promotions (Priority P1)

As a cashier, I want to record the restaurant's actual selling prices and discount contribution so that the invoice matches the restaurant's entitlement.

**Independent test**: Compare catalogue and platform prices, restaurant-funded and platform-funded promotions, tax treatments and commission rounding.

| AC | Given | When | Then |
|---|---|---|---|
| AC-021 | A menu item priced KWD 4.000 and a POS profile permitting price changes | The cashier records two units at KWD 4.500 each | The accepted subtotal is KWD 9.000. The catalogue item and accepted selling price remain identifiable. |
| AC-022 | A profile prohibits price changes | The cashier replaces KWD 4.000 with KWD 4.500 | `403 PLATFORM_PRICE_OVERRIDE_FORBIDDEN` applies. An authorized operator can resolve the difference. |
| AC-023 | KWD 10.000 food and an authorized KWD 2.000 restaurant discount | The cashier records the discount and reason | Discounted merchandise is KWD 8.000. Estimated commission at 20% is KWD 1.600. |
| AC-024 | KWD 10.000 food and a KWD 2.000 platform-funded promotion | The platform collects KWD 8.000 from the guest | The restaurant invoice remains KWD 10.000. Estimated commission at 20% remains KWD 2.000. |
| AC-025 | KWD 10.000 food, KWD 1.000 restaurant-funded and KWD 2.000 platform-funded discounts | The cashier records the restaurant-funded share | Restaurant entitlement is KWD 9.000 before applicable tax. The guest's KWD 7.000 payment does not replace it. |
| AC-026 | KWD 8.000 food, KWD 1.000 platform delivery and a KWD 0.500 rider tip | The cashier records the restaurant order | Restaurant payable is KWD 8.000 before applicable tax. Restaurant delivery fee, service charge and tip are each KWD 0.000. |
| AC-027 | KWD 10.000 discounted food with 5% exclusive restaurant tax | The invoice is calculated at 20% commission | Tax is KWD 0.500. Invoice is KWD 10.500. Estimated commission is KWD 2.000. Estimated proceeds are KWD 8.500. |
| AC-028 | KWD 10.500 food inclusive of KWD 0.500 tax | The invoice is calculated at 20% commission | Commission base is KWD 10.000. Tax remains KWD 0.500. Estimated proceeds are KWD 8.500. |
| AC-029 | Confirmed restaurant evidence totals KWD 8.000 | The cashier submits KWD 7.999, KWD 8.001 or different lines producing KWD 8.000 | `409 PLATFORM_TOTAL_MISMATCH` applies. The current accepted evidence is offered for comparison. |
| AC-030 | A platform item has no eligible restaurant item | The cashier attempts an arbitrary amount or an inactive item | `400 PLATFORM_ITEM_REQUIRED` applies. Inaccessible foreign references retain non-disclosing reference refusals. |
| AC-086 | A profile prohibits discounts or permits at most 10% | The cashier attempts an unauthorized KWD 2.000 discount on KWD 10.000 | `403 PLATFORM_DISCOUNT_FORBIDDEN` applies. A permitted discount without its required reason receives `400 PLATFORM_REASON_REQUIRED`. |
| AC-087 | A KWD order | An operator submits negative prices, KWD 1.0001, a non-finite value, a restaurant delivery fee, service charge or rider tip | Invalid amounts receive `400 PLATFORM_AMOUNT_INVALID`. Unsupported charges receive `400 PLATFORM_CHARGE_NOT_ALLOWED`. |
| AC-088 | Eligible bases of KWD 0.005 and KWD 0.004 at 10%, plus two KWD 0.003 lines on one order | The estimate is calculated | The estimates are KWD 0.001, KWD 0.000 and KWD 0.001 respectively. Commission rounds once on the combined eligible order base. |
| AC-089 | KWD 5.250 inclusive of KWD 0.250 tax, KWD 4.000 subject to KWD 0.200 exclusive tax, and KWD 1.000 exempt merchandise | The cashier confirms at 20% | Eligible base is KWD 10.000. Tax is KWD 0.450. Invoice is KWD 10.450. Estimate is KWD 2.000. |
| AC-090 | Eligible zero-price food or a fully discounted valid order | The cashier confirms a zero-value invoice | The existing explicit zero-value confirmation is required. Eligible quantities remain visible to the kitchen. Entitlement and commission are KWD 0.000. No payment or monetary GL movement is manufactured. |

### User Story 4 — Prepare and hand over platform orders (Priority P1)

As kitchen staff, I want to identify the platform and items quickly while keeping customer, revenue and commission information outside kitchen output.

**Independent test**: Submit, correct, print and complete platform work in all supported output modes, then print the saved guest invoice.

| AC | Given | When | Then |
|---|---|---|---|
| AC-031 | Talabat `TB-008451` with two meals and one modifier | The cashier sends it | One confirmed kitchen batch displays Talabat, `TB-008451`, item names, quantities and selected item modifiers. |
| AC-032 | A KWD 10.000 order with KWD 2.000 estimated commission | Kitchen staff read or print the order | No prices, totals, commission, proceeds, collection amounts, customer information, address, free-text delivery notes or internal restaurant order number appear in platform kitchen content. |
| AC-033 | One portion was sent | The cashier adds two portions and sends again | Only the two outstanding portions form the new batch. An empty subsequent send creates no batch. |
| AC-034 | A submitted portion needs removal | An authorized operator withdraws it using an accepted reason | The kitchen receives the retraction and permitted VOID output with the saved platform, external reference, affected item and withdrawn quantity. |
| AC-035 | The order has unsent portions | The cashier confirms platform collection | All remaining portions are submitted once through settlement. A failed settlement rolls back its generated batch. |
| AC-036 | A financially completed order has unfinished preparation | The kitchen continues preparing it | The active work remains until normal bump or serving. Financial completion creates no preparation or handover timestamp. Commercial payment details remain hidden. |
| AC-037 | A cashier lacks `manageRestaurantOrders` | The cashier attempts to mark kitchen work ready or served | `403 PLATFORM_KITCHEN_FORBIDDEN` applies. Authorized kitchen staff can perform the existing preparation transitions. |
| AC-038 | A platform rider collects prepared food | Authorized staff complete the applicable kitchen handover | No restaurant driver, journey tracking, customer notification, external acknowledgement or financial command is generated. |
| AC-039 | A platform order exists | A user attempts restaurant driver assignment or dispatch | `409 PLATFORM_DISPATCH_NOT_APPLICABLE` applies. The order is excluded from the restaurant driver queue. Direct dispatch remains available. |
| AC-040 | A branch uses cashier printing without KDS | The cashier sends the order | The confirmed ticket includes the platform and reference. No KDS feed is enabled by the order. |
| AC-091 | Branches use `kds`, `cashier`, `cashier_kds` and `kitchen_pc` | The same order is sent, corrected and reprinted at each branch | Each configured output policy is preserved. Only authorized devices print. COPY and VOID markings remain accurate across 58 mm and 80 mm layouts. |
| AC-092 | An issued Talabat invoice for KWD 10.500 including KWD 0.500 tax | The cashier explicitly prints or reprints the guest receipt | The saved restaurant invoice, items, discounts, tax, platform, reference and payment through the platform appear. No address, private delivery details, commission, estimated proceeds, payment QR, payment link or second payment request appears. |
| AC-093 | A platform has been renamed since an order was submitted | The kitchen retrieves its earlier batch or the cashier reprints the guest receipt | Saved platform name and reference survive. Long references remain readable. Reprinting creates no new kitchen or financial activity. |

Operational controls, item preparation states and COPY/VOID instructions may remain available where required for the existing workflow. They must not expose additional order, customer, payment or commercial fields.

### User Story 5 — Confirm platform collection and issue the invoice (Priority P1)

As a cashier, I want to confirm external collection and issue the restaurant invoice without collecting money twice or inflating drawer cash.

**Independent test**: Settle equivalent orders through POS and Orders, compare stock and drawer evidence, then repeat with interrupted responses and unauthorized tenders.

| AC | Given | When | Then |
|---|---|---|---|
| AC-041 | A saved KWD 10.000 platform order | An authorized cashier explicitly confirms platform collection | One completed KWD 10.000 restaurant invoice exists. Guest balance is KWD 0.000. Platform entitlement is KWD 10.000. Drawer movement is KWD 0.000. |
| AC-042 | The invoice in AC-041 at 20% | The cashier views completion and the manager opens commercial reporting | The cashier sees the issued invoice and platform payment. The report shows estimated commission KWD 2.000 and estimated net KWD 8.000. |
| AC-043 | Equivalent KWD 10.000 orders | One is completed through POS and the other through Orders | Each produces identical financial components, one invoice, one entitlement and the ordinary inventory deduction for its own items. |
| AC-044 | A platform order exists | An operator selects cash, card, KNET, gift card, customer credit, terminal payment, mixed tender, payment link or split bill | Ordinary tenders receive `400 PLATFORM_TENDER_NOT_ALLOWED`. Split operations receive `409 PLATFORM_SPLIT_NOT_ALLOWED`. No payment attempt starts. |
| AC-045 | A direct delivery or ordinary sale | An operator requests platform collection | `400 PLATFORM_PAYMENT_INELIGIBLE` applies. No source conversion occurs. |
| AC-046 | A cashier's `createSales` permission was revoked | The cashier confirms collection | `403 PLATFORM_SETTLEMENT_FORBIDDEN` applies. Previously committed kitchen work remains unchanged. |
| AC-047 | Confirmation committed but its response was lost | The cashier retries the same confirmation after reconnecting | The existing invoice is recovered. There is one entitlement, one stock deduction, one posting where enabled and no duplicate kitchen work. |
| AC-048 | A completed platform order | A second register submits a competing confirmation with changed amounts and a new operation key | `409 PLATFORM_ALREADY_SETTLED` applies. The original invoice remains unchanged. |
| AC-049 | A KWD 10.000 platform invoice and a KWD 7.000 direct cash invoice share a shift | The cashier reviews the shift | Sales total KWD 17.000. Expected cash increases by KWD 7.000 only. Platform collection is identified separately. |
| AC-050 | A required warehouse is missing or stock is insufficient | The cashier confirms collection | `409 HIERARCHY_NOT_READY` or `400 INSUFFICIENT_STOCK` applies. No partial sale, kitchen, entitlement or GL effect survives. |
| AC-094 | An order is platform-collected | The cashier omits confirmation or attempts to record restaurant cash-on-delivery | `400 PLATFORM_COLLECTION_CONFIRMATION_REQUIRED` or `400 PLATFORM_TENDER_NOT_ALLOWED` applies respectively. Payment to the platform's rider remains eligible when the platform is responsible for collection. |
| AC-095 | A protected terminal attempt, pending offline financial action or closed required shift exists | The cashier attempts settlement | The applicable existing attempt refusal, `409 PAYMENT_VERIFICATION_PENDING` or `409 SHIFT_NOT_OPEN` applies. The protected work remains intact. |
| AC-096 | An authorized cashier submits a platform sale | The operator adds loyalty redemption, customer debt, customer advance, gift-card funds, change or subsequent invoice payment | `400 PLATFORM_TENDER_NOT_ALLOWED` applies. No loyalty earning, customer ledger movement or subsequent collection occurs. |
| AC-097 | Confirmation would create stock, kitchen, sale, entitlement, audit and posting evidence | A required write fails before commit | The entire command rolls back. Retrying after correction creates exactly one complete result and publishes committed effects only. |

### User Story 6 — Review platform performance and accounting (Priority P1)

As an owner or manager, I want to compare sales, commissions and returns by platform without confusing estimated proceeds with cash received.

**Independent test**: Complete invoices on two platforms, return part of one, void an eligible invoice, change current configuration and compare all reports with the ledger.

| AC | Given | When | Then |
|---|---|---|---|
| AC-051 | Talabat invoices of KWD 10.000 and KWD 5.000 at 20% and Deliveroo KWD 8.000 at 15% | The owner opens the report | Talabat shows two invoices, KWD 15.000 gross, KWD 3.000 estimated commission and KWD 12.000 estimated net. Deliveroo shows one invoice, KWD 8.000 gross, KWD 1.200 commission and KWD 6.800 estimated net. |
| AC-052 | The invoices in AC-051 | The owner reviews the combined total | Three invoices contribute KWD 23.000 gross sales, KWD 4.200 estimated commission and KWD 18.800 estimated net. |
| AC-053 | An open KWD 7.000 order, a cancelled KWD 4.000 order and a voided KWD 3.000 invoice | The manager reviews performance | Operational counts distinguish each state. No effective sales or estimated commission arise from them. |
| AC-054 | A KWD 10.000 invoice at 20% | A KWD 4.000 eligible return is confirmed | Gross sales remain KWD 10.000. Returns are KWD 4.000. Net sales are KWD 6.000. Net estimated commission is KWD 1.200. Estimated proceeds are KWD 4.800. |
| AC-055 | Rates or platform names change after settlement | The owner reruns the original period | Historical amounts retain the saved rates, names and allocations. Aggregation follows the stable platform identity. |
| AC-056 | A manager is restricted to branch A | The manager filters, drills down or exports while A and B both contain sales | Only authorized records and totals appear. An explicit request for B receives the established branch-scope refusal. |
| AC-057 | A cashier, chef, waiter or report-only user | The actor opens, queries or exports commercial platform reports | `403 PLATFORM_REPORT_FORBIDDEN` applies, including when the actor holds generic `viewReports`. |
| AC-058 | Automatic posting is enabled with valid mappings | A KWD 10.500 invoice contains KWD 10.000 taxable food and KWD 0.500 tax | GL debits platform clearing KWD 10.500, credits merchandise revenue KWD 10.000 and tax KWD 0.500. Ordinary inventory and COGS rules apply. Drawer and customer balances do not change. |
| AC-059 | The invoice in AC-058 carries an estimated KWD 2.000 commission | An authorized manager compares commercial evidence and GL | The report shows estimated proceeds KWD 8.500. The GL retains KWD 10.500 gross entitlement. No estimated expense, delivery revenue or bank receipt is posted. |
| AC-060 | Automatic posting is enabled and a required account is missing, invalid, inactive, non-postable or foreign | Settlement is attempted | `400 GL_ACCOUNTS_MISSING` applies. No partial financial, inventory or kitchen effects survive. |
| AC-061 | Automatic posting is disabled | The cashier completes KWD 10.000 and a manager records an eligible KWD 4.000 refund | Invoice and return evidence produce KWD 6.000 remaining entitlement. No automatic voucher is issued for either command. |
| AC-062 | A sale occurs before midnight and its return after midnight in the restaurant time zone | The manager reviews each day independently | The sale appears on its financial date. The return and commission reversal appear on their own financial date. |
| AC-098 | Platform and direct sales, returns, cancelled orders and voids coexist | The owner filters by date range, branch, platform or state and opens contributing documents | Per-platform results, combined totals, drill-down and export reconcile. Each qualifying document contributes once. Direct orders are excluded from the platform report. |
| AC-099 | Platform invoices and returns exist | An authorized user reviews ordinary sales, daily summaries, payment collection, tax reports and exports | Effective restaurant sales and returns are counted once. Platform collection remains separately identifiable. Commission estimates never appear in ordinary cashier reports or collected cash. |
| AC-100 | A KWD 10.500 invoice at 20% has multiple merchandise lines and a KWD 4.200 return including KWD 0.200 tax | The manager reviews the report and the corresponding automatic GL reversal | Tax remaining is KWD 0.300. Entitlement remaining is KWD 6.300. Estimated commission remaining is KWD 1.200. Estimated proceeds are KWD 5.100. Platform clearing decreases by KWD 4.200 exactly once. |

### User Story 7 — Correct, cancel, refund or void (Priority P1)

As an authorized restaurant operator, I want to correct mistakes without duplicate food preparation, cash refunds or excessive financial reversals.

**Independent test**: Cancel before and after submission, record successive confirmed returns, declare waste, void an erroneous invoice and attempt overlapping corrections.

| AC | Given | When | Then |
|---|---|---|---|
| AC-063 | An unpaid order has never been submitted to the kitchen | Its authorized cashier cancels it | Cancellation succeeds without `manageRestaurantOrders`. No manager reason is required. No entitlement, stock deduction or commission is recognized. The reference remains reserved. |
| AC-064 | An unpaid order was submitted | A cashier lacking `manageRestaurantOrders` attempts cancellation | `403 PLATFORM_CANCELLATION_FORBIDDEN` applies. An authorized order manager can cancel with an accepted reason and retract outstanding preparation. |
| AC-065 | A completed platform invoice exists | An operator attempts unpaid order cancellation | `409 PLATFORM_ALREADY_SETTLED` applies. The operator is directed to the appropriate authorized financial correction. |
| AC-066 | KWD 10.000 was invoiced at 20% and the platform confirmed a KWD 4.000 refund | An authorized manager records the affected quantities and reason | KWD 4.000 entitlement and KWD 0.800 estimated commission are reversed. Drawer movement is KWD 0.000. |
| AC-067 | KWD 6.000 remains refundable after AC-066 | The manager refunds all remaining eligible quantities | Total refunds reach KWD 10.000. Commission reversals reach KWD 2.000. Both remaining balances are KWD 0.000. |
| AC-068 | A platform invoice exists | An actor selects cash, KNET, card, bank transfer, gift card or customer credit for its refund | `400 PLATFORM_REFUND_METHOD_NOT_ALLOWED` applies. |
| AC-069 | The manager has an original platform invoice | An unconfirmed refund or a refund without a required reason is submitted | `400 PLATFORM_REFUND_CONFIRMATION_REQUIRED` or `400 PLATFORM_REASON_REQUIRED` applies. |
| AC-070 | KWD 10.000 was invoiced and KWD 4.000 already refunded | Another register attempts KWD 6.001 or an exhausted quantity | `409 PLATFORM_REFUND_EXCEEDED` applies. No financial or stock effect occurs. |
| AC-071 | An eligible KWD 10.000 invoice was recorded in error and has no active return | A manager with `voidSales` confirms the error and supplies a reason | The invoice is voided once. Its entitlement, estimated commission, eligible stock effects and original posting are reversed. The external identity remains reserved. |
| AC-072 | An invoice was already voided or has an active return | A manager attempts a new void | `400 SALE_ALREADY_VOIDED` or `409 SALE_HAS_ACTIVE_RETURN` applies respectively. No second reversal occurs. |
| AC-073 | A confirmed refund concerns prepared food that cannot be resold | The manager records the affected quantities as waste | A linked waste record is committed with the financial correction. Unsaleable goods do not become available stock. No second stock deduction occurs. |
| AC-101 | An order was sent and all quantities were subsequently withdrawn | A cashier without management authority cancels, or a manager cancels without a reason | The cashier receives `403 PLATFORM_CANCELLATION_FORBIDDEN`. The manager receives `400 PLATFORM_REASON_REQUIRED`. Submission history remains authoritative. |
| AC-102 | A cashier holds a generic return permission or a manager has lost the relevant permission | The actor records a platform refund or void | `403 PLATFORM_REFUND_FORBIDDEN` or `403 PLATFORM_VOID_FORBIDDEN` applies. Authorized owners and managers retain their respective permitted actions. |
| AC-103 | Three equal eligible portions share an original estimated commission of KWD 1.000 | The manager records three successive confirmed returns | Incremental commission reversals equal KWD 0.333, KWD 0.334 and KWD 0.333. The remaining estimate is KWD 0.000. |
| AC-104 | A refund or void affects physical items | The manager omits required disposition, chooses waste or confirms an eligible restock | Omission receives `400 PLATFORM_DISPOSITION_REQUIRED`. Waste and restock quantities follow their respective inventory paths. Their combined quantities cannot exceed affected sold quantities. |
| AC-105 | Two operators submit overlapping returns, or one submits a return while the other voids | Both commands finish | Only compatible amounts commit. The loser receives the applicable exhausted, voided or active-return refusal. GL, inventory and commission reversals remain bounded. |
| AC-106 | A cancellation, refund or void was accepted | The operator views authorized history or retries the same operation | Actor, branch, platform, reference, original document, time, applicable reason, quantities and financial result remain traceable. A retry produces no duplicate effect, reopened payable bill or replacement kitchen work. |

### User Story 8 — Recover safely from connection loss (Priority P1)

As a cashier, I want clear recovery when connectivity fails so that an external order is never entered or paid twice.

**Independent test**: Disconnect before entry, after saving, during kitchen submission, during settlement and during a financial correction. Resume ordinary offline trading and recover each interrupted online operation.

| AC | Given | When | Then |
|---|---|---|---|
| AC-074 | An offline register | The cashier attempts platform entry | The action is unavailable with `PLATFORM_ONLINE_REQUIRED`. No platform order enters offline storage as a trading command. |
| AC-075 | A previously saved platform order has KWD 0.000 restaurant delivery fee | Connectivity is lost | Editing, sending, cancellation, settlement, refund and void remain unavailable. Zero delivery fee creates no exception. |
| AC-076 | A prepared or replayed offline request identifies a platform order | The request reaches server-side execution | `409 PLATFORM_ONLINE_REQUIRED` applies. No ordinary delivery, cash, credit or terminal fallback is accepted. |
| AC-077 | Connectivity fails after an online kitchen send or collection may have committed | The register reconnects | The original outcome is recovered before another consequential action is offered. No confirmed quantity, invoice or payment is duplicated. |
| AC-078 | An offline register has eligible ordinary deliveries and other restaurant orders | The cashier continues trading | Existing ordinary offline preparation, cash, credit, terminal and review behavior remains unchanged. |
| AC-079 | Two tenants use identical external references | One tenant's operator searches, opens, retries or exports the other's identifiers | No other tenant's existence, kitchen activity, financial data or order identity is disclosed. |
| AC-107 | A register loses the response to the initial create, edit, cancellation, return or void | The same authorized operator reconnects and resumes | The original command is recovered using its original identity and request. A confirmed result appears once. A definitive refusal permits correction without a phantom success. |
| AC-108 | A saved operation key exists | The actor changes its request or another actor attempts to replay it | Existing idempotency mismatch receives `422` for changed content. Unauthorized replay is refused without releasing the stored response. |
| AC-109 | Permissions are loading, stale, unavailable, revoked or belong to a previous identity | A platform surface opens or a delayed response arrives | Restricted controls, reads and commercial values remain unavailable until the current authorized result is established. Existing permission unavailability returns `503` where applicable. |
| AC-110 | Arabic and English operation at 390, 820, 1024 and 1440 px | Users configure, enter, recover, prepare, settle, return and report platform orders | No horizontal page scroll occurs. Below 1024 px targets are at least 44 × 44 px. Tables retain all columns with local scrolling. Latin digits, Gregorian dates, tenant formatting and readable identifiers are preserved. |

## Edge Cases

| Case | Required behavior |
|---|---|
| Platform reuses a daily pickup code | The operator supplies the full external order identifier. The interface explains the difference. Manual entry cannot independently authenticate an external identifier. |
| Full identifier contains leading zeros | Preserve them as text. |
| Platform renamed or disabled | Historical identity, accepted terms, documents, returns and authorized reporting survive. |
| Duplicate discovered after preparation | Open the existing order. Never submit a new batch automatically. |
| Wrong platform or reference before save | Allow correction before the first accepted save. |
| Wrong identity after save | Preserve the saved identity. Use the authorized cancellation or financial correction workflow. |
| Menu price changes during service | Preserve accepted prices. Apply current authorization to newly entered or changed prices. |
| Funding of a promotion is unclear | Explain the restaurant-funded input. Require the cashier to reconcile the restaurant entitlement before confirmation. |
| A platform-funded promotion appears on the tablet | Exclude the external portion from the restaurant discount. |
| Order discounted to zero | Preserve item quantities and require explicit zero-value confirmation. |
| A customer pays cash to the platform rider | Treat the order as platform-collected when the restaurant receives no money. |
| Restaurant must collect payment | Refuse this platform workflow. |
| Platform commission changes after sale | Returns use the original recorded commission and eligible merchandise basis. |
| Actual platform commission differs | Keep the estimate provisional. Settlement reconciliation is outside Phase 1. |
| A confirmed sale is reported undelivered | Require an authorized financial correction. Never automatically refund or restore inventory. |
| An invoice was issued in error | Restrict correction to the authorized void workflow while preserving external identity and audit history. |
| All previously sent portions were withdrawn | Retain the post-submission cancellation requirements. |
| Shift changes while an order is open | Revalidate current trading authority. Retain original branch and accepted commercial evidence. |
| Connection fails after commit | Recover the original operation before permitting alternatives. |
| Recovery authority was revoked | Refuse release of the original response. Permit a currently authorized user to locate the committed order through normal scoped reads. |
| Historical direct delivery contains platform-like notes | Retain direct-delivery classification. |
| A governed direct-delivery branch requires a zone or minimum | Platform-rider orders remain outside restaurant-managed delivery pricing and dispatch. Existing restaurant trading restrictions still apply. |
| Conflict with an outstanding protected attempt | Preserve the existing financial protection until its established resolution. |
| Foreign tenant or inaccessible branch identifier | Apply scope-safe refusal without exposing the inaccessible business record. |

## Requirements

### Functional Requirements

The AC column is normative. Each requirement has one or more executable acceptance scenarios above.

#### Platform configuration and authority

| ID | Requirement | AC |
|---|---|---|
| FR-001 | Platform functionality MUST be restricted to restaurant businesses. | 008 |
| FR-002 | The owner MUST be able to create named platforms, rename them, enable or disable them and configure participating branches. | 002, 003, 007, 080 |
| FR-003 | Restaurants without enabled platforms MUST retain ordinary direct delivery without additional mandatory choices. | 001 |
| FR-004 | Each enabled branch assignment MUST carry a commission rate from 0% through 100% inclusive, with at most two decimal places. | 002, 004 |
| FR-005 | Configuration changes MUST preserve existing order identity, accepted names and commercial terms. | 006, 007, 093 |
| FR-006 | Configuration changes MUST record tenant, affected scope, actor, time and previous and accepted values atomically. | 080, 081, 097 |
| FR-007 | Authority MUST combine the Q1 eligibility boundaries with effective permissions, custom roles, overrides and module access. | 003, 016, 017, 046, 057, 102, 109 |
| FR-008 | Existing restaurant order-type restrictions MUST remain authoritative. | 016, 017 |
| FR-009 | Authority MUST be rechecked for consequential actions and protected reads. Unknown or stale authority MUST fail closed. | 046, 102, 108, 109 |

#### External order identity and manual entry

| ID | Requirement | AC |
|---|---|---|
| FR-010 | A platform order MUST retain restaurant `delivery` type and distinct platform source. | 009, 018 |
| FR-011 | Save tenant, branch, restaurant number, platform identity and name, reference, origin, recording actor and time. | 009, 084 |
| FR-012 | Every Phase 1 accepted order MUST have manual acquisition origin. | 009, 085 |
| FR-013 | Require a full, searchable external reference unique within tenant, branch and platform. | 010, 012–015, 084 |
| FR-014 | Trim surrounding whitespace while preserving case, meaningful punctuation, mixed-language text and leading zeros. | 012, 083 |
| FR-015 | A duplicate refusal MUST allow an authorized cashier to open the existing order without disclosing inaccessible records. | 012, 079 |
| FR-016 | Duplicate prevention MUST survive retries, concurrency, cancellation, returns, voids, renaming and date changes. | 013, 015, 055, 107 |
| FR-017 | Lock the saved source, branch, platform, reference and origin. Reject source conversion at checkout. | 018, 045, 085 |
| FR-018 | Both restaurant POS and Orders MUST support equivalent manual entry and validation. | 009, 043, 084 |
| FR-019 | Authorized users MUST find open and historical orders by platform, external reference or restaurant order number. | 012, 015, 084 |
| FR-020 | Preserve existing running-bill, park, resume, stale-order and conflict-review behavior. | 019, 020, 077 |
| FR-021 | Platform delivery MUST require no restaurant customer, contact, address, table or driver and no restaurant delivery-zone quotation. | 011, 038, 039 |

#### Pricing, discounts and tax

| ID | Requirement | AC |
|---|---|---|
| FR-022 | Each saleable line MUST reference an eligible item and retain accepted quantity, selling price, selected modifiers, instructions and tax evidence. | 009, 021, 029, 030, 089 |
| FR-023 | Record actual platform selling prices subject to existing profile price-change authority. | 021, 022 |
| FR-024 | Restaurant-funded promotions MUST respect existing discount authority, maximums and reason rules. | 023, 086 |
| FR-025 | Platform-funded contributions MUST leave restaurant selling amounts unchanged. | 024, 025 |
| FR-026 | Use ordinary restaurant tax after restaurant discounts, including inclusive, exclusive, mixed and exempt treatment. | 027, 028, 089 |
| FR-027 | Exclude platform delivery, platform service, rider tips and other platform-retained guest charges. | 026, 087 |
| FR-028 | Restaurant dine-in service charge MUST remain zero. | 026, 087 |
| FR-029 | Platform orders MUST exclude loyalty redemption and earning, customer debt, customer credit and gift-card settlement. | 044, 096 |
| FR-030 | Use exact tenant-currency minor units and established half-up rounding. | 027, 028, 087–090, 103 |
| FR-031 | Server confirmation MUST verify accepted lines, prices, quantities, modifiers, discount, tax and payable totals. | 029, 089, 094 |
| FR-032 | Preserve accepted platform commercial evidence across menu changes, reopening and report reruns. | 006, 019, 055 |

#### Kitchen, fulfilment and guest visibility

| ID | Requirement | AC |
|---|---|---|
| FR-033 | Use existing restaurant kitchen submission, correction and preparation transitions. | 031, 033–038 |
| FR-034 | Authorized cashier views MUST identify platform and full external reference alongside ordinary restaurant details and prices. | 009, 019, 042, 084 |
| FR-035 | Platform kitchen order content MUST be restricted to platform name, external reference and items with preparation quantities and selected modifiers. | 031, 032, 034 |
| FR-036 | Kitchen response and print content MUST exclude commercial, customer, delivery and other unrelated order details. | 032, 036, 091 |
| FR-037 | Submit outstanding quantities only. Preserve authorized withdrawal, replacement, reason and retraction safeguards. | 033–035, 101 |
| FR-038 | Preserve existing branch kitchen output configurations. | 040, 091 |
| FR-039 | Financial completion MUST preserve active delivery kitchen work until normal departure. | 035, 036 |
| FR-040 | Restaurant driver assignment and dispatch MUST be unavailable for platform fulfilment. | 038, 039 |
| FR-041 | Platform orders MUST remain distinguishable from restaurant-managed driver work. | 038, 039, 084 |
| FR-042 | Preparation and handover MUST have no independent payment, GL or invoice effect. | 036–038 |
| FR-043 | Guest receipts MUST use saved invoice values, platform identity, applicable restaurant discounts and tax, and payment through the platform. | 092, 093 |
| FR-044 | Guest receipts MUST exclude address, commissions, proceeds, payment QR and second-payment demands. | 092 |
| FR-045 | Preserve explicit guest printing, saved-document identity and COPY rules. No payment link, public QR page or automatic customer notification is created. | 038, 091–093 |

#### Collection, invoice and stock

| ID | Requirement | AC |
|---|---|---|
| FR-046 | Support platform-responsible collection only. | 041, 045, 094 |
| FR-047 | Require explicit confirmation of platform collection before invoice issuance, including explicit zero-value handling. | 041, 090, 094 |
| FR-048 | Settlement MUST require eligible order authority, effective `createSales`, current branch scope and applicable trading controls. | 016, 046, 095, 109 |
| FR-049 | Platform collection MUST have a distinct financial classification across views, reports and saved documents. | 041, 049, 092, 099 |
| FR-050 | Close the guest invoice without physical cash, customer debt, change, terminal activity or bank receipt. | 041, 049, 096 |
| FR-051 | Recognize one gross platform entitlement equal to the accepted invoice amount. | 041, 047, 058 |
| FR-052 | Reject restaurant collection, mixed tender, bill splitting, payment links and ordinary provider attempts. | 044, 094, 096 |
| FR-053 | POS and Orders MUST share identical invoice, entitlement, inventory and kitchen results. | 035, 043 |
| FR-054 | Preserve automatic submission of outstanding quantities, warehouse eligibility, inventory valuation, stock and cost-center responsibilities. | 035, 043, 050, 058 |
| FR-055 | Failed settlement MUST roll back all effects of that command. | 035, 050, 060, 097 |
| FR-056 | Repeated confirmed actions MUST recover their result. Competing requests MUST never create a second invoice. | 047, 048, 108 |
| FR-057 | Existing protected payment and unresolved offline actions MUST retain their protections. | 095 |
| FR-058 | Preserve shift and register eligibility with zero expected physical cash contribution. | 049, 095, 096 |

#### Commission and accounting

| ID | Requirement | AC |
|---|---|---|
| FR-059 | Calculate estimated commission on merchandise including selected modifiers after restaurant discounts and excluding restaurant tax. | 023–028, 089 |
| FR-060 | Use the rate captured on the first accepted order save. | 006, 055 |
| FR-061 | Round commission once on the eligible order base, half-up to the currency minor unit. | 088 |
| FR-062 | Estimated net proceeds MUST equal effective entitlement less remaining estimated commission. | 042, 051, 052, 054, 100 |
| FR-063 | Commission MUST leave the restaurant invoice, taxable amount and gross revenue unchanged. | 027, 028, 059 |
| FR-064 | Financial evidence MUST distinguish gross entitlement, tax, commission estimate and estimated proceeds. | 051, 054, 058, 100 |
| FR-065 | Automatic posting MUST debit gross platform clearing and retain ordinary revenue, tax, inventory and COGS postings. | 058, 059, 100 |
| FR-066 | Required posting accounts MUST be active, postable, eligible and tenant-owned. Missing or invalid accounts prevent automatic financial completion. | 060 |
| FR-067 | Preserve invoice and commercial evidence when automatic posting is disabled. | 061 |
| FR-068 | Estimated commission MUST remain outside actual expense, bank and payout postings. | 059, 100 |
| FR-069 | Original postings and eligible reversals MUST occur at most once and preserve source accounting evidence. | 047, 071, 097, 100, 105 |
| FR-070 | Platform amounts MUST never enter restaurant delivery revenue because of the delivery order type. | 026, 058, 059 |
| FR-071 | Display commission and proceeds as estimates exclusively in authorized commercial reports. | 042, 057, 059, 082, 099 |

#### Corrections, cancellations, refunds and voids

| ID | Requirement | AC |
|---|---|---|
| FR-072 | Support authorized corrections of unpaid platform orders through the existing order lifecycle. | 019, 020, 033, 034 |
| FR-073 | Before first submission, authorized takers may cancel without management authority. After any submission, require `manageRestaurantOrders` and an accepted reason. | 063, 064, 101 |
| FR-074 | Preserve the reserved reference and retract all remaining applicable kitchen work on cancellation. | 015, 034, 064 |
| FR-075 | Reject unpaid cancellation after invoice issuance. | 065 |
| FR-076 | Each platform return MUST identify its original invoice, affected quantities, reason, confirmation of external refund, actor and time. | 066, 069, 106 |
| FR-077 | Refund and void MUST require an eligible owner or manager with effective `processReturns` and `voidSales` respectively. | 066, 071, 102 |
| FR-078 | Refund the original platform entitlement only. Never pay cash or transfer value through an ordinary restaurant tender. | 066, 068, 096 |
| FR-079 | Reverse the applicable original restaurant amounts, discount, tax and entitlement using accepted return allocations. | 054, 067, 100 |
| FR-080 | Reverse commission cumulatively against original eligible merchandise. Consume the exact residual on the final eligible return. | 067, 103 |
| FR-081 | Never exceed original quantities, entitlement, tax or estimated commission. | 070, 103, 105 |
| FR-082 | Void an erroneous invoice once while respecting active-return, already-voided and other existing sale safeguards. | 071, 072, 105 |
| FR-083 | Record actual inventory disposition. Prepared unsaleable food MUST be recorded as waste without increasing saleable stock. | 073, 104 |
| FR-084 | Financial corrections MUST NOT submit replacement food, revive cancelled preparation or silently reopen a payable platform order. | 071, 106 |
| FR-085 | Preserve transactionally consistent cancellation, refund and void history with applicable actor, branch, reason, document, quantities and amount evidence. | 063, 064, 069, 097, 106 |

#### Reporting

| ID | Requirement | AC |
|---|---|---|
| FR-086 | Support date range, authorized branch, platform and order-state filtering. | 056, 062, 098 |
| FR-087 | Distinguish platform sales from direct delivery and all other restaurant types. | 049, 098, 099 |
| FR-088 | Expose operational counts, invoiced orders, cancellations, voids, gross sales, restaurant discounts, tax, returns, net sales, estimated commission, commission reversals and estimated net proceeds. | 051–054, 098, 100 |
| FR-089 | Provide authorized drill-down to internal orders, external references, invoices and returns. | 056, 098 |
| FR-090 | Use accepted historical invoice and return evidence. Current settings MUST NOT recalculate past figures. | 055, 093 |
| FR-091 | Use configured time zone and existing financial recognition dates. Distinguish operational creation dates from financial event dates. | 053, 062, 098 |
| FR-092 | Open and cancelled orders and voided invoices MUST contribute no effective invoiced revenue or commission. | 053, 071 |
| FR-093 | Ordinary sales, daily summaries, tax reports, payment summaries and applicable exports MUST account for each effective platform document once. | 049, 099, 100 |
| FR-094 | Commercial exports MUST match screen filters, authorization, labels, precision and totals. | 056, 057, 098 |
| FR-095 | Restrict commercial reports to eligible owners and managers with effective reporting authority. | 056, 057, 082, 109 |
| FR-096 | Estimated net proceeds MUST NOT be presented as money received, bank balance, actual payout or reconciled settlement. | 042, 059, 099 |

#### Offline, recovery and future connectors

| ID | Requirement | AC |
|---|---|---|
| FR-097 | Platform order creation, mutation, kitchen submission, cancellation, settlement, return and void MUST be online-only. | 074–076 |
| FR-098 | A zero delivery fee MUST NOT make a platform order eligible for offline entry. | 075, 076 |
| FR-099 | Prepared, replayed, stale or reviewed offline commands MUST NOT bypass platform eligibility. | 076, 095 |
| FR-100 | Preserve the original online command identity and resolve its outcome before accepting a competing action. | 047, 077, 107, 108 |
| FR-101 | Refused offline platform actions MUST create no provisional financial receipt, kitchen batch or drawer movement. | 074–076 |
| FR-102 | Ordinary offline eligibility and recovery MUST remain unchanged. | 078 |
| FR-103 | Keep external business identity, internal restaurant number and acquisition origin independent. | 009, 083, 085 |
| FR-104 | The business identity MUST permit a future connector to locate an existing manually entered order without duplicate creation. | 012–015, 083 |
| FR-105 | Manual commands MUST generate no external acceptance, synchronization, rider tracking, external refund request or remote completion claim. | 038, 085, 094, 106 |

#### Isolation, compatibility and presentation

| ID | Requirement | AC |
|---|---|---|
| FR-106 | Scope configuration, orders, kitchen, sale, returns, reports, print and audit by tenant and applicable business and branch. | 056, 079, 108 |
| FR-107 | Resolve supplied platform, branch, item, modifier, warehouse, account, order and invoice references within authorized scope. | 030, 050, 056, 060, 079 |
| FR-108 | Retain direct delivery, dine-in, takeaway, drive-through, split and eligible offline trading behavior. | 001, 039, 045, 078, 099 |
| FR-109 | Historical orders and sales MUST retain their existing classification without automatic platform backfill. | 001, 018, 045, 098 |
| FR-110 | Existing internal restaurant, batch and invoice numbers MUST remain independent of the external reference. | 009, 031, 083, 092 |
| FR-111 | Support Arabic RTL and English LTR, Latin digits, Gregorian dates and tenant currency formatting. | 083, 093, 110 |
| FR-112 | Changed screens MUST support 390, 820, 1024 and 1440 px with no page overflow and minimum 44 × 44 px touch targets below 1024 px. | 110 |
| FR-113 | Preserve phone table columns, local scrolling and readable full identifiers. | 083, 093, 110 |
| FR-114 | Preserve applicable 58 mm and 80 mm kitchen and guest receipt layouts and COPY rules. | 091–093 |
| FR-115 | Each refusal MUST provide translated, actionable feedback without revealing inaccessible data or confidential terms. | 012, 020, 029, 057, 074, 079, 109, 110 |

### Refusal contract

`PLATFORM_` codes are the Phase 1 business contract. Existing authentication, hierarchy, protected-attempt, order-type, accounting and sale refusals remain authoritative where already defined.

| HTTP | Code | Condition |
|---|---|---|
| 400 | `PLATFORM_INELIGIBLE` | Ineligible business or unsupported order type. |
| 400 | `PLATFORM_RATE_INVALID` | Invalid commission percentage or precision. |
| 400 | `PLATFORM_REFERENCE_REQUIRED` | Missing or blank full reference. |
| 400 | `PLATFORM_REFERENCE_INVALID` | Invalid reference representation. |
| 400 | `PLATFORM_ORIGIN_INVALID` | Attempt to specify an unsupported acquisition origin. |
| 400 | `PLATFORM_ITEM_REQUIRED` | Missing or ineligible restaurant item. |
| 400 | `PLATFORM_AMOUNT_INVALID` | Invalid amount, sign, range or currency precision. |
| 400 | `PLATFORM_CHARGE_NOT_ALLOWED` | Unsupported delivery, service or tip amount. |
| 400 | `PLATFORM_TENDER_NOT_ALLOWED` | Ordinary collection, additional payment, loyalty, credit or unsupported funds. |
| 400 | `PLATFORM_PAYMENT_INELIGIBLE` | Platform confirmation without a saved platform order. |
| 400 | `PLATFORM_COLLECTION_CONFIRMATION_REQUIRED` | Explicit platform collection confirmation missing. |
| 400 | `PLATFORM_REFUND_METHOD_NOT_ALLOWED` | Refund through a channel other than original platform collection. |
| 400 | `PLATFORM_REFUND_CONFIRMATION_REQUIRED` | Missing confirmation of an externally accepted refund. |
| 400 | `PLATFORM_REASON_REQUIRED` | Missing mandatory discount, withdrawal, post-submission cancellation, refund or void reason. |
| 400 | `PLATFORM_DISPOSITION_REQUIRED` | Missing required inventory disposition. |
| 403 | `PLATFORM_SETTINGS_FORBIDDEN` | Unauthorized configuration access. |
| 403 | `PLATFORM_ORDER_FORBIDDEN` | Ineligible platform order taker or missing order-taking authority. |
| 403 | `PLATFORM_PRICE_OVERRIDE_FORBIDDEN` | Unauthorized price change. |
| 403 | `PLATFORM_DISCOUNT_FORBIDDEN` | Unauthorized or excessive restaurant discount. |
| 403 | `PLATFORM_SETTLEMENT_FORBIDDEN` | Missing settlement authority. |
| 403 | `PLATFORM_KITCHEN_FORBIDDEN` | Missing preparation authority. |
| 403 | `PLATFORM_CANCELLATION_FORBIDDEN` | Missing post-submission cancellation authority. |
| 403 | `PLATFORM_REFUND_FORBIDDEN` | Missing platform financial return authority. |
| 403 | `PLATFORM_VOID_FORBIDDEN` | Missing platform invoice-void authority. |
| 403 | `PLATFORM_REPORT_FORBIDDEN` | Missing commercial reporting authority. |
| 403 | `ORDER_TYPE_NOT_ALLOWED` | Existing order-type restriction prevents delivery handling. |
| 404 | `PLATFORM_NOT_FOUND` | Platform is absent or inaccessible. |
| 409 | `PLATFORM_ALREADY_EXISTS` | Equivalent configured platform name already exists. |
| 409 | `PLATFORM_INACTIVE` | Platform or branch assignment is disabled or unavailable. |
| 409 | `PLATFORM_ORDER_DUPLICATE` | Reserved external business identity already exists. |
| 409 | `PLATFORM_IDENTITY_LOCKED` | Attempt to change or delete a confirmed identity. |
| 409 | `PLATFORM_TOTAL_MISMATCH` | Submitted commercial evidence differs from the accepted bill. |
| 409 | `PLATFORM_SPLIT_NOT_ALLOWED` | Platform order splitting attempted. |
| 409 | `PLATFORM_DISPATCH_NOT_APPLICABLE` | Restaurant driver operation attempted. |
| 409 | `PLATFORM_ALREADY_SETTLED` | Competing settlement or unpaid cancellation after invoicing. |
| 409 | `PLATFORM_REFUND_EXCEEDED` | Requested reversal exceeds remaining eligible evidence. |
| 409 | `PLATFORM_ONLINE_REQUIRED` | Offline platform mutation, intake or replay attempted. |
| 409 | `CONFLICT` | Stale saved version or settings revision. |
| 409 | `PAYMENT_VERIFICATION_PENDING` | Existing unresolved financial action. |
| 409 | `HIERARCHY_NOT_READY` | Required trading hierarchy unavailable. |
| 409 | `SHIFT_NOT_OPEN` | Required shift is closed. |
| 409 | `SALE_HAS_ACTIVE_RETURN` | Invoice with an effective return cannot be voided. |
| 400 | `INSUFFICIENT_STOCK` | Existing stock refusal. |
| 400 | `GL_ACCOUNTS_MISSING` | Required accounting mapping unavailable. |
| 400 | `SALE_ALREADY_VOIDED` | Repeated invoice void. |
| 422 | Existing idempotency mismatch | A completed or reserved key is reused with different request content. |
| 503 | Existing permission-unavailability response | Current authority cannot be established. |

Existing `401`, branch access `403`, missing-row `404` and other established stable refusal forms are preserved. `code` and existing `reason` responses must resolve to the appropriate translated explanation.

Authorization precedes disclosure of duplicate identity, order state and commercial evidence. An offline client may show the online-required message without making a request.

### Key Entities

| Entity | Required evidence |
|---|---|
| Delivery platform | Tenant-owned stable identity, display name, normalized name, active state and configuration revision. |
| Platform branch configuration | Tenant, platform, branch, availability, commission rate and revision. |
| External order identity | Tenant, branch, platform and full trimmed external reference. |
| Platform restaurant order | Ordinary delivery order with saved identity, manual origin, accepted commercial terms and restaurant preparation lifecycle. |
| Commercial snapshot | Accepted name, rate, merchandise basis, restaurant discount, tax treatment, currency and financial evidence. |
| Platform invoice | Completed restaurant sale linked to one original platform order with explicit collection confirmation. |
| Platform entitlement | Gross restaurant claim against the platform, distinguishable from ordinary customer receivables and cash. |
| Platform return | Confirmed external refund linked to its original invoice and item allocations with bounded monetary and commission reversals. |
| Inventory disposition | Returned or wasted quantity evidence linked to the financial correction. |
| Platform report | Authorized operational and financial aggregation of accepted historical evidence. |
| Platform activity | Transactional record of configuration, creation, correction, collection, cancellation, return and void actions. |

### Financial invariants

All amounts are stored at scale 3 and calculated using exact currency minor units.

| Component | Definition | Example |
|---|---|---:|
| Restaurant merchandise | Accepted food and modifiers before restaurant discounts | KWD 12.000 |
| Restaurant-funded discount | Discount borne by restaurant | KWD 2.000 |
| Commission base | Discounted eligible merchandise excluding restaurant tax | KWD 10.000 |
| Restaurant tax | Applicable ordinary restaurant tax, illustrated at 5% exclusive | KWD 0.500 |
| Gross platform entitlement | Restaurant invoice including restaurant tax | KWD 10.500 |
| Estimated commission | 20% of KWD 10.000 | KWD 2.000 |
| Estimated net proceeds | Entitlement less estimated commission | KWD 8.500 |
| Physical drawer movement | Money received by the restaurant cashier | KWD 0.000 |

For a non-void original invoice:

- `B` is the accepted eligible merchandise amount after restaurant discount and excluding tax.
- `G` is the accepted invoice amount including applicable restaurant tax.
- `R` is the saved commission rate in basis points.
- `C = roundHalfUp(B × R / 10000)`.
- `F` is cumulative effective gross platform refunds.
- `E` is cumulative eligible merchandise returned, excluding refunded tax.
- `CR = roundHalfUp(C × E / B)` when `B > 0`.
- `CR = 0` when `B = 0`.
- For the final eligible merchandise return, `CR = C`.
- Incremental commission reversal equals the new cumulative reversal less the previous accepted cumulative reversal.
- Remaining entitlement equals `G − F`.
- Remaining estimated commission equals `C − CR`.
- Estimated net proceeds equal `(G − F) − (C − CR)`.

All operands representing money are integer minor units during computation.

The following invariants apply:

1. `0 ≤ F ≤ G`.
2. `0 ≤ E ≤ B`.
3. `0 ≤ CR ≤ C`.
4. Each returned quantity is bounded by the original accepted line quantity less earlier effective returns.
5. A zero rate produces zero estimated commission.
6. A 100% rate applies to eligible merchandise only. Restaurant tax remains separately identifiable.
7. Commercial estimates contribute no GL entries.
8. A fully returned invoice has zero remaining entitlement and commission.
9. An eligible void removes effective entitlement and estimate exactly once.
10. Platform collection and reversal contribute zero physical drawer cash.
11. Rounding is half-up per merchandise/tax line under the ordinary restaurant rules. The commission estimate is one separate order-level calculation.
12. A return uses saved invoice allocations and tax evidence even when the catalogue or commission configuration has changed.

### Operational and financial reporting semantics

| Measure | Recognition |
|---|---|
| Order count | Order creation date. |
| Open orders | Orders in the selected creation cohort still financially open. |
| Cancellations | Cancelled orders in the operational cohort, with cancellation time available for drill-down. |
| Invoiced orders | Distinct effective original restaurant invoices in the financial period. |
| Voids | Void events recorded separately using their action time. |
| Gross invoiced sales | Effective original invoice amounts, tax included, before effective returns. |
| Restaurant discounts | Original accepted restaurant-funded discounts, with return adjustments separately available. |
| Tax | Original recognized restaurant tax less applicable return tax. |
| Returns | Effective linked platform refunds on their own financial dates. |
| Net invoiced sales | Gross invoiced sales less returns. |
| Estimated commission | Original effective invoice estimates. |
| Commission reversals | Effective return adjustments on the return date. |
| Estimated net proceeds | Net invoiced sales less net estimated commission. |

A return-only period can have negative financial movement. Operational order counts and financial document counts use their own recognition dates. Voided invoices follow effective-sale exclusion in ordinary reports. Their audit events and accounting reversals remain traceable.

## Success Criteria

### Measurable Outcomes

- **SC-001**: In a scripted service of 60 orders across two platforms and two branches, every platform order is identifiable by internal number and external reference. Zero direct deliveries are misclassified.
- **SC-002**: At least 9 of 10 trained cashiers can enter and send a standard three-item platform order within 60 seconds without assistance.
- **SC-003**: Across at least 30 duplicate and retry scenarios, including simultaneous submission from two registers, zero duplicate restaurant orders, invoices, stock deductions or kitchen submissions occur.
- **SC-004**: Confirmed kitchen work appears within two seconds on a normally connected local kitchen screen. Lost notification or response recovery meets the existing 20-second target. Late commits outside the reconciliation overlap meet the existing 60-second target from commit.
- **SC-005**: At least 40 financial examples covering promotions, modifiers, mixed tax, precision, rate changes and returns reconcile exactly to the applicable currency minor unit.
- **SC-006**: Across at least 20 settlements and returns, physical expected cash changes by KWD 0.000.
- **SC-007**: Every effective platform invoice and return contributes exactly once to commercial and relevant ordinary reports. All estimates are explicitly identified.
- **SC-008**: Every tested unauthorized operation, inaccessible branch reference and foreign-tenant request is refused or excluded without disclosing restricted data.
- **SC-009**: Across at least 20 cancellation, partial-return, full-return and void scenarios, no excessive reversal, customer cash payout or duplicate kitchen preparation occurs.
- **SC-010**: Connection failures before and after each consequential command produce zero offline platform trading commands. Every committed result is recoverable through its original identity or authorized document lookup.
- **SC-011**: All changed surfaces pass eight viewport-language combinations. Both supported print widths preserve platform identification and required privacy.
- **SC-012**: Existing direct delivery, dine-in, takeaway, drive-through, restaurant splitting and eligible ordinary offline trading retain their established behavior.

## Assumptions and Dependencies

- `specs/002-order-to-kitchen-integrity/spec.md` supplies restaurant order integrity, pricing, running bills, preparation, correction, settlement and conflict recovery.
- `specs/004-kitchen-ticket-printing/spec.md` supplies output modes, ticket printing and saved guest receipt behavior.
- `specs/006-offline-pos/spec.md` supplies offline command intake, replay, review and recovery safeguards.
- `specs/009-bill-split/spec.md` supplies ordinary split behavior.
- `specs/017-payments-stage3-money/spec.md` supplies existing financial, protected-attempt and linked-return behavior.
- `specs/019-service-charge/spec.md` limits the restaurant service charge to eligible dine-in orders.
- `specs/020-delivery-zones-hours/spec.md` governs restaurant-managed delivery. External platform fulfilment remains a separate source.
- Existing restaurant effective-role restrictions remain applicable.
- KWD, BHD and OMR use three decimal places. SAR, AED and QAR use two.
- Platform financial confirmation and platform-linked refund classification are new behavior.
- The owner-selected manual model relies on operator confirmation of external events. No third-party API verification occurs.
- All tenant persistence paths require two-tenant test coverage.
- Real concurrency verification follows the constitution's disposable-local-database restrictions.

## Out of Scope

- Talabat, Deliveroo or other live platform APIs.
- Connector authentication, credentials, webhooks, polling or remote acknowledgement.
- Automatic imports, external acceptance or synchronization.
- External catalogue, pricing or availability synchronization.
- Automatic promotion funding determination.
- Restaurant-managed rider routing or platform rider tracking.
- External delivery-status synchronization.
- Platform cash-on-delivery collected by the restaurant.
- Customer collection, split bills or mixed tender on platform orders.
- Actual platform payout reconciliation, statement imports and bank matching.
- Posting estimated commission as an actual expense.
- Chargebacks, penalties and commission disputes.
- Remote refunds and remote cancellation.
- Platform guest accounts, loyalty campaigns or public QR ordering.
- Automatic historical reclassification.
- Offline platform trading.

## Constitution Check

| Principle | Specification commitment |
|---|---|
| I. Tenant isolation | Tenant and branch authorization throughout configuration, orders, kitchen, invoices, reversals, reporting and audit. |
| II. Money correctness | Exact minor units, ordinary tax and line rounding, gross platform entitlement, bounded reversals and zero drawer impact. |
| III. Test-backed delivery | Stable acceptance IDs, explicit refusal behavior, measurable reconciliation and recovery. |
| IV. Migration discipline | Additive migration with PM-assigned numbering and preserved existing data. |
| V. Arabic-first UI | RTL/LTR operation, translated messages, responsive tables, readable identifiers and existing print widths. |
| VI. Production and secret safety | No connector credentials, production access or deployment required. |
| VII. Spec-driven delivery | Dated owner answers incorporated. Heavy-tier planning and independent review required. |

