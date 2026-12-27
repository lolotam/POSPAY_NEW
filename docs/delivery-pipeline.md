# Unified delivery pipeline (G4 / G8 — 2026-12-25)

**Owner decision · 2026-12-27.** The [interactive T3 workflow](../agents/shared/WORKFLOW.md) governs ordinary assignment, workspace reuse and coordination. It supersedes older mandatory orchestration and per-task provisioning instructions only. Use [dynamic model routing](../agents/shared/MODEL-ROUTING.md) within the family and review constraints below. Keep engineering thresholds, preimplementation review where applicable, independent verification, review limits, CI, G4 and G8.

Binding delivery policy for POSPAY_NEW, owner-ratified on 2026-12-25. `G4` sets the Release 1.0 Core scope and the routine merge authority. `G8` is the hard gate for production and irreversible actions. The policy guides agents; it does not configure branch protection, provision models or activate deployments.

## Scope

- The manager classifies and starts each task as `Light`, `Medium` or `Heavy` automatically. Record the tier, reason, scope, acceptance checks and exceptions in the brief and the PR. Reclassify when risk changes. Ask the owner in Arabic about unresolved business choices, exceptions or reserved actions. Carry the review count forward on handoff or rebase.
- This policy supersedes earlier dated tier cards, model routing tables, review counts and routine merge instructions. It still respects `.specify/memory/constitution.md`, project checks, release constraints and explicit holds.

## Release 1.0 Core scope (G4, 2026-12-25)

- **Release 1.0 Core:** Salon + Restaurant (`021–024`) + Core Store/Inventory + Ops/go-live.
- **Post-launch:** non-core add-ons are strictly post-launch and must not block Release 1.0 go-live.

## Choose the highest applicable tier

| Tier | Examples and exclusions | Required work |
| --- | --- | --- |
| Light | Documentation, translation and isolated visual changes up to roughly 150 lines. Excludes application logic, API, dependencies, CI changes, databases, money and access controls. | The manager may implement directly. Write a short scope, check claims and links or affected views, then run applicable CI. Docs need no mandatory model review; other `Light` changes get one cross-family `--read-only` review. |
| Medium | Ordinary features, forms, search, bounded refactors, routine bug fixes and CI setup outside sensitive paths. | A proportionate specification and plan, an independent test author, project checks and dual independent cross-family `--read-only` review. |
| Heavy | Money, stock accounting, authentication, permissions, tenant isolation, security, schema changes, long jobs, destructive data changes and production infrastructure. | Full specification, rollout and recovery plan, a cross-family plan debate before implementation, an independent test author and dual independent cross-family `--read-only` review. Include failure, integration, isolation and rollback checks as applicable. |

Risk overrides size: a one-line payment change is `Heavy`. Difficult implementation routes directly to `GLM 5.4 High` or an available non-exhausted option.

## People and models (Active Cross-Family Stack)

Before delegation, check provider access, the exact model ID and the supported effort. Exclude exhausted or unavailable providers explicitly rather than failing silently. Record actual selections and gaps; never claim an unavailable tool ran. If a role's list is exhausted, escalate to the owner through an Arabic decision card and continue independent work.

