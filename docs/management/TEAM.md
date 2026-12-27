# Team and shared operational protocol

[Role navigation](../execution/START-HERE.md) tracks the candidate. PLAT is category 03 and remains the D2/T4 exception under milestone B. Refer to the actual task roles for cross-cutting evidence.

The seven local seed checkouts exist. Assignment remains inactive. No READY work, active assignments or live locks. Require approved checkout, role grant, budget and task authority first. Inspect `python -B -X utf8 docs/management/execution/context.py ROLE [ID]` from the root. Include ID to resolve source clauses and mandatory context. Review previousUnitMap before relying on seed flags.

## Purpose

One entry point for the seven delivery roles. It defines the shared protocol every role follows, and each [role file](roles/) states the role-specific responsibilities, verification, handoff, stop and approval conditions. Role labels are planning constructs: they allocate future work, not permissions.

## Authority chain

Read in this order; the higher source wins on conflict:

1. [AGENTS.md](../../AGENTS.md) and applicable client/directory instructions (owner language, allowed operations, ui-sdk and responsive rules).
2. [Constitution v1.1.1](../../.specify/memory/constitution.md) — tenant isolation, exact money, migration history, Arabic-first responsive UI, spec-driven workflow, review separation, governance.
3. [Delivery policy](../delivery-pipeline.md) — owner-ratified 2026-12-25 `G4`/`G8` decision: tiers, review rounds, routine merge authority (`G4`), the hard production/irreversible gate (`G8`), model-family independence.
4. [Station safeguards](../pospay/PIPELINE.md) and original station contracts under `specs/` — full clause text and stage gates.
5. The [registry](PROJECT-STATUS.json) owns local units and evidence. Role queues are derived from execution.units.

`G4` (Release 1.0 Core scope and routine merge authority) and `G8` (explicit owner approval for production and irreversible operations) stay in force unchanged. No action follows from a status transition.

## Planning boundaries

All seven queues derive from execution.units. The role package lists are home lanes. Cross-lane PM investigation, infrastructure sponsorship and independent test design can appear outside those lists. The local reader exposes no live authority. Inspect previousIds for inherited flags. No direct task link means interpret the source and prove applicability first. QUEUE order cannot substitute for service-side eligibility.

## The seven roles

Queues, unit keys and package context are indexed in [PROJECT-STATUS.json](PROJECT-STATUS.json) (`execution.units`, `workPackages`). Queue membership is planning, not assignment.

| Role | Title | Objective | Original category lanes | Candidate branch | Verification counterpart |
|---|---|---|---|---|---|
| [PM](roles/PM.md) | Project Manager / Technical Lead | Prioritize Core, reconcile disputed evidence, triage gates and unclassified packages | All categories plus triage | `coord/pm/<unit>` | PM owns closure; separate lead commits |
| [D1](roles/D1.md) | Developer 1 | Close proven partial paths | 03 partially implemented | `dev/d1/<unit>` | [T3](roles/T3.md) |
| [D2](roles/D2.md) | Developer 2 | Build only approved missing capability | 04 plus PLAT | `dev/d2/<unit>` | [T4](roles/T4.md) |
| [T1](roles/T1.md) | Tester 1 | Recheck historical successes | 01 done-tested | `qa/t1/<unit>` | Reports to PM |
| [T2](roles/T2.md) | Tester 2 | Independently verify existing behavior | 02 done-untested | `qa/t2/<unit>` | Reports to PM |
| [T3](roles/T3.md) | Tester 3 | Verify partial-path corrections independently | 03 + linked fixes | `qa/t3/<unit>` | Independent of D1 |
| [T4](roles/T4.md) | Tester 4 | Verify new capabilities independently | 04 plus PLAT | `qa/t4/<unit>` | Independent of D2 |

Branch prefixes follow the [branch strategy](DELIVERY.md); worktrees are provisioned only after publication authority exists. The lead integrates scoped changes and commits; the PM merges only within separate authority and numbers migrations.

## Shared protocol (all roles)

1. **Load the smallest complete context.** Root instructions, constitution, delivery policy, station safeguards, then the exact unit: canonical package document, original clauses, intake flags, source supplements, task amendments, decision links. Follow the [context protocol](../../AGENTS.md).
2. **Intake review before claiming.** Read `readinessReview.intakeFlags[previousId] via previousUnitMap` and `reviewByCheckpoint` for the whole package, plus [intake review](../ROADMAP.md). An empty flag array conveys no approval.
3. **Verify authorization.** Confirm the approved repository, worktree, branch, base SHA, actor, role grant, task service, claim budget and time window. Stop if any input is missing. A clone or a role prompt conveys no assignment.
4. **Claim atomically.** One READY or NEEDS FIX item, version-checked, with the task plus sorted shared-file reservations acquired together. Respect the [shared-writer domains](COORDINATION.md) and [reported reservations](COORDINATION.md). Reject stale versions and overlapping writers.
5. **Work inside scope.** Only allowed paths, only the granted action. Preserve implemented clauses, guards (`G3`, `GUARD_034`), lock order, tenant filtering and exact money invariants. Never implement tester-only rows as a developer; never patch production as a tester.
6. **Hand off, never self-verify.** Developers deliver scoped diffs, rollback, affected contracts and remaining assumptions to the lead and the counterpart tester. Verifiers must be independent in person and model family; authors never certify their own work.
7. **Review within the cap.** Maximum three shared review rounds, carried across handoff and rebase; each extra round needs owner approval. Dual independent cross-family `--read-only` review on Medium and Heavy, distinct test-author family, per the [delivery workflow](DELIVERY.md). P0/P1 and failed mandatory checks block at any round.
8. **Record evidence.** Outcome vocabulary `PASSED / FAILED / BLOCKED / NOT_EXECUTED / INCONCLUSIVE` against the exact tested SHA, with environment, exclusions and redacted artifacts, per the [verification records](../engineering/TESTING.md) and [testing guide](../engineering/TESTING.md). Never mark a failed, blocked or unexecuted mandatory check as a pass.
9. **Update records once.** One authoritative registry write per entity with change history; refresh derived views together; log the revision. Follow the [update map](DELIVERY.md).
10. **Report in the right language.** Arabic for owner reports and escalation decision cards; English for repository records. No secrets, customer data or raw evidence in artifacts.

