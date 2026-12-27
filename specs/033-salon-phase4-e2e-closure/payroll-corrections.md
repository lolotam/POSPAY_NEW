# Payroll Corrections — Heavy Spec, Plan, Acceptance Matrix and Rollback (F1/F4/F5)

**Spec file**: `specs/033-salon-phase4-e2e-closure/payroll-corrections.md` (NEW, this document only)
**Status**: Draft — prepared for the cross-family Heavy plan debate. **No behavior change is authorized by this document.** Implementation is gated on the debate resolving the open questions in §9 and on the Heavy gates of [docs/delivery-pipeline.md](../../docs/delivery-pipeline.md).
**Created**: 2026-12-27
**Tier**: Heavy (money, payroll totals, GL reversal semantics — risk overrides size per the pipeline tier table).
**Author**: Implementation sub-agent (spec only; no code, no tests written, nothing staged or committed).

## 0. Evidence base and constraints

All findings were verified against the exact local main commit `40151a891df297bffb855e19eb7674dbdd5b53e3` via `git show` / `git grep` (the working checkout of the authoring branch `T3-CODE/b402844d` is stale at `e0ac77c27` and was NOT used as evidence). Supporting commit: retrospective fix `67ae67422eb67cf01790d7ad1ee7c8e7f2c08907` ("fix(salon-payroll): exclude doNotIncludeInTotal non-employer components from payslip view and PDF", 2026-12-24).

Binding constraints from the PM brief, all honored by this document:

- One NEW file only (this one). No code edits, no migrations, no historical data mutations, no stage/commit, no agents/PR/network for this task.
- Match the employee ("my") view and PDF totals exactly — including the worked example `325.000 − 10.000 − 10.000 + 1.250 = 306.250` — with **no data leakage** and **no new API**.
- Preserve KWD 3-decimal rounding, RTL/bidi isolation and ar/en i18n.
- F5 must be bounded, fail-closed, atomic, with a correct typed status; legitimate no-posting cancels must remain no-ops; SQL failures must stay distinguishable from domain refusals.
- Every `reverseGLEntries` caller audited; test paths proposed per finding.

The payroll findings below are based on source inspection and the retrospective review of 67ae67422. JOB #85 tested deposit lock controls only and provides no payroll evidence.

## 1. Scope

| ID | Finding | Surface |
|---|---|---|
| **F1** | HR salary-slip detail shows earning rows that are excluded from the stored totals (`doNotIncludeInTotal` informational rows) and lists employer-payable earnings in two tables at once, so the visible rows do not reconcile with the stored `grossPay` / `totalDeductions` footers. | `src/app/c/[slug]/hr/salary-slips/[id]/page.tsx` |
| **F4** | HR salary-slip detail never renders the salon adjustments `absenceReduction` / `unpaidReduction` / `overtimePay`, although the slip's `evidence` — which carries them and survives viewer redaction — is already supplied to the page. The employee view and the PDF render them (post `67ae67422`). | same page |
| **F5** | `POST /api/employee-advances/[id]/cancel` swallows `reverseGLEntries` failures (`try/catch → logError`), so an application error such as a closed fiscal year commits `status='cancelled'` **without** the GL reversal: the ledger keeps the disbursement entries while the advance reports cancelled. | `src/app/api/employee-advances/[id]/cancel/route.ts` |

F1 and F4 are display-correctness defects on money the system already computed and stored correctly (net pay on slip and payslip PDF is right; the HR detail view contradicts it). F5 is a ledger-integrity defect (write path).

## 2. Non-goals

