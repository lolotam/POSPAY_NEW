# 016 plan

1. Shared `normalizeMethodKey` in `src/lib/accounting/knet-method.ts`; route all KNET compares through it (D1).
2. D2–D5 in their routes, each with a PGlite negative test; D6 tighten tests.
3. B: extend `priceRedemption` (min + pre-tip cap input); sales route and split callers pass pre-tip amount.
4. A: generalise split-terminal protection to accept `operation:'pos_sale'` without a bill part; POS
   client calls protect before charging; sales route links the attempt on success. Migration only if
   the attempt table needs a nullable column (ask PM for 0181 first).
5. C: reproduce with RAM slot; fix lock order; concurrent real-PG test.
6. Implementer: Codex sol 6.2 medium, diff-scoped tests, `--maxWorkers=1`, no full tsc/jest, no commit.
7. Review: Carbon ×3 (detached worktree, read-only), final Codex pass, debate; clean-code-guard + test-guard.