## Lifecycle

`BACKLOG → READY → IN PROGRESS → REVIEW → TESTING → VERIFIED → DONE`, with `NEEDS FIX` and `BLOCKED` branches. Only authorized PM intake enters READY; the coordinator grants IN PROGRESS after version, resource and scope checks; DONE requires PM closure with applicable merge evidence; a regression reopens the original task and preserves the prior receipt. Full transition contract: [task contract](DELIVERY.md) and [bug management](../engineering/TESTING.md).

## Stop conditions (shared)

Stop immediately and escalate with evidence, affected ID, candidate SHA, impact and the exact requested decision in Arabic, then continue only safe independent work:

- authorization expired, missing, or the queue is empty or the claim budget is exhausted;
- ownership conflict, overlapping writer, or a shared-file collision that scope-narrowing cannot remove;
- unresolved business choice, disputed evidence, or a dependency, reservation or hold that is not cleared;
- missing permission, required approval (including `G8`), or an unavailable required environment or family;
- repeated failure, review-round cap reached, or lease expiry with an uninspectable holder.

Never: implicit commit, push, merge, external data transfer, spend, production SQL, secret handling, or any `G8` operation. The published planning baseline has no standing grant for later changes. Obtain authorization for each publication scope and push only to `pospay`. Never push to `origin`.

## Category pages

| Page | Covers |
|---|---|
| [COORDINATION.md](COORDINATION.md) | Reservations, shared-writer domains, gate routing, dependency order, registry write discipline |
| [DELIVERY.md](DELIVERY.md) | Tiers, reviews, `G4`/`G8`, branches and PRs, lifecycle completion |
| [AUTOMATION.md](AUTOMATION.md) | Offline tooling, fixture coordinator, MCP reader, import/replay rules |
| [../engineering/TESTING.md](../engineering/TESTING.md) | Independent coverage, evidence families, environments, test commands |
| [PROJECT-STATUS.json](PROJECT-STATUS.json) | Unit keys, statuses, role queues and package context |
| [../PROJECT.md](../PROJECT.md) · [../ROADMAP.md](../ROADMAP.md) | Product overview · conditional work windows |
| [../MODULES.md](../MODULES.md) | Module index; each module directory has its own `README.md` |

## Interpreting the corrected queues

Resolve old task IDs through `previousUnitMap`, then check `readinessReview.splitSuccessors`. Obtain the controlling source and the package's proposed probe through task context. Review [source evidence](SOURCES.md) before authorizing a split or claiming an implicit link.

- PM owns proof and allocation decisions. D2 owns the proposed PLAT and QR writer scope with T4 independent tests. T3 reconciles the 034 closure obligations without opening a second writer. Escalate uncovered requirements, including mismatched migration numbers, to PM. No 023 adapter work beyond the approved manual intake.
- T2 keeps unresolved 033 holds separate by missing evidence. A related passing run cannot replace the named original operator or the armed-device measurement.
- T3 compares 035 with the source tasks. A verified projection cannot release upstream G3, independent PostgreSQL authorization or shared writer reservations. T1 and T2 rerun the scoped acceptance probes independently under the existing policy.
- An issue or unit on the board conveys no authority for a new review round, server access, branch publication or release.

## Seed workspaces

Relative to the independent workspace parent, `roles/PM` uses `coord/pm/baseline`, `roles/D1` and `roles/D2` use `dev/d1/baseline` and `dev/d2/baseline`, and `roles/T1` through `roles/T4` use `qa/t1/baseline` through `qa/t4/baseline`. These are clean reference branches at the published planning SHA in [Delivery](DELIVERY.md). They do not contain the later local trial. Check drift before use. Create an authorized task branch and checkout only after admission. Never write product changes into a seed.

Start with your role and one unit. Follow its context to the source clause, amendments, relevant acceptance, code and tests. Resolve indirect joins, holds and shared writers with PM before reserving. Reload mandatory policy on revision changes. Use focused packets as pointers, never a substitute for global or applicable policies. For a failed handoff preserve the candidate SHA, failing reproduction, owner, lease and incident evidence. Pause and reconcile under [Automation](AUTOMATION.md) before resuming.

## Two T3 entry points

Start with [Agent 1](../../agents/agent-1/AGENTS.md) for D2/T4 or [Agent 2](../../agents/agent-2/AGENTS.md) for D1/T1/T2/T3. Follow [shared operations](../../agents/shared/WORKFLOW.md) with the matching role card. The client must load these paths explicitly from the approved checkout. PM controls admission and resolves evidence gaps. Portfolio membership never creates an assignment or permits self-approval. PLAT remains manual with Agent 1 even after S1 was selected.

Two isolated T3 instruction reads found the right boundaries. Agent 1 returned PLAT-023-T004 to PM for handoff and B1. Agent 2 detected the unsatisfied BR-ACCEPT prerequisite of CAT-DELIVER. Neither acquired a grant. Verify every new session separately.