- No change to any API request/response shape, no new endpoint, no schema change, no migration, no backfill, no mutation of historical rows.
- No change to the calculation engine (`src/lib/payroll/compute-salary-slip.ts`), the sanitized projection (`src/lib/payroll/payslip.ts`), or the PDF renderer's selection semantics beyond relocating them (§4.1 keeps behavior identical).
- No change to `reverseGLEntries`' signature or general semantics (§4.3 keeps the shared function untouched; the ambiguity of its empty-list result is documented, not redesigned — Decision Q-4).
- Sibling swallowed-reversal sites (`src/app/api/salary-slips/[id]/cancel/route.ts:80-83`, `src/app/api/pos-closing-entries/[id]/route.ts:249-252`) are **not** fixed in this task (§5.3, §9 Q-2).
- No redaction relaxation: viewer-only staff keep seeing exactly what `redactSlipEvidenceForViewer` already returns; F4 only reads three numeric keys that redaction deliberately preserves.

## 3. Verified findings and evidence (all at `40151a89`)

### 3.1 F1 — HR detail row selection contradicts the stored totals

`src/app/c/[slug]/hr/salary-slips/[id]/page.tsx` (HR view):

```ts
const earnings = slip.components.filter((c) => c.componentType === 'earning')
const deductions = slip.components.filter((c) => c.componentType === 'deduction' && !c.isPayableByEmployer)
const employerContributions = slip.components.filter((c) => c.isPayableByEmployer)
```

- The earnings filter has **no** `doNotIncludeInTotal` and **no** `isPayableByEmployer` exclusion: informational earning rows appear in the table while the footer shows `slip.grossPay` (which excludes them), and an employer-payable *earning* row appears in the earnings table **and** in the employer-contributions table (`isPayableByEmployer` filter has no `componentType` check) — the "twice" symptom.
- The deductions filter lacks `!c.doNotIncludeInTotal`: informational deduction rows appear while the footer shows `slip.totalDeductions` (which excludes them).
- The employee view and the PDF were already fixed to the correct semantics by `67ae67422`:
  - `src/app/c/[slug]/my/salary-slips/[id]/page.tsx`: both filters additionally require `!c.isPayableByEmployer && !c.doNotIncludeInTotal`.
  - `src/lib/payroll/pdf.ts`: exported `selectPayslipTableComponents` — `earnings` / `deductions` require `componentType && !isPayableByEmployer && !doNotIncludeInTotal`; `employerContributions` = `isPayableByEmployer` regardless of type.
- Ground truth totals: `calculateMonthlyPayroll` (`src/lib/payroll/compute-salary-slip.ts`) subtracts `absenceReduction`/`unpaidReduction` from gross, adds `overtimePay` into gross, and subtracts only components with `isPayableByEmployer !== true && doNotIncludeInTotal !== true` from net; employer legs are booked beside the slip (`totalEmployerContributions`). The contract source is [specs/032-salon-payroll/contracts/calculation.md](../032-salon-payroll/contracts/calculation.md) ("Respect excluded totals, employer flags and overrides", "Net = adjusted gross minus included deductions minus recovery").

### 3.2 F4 — HR detail drops the adjustments block

- The HR page renders no adjustments section; its `SalarySlipDetail` interface has `evidence?: unknown` but no adjustments field, and `/api/salary-slips/[id]` returns no adjustments object (grep for `adjustments` in that route: no match). It returns `evidence: redactSlipEvidenceForViewer(slip.evidence, canProcess)` (`src/app/api/salary-slips/[id]/route.ts:126`).
- `redactSlipEvidenceForViewer` (`src/lib/payroll/draft.ts:1816`) strips only `facts`, `unresolvedFacts`, `confirmableAbsenceIds`, `reviewFlags`, `confirmations` — the numeric keys `absenceReduction`, `unpaidReduction`, `overtimePay` **survive** for viewer-only staff, by documented design ("A caller with `viewPayroll` only sees the totals, the lines, the policy, the currency, the period, the digest, the exclusions and the advances").
- The frozen projection derives exactly these keys from evidence with `frozenDecimal` (`src/lib/payroll/payslip.ts`): plain record check, string value matching `/^-?\d+(?:\.\d+)?$/`, fallback `'0.000'`. The employee page shows each adjustment row only when `Number(x) !== 0` (`src/app/c/[slug]/my/salary-slips/[id]/page.tsx`), and the PDF renders the same three labeled values (`src/lib/payroll/pdf.ts:732-734`, labels en `:143-145`, ar `:173-175`).
- Salon-slip gating already exists on the HR page: `isSalonSlip = slip.evidence != null && slip.payrollRun != null && slip.payrollRun.reviewVersion !== null`.

