# Delivery and closure

## CAT-DELIVER · candidate hold

Comparison product `6613847dab4890613798e88b46a9987d183c8380`. The actual pilot base must be the reviewed, green and approved master successor, still unavailable. No current write grants. Reserve the two paths below plus proposed tests `src/app/api/__tests__/items-department-paging.pglite.test.ts` and `src/app/c/[slug]/stock/departments/__tests__/department-paging.test.tsx` if PM confirms that exact set. Fence catalog readers and item API. D1 and T3 work in sibling task worktrees, never inside seed checkouts. Two independent outside families must review the identical head after the final change. No sample issue publication.

[Policy](../delivery-pipeline.md) · [Coordination](COORDINATION.md) · [Testing](../engineering/TESTING.md) · [Automation](AUTOMATION.md)

A queue entry is a planning proposal. The PM must read the complete clause and its amendments, check unknown or indirect links, confirm actor, permitted files, negative cases, reviewer independence and exact authorization before READY. The planning baseline `e6ee3682628fdd7e1646d637f10ced99fa511d3c` was published to `pospay/master`. Local trial changes are outside that commit.

## Remote decision

[Binding policy](../delivery-pipeline.md) permits pushes solely to `pospay`. The owner selected a normal public `master` branch of `lolotam/POSPAY_NEW`. The independent clone has a separate local `pospay` remote pointing at that repository. Always verify its push URL, no collision, content confidentiality, protection and hosting triggers at publication. The existence of a local remote proves neither publication nor hosting safety. Changing the rule itself requires owner authority. Never silently alias or push to origin. Obtain G8 before any production-triggering operation.

## Proposed baseline sequence after authority

1. Recheck the protected inventory and new migration files, confidentiality, policy scope and CI treatment of management Python and JSON. Keep the private recovery directory and all runtime state out. Separate reviewable publication units for the discovery and organization snapshot, instruction consolidation and management tooling. Do not publish sensitive machine or session details without explicit clearance. Preserve every cross-reference in the final candidate.
2. On explicit commit authorization the lead records reviewed changes only. Confirm the approved bootstrap mechanism and PR base with the PM. Do not use main as a substitute. Obtain separate push permission and verify the remote's exact target and any pre-existing master without force updates. Record exact integration SHA and receipt before provisioning independent descendants.
3. Use one isolated sibling per claim under `<approved-root>/<role>/<unit>`. PM uses `coord/pm/<unit>`, D1 and D2 use `dev/d1/<unit>` and `dev/d2/<unit>`, testers use `qa/t1/<unit>` through `qa/t4/<unit>`. Keep one branch per checkout. Start from the approved master SHA, pin dependencies, reserve paths and record branch, worktree and owner in the authorized ledger.
4. Target the confirmed master integration branch only. Preserve independent test authorship. Lead integrates tests and implementation into one reviewed candidate by an authorized procedure. On base drift pause, reconcile through PM, refresh affected acceptance and reviews without losing rounds. No history rewrite or silent import of main work.
5. Serialize incompatible contracts, journal successors and shared writers. A conflict goes to the designated writer with both heads and affected consumers. Roll back by an authorized reviewed revert on the integration branch. For applied SQL use a forward repair and approved recovery plan. No destructive Git, silent rollback or release to main.

## Reusable task brief

Copy the fields for one authorized item. Keep unknowns null with a reason. Include the exact primary ID and source pointer even for combined work. New execution IDs never replace original station IDs.

```yaml
id: null
moduleId: null
workPackageId: null
originalTaskIds: []
requirementIds: []
acceptanceIds: []
sourceClauses: []
type: null
priority: null
riskTierAndReason: null
objective: null
currentBehavior: null
expectedBehavior: null
scope: []
outOfScope: []
allowedFiles: []
dependencies: []
sharedFilesAndReservations: []
implementationInstructions: []
acceptanceCriteria: []
definitionOfDone: []
requiredTests: []
requiredEvidence: []
blockersAndApprovals: []
owner: null
assignee: null
independentVerifier: null
claim: {holder: null, expiresAt: null, version: null}
status: BACKLOG
previousState: null
branch: null
worktree: null
baseSha: null
implementationResult: null
verificationResult: null
evidenceRefs: []
issueIds: []
commitSha: null
pullRequest: null
testedSha: null
reviewRounds: 0
events: []
```

A source checkbox, implementation evidence, verification outcome, coordination state and execution category are separate from the lifecycle. A development handoff carries exact diff scope, head, migration impact, remaining tests and issues. A verification handoff returns the same identity, tested head, cases, outcome, environment and exclusions. Use the [defect and run records](../engineering/TESTING.md).

## Proposed lifecycle

**BACKLOG → READY → IN PROGRESS → REVIEW → TESTING → VERIFIED → DONE**. These labels describe future assignment tracking. Independent test design can start earlier under the existing policy.

