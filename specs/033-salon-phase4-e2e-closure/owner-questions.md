# Owner and PM decision register — 033

**2026-12-23 · Owner Approved (owner (card), 2026-12-23 Kuwait, baseline `3240a520`): `Approve` on 033 plan + Option A on `OQ-01`–`OQ-12`.** A is the recommendation in each card. B is the fallback. The lead presents owner cards in Arabic. Record each reply with date, scope, revision, evidence and attribution (owner (card) or PM). Record dated owner (card) or PM confirmations and accepted behaviour in the specification before approving affected plans. Silence, a timeout or an earlier unrelated exception grants no authority. Keep [032 decisions D1–D5](../032-salon-payroll/spec.md#session-2026-12-20) and the other merged decisions intact.

## Session 2026-12-23 — Owner Approval

Owner (card) granted `Approve` on `specs/033-salon-phase4-e2e-closure/` and selected **Option A** on all 12 cards (`OQ-01`–`OQ-12`) against baseline `3240a520d1e4f49aa162dc0e0d44f7029d4f14a6`. Standing owner reporting rule: display the 6-phase Arabic progress table after every merge and whenever asked.

| Release Bucket | Cards | Effective State on 2026-12-23 |
| --- | --- | --- |
| Owner-cleared & ready | `OQ-11`, `OQ-12`, `OQ-07` (policy), `OQ-08` (default) | `OQ-11`: existing `016`/`010` contracts confirmed (`016 T051`/`T065` reopened). `OQ-12`: **RELEASED** — local loopback HTTP only simulation approved under isolation proof (`MyFatoorah`/`Tap`/`UPayments`); Owner interactive card `2026-12-23T17:37:04Z` + PM `PosPay-New-Manager` co-sign `2026-12-23` at baseline `4da6e1b416450ca02ca4b4203be451a70997d35c`. `OQ-07`: OFL font policy approved; `pdfkit` stays conditional on offline `033 T065` proof, `Inter` excluded. `OQ-08`: **CLOSED** — `2026-12-23` read-only Ops prod check confirmed `statement_timeout = 0`; `15000ms` local default required and shipped in PR #412 (`c94a918c`). |
| Owner-approved, awaiting PM operational coordination | `OQ-01`, `OQ-02`, `OQ-03`, `OQ-04`, `OQ-05`, `OQ-06`, `OQ-09`, `OQ-10` | `OQ-01`: PG 18 supervisor slot. `OQ-02`/`OQ-03`: `biom5z5ca` terminal status & sole `032` writer lock for 17 files. `OQ-04`/`OQ-06`: `credit-lines`/`credit-gift` (`43/44`) terminal status, Gift Card predicate release & `sales/route.ts`/`r36` writer order. `OQ-05`: final PM migration slot after `019-service-charge` conditional `0185`. `OQ-09`: `boundaryCheck03`/`waitlistSequence03` receipts beyond `case04Browser03`. `OQ-10`: physical iPhone Safari + Android test window. |

## Pre-Approval Confirmations (OQ-07, OQ-08, OQ-11, OQ-12)

Obtain these confirmations and owner approval at this HARD STOP. The conditional design is fixed. A deferral withholds release.

### OQ-07 — Owner and PM · Asset/licence verification and sign-off

**Will the owner and PM sign off the identified font sources, redistribution rights and offline proof requirements?**

- **A — Recommended.** Confirm a licensed Arabic TTF/OTF and Latin face, provenance and licence evidence. Inherit 032 T038. Adopt `pdfkit` only after offline proof of Arabic TTF/OTF shaping, font embedding, bundled OFL licence text, mixed-direction text, page breaks and deployed packaging. Exclude Inter from PDFs unless the owner expressly permits it and its licence covers embedding and redistribution. Only failed 032 T038 proof may trigger a separate owner/PM decision to switch renderers.
- **B.** Withhold sign-off pending asset or licence evidence. Keep PDF adoption on hold. Web use grants no PDF rights.

#### Recorded Offline PDF Proof Evidence (2026-12-24 — 033 T065 / 032 T038)

- **Bundled static OFL fonts & licences (6 files under `public/fonts/`, `Inter` explicitly excluded):**
  - `public/fonts/noto-sans-arabic/NotoSansArabic-Regular.ttf` (`234892` bytes, `sha256=bdff3e5659d67e67def05b33f749683b9376ae819d65d3dd62ac4640b3aaef48`)
  - `public/fonts/noto-sans-arabic/NotoSansArabic-Bold.ttf` (`261460` bytes, `sha256=4e5462d2e8be880317b9f49b5b2da109ddb6a3563d91cc604b67f3535832a555`)
  - `public/fonts/noto-sans-arabic/OFL.txt` (`4382` bytes, `sha256=a7a5a25eb188bf1cd96982030d53e23c33485c69b1044a562254226857ee13af`, SIL Open Font License 1.1)
  - `public/fonts/noto-sans/NotoSans-Regular.ttf` (`621572` bytes, `sha256=478c558ea716033cd60c03438f628dfa75694dcf6b5f6d505a2f05fd2b4f3823`)
  - `public/fonts/noto-sans/NotoSans-Bold.ttf` (`631484` bytes, `sha256=1df075a380fc7cb898acf64c1f7b3b4dd780de3caa860178bf929de35817a913`)
  - `public/fonts/noto-sans/OFL.txt` (`4396` bytes, `sha256=cee9892f9f0cc8fe882c9e9537ee6a89621d86ee7ceaf70b02e2b2b1c25c061a`, SIL Open Font License 1.1)
- **Upstream provenance:** `notofonts/notofonts.github.io` hinted static TrueType fonts (`00 01 00 00` magic verified) + `notofonts/{arabic,latin-greek-cyrillic}/OFL.txt`.
- **Offline proof result (`pdfkit@0.21.0` + `bidi-js@1.1.0`):** `proof-ar.pdf` (`52817` bytes, `2` pages) and `proof-en.pdf` (`37869` bytes, `2` pages); `%PDF-1.` header and `%%EOF` trailer present; `/Type0`, `/CIDFontType2`, and `/FontFile2` subset embedding verified for all 4 TTFs (`NotoSans-Regular`, `NotoSans-Bold`, `NotoSansArabic-Regular`, `NotoSansArabic-Bold`); `totalNotdefGlyphs=0`, `overflowCount=0`, `mentionsHelvetica=false`, `mentionsInter=false`. Visually inspected rendered high-res page images for Arabic OpenType contextual shaping (`meemFormsDistinct=true`), lam-alef ligature, UBA mirrored brackets (`levelsResult.levels`), isolated LTR dates/codes/amounts (`LRI...PDI`), baseline alignment (`pdfkit` `ascender`), wrapping, and repeated page-2 headers.
- **Deployed packaging:** `nixpacks.toml` (`npm ci`, `npm run build`, `npm start`) + `server.ts` run from repo root with `public/fonts/` on disk, `src/middleware.ts` excludes `fonts`, and `next.config.ts` sets `serverExternalPackages: ['pdfkit']`.

### OQ-08 — PM and Ops · Booking deadline confirmation

**Will PM and Ops confirm the bounded default and document any qualifying override?**

- **A — Recommended.** For create/change in `src/lib/appointments/booking/http.ts`, keep `SET LOCAL lock_timeout = '5000ms'` and exclude `buffer` from both settings. Ops must check the effective production role/session `statement_timeout` and its source read-only. Add `SET LOCAL statement_timeout = '15000ms'` unless PM/Ops formally certify and record an override covering all eligible writers with an equal or tighter positive production deadline (1–15000 ms). Attach values, scope, source, date and signatories. No production change.
- **B.** Defer confirmation. Missing or unbounded production evidence never waives the local deadline. Keep release on hold.

#### Recorded Ops Read-Only Evidence (2026-12-23)

- **Transaction mode:** `BEGIN TRANSACTION READ ONLY ... ROLLBACK` (ZERO production changes).
- **Host / Project:** `Abdelaziz` (`pospay-production`, app container `pospay-prod-app-wrmu5p.1.yqwuwerz7n5z7kex90w0uc9dg`).
- **Active DB Target (non-secret):** `host=pospayproduction-pospaydb18-2v7plk`, `port=5432`, `db=pospay`, `DATABASE_URL` user=`pospay_tenant`, `DATABASE_PRIVILEGED_URL` user=`pospay_owner`, `DATABASE_APP_ROLE=app_user`.
- **Active DB Container** (`pospayproduction-pospaydb18-2v7plk.1.9jvwkjeq2goylfk6fs8skcl4d`):
  - `version()`: `PostgreSQL 18.7 (Debian 18.7-1.pgdg13+5) on x86_64-pc-linux-gnu, compiled by gcc (Debian 14.2.0-19) 14.2.0, 64-bit`
  - `pg_settings`: `statement_timeout = 0 ms (source=default)`, `lock_timeout = 0 ms (source=default)`, `idle_in_transaction_session_timeout = 0 ms (source=default)`
  - `pg_db_role_setting`: `0 rows` (all roles, all DBs)
  - `pg_roles`: `app_user` (`rolsuper=f, rolbypassrls=f, rolconfig=NULL`), `pospay_tenant` (`rolsuper=f, rolbypassrls=f, rolconfig=NULL`), `0` roles with non-null `rolconfig`
  - Effective session check: `SET LOCAL ROLE pospay_tenant` -> `statement_timeout = 0`, `lock_timeout = 0`; `SET LOCAL ROLE app_user` -> `statement_timeout = 0`, `lock_timeout = 0`
- **Legacy idle DB Container** (`pospayproduction-pospaydb-tl5hjb.1.y96jopqt0gxz4lz86f8yphh9i`, `PostgreSQL 16.16`): identical (`statement_timeout = 0`, `lock_timeout = 0`, `idle_in_transaction_session_timeout = 0`, `source=default`, `0` `pg_db_role_setting` rows).
- **Disposition:** effective production `statement_timeout` is `0` (unbounded) -> no override applies; `SET LOCAL lock_timeout = '5000ms'` + `SET LOCAL statement_timeout = '15000ms'` (excluding `buffer`, leaving `agreeDeposit` / `underGatewayDepositLock` untouched per `C4`) is required and already implemented and tested in merged **PR #412** (`c94a918c`, `src/lib/appointments/booking/http.ts`, `src/lib/appointments/booking/__tests__/timeout.test.ts`).
- **Signatories:** Ops/PM `PosPay-New-Manager` (`2026-12-23`), Owner (`2026-12-23` Option A card).

### OQ-11 — Owner and PM · confirmation before reopening

**Do existing renewal protection and branch reporting requirements still stand?**

- **A — Recommended.** Confirm no change. Apply [010 SC-008](../010-salon-staff-file/spec.md) to 4.13 (010 AC19) and current staff access rules to transfers. Reopen 016 T065 for 016 FR-017 scoped alerts and 016 T051 for 016 FR-024 collecting-branch reports, including masked latest-100 lists per category. No change to payout authority.
- **B.** If a change is requested, record a separate dated owner decision and reconcile the affected contract before implementation. Until then the [016 specification](../016-salon-waitlist-deposit-noshow/spec.md) governs. Do not infer company-only alerts from current rendering.

### OQ-12 — Local Provider Simulation Release

**Will PM & QA / Owner authorise both isolated simulation runs under the following limits?**

- **A — Recommended.** [GATED: OQ-12] PM & QA / Owner must release local provider simulation before the 4.11 matrix (033 T032) and final integrated walkthrough (033 T110). Use only in-process or loopback mocks for MyFatoorah, Tap and UPayments, zero live credentials and zero outbound network. Record mock bindings, credential absence, blocked egress probe and sanitised traffic logs proving isolation. Check app, worker and browser before each run. Use synthetic keys only. Verify denials without contacting a remote host. Bind the release to scope, revision and named approvers.
- **B.** Defer simulation and integrated acceptance. Stop on missing proof, unexpected destinations or real credentials. No live fallback.

#### Formal Co-Sign Release (2026-12-23)

- **Scope:** Local loopback HTTP provider simulation ONLY for `MyFatoorah`, `Tap`, and `UPayments` across `033 T032` and `033 T110` on `pospay/main` `4da6e1b416450ca02ca4b4203be451a70997d35c`.
- **Mandatory limits:** Zero live credentials, zero outbound network, synthetic keys only, preload transport guard (`e2e/salon-closure.config.ts`) + Chromium `--host-resolver-rules`, blocked egress probe and sanitized traffic proof recorded per run.
- **Signatories:** Owner (`2026-12-23T17:37:04Z` interactive card) + PM `PosPay-New-Manager` (`2026-12-23`).

## Operational, Recovery & Release Holds (OQ-01–OQ-06, OQ-09, OQ-10)

These govern scheduling, custody, operator disposition, numbering, writer locks and device access. They leave no architecture undecided. Record all holds before implementation and release each before its dependent work.

### OQ-01 — Owner and PM · HOLD on real races

**May the PM reserve an isolated PostgreSQL 18 supervisor window for 4.11, 4.12, 4.10 and 4.13?**

- **A — Recommended.** Authorise disposable local Docker execution under the PM supervisor, separately identified targets and bounded cleanup. Require actual runner exits, both winners, blocker evidence and restored controls. Reuse a matching booking receipt once.
- **B.** Defer live races. Keep concurrency claims open. No shared or production substitute.

### OQ-02 — PM and owner · 032 HOLD

**May one writer recover and integrate the 17 payroll foundation files?**

- **A — Recommended.** Preserve the source unchanged, inventory all 17 against current main, grant one named integration branch and release foundation only after OQ-03. Release dependent slices after their foundation checks.
- **B.** Keep the branch frozen and retain its inventory. Prior document approval covers no implementation.

### OQ-03 — Original operator and PM · HOLD

**What happened to request `biom5z5ca`?**

- **A — Recommended.** Obtain the original operator's terminal status and any saved result. Compare and attribute it once before allocating work. Require explicit disposition even if no output survived.
- **B.** Leave the request stalled and overlapping work frozen. Do not retry, reroute or resubmit.

### OQ-04 — Original operator, owner and PM · decisions 43/44 HOLD

**Can the timed-out credit work and mixed gift-card posting condition be released?**

- **A — Recommended.** Reconcile `credit-lines` and `credit-gift` separately with the operator. Record each terminal outcome and preserved delta. Obtain explicit release for the two fixes, changed assertions and gift-card posting predicate before writing. No provider retry is implied.
- **B.** Preserve both holds and the predicate unchanged. The earlier `money-sales` exception covered three return keys only.

### OQ-05 — PM · migration HOLD

**Which number follows the actual preceding migration at payroll merge time?**

- **A — Recommended.** Honour Restaurant `019-service-charge`'s conditional first claim, then assign the next contiguous slot. Relink SQL, snapshot, predecessor and journal together. Treat `0185_salon_payroll.sql` as provisional.
- **B.** Wait for order to settle. Never reserve a number by committing a draft or editing applied SQL.

### OQ-06 — PM and four leads · shared-file HOLD

**Who owns `src/app/api/sales/route.ts` and the `r36` checks next?**

- **A — Recommended.** Confirm Payments, Inventory and Restaurant positions with Salon. Record ordered heads, current writer, release point and next writer. Rebase each authorised slice on its predecessor and rerun shared sales and `r36` checks before handoff.
- **B.** Defer shared changes while isolated evidence preparation proceeds where authorised.

### OQ-09 — Dispatching manager · receipt gate

**Which existing QA steps can be reused?**

- **A — Recommended.** Receive `boundaryCheck03` and `waitlistSequence03` separately. Match revision, fixtures, order, omissions and actual results to the matrix. Assign only uncovered work and record any necessary fresh-revision retest.
- **B.** Await missing receipts or explicit manager reassignment. Never launch duplicate dispatches.

### OQ-10 — Owner and QA · device timing deferred to pre-launch

**2026-12-27 · Owner (card), option 3, revision `3a9a60b82`.** Defer phone-side timing until pre-launch. Retain all 85 functional attendance trials from build `a20fbefc7`. Their `server_only_unarmed` measurements (89–424 ms) cover server processing only. Keep `T100` open. At pre-launch, measure from presentation of the code to confirmation on real iPhone Safari and Android devices, separately for clock-in and clock-out. The SC-008 acceptance criteria still apply.

**When can both real phone families be used?**

- **A — Recommended.** Reserve iPhone Safari and Android camera/location access on the same approved build. Record separate eligible in/out denominators and timings for 011 SC-001, plus build and native/fallback observations for 011 SC-013.
- **B.** Defer physical sign-off. Emulation and bundle analysis alone cannot establish the timing result.

## Operational Execution & Reconciliation Record (2026-12-26)

This table preserves the 2026-12-26 disposition. See the later [substitute evidence](owner-questions.md#owner-approved-substitute-evidence) for OQ-03, OQ-04 and OQ-09.

| Gate | Verified execution and remaining evidence |
| --- | --- |
| `OQ-01` | Supervisor receipts: PG 18.7 deposit races (JOB #1, #4), PG 18.4 payroll races (JOB #23, #27, #30, #32), and final closure JOB #37c (`TEARDOWN_OK=True`). |
| `OQ-02 / OQ-05` | The sole 032 writer, `feat/032-payroll-foundation-v2`, merged via PR #425 (`81c2eb2cb`) at PM-assigned `0186_salon_payroll`, after `0185_restaurant_service_charge` (PR #429, `ca49aa6b`). |
| `OQ-03` | 032 landed without resubmitting `biom5z5ca`; no original-operator terminal-status or saved-artefact receipt for that pre-transfer request is recorded on `pospay/main`. T006 remains open. |
| `OQ-04` | The [27-path comparison and five active deltas](research.md) are recorded. Independent review and PM-merged PR #448 (`652633434`) released the FR-012 legacy credit cap and the `money-sales`/`service-deposit-carbon-r5` assertions while preserving all decision 179 return keys. PR #449 (`b2b3e8ab9`) released the FR-013 mixed gift-card `overpaymentCredit` predicate at `src/app/api/sales/route.ts:5763–5766` at that commit, removing `giftCardItems.length === 0`. No original-operator terminal-outcome receipt for timed-out pre-transfer `credit-lines` / `credit-gift` is recorded on `pospay/main`; T009 remains partial. |
| `OQ-06` | Sole-writer lock #3 on `src/app/api/sales/route.ts` ran PR #448 then PR #449 and was released after PR #449 merged. Neither PR changed `r36-knet-bank-only.pglite.test.ts`. |
| `OQ-09` | T026 (`service-waitlist.pglite.test.ts`, PR #426) and T030 (`e2e/tests/salon/deposits.spec.ts`, PRs #426–#440) implemented CASE-01..CASE-18, the 01/03/02 waitlist order, separate STEP-07 (KWD 14.000 collected; drawer KWD 20.000 to 34.000), separate CASE-18 (24/24 viewports), and all nine `run-order.json` conflict resolutions (`SALON_411_CONFLICT_RESOLUTIONS`). QA JOB #28 (`c6ad6885`) live-verified the browser matrix. The external pre-transfer receipts `boundaryCheck03` and `waitlistSequence03` were not committed to `pospay/main` and were not redispatched. T013/T014 remain open pending those receipts or a recorded PM/owner supersession waiver. |
| `OQ-10` | The [handoff archive record](../../docs/pospay/handoff/04-SALON.md#oq-10-real-device-archive) identifies `oq10-evidence-final-a20fbef.json` at build `a20fbefc7`: 85 functional punches, camera/location refusals and deferred chunk `011-SC-013` verified. The archive itself is not tracked in `pospay/main`. `timerMode: "server_only_unarmed"` leaves armed client-side SLA timing unverified; T100 remains partial. |

## Owner-approved substitute evidence

On 2026-12-27 the owner authorized individual replacements for T006, T009, T013 and T014 where the evidence matches. Keep gaps open. No pre-transfer request was repeated. Original provider outcomes and any unsaved work remain unknown. The dispositions below cover delivered behavior only. They confer no release authority.

### T006 · OQ-03 · payroll

Close by substitution for `biom5z5ca`. The [recovery inventory](research.md#412--recovery-inventory) at `073217eb` has seven modified and ten untracked paths. All 17 occur in the diff from the parent of [PR #425 (032)](https://github.com/lolotam/POSPAY_NEW/pull/425) to its squash `81c2eb2cb` after mapping only the proposed SQL and snapshot from 0185 to the assigned 0186. This matches scope, without attributing the merged implementation to the missing request. The unexecuted draft races receive no credit. At `1209ff84b`, JOB #73b passed 52/52 PostgreSQL 18.7 payroll cases and JOB #75 checked the 0186 upgrade through 0191 on two synthetic tenants. See the [receipts and remaining review gates](tasks.md#post-merge-verification-reconciliation-2026-12-27). T069 and T117 remain open.

### T009 · OQ-04 · decisions 43 and 44

Preserve the [27-path comparison](research.md#credit-recovery-inventory) against the intake snapshot at `54827868`. Rows 3, 4, 9, 21 and 27 were active. The other 20 identical and two comment-only entries stay classified at intake. All 27 paths exist at `b2b3e8ab9`. The separate NO_SALARY regression in row 18 landed later in the first release below and is outside those five deltas.

- **`credit-lines`** — Close by substitution with [PR #448 (033)](https://github.com/lolotam/POSPAY_NEW/pull/448) at `652633434`. It released the FR-012 legacy single-tender cap and four test deltas covering receivables, change, money sales and service-deposit journal lines. The cap applies after the deposit and eligible tender. Retain the decision 179 return keys and the assertion releases recorded above.
- **`credit-gift`** — Close separately with [PR #449 (033)](https://github.com/lolotam/POSPAY_NEW/pull/449) at `b2b3e8ab9`. FR-013 changed the posting predicate to `!isReturn && overpaymentCredited > 0`. The mixed gift-card regression covers a KWD 0.236 advance, replay, rollback and void. The FR-012 exclusion for new gift-card items remains in the cap calculation.

At `1209ff84b` the cap and posting check occur in [the sales route](../../src/app/api/sales/route.ts) at lines 2726 and 6166. The four test files above are unchanged from `b2b3e8ab9`. JOB #77 rechecked three of them on this product revision, covering FR-012 and FR-013. The drawer file (row 4) was compared only. See the [suite totals](tasks.md#post-merge-verification-reconciliation-2026-12-27).

### T013 and T014 · OQ-09

Close each by its [matched browser evidence](quickstart.md#matched-browser-evidence). The two records identify distinct assertions in the same successful sequence. CASE-18 has a separate test. Count each execution once.
