# Delivery zones and hours verification

## Local results on 22 December 2026

The local candidate builds on `4ff2a6ecf89b8f9ca7d527280e2b27472b221f23` with the hours and decision changes identified below. The table identifies three of the ten suites by Git blob. Jest ran with one worker on Windows and Node.js v24.21.0. Each time zone ran the same cases.

| Task | Suite | Blob | Asia/Kuwait | UTC |
| --- | --- | --- | --- | --- |
| T086 | `restaurant-delivery-concurrency.pglite.test.ts` | `de92fb7f` | 42/42 | 42/42 |
| T087 | `restaurant-delivery-isolation.pglite.test.ts` | `fd54e2ef` | 7/7 | 7/7 |
| T089 | `delivery-responsive.test.tsx` | `50600392` | 21/21 | 21/21 |

All ten suites passed in each time zone, with 448 passing cases per run. The opt-in timing case was omitted from those runs and executed separately. The other seven suites cover the hours evaluator, quotation decisions, hours routes and schemas, quotation routes, acceptance, the performance fixture smoke check and the replay factory guard. TypeScript, scoped ESLint and migration numbering passed on the same code.

Dated closures now separate continuous periods without moving a future reopening to the start of today. When a branch closes, the response preserves that day's cutoff and closing time. Before the first service period, the previous day's cutoff stays out of the response. Invalid time zones produce an unavailable quotation with no unvalidated zone value.

### Competing actions and isolation

The API suites exercise migrated PGlite through the route handlers. They cover competing confirmations, replay after changes to the order or policy, incompatible requests, branch and tenant scope, projections, offline register partitions and audit privacy. These runs use one in-process database connection. Independent PostgreSQL transaction races remain unverified.

The offline tests load real fixture permissions after setting the test clock. The challenge cleanup trigger uses database time, so the fixture advances the open business day past the real clock and avoids the exceptional closure. The snapshot checks distinguish the public decision revision from the private decision object.

### Immediate delivery and protected split allocations

On the candidate based on `ca30cac3`, the offline draft confirmation handler (`37b22f96`) returned HTTP 400 with `DELIVERY_SCHEDULING_UNSUPPORTED` for a future service request. Before the fix, the handler returned `INVALID_DRAFT`. The regression in `offline-delivery-drafts.pglite.test.ts` (`b68cd508`) repeated the request with the same key. Neither attempt created an order, kitchen batch or kitchen line. A zero quantity still returned `INVALID_DRAFT`.

The exception suite (`restaurant-delivery-exceptions.pglite.test.ts`, `8c313608`) also rejected scheduled input inside an exception. A separate case created a valid two-part allocation with four lines. Confirmation returned HTTP 409 with `SPLIT_ALLOCATION_ACTIVE`, preserved the order and split evidence, and recorded no delivery exception.

The same 67 cases passed in Asia/Kuwait and UTC across six suites. These covered offline delivery, draft confirmation, kitchen submission, client drafts, exceptions and hours. The hours suite overlaps the earlier ten-suite run.

The AC-049 online confirmation matrix in `restaurant-delivery-exceptions.pglite.test.ts` (`589ba891`) added 12 cases. A cashier, manager and owner each requested delivery at noon the next day, during service and after closing, with and without an exception. Each case checked the current quotation first. Confirmation returned HTTP 400 with `DELIVERY_SCHEDULING_UNSUPPORTED`, left the draft unchanged and created no kitchen order, sale, acceptance event or exception event. The expanded route suite passed 32/32 and `delivery-exceptions.test.ts` passed 34/34 in each time zone. The route suite includes the 20 cases from the earlier run.

### Translation and interaction coverage

T088 compared the Arabic and English keys in restaurant, POS, POS checkout, settings, errors, print, navigation and reports. The 178 changed entries had matching placeholders. The three existing restaurant localization suites passed 84 cases. This comparison does not establish translation quality.

T089 used jsdom with the real localized components. The dispatch filter and amount checks ran at simulated widths of 390, 820, 1024 and 1440 px in both Arabic and English. Separate interaction cases exercised keyboard navigation, area selection, validation, the minimum waiver, cutoff previews across midnight, dated exceptions and recovery from settlement refusals.

| Width (px) | Arabic RTL browser | English LTR browser |
| --- | --- | --- |
| 390 | Pending | Pending |
| 820 | Pending | Pending |
| 1024 | Pending | Pending |
| 1440 | Pending | Pending |

Actual layout, page overflow, table scrolling, touch target dimensions, focus visibility and contrast still require browser verification across the changed screens.

## T090 quotation performance

AC-098 requires at least 95% of quotations to finish within 500 ms. Reusing one time-zone formatter per evaluation brought p95 below the threshold. All 100 requests returned valid prices in each run.

The benchmark used Windows x64, an Intel Core i7-8700 at 3.20 GHz, Node.js v24.21.0, Jest 30.5.2 and PGlite 0.5.16. A single Jest worker called the POST handler sequentially with no other project gate running. The branch had 100 active areas and 365 distinct dated exceptions. Each sample included request construction, route execution and response decoding. Network latency and a separate PostgreSQL server were outside the measurement.

