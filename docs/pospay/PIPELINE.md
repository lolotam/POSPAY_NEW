# Delivery pipeline (owner decision, 2026-12-02)
> Routing, tier, review-count and routine merge directions are superseded by [the binding 25 December policy](../delivery-pipeline.md). Preserve applicable station safeguards, workflow and evidence. Do not dispatch using the older roster.
> **Historical — not active** (superseded by [unified delivery policy](../delivery-pipeline.md), G4 / G8 — 2026-12-25).

Every roadmap station (one subtask of the roadmap) goes through these stages. Claude (the
session that talks to the owner) orchestrates: it writes the briefs, runs the gates, reviews the
results, commits, and opens the pull request. Implementers never commit.

Goal of the routing: keep Claude's quota for orchestration and judgement; heavy reading and typing
go to MiniMax, Codex and Antigravity (agy).

## Current authority (G4 / G8 — 2026-12-25)

The owner directs harness-neutral coordination and `[skip ci]` on ordinary master checkpoints. Stage 6 and independent reviews remain applicable at their policy boundaries, and PR-to-main checks run on a head without skip instructions. Continue independent work while another criterion waits. See the current [CI scope](../delivery-pipeline.md#ci-scope-owner-decision-2026-12-27).

Use [incremental verification and batched final gates](../delivery-pipeline.md#incremental-verification-and-batched-final-gates) for local work and handoffs. Stage 6 remains mandatory at the prescribed boundary; this is not a waiver for any task, PR or delivery candidate.

Apply the [unified delivery policy](../delivery-pipeline.md) alongside the [constitution](../../.specify/memory/constitution.md) (v2.0.0, VII). Only [SAM-20270101](../delivery-pipeline.md#sam-20270101) overrides the default implementation and family rules for verified PM-admitted ordinary Medium Salon repairs until withdrawal, completion or `2027-01-02T00:00:00+03:00` exclusive. Its separate governance PR remains pending. Outside this exception the unified policy governs the active cross-family stack (`Gemini Neon Orchestrator` / `GPT-6.2 Sol High` / `GLM 5.4 High` / `Gemini 4 Neon High` / `Gemini 4 Hydrogen` / `DeepSeek v4.1 Flash` / `Gemini Helium`), independent test ownership, dual independent cross-family `--read-only` review (default: `GPT-6.2 Sol High` + `Gemini 4 Neon High`; both outside the implementer's model family; optional non-blocking `@codex review` when quota-exhausted), the 3-round shared review limit, P0/P1 merge blockers, linked GitHub issues for deferred P2/P3, routine merge gates (applicable CI, required reviews by tier, and real PostgreSQL `18.7` QA gates where applicable), and Release 1.0 Core scope. **Explicit owner approval (`G8`) is ALWAYS required before** manual production deployments, applying production database migrations or cutovers (`PG 16 -> 18`), changing Dokploy/production settings or `autoDeploy`/env vars, secret rotation/disclosure, new spend, or irreversible data destruction.

Retain the station process, Spec Kit workflow, Stage 6 gates, graphify briefs, `pospay` as the sole push remote, and operating boundaries below. All sections in this file marked `Historical — not active` (both tables and prose notes: the dated 2026-12-02 through 2026-12-12 intro routing note, staffing/CLI/model tables, legacy Stage 7 debate-review paragraph, advisor/escalation rules, trial note, and open points) are retained for archival context only and must not be reused for active routing, advisor, escalation, or availability claims; do not reuse obsolete model IDs.

> **Historical — not active** (superseded by [unified delivery policy](../delivery-pipeline.md), G4 / G8 — 2026-12-25): the stage table, advisor line, and stages 2/3 model-author note are superseded by `docs/delivery-pipeline.md`.

## Stages

| # | Stage | Model | CLI / skill | Fallback |
|---|---|---|---|---|
| 1 | Explore the code: which files and tables the station touches | MiniMax 3.1 | OpenCode (`opencode-delegate`, `--read-only`) | — |
| 2 | Spec and plan: what exactly is required, which files, what "done" means | astra 6.3, high effort | Codex (`codex-delegate`, `--read-only`) | astra 6.2, medium; then Fable 5.2, medium |
| 3 | Plan critique, one round (only for big, money or security stations) | astra 6.3, high effort | Codex (`codex-delegate`, `--read-only`) | astra 6.2, medium |
| 4 | Write the code | MiniMax 3.1 flash, default effort | OpenCode (`opencode-delegate`) | gemini hydrogen 4, high (agy) |
| 5 | Write the tests | gemini hydrogen 4 when MiniMax wrote the code; MiniMax 3.1 flash when hydrogen wrote it | agy (`agy-delegate`) / OpenCode (`opencode-delegate`) | — |
| 6 | Gates | none (scripted) | see below | — |
| 7 | Review | gpt-6.2-sol, medium effort, with the four guard skills | Codex (`codex-delegate`, `--read-only`) | — |
| 7b | Debate on review findings (money and security stations only) | gemini carbon 4, high (`gemini-4-carbon-high`), agy Ultra account | `debate-review` skill, agy lane | — |
| 8 | Fix review findings | MiniMax 3.1 flash, default effort | OpenCode (`opencode-delegate`) | see escalation |

Advisor for the orchestrator: Fable 5.2, medium effort.

Owner decision, 2026-12-12: new stations follow Spec Kit and the project constitution
(`.specify/memory/constitution.md`): `/speckit-specify`, then `/speckit-clarify` (or `grill-me` for a hard
design question), then `/speckit-plan`, `/speckit-tasks`, `/speckit-analyze` and `/speckit-implement`. The lead
runs the commands; see [unified delivery policy](../delivery-pipeline.md) for who drafts the spec and plan (superseding stages 2 and 3 above). Specs live in
`specs/NNN-<station>/` and land in the same pull request as the station's code. Stations specified before
2026-12-12 keep their `docs/pospay/specs/<station>.md` file.

### Stage 6 gates

> **G4 / CI.** Apply the [owner-approved CI scope](../delivery-pipeline.md#ci-scope-owner-decision-2026-12-27) to these four code gates. Every PR requires `ci-gate`.

Run by the orchestrator, no model involved. All four must pass before review:

```
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci  # B or fallback. For A use the related command in CI scope.
```

### Stage 7 review

The four guard lenses are `clean-code-guard`, `test-guard`, `docs-guard` and
`waleed-security-reviewer`. The reviewer reports findings only; it does not edit.

> **Historical — not active** (superseded by [unified delivery policy](../delivery-pipeline.md), G4 / G8 — 2026-12-25): `Medium` and `Heavy` PRs require dual independent cross-family `--read-only` review (not a single-review debate substitute), and verified `P0`/`P1` blockers always block merge until fixed.

For money and security stations, the findings then go through the `debate-review` skill: a second
model from a different family argues each finding, and only findings that survive are fixed.
`debate-review` is a separate skill (installed at user level) that uses the delegate-skills relays
in `.claude/skills/` for its lanes.

> **Historical — not active** (superseded by [unified delivery policy](../delivery-pipeline.md), G4 / G8 — 2026-12-25).

### MiniMax M4 as a second implementer (mcode)

Owner decisions, 2026-12-04: MiniMax M4 may be used as the implementer "in some cases", and all M4 work
runs through the MiniMax Code CLI (`mcode`), not OpenCode. The stage routing above is unchanged: MiniMax
3.1 flash on OpenCode stays the default for stages 4 and 8, and the spec, test and review models stay as
they are. The orchestrator chooses M4 for a run when one of these holds (the list is the orchestrator's
reading of "some cases", not the owner's wording):

- the slice is large or logic-heavy (many files, shared components, state or keyboard behaviour);
- MiniMax 3.1 flash is out of quota (HTTP 429) or timed out on the same brief;
- a fix round by MiniMax 3.1 flash did not clear the findings: try M4 once before the stage 8
  escalation hands the work to gemini hydrogen 4.

Dispatch, checked end to end on 2026-12-04 on a scratch repository:

```
node "<user home>/.claude/skills/mcode-delegate/scripts/relay.mjs" --brief <file> --cd <worktree>
  --out-dir <dir> --model minimax/MiniMax-M4 --effort high
  --mcode-path "<user home>/.minimax-code/mcode.cmd" --timeout 60m
```

(One command, shown on three lines.)

- `mcode` is not on `PATH` in orchestrator shells: pass `--mcode-path` or set `MCODE_CLI`.
- With `--effort`, the model must be named `minimax/MiniMax-M4`; `minimax_api/MiniMax-M4` is rejected.
  `result.json` reports `resolvedModel` `minimax_api/MiniMax-M4`, which is expected.
- `mcode exec` has no sandbox and no real read-only mode. `--permission smart` (the default) approves
  writes and deletes headlessly, and `--read-only` is advisory. Dispatch only into the session's own
  worktree with a clean tree, name the files the run may touch, and read `git status` and the diff after
  every run. Do not use `--permission full`.
- Effort: `high` for implementation, `max` only for a hard bug or a stuck fix round. Change it between
  runs, not within one.
- The test writer stays a different model from the implementer: when M4 writes the code, gemini
  hydrogen 4 writes the tests.

M4 has not been measured on a full slice yet; the first sessions that use it report how it did (time,
gates, review findings) to the project manager.

> **Historical — not active** (superseded by [unified delivery policy](../delivery-pipeline.md), G4 / G8 — 2026-12-25).

### Stage 8 escalation

1. MiniMax 3.1 flash (default effort) fixes the findings.
2. If there are too many findings, or MiniMax does not fix them well, gemini hydrogen 4 (agy) takes
   over.
3. If hydrogen also fails, Sonnet 5.5 (medium) fixes them. The owner has authorized this step in
   advance.

After each fix round, rerun the stage 6 gates.

> **Historical — not active** (superseded by [unified delivery policy](../delivery-pipeline.md), G4 / G8 — 2026-12-25).

## Routing update (owner decision, 2026-12-04)

The owner set the implementers and reviewers on 2026-12-04. These rows replace stages 4, 7, 7b and 8
in the table above; the other stages are unchanged.

| # | Stage | Model | CLI / skill |
|---|---|---|---|
| 4 | Write the code | MiniMax 3.1 flash (`minimax/MiniMax-M3.1-Flash`) | mcode (`mcode-delegate`) |
| 7 | Review | gpt-6.2-sol, medium effort, using the `waleed_general_reviewer` skill | Codex (`codex-delegate`, `--read-only`) |
| 7b | Debate on the review findings | Orchestrator (Argon) (`gemini-pro-orchestrator-argon`) | agy, `debate-review` skill |
| 8 | Fix review findings and PR (bot) findings | 1. MiniMax M4, medium effort (`minimax/MiniMax-M4 --effort medium`); 2. if that fails, Orchestrator (Argon) | mcode (`mcode-delegate`); agy (`agy-delegate`) |

- The owner named "argon medium". The agy account in use lists no argon model with an effort level,
  only `gemini-pro-orchestrator-argon`, which runs at its own default; the owner chose it on
  2026-12-04 until an argon medium label is available. Check `agy models` before each use.
- The owner's provider name for the flash model was `minimax_api/MiniMax-M3.1 Flash`; on mcode 0.8.2 the
  model is passed as `minimax/MiniMax-M3.1-Flash` (with `--effort`, the `minimax_api/` prefix is
  rejected) and `result.json` reports `minimax_api/...`. Both models answered through `mcode exec` at
  `--effort medium` on 2026-12-04.
- The reviewer reads the skill from `~/.agents/skills/waleed_general_reviewer/SKILL.md`; name that path
  in the review brief. The debate reviewer uses `debate-review` (installed for agy under
  `~/.gemini/skills`).
- Stage 7b now runs after every review, not only for money and security stations (the orchestrator's
  reading of the owner's message; the UI limit of two review rounds still applies, and one round is
  review plus debate).
- Owner decision, 2026-12-04 (later the same day): for multi-file component work (a slice that
  touches several components, shared UI or module sweeps such as P2.7–P2.19), stage 4 uses MiniMax M4
  (`minimax/MiniMax-M4 --effort high`) on mcode instead of MiniMax 3.1 flash. Reason: flash hit the
  60-minute cap twice in P2.6 and damaged code in batch 1. Flash stays the default for small,
  single-file slices.
- Tests (stage 5) are unchanged: gemini hydrogen 4 writes them when MiniMax wrote the code.
- Owner decision, 2026-12-05: MiniMax 3.1 flash at medium effort is the implementer for all code
  writing, stage 4 and stage 8 fix rounds alike, and it replaces M4 for multi-file work too
  (`mcode-delegate`, `--model minimax/MiniMax-M3.1-Flash --effort medium`). gemini hydrogen 4 high
  (agy) is used only as the fallback when a MiniMax run fails (quota, HTTP 429, timeout or error).
- Owner decision, 2026-12-06: the effort is now HIGH, and MiniMax 3.1 flash also takes the reading work.
  All code writing (stage 4), every fix round (stage 8), code exploration and file reading (stage 1, read-only
  runs) and refreshing the code graph (`graphify update .`) go to `mcode-delegate --model
  minimax/MiniMax-M3.1-Flash --effort high`. The orchestrator keeps briefs, judgement, gates and commits.
  gemini hydrogen 4 high (agy) stays the fallback only when a MiniMax run fails.
- OpenCode is no longer the implementer route. Its Go plan hit its monthly limit on 2026-12-04, and
  `opencode run` no longer accepts `--variant`.

> **Historical — not active** (superseded by [unified delivery policy](../delivery-pipeline.md), G4 / G8 — 2026-12-25).

## Verified model ids (smoke-tested 2026-12-02)

Each was run once through its relay in read-only mode on the same three-question brief; all seven
answered correctly and changed no file.

| Owner's name | CLI id | CLI version |
|---|---|---|
| astra 6.3 | `gpt-6.3-astra` (`--model`, `--effort high`; smoke-tested 2026-12-11) | codex-cli 0.177.1 |
| astra 6.2 | `gpt-6.2-astra` (`--model`, `--effort medium`) | codex-cli 0.172.0 |
| sol 6.2 | `gpt-6.2-sol` | codex-cli 0.172.0 |
| MiniMax 3.1 flash | `minimax-coding-plan/MiniMax-M3.1-Flash` | opencode 2.4.1 |
| MiniMax M4 | `minimax/MiniMax-M4` (`--effort medium` for fix rounds) | mcode 0.8.2 (`mcode-delegate`) |
| MiniMax 3.1 flash (mcode) | `minimax/MiniMax-M3.1-Flash` | mcode 0.8.2 (`mcode-delegate`) |
| gemini hydrogen 4 | `gemini-4-hydrogen-high` (also `-medium`, `-low`, `-xhigh`) | agy 1.5.22 |
| Fable 5.2 | `claude-fable-5-2` (Claude Code subagent, `model: fable`) | Claude Code |
| gemini carbon 4 | `gemini-4-carbon-high` (also `-medium`, `-low`; listed only on the agy Ultra account) | agy 1.5.22 |
| Orchestrator (Argon) | `gemini-pro-orchestrator-argon` (no effort variants; stages 7b and 8 since 2026-12-04) | agy 1.5.22 |

MiniMax on opencode 2.x takes no effort suffix: `minimax-coding-plan/MiniMax-M3.1-Flash#high` fails at once with `Variant unavailable` (2026-12-03). Dispatch it without `--variant`; MiniMax 3.1 flash therefore runs at its default effort, and no effort variant is set for this model.
OpenCode lists no non-flash MiniMax 3.1 on the coding plan, so stage 1 uses the flash model.

## Briefs

To save the implementers' quota, every brief starts from the code graph instead of letting the model
explore the repository from scratch:

1. Run `graphify update .` after pulling, so line numbers are current.
2. Query the graph for the station's symbols and files (`graphify query`, `graphify explain`, or the
   `graphify` MCP tools) with a narrow question and a budget of about 1500 tokens.
3. Paste the result (node names, files and line numbers) and the matching `GRAPH_REPORT.md` community
   lines into the brief, under a "Where the code is" heading.
4. Tell the implementer to read only those files first and to widen the search only if they are not
   enough.

`graphify-out/` is local and never committed.

## Operating rules

- The reviewer is never from the same model family as the code writer.
- Implementers never commit or push. The lead reviews the diff, reruns the gates and commits;
  the PM numbers migrations and merges.
- Check each model label live before relying on it (`opencode models`, `agy models`, Codex
  config). The labels above are the owner's names for the models; the exact CLI ids may differ.
- When an agy account runs out of quota, stop and tell the owner. The owner switches accounts by
  hand; the orchestrator never touches logins.
- No implementer gets `--dangerously-skip-permissions` on agy for a write run.
- Database rules from the repository still apply: database tests run on PGlite (`*.pglite.test.ts`) by default, with the constitution's narrow exception for local throwaway PostgreSQL concurrency tests (`*.pg.test.ts`) and approved isolated PostgreSQL `18.7` QA gates where applicable; never test against or run `db:migrate`, `db:push`, `db:seed*` or `drizzle-kit` against production or shared databases.

> **Historical — not active** (superseded by [unified delivery policy](../delivery-pipeline.md), G4 / G8 — 2026-12-25).

## Trial and revision

This pipeline is on trial. After 2–3 stations have gone through it, the orchestrator reports what
worked and what did not, and this document is revised with the owner's decisions.

> **Historical — not active** (superseded by [unified delivery policy](../delivery-pipeline.md), G4 / G8 — 2026-12-25).

## Open points

- The stage 7b debate needs the agy Ultra account signed in; Pro accounts do not list carbon.
  The owner replaced argon with carbon for this stage on 2026-12-02.