### 3.3 F5 — swallowed reversal failure commits `cancelled` without reversal

`src/app/api/employee-advances/[id]/cancel/route.ts` (inside `withTenantTransaction`):

```ts
if (advance.status === 'disbursed' || advance.status === 'partially_recovered') {
  try {
    await reverseGLEntries(db, session.user.tenantId, 'employee_advance', advance.id)
  } catch (glError) {
    logError('api/employee-advances/[id]/cancel/gl-reversal', glError)
  }
}
const [updated] = await db.update(employeeAdvances).set({ status: 'cancelled', ... }) ...
```

- `reverseGLEntries` (`src/lib/accounting/gl.ts:775`) delegates to `createGLEntries` (`gl.ts:493`), which throws a **plain** `new Error('Cannot post to closed fiscal year "…". Reopen the fiscal year first.')` on a closed year (`gl.ts:589`); the legacy exact writer `createExactGLEntries` (`gl.ts:1149`) throws the plain `'The fiscal year … is closed'` under its `FOR SHARE` check (`gl.ts:1204-1215`). Neither is a typed error — unlike the existing typed precedent `GLFiscalYearNotFoundError` (`gl.ts:224`, Station R36) and `GLAccountInvalidError` (`gl.ts:201`).
- Because the catch swallows the throw, execution continues and the `UPDATE … status='cancelled'` **commits**: ledger keeps the disbursement voucher (`voucherType: 'employee_advance'`, posted by `src/app/api/employee-advances/[id]/disburse/route.ts:99`), advance reports cancelled. Books and HR state disagree; there is no automatic recovery path.
- Legitimate no-op semantics already exist: `reverseGLEntries` returns `[]` when the voucher has no original entries or is already reversal-guarded (`Reversal:` remarks / `REV-` voucher number filter), and the route only attempts reversal for `disbursed` / `partially_recovered`. Statuses `draft` / `pending_approval` / `approved` never posted GL (`employeeAdvanceStatusEnum`, `src/lib/db/schema.ts:209`). Existing guards stay: `cancelled` → 400, `fully_recovered` → 400, live recoveries → 409 `ADVANCE_HAS_LIVE_RECOVERIES`, tenant `FOR KEY SHARE` → advance `FOR UPDATE` lock order (Station 0189) preserved.

### 3.4 `reverseGLEntries` caller audit (every caller, at `40151a89`)

| Caller | Behavior on reversal failure | Verdict |
|---|---|---|
| `src/app/api/accounting/journal-entries/[id]/cancel/route.ts:70` | No catch — throws → transaction rolls back | Fail-closed ✅ |
| `src/app/api/accounting/payment-entries/[id]/cancel/route.ts:153` | No catch; explicit comment: refusal is thrown so the reversal cannot commit alone | Fail-closed ✅ |
| `src/app/api/payroll-runs/[id]/cancel/route.ts:110,123` | No catch; explicit comment "The reversal is not swallowed … cancels nothing" | Fail-closed ✅ — **in-repo precedent and template for F5** |
| `src/app/api/work-orders/[id]/route.ts:1199-1201` | No catch (`work_order_part`, `work_order_invoice`) | Fail-closed ✅ |
| `src/lib/accounting/auto-post.ts:1827` | Thin wrapper (`voidDate` passthrough); propagates to its callers | Neutral (propagates) |
| `src/app/api/employee-advances/[id]/cancel/route.ts` | `try/catch → logError`, continues to commit `cancelled` | **Defect (F5)** |
| `src/app/api/salary-slips/[id]/cancel/route.ts:80-83` | `try/catch → logError`, continues to commit `cancelled` | Same defect class — **sibling, out of scope (§9 Q-2)** |
| `src/app/api/pos-closing-entries/[id]/route.ts:249-252` | `try/catch → logError`, continues | Same defect class — **sibling, out of scope (§9 Q-2)** |
| `src/lib/layaways/receipt-accounts.ts:20` | Comment reference only, not a caller | n/a |

