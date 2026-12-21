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
