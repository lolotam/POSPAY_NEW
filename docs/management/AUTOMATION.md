# Management tools and supervised trials

**Optional autonomous mode only · 2026-12-27.** For ordinary T3 work use the [interactive workflow](../../agents/shared/WORKFLOW.md). All service prerequisites, isolation requirements, pilots and historical trial restrictions below apply only to the optional automation path. Never weaken its protections when it is used.

[Candidate receipts and limits](../execution/evidence/README.md) · Read-only GitHub permission verification only. No public sample, external sync, live team enrolment or AI runner activation.

[Team](TEAM.md) · [Delivery](DELIVERY.md) · [Execution fields](execution/unit.schema.json) · [Board](execution/board.json) · [Derived proposal](TASK-IMPORT-MANIFEST.json)

GitHub Issues and one private ProjectV2 are the proposed assignment system. Check effective plan, privacy, quota and organization permissions before adoption. No remote connection, actor grant, scheduler or live reservation exists. The local [registry](PROJECT-STATUS.json) owns execution.units. Roles, ordering and module views are derived. The export is a proposal. Never import the old 925 IDs as a second live backlog. Reconcile previousUnitMap and any prior node mappings first.

## Local commands

Run under Python 3.12 from docs/management/execution with UTF-8 and no bytecode. The verifier imports jsonschema (4.26.0 on the verification host). Treat an absent dependency as an unverified check. No other third-party package is required by these Python management scripts. Do not install dependencies without authority.

```text
python -B -X utf8 context.py PM PM-B1
python -B -X utf8 context.py T3 CREDIT-031-T007 --obligation 031:AC-01a
python -B -X utf8 context.py PM SUITE-001 --suite e2e/tests/critical/hr.spec.ts
python -B -X utf8 inspect_queue.py D2 --package PLAT
python -B -X utf8 prepare.py
python -B -X utf8 views.py
python -B -X utf8 check_docs.py
python -B -X utf8 verify.py
python -B -X utf8 import_plan.py fixture-export.json
```

A focused lookup requires an exact role and unit. Select one obligation or suite. The local tool rejects unrelated IDs and changed suite hashes. Review traces are discovery leads, never approval or evidence of execution. Treat `verify.py` as validating the 04.2 snapshot. Refresh the evidence after authorized changes and keep previous receipts.

Use `check_docs.py --migration-snapshot` only on the original pre-publication checkout. This additionally verifies the exact bytes of retained files including ignored private recovery material. A fresh clone must never need those private files for ordinary verification.

prepare.py compares an existing manifest and creates only a missing one. For authorized refresh preserve the current export, review build(registry) differences, explicitly replace only the derived manifest and run views.py --write. Recheck before publication. Duplicate keys, partial exports, ambiguous IDs, in-flight items or changed identity require reconciliation. Never retry uncertain writes blindly.

## Phase 04.4 backlog

INF-01 through INF-25 are reconstructed planning IDs under OPS for administrative intake. The final pilot needs Phase 04.5 authority. The 04.1 reader had 40 PM conditions, 10 incomplete gate projections, 27 incomplete correction projections and 15 scope differences. The revised local records carry the exact conditions. A remote adapter still needs complete round-trip and migration tests. The mock bridge can nominate a conflicting candidate that the coordinator rejects. Production selection must share the claim predicate and recheck under one transaction.

Use [capabilities](execution/capabilities.json), [Codex template](execution/codex.template.toml) and [stdio template](execution/mcp.template.json) only after explicit client approval. Never store tokens here. Bind read to authenticated private-project and repo scopes. Grant item updates only to authorized holders, project setup separately, never deployment or secret access. Verify revocation, out-of-role denial and redaction. The local CLI role argument is not authentication. Coordinator fixture events have no live effect.

## Concurrency and recovery contract