The test held the business clock at 15:00 in Asia/Kuwait on 20 December 2026. Elapsed time came from the real monotonic clock. Ten warm-up requests preceded 100 measured requests, one per active area. The p95 value is the 95th observation in ascending order. The performance run selected only the measurement case in `restaurant-delivery-quote-performance.pglite.test.ts` (blob `e4a95302`).

| Hours implementation | Minimum (ms) | Median (ms) | p95 (ms) | Maximum (ms) | Within 500 ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| Baseline `2bd59c55` | 350.625 | 417.132 | 575.553 | 637.186 | 87/100 |
| Formatter reuse `03b6e905` | 88.091 | 92.116 | 119.936 | 151.468 | 100/100 |
| Closure and time-zone fixes `7428714c` / `8d3c8fc7` | 90.073 | 103.169 | 180.279 | 282.210 | 100/100 |

The same harness and inputs were used for all three runs. The change keeps the full calendar lookahead and recomputes each quotation. No response or branch policy is cached.

To reproduce, set `TZ=Asia/Kuwait` and `POSPAY_RUN_DELIVERY_QUOTE_PERF=1` for this process and run the following from the repository root.

```sh
node node_modules/jest/bin/jest.js --ci --maxWorkers=1 --testNamePattern=measures --runTestsByPath src/app/api/__tests__/restaurant-delivery-quote-performance.pglite.test.ts
```

## T091 usability

No participant exercise has been recorded. AC-099 requires at least nine of ten representative cashiers to complete eligible entry within 45 seconds and explain a refusal. Record recognition of successful kitchen submission separately. An authorized manager must configure two areas, a week and a closure within five minutes.

## T092 migration, isolation and register checks

These local results use the working tree based on `01c62fa7`. Migration `0185` remains provisional. The SQL (`152475a2`), Drizzle schema (`5e6e2b48`) and snapshot (`baecf126`) now require the calendar exception check to evaluate to true. The previous check accepted an unknown result when a periods schedule omitted its periods array. The migration suite rejected both the missing array and a null mode with SQLSTATE `23514`.

| Run | Scope | Result |
| --- | --- | --- |
| Migration and history | Migration replay, snapshot ancestry and delivery history | 5/5 migration and 47/47 history |
| Migration and history | Existing tenant deletion checks | 3/3 foreign key coverage and 1/1 restaurant deletion |
| Migration and history | Branch isolation | 1/2. The test tried to obtain the second branch's draft key while restricted to the first branch. |
| Focused rerun | Branch isolation (`49dd64df`) | 2/2. The test retained the key at setup, verified the order under company-wide scope and confirmed that neither key nor ID found it under first-branch scope. |
| Focused rerun | Populated delivery settings (`f3c00d69`) | 1/1. The target company's orders, policies, areas and exceptions disappeared. The second company's rows were unchanged. |
| Focused rerun | Offline drafts and store | 4/4. The version 1 upgrade retained receipt evidence. The tests also checked draft isolation, interrupted writes and quota failures. |
| Schema comparison | PGlite catalog, indexes and nullability | 8/8. The checks compared table and column definitions, defaults, enums, foreign keys, indexes, unique constraints and nullability with the Drizzle schema. |
| Scope and inputs | Branch scope, delivery hours and sale quantities | 29/29 branch checks, 9/9 hours cases and 6/6 sale quantity cases. Scheduled requests were rejected across restaurant, delivery and sale schemas. Dispatch ETA fields remained valid. The hours cases overlap earlier runs. |

The deletion test uses disposable PGlite. If the known `tenant_usage_tenant_id_fkey` error occurs, the test verifies rollback before retrying with only the `tenant_usage` storage trigger disabled. The result covers delivery dependencies. The register tests use fake IndexedDB. Real-device behavior and independent PostgreSQL transaction races remain unverified.

## T093 acceptance evidence

The table reconciles the runs above. Each result applies to its recorded revision. The two time zones repeat the same cases, and expanded suites include earlier cases.

| Criterion | Evidence | Remaining work |
| --- | --- | --- |
| AC-049 | All 12 online scheduling combinations refused without submission or acceptance. The offline retry also refused without creating an order or kitchen work. | Preserve both paths when integrating the order routes with 019. |
| SC-001, SC-010, SC-011 | T087 passed seven isolation cases. T086 passed 42 competing-action and replay cases. T092 exercised branch visibility and a simulated register upgrade. | Map the required tenant, offline and contention scenarios individually. Verify independent transactions, including three-way locks and first policy creation. Check the register on a device. |
| AC-097, SC-013 | T088 checked placeholders. T089 passed 21 component cases per time zone. | Inspect each changed screen in the eight browser combinations listed above. |
| AC-098, SC-014 | The latest recorded controlled run measured 180.279 ms at p95 against a 500 ms limit. All 100 measured requests finished within the limit. | Repeat if the workload or quotation implementation changes. |
| AC-099, SC-015, SC-016 | No participant timings recorded. | Record elapsed time, refusal explanation and sent-state recognition for each of ten cashiers. Time the manager exercise separately. |
| SC-002–SC-009, SC-012, SC-017 | The runs include coverage, calendar, history, permission and exception checks. | Reconcile distinct scenario counts and expected outcomes against each threshold. Suite totals alone cannot establish these criteria. |

T094 and T095 remain open. The final integrated revision still needs coordinated migration numbering, quality gates and review.
