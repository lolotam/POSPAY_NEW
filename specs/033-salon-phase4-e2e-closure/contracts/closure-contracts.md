# Closure contracts — 033

[Field constraints](../data-model.md) and [authorisation register](../owner-questions.md) apply throughout. Paths beginning with /api are HTTP routes. Retain decisions 179, 160/166/180, S1–S6, T1, P1, Q1–Q5, A–I1, D1–D5 and freezes 43/44. Use the originating station contracts and [decision handoff](../../../docs/pospay/handoff/DECISIONS.md) for their scope. A draft never overrides them.

## Track 1 · 4.11

[016 operations](../../016-salon-waitlist-deposit-noshow/contracts/operations.md) and [gateway](../../016-salon-waitlist-deposit-noshow/contracts/gateway.md) govern all permissions, versions, endpoints and payout choices. Preserve existing errors (400 malformed, 403 denied, 404 hidden, 409 stale or duplicate disposition, 422 changed intent or invalid terms, 503 transient), 202 on committed cash/Wamd replacement of an unpaid link and 409 DEPOSIT_ALREADY_COLLECTED on a funded deposit.

- Dashboard renders NoShowAttention outside company-only widgets for authorised scoped users. Do not expose company totals. Revalidate after arrival, transfer, revocation or resolution. No prompt writes money. A confirmed absence with unresolved liability stays actionable. Test company, assigned, other branch and foreign tenant.
- GET /api/pos-daily-summary retains managePOS, date and branchId filters, existing denials and fields. Omitted, empty or all branches still resolve through current scope. In a 200 response return arrays (empty when none) of `depositProviderReceipts` {branchId, branch, provider, currency, amount}, `depositNetByMethod` {method, currency, amount}, `depositNetTotals` {currency, amount} and `depositProviderItems` {kind, branchId, branch, provider, reference, occurredAt, amount, currency}. Use decimal strings and ISO instants. Non-null amount on net rows, nullable display label and masked reference for incomplete provider evidence. Keep existing `depositProviderReviews`, receipts, payouts and refunds due. Add `depositProviderPending` as a new API field for grouped pending counts by collecting branch and provider. Retain one gross row per provider/branch/currency. Never mix currencies or count review as paid.
- For each collecting branch construct the requested business date's local `[00:00:00, 24:00:00)` window in its recorded IANA time zone. Convert start and next local midnight independently to instants. A single-branch report uses that window alone. A multi-branch report combines the authorised branches' separate windows, never one tenant-wide UTC day. Group by `(currency, method, provider, collectingBranch)` before rolling up within currency. Use collection and confirmed payout event timestamps for gross, payouts and signed net. Use `serviceDepositEvents.occurredAt` for collect, adjust_in and confirmed refund events. Test both sides of midnight in different zones.
- Pending and review are separate outstanding-at-cutoff subsets. Include items opened before the branch's exclusive end and unresolved at that cutoff, even from prior days. Merge authorised results before limiting. Sort newest-first by occurrence then descending stable ID. Return the latest 100 per subset with full count and truncation flag. For pending use creation time, for review use flag time. Exclude resolutions strictly before the cutoff. Add `depositProviderItemMeta` with separate `pending` and `review` objects containing `count` and `truncated` (`count > 100`). Preserve full grouped counts before the detail limit.
- **B3 (pending vs review overlap at cutoff):** The two subsets are mutually exclusive at each branch's exclusive cutoff (`branchCutoff`). Once an attempt has `reviewRequired = true AND reviewFlaggedAt < branchCutoff`, it belongs exclusively to `review` and is excluded from `pending` (matching `src/lib/appointments/deposits/payment-link.ts:168`, where `reviewRequired` renders the attempt unusable).
- **C3 (historical review resolution invariant):** `gateway_transactions` (`src/lib/db/schema.ts:7315-7375`) has no `reviewResolvedAt` column or automated review-resolution workflow in `016`; therefore flagged `review` items remain in `review` for every cutoff strictly after `reviewFlaggedAt`. By contrast, `pending` reconstructs historical state at `branchCutoff` using `createdAt < branchCutoff`, NOT in `review` at cutoff (`reviewRequired = false OR reviewFlaggedAt IS NULL OR reviewFlaggedAt >= branchCutoff`), `(succeededAt IS NULL OR succeededAt >= branchCutoff)`, `(depositClosedAt IS NULL OR depositClosedAt >= branchCutoff)`, and `(depositExpiresAt IS NULL OR depositExpiresAt > branchCutoff)`.
- Map pending and review kinds to separate non-link lists. Emit masked suffixes such as ••••1234 or null, never raw references, destinations or pay URLs. Apply the model's cap per kind after ordering. Show independent counts and localised limit hints, signed rows including payout-only cash, and total by currency. Add matching `depositLink` keys in both serviceAppointments dictionaries. Assert 101/2 counts, zero, truncation and cross-branch denial.
- Case 17 links remain attributed to East after transfer to West. Service revenue belongs to the selling branch. Require exact integer minor-unit equality (0 fils tolerance) for 7.615 East, 1.009 West and 8.624 combined KWD, plus -1.500 cash and 0.500 total net KWD in the separate payout fixture. In the latter case 2.000 gross remains unchanged after the 1.500 confirmed cash payout.
- For 4.11 deposit surfaces enforce 016 FR-015 targets >=44 x 44 px at 390, 820, 1024 and 1440 px in both `ar` and `en`. Elsewhere apply Constitution V (>=44 px below 1024 px) or the stronger originating contract.
- [GATED: OQ-12] PM & QA / Owner must release local provider simulation before the 4.11 matrix and final integrated walkthrough. Use only in-process or loopback mocks for MyFatoorah, Tap and UPayments, zero live credentials and zero outbound network. Record mock bindings, credential absence, blocked egress probe and sanitised traffic logs proving isolation.
- Require waitlist FIFO after stale-version revalidation, Wamd eligibility on retries and transfers, Arabic excess controls, revoked `payServiceDepositRefunds` replay denial, checkout/commission/return and unposted receipt B payout continuation. Retain the posted/unposted allocation by source and the 3.4 non-deposit tender caps. No outbound provider refund.