One local filesystem lock protects the JSON fixture, with atomic replacement, monotonically versioned events and retained evidence. A repeated operation ID with the same payload returns the stored receipt. Conflicting payloads fail closed. This is neither a distributed lock nor a trusted identity service. Never use a shared network filesystem for production coordination.

Fixture parameters are illustrative. Lease 60 seconds, refresh before 20 seconds elapse for longer work. The sample tick is short and synchronous. A live supervisor must own renewal independently, fence every external write, persist checkpoints, and stop the worker on a missed lease. Recovery requires PM inspection of the checkout, evidence, existing holder and uncertain operations. Expiry moves to BLOCKED, never directly to a new writer. Preserve uncommitted work and retained resource scope.

The fixture budgets 2,000 synthetic tokens, zero spend, two repair attempts and three shared review rounds. Stop at limits. Real quotas and operator budgets remain unconfirmed. Carry rounds across handoff, allow no extra round without explicit authority. Retry only safe transient reads with capped attempts and exponential backoff respecting Retry-After. Quarantine uncertain writes. On shutdown stop claims, checkpoint and park safely. On hard interruption fence and recover from the last durable event.

## Live prerequisites

Use one authorized event consumer per queue partition with a transactional shared lease store, authenticated actor mapping and idempotent outbox. Validate event ordering, grant expiry and storage durability. Worker hosts need isolated worktrees, approved model accounts, CPU, test slots and separate credentials. Limit concurrency by actual independent families, available resources and shared writers. Schedule via approved events or a bounded operator invocation. No implicit cron, continuous loop, paid service or assumption that MCP schedules work.

## Local 04.4 boundary

The published baseline has the offline fixture tools. The local trial adds separate management-only code. Never attach the JSON fixture coordinator or its bridge to real assignments. Keep the planning registry immutable during a run. Use the reviewed Project as human-facing task authority only after private activation. The SQLite trial is a single-host ownership and evidence service, with no live projection today. Never maintain two independent live status histories. Freeze writes on version disagreement and reconcile from a complete export before proceeding.

1. Reproduce only in isolation from the repository root. Use `python -B -X utf8 docs/management/execution/trial_checks.py` for disposable SQLite, privilege, recovery and stdio checks. Adding `--runner-check` needs a disposable clean `qa/t2/sync-check` worktree with `POSPAY_TRIAL_ROOT` and `POSPAY_TRIAL_SHA` pinned to the reviewed management commit and exercises a Python context assertion and an intentionally non-reading process under timeout. Use `github_sync.py --smoke` for a fake transport. Import preview requires an export of open, closed and archived identities. Default preview covers all units. `--pm-only` limits it to 40. Nothing here admits a real task.
2. Future operator only, after approval and separate review. Create a private OS account for the broker, use an ACL-restricted local state directory outside any checkout or sync folder. Deny agents direct DB, WAL, backup, mint, operator-file and repository admin access. Run `control.py --db ABSOLUTE_PATH --help`. Bootstrap once while isolated, enroll and approve the identified PM, mint only through a private non-logged channel. Load the reviewed catalog while paused, bind the digest to the exact approved checkout, back up, set a finite budget and verify holds. Preserve evidence of identity and family independently. Reject catalog drift. Rebuild only after audited migration of grants, epochs, retained writers, locks and outbox.
3. A trusted launcher starts `control_mcp.py --db ABSOLUTE_PATH --token-file PRIVATE_FILE` over stdio with a short-lived read or write grant. Do not use operator grants or tokens in arguments, repository config, task prompts or logs. Check initialize, tools/list, denied actions and revocation per client. Templates for the original reader do not activate this service. Use a broker boundary before granting untrusted agents access to the host. File permissions under one shared OS user cannot enforce team isolation.
4. One explicitly approved invocation of `dispatch.dispatch` checks SHA, role branch, catalog, eligibility and files, then obtains a lease and passes the focused packet on stdin to a pinned executable. A successful exit is a checkpoint requiring review. Restrict the command, paths, network, children and spend independently at OS/provider level. The process timeout and local budget cannot enforce a provider bill or sandbox child writes. No unattended invocation, recursive launch or paid account is approved.
5. On interruption pause, stop the exact child tree, retain the writer fence, inspect changed files and checkpoint, recover the expired lease, then reconcile before fresh admission. Back up outside a write transaction. Exercise restore on a copy, rotate grants, verify audit continuity and quarantine old writers. Resolve ambiguous creates by remote marker lookup first. Only an operator's verified absence decision permits a single retry. Never run multiple publishers. Use a separate evidence set per candidate SHA for `delivery_check.py`. A supplied receipt needs independent provenance checks against live GitHub and CI before closure.

