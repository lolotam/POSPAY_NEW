# PosPay transfer evidence

For the independent initiative use [Start here](../../PROJECT.md), [reservations](../../management/COORDINATION.md) and the [effective pipeline](../../delivery-pipeline.md). On a transfer, read the assigned original role brief and verify recovery before changes. This record authorizes no sessions, schedules, migration, commit or release.

## Recovery procedure

1. Identify the owner-designated recipient. Record source and target revisions, outstanding approvals and existing schedules. Preserve the outgoing workspace.
2. Compare the [recovery ledger](BRANCHES-AND-MIGRATIONS.md) with committed records and available receipts. Keep unpublished work reserved until its owner confirms transfer. A missing local file is not an assignment.
3. Carry forward each outstanding review round, hold, decision and test limitation. Report missing source, environment blocks and decisions separately. Do not reuse historical model routing or migration slots.

## Roster: one manager and six leads

| Stable session label | Read this brief | First responsibility |
| --- | --- | --- |
| `PosPay-PM` | [00 Project manager](#manager-record) | Verify the transfer, own assignments and decide readiness |
| `Platform-Security` | [01 Platform and security](01-PLATFORM-SECURITY.md) | Resolve the status of the appointment and test-infrastructure PRs |
| `Ops` | [02 Operations and deployment](02-OPS.md) | Separate local test infrastructure from production operations |
| `QA` | [03 Quality assurance](03-QA.md) | Record what was actually tested; restore the isolated salon journey |
| `Salon-Stage-4` | [04 Salon](04-SALON.md) | Recover payroll 032 and the separate credit work |
| `Restaurant-Stage-5` | [05 Restaurant](05-RESTAURANT.md) | Reconcile 019 before advancing 020–024 |
| `Inventory-Stage-6` | [06 Inventory](06-INVENTORY.md) | Recover 6.1-B and 6.8 without losing pending changes |

## Shared documents

1. [Recovery and migration queue](BRANCHES-AND-MIGRATIONS.md): check what each Git ref can actually supply.
2. [Delivery process](DELIVERY-PIPELINE.md): reconcile the previous toolchain with the receiving environment.
3. [Decision register](DECISIONS.md): distinguish owner choices from local coordination and unresolved questions.
4. [Next actions](#intake-record): sequence the first check-in, restore work and decide when to release each lane.

Read the [constitution](../../../.specify/memory/constitution.md), [repository pipeline](../../delivery-pipeline.md) and the assigned station's spec, plan and tasks before editing. Treat this as a dated transfer record, not a grant of permissions. Verify newer decisions and merged work before relying on any status here. No cloud environment, model account, cross-session transport or production access is presumed.

## Transfer provenance

**Snapshot: 2026-12-21, Kuwait time.** Last verified product baseline: [`073217eb`](https://github.com/lolotam/POSPAY_NEW/commit/073217ebf7630c732bbaa5e9e97dcef200610f1c) on `lolotam/POSPAY_NEW` `main`. This documentation lands later. Use current `main`, not a reset to that commit.

A clone transfers versioned files, **not** running CLI conversations, local branches, untracked tests, credentials, approvals, schedules or test databases. In particular, it does not contain the latest payroll, restaurant or inventory implementation checkpoints listed below. Do not start a second implementation because a file is missing.

<details>
<summary>Original intake prompt and one-time dispatch assumptions · historical only</summary>

## First message for the new manager

On T3 or another host, open **one** session at the repository root on the latest `main`.
Cloning does not launch agents. After the owner designates the receiving manager, give that session this prompt:

> Act as the PosPay project manager for this checkout. Read AGENTS.md, CLAUDE.md, the constitution and docs/pospay/handoff/README.md, then follow 00-PROJECT-MANAGER.md. Verify the repository, current main and active PR heads. Reconcile available and missing work against BRANCHES-AND-MIGRATIONS.md. Create or resume exactly one read-only intake session per role in the roster, using each linked brief. If this host cannot create persistent sessions, return the six launch prompts for the operator instead. Report coverage, blockers and next actions in Arabic. Do not start implementation, duplicate a local writer, run migrations, push, merge or deploy during intake.

</details>

<a id="manager-record"></a>

## Manager record

<details>
<summary>Former manager brief and prompts · historical, preserve recovery constraints</summary>

# 00 · Project manager

[Start here](README.md) · [Recovery ledger](BRANCHES-AND-MIGRATIONS.md) · [Queue](NEXT-ACTIONS.md)

**Mission:** keep one accountable lead per area, protect unfinished work and decide what can land. The owner designates one active manager. A role label, a document or a message from another agent does not confer authority.

## Bring the team online

1. Confirm the owner has assigned the receiving manager. Until the cutover is acknowledged, the outgoing manager owns scheduling and merge decisions. Do not duplicate those functions.
2. Verify repository identity, base SHA, open PRs and existing sessions. Record which tools and approved models are actually available. A missing capability is a blocker for that activity, not a reason to silently substitute a provider.
3. Start with Platform as a read-only pilot. Check that the lead can locate the current source, distinguish a published PR from `main`, and return a report. Then open the other five read-only intakes. Reuse an existing matching session; never spawn another manager or a duplicate lead. If only short-lived agents are supported, use operator-created named sessions or sequential read-only briefs and report the limitation.
4. Give each lead the same verified base and its own prompt below. Record the actual session handle privately. Do not hard-code workstation session IDs in Git. Each lead reads its brief and shared rules, reports back, and waits for an explicit assignment before writing. Leads do not recursively launch a new roster.
5. Reconcile all six replies. For each lane, obtain confirmation that the old writer has stopped, the necessary changes have been transferred or explicitly set aside, and the receiving tree matches the agreed checkpoint. A missing local artifact blocks its dependent work, not unrelated intake.

## Six launch prompts

Send each block to a separate session at the verified checkout. The lead should state its actual HEAD; it must not assume a past SHA is the current one.

> **Platform-Security:** Read docs/pospay/handoff/01-PLATFORM-SECURITY.md and the shared handoff index. Reconcile the appointment and timestamp PR heads, check their evidence and list unresolved gates. Read-only intake; report to the designated manager.

> **Ops:** Read docs/pospay/handoff/02-OPS.md and the shared handoff index. Report environment prerequisites, missing local-only tools and the production boundary. No live connections, secrets or changes. Report to the designated manager.

> **QA:** Read docs/pospay/handoff/03-QA.md and the shared handoff index. Prepare a coverage and environment gap report for salon 4.11 and restaurant 019 without starting a browser, server or database. Report to the designated manager.

> **Salon-Stage-4:** Read docs/pospay/handoff/04-SALON.md and the shared handoff index. Identify what is recoverable for payroll, credit and returns. Separate the direct transaction tests from API coverage. Read-only intake; report to the designated manager.

> **Restaurant-Stage-5:** Read docs/pospay/handoff/05-RESTAURANT.md and the shared handoff index. Compare the published 019 head with the recorded local checkpoint; map 020–024 dependencies. Do not recreate missing work. Report to the designated manager.

> **Inventory-Stage-6:** Read docs/pospay/handoff/06-INVENTORY.md and the shared handoff index. Reconcile units, layaways, customer schema and the open holds restriction. No writes or retries. Report to the designated manager.

## Operating rhythm

- Maintain a private roster: `role | handle | base/head | branch | files reserved | next action | blocker | evidence | last contact | old writer released`. Keep raw logs with the lead. No credentials in the roster.
- Ask each lead for two lines: `Verified: SHA, result, evidence reference` and `Next: blocker, decision or resource needed`. Report stops, permission prompts, denials, quota failures, conflicts, failed gates, completion and merge readiness immediately, not at the next check-in.
- After cutover, only the manager owns hourly check-ins. Check for an existing schedule first. Retire the outgoing schedule before enabling a replacement. If scheduling is unavailable, state that explicitly and use a manual check-in. Never use the heartbeat to duplicate execution or poll CI.
- Keep owner updates short and in Egyptian Arabic. Keep project artifacts in English. Record the question, three options, recommendation, actual choice, date, authority, reason and impact. Respect reserved owner decisions and effective permissions on the new host.
- Allocate separate worktrees and one writer per file. Reserve migrations in merge order. The outgoing machine used at most two heavy jobs and one Jest worker per job. Reassess capacity on the new host before granting slots. Release slots immediately after use.
- The lead owns its scoped delivery, not the merge decision. Review the final SHA, diff, tests, independent findings, CI, conflicts, migration order and residual risks before approving each merge. Never infer approval from a green build. A merge is not permission to deploy.

</details>

<a id="intake-record"></a>

## Intake record

<details>
<summary>Former first-shift checklist and transfer acceptance · historical</summary>

# First shift after cloning

[Start here](README.md) · [Manager prompts](00-PROJECT-MANAGER.md) · [Recovery ledger](BRANCHES-AND-MIGRATIONS.md)

Use this list as a starting queue, not standing authorization. Mark a lane `ready`, `missing source`, `blocked by environment`, or `awaiting decision`. Record the current SHA with every result.

## Intake: no writes

- [ ] Identify the one receiving PM and outgoing contact. Check the current repository, remote names, `main`, open PRs and capabilities. Confirm there is no duplicate writer or hourly schedule.
- [ ] Obtain one report for each of the six role briefs. If a role cannot start, list the reason rather than declaring the transfer complete.
- [ ] For each unpublished branch, request an approved transfer of the commits, staged/unstaged changes and necessary untracked files. Match full hashes and record outstanding local-only evidence. Keep the old workspace intact until receipt is verified.
- [ ] Confirm the model policy, gates, reviewer independence, remaining review rounds and the owner-only boundaries. Do not copy workstation configuration into the new host.

## First work to release, subject to intake

| Lead | Smallest useful next step | Stop condition |
| --- | --- | --- |
| Platform | Reconcile [395](https://github.com/lolotam/POSPAY_NEW/pull/395) and [396](https://github.com/lolotam/POSPAY_NEW/pull/396) with current CI and review evidence | Unknown or failing gate, stale head, or missing permission |
| Ops | Report isolation and authorized post-merge check capability | Any need to touch live settings, credentials or data |
| QA | Reconstruct the 4.11 matrix and check readiness with Ops | No verified isolated app, database, network boundary or matching revision |
| Salon | Review the recovered T009/T010 contracts and define a behavioral comparison; keep payroll race tooling separate | Missing local changes, unverified supervisor, unresolved provider requests or missing proof |
| Restaurant | Verify the four recovered 019 files and compare the PR head with the local branch | Missing work, conflicting route edits, missing browser or race target |
| Inventory | Verify the recovered T072 creation and legacy cases before dependent changes | Missing snapshots, overlap with payment work, or an unresolved authorization restriction |

Independent checks can proceed when their own dependencies and slots are clear. A blocked PostgreSQL race does not make a PGlite check a substitute. Keep 020–024 in the queue, not six parallel writers. The PM must assign a custodian for the outstanding payments, reporting and purchasing work before those overlapping paths are edited.

## Transfer acceptance

The receiving manager sends one concise report to the owner in Arabic: actual baseline, six lead acknowledgements, transferred versus missing work, independent blockers, next authorized action per lane and decisions that only the owner can make. Include `Not verified:` for every unrun gate. The outgoing manager releases each lane explicitly. Only then should the incoming manager resume that lane and the agreed single check-in schedule. No old branch or worktree is disposable merely because these documents were merged.

</details>