| Transition | Responsible party and evidence |
|---|---|
| BACKLOG → READY | PM identifies original clauses, exact scope, risk, prerequisites and available resources. Split blocked work without dropping obligations. |
| READY → IN PROGRESS | Assigned actor obtains a version-checked claim over the task and shared writers. Confirm worktree, predecessor, restrictions and current base. |
| IN PROGRESS → REVIEW | Author hands off the scoped result and evidence. Lead provides the exact candidate. Record omissions explicitly. |
| REVIEW → TESTING | Lead reconciles required reviewers, shared rounds, findings and testable candidate. A new head invalidates stale approval. |
| TESTING → VERIFIED | Independent verifier provides actual results against mandatory acceptance at the same SHA. Inconclusive, missing or blocked cases remain open. |
| VERIFIED → DONE | PM verifies completion below. Preserve unresolved release obligations on their own records. |
| Any failed verification → NEEDS FIX | Attach a reproducible defect, affected criterion, impact, owner and evidence. Route the fix to the correct author. Reclaim, return to IN PROGRESS and repeat review and affected checks on the new SHA. |
| Any constrained state → BLOCKED | Record previous state, dependency or missing authority, unblock evidence and responsible party. Release inactive claims safely. Return through READY only after confirming clearance, ownership and revision. |
| Regression after DONE | Retain the original receipt, append a reopening event with the new evidence and move to NEEDS FIX. Never erase earlier outcomes. |

## Completion

Show the scoped implementation and all relevant original requirements, accepted negative cases, mandatory runs, independent reviews and findings dispositions under the [binding policy](../delivery-pipeline.md). Record tested SHA and environment, CI where required, unresolved exclusions, approvals, changed records and handoff. Require merge evidence when delivery includes merge. Keep acceptance, merge and production verification distinct. Never mark a failed, blocked or unexecuted mandatory check as a pass.


## Future PR body

- Unit, original IDs, package, scope and exclusions, tier and rationale.
- Base and head, writer, test author, reviewer families, shared rounds and disposition.
- Changed interfaces and files, lock order, migration slot, data change, tenant and financial invariants.
- Expected behavior, actual command and case evidence, failed and unverified scope, exact tested SHA, retest and CI.
- Residual issues, approvals, rollback, production trigger check, update-map changes and next actor.


## Updating records

Use [the registry](PROJECT-STATUS.json) as the sole local planning writer. Preserve prior observations and add dated evidence with source, revision, scope and responsible actor. Edit original clauses only through the station decision process. The PM checks both ends of each join.

| Event | Record and owner |
|---|---|
| Unit, assignment, defect, review, retest | Authorized holder reports execution.units[id], original task links, SHA, reviewer and evidence. PM reconciles tasks, issues and failures. |
| Clause or acceptance | Scope owner preserves original text, lines and exceptions. Reconcile requirements, acceptanceDefinitions and task leads. |
| Package, dependency, reservation | PM reconciles workPackages, modules, categoryIndexes, dependencies, sharedBoundaries and activeWork with execution.packages, inputs and explicit edges. Keep applied journal history. |
| Approval, release or gate | Cite owner, date and decision in decisions, releaseScope or blockers. Check affectedPackages, issue-specific gates, closure and G8 separately. |
| Business, API or architecture change | Lead updates approved source contracts and affected engineering reference. PM records decision and affected units. |
| Tests | Independent verifier records applicable suites, case, expected and actual result, artifact, environment and SHA. Preserve historical runs separately. |

After approved changes record affected IDs in changeHistory. Use the renderer and offline checks in [Automation](AUTOMATION.md). Review the diff for changed identities, line redirects, graph edges, category totals and authority before handoff. Never edit derived views independently.


## Source exceptions before intake

Use the folder-qualified 017 for payments despite its 016 headings. Reserve 016 for salon waitlists. The actual journal assigns 0181 to restaurant drive-through, 0182 to service deposits and 0191 to kitchen stations. No old plan assigns a fresh slot. Treat 0192 as reserved pending PM reconciliation. For 014 and 017 inspect bespoke money constraints directly. Check constitutional evidence explicitly for 014, 017 and 020–024. Verify any external evidence references against authorized records. Missing checklists or an absent feature selector never waive analysis. See sourceExceptions in [the register](migration.json).

## 04.5 pilot proposal, not admitted

PM must close BR-ACCEPT, reconcile PM-UI-001 and B4, confirm the exact consumer subset, approve a new reviewed tooling revision, verify grants and reserve the complete paths first. CAT-DELIVER is P2, BACKLOG. Scope a single pilot to src/app/c/[slug]/stock/departments/page.tsx and src/app/api/items/route.ts plus explicitly enumerated tests. D1 proposes a bounded paged selector with deterministic name and ID ordering. T3 independently authors the failing case and retest. Use separate proposed sibling checkouts tasks/D1/CAT-DELIVER (dev/d1/CAT-DELIVER) and tasks/T3/CAT-DELIVER (qa/t3/CAT-DELIVER) only after approval. Preserve array callers. No migrations, payment, sales or stock writes. Other affected consumers remain open until demonstrated separately.

Use two tenants, restricted permissions, inactive items, equal names and at least 1,001 matching items. Prove last-item selection, correct paging, zero cross-tenant exposure, permission denial, no duplicates, empty/error states, Arabic RTL and English LTR. Record failing and passing evidence, exact commits, independently reviewed diff, PR to master and required CI on the reviewed head, integration regression and PM disposition. Both independent reviewers must meet the binding family policy. A failure returns to NEEDS FIX with reproduction. Preserve review round count. On stale head, lease loss, collision or uncertain sync, stop, retain the checkout, quarantine claims and reconcile before retest. No pilot or package closure from a partial consumer result.