## 4. Proposed corrections (for debate; nothing implemented)

### 4.1 C1 — shared, client-safe payslip table selection (F1)

- New module `src/lib/payroll/payslip-selection.ts` (pure, no `'server-only'`, no React): move `selectPayslipTableComponents` there verbatim (same three filters). `src/lib/payroll/pdf.ts` re-exports/uses it (keeps its existing export so `salary-slip-pdf.pglite.test.ts` stays green); `src/app/c/[slug]/my/salary-slips/[id]/page.tsx` and `src/app/c/[slug]/hr/salary-slips/[id]/page.tsx` consume it.
- Rationale: `pdf.ts` opens with `import 'server-only'` and cannot be imported by the `'use client'` HR page; duplicating the predicate in a second place invites drift. This is a pure relocation + client adoption — the employee view and PDF behavior do not change.
- HR page result: informational earning/deduction rows leave both tables; employer-payable rows appear exactly once (employer-contributions table); row sums reconcile with the `grossPay` / `totalDeductions` footers. No totals field, no API field changes.

### 4.2 C2 — adjustments block on the HR detail (F4), derived client-side from supplied evidence

- Add to `src/lib/payroll/payslip-selection.ts`: `readSlipAdjustments(evidence: unknown): { absenceReduction: string; unpaidReduction: string; overtimePay: string }` replicating `frozenDecimal` semantics exactly (plain record, string matching `/^-?\d+(?:\.\d+)?$/`, else `'0.000'`). One shared helper keeps HR, employee and PDF derivations identical.
- HR page: when `isSalonSlip`, render the adjustments block with the same conditional-row layout as the employee page (`Number(x) !== 0` per row), values through `displayMoney` + `<bdi dir="ltr">` like every other money cell.
- i18n: **recommended** — reuse the existing `staff` namespace keys `mySalarySlipDetail.absenceReduction` / `.unpaidReduction` / `.overtimePay` (present in `messages/en/staff.json:1420-1422` with ar mirrors) so zero new strings ship; alternative — add three mirrored keys under `salarySlipDetail` (Decision Q-3). No RTL changes: reuse the page's existing `bdi`/`rtl:-scale-x-100` patterns; any newly added interactive element must meet Constitution V touch targets (≥44 px below 1024 px); this block is read-only text.
- No data leakage: the three keys are already in the response for every authorized viewer (§3.2); the helper reads nothing else and never widens redaction.

### 4.3 C3 — fail-closed, typed, atomic advance cancellation (F5)

Design (mirrors the `payroll-runs/[id]/cancel` precedent, bounded to this route):

1. **Typed domain error**: introduce `export class GLFiscalYearClosedError extends Error` in `src/lib/accounting/gl.ts` (naming per `GLFiscalYearNotFoundError`). Both closed-year throws (`createGLEntries` at `:589`, `createExactGLEntries` at `:1215`) raise it; the human-readable message text is preserved verbatim so logs stay greppable. No other behavior of either writer changes; `skipFiscalYearValidation` paths unaffected.
2. **Remove the swallow**: the `try/catch` around `reverseGLEntries` in `employee-advances/[id]/cancel/route.ts` is deleted. The call stays inside `withTenantTransaction`, before the `UPDATE`, under the existing `tenants FOR KEY SHARE → employee_advances FOR UPDATE` lock order.
3. **Typed status mapping** (outer catch of the route):
   - `GLFiscalYearClosedError` → HTTP **409**, JSON `{ error: <localized text>, code: 'FISCAL_YEAR_CLOSED' }`. The transaction rolls back (the throw happens before any write of this request), so the advance keeps its prior status and the ledger is untouched.
   - Any other error — SQL/connection failure, serialization, constraint, unexpected — propagates exactly as today: `logError('api/employee-advances/[id]/cancel', error)` and HTTP **500** generic text, with full rollback. Domain refusals (typed 409) and infrastructure failures (500) are therefore distinguishable by construction, and **both are fail-closed**: `cancelled` is never committed without a completed reversal.
   - Existing refusals unchanged: 401, 403 (`approveAdvances` / branch scope), 404, 400 (already `cancelled` / `fully_recovered`), 409 `ADVANCE_HAS_LIVE_RECOVERIES`.
