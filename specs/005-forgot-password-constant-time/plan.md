# Implementation Plan: Constant-time password recovery responses

**Branch**: `feat/forgot-password-constant-time` | **Date**: 2026-12-12 | **Spec**: [Feature specification](spec.md)

**Input**: Feature specification from `/specs/005-forgot-password-constant-time/spec.md`

## Summary

Use the Next.js `after()` callback API to defer all recipient-dependent processing until the response has been sent.

Keep validation and synchronous rate-limit reservation in the request handler. Register exactly one callback for every valid request, including throttled requests. Return the existing acknowledgement through one common response path per endpoint.

Preserve the existing recovery logic inside route-local asynchronous functions. Introduce no artificial response delay or additional infrastructure.

## Technical Context

| Area | Design |
|---|---|
| Language/Version | TypeScript 5, Next.js 16.4.6, Node.js |
| Primary Dependencies | `next/server`, Drizzle ORM, `jose`, existing validation, recipient-locale and system-email modules |
| Storage | Existing PostgreSQL account and tenant data. Existing process-local attempt maps |
| Testing | Jest 30, `ts-jest`, Node test environment, fake timers, PGlite |
| Target Platform | Existing custom Node.js `server.ts`, compiled to `server.js` |
| Project Type | Next.js App Router application |
| Performance Goals | SC-002–004. No delivery-dependent response latency |
| Constraints | Preserve rate limits, tenant isolation and recovery contracts. No new infrastructure |
| Scale/Scope | Two POST handlers, focused regression tests, one medium-tier PR |

## Constitution Check

Design assessment against the constitution. Runtime verification remains outstanding.

| Principle | Before research | After design |
|---|---|---|
| I. Tenant isolation | Required | Preserve `withTenant`, `systemTenant` and explicit tenant predicates. Add two-tenant PGlite coverage |
| II. Money correctness | Unaffected | No monetary operations |
| III. Test-backed delivery | Required | Capture failing regression first. Deterministic timing tests, PGlite and four gates |
| IV. Migration discipline | Unaffected | No schema or migration changes |
| V. Arabic-first UI | Preserve | No screen changes. Retain existing recipient-language behavior |
| VI. Production and secret safety | Required | Local verification only. No sensitive diagnostic payloads |
| VII. Spec-driven delivery | Heavy | Independent tests, cross-family review, debate and GitHub Codex review |

## Project Structure

### Documentation (this feature)

```text
specs/005-forgot-password-constant-time/
├── spec.md
├── plan.md
└── tasks.md                          # Subsequent /speckit-tasks output
```

### Source Code (repository root)

```text
src/
├── app/api/auth/
│   ├── forgot-password/route.ts
│   └── staff-forgot-password/route.ts
├── app/api/__tests__/
│   ├── forgot-password-constant-time.test.ts       # New
│   ├── otp-recovery-uniform.test.ts
│   ├── flow-locale.test.ts
│   └── staff-password-reset-linked.pglite.test.ts
└── lib/auth/
    └── forgot-password-attempts.ts                 # New
```

**Structure Decision**: Extract only the duplicated attempt-reservation logic into a small factory with separate module-level instances for account and staff recovery. Keep recipient processing and response constants local to their routes. Keep test callback capture in the affected suites.

## Phase 0 — Approach and runtime decision

| Approach | Assessment |
|---|---|
| `after()` for all recipient-dependent work | **Selected.** Removes database, signing and provider latency from the response while retaining framework-managed execution |
| Fixed minimum response duration | Provider or database latency can exceed the floor. A long floor delays every request and increases resource occupancy |
| `after()` plus a fixed floor | Adds latency and timer complexity. Reconsider only if controlled measurements demonstrate a remaining material timing difference |

