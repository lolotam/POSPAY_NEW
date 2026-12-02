# Delivery pipeline (owner decision, 2026-12-02)

Every roadmap station (one subtask of the roadmap) goes through these stages. Claude (the
session that talks to the owner) orchestrates: it writes the briefs, runs the gates, reviews the
results, commits, and opens the pull request. Implementers never commit.

Goal of the routing: keep Claude's quota for orchestration and judgement; heavy reading and typing
go to MiniMax, Codex and Antigravity (agy).

## Stages

| # | Stage | Model | CLI / skill | Fallback |
|---|---|---|---|---|
| 1 | Explore the code: which files and tables the station touches | MiniMax 3.1 | OpenCode (`opencode-delegate`, `--read-only`) | — |
| 2 | Spec and plan: what exactly is required, which files, what "done" means | astra 6.2, medium effort | Codex (`codex-delegate`, `--read-only`) | Fable 5.2, medium |
| 3 | Plan critique, one round (only for big, money or security stations) | astra 6.2, medium effort | Codex (`codex-delegate`, `--read-only`) | — |
| 4 | Write the code | MiniMax 3.1 flash, high effort | OpenCode (`opencode-delegate`) | gemini hydrogen 4, high (agy) |
| 5 | Write the tests (when MiniMax wrote the code) | gemini hydrogen 4 | agy (`agy-delegate`) | — |
| 6 | Gates | none (scripted) | see below | — |
| 7 | Review | gpt-6.2-sol, medium effort, with the four guard skills | Codex (`codex-delegate`, `--read-only`) | — |
| 7b | Debate on review findings (money and security stations only) | second model, e.g. argon | `debate-review` skill, agy lane | — |
| 8 | Fix review findings | MiniMax 3.1 flash, high effort | OpenCode (`opencode-delegate`) | see escalation |

Advisor for the orchestrator: Fable 5.2, medium effort.

The spec from stage 2 is saved as `docs/pospay/specs/<station>.md` and lands in the same pull
request as the station's code.

### Stage 6 gates

Run by the orchestrator, no model involved. All four must pass before review:

```
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

### Stage 7 review

The four guard lenses are `clean-code-guard`, `test-guard`, `docs-guard` and
`waleed-security-reviewer`. The reviewer reports findings only; it does not edit.

For money and security stations, the findings then go through the `debate-review` skill: a second
model from a different family argues each finding, and only findings that survive are fixed.
`debate-review` is a separate skill (installed at user level) that uses the delegate-skills relays
in `.claude/skills/` for its lanes.

### Stage 8 escalation

1. MiniMax 3.1 flash (high) fixes the findings.
2. If there are too many findings, or MiniMax does not fix them well, gemini hydrogen 4 (agy) takes
   over.
3. If hydrogen also fails, Sonnet 5.5 (medium) fixes them. The owner has authorized this step in
   advance.

After each fix round, rerun the stage 6 gates.

## Operating rules

- The reviewer is never from the same model family as the code writer.
- Implementers never commit or push. The orchestrator reviews the diff, reruns the gates and
  commits.
- Check each model label live before relying on it (`opencode models`, `agy models`, Codex
  config). The labels above are the owner's names for the models; the exact CLI ids may differ.
- When an agy account runs out of quota, stop and tell the owner. The owner switches accounts by
  hand; the orchestrator never touches logins.
- No implementer gets `--dangerously-skip-permissions` on agy for a write run.
- Database rules from the repository still apply: tests run on PGlite only; no `db:migrate`,
  `db:push`, `db:seed*` or `drizzle-kit` against any database.

## Trial and revision

This pipeline is on trial. After 2–3 stations have gone through it, the orchestrator reports what
worked and what did not, and this document is revised with the owner's decisions.

## Open points

- Who writes the tests when the code was written by the fallback (hydrogen 4) instead of MiniMax.
- The exact CLI id for "astra 6.2".