4. **No-op when legitimate**: statuses `draft` / `pending_approval` / `approved` skip reversal entirely (never posted). For `disbursed` / `partially_recovered`, an empty reversal list (`[]` — no original entries or already reversed) proceeds with cancellation. The status guards plus `hasLiveAdvanceRecoveries` make the empty-list ambiguity (never-posted vs already-reversed) unreachable as a data-integrity hazard for this route (Decision Q-4 records why the shared signature is not changed here).
5. **Retry path**: after the fiscal year is reopened, the same cancel request succeeds and produces the `REV-` entries; idempotency is carried by the advance status guard (a second cancel attempt answers 400 "cannot be cancelled in current status").
6. **UI callers** (verified, both already handle non-OK responses and print `data.error`):
   - `src/app/c/[slug]/hr/employee-advances/[id]/page.tsx:147` (detail page, posts `{ cancellationReason }`) — will surface the typed error text; optional new `staff.json` key for `FISCAL_YEAR_CLOSED` (Decision Q-5; generic fallback text stays).
   - `src/app/(dashboard)/hr/employee-advances/page.tsx:214` (list page) — same. Pre-existing P3 observation recorded: this page's toasts are hardcoded English strings; not touched by this task.
   - No other in-repo callers of the cancel endpoint exist (`git grep 'employee-advances/.*cancel'` → only these two pages).

### 4.4 Money, rounding and locale invariants (F1/F4)

- No arithmetic is introduced: every displayed number is either a stored slip column (`grossPay`, `totalDeductions`, `netPay`, …), a stored component `amount`, or an evidence decimal string — all rendered via the existing `displayMoney` (KWD 3 decimals). No `Number`-based money math beyond the existing `!== 0` display gates.
- Reconciliation identities the corrected HR view must satisfy for every salon slip (and that acceptance asserts):

```
Σ shown earnings rows + commissionAmount − absenceReduction − unpaidReduction + overtimePay = grossPay
Σ shown deduction rows + advanceDeduction                                    = totalDeductions
grossPay − totalDeductions                                                   = netPay
```

Worked example (PM-supplied, matches engine semantics): basic earning `325.000`, absence `−10.000`, unpaid `−10.000`, overtime `+1.250`, no other components → gross `306.250`, deductions `0.000`, net `306.250`; HR view, employee view and PDF must all display exactly these numbers.

## 5. Delivery plan (Heavy gates; execution only after debate)

| Phase | Content | Independent test author owns | Gates |
|---|---|---|---|
| **A** | C1 + C2: new `payslip-selection.ts` (selector + `readSlipAdjustments`), pdf.ts re-import, my/HR page adoption, HR adjustments block, optional i18n keys per Q-3 | HR/employee/PDF parity + i18n + touch-target tests (§6) | Cross-family plan debate (this doc), spec→plan→tasks→analyze proportionate for Heavy, dual independent cross-family `--read-only` review |
| **B** | C3: `GLFiscalYearClosedError`, swallow removal, typed 409 mapping, route/UI tests (§6) | F5 pglite/pg suite (closed-year, rollback, no-op, concurrency) | Same Heavy gates; separate PR (or clearly separated commits) so Phase A rollback never blocks Phase B |

- Implementation must not start before the debate disposes of §9. The independent test author starts from §6 only (separate session, distinct model family per the pipeline). Project checks (typecheck, lint, jest suites named in §6, real PostgreSQL 18.7 QA gates where applicable) run on the implementation PR; this authoring task ran none (no code changed).
- Documentation duty: after merge, update `specs/033-salon-phase4-e2e-closure/tasks.md` with a new task row referencing this file (the numbering belongs to the PM).