### [016 task reconciliation](../../016-salon-waitlist-deposit-noshow/tasks.md)

| 016 ID | Baseline | Closure proof | 033 tasks |
|---|---|---|---|
| T007 | Unchecked, A code | C PG18 advisory wait before row locks, canonical identity, cancellation, unrelated progress and order | T031 |
| T031 | Checked, reopen | C NEG-REMAINING-CAP for four separate deductions with post-wait reread | T022, T024, T031 |
| T051 | Checked, reopen under OQ-11 | C 016 FR-024 and 016 SC-007 scoped daily response, UI, masking and translations | T016–T018, T020–T021 |
| T065 | Checked, reopen under OQ-11 | C 016 FR-017 branch prompt and customer count, stale dismissal | T015, T019 |
| T075 | Unchecked | C nine PG files, five controls including NEG-RETURN-SHARE, both orders, 18 cases, both payment matrices and eight layouts | T013–T014, T022–T032 |
| T076 | Unchecked | C migration 0182 erratum, clean generation, gates and HEAVY review | T033, T116–T117 |

## Track 2 · 4.12

[032 calculations](../../032-salon-payroll/contracts/calculation.md), [operations](../../032-salon-payroll/contracts/operations.md), [model](../../032-salon-payroll/data-model.md) and [owner decisions](../../032-salon-payroll/spec.md#session-2026-12-20) control. All implementation remains under OQ-02/03. OQ-05 controls numbering, OQ-07 PDF, OQ-01 races.

1. POST /api/payroll-runs accepts payrollMonth, payrollYear and optional employmentTypes, departments, branchId. Reject supplied days, totals and unknown fields before defaults. Use actual last Gregorian day, live-slip lookup by local user across profiles, standalone and legacy records, per-user exclusions and preflight before numbering. Empty or all excluded returns 409 NO_ELIGIBLE_EMPLOYEES with no rows, number, audit or reservation consumed. A computation error aborts the whole operation with its own reason.
2. Under decisions 160/166/180, creation uses a separate operation from `payroll.review` via `runIdempotentWrite` and fresh `authorizeReplay` after waits. Implement the minimal 201 creation and 200 review receipts in the model. Review POST /api/payroll-runs/[id]/review takes reviewVersion and complete confirmations, returns id, replacement reviewVersion and slipChanges as {slipId, changed} entries. Private, no-store throughout. Reuse one UUID Idempotency-Key per intent, 400 missing/malformed, 422 mismatch, 503 in progress. Fresh 401/403/404 protections prevail on replay. Refusals abort effects and reservation. No expanded warnings in receipts.
3. Register only existing handlers in scope-coverage.ts when created. Review and HR PDF are company-only (C), own PDF tenant/own (T). Require processPayroll for mutations, viewPayroll for HR reads and viewOwnPaySlips for own submitted rows. No role inheritance. Keep strict inventory. Both payroll clients remove totalWorkingDays, preserve retry identity and refetch detail. Block new salon slip money edits and return 409 USE_PAYROLL_RUN on individual action in multi-member runs. Preserve non-salon and historical behaviour.
4. Apply the canonical period restart, digest, roster and precision rules. Refresh after 409 PAYROLL_REVIEW_CHANGED. Distinguish unavailable advisory counts from unavailable calculation facts. Enforce D3 at submission with 409 STATEMENT_IN_PAYROLL on separate pay, remove allocated editions from payable totals, release only on valid cancellation and retain switch-away protection.
5. Use the canonical lock order and D4 before postIfEnabled. Invalid settings fail ACCOUNTING_CONFIGURATION_REQUIRED even at zero. Preserve separate explicit OFF, ON zero and ON nonzero outcomes. Closed periods and failed postings abort with ACCOUNTING_PERIOD_CLOSED or PAYROLL_POSTING_FAILED. Never change the shared helper. Protect advance cancellation and reverse only original effects.
6. Unlock only Q3 SALARY_MULTIPLE for valid marginal AMOUNT tiers under D5. Invalid combinations return 400 COMMISSION_PLAN_INVALID. Missing required basis yields NO_SALARY. Freeze explicit zero and positive Basic even on zero award. No Basic disclosed to POS.
7. GET /api/salary-slips/[id]/pdf and /api/my/salary-slips/[id]/pdf accept locale ar or en. Return 200 application/pdf, safe attachment filename and private, no-store. Deny unavailable or foreign slips without bytes. Render the same sanitised frozen projection, fail closed and never fall back to window.print(). Inherit 032 T038. Adopt `pdfkit` only after offline proof of Arabic TTF/OTF shaping, font embedding, bundled OFL licence text, mixed-direction text, page breaks and deployed packaging. Exclude Inter from PDFs unless the owner expressly permits it and its licence covers embedding and redistribution. Only failed 032 T038 proof may trigger a separate owner/PM decision to switch renderers.

### [032 task reconciliation](../../032-salon-payroll/tasks.md)

A = complete, B = partial unmerged, C = outstanding. B does not release downstream work.

| 032 ID | Status | Required scope | 033 tasks |
|---|---|---|---|
| T001 | A | Accept dated D1–D5 and PM analysis unchanged | T002 |
| T002 | A | Retain accepted route inventory and package guidance | T003 |
| T003 | B | Complete fixture, scale, transfers and barrier support | T034 |
| T004 | B | Schema, duplicate, RLS, historical and deletion tests | T035 |
| T005 | B | Real access, fresh replay and all exclusion cases | T036 |
| T006 | B | Tenant schema, PM migration, links, policies and snapshots | T037 |
| T007 | B | Delete through both paths and retain strict inventory | T038 |
| T008 | B | Transaction authority, abort, idempotency, lock tests and delayed route registration | T039, T041 |
| T009 | B | Period paging, revision, transfer and replacement tests | T042 |
| T010 | B | Monthly exact formula and currency tests | T043 |
| T011 | C | Roster, duplicate and individual draft tests | T044 |
| T012 | C | Review confirmation, recovery and warning UI tests | T045 |
| T013 | C | Preview and locked projection | T046 |
| T014 | C | Exact monthly and formula evaluation | T047 |
| T015 | B | Draft, validation, two collection routes, creation and review | T040, T048 |
| T016 | C | Lists, details, pending counts and read-only protections | T049–T050 |
| T017 | C | Edition, carry, rounding, eligibility and release tests | T051 |
| T018 | C | Bank and approval races | T051, T068 |
| T019 | C | Payroll ownership feedback tests | T051 |
| T020 | C | Edition selection, allocation and release | T052 |
| T021 | C | Reciprocal bank guard, read filtering and switch-away | T053 |
| T022 | C | Detail and settlement explanations | T053 |
| T023 | C | Posting, setting, rollback and reversal tests | T054 |
| T024 | C | Individual and bulk lifecycle tests | T055 |
| T025 | C | Process, cancellation, attendance and advance races | T055, T068 |
| T026 | C | Recover instalments and protect advance cancellation | T056 |
| T027 | C | Post and reverse using frozen evidence | T057 |
| T028 | C | Atomic process and cancel handlers | T058 |
| T029 | C | Individual delegation and confirmation screens | T059 |
| T030 | C | Q3 plan validation, assignment and bulk tests | T060 |
| T031 | C | Positive, zero and missing Basic, marginal and reversal tests | T060 |
| T032 | C | First-use versus raise race | T061, T068 |
| T033 | C | Editor privacy and round-trip tests | T061 |
| T034 | C | Lock pool and freeze exact basis | T062 |
| T035 | C | Enable Q3 validation, versions and editor | T063 |
| T036 | C | PDF authorisation and byte tests | T064 |
| T037 | C | Payslip layout and action tests | T064 |
| T038 | C | Prove renderer, fonts, packaging and sanitised projection | T065 |
| T039 | C | Wire personal reads, two PDF routes, two screens and scope registration | T066–T067 |
| T040 | C | Full journeys, deletion, regression, device and document proof | T068 |
| T041 | C | Journal parity, four gates, review and debate | T069, T116–T117 |

## Track 3 · money

OQ-04 and OQ-06 precede any edit. POST /api/sales keeps 179 and all order, shift, replay and customer locks. Derive minor units exactly from validated server totals. Do not extract 179 or rewrite split posting. FR-012 applies only to eligible legacy single-tender sales. Exclude returns, `tenderPlan`, `paymentAttempt`, new gift-card sales, `gift_card` tender and non-cash booking settlements.

| Scenario | Required observation |
|---|---|
| Legacy single tender with credit | Non-return, no tenderPlan or paymentAttempt, no new gift card or gift_card tender, only cash for booking checkout. Apply the model cap before balance validation, persistence and posting. Zero remaining needs zero credit. Excess requested credit alone creates no advance. |
| Other flows | Preserve split, payment-attempt, noncash booking, gift-card tender, return and 3.4 validation. Verify deposit basis once, insufficient effective balance refusal, no partial effects, replay and void/return. |
| 10.000 due | Customer starts with 15.000, balance ends 6.000. Repeat with 12.000 requested from 15.000, both with 1.000 cash (use 9.000) and without cash (use 10.000, leave 5.000). GL has distinct Cash to AR 1.000 and Customer Advances to AR 9.000, never a single 10.000 credit. Check both lines and corresponding debits, drawer and balance. |
| FR-013 mixed gift-card item | Reject any regression that caps 2.000 credit to 1.764 and loses the 0.236 advance. For explicit addOverpaymentToCredit with a customer, forward the actual credited 0.236 to posting despite the item. Preserve 10.999 gift liability, 2.000 sale item and credit use, 11.235 retained cash, 0.000 net AR. Without credit election verify cash change instead and no advance. No duplicate wallet transaction. |

Both fixes require old-code amount failures and restored exact entries, two tenants, posting on/off, rollback, replay and shared r36 regression. A stale expected line alone is test repair, not proof of a production defect.

## Track 4 · station checks

| Surface | Observable contract and proof |
|---|---|
| 4.13 staff upload | Preserve [010 upload](../../010-salon-staff-file/contracts/upload-staff-document.md). Map 400 INVALID_EXPIRY_DATE, INVALID_DOCUMENT_TYPE, INVALID_FILE_TYPE, FILE_TYPE_MISMATCH, EMPTY_FILE, 413 FILE_TOO_LARGE, 402 STORAGE_LIMIT, 503 STORAGE_UNAVAILABLE and 409 STAFF_INACTIVE to specific bilingual guidance. Retain conflict and dependency errors. Display units, distinguish removal from replacement and use a 44 px input. Verify account locale on GET /api/account/notifications and dropdown. |
| 4.13 AC6/19/20 | Transfer keeps revision with fresh scope. Invalid file, quota, private upload, staged transaction, audit, immediate reminder and dependency failures preserve old bytes, expiry, reminders and charge. Clean orphans. Competing replacements yield one winner and 409 DOCUMENT_CONFLICT. Retire obsolete reminders, old URL 404, remove unreferenced bytes only after commit. |
| 4.5 POS | 409 NO_PLAN maps before refusalGeneric to translated plan setup guidance. No sale. Preserve other codes and no unauthorised disclosure. |
| 4.1–3 scope | PUT /api/users/[id]/scope returns existing accessMode and grants plus updatedAt from the same update. Pass the editor’s original updatedAt as expectedUpdatedAt and compare under lock before replacing grants. Keep existing non-editor callers compatible. Reject mismatch with 409 before effects. Hand matching committed version to parent, suppress late responses for other users, preserve unsaved input. Real profile conflict remains 409. |
| 4.3 technician | Preserve /api/pos/performers eligibility. Explain branch assignment without naming hidden staff. Validate sum as shares change. Test Arabic selection, keyboard and direction. Profile scope, branches and activities separately. Parallelise independent reads only where safe. Require SC-007 p95 <= 2.0 s across 30 warm openings per locale (observation 29 <= 2000 ms). |
| 4.6 settlement | POST /api/salon-statements/[id]/pay retains strict 409 ACCOUNTING_CONFIGURATION_REQUIRED. Explain fiscal year and account setup. Clear referenceMissing when valid. Verify configured payment once. Show readable actor or safe fallback, local at and cutoffAt, accurate amount due before payment. Denial hides filters/actions. |
| 4.9 leave | Localise Arabic plural categories. Separate reversed dates from a start older than seven branch-local days in preview and submit. Preserve longer valid leave and cancellation exceptions. Show one protection notice and accurate zero/multi-slip totals. Verify global leave_decision_notices, second branch, pending transfer and ROSTER_CHANGED/LEAVE_COVERED. |
| 4.7–8 attendance | Expose npm run check:attendance-bundle for the existing checker. Preserve 012 FR-008–010 GPS on new punches, no new reading on status or replay. Retest policy, profile, targets, shifts and lateness. Use separate 011 SC-001 and 012 SC-001 clocks and 011 SC-013 bundle proof. |
| 4.10 booking | OQ-08. For create/change in `src/lib/appointments/booking/http.ts`, keep `SET LOCAL lock_timeout = '5000ms'` and exclude `buffer` from both settings. **C4 scoping:** apply `SET LOCAL statement_timeout = '15000ms'` ONLY to eligible `4.10` booking `create`/`change` transactions without broadening `setBookingLockTimeout` for unrelated deposit writers (`src/lib/appointments/deposits/collection.ts`, `src/lib/payments/gateways/tenant-deposit-payment.ts`) or `buffer`. Ops must check the effective production role/session `statement_timeout` and its source read-only. Keep `SET LOCAL statement_timeout = '15000ms'` unless PM/Ops formally certify and record an override covering all eligible writers with an equal or tighter positive production deadline (1–15000 ms). SQLSTATE 57014/55P03 yields one 503 BOOKING_PAYROLL_CLOSING message in each language. Verify no partial write, retry, pagination over 50, AC8/10/14/15/16 and 1024 px. |

## Authoritative closure receipts

The authoritative closure receipts for 016 T007, 016 T075 and 016 T076 belong in `docs/pospay/user-journeys/salon/stations/4.11-waitlist-deposit-noshow.md`. Record 032 T040 and 032 T041 in `docs/pospay/user-journeys/salon/stations/4.12-payroll-attendance-commission.md`. Map each inherited quickstart obligation 1:1 to its station receipt with a source section/check link, task, SHA, expected and actual result, status and evidence reference. Cross-index both stations in `docs/pospay/handoff/04-SALON.md` and `docs/pospay/user-journeys/salon/baseline.md`. Leave historical `specs/016-salon-waitlist-deposit-noshow/tasks.md` and `specs/032-salon-payroll/tasks.md` untouched during 033 planning.

Use one row per original obligation, including each subcase, skip and restored control. Reference the exact original check and link back from each index to the corresponding station row. These station records satisfy the historical quickstart recording instructions without rewriting earlier specifications.

| Original task | Source obligations | Required station entry |
|---|---|---|
| 016 T007 | [Real PostgreSQL interleaves](../../016-salon-waitlist-deposit-noshow/quickstart.md#real-postgresql-interleaves) and [NEG-DEPOSIT-LOCK](../../016-salon-waitlist-deposit-noshow/quickstart.md#named-negative-controls) | 4.11 advisory wait, order, variants, cancellation, progress and red/restore |
| 016 T075 | [Fixture and commands](../../016-salon-waitlist-deposit-noshow/quickstart.md#fixture-and-commands) 2–4, journey assertions, manual and provider matrices, all interleaves, five named controls and [final owner checklist](../../016-salon-waitlist-deposit-noshow/quickstart.md#final-owner-run-checklist) | 4.11 per-suite exits, discovery and refusal, both orders, each control, case, layout and matrix result. Reference shared 016 T007 evidence once |
| 016 T076 | [Fixture and commands](../../016-salon-waitlist-deposit-noshow/quickstart.md#fixture-and-commands) 1 and release gates in 4 | 4.11 migration 0182 erratum, generation, four gates and heavy review |
| 032 T040 | [Journey matrix](../../032-salon-payroll/quickstart.md#journey-matrix) 1–14, [boundary and failure checks](../../032-salon-payroll/quickstart.md#boundary-and-failure-checks) and races | 4.12 per-case results including two deletion paths, regression suites, interleavings, PDF inspection and layouts |
| 032 T041 | [Concurrency and gates](../../032-salon-payroll/quickstart.md#concurrency-and-gates) | 4.12 link the race receipts, record journal, clean/upgrade replay, drift, four gates, review, debate and bot |

## Track 5 · Item 22

Require OQ-12 release for T032 and repeat the isolation proof for T110. Use [quickstart](../quickstart.md) as the executable acceptance order and [QA handoff](../../../docs/pospay/handoff/03-QA.md) for isolation. Deny /appointments with 404 and block /settings/commissions and /my/commissions. Require all eight viewport records, 13 station verdicts, no cross-company effects, no external calls, a measured keyboard and geometry pass and redacted screenshots. Compare every money example with drawer, wallet, source and GL. Record the precise merged product SHA in the baseline, every station and handover. A later documentation-only commit may cite that SHA. A product change requires revalidation.
