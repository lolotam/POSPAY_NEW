# Delivery process for a receiving team
> Transfer evidence only. Retain recovery restrictions. Do not dispatch from this historical queue. Use [the independent workspace register](../../ISSUES.md) and [current policy](../../delivery-pipeline.md).
[Manager](00-PROJECT-MANAGER.md) · [Repository pipeline](../PIPELINE.md) · [Constitution](../../../.specify/memory/constitution.md) · [CI definition](../../../.github/workflows/ci.yml)

## Reconcile policy before dispatch

The checked-in pipeline contains earlier model choices. The table records the outgoing team's later owner-directed routing (2026-12-20/21), **not** a new host's credentials, tool availability or permission to send project content to providers. Confirm the effective owner policy and available tool IDs on the receiving host before dispatch. If policy conflicts remain, continue read-only intake and report the exact conflict. Do not silently use older fallbacks or lower effort.

| Responsibility | Outgoing assignment |
| --- | --- |
| Spec and implementation plan | Astra 6.3 xhigh fast via Codex, authoring `spec.md` and `plan.md` with Spec Kit |
| Tests first and fixes to tests | Gemini Helium xhigh via agy (`gemini-helium-xhigh`) |
| Application implementation, in order | DeepSeek V4.1 Flash high via mcode (`minimax/DeepSeek-Flash`); GLM 5.3 Flash high fast via OpenCode (`zai-coding-plan/glm-5.3-flash`); then Helium xhigh |
| Read-only independent review | `waleed_general_reviewer`: Neon high (`gemini-4-neon-high`) for DeepSeek or GLM implementation; GLM 5.4 medium for Helium work |
| Corrections | Original author, preferably in the same conversation when it actually exists; never invent session continuity |
| Code PR review | Codex Bot on GitHub after publication |

The previous provider catalog did not offer GLM 5.4 `medium`. GLM 5.3 Flash high was used for specific reviews only. That exception does not transfer to unrelated work. Never use a reviewer from the implementation family. Switch implementers for genuine unavailability only, not to evade a denial. If a request times out, establish its status and recover any saved output before considering another request. A timeout is not permission or proof the original job stopped.

## Run one bounded slice

1. Confirm ownership, the current basis and file reservations. Read the relevant source, specs and open findings. For new stations follow Spec Kit: specify, clarify, plan, tasks, analyze, implement. Do not regenerate accepted artifacts just because a session is new.
2. Agree on observable acceptance criteria and failure modes. Author tests first. Show the intended failure before fixing it. Separate missing modules, fixture errors and blocked assertions from behavior. For new interfaces, label a comparison against existing helpers as a preview, not a production failure.
3. Implement only the reserved slice. Use synthetic fixtures, exact money, explicit tenant filters, scoped transactions and the existing permission checks. Reauthorize sensitive replays. Preserve historical behavior unless the approved contract changes it. Read the current Next.js and ui-sdk guidance in [AGENTS.md](../../../AGENTS.md) before UI work.
4. Inspect the diff and apply the relevant code, test, docs and security guards. Verify the actual tool outputs and files rather than relying on an author's summary. Implementers do not commit. The coordinating lead owns the scoped commit and PR after checks.
5. For code, run the gates below against the actual candidate. The outgoing team's local Jest rule was affected suites only, one worker; report the selected paths, exclusions and skipped cases. CI runs the broad suite. Never label a focused run as the whole gate. Pure Markdown/docs changes use the project docs-only exception: verify claims and links, inspect the diff and wait for `ci-gate`; skipped code jobs are not test passes.
6. Preserve review history. Light: one local round; medium: up to two; heavy: up to three, including independent scrutiny and the required debate for money, security or tenancy. No extra round without the designated approval under the effective policy. The original author fixes confirmed findings. Do not reset counters on transfer.
7. Refresh the base before publication. Push only the reviewed branch to the verified `pospay` remote. For code, obtain CI and Codex Bot review for the latest head. Give the PM the full SHA, PR link, migration request, test evidence, review decisions and `Not verified:` line. No merge with a red gate, conflicting changes or unresolved blockers. No deployment implied.

## Gate reference

Use the locked project dependencies and a verified local test setup. The first three project commands are:

```powershell
npx tsc --noEmit --incremental false -p .
```

```powershell
npx eslint .
```

```powershell
npm run validate:migrations
```

For an example of a scoped local test already present on the snapshot baseline:

```powershell
npx jest --ci --maxWorkers=1 --runTestsByPath src/__tests__/tenant-isolation-inventory.test.ts
```

The full Jest gate is `npx jest --ci`, sharded by CI. Do not run broad local suites by default. PGlite is the database test default. Real PostgreSQL is reserved for approved races that require independent sessions on a verified throwaway local instance. Do not start services or use database commands against an inherited target.