## 6. Independent acceptance and test matrix

### 6.1 F1 — HR row selection (`src/components/payroll/__tests__/Payslip.test.tsx`, HR-page cases; fixtures may mirror `67ae67422`'s)

| # | Given / When / Then | Asserts |
|---|---|---|
| F1-1 | Salon slip with basic `325.000` earning + informational earning `50.000` (`doNotIncludeInTotal`, non-employer): HR earnings table | Info row absent from DOM (`queryByText` null); footer total `grossPay` unchanged `325.000` |
| F1-2 | Same slip + employer-payable earning row: HR page | Row appears exactly once, in Employer Contributions only; not in earnings; `totalEmployerContributions` matches |
| F1-3 | Informational deduction row present | Absent from deductions table; footer `totalDeductions` excludes it |
| F1-4 | Statutory employee deduction (not excluded, not employer) | Still rendered with statutory badge — no regression |
| F1-5 | Identities §4.4 on a fully loaded slip (commission, ADV row, adjustments) | Row arithmetic reconciles to the three stored footers to the fils |
| F1-6 | Non-salon legacy slip (evidence `null`) | Tables render exactly as today for such slips — no behavioral drift beyond the filters |

### 6.2 F4 — adjustments block (`Payslip.test.tsx`; API-level redaction assertion in `src/app/api/__tests__/salary-slip-pdf.pglite.test.ts` or `salon-payroll-process.pglite.test.ts`)

| # | Given / When / Then | Asserts |
|---|---|---|
| F4-1 | Salon slip, evidence `absenceReduction:'10.000'`, `unpaidReduction:'10.000'`, `overtimePay:'1.250'`, gross `306.250` (the §4.4 example) | HR page shows all three rows with `10.000`, `10.000`, `1.250`; net card `306.250` — **byte-identical values to employee view and PDF for the same slip** |
| F4-2 | Any adjustment `0.000` | Its row is hidden; others show (per-row gating like the employee page) |
| F4-3 | Viewer-only staff (`canProcess=false`): API returns redacted evidence | The three numeric keys present in the response (redaction list untouched); HR page still renders the block |
| F4-4 | Non-salon slip / evidence `null` / evidence with malformed values (`'abc'`, number instead of string) | No block (or `0.000` per `frozenDecimal` fallback), no crash |
| F4-5 | Both locales `ar`/`en` + 390/820/1024/1440 px | Labels localized; money cells `bdi dir="ltr"`; no overflow; touch targets per Constitution V |
| F4-6 | Parity sweep | For N seeded slips: `HR(displayed) == my(displayed) == PDF(displayed)` field by field |

### 6.3 F5 — cancellation semantics (new/existing cases in `src/app/api/__tests__/salon-payroll-process.pglite.test.ts` and/or `src/lib/payroll/__tests__/process.pg.test.ts`; lock regressions guarded by existing `salon-4-6-gl-*` suites)

| # | Given / When / Then | Asserts |
|---|---|---|
| F5-1 | Advance `disbursed`, fiscal year of the posting **closed**; cancel | HTTP 409, `code:'FISCAL_YEAR_CLOSED'`; advance status unchanged; `gl_entries` for `voucherType='employee_advance'` unchanged (no `REV-` rows); no `cancelledAt` |
| F5-2 | Same advance, year reopened; retry cancel | 200; reversal rows created (swapped debit/credit, `Reversal:` remarks, `REV-` voucher); status `cancelled`; cancellationReason stored |
| F5-3 | Advance `approved` (never disbursed): cancel | 200; no reversal attempted; status `cancelled` (legitimate no-op preserved) |
| F5-4 | Advance already carrying reversal entries: cancel | 200; no double reversal (`reverseGLEntries` guard returns `[]`); status `cancelled` |
| F5-5 | `reverseGLEntries` throws a non-typed (SQL) error (mock or induced failure): cancel | 500; transaction rolled back — advance status unchanged, zero new `gl_entries`; error logged under `api/employee-advances/[id]/cancel` |
| F5-6 | Live payroll recoveries exist | Still 409 `ADVANCE_HAS_LIVE_RECOVERIES` — unchanged |
| F5-7 | Concurrent payroll-run recovery vs cancel | Existing lock order (`tenants FOR KEY SHARE` → advance `FOR UPDATE`) holds; `salon-4-6-gl-cancel-deadlock.pg.test.ts` and lock-order suites stay green |
| F5-8 | UI (detail page + list page): 409 typed response | Error text rendered from `data.error`; no success toast; retry after reopen succeeds |

