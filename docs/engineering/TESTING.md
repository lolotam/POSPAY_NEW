# Testing — independent coverage, evidence and environments

[Project](../PROJECT.md) · [Closure](../management/DELIVERY.md#completion). No current application run is implied.

## Independence rules

- For Medium and Heavy the test author is a distinct model family from the implementer, in a separate session; the author owns test changes, regressions and the expected failure/success proof; the implementer owns production code only.
- Use independent verification for delivery; final acceptance runs against the actual candidate at the exact SHA.
- Review counts and the three-shared-round cap carry across handoff, rebase and repair; role labels alone prove no independence — Medium and Heavy require the distinct test-author family plus both cross-family reviewers per the [delivery policy](../delivery-pipeline.md).

## Outcome vocabulary

| Outcome | Meaning |
|---|---|
| `PASSED` | Observed agreement between expected and actual on this run |
| `FAILED` | Observed mismatch, reproducible, linked to `NEEDS FIX` |
| `BLOCKED` | Named prerequisite missing (environment, device, authorization) |
| `NOT_EXECUTED` | No attempt made |
| `INCONCLUSIVE` | Observation cannot support a verdict |

Never mark a failed, blocked or unexecuted mandatory check as a pass; never convert unknown into a pass; do not extrapolate across SHAs; preserve flaky attempts and original failures; report setup and teardown separately.

## Records


One defect record and one test-report record per event, using the canonical [templates](#defect-template): defect carries IDs, severity (harm) and priority (scheduling), environment, tested revision, reproduction steps, expected/actual, redacted evidence, impact, assigned developer and retest lineage; the report carries run identity, tester independence, candidate/base SHA, environment, fixture isolation, per-case results reconciled to planned totals, skips, teardown, defects/retests and limitations. Keep secrets, personal data and raw customer details out of artifacts.

## Evidence families

| Family | Minimum useful evidence |
|---|---|
| Unit | Symbol, inputs, boundary and negative values, expected vs observed |
| Integration | Component boundary, real or substituted dependencies, database engine, transaction and rollback |
| End-to-end | Starting actor, journey, browser, persisted result, visible outcome |
| Regression | Original failure/reference SHA, change, candidate, neighboring cases, exclusions |
| Security | Authorized scope, authentication, revocation, denial, redaction — no sensitive data |
| Tenant isolation | Company/branch fixtures, role context, forbidden cross-scope reads/writes, absence of side effects |
| Financial correctness | Exact units and scale, per-line rounding, tender limits, balanced posting, duplicate prevention, one reversal per source |
| Inventory | Opening/closing positions, factors, batches, movement lineage, availability races, cost tie-out |
| Device and printer | Browser, physical model, pairing, original-vs-copy marking, retries, observed paper output; substitutes documented separately |
| Offline | Interruption point, queue version, retry identity, reconnect, single effect, conflict review |
| Localization | Arabic and English, RTL/LTR, widths, overflow, touch, pluralization, amounts, dates, print layout |
| User acceptance | Authorized actor, scenario, environment, evidence, dated decision, exceptions |
| Migration and concurrency | Fresh and upgrade fixtures, predecessor, permissions, competing transactions, final state, recovery |
| Provider and deployment | Sandbox vs real target, callback evidence, authorization, rollback disposition, separate operational verification |

Responsive/UI cases cover 390, 820, 1024 and 1440 px in both directions with touch targets of at least 44 px, per the root [AGENTS.md](../../AGENTS.md) responsive obligations.

## Environments and commands

- **PGlite** (`*.pglite.test.ts`, node jest environment) is in-process Postgres for unit/integration work — no server, no secrets. **Real PostgreSQL 18.7** gates remain mandatory wherever policy requires them: concurrency, transaction rollback, grants, migration and tenant checks.
- Never run `db:migrate`, `db:push`, `db:seed*`, `drizzle-kit`, `npm run dev` or `npm start` against anything but a local throwaway database; check `DATABASE_URL` first. `server.ts` exits without it.
- E2E needs the `E2E_*` variables. The code CI gates are those in [.github/workflows/ci.yml](../../.github/workflows/ci.yml) and [PIPELINE stage 6](../pospay/PIPELINE.md); follow [CI scope](../delivery-pipeline.md#ci-scope-owner-decision-2026-12-27) for Markdown, incremental, critical and background checks.

See [commands](REFERENCE.md#commands) for the development, CI and verification entry points.

## Coverage principles

- Follow the complete original criteria even when heuristic focus tags omit them; a zero association never waives the original acceptance clauses.
- Suite paths and criterion IDs live under `execution.packages[key]` in the registry and `packages[key]` in its derived manifest; counts are recomputed there, never restated here.
- Reconcile every affected result to the exact new head after a repair; retest corrected candidates independently.
- Missing environment or disputed scope goes to PM for disposition; performance cases preserve load profile, reference environment, p95 and resource limits; no production connection is implied by any local run.


## Source of proof

Use [Jest](../../jest.config.js) with isolated PGlite by default and real PostgreSQL 18.7 for relevant races and integration gates. Follow [CI](../../.github/workflows/ci.yml), [Playwright](../../playwright.config.ts) and the [constitution](../../.specify/memory/constitution.md). Capture the failing regression before the fix. Check skipped and disabled paths, negative tenant and permission cases, replay with conflicting payload and rollback after a failed dependent write. Never use a production target. Compare mobile, tablet and desktop in Arabic and English. Preserve operator and physical device exclusions.

The registry's testFiles contains static case and assertion leads, never a pass. Use the unit context to join source tasks to testEvidence and package suites. An unmatched case goes to a SUITE investigation. Missing direct coverage requires an explicit test design. Failed verification goes to NEEDS FIX with a defect ID. Retest independently on the changed revision and record neighboring regressions.

## Defect template

```yaml
bugId: null
moduleId: null
packageId: null
taskIds: []
criterionIds: []
severityAndImpact: null
priorityAndReason: null
environment: null
testedRevision: null
preconditionsAndData: []
reproductionSteps: []
expected: null
actual: null
redactedEvidence: []
relevantFiles: []
customerOrFinancialImpact: null
assignedDeveloper: null
blockerIds: []
fixEvidenceAndCommit: null
pullRequest: null
retestRunAndRevision: null
retestResult: null
finalDispositionAndAuthority: null
```

Severity describes harm. Priority describes scheduling. Link a failed case to NEEDS FIX with a reproducible example. For blocked or inconclusive evidence name the missing prerequisite instead of asserting a defect. P0/P1 and failed mandatory checks retain the existing merge restriction. Preserve linked issues for deferred P2/P3.

## Test report template

```yaml
runId: null
taskIds: []
moduleId: null
packageId: null
testerAndIndependence: null
candidateSha: null
baseSha: null
environmentAndVersions: null
fixtureAndIsolation: null
startedAndFinishedUtc: null
commandsOrManualActions: []
cases:
  - {id: null, criterion: null, expected: null, observed: null, outcome: NOT_EXECUTED, evidence: null}
totals: {PASSED: 0, FAILED: 0, BLOCKED: 0, NOT_EXECUTED: 0, INCONCLUSIVE: 0}
skipsAndExclusions: []
teardownAndRecovery: null
defectsAndRetests: []
externalOrOwnerAcceptance: null
limitationsAndNextActor: null
```

PASSED requires observed agreement. FAILED requires an observed mismatch. BLOCKED requires a named prerequisite. NOT_EXECUTED means no attempt. INCONCLUSIVE means the observation cannot support a verdict. Reconcile totals to planned cases, preserve flaky attempts, report setup and teardown separately, and do not extrapolate across SHAs.

## Reading the static audit

Use [the evidence index](../management/REVIEW-042.json) `suites[path]` with registry `testFiles[path]`. Match the stored SHA256 to the candidate file before reuse. For each proposed package probe, check the exact assertion, relevant helper, negative control, tenancy, observable state, failure handling and cleanup. A test title or a referenced filename alone earns no credit.

- `cases` gives inclusive source ranges and matcher names. `assertionIdentifiers` is a search aid. It omits literals and truncates expression chains. `controlLines` locates conditions, exceptions, mocks and concurrency helpers. Review all parameterized variants, runtime selection and setup before counting outcomes. Recovered syntax needs independent inspection.
- `scopeReview` classifies the original 51 intake files by observable scope. Keep candidate packages separate from official suite ownership. A URL check verifies navigation. Logging an exception or skipping an invisible action cannot establish that a business write occurred. A conditional journal balance assertion needs proof that postings exist.
- The global teardown is a placeholder. Three deletion suites use assertions in attendance and leave helpers. The salon staff document replay test at line 118 relies on setup raising an error. Verify catalog effects separately.
- For 035 T025, dispatch via Promise.all is insufficient. Require both actual lock observation and the documented final quantities. For 033 T068 keep planned, skipped and completed races separate. For 033 T100 require an armed client stopwatch. For 034 CHK015 map every measure to an owner, fixture, device, participant and authorization before release.
- A named test missing at the exact path may have moved. Search alternate suites before creating new coverage. Preserve the distinction between new tests, tests with no execution receipt, historical passes and actual candidate verification.
