# SAL-P13-VIEW · TASKS

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

Validate the actual closure build, browser diagnostics, target sizes, localization and role revocation.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

Verify role revocation, navigation, accessibility and keyboard focus. Inspect asynchronous act warnings before inferring defects.

No P/U/B primary rows. Use the live defect and acceptance evidence even where all rows have an I signal.

[Open work by phase](../../SALON-TASKS.md). P, U and B signal partial, unresolved and blocked registry evidence respectively. They do not determine the number of code changes needed.

## SAL-P13-VIEW · UI, authorization, performance, localization and accessibility

P2 · Medium · Agent 2 / T2 · PARTIAL · SALQA ATT · existing implementation verification

Sources `033:T085`, `033:T093`, `013:FR-046`. Start at `src/app/c/[slug]/service-appointments/page.tsx`. Dependencies — 01–12 affected pages, production build. Review, tests, proof and exit requirements are linked above. See the [candidate ledger](../../SALON-STATUS.md#2026-12-28-separate-candidates). No independent phase acceptance.

### A. Previously implemented and verified

Navigation suite 245 and access 45 at 572c28de. No current device acceptance.

### B. Previously implemented but needs regression

Measure each affected target, tab order, focus trap and error live region. Capture AR and EN layout, console, network and bundle delta.

### C. Previously implemented but not sufficiently tested

Revoke permission mid-session, retry without sensitive data and reject stale submissions. Verify no overflow at small widths.

### D. Confirmed defects

No additional defect confirmed beyond the central register.

### E. Suspected defects

Investigate only where the negative scenario above fails. Reproduce before classifying.

### F. Partial implementation

clock09leave10ui13 covers navigation and component cases. Browser layouts, measured timing and device checks remain open.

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
| [033:T080](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L176) | checked | I | X-SALQA-033-T078 | `T080 [P] [US4] Capture missing-plan guidance failure in src/lib/pos/__tests__/sale-refusal.test` |
| [033:T081](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L177) | checked | I | X-SALQA-033-T078 | `T081 [P] [US4] Reproduce same-editor 409, concurrent change and late callback in src/app/c/[slu` |
| [033:T082](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L178) | checked | I | X-SALQA-033-T082 | `T082 [P] [US4] Test branch guidance, share totals before blur and Arabic selection direction in ` |
| [033:T083](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L179) | checked | I | X-SALQA-033-T082 | `T083 [P] [US4] Exercise reference correction, setup failures, labels, local time and denied acti` |
| [033:T084](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L180) | checked | I | X-SALQA-033-T082 | `T084 [P] [US4] Cover seven-day start boundary, reversed dates and notice duplication in src/lib` |
| [033:T085](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L181) | checked | I | X-SALQA-033-T082 | `T085 [US4] Implement remedies, sizes, precise replace/delete wording and accessible input in sr` |
| [033:T086](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L182) | checked | I | X-SALQA-033-T086 | `T086 [US4] Verify expiry language across src/app/api/account/notifications/route.ts and src/c` |
| [033:T087](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L183) | checked | I | X-SALQA-033-T086 | `T087 [US4] Map plan refusal in src/lib/pos/sale-refusal.ts and messages/ar/posCheckout.json ` |
| [033:T088](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L184) | checked | I | X-SALQA-033-T086 | `T088 [US4] Validate the editor version in src/lib/validation/schemas/users.ts and propagate th` |
| [033:T089](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L185) | checked | I | X-SALQA-033-T086 | `T089 [US4] Profile src/app/c/[slug]/settings/staff/UserScopeSection.tsx, src/app/api/users/[i` |
| [033:T090](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L186) | checked | I | X-SALQA-033-T090 | `T090 [US4] Add translated eligibility help and live share validation in src/components/pos/Perf` |
| [033:T091](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L187) | checked | I | X-SALQA-033-T090 | `T091 [US4] Coordinate the US2 writer, then fix reference state, accounting setup guidance, actor` |
| [033:T092](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L188) | checked | I | X-SALQA-033-T090 | `T092 [US4] Format cutoff in src/components/commissions/StatementApproval.tsx and hide unavaila` |
| [033:T093](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L189) | checked | I | X-SALQA-033-T090 | `T093 [US4] Align Arabic plurals and reversed-date feedback in messages/ar/staff.json, src/com` |
| [033:T094](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L190) | checked | I | X-SALQA-033-T094 | `T094 [US4] Align preview and submit in src/lib/leave/calendar.ts and src/lib/leave/requests.t` |
| [033:T095](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L191) | checked | I | X-SALQA-033-T094 | `T095 [US4] [HOLD] [GATED: OQ-01] Run 010 AC20 in src/lib/staff-documents/__tests__/concurrency.` |
| [033:T096](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L192) | checked | I | X-SALQA-033-T094 | `T096 [US4] [HOLD] [GATED: OQ-01] [GATED: OQ-11] Walk the 15 outstanding checks and separate 010 ` |
| [033:T097](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L193) | checked | I | X-SALQA-033-T094 | `T097 [US4] Complete global account notices, branch transfer, published shifts and every remainin` |
| [033:T098](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L194) | checked | I | X-SALQA-033-T098 | `T098 [US4] Wire check:attendance-bundle in package.json to scripts/check-attendance-bundle.` |
| [033:T099](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L195) | checked | I | X-SALQA-033-T098 | `T099 [US4] Implement the structured timing evidence collector and template in src/lib/attendanc` |
| [033:T102](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L198) | checked | I | X-SALQA-033-T101 | `T102 [US4] [HOLD] [GATED: OQ-08] Obtain read-only Ops evidence of effective production role/sess` |
| [033:T103](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L199) | checked | I | X-SALQA-033-T101 | `T103 [US4] [HOLD] [GATED: OQ-08] For create/change in src/lib/appointments/booking/http.ts, ke` |

## Primary unit IDs

`X-SALQA-033-T082`, `X-SALQA-033-T086`, `X-SALQA-033-T090`, `X-SALQA-033-T094`, `X-SALQA-033-T098`