### 6.4 Regression guards

- `salary-slip-pdf.pglite.test.ts` (incl. the `67ae67422` selection cases) and the employee-page cases of `Payslip.test.tsx` pass unchanged — proving C1 relocation is behavior-neutral.
- `calculateMonthlyPayroll` money suites (`compute-salary-slip*.test.ts`) untouched and green.
- i18n parity check (both `messages/*/staff.json` in sync) per existing project checks.

## 7. Rollout

1. Merge Phase A behind nothing (pure UI correctness, no flags needed — it aligns the HR view with already-shipped employee/PDF behavior).
2. Merge Phase B after Phase A verifies in staging; monitor `logError` tags `api/employee-advances/[id]/cancel/gl-reversal` (retired) and `api/employee-advances/[id]/cancel` for new typed `GLFiscalYearClosedError` occurrences.
3. Post-merge verification (owner-visible, Arabic report per pipeline): the §4.4 worked example re-checked on HR, employee and PDF in both locales on staging.

## 8. Rollback and recovery

- **Code rollback**: each phase is an independently revertible commit set; no migrations, no data backfill, no feature flags → `git revert` restores prior behavior exactly. Rollback of Phase B restores the swallow (old bug) without data consequence beyond what already exists.
- **Data already damaged by F5** (advances committed `cancelled` without reversal while a year was closed — pre-fix instances): this spec does **not** mutate history. Recovery is a separate, owner-gated (G8) accounting operation:
  1. Detect: advances with `status='cancelled'` whose `voucherType='employee_advance'` GL rows have no `Reversal:`/`REV-` counterpart (read-only query first; exact SQL authored in the recovery task).
  2. Repair by accounting decision only: reopen the year and post a manual reversal journal, or equivalent owner-approved correction. Never automatic, never silent.
- **Phase A rollback triggers**: any parity identity (§4.4) failing on real slips, or i18n/RTL regression — revert commit, re-enter debate.

## 9. Open questions for the debate (PM/owner decision cards)

- **Q-1 Typed error shape**: new `GLFiscalYearClosedError` in `gl.ts` (recommended, matches `GLFiscalYearNotFoundError` precedent) vs string-sniffing at the route (rejected: brittle, cross-writer). Confirm.
- **Q-2 Sibling swallow sites** (`salary-slips/[id]/cancel:80`, `pos-closing-entries/[id]:249`): same defect class, real ledger impact. Include in this Heavy task (recommended if the debate accepts the identical pattern) or defer to linked GitHub issues as P2? Pipeline requires a filed issue for each deferral.
- **Q-3 i18n keys for the HR adjustments block**: reuse `mySalarySlipDetail.*` keys (recommended, zero new strings) vs add `salarySlipDetail.adjustments.*` keys (values mirroring `mySalarySlipDetail` en/ar strings).
- **Q-4 `reverseGLEntries` empty-list ambiguity** (never-posted vs already-reversed): keep signature and rely on status guards (recommended — smallest blast radius) vs introduce a discriminated result type across all callers (wider refactor, different task).
- **Q-5 Typed UI message**: add a localized `staff.json` key for `FISCAL_YEAR_CLOSED` on the advance pages, or keep the server's English `error` text as today (recommended minimum: keep server text; key optional).
- **Q-6 Adjustments visibility for viewer-only staff**: confirmed safe by the redaction contract ("viewer sees the totals…"), but confirm the owner agrees viewer-only HR staff see the three adjustment values (they already see the resulting totals).