The [Next.js `after()` documentation](https://nextjs.org/docs/app/api-reference/functions/after) supports Node.js servers and Docker. Serverless adapters must provide the required `waitUntil` lifecycle and sufficient execution duration.

This repository starts a custom server through `node server.js`. `server.ts` delegates requests to `app.getRequestHandler()`. It does not use Next.js standalone output, which has a [separate server model](https://nextjs.org/docs/app/guides/custom-server).

Verify callback execution through the actual custom server. Avoid detached promises, `setImmediate` and untracked timers as delivery mechanisms.

The design follows [OWASP password recovery guidance](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html) on consistent acknowledgements, uniform response timing and request limits.

## Phase 1 — Implementation design

### Common response sequence

1. Await `validateBody` with the existing route schema. Preserve validation failures unchanged.
2. Derive the existing normalized rate-limit key and synchronously reserve an attempt.
3. Capture the validated scalar inputs and immutable allowance decision.
4. Register `after(async () => { ... })` exactly once. Pass a callback so recovery work starts lazily.
5. Return `NextResponse.json(SUCCESS_RESPONSE)` through the common success path.

The only pre-response asynchronous operation is validation. Do not initiate recipient queries, signing or email promises before callback execution.

### Rate-limit preservation

- Preserve three attempts, the 3,600,000 ms fixed window, expiration boundaries and five-minute cleanup cadence.
- Keep independent maps and the existing email and `${normalizedEmail}:${tenantSlug}` keys.
- Reserve synchronously without intervening awaits. A refused attempt neither increments nor extends the window.
- Move periodic expired-entry scanning into deferred processing, including callbacks for refused requests. Check the current entry's expiration before deletion.
- Use the captured decision during processing. Never reserve again or refund failed attempts.

### Deferred recovery

- Return immediately inside the callback for refused attempts, after any due housekeeping.
- Account processing retains account lookup, `PASSWORD_RESET_AUDIENCE`, one-hour expiry, account reset URL and recipient locale.
- Staff processing retains active-tenant lookup, `withTenant(systemTenant(...))`, explicit tenant and active-user filters, and existing linked-account handling.
- Preserve `STAFF_PASSWORD_RESET_AUDIENCE`, one-hour expiry and company-scoped URLs for unlinked staff.
- Await delivery inside the callback. Catch lookup, signing, composition and delivery failures there. Retain route-specific, sanitized error reporting.
- Handle callback registration failures separately with the generic response and internal reporting. Never fall back to synchronous delivery.

## Verification strategy

### Deterministic Jest regression

1. Use `@jest-environment node`, real `NextRequest` and `NextResponse`, and a partial `next/server` mock that captures `after` callbacks without executing them.
2. Configure deferred lookup and `sendSystemEmail` promises with explicit resolve and reject controls. Record handler settlement and processing events.
3. Start each POST under fake timers. Flush validation and microtasks with `jest.advanceTimersByTimeAsync(0)`. Assert settlement without advancing delivery time.
4. Assert one callback, exact HTTP status and serialized body, and zero lookup, signing, composition or delivery calls before callback execution.
5. Run the captured callback. Hold delivery pending for 2,000 simulated milliseconds, then resolve or reject it. Verify the already-completed response remains unchanged and the callback settles safely.
6. Cover account hit/miss, absent/inactive tenant, absent/inactive user, linked and unlinked staff, throttling, lookup errors, signing errors and provider failures.
7. Verify identical pre-response event sequences and simulated elapsed times. Test malformed requests separately.
8. Test ten concurrent attempts, normalization, independent tenant keys, expiry at the exact boundary, cleanup and failure accounting. Restore timers and isolate map state between cases.

Capture the original failure before implementation using a bounded settlement assertion. Avoid awaiting an intentionally blocked handler indefinitely.

### Integration and timing evidence

- Update the three existing suites to capture and explicitly drain recovery callbacks before delivery assertions or teardown. Preserve every existing assertion.
- Extend `staff-password-reset-linked.pglite.test.ts` with two tenants, overlapping addresses, inactive membership and cross-tenant isolation checks.
- Run a separate warmed local runtime measurement using controlled fixtures and a stubbed provider. Randomize request ordering, isolate limiter state and record at least 200 observations per outcome.
- Report median, p95 and bootstrap 95% confidence intervals for pairwise differences against SC-004. Require intervals within the proposed equivalence bounds. Keep wall-clock statistics outside ordinary Jest assertions.
- Verify through the built custom server that acknowledgement precedes delivery completion and callbacks actually execute. Use no live provider or shared database.

## Risks

| Risk | Control |
|---|---|
| Callback lost during shutdown or runtime termination | Document best-effort delivery. Verify normal execution and shutdown behavior. Durable delivery remains out of scope |
| Serverless adapter lacks lifecycle support | Verify `waitUntil` support before adopting that runtime |
| Process-local counters reset or diverge across replicas | Preserve current semantics and explicitly document their scope |
| Deferred failures bypass the original handler catch | Catch errors inside each callback and test rejection handling |
| Timing tests pass despite broken delivery | Assert callback registration, execution, recipient behavior and transport calls separately |
| Excessive cleanup affects response latency | Perform periodic scanning after acknowledgement |

## Implementation tasks and delivery gates

1. Capture failing timing regressions and existing response contracts.
2. Extract and test synchronous attempt reservation.
3. Refactor both handlers and preserve all recipient-specific behavior.
4. Adapt existing suites and complete two-tenant PGlite verification.
5. Collect deterministic and custom-server timing evidence against SC-001–007.
6. Run `npx tsc --noEmit --incremental false -p .`, `npx eslint .`, `npm run validate:migrations` and `npx jest --ci`.
7. Complete independent heavy-tier review under [PIPELINE.md](../../docs/pospay/PIPELINE.md), including the four guard lenses, cross-family debate and GitHub Codex review. The lead commits. The PM merges.

## Complexity Tracking

No constitutional deviations proposed. No migration, additional service, runtime configuration or delivery queue required.
