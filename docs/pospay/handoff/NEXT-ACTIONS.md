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
