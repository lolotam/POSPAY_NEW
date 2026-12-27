# Payroll Corrections — Heavy Spec, Bounded Contract, Acceptance Matrix and Rollback (F1/F4/F5)

**Spec file**: `specs/033-salon-phase4-e2e-closure/payroll-corrections.md` (NEW file; this document only — v2, adjudicated)
**Status**: Adjudicated — Heavy Stage-2 cross-family debate complete; PM disposition recorded in §9. Implementation remains gated on the Heavy gates of [docs/delivery-pipeline.md](../../docs/delivery-pipeline.md) (independent test author, dual independent cross-family `--read-only` review). **No behavior change is authorized by this document itself.**
**Created**: 2026-12-27 (v1). **Adjudicated**: 2026-12-27 (v2).
**Tier**: Heavy (money, payroll totals, GL reversal semantics — risk overrides size).
**Author**: Implementation sub-agent (spec only; no code, no tests written, nothing staged or committed).

## 0. Evidence base, debate record and scope validation

- v1 findings were verified against exact local main `40151a891df297bffb855e19eb7674dbdd5b53e3`; the v1 text was committed as `26152cb32` ("docs(033): specify salary slip reconciliation and atomic advance reversal tests"). The working tree of branch `T3-CODE/b402844d` is at `26152cb32` with a clean tree.
- **Stage-2 adversarial review (read-only, `git show`/`git grep` only)**: primary **DeepSeek**, challenger **Gemini**, adjudicated by the PM on 2026-12-27. Every load-bearing debate claim used in this revision has been independently re-verified by this author against the current reference commit **`8ae43a3eb`** (see §10). Claims that could not be re-verified are marked as such.
- **Unverifiable-in-repo context**: JOB #85 (PM-reported) has no in-repo reference at any inspected commit; not relied upon.
- Retrospective fix referenced throughout: `67ae67422eb67cf01790d7ad1ee7c8e7f2c08907` ("fix(salon-payroll): exclude doNotIncludeInTotal non-employer components from payslip view and PDF").

## 1. Scope

| ID | Finding | Surface |
|---|---|---|
| **F1** | HR salary-slip detail shows earning rows excluded from the stored totals (`doNotIncludeInTotal` informational rows) and lists employer-payable earnings in two tables at once, so visible rows do not reconcile with the stored `grossPay` / `totalDeductions` footers. | `src/app/c/[slug]/hr/salary-slips/[id]/page.tsx:327-329` @ `8ae43a3eb` |
| **F4** | HR salary-slip detail never renders the salon adjustments `absenceReduction` / `unpaidReduction` / `overtimePay`, although the slip's `evidence` — which carries them and survives viewer redaction — is already supplied to the page. The employee view and the PDF render them (post `67ae67422`). | same page |
| **F5** | `POST /api/employee-advances/[id]/cancel` swallows `reverseGLEntries` failures (`src/app/api/employee-advances/[id]/cancel/route.ts:88-94` @ `8ae43a3eb`), so an application error such as a closed fiscal year commits `status='cancelled'` **without** the GL reversal. | same route |

F1/F4 are display-correctness defects (stored net pay is correct; the HR detail view contradicts it). F5 is a ledger-integrity defect (write path).

## 2. Non-goals

