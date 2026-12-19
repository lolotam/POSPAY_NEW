# Specification Analysis Report — Station 6.1, units of measure

**Final pass, 2026-12-19** · `/speckit-analyze` · `018-units-of-measure`

Reviewed the working copies of [spec.md](./spec.md), [plan.md](./plan.md) and [tasks.md](./tasks.md) against Constitution v1.1.1, `CLAUDE.md` and `docs/pospay/LOCK_ORDER.md`. The checkout baseline was `45eeccfb3c74897991e5e3d955f31645f1be1ffb`. Prerequisites resolved the requested feature with persistence disabled. No extension hooks or standalone `data-model.md` were present. The schema review used plan §1. Separate constrained-field citations do not apply.

## Final findings

| ID | Category | Severity | Locations | Finding | Recommendation |
|---|---|---|---|---|---|
| — | All checks | — | Spec, plan and tasks | No open findings after remediation and recheck. | Complete the independent plan critique in T001 before implementation. |

| CRITICAL | HIGH | MEDIUM | LOW | Open ambiguities | Duplicate requirements | Owner questions |
|---:|---:|---:|---:|---:|---:|---:|
| 0 | 0 | 0 | 0 | 0 | 0 | 0 |

## Follow-up decisions and resolved gaps

| Decision | Verified contract | Implementation and test evidence required |
|---|---|---|
| Q4-A / H02 | FR-013 and FR-040.AC-6–9, plan §1.7. Two 3.000 KWD bills own two and three pieces. One piece returned to the second bill refunds 1.000 KWD. Fresh replacement lines preserve allocation without reusing a voided line. | T022–T023, T104, T107, T110, T124–T125, T139, T141. T016, T018 and T120 cover issue, refusal, preview, return, void and reissue. |
| Q5-A / H05 | FR-024.AC-4–5, plan §§1.6 and 5.1. A 12-piece receipt consumes 3.000 KWD and leaves 12 pieces and 3.000 KWD open. The base counter survives a nonrepresentable PO-unit fraction. | T054, T056–T057 and T136. T016, T018, T047 and T049 cover different units, proration, final remainder and rollback. |
| Q6-A / H06 | FR-028.AC-4–7, plan §§5.1, 6 and 9.5. The 96 and 144 accepted pieces support two invoices totalling 60.000 KWD. A partial retry uses the original key. Source locks protect competing new commands. | T058–T059, T106 and T135–T136. T016, T018, T050, T051 and T099 cover receipt caps, replay, concurrent billing, cancellation and rebilling. |
| Q7-B | FR-062.AC-1–5, plan §3.7. Store 10,000 fils over 24 pieces and display 0.417 KWD in 6.1. The invoice remains 10.000 KWD. | T022, T053–T054 and T057–T059. T016, T047, T050 and T099 cover the exact basis, reload, mismatch and reversal. |
| Spec 025 handoff | [Movement rules](./spec.md#stock-rounding-differences--station-62-spec-025) cover signed differences, both transfer legs, reversals, zero and rollback. The proposed 5910 mapping and 5900 fallback are technical defaults. | [025-AC-1 through 025-AC-4](./tasks.md#deferred-q7-b-tests-for-station-62-spec-025) each name a future PGlite test. T153 verifies the handoff. Posting and those four tests belong to 6.2. |

## Coverage summary

| Requirement key | Has task? | Task IDs or detailed mapping | Coverage |
|---|---|---|---:|
| FR-001–FR-112 | Yes | [Per-criterion test matrix](./tasks.md#acceptance-criterion-traceability) | 112/112 requirements, 425/425 criteria |
| US1–US8 | Yes | [Story matrix](./tasks.md#user-story-acceptance-scenario-traceability) | 8/8 stories, 65/65 scenarios |
| SC-001–SC-018 | Yes | [Success criteria matrix](./tasks.md#success-criteria-traceability) | 18/18 |
| HTTP status and code | Yes | T014, T016 and [workflow suites](./tasks.md#refusal-contract-coverage) | 61/61 identical pairs across all three documents |
| Real concurrency | Yes | T039, T051, T082, T083, T102, T113 and T155 | 11/11 scenarios in six planned files |

All 130 FR and SC identifiers have task coverage (100%). All 159 checklist IDs are sequential and unique. No unmapped tasks or unresolved test references were found. Every numbered functional and story criterion has a test task, including T016 coverage for negative HTTP cases. T152 and T153 supply additional review evidence.

No remaining constitution conflicts were identified. The design retains tenant and actor checks, two-tenant persistence tests, exact currency arithmetic, test-first sequencing, migration controls, the responsive bilingual matrix, production safeguards and independent review. Plan §6 orders source, stock, storage and ledger locks. T029 and T152 require implementation verification.

**Verification boundary.** These results measure document consistency and planned test coverage. Arithmetic checks reproduced the split refund, PO amounts and rounding differences of +8, −8 and 0 fils. No runtime tests, migrations or GL postings were executed. Recheck any critique changes with `/speckit-analyze` before `/speckit-implement`.