Pending live work includes a private issue target, scoped Project credentials, private sample, status and field reconciliation, provider and isolation enforcement, event scheduling, authenticated external review and CI receipts, end-to-end outage recovery and the separately approved pilot. Local checks grant none of these permissions.

## Controlled recovery for the selected baseline

A release, including a successful single-process checkpoint, quarantines the writer. A PM inspects the final worktree, diff, process exit and evidence, then reconciles the retained writer before any new admission. Expired leases need recovery first. A stale runner cannot release a newer epoch. Lease loss requires PM intervention even when child work produced a result.

A catalog hold is deliberately distinct from an operational block. Use the trusted operator machine with a reviewed replacement registry and recomputed manifest. Pause, back up and clear outstanding leases, quarantine and retained writers through the applicable human gates. The PM-only `adopt-resolution` command accepts one reviewed BLOCKED to BACKLOG change with blockers cleared, the exact prior list, expected new catalog digest, unit and decision evidence. It verifies the entire prior digest and preserves operational BLOCKED. PM admission is separate and rechecks all parents and policy holds. Other catalog changes still need controlled migration. No actual hold was released by this exercise.

The DDL family is frozen by policy. The operator migration command requires the approved clean master checkout and head, matching journal and catalog, active writer and free next number. The PLAT overlap and 0192 fence remain hard stops. No administrative shortcut releases them. Require a separately approved, reviewed replacement of the freeze after handover. The reservation is not production history.

GitHub validation uses the published GraphQL schema and isolated transport fixtures only. Read permissions remain insufficient for Projects. Do not publish any issue. Absence of evidence for a required CI check must fail closed. The browser and MCP fixtures never stand in for real team credentials.

Projection queues are partitioned by the authenticated role of the target unit at enqueue, claim and completion. Only PM may handle unscoped messages or resolve uncertain delivery. A role reservation does not confer GitHub credentials. Recheck the remote marker after an interrupted request before allowing a retry.

## Candidate control checks

- Run [contract.py](execution/contract.py) with one unit ID or `--check` for offline coverage. Unverified paths are leads. [Route suggestions](execution/route.py) require explicit eligible provider/model pairs. [Routing rules](../../agents/shared/MODEL-ROUTING.md) still apply.
- [MCP](execution/control_mcp.py) exposes status, assigned_tasks, task_context, next_eligible, claim, heartbeat, checkpoint, submit, review, verify and release. Status accepts no role selector. Counts reflect only the authenticated role, including PM. Operator grants stay outside the bridge.
- [Dispatch](execution/dispatch.py) validates the catalog at claim. Renewal checks capacity and pause in the same transaction. Only the caller's exact unexpired epoch is excluded from occupancy. A stale worker cannot recover authority through a new session. Quarantine until PM reconciles files and evidence.
- Run [isolated controls](execution/trial_checks.py) with a disposable local store. Read, write and operator separation, fencing, outbox uncertainty, negative review, independent retest and recovery are local experiments. The GitHub transport and CI evidence are fixtures. Never grant agents direct access to the store, trust a role string or place SQLite on a network share. A separate protected operator process and isolated OS principals are prerequisites for real multi-agent activation.