| Responsibility | Order and boundaries |
| --- | --- |
| Orchestration | `Gemini Neon Orchestrator` (`gemini-pro-orchestrator-neon`) → `GPT-6.2 Sol High` → `GLM 5.4 High`. The manager coordinates scope, acceptance criteria, ownership, CI and delivery. |
| Specification and plan | `GPT-6.2 Sol High` / `Gemini 4 Neon High`, with a cross-family debate on `Heavy`. Resolve objections before implementation. |
| Application implementation | `GLM 5.4 High` / `Gemini 4 Hydrogen` / `DeepSeek v4.1 Flash`. Exclude exhausted or unavailable providers explicitly rather than failing silently. Route difficult work or repeated failed fixes to `GLM 5.4 High` or an available non-exhausted option. Check model-family compatibility before delegation. Because the default `Medium` and `Heavy` dual review uses `GPT-6.2 Sol High` + `Gemini 4 Neon High`, route `Medium` and `Heavy` implementation outside both `GPT` and `Gemini` (use `GLM 5.4 High` or `DeepSeek v4.1 Flash`) whenever `Gemini 4 Neon High` is one of the two reviewers. Use `Gemini 4 Hydrogen` on `Medium` or `Heavy` only when the `Gemini` reviewer is substituted with an independent non-`Gemini`, non-`GPT` family (such as `GLM 5.4 High` or `DeepSeek v4.1 Flash`). Escalate to the owner through an Arabic decision card when no compatible implementer and dual-reviewer set is available. |
| Independent test author (`Medium` and `Heavy`) | A model family distinct from the implementer, for example `Gemini Helium` / `DeepSeek v4.1 Flash` / `GPT-6.2 Sol`. Never use the implementer's model family, even under a different provider. Keep a separate session. The author starts from the specification and acceptance criteria and owns the test changes, including regressions and the expected failure and success proof; the implementer owns production code only. |
| Independent review (`--read-only`, cross-family) | Dual independent cross-family `--read-only` review is required on `Medium` and `Heavy` PRs (default: `GPT-6.2 Sol High` + `Gemini 4 Neon High`; both outside the implementer's model family). Both reviewers must always be outside the implementer's model family, never the same family: enforce the pre-delegation compatibility check or substitute the colliding reviewer, and escalate to the owner through an Arabic decision card if no compatible pair is available. GitHub `@codex review` is optional when quota is available and never blocks merge when quota-exhausted if dual independent cross-family review passed. |

Spec Kit is proportionate for `Medium` and full for `Heavy`: `specify → clarify → plan → tasks → analyze → implement`.

## Review and merge

1. Run the relevant code, documentation and test guards, the project checks and the real PostgreSQL `18.7` QA gates where applicable. Open a scoped PR that records the actual commands, the failures and the `Not verified:` omissions.
2. For `Medium` and `Heavy`, collect both independent cross-family `--read-only` reviews on the same revision (default: `GPT-6.2 Sol High` + `Gemini 4 Neon High`; both outside the implementer's model family), plus the optional `@codex review` when quota is available, and combine the findings into **one shared round**. Verify evidence, deduplicate and send the fixes together to the respective authors. Never count CI reruns as reviews or reset the round counter on push, rebase or handoff.
3. Allow at most **three shared rounds**. Ask the owner through an Arabic decision card before each additional round. Stop early when clear and the minimums are met. **P0/P1** findings and failed mandatory checks block merge at any round. File a linked GitHub issue with impact and acceptance criteria for each safely deferred **P2/P3**. Escalate unresolved blockers. A missing required review is not a pass; an optional `@codex review` skipped because the quota is exhausted never blocks merge once dual independent cross-family review passed.
4. Verify the latest PR head, the current base, mergeability and the required results immediately before the merge. Record the tested commit. Missing, pending, failed, cancelled or unexpectedly skipped checks are not green. Respect the documented path filters (`docs/*` and `*.md`-only PRs skip code jobs in `.github/workflows/ci.yml`, while `ci-gate` itself still runs and must pass).
5. **Routine merge authority (`G4`):** managers may merge routine code and docs PRs once applicable CI, required reviews (none mandatory for docs; one cross-family `--read-only` review for other `Light` changes; dual independent cross-family `--read-only` review for `Medium` and `Heavy`), and real PostgreSQL `18.7` QA gates (where applicable) pass and no hold applies.
6. **Owner-gated production and irreversible actions (`G8` — hard gate):** explicit owner approval (`G8`) is **ALWAYS required before** manual production deployments; applying production database migrations or cutovers (`PG 16 -> 18`); changing Dokploy or production settings, `autoDeploy` or environment variables; secret rotation or disclosure; new spend; or irreversible data destruction. If a merge would apply a production migration or trigger an active `autoDeploy` production deployment, obtain that explicit owner approval (`G8`) first. Preserve the backup, staging and recovery procedures. Never change deployment settings or lift a hold by inference.
7. Report the PR, the tested commit, the CI and review dispositions, the deferred issues, the remaining work and the next recommendation in Arabic. Distinguish merged code from a verified deployment.

## Repository requirements

- The [constitution](../.specify/memory/constitution.md) (`v1.1.1`) prevails on every engineering, tenancy, money, migration, UI, secret-safety and spec-driven principle (`I`–`VII`) not explicitly updated by the owner's 2026-12-25 `G4`/`G8` decision. Preserve the [station rules](pospay/PIPELINE.md), the [team handoff](pospay/handoff/README.md) and the [ci-gate](../.github/workflows/ci.yml).
- Every new station uses full Spec Kit. Docs require no mandatory model review under Constitution VII (coordinators may still run dual review on governance changes); other `Light` changes require one cross-family `--read-only` review; `Medium` and `Heavy` require dual independent cross-family `--read-only` review (default: `GPT-6.2 Sol High` + `Gemini 4 Neon High`; both outside the implementer's model family), with cross-family debate on `Heavy`. `@codex review` is optional when quota is available and non-blocking when exhausted.
- Under the constitution's own **Development Workflow** clause (`docs/pospay/PIPELINE.md` holds the live model routing) and **Governance** clause ("until the owner decides otherwise"), the owner-ratified 2026-12-25 `G4`/`G8` decision governs active model routing and the optional non-blocking `@codex review` (it never blocks merge when quota-exhausted and dual independent cross-family `--read-only` review passed) immediately. A separate `/speckit-constitution` PR is required to sync the `v1.1.1` wording of Section VII (its dated spec-author and per-family reviewer examples and its GitHub review-bot wording) and of Development Workflow.
- Reviewers must always be outside the implementer's model family. The lead commits; the PM numbers migrations and merges. Push **only** to the `pospay` remote (never `origin`). Maintain the cutover freeze, tenant isolation, money invariants and read-only production controls, and keep Ops post-deploy verification separate.
