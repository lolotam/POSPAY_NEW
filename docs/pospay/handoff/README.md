# PosPay handoff: start here after cloning

**Snapshot: 2026-12-21, Kuwait time.** Last verified product baseline: [`073217eb`](https://github.com/lolotam/POSPAY_NEW/commit/073217ebf7630c732bbaa5e9e97dcef200610f1c) on `lolotam/POSPAY_NEW` `main`. This documentation lands later. Use current `main`, not a reset to that commit.

A clone transfers versioned files, **not** running CLI conversations, local branches, untracked tests, credentials, approvals, schedules or test databases. In particular, it does not contain the latest payroll, restaurant or inventory implementation checkpoints listed below. Do not start a second implementation because a file is missing.

## First message for the new manager

On T3 or another host, open **one** session at the repository root on the latest `main`.
Cloning does not launch agents. After the owner designates the receiving manager, give that session this prompt:

> Act as the PosPay project manager for this checkout. Read AGENTS.md, CLAUDE.md, the constitution and docs/pospay/handoff/README.md, then follow 00-PROJECT-MANAGER.md. Verify the repository, current main and active PR heads. Reconcile available and missing work against BRANCHES-AND-MIGRATIONS.md. Create or resume exactly one read-only intake session per role in the roster, using each linked brief. If this host cannot create persistent sessions, return the six launch prompts for the operator instead. Report coverage, blockers and next actions in Arabic. Do not start implementation, duplicate a local writer, run migrations, push, merge or deploy during intake.

## Roster: one manager and six leads

| Stable session label | Read this brief | First responsibility |
| --- | --- | --- |
| `PosPay-PM` | [00 Project manager](00-PROJECT-MANAGER.md) | Verify the transfer, own assignments and decide readiness |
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
4. [Next actions](NEXT-ACTIONS.md): sequence the first check-in, restore work and decide when to release each lane.

Read the [constitution](../../../.specify/memory/constitution.md), [repository pipeline](../PIPELINE.md) and the assigned station's spec, plan and tasks before editing. Treat this as a dated transfer record, not a grant of permissions. Verify newer decisions and merged work before relying on any status here. No cloud environment, model account, cross-session transport or production access is presumed.