- No change to any API request/response shape, no new endpoint, no schema change, no migration, no backfill, no mutation of historical rows. No change to server projection, sanitization or access (`redactSlipEvidenceForViewer` and both read paths stay as they are — Q-6 confirmed).
- No change to the calculation engine (`src/lib/payroll/compute-salary-slip.ts`, `src/lib/payroll/draft.ts`).
- `src/lib/accounting/gl-refusal.ts` is **not** touched: `glRefusal()` is contractually a 400-only mapper (module doc at `gl-refusal.ts:10`; all three mapped classes answer 400). The closed-year 409 is mapped **route-locally** in the advance-cancel route only (§4.3).
- `src/app/api/employee-advances/[id]/disburse/route.ts` is **not** touched: its posting gate is only `settings?.defaultEmployeeAdvanceAccountId && settings?.defaultCashAccountId` (`:70-71`); adding an `autoPost*` gate is out of scope.
- `reverseGLEntries`' signature and general behavior are **not** changed (§4.3 no-op contract; Q-4).
- Sibling swallowed-reversal sites are **deferred to tracked issues** (Q-2): legacy slip cancel → [issue #526](https://github.com/lolotam/POSPAY_NEW/issues/526); POS shift closing → [issue #527](https://github.com/lolotam/POSPAY_NEW/issues/527). The legacy-site swallow (`src/app/api/salary-slips/[id]/cancel/route.ts:78-83` inside `runLegacyCancelSalarySlipInTx:37`) affects the **legacy non-salon path only**; salon slips already fail closed via `cancelSalonSalarySlipInTx` (`src/lib/payroll/process.ts:1085`). POS closing (`src/app/api/pos-closing-entries/[id]/route.ts:249-252`) is a different domain (shift closings).

## 3. Verified findings and evidence (re-validated at `8ae43a3eb` unless noted)

### 3.1 F1 — HR detail row selection contradicts the stored totals

```ts
// src/app/c/[slug]/hr/salary-slips/[id]/page.tsx:327-329 @ 8ae43a3eb
const earnings = slip.components.filter((c) => c.componentType === 'earning')
const deductions = slip.components.filter((c) => c.componentType === 'deduction' && !c.isPayableByEmployer)
const employerContributions = slip.components.filter((c) => c.isPayableByEmployer)
```

- The earnings filter has **no** `doNotIncludeInTotal` and **no** `isPayableByEmployer` exclusion: informational earning rows appear while the footer shows `slip.grossPay` (which excludes them), and an employer-payable *earning* row appears in both the earnings table and the employer-contributions table. The deductions filter lacks `!c.doNotIncludeInTotal`.
- Employee view and PDF already use the correct semantics since `67ae67422`: both filters additionally require `!isPayableByEmployer && !doNotIncludeInTotal`; employer contributions = `isPayableByEmployer` regardless of type (at baseline `8ae43a3eb`, `selectPayslipTableComponents` in `src/lib/payroll/pdf.ts:329`, used at `:912`).
- Display gates (unchanged by this spec): HR page keeps `Number(slip.commissionAmount) > 0` (`:540`) and `Number(slip.advanceDeduction) > 0` (`:594`); the employee page uses `> 0` for commission and `!== 0` for advance/adjustment rows (`src/app/c/[slug]/my/salary-slips/[id]/page.tsx:109-112,241,306`).

### 3.2 F4 — HR detail drops the adjustments block

- The HR API returns `evidence: redactSlipEvidenceForViewer(slip.evidence, canProcess)` and no adjustments object. `redactSlipEvidenceForViewer` (`src/lib/payroll/draft.ts:1816-1821`) deletes only `['facts', 'unresolvedFacts', 'confirmableAbsenceIds', 'reviewFlags', 'confirmations']` (`:1805`); the three numeric keys are written into evidence at `draft.ts:617-619` and therefore reach every `viewPayroll` caller today.
- Viewer visibility is already the shipped policy end to end: the HR PDF route (`src/app/api/salary-slips/[id]/pdf/route.ts`) checks `viewPayroll` (not `processPayroll`) and renders the same three values for viewers via `loadPayslipProjectionById`. Sole confirmed difference: `draft` slips answer `409 SALARY_SLIP_NOT_SUBMITTED` on the PDF path while the detail API already returns the keys in redacted evidence — displaying them on the HR page therefore widens nothing (Q-6 confirmed, no redaction or access change).
- Frozen derivation semantics (`frozenDecimal` in `src/lib/payroll/payslip.ts`): plain record, string matching `/^-?\d+(?:\.\d+)?$/`, fallback `'0.000'`. Employee page shows each adjustment row only when `Number(x) !== 0` and the block only when any of the three is non-zero (`my/salary-slips/[id]/page.tsx:109-112`); the PDF renders the same three labeled values (`pdf.ts` labels en/`ar` near `:143-145` / `:173-175`, values `:732-734`).

### 3.3 F5 — swallowed reversal failure commits `cancelled` without reversal

- `reverseGLEntries` (`src/lib/accounting/gl.ts:775`) delegates to `createGLEntries` (`:493`), which throws a **plain** `new Error('Cannot post to closed fiscal year "…". Reopen the fiscal year first.')` on a closed year (`gl.ts:589`); the exact writer `createExactGLEntries` (`:1149`) throws the plain `'The fiscal year … is closed'` under its `FOR SHARE` check (`gl.ts:1215`). Neither is typed, unlike the existing typed precedents `GLAccountInvalidError` (`gl.ts:201-202`, `code='GL_ACCOUNT_INVALID'`) and `GLFiscalYearNotFoundError` (`gl.ts:224-225`, `code='GL_FISCAL_YEAR_NOT_FOUND'`).
- Because the route catches and logs (`:88-94`), execution continues to the `UPDATE … status='cancelled'`, which **commits**: the ledger keeps the disbursement voucher (`voucherType: 'employee_advance'`, posted by the disburse route at `:97`) while the advance reports cancelled. No automatic recovery path exists.
- Production caller inventory for the exact writer (verified at `8ae43a3eb`): production callers of `createExactGLEntries` include `src/lib/accounting/commission-statement.ts:344`, `src/lib/appointments/deposits/credit.ts:71`, `src/lib/appointments/deposits/posting.ts:173,187` and `src/lib/accounting/salon-payroll.ts` (posting at `:601`, reversal at `:966`). The reversal caller pre-classifies failures by regex `/\bclosed\b|\boutside the fiscal year\b/i` on the message (`:978`) into `ACCOUNTING_PERIOD_CLOSED` (409, `:979`; convention also in `staff.json:1502` en/ar). **Message-text preservation is therefore load-bearing**: introducing a typed class while keeping both messages verbatim keeps this regex mapping and every other caller behaviorally unchanged.

### 3.4 `reverseGLEntries` caller audit (every caller; re-checked at `8ae43a3eb`)

| Caller | Behavior on reversal failure | Verdict |
|---|---|---|
| `src/app/api/accounting/journal-entries/[id]/cancel/route.ts` | No catch — throws → rollback | Fail-closed ✅ |
| `src/app/api/accounting/payment-entries/[id]/cancel/route.ts` | No catch; explicit comment: refusal thrown so a reversal cannot commit alone | Fail-closed ✅ |
| `src/app/api/payroll-runs/[id]/cancel/route.ts` | No catch; "The reversal is not swallowed … cancels nothing" | Fail-closed ✅ — **in-repo template for F5** |
| `src/app/api/work-orders/[id]/route.ts` | No catch (`work_order_part`, `work_order_invoice`) | Fail-closed ✅ |
| `src/lib/accounting/auto-post.ts` (thin wrapper, `voidDate` passthrough) | Propagates to its callers | Neutral |
| `src/app/api/employee-advances/[id]/cancel/route.ts:88-94` | `try/catch → logError`, then commits `cancelled` | **Defect (F5)** |
| `src/app/api/salary-slips/[id]/cancel/route.ts:78-83` (`runLegacyCancelSalarySlipInTx`, legacy non-salon path only; salon path fail-closed via `cancelSalonSalarySlipInTx`) | `try/catch → logError`, then commits `cancelled` | Same defect class — **deferred, issue #526** |
| `src/app/api/pos-closing-entries/[id]/route.ts:249-252` (POS shift closings) | `try/catch → logError`, then continues | Same defect class — **deferred, issue #527** |

### 3.5 Reconciliation boundary conditions (v1 §4.4 corrected — the blanket identity was wrong)

The v1 identity (`Σ shown earnings + commission − absence − unpaid + overtime = grossPay`) holds **only for salon slips whose employee profile has a salary structure** (`salaryStructureId !== null`). Verified exceptions, which the contract in §4.5 and the test matrix in §6 must respect:

1. **Structure-less salon slips**: `draft.ts` synthesizes a `BASIC` component input from the profile row only for calculation ("A profile without a structure synthesizes its Basic from the profile row", `draft.ts:~410-418`), while stored slip rows are built from `structureRows` only (`:558-571`) → `slip.components == []` while `grossPay` includes `baseSalary`. All three surfaces (HR, my, PDF) show zero component rows, so **parity HR == my == PDF still holds**; the arithmetic identity does not. Acceptance for this class is parity of displayed output, not row-sum arithmetic. No new row may be invented.
2. **Legacy non-salon slips** (`evidence === null`): the legacy engine (`computeSalarySlip` in `src/lib/payroll/compute-salary-slip.ts`) adds employer-flagged amounts to the totals — earnings carry `totalEmployerContributions += amount` while the amount still enters gross, and the deduction loop subtracts on `if (!comp.doNotIncludeInTotal)` alone (approx. `:239-241` and `:277-279` @ `8ae43a3eb`). After C1, the HR tables exclude employer-flagged rows, so for such historical slips a row-sum ≠ stored totals deviation can appear in the rare employer-flagged case. This is an accepted historical deviation of stored data: documented by a test, never "fixed" (no historical mutation).
3. **Evidence internals are not parity inputs**: `evidence.lines` (all computed lines incl. excluded/employer/synthetic BASIC), `evidence.componentInputs` (pre-evaluation inputs) and `evidence.commissions` (`totalPayable` / `totalApprovedDue` / `totalDifference` / `excluded` — only `totalPayable` equals `slip.commissionAmount`) are engine evidence. Only the three adjustment keys are ever read. They must never be summed into an expected-total assertion.
4. **`advanceRemainingBalance`** (informational row inside the deductions table of my/PDF, read from `advance_recovery_records.balance_after`) is **not returned** by `GET /api/salary-slips/[id]` (verified absent) — it is out of HR-parity scope; changing the API is out of scope.

## 4. Bounded corrections (adjudicated; nothing implemented)

### 4.1 C1 — shared, client-safe payslip table selection (F1)

- New pure module `src/lib/payroll/payslip-selection.ts` (no `'server-only'` — both `pdf.ts:1` and `payslip.ts:1` open with it and cannot be imported by the `'use client'` HR page; no React).
- `selectPayslipTableComponents` moves there **as a generic** so both projections fit: `selectPayslipTableComponents<T extends PayslipTableComponent>(components: readonly T[])` with a minimal structural constraint (`componentType`, `doNotIncludeInTotal`, `isPayableByEmployer`). `SlipComponent` on the HR page carries extra fields (`id`, `formulaUsed`) that `PayslipComponentProjection` lacks — the generic keeps one predicate for all three consumers.
- `pdf.ts` imports from the new module and keeps its existing export for the expanded PGlite suite; `payslip.ts` imports the shared helpers too (single source — §4.2); the employee and HR pages consume it. Filter semantics are exactly `67ae67422`'s: earnings/deductions require `componentType && !isPayableByEmployer && !doNotIncludeInTotal`; employer contributions = `isPayableByEmployer` regardless of type.
- Result on HR: informational rows leave both tables; employer-payable rows appear exactly once; displayed rows reconcile with the stored footers **within the §4.5 boundary conditions**. No totals field or API field changes.

### 4.2 C2 — adjustments block on the HR detail (F4), derived client-side from supplied evidence

- Add to `src/lib/payroll/payslip-selection.ts`: `readSlipAdjustments(evidence: unknown): { absenceReduction: string; unpaidReduction: string; overtimePay: string }` replicating `frozenDecimal` exactly (plain record; string `/^-?\d+(?:\.\d+)?$/`; else `'0.000'`). `payslip.ts` imports it and uses it in `buildMySalarySlipDetail` so the frozen projection and the HR page can never drift apart.
- **Visibility rule (v1 gate corrected)**: no `isSalonSlip` gate. The HR page derives `const adjustments = readSlipAdjustments(slip.evidence)` and shows a row only when `Number(x) !== 0`, the block only when any of the three is non-zero — identical to the employee page. For legacy slips (`evidence == null`) and all-zero evidence the block disappears automatically; a salon slip with valid evidence renders even if some other salon marker is absent. This is exactly how `my/salary-slips/[id]/page.tsx:109-112` and `pdf.ts:730-736` behave.
- Rendering: same read-only `dl` block layout as the employee page; values through `displayMoney` + `<bdi dir="ltr">`. i18n: **reuse existing keys** `mySalarySlipDetail.absenceReduction` / `.unpaidReduction` / `.overtimePay` (present in `messages/en/staff.json:989-991` with ar mirrors) — zero new strings (Q-3). COMM/ADV display gates on HR stay `> 0` as today (§3.1).
- No data leakage: the three keys are already in every authorized viewer's response (§3.2); the helper reads nothing else and never widens redaction or access (Q-6: no server projection or access change).

### 4.3 C3 — fail-closed, typed, atomic advance cancellation (F5)

**Writer layer** (`src/lib/accounting/gl.ts` only):

1. Add `export class GLFiscalYearClosedError extends Error { readonly code = 'GL_FISCAL_YEAR_CLOSED' }` with `this.name = 'GLFiscalYearClosedError'` — naming and shape per the existing `GLAccountInvalidError` / `GLFiscalYearNotFoundError` precedents.
2. Throw it from **both** writers with the **current message text preserved verbatim** (load-bearing for the `salon-payroll.ts:978` regex and every other caller):
   - `createGLEntries` (`:589`): `` new GLFiscalYearClosedError(`Cannot post to closed fiscal year "${fy.name}". Reopen the fiscal year first.`) ``
   - `createExactGLEntries` (`:1215`): `new GLFiscalYearClosedError('The fiscal year ' + period.name + ' is closed')`
3. **`glRefusal()` is not extended** (Q-1): it is contractually 400-only (`gl-refusal.ts:10`); changing it would alter sales/payments/instalment routes outside scope. Because the new class `extends Error` and preserves message text, other `createGLEntries` callers (including `auto-post.ts`, opening balances, period closing, advance disbursement, salary-slip submission at `salary-slips/[id]/submit/route.ts:122`, payroll processing at `payroll-runs/[id]/process/route.ts:171`, journal submission at `journal-entries/[id]/submit/route.ts:87`, `payment-entry.ts:228` and `gl.ts:824`) and the `createExactGLEntries` callers listed in §3 (including payroll posting at `:601` and reversal at `:966`, regex-guarded at `:978`) keep their exact behavior.

**Route layer** (`src/app/api/employee-advances/[id]/cancel/route.ts`, route-local mapping):

4. Delete the `try/catch` swallow at `:88-94`. The `reverseGLEntries` call stays inside `withTenantTransaction`, before the `UPDATE`, under the existing lock order (`tenants FOR KEY SHARE` → advance `FOR UPDATE` → `reverseGLEntries`' `tenant_usage` / fiscal-year / account locks — Station 0189; compatible with year closing because the voucher names one fiscal year, so no `planGLReversals` is needed here).
5. Typed errors rethrow out of the transaction callback; **every response is produced only after the transaction has rolled back** (rollback-before-return). The outer catch maps route-locally, after the existing `hierarchyErrorResponse(error)` check:

| Error | Status | Body | Cache header | Logging |
|---|---|---|---|---|
| `GLFiscalYearClosedError` | **409** | `{ error: error.message, code: 'GL_FISCAL_YEAR_CLOSED' }` | `Cache-Control: private, no-store` | Never via the generic 500 `logError`; optional single sanitized entry (no SQL payload) under a dedicated tag for Ops |
| `GLFiscalYearNotFoundError` | **400** | `{ error: error.message, code: 'GL_FISCAL_YEAR_NOT_FOUND' }` | `Cache-Control: private, no-store` | Same rule |
| `GLAccountInvalidError` | **400** | `{ error: error.message, code: 'GL_ACCOUNT_INVALID' }` | `Cache-Control: private, no-store` | Same rule |
| Anything else — SQL/connection/Drizzle errors, constraints, untyped edge cases (e.g. inactive account, posting date outside the year) | **500** | `{ error: 'Failed to cancel employee advance' }` (generic, unchanged) | as today | `logError('api/employee-advances/[id]/cancel', error)` — SQL/infra failures stay separated in monitoring |

   (`GL_FISCAL_YEAR_NOT_FOUND` / `GL_ACCOUNT_INVALID` already exist in `messages/{en,ar}/errors.json:189-190`, `src/lib/errors/catalogue.ts:256,259` and `message-keys.ts:161-162`; `GL_FISCAL_YEAR_CLOSED` is new and intentionally NOT added to `glRefusal`/catalogue in this task — its body carries the server message, consistent with the route's existing non-localized error texts. Bare `FISCAL_YEAR_CLOSED` is rejected: it matches no existing convention.)
6. Existing refusals unchanged, all before any write: 401; 403 (`approveAdvances`, `requireCompanyScreen` branch scope); quota; 404; 400 "cannot be cancelled in current status" (`cancelled`, `fully_recovered`); 409 `ADVANCE_HAS_LIVE_RECOVERIES`. `logAndBroadcast` fires only when `cancelledId !== null`, so a refused cancellation broadcasts nothing.

**No-op contract (legitimate empty reversal; Q-4 — signature unchanged):**

7. Statuses `draft` / `pending_approval` / `approved` skip reversal entirely (never posted).
8. `disbursed` / `partially_recovered` with an **empty reversal list** proceed to cancellation. Verified legitimate reasons this happens today: the disburse route posts GL only when both default accounts are configured (`disburse/route.ts:70-71` — no `autoPost*` gate exists; missing `accounting_settings` row or missing either default account ⇒ `disbursed` with zero GL rows); imported/historical disbursed advances without GL; and already-reversed vouchers where `reverseGLEntries`' double-reversal guard (`Reversal:` remarks / `REV-` prefix) returns `[]`. All are safe no-ops, not errors. The signature (and its 8 caller sites) stay untouched.

**UI callers** (both verified; both already read `data.error`, toast it and suppress success on non-OK):

9. `src/app/c/[slug]/hr/employee-advances/[id]/page.tsx:147` — minimum: keep displaying `err.error` with the existing `advanceDetail.messages.cancelFailed` fallback (Q-5). Optionally, one new translated key for the 409 may be added to `messages/{en,ar}/staff.json` and consumed **on the `[id]` page only** — the legacy `(dashboard)/hr/employee-advances/page.tsx` list page (whose toasts are hardcoded English — pre-existing P3, untouched) is not modified.
10. No other in-repo callers of the cancel endpoint exist.

### 4.4 Invariants (money, rounding, locale)

- No arithmetic is introduced anywhere: every displayed number is a stored slip column, a stored component `amount`, or an evidence decimal string, rendered via `displayMoney` (KWD 3 decimals). The only `Number()` uses are the existing display gates.
- RTL/i18n: reuse the pages' existing `bdi dir="ltr"` / `rtl:-scale-x-100` patterns; the adjustments block is read-only text; any newly interactive element must meet Constitution V targets (≥44 px below 1024 px). Both locales verified.
- Parity rule (bounded): for salon slips **with a salary structure**, HR, employee and PDF must display identical numbers, including the worked example `325.000 − 10.000 − 10.000 + 1.250 = 306.250` (gross `306.250`, deductions `0.000`, net `306.250`). For structure-less salon slips the parity claim is identity of displayed output (zero rows; stored totals), not row arithmetic (§4.5).

### 4.5 Reconciliation contract (replaces v1 §4.4's blanket identity)

For a salon slip with `salaryStructureId !== null`, the corrected HR view must satisfy, to the fils:

```
Σ shown earnings rows + commissionAmount − absenceReduction − unpaidReduction + overtimePay = grossPay
Σ shown deduction rows + advanceDeduction                                                   = totalDeductions
grossPay − totalDeductions                                                                  = netPay
```

outside the §3.5 exceptions, which are contractual limits, not bugs to fix here: structure-less slips (zero rows; parity of displayed output only), legacy slips with employer-flagged rows (accepted stored-data deviation, documented by test), evidence internals (never summed), `advanceRemainingBalance` (not in HR scope).

## 5. Delivery plan (Heavy gates)

| Phase | Content | Independent test author owns | Status |
|---|---|---|---|
| **A** | C1 + C2: `payslip-selection.ts` (generic selector + `readSlipAdjustments`), pdf.ts re-import, `payslip.ts` helper adoption, my/HR page adoption, HR adjustments block (Q-3 key reuse) | §6.1–6.2 cases + light unit tests for the new module | Implemented in the phase A candidate. Heavy checks and staged verification remain required. |
| **B** | C3: `GLFiscalYearClosedError`, swallow removal, route-local 409/400/500 mapping, route/UI tests | §6.3 cases | Same |

- Implementation starts only after the debate disposition (§9) is accepted as final by the PM (done 2026-12-27) and the Heavy gates run: independent test author (distinct model family, separate session), cross-family plan debate record (Stage-2 complete — primary DeepSeek, challenger Gemini), dual independent cross-family `--read-only` review, project checks and real PostgreSQL `18.7` QA gates on the PR. This authoring task ran no checks (no code changed).
- After merge: add a task row to `specs/033-salon-phase4-e2e-closure/tasks.md` referencing this file (PM numbering).

## 6. Independent acceptance and test matrix

### 6.1 F1 — HR row selection (`src/components/payroll/__tests__/Payslip.test.tsx` HR cases + light unit tests for `payslip-selection.ts`)

| # | Given / When / Then | Asserts |
|---|---|---|
| F1-1 | Salon slip, basic earning `325.000` + informational earning `50.000` (`doNotIncludeInTotal`, non-employer) | Info row absent from DOM; footer `grossPay` still `325.000` |
| F1-2 | Employer-payable earning row present | Appears exactly once — Employer Contributions only; not in earnings; `totalEmployerContributions` matches |
| F1-3 | Informational deduction row present | Absent from deductions table; footer `totalDeductions` excludes it |
| F1-4 | Statutory employee deduction (not excluded, not employer) | Rendered with the statutory badge — no regression |
| F1-5 | Structure-ful salon slip, full load (commission, ADV row, adjustments) | §4.5 identities hold to the fils; COMM/ADV rows keep their `> 0` gates |
| F1-6 | Legacy non-salon slip, employer-flagged rows stored by the legacy engine | Tables follow C1 (employer rows only in the employer table); where stored totals included employer amounts, the test **documents** the accepted deviation (§3.5-2) instead of asserting false equality |
| F1-7 | Generic selector unit tests | Same three buckets for both `PayslipComponentProjection` and the HR page's `SlipComponent` shape |

### 6.2 F4 — adjustments block (`Payslip.test.tsx`; redaction-level assertion in the pglite suite)

| # | Given / When / Then | Asserts |
|---|---|---|
| F4-1 | Structure-ful salon slip, evidence `absenceReduction:'10.000'`, `unpaidReduction:'10.000'`, `overtimePay:'1.250'` | HR shows the three rows (`10.000`, `10.000`, `1.250`) and net `306.250` — identical to employee view and PDF for the same slip, `ar` and `en`, `<bdi dir="ltr">` |
| F4-2 | Any adjustment `0.000` | That row hidden; others shown; block hidden when all three are zero (employee-page gating) |
| F4-3 | Viewer-only staff (`canProcess=false`): redacted evidence | Three numeric keys present; review-action keys absent; block renders — no redaction change |
| F4-4 | `evidence: null`, malformed values (`'abc'`, number types) | `readSlipAdjustments` falls back to `'0.000'`; block hidden; no crash |
| F4-5 | **Structure-less salon slip** (`components: []`, `baseSalary: '325.000'`) | HR == my == PDF displayed output (zero rows, stored totals); no invented row; no false arithmetic assertion |
| F4-6 | Parity sweep (structure-ful salon slips) | Field-by-field equality HR == my == PDF; `advanceRemainingBalance` excluded from the HR comparison (not in the API response) |
| F4-7 | Layouts 390/820/1024/1440 px, `ar`/`en` | No overflow; touch targets per Constitution V |

### 6.3 F5 — cancellation semantics (pglite cases in `src/app/api/__tests__/salon-payroll-process.pglite.test.ts` or a dedicated advance-cancel pglite file; concurrency in `src/lib/payroll/__tests__/process.pg.test.ts`)

| # | Given / When / Then | Asserts |
|---|---|---|
| F5-1 | `disbursed` advance, posting fiscal year **closed**; cancel | **409** `GL_FISCAL_YEAR_CLOSED`; advance stays `disbursed`; `cancelledAt` unset; zero new `REV-` rows; no `logAndBroadcast`; transaction rolled back before the response |
| F5-2 | Same advance, year reopened; retry | 200; balanced `REV-` rows created; status `cancelled`; reason stored |
| F5-3 | `disbursed`, fiscal year missing/foreign | **400** `GL_FISCAL_YEAR_NOT_FOUND`; rollback; state unchanged |
| F5-4 | `disbursed`, invalid/foreign account | **400** `GL_ACCOUNT_INVALID`; rollback; state unchanged |
| F5-5 | SQL/untyped failure during `reverseGLEntries` (mock or induced) | **500** generic message; full rollback (advance and `gl_entries` unchanged); logged under `api/employee-advances/[id]/cancel` |
| F5-6 | Legitimate no-ops → 200 cancel: (a) `approved` never disbursed; (b) `disbursed` with no configured default accounts (zero GL rows); (c) already-reversed voucher | No reversal attempted/needed (empty list); no double reversal; status `cancelled` |
| F5-7 | Live payroll recoveries exist | Still 409 `ADVANCE_HAS_LIVE_RECOVERIES` — unchanged |
| F5-8 | Concurrency: `processSalonPayrollRun` vs cancel, both orders; payroll-cancel vs advance-cancel | Existing patterns at `process.pg.test.ts:871-983` and the helper at `:1230` stay green (real `employee_advances FOR UPDATE` serialization); `lock-tenant-usage-for-gl.pg.test.ts` lock-order coverage stays green. (v1 cited `salon-4-6-gl-cancel-deadlock.pg.test.ts` here — wrong: it is a work-order multi-year `planGLReversals` test that never touches advances; reference dropped.) |
| F5-9 | UI `[id]` page: 409/400 typed responses | `err.error` rendered (or the optional localized 409 key); no success toast; legacy list page untouched |
| F5-10 | Writer unit tests | Both `createGLEntries` and `createExactGLEntries` throw `GLFiscalYearClosedError` with the **verbatim** v1 messages; `salon-payroll.ts:978` regex still matches the preserved text |

### 6.4 Regression guards

- `salary-slip-pdf.pglite.test.ts` (incl. the `67ae67422` selection cases) and the employee-page cases of `Payslip.test.tsx` pass unchanged — C1 relocation is behavior-neutral.
- `compute-salary-slip*.test.ts` money suites untouched and green.
- i18n parity of `messages/{en,ar}/staff.json` per existing project checks.

## 7. Rollout

1. Phase A merges first (pure display correctness; aligns HR with the already-shipped employee/PDF behavior).
2. Phase B merges after A verifies in staging; monitoring: the retired tag `api/employee-advances/[id]/cancel/gl-reversal` should go silent; new occurrences appear as 409 `GL_FISCAL_YEAR_CLOSED` (and, if implemented, the optional sanitized Ops tag).
3. Post-merge verification (Arabic owner report per pipeline): re-check the §4.4 worked example on HR, employee and PDF in both locales on staging.

## 8. Rollback and recovery

- **Code rollback**: each phase is an independently revertible commit set; no migrations, no data backfill, no flags → `git revert` restores prior behavior exactly. Reverting Phase B reintroduces the swallow without data consequence beyond what already exists.
- **Data already damaged by F5** (advances committed `cancelled` without reversal while a year was closed — pre-fix instances): this spec mutates no history. Recovery is a separate owner-gated (G8) accounting operation: (1) read-only detection — `cancelled` advances whose `voucherType='employee_advance'` GL rows lack a `Reversal:`/`REV-` counterpart; (2) repair only by accounting decision (reopen year + manual reversal journal, or owner-approved equivalent). Never automatic, never silent.
- **Phase A rollback triggers**: any §4.5 identity failing on structure-ful real slips, or an i18n/RTL regression — revert, re-enter debate.

## 9. Adjudicated dispositions (Q-1–Q-6; replaces v1 §9 open questions)

| Q | Decision (PM, 2026-12-27) | Notes |
|---|---|---|
| Q-1 | `GLFiscalYearClosedError` (`code='GL_FISCAL_YEAR_CLOSED'`) in `gl.ts`, thrown from **both** writers, **both writer messages preserved verbatim**; mapping is **route-local**: 409 `GL_FISCAL_YEAR_CLOSED`; 400 `GL_FISCAL_YEAR_NOT_FOUND`; 400 `GL_ACCOUNT_INVALID`; 500 unexpected incl. SQL — **all rollback before returning**. `glRefusal()` untouched. Bare `FISCAL_YEAR_CLOSED` rejected (no such convention). | `ACCOUNTING_PERIOD_CLOSED` is the fallback only if the owner later opts to unify HR closed-period codes; not the default. |
| Q-2 | Siblings **deferred**: legacy slip cancel → [issue #526](https://github.com/lolotam/POSPAY_NEW/issues/526); POS shift closing → [issue #527](https://github.com/lolotam/POSPAY_NEW/issues/527). | Scope of this task: HR slip detail (F1/F4) and advance cancellation (F5) only. |
| Q-3 | Reuse existing `mySalarySlipDetail.absenceReduction/.unpaidReduction/.overtimePay` keys (en/ar already present). | Zero new strings. |
| Q-4 | `reverseGLEntries` signature/behavior unchanged; `[]` stays a legitimate no-op, including disbursed-without-GL advances (missing default accounts — the disburse route has no `autoPost*` gate) and already-reversed vouchers. | Disburse route untouched. |
| Q-5 | Minimum: pages keep displaying `err.error` with the existing fallback; optional single translated 409 key on the `[id]` page only; legacy `(dashboard)` list page untouched. | |
| Q-6 | Viewer visibility of the three numeric adjustments confirmed — no redaction, projection or access change. | Verified end-to-end incl. the viewer PDF path. |

## 10. Scope re-validation at `8ae43a3eb` (2026-12-27, this author, all via `git show`/`git grep`)

| Fact the contract depends on | Verified |
|---|---|
| HR filters unchanged (`page.tsx:327-329`); COMM/ADV gates `> 0` (`:540`, `:594`) | ✅ |
| Swallow unchanged (`cancel/route.ts:88-94`); legacy/salon split (`runLegacyCancelSalarySlipInTx:37` vs `cancelSalonSalarySlipInTx`, `process.ts:1085`) | ✅ |
| Closed-year throws still plain at `gl.ts:589` / `gl.ts:1215`; typed precedents at `gl.ts:201-202` / `:224-225` | ✅ |
| `glRefusal()` 400-only contract (`gl-refusal.ts:10` and body) | ✅ |
| Redaction keys unchanged (`draft.ts:1805`); numeric keys written (`:617-619`) | ✅ |
| Structure-less slip: synthetic BASIC (`draft.ts:~410-418`), rows from `structureRows` only (`:558-571`) | ✅ |
| Legacy engine totals include employer-flagged amounts (`compute-salary-slip.ts`, `!comp.doNotIncludeInTotal` without employer check) | ✅ |
| Disburse posts GL only with both default accounts (`disburse/route.ts:70-71`, voucher at `:97`); no `autoPost*` gate | ✅ |
| Concurrency suite owns advance-cancel races (`process.pg.test.ts:48,871-983,1230`); lock-order suite covers both writers (`lock-tenant-usage-for-gl.pg.test.ts`) | ✅ |
| `FISCAL_YEAR_CLOSED` bare code absent repo-wide; `GL_ACCOUNT_INVALID` / `GL_FISCAL_YEAR_NOT_FOUND` established (`errors.json:189-190`, `catalogue.ts:256,259`, `message-keys.ts:161-162`); `ACCOUNTING_PERIOD_CLOSED` 409 convention (`salon-payroll.ts:37,563,950,979`, `staff.json:1502`) | ✅ |
| Payroll uses `createExactGLEntries` at `salon-payroll.ts:601` and `:966`. Reversal is regex-guarded at `:978` → message preservation is load-bearing | ✅ |
| At baseline `8ae43a3eb`, `selectPayslipTableComponents` was in `pdf.ts` (`:329`, `:912`). Phase A moves it to `payslip-selection.ts:32` with a PDF re-export and call at `pdf.ts:334,895`; `'server-only'` on `pdf.ts:1` and `payslip.ts:1` | ✅ |
| Employee page gating (`my page:109-112,241,306`); HR API has no `advanceRemainingBalance` | ✅ |
| Issues #526 / #527 | PM-supplied links, recorded verbatim (network access not used in this task) |

## 11. What this revision (v2) changed

- Replaced §9's speculative questions with the adjudicated dispositions and the two tracked issue links.
- Replaced the blanket reconciliation identity with the bounded contract (§4.5) plus §3.5 boundary conditions (structure-less slips, legacy employer-flagged totals, evidence internals, `advanceRemainingBalance`).
- Corrected F4's visibility rule (no `isSalonSlip` gate; `readSlipAdjustments` + non-zero gating), made the selector generic, and made `payslip.ts` import the shared helpers (single source).
- Replaced the speculative `FISCAL_YEAR_CLOSED` code with the convention-conformant bounded mapping (409 `GL_FISCAL_YEAR_CLOSED`, 400 `GL_FISCAL_YEAR_NOT_FOUND`, 400 `GL_ACCOUNT_INVALID`, 500 unexpected incl. SQL; rollback before returning; `glRefusal()` and `disburse` untouched; both writer messages preserved verbatim).
- Fixed the wrong concurrency reference (now `process.pg.test.ts` / `lock-tenant-usage-for-gl.pg.test.ts`).
- Added the `8ae43a3eb` scope re-validation table. Edited this file only; nothing staged or committed; no agents, builds, network or PR actions; `git status` clean apart from this working-tree edit.
