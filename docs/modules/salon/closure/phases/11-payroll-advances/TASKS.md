# SAL-P11-PAY · TASKS

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

Stage the Phase A selector on the approved staging environment. Compare HR, employee and PDF outputs for §4.4 in Arabic and English against every §4.5 identity, including adjustments, totals and RTL. Attach build, date and redacted outputs before Phase B.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

Validate Phase A on staging before integrating Phase B. Recover the original 032:T041 debate or obtain a recorded owner disposition.

P — 032:T040, 032:T041, 033:T068, 033:T069

[Open work by phase](../../SALON-TASKS.md). P, U and B signal partial, unresolved and blocked registry evidence respectively. They do not determine the number of code changes needed.

## SAL-P11-PAY · Payroll runs, advances, slips and commission consumption

P1 · Heavy · Agent 2 / T2 · HELD · PAYROLL · existing implementation verification

Sources `032:T041`, `033:T068`, `033:T069`. Start at `src/app/c/[slug]/hr/payroll-runs/page.tsx`. Dependencies — 08, 10, HR, GL. Review, tests, proof and exit requirements are linked above. [PR #555 (033 T069 F5)](https://github.com/lolotam/POSPAY_NEW/pull/555) at d23c3d33. GPT and Gemini approved F5 at R2. Phase A staging unavailable per owner on 2026-12-28. Verification on staging is required before Phase B integration. No merge or deployment.

### A. Previously implemented and verified

On d23c3d33 F5 passed 28 local checks, 52 supervised interleavings and two PG void checks. Both reviewers approved F5. T069/T041 remain on hold.

### B. Previously implemented but needs regression

Preview a scoped period, confirm absences, deduct an advance and include approved commission once. Submit, cancel and rerun, verify slip and ledger.

### C. Previously implemented but not sufficiently tested

Reject stale source, duplicate slip, cross-tenant access, revoked approval and competing leave, advance or commission.

### D. Confirmed defects

On the base, F5 could commit cancellation without reversal. Corrected on the separate F5 candidate. [Test matrix](../../../../../../specs/033-salon-phase4-e2e-closure/payroll-corrections.md#L192-L201). Fail closed and independently verify live recovery guards before merge.

### E. Suspected defects

Investigate only where the negative scenario above fails. Reproduce before classifying.

### F. Partial implementation

Verify Phase A slip parity on staging before integrating F5. Reconcile T041/T069 including original process evidence.

### G. Missing implementation

No further unsupported feature addition. Verify unresolved source obligations below before coding.

### H. Testing work

Follow [testing](TESTING.md) including controlled negative cases.

### I. Review work

Check [review](REVIEW.md) on the final patch and document dispositions.

### J. Acceptance and closure

Satisfy [acceptance](ACCEPTANCE.md) and link evidence to each original obligation.

## Primary original rows

Source checkbox and registry signal are distinct. I = implementation evidence, P = partial, U = unresolved, B = blocked. Read the whole line and linked unit before acting.

| Task | Source | Signal | Unit | Obligation lead |
| --- | --- | --- | --- | --- |
| [032:T001](../../../../../../specs/032-salon-payroll/tasks.md#L8) | checked | I | X-PAYROLL-032-T001 | `T001 Reconcile the 2026-12-20 owner (card) decisions (A for D1–D5) in specs/032-salon-payroll` |
| [032:T002](../../../../../../specs/032-salon-payroll/tasks.md#L10) | checked | I | X-PAYROLL-032-T001 | `T002 Completed read-only on 2026-12-20. Reviewed AGENTS.md, .agents/skills/ui-sdk/SKILL.md a` |
| [032:T003](../../../../../../specs/032-salon-payroll/tasks.md#L11) | open | I | X-PAYROLL-032-T003 | `T003 Build synthetic two-company fixtures and lock barriers in src/lib/payroll/test-support/fix` |
| [032:T004](../../../../../../specs/032-salon-payroll/tasks.md#L21) | open | I | X-PAYROLL-032-T004 | `T004 [P] Red migration, RLS, composite references, duplicate active records, frozen evidence and` |
| [032:T005](../../../../../../specs/032-salon-payroll/tasks.md#L22) | open | I | X-PAYROLL-032-T004 | `T005 [P] Red fresh permission, scope, membership, forged references, missing keys, replay after ` |
| [032:T006](../../../../../../specs/032-salon-payroll/tasks.md#L23) | open | I | X-PAYROLL-032-T004 | `T006 Implement src/lib/db/schema.ts and drizzle/NNNN_salon_payroll.sql with drizzle/meta/{_` |
| [032:T007](../../../../../../specs/032-salon-payroll/tasks.md#L24) | open | I | X-PAYROLL-032-T004 | `T007 Update src/__tests__/tenant-isolation-inventory.test.ts, src/lib/billing/delete-tenant.t` |
| [032:T008](../../../../../../specs/032-salon-payroll/tasks.md#L25) | open | I | X-PAYROLL-032-T008 | `T008 Implement scoped actors, replay, abort, audit and lock ordering in src/lib/payroll/transac` |
| [032:T009](../../../../../../specs/032-salon-payroll/tasks.md#L34) | open | I | X-PAYROLL-032-T009 | `T009 [P] [US1] Red multiple pages, replacement, historical scope, tombstones, overnight correcti` |
| [032:T010](../../../../../../specs/032-salon-payroll/tasks.md#L35) | open | I | X-PAYROLL-032-T009 | `T010 [P] [US1] Red D1/D2, formula precision, double proration, nulls, rounding caps, all GCC cur` |
| [032:T011](../../../../../../specs/032-salon-payroll/tasks.md#L36) | open | I | X-PAYROLL-032-T009 | `T011 [P] [US1] Red roster, individual run link, filtered duplicates, unsupported inputs and chan` |
| [032:T012](../../../../../../specs/032-salon-payroll/tasks.md#L37) | open | I | X-PAYROLL-032-T009 | `T012 [P] [US1] Red review, warnings, unavailable counts, confirmation and retry UI in src/compo` |
| [032:T013](../../../../../../specs/032-salon-payroll/tasks.md#L38) | open | I | X-PAYROLL-032-T013 | `T013 [US1] Implement preview and locked projection in src/lib/payroll/period.ts with [data-mod` |
| [032:T014](../../../../../../specs/032-salon-payroll/tasks.md#L39) | open | I | X-PAYROLL-032-T013 | `T014 [US1] Extend src/lib/payroll/{compute-salary-slip,formula-engine}.ts with exact monthly e` |
| [032:T015](../../../../../../specs/032-salon-payroll/tasks.md#L40) | open | I | X-PAYROLL-032-T013 | `T015 [US1] Implement src/lib/payroll/draft.ts, src/lib/validation/schemas/hr.ts, src/app/ap` |
| [032:T016](../../../../../../specs/032-salon-payroll/tasks.md#L41) | open | I | X-PAYROLL-032-T013 | `T016 [US1] Wire src/app/api/{payroll-runs,salary-slips}/[id]/route.ts, src/app/c/[slug]/hr/{p` |
| [032:T017](../../../../../../specs/032-salon-payroll/tasks.md#L49) | open | I | X-PAYROLL-032-T017 | `T017 [P] [US2] Red eligibility, per-edition rounding, carry, supplement, bank exclusions, alloca` |
| [032:T018](../../../../../../specs/032-salon-payroll/tasks.md#L50) | open | I | X-PAYROLL-032-T017 | `T018 [P] [US2] Red bank versus claim and concurrent approval in src/lib/payroll/__tests__/settl` |
| [032:T019](../../../../../../specs/032-salon-payroll/tasks.md#L51) | open | I | X-PAYROLL-032-T017 | `T019 [P] [US2] Red payable list, detail and payroll explanations in src/components/commissions/` |
| [032:T020](../../../../../../specs/032-salon-payroll/tasks.md#L52) | open | I | X-PAYROLL-032-T017 | `T020 [US2] Build locked selection, allocation and release in src/lib/payroll/statements.ts and` |
| [032:T021](../../../../../../specs/032-salon-payroll/tasks.md#L53) | open | I | X-PAYROLL-032-T021 | `T021 [US2] Enforce reciprocal exclusion in src/lib/commissions/statements/{pay,read}.ts and s` |
| [032:T022](../../../../../../specs/032-salon-payroll/tasks.md#L54) | open | I | X-PAYROLL-032-T021 | `T022 [US2] Show allocation in src/components/commissions/{SalonStatementDetailScreen,StatementS` |
| [032:T023](../../../../../../specs/032-salon-payroll/tasks.md#L64) | open | I | X-PAYROLL-032-T023 | `T023 [P] [US3] Red locked autoPostSales validation before postIfEnabled, absent/null/non-boo` |
| [032:T024](../../../../../../specs/032-salon-payroll/tasks.md#L65) | open | I | X-PAYROLL-032-T023 | `T024 [P] [US3] Red individual and bulk lifecycle, changed inputs, protected employees, instalmen` |
| [032:T025](../../../../../../specs/032-salon-payroll/tasks.md#L66) | open | I | X-PAYROLL-032-T023 | `T025 [P] [US3] Red competing submissions, cancellation, advance and attendance writes in src/li` |
| [032:T026](../../../../../../specs/032-salon-payroll/tasks.md#L67) | open | I | X-PAYROLL-032-T023 | `T026 [US3] Implement recovery and reversal in src/lib/payroll/recovery.ts and guard src/app/a` |
| [032:T027](../../../../../../specs/032-salon-payroll/tasks.md#L68) | open | I | X-PAYROLL-032-T027 | `T027 [US3] Build exact posting and reversal in src/lib/accounting/salon-payroll.ts per [data-m` |
| [032:T028](../../../../../../specs/032-salon-payroll/tasks.md#L69) | open | I | X-PAYROLL-032-T027 | `T028 [US3] Compose guarded recomputation, submission and cancellation in src/lib/payroll/proces` |
| [032:T029](../../../../../../specs/032-salon-payroll/tasks.md#L70) | open | I | X-PAYROLL-032-T027 | `T029 [US3] Delegate individual actions in src/app/api/salary-slips/[id]/{submit,cancel}/route.t` |
| [032:T030](../../../../../../specs/032-salon-payroll/tasks.md#L78) | open | I | X-PAYROLL-032-T030 | `T030 [P] [US4] Red Q3 acceptance, invalid combinations, assignment and bulk reapplication in sr` |
| [032:T031](../../../../../../specs/032-salon-payroll/tasks.md#L79) | open | I | X-PAYROLL-032-T030 | `T031 [P] [US4] Red exact boundaries, missing versus zero, frozen basis, override, pool zone, rev` |
| [032:T032](../../../../../../specs/032-salon-payroll/tasks.md#L80) | open | I | X-PAYROLL-032-T030 | `T032 [P] [US4] Red concurrent first use versus salary change in src/lib/commissions/__tests__/s` |
| [032:T033](../../../../../../specs/032-salon-payroll/tasks.md#L81) | open | I | X-PAYROLL-032-T030 | `T033 [P] [US4] Red editor round-trip and privacy in src/components/commissions/__tests__/{plan-` |
| [032:T034](../../../../../../specs/032-salon-payroll/tasks.md#L82) | open | I | X-PAYROLL-032-T034 | `T034 [US4] Implement locked basis and exact resolver in src/lib/commissions/posting.ts using ` |
| [032:T035](../../../../../../specs/032-salon-payroll/tasks.md#L83) | open | I | X-PAYROLL-032-T034 | `T035 [US4] Unlock src/lib/commissions/rules.ts, verify src/lib/validation/schemas/commissions` |
| [032:T036](../../../../../../specs/032-salon-payroll/tasks.md#L91) | open | I | PAYROLL-032-T036 | `T036 [P] [US5] Red own-only lists, foreign IDs, revoked grants, status, headers and multi-page b` |
| [032:T037](../../../../../../specs/032-salon-payroll/tasks.md#L92) | open | I | PAYROLL-032-T036 | `T037 [P] [US5] Red translated breakdown, PDF actions, long names and error recovery in src/comp` |
| [032:T038](../../../../../../specs/032-salon-payroll/tasks.md#L93) | open | I | PAYROLL-032-T036 | `T038 [US5] Prove local font availability, licensing, Arabic shaping, embedding and deployment pa` |
| [032:T039](../../../../../../specs/032-salon-payroll/tasks.md#L94) | open | I | PAYROLL-032-T036 | `T039 [US5] Align src/app/api/my/salary-slips/route.ts and src/app/api/my/salary-slips/[id]/ro` |
| [032:T040](../../../../../../specs/032-salon-payroll/tasks.md#L100) | open | P | X-PAYROLL-032-T040 | `T040 Verify specs/032-salon-payroll/quickstart.md including both tenant deletion paths, races,` |
| [032:T041](../../../../../../specs/032-salon-payroll/tasks.md#L101) | open | P | X-PAYROLL-032-T040 | `T041 Verify drizzle/meta/_journal.json, clean generation and all four constitution gates. Reco` |
| [033:T034](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L116) | checked | I | X-SALQA-033-T034 | `T034 [US2] [HOLD] [GATED: OQ-02] [GATED: OQ-03] 032 T003 complete synthetic scale, 51 identities` |
| [033:T035](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L117) | checked | I | X-SALQA-033-T034 | `T035 [P] [US2] [HOLD] [GATED: OQ-02] [GATED: OQ-03] 032 T004 restore migration, tenant, composit` |
| [033:T036](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L118) | checked | I | X-SALQA-033-T034 | `T036 [P] [US2] [HOLD] [GATED: OQ-02] [GATED: OQ-03] 032 T005 capture all four exclusion failures` |
| [033:T037](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L119) | checked | I | X-SALQA-033-T034 | `T037 [US2] [HOLD] [GATED: OQ-02] [GATED: OQ-03] [GATED: OQ-05] 032 T006 integrate src/lib/db/sc` |
| [033:T038](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L120) | checked | I | X-SALQA-033-T038 | `T038 [US2] [HOLD] [GATED: OQ-02] [GATED: OQ-03] [GATED: OQ-05] 032 T007 verify src/__tests__/te` |
| [033:T039](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L121) | checked | I | X-SALQA-033-T038 | `T039 [US2] [HOLD] [GATED: OQ-02] [GATED: OQ-03] 032 T008 test and complete fresh actor, lock ord` |
| [033:T040](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L122) | checked | I | X-SALQA-033-T038 | `T040 [US2] [HOLD] [GATED: OQ-02] [GATED: OQ-03] 032 T015 foundation portion, remove swallowed fa` |
| [033:T041](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L123) | checked | I | X-SALQA-033-T038 | `T041 [US2] [HOLD] [GATED: OQ-02] [GATED: OQ-03] [GATED: OQ-01] 032 T008 prove all five supervise` |
| [033:T042](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L124) | checked | I | X-SALQA-033-T042 | `T042 [P] [US2] [HOLD] [GATED: OQ-02] [GATED: OQ-03] 032 T009 reconcile src/lib/payroll/__tests_` |
| [033:T043](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L125) | checked | I | X-SALQA-033-T042 | `T043 [P] [US2] [HOLD] [GATED: OQ-02] [GATED: OQ-03] 032 T010 reconcile src/lib/payroll/__tests_` |
| [033:T044](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L126) | checked | I | X-SALQA-033-T042 | `T044 [P] [US2] [HOLD] [GATED: OQ-02] [GATED: OQ-03] 032 T011 cover roster, duplicate, input, ind` |
| [033:T045](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L127) | checked | I | X-SALQA-033-T042 | `T045 [P] [US2] [HOLD] [GATED: OQ-02] [GATED: OQ-03] 032 T012 exercise confirmations, unavailable` |
| [033:T046](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L128) | checked | I | X-SALQA-033-T046 | `T046 [US2] [HOLD] [GATED: OQ-02] [GATED: OQ-03] 032 T013 implement full preview and locked repla` |
| [033:T047](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L129) | checked | I | X-SALQA-033-T046 | `T047 [US2] [HOLD] [GATED: OQ-02] [GATED: OQ-03] 032 T014 implement calculateMonthlyPayroll and e` |
| [033:T048](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L130) | checked | I | X-SALQA-033-T046 | `T048 [US2] [HOLD] [GATED: OQ-02] [GATED: OQ-03] 032 T015 finish src/lib/payroll/draft.ts, src` |
| [033:T049](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L131) | checked | I | X-SALQA-033-T046 | `T049 [US2] [HOLD] [GATED: OQ-02] [GATED: OQ-03] 032 T016 wire src/app/(dashboard)/hr/payroll-ru` |
| [033:T050](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L132) | checked | I | X-SALQA-033-T050 | `T050 [US2] [HOLD] [GATED: OQ-02] [GATED: OQ-03] 032 T016 expose protected details in src/app/ap` |
| [033:T051](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L133) | checked | I | X-SALQA-033-T050 | `T051 [P] [US2] [HOLD] [GATED: OQ-02] [GATED: OQ-03] 032 T017, 032 T018, 032 T019 test allocation` |
| [033:T052](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L134) | checked | I | X-SALQA-033-T050 | `T052 [US2] [HOLD] [GATED: OQ-02] [GATED: OQ-03] 032 T020 integrate D3 selection at draft and sub` |
| [033:T053](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L135) | checked | I | X-SALQA-033-T050 | `T053 [US2] [HOLD] [GATED: OQ-02] [GATED: OQ-03] 032 T021, 032 T022 guard src/app/api/salon-stat` |
| [033:T054](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L136) | checked | I | X-SALQA-033-T054 | `T054 [P] [US2] [HOLD] [GATED: OQ-02] [GATED: OQ-03] 032 T023 test D4 failures, OFF, ON zero, non` |
| [033:T055](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L137) | checked | I | X-SALQA-033-T054 | `T055 [P] [US2] [HOLD] [GATED: OQ-02] [GATED: OQ-03] 032 T024, 032 T025 test lifecycle, instalmen` |
| [033:T056](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L138) | checked | I | X-SALQA-033-T054 | `T056 [US2] [HOLD] [GATED: OQ-02] [GATED: OQ-03] 032 T026 implement recovery, reversal and cancel` |
| [033:T057](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L139) | checked | I | X-SALQA-033-T054 | `T057 [US2] [HOLD] [GATED: OQ-02] [GATED: OQ-03] 032 T027 implement strict D4 validation before p` |
| [033:T058](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L140) | checked | I | X-SALQA-033-T058 | `T058 [US2] [HOLD] [GATED: OQ-02] [GATED: OQ-03] 032 T028 compose revalidation, allocation, recov` |
| [033:T059](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L141) | checked | I | X-SALQA-033-T058 | `T059 [US2] [HOLD] [GATED: OQ-02] [GATED: OQ-03] 032 T029 route single-member operations through ` |
| [033:T060](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L142) | checked | I | X-SALQA-033-T058 | `T060 [P] [US2] [HOLD] [GATED: OQ-02] [GATED: OQ-03] 032 T030, 032 T031 test Q3 plan validation a` |
| [033:T061](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L143) | checked | I | X-SALQA-033-T058 | `T061 [P] [US2] [HOLD] [GATED: OQ-02] [GATED: OQ-03] 032 T032, 032 T033 prepare competing salary ` |
| [033:T062](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L144) | checked | I | X-SALQA-033-T062 | `T062 [US2] [HOLD] [GATED: OQ-02] [GATED: OQ-03] 032 T034 implement locked resolution in src/lib` |
| [033:T063](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L145) | checked | I | X-SALQA-033-T062 | `T063 [US2] [HOLD] [GATED: OQ-02] [GATED: OQ-03] 032 T035 enable only approved Q3 in src/lib/com` |
| [033:T064](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L146) | checked | I | X-SALQA-033-T062 | `T064 [P] [US2] [HOLD] [GATED: OQ-02] [GATED: OQ-03] 032 T036, 032 T037 test own and HR boundarie` |
| [033:T065](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L147) | checked | I | X-SALQA-033-T062 | `T065 [US2] [HOLD] [GATED: OQ-02] [GATED: OQ-03] [GATED: OQ-07] 032 T038 implement the PDF proof ` |
| [033:T066](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L148) | checked | I | X-SALQA-033-T066 | `T066 [US2] [HOLD] [GATED: OQ-02] [GATED: OQ-03] [GATED: OQ-07] 032 T039 align src/app/api/my/sa` |
| [033:T067](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L149) | checked | I | X-SALQA-033-T066 | `T067 [US2] [HOLD] [GATED: OQ-02] [GATED: OQ-03] [GATED: OQ-07] 032 T039 replace print actions on` |
| [033:T068](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L150) | checked | P | X-SALQA-033-T068 | `T068 [US2] [HOLD] [GATED: OQ-02] [GATED: OQ-03] [GATED: OQ-01] [GATED: OQ-05] [GATED: OQ-07] 032` |
| [033:T069](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L151) | open | P | S-SALQA-033-T069 | `T069 [US2] [HOLD] [GATED: OQ-02] [GATED: OQ-03] [GATED: OQ-01] [GATED: OQ-05] [GATED: OQ-07] 032` |

## Primary unit IDs

`X-PAYROLL-032-T001`, `X-PAYROLL-032-T003`, `X-PAYROLL-032-T004`, `X-PAYROLL-032-T008`, `X-PAYROLL-032-T009`, `X-PAYROLL-032-T013`, `X-PAYROLL-032-T017`, `X-PAYROLL-032-T021`, `X-PAYROLL-032-T023`, `X-PAYROLL-032-T027`, `X-PAYROLL-032-T030`, `X-PAYROLL-032-T034`, `PAYROLL-032-T036`, `X-PAYROLL-032-T040`, `X-SALQA-033-T034`, `X-SALQA-033-T038`, `X-SALQA-033-T042`, `X-SALQA-033-T046`, `X-SALQA-033-T050`, `X-SALQA-033-T054`, `X-SALQA-033-T058`, `X-SALQA-033-T062`, `X-SALQA-033-T066`, `X-SALQA-033-T068`, `REQ-PAYROLL-032-FR-001`, `REQ-PAYROLL-032-FR-007`, `REQ-PAYROLL-032-FR-013`, `REQ-PAYROLL-032-SC-005`, `S-SALQA-033-T069`
