# Codex entry

[AGENTS.md](AGENTS.md) is canonical. Codex normally reads global instructions, then walks the project root to the launch directory, using the first nonempty file per directory in order `AGENTS.override.md`, `AGENTS.md`, configured fallback names. Deeper instructions refine the parent within scope. Size limits or a different working directory can omit context. [Native discovery](https://developers.openai.com/codex/guides/agents-md/).

Do not assume CODEX.md loads automatically. Open this guide explicitly if needed. A configured fallback applies only when higher-priority files are absent. Confirm the root and [routing](agents/shared/REQUEST-ROUTING.md), then explicitly read the selected portfolio, functional role and applicable scoped rules. Restart after instruction updates.

Follow the [interactive T3 workflow](agents/shared/WORKFLOW.md).
