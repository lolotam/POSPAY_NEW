# Recovery ledger and migration queue
> Transfer evidence only. Retain recovery restrictions. Do not dispatch from this historical queue. Use [the independent workspace register](../../management/COORDINATION.md) and [current policy](../../delivery-pipeline.md).
[Manager](00-PROJECT-MANAGER.md) · [First actions](NEXT-ACTIONS.md)

**As of 2026-12-21.** Source `main` and the local tracking ref both pointed to `073217ebf7630c732bbaa5e9e97dcef200610f1c` before this documentation change. Historical local hashes identify checkpoints on the outgoing machine, **not fetchable promises**. Do not confuse an old commit on `main` with the uncommitted changes sitting on top of it.

## Verify what the clone contains

Inspect the checkout without printing remote URLs containing credentials. Confirm the repository is `lolotam/POSPAY_NEW` and the intended branch is `main`. These checks are read-only:

```powershell
git status --short --branch
```

```powershell
git remote
```

```powershell
git rev-parse HEAD
```

```powershell
git branch --all --verbose --no-abbrev
```

With authorized GitHub access, reconcile the live PR list against the snapshot:

```powershell
gh pr list --repo lolotam/POSPAY_NEW --state open --json number,baseRefName,headRefName,headRefOid,isDraft
```

A fresh clone may only have `origin`. The project requires the verified `pospay` remote for pushes. If missing, have the authorized operator configure it; do not assume `origin` is interchangeable or change an existing remote to bypass a restriction. A shallow or single-branch clone may not contain other published refs. Check the remote before declaring a branch lost.

## Published work at the snapshot

| PR | Head branch | Head | Status at handoff |
| --- | --- | --- | --- |
| [393](https://github.com/lolotam/POSPAY_NEW/pull/393) | `feat/019-service-charge` | `55bc639b` | Open; older than the local restaurant branch |
| [395](https://github.com/lolotam/POSPAY_NEW/pull/395) | `test/appt-post-order` | `b2e5c66b` | Open; confirm review and CI before any decision |
| [396](https://github.com/lolotam/POSPAY_NEW/pull/396) | `claude/wizardly-perlman-61436a` | `07c6ad6f` | Open; last known CI red, not cleared for merge |
| [161](https://github.com/lolotam/POSPAY_NEW/pull/161) | `codex/landing-scrollcraft` | `3cf08e78` | Draft; outside the active transfer queue |

## Recover from the outgoing workspace

Counts below are inspection notes, not an instruction to commit every file. For each row, check whether a later reviewed checkpoint has already superseded it.

| Owner | Branch and local HEAD | Not supplied by cloning `main` |
| --- | --- | --- |
| Salon | `feat/032-payroll-foundation` · `073217eb` | 15 changed/untracked files including SQL, schema, tests and transaction helper |
| Salon | `test/credit-overpay-receivable` · `54827868` | Local commit and five modified files, including the shared sale route |
| Restaurant | `feat/019-service-charge` · `3d9cc857` | Local commits beyond the PR plus four files listed in [the brief](05-RESTAURANT.md) |
| Restaurant | `feat/020-delivery-zones` · `9cdd4518` | Local work plus five document edits; corrected delivery tests were in a separate preview |
| Restaurant | `feat/021-customer-display` · `fa0bf410` | Local work plus four document edits |
| Restaurant | `feat/022-kitchen-stations` · `93299452` | Local work plus two document edits |
| Inventory | `inv/6.1-uom-b` · `f5305fc0` | Six commits ahead of the common ancestor, two code edits and four untracked tests |
| Inventory | `inv/6.8-customers-code` · `7b025bd8` | Local customer implementation and unresolved review notes |
| PM to assign | `lay-cash` · `31720681` | Separate payment-related changes overlapping the layaway files |
| PM to assign | `reports-day-boundary` · `0dac8e49` | 25 changed/untracked files, including the sales-period helper |
| PM to assign | `purchases-balance-due` · `0dac8e49` | 18 changed/untracked files, including the balance helper and tests |

Also preserve untracked QA notes, relevant local review history and sanitized test evidence separately. The [payments handover](../PAYMENTS_STAGE3_HANDOVER.md) is context, not a transfer of those worktrees. Temporary model drafts are not approved implementations. Never commit raw provider logs, private settings, personal paths, customer information, backups or credentials.

## Transfer protocol

1. Outgoing lead: stop at a safe checkpoint. Record branch, base, full HEAD, staged and unstaged diffs, and the explicit untracked file list. Never reset, stash, clean or delete to make the tree look ready.
2. With publication approval, preserve reviewed work on its own branch or arrange an approved private transfer. Include the necessary untracked source and tests after inspection. A Git bundle of commits alone does not capture unstaged changes. Never publish raw workspace archives. This docs PR does not authorize publishing implementation branches.
3. Receiving lead: compare the transferred full SHA, file list and hashes, including untracked files. Reconcile with the latest `main` in a dedicated clean worktree. If evidence is missing, name the gap and stop only dependent writes. Never replace the outgoing work by regenerating it silently.
4. PM: record source release and receiving acknowledgement, then grant one writer. Resolve overlaps before release: payroll/restaurant/customer schema and cleanup, branch manifest, POS and sales, accounting, reports, and Inventory versus `lay-cash` line insertion.

## SQL allocation

The [journal](../../../drizzle/meta/_journal.json) ended at `0184_uom_legacy_lines_unguarded`. At the snapshot, 019 had conditional first claim to `0185`; 032 followed if the order held. Other `0185` files are **provisional**, not simultaneous reservations. No final number was allocated to 020–024 or 6.8 by this handoff.

Before consolidation, request the next number from the manager using current `main`, the delivery order and all pending candidates. Rebase only a preserved branch using the approved project workflow. Reconcile the SQL filename, journal index/tag, increasing `when`, snapshot ID and `prevId` against the actual predecessor. Never edit an applied migration or copy an unrelated branch's snapshot. Run numbering checks and verify schema drift, fresh replay and upgrade behavior in an approved test environment. Report data changes explicitly. Reconfirm order before merge.
