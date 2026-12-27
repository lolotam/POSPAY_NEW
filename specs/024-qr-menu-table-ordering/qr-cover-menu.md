# Test Design — POST /api/public/qr/menu (AC-001, AC-003, AC-068)

**Station** 5.9 · **Basis** `spec.md`, `plan.md`, `tasks.md`, `analyze.md` in this folder at `9c53972dc409988f5f174588d9b1f1caeadc4518` (pospay/master)
**Kind** Engineering test design for one public endpoint. Design only — no code, test file, migration or gate executed or modified in this pass.

## 1. Binding design criteria (only these three)

| Criterion | Clause | Contract clauses |
|---|---|---|
| AC-001 default-off refusal | spec.md:149; FR-001 spec.md:357 | FR-085 spec.md:476, FR-087 :478, FR-089 :480 |
| AC-003 per-branch publication and prices | spec.md:151; FR-004 :360, FR-005 :361, FR-009 :365 | same |
| AC-068 generic refusal equivalence | spec.md:270; FR-087 :478, FR-089 :480 | same |

Endpoint: POST /api/public/qr/menu (spec §9; plan §7.1). No other AC, story, success criterion or endpoint is designed here.

## 2. Fixture (state only; references stay opaque)

- **T-OFF** — default-off tenant: eligible restaurant, QR never enabled, zero publication rows, zero periods. The actual no-publication default state for AC-001.
- **R1.A** enabled: published burger KWD 2.500; catalogue also holds steak (never published) and an inactive soup, for leak scans.
- **R1.B** enabled: published drink KWD 1.250; burger catalogued in B but unpublished — branch contrast against R1.A.
- **R2.A** enabled: published burger clone named "Burger"; physical table label "T1" identical to R1.A's label but a distinct physical row — same-label other-tenant contrast.
- Known non-success states inside enabled R1: one revoked reference (`revoked_at` set) and one previously issued reference on a separate disabled branch R1.C, plus a distinct withdrawn publication.
- Use the issuance fixture for positive references. Keep them opaque. Use an unrelated syntactically valid value absent from the fixture for unknown-reference probes. Never use a valid reference from a different tenant as the unknown control.

## 3. Cases and oracles (binding)

**Group A — AC-001.** First verify the default settings and absence of any publication for T-OFF (T027). Observe the public refusal with an unissued value, HTTP 404 and generic `QR_UNAVAILABLE`. This request alone cannot demonstrate the default. Separately check the previously valid reference after disabling R1.C to prove the settings guard.

**Group B — AC-003.** Contrast oracles; nothing binds to label field names or response schema.
- B-1 POST the R1.A reference → 200; observable menu = burger at exactly KWD 2.500; drink absent.
- B-2 POST the R1.B reference → 200; menu = drink KWD 1.250 only; burger and every R1.A item absent.
- B-3 POST the R2.A reference → 200; only R2.A's own product appears; zero R1 data despite identical display and table labels.
- Leak scan on every 200 body: unpublished own-branch catalogue items, inactive items, other branch's items, other tenant's items, fixture identifiers — all absent (FR-009, FR-085).

**Group C — AC-068.** POST each variant: unissued value absent from all fixtures, malformed inputs (empty, invalid charset, truncated, overlong, corrupted copy of a real reference), the revoked reference, the withdrawn publication, the disabled branch reference, and Group A's T-OFF attempt.
- Oracle: every variant returns the same status 404 and code `QR_UNAVAILABLE`, and compare public error semantics pairwise, including any distinguishing fields or messages (FR-087, FR-089).
- No refusal response contains any fixture-derived tenant, branch, table or publication identifier; no commercial writes before/after each call.

**Supporting safety oracles** (serve only the three criteria): repeat — POST the same enabled reference twice → same observable menu, zero count deltas in orders, kitchen, sales, stock and requests. Success = 200 with the published set per Group B; no binding to specific field names, cookie mechanics or guest-row timing (W-1, W-4).

## 4. Future test files (separate; written at implementation, not now)

- AC-001: public refusal + T-OFF state in `qr-menu.pglite.test.ts` (T035); default-off staff-side state in T027. Anchor tasks.md:306.
- AC-003: T035 primary, publication fixtures via T027. Anchor tasks.md:308.
- AC-068: `qr-public-isolation.pglite.test.ts` (T091) with `qr-public-context.pglite.test.ts` (T008). Anchor tasks.md:373.
- Medium: PGlite with restricted role (plan §14). Plan §15 gates run at implementation time; not executed in this pass.

## 5. Unresolved wire decisions (non-binding; must not gate this design)

- **W-1** Exact request/response schema of the menu bootstrap. Cases assert observable published content, not field names.
- **W-2** How a never-issued valid reference is represented. Affects phrasing of Group A and the "unknown" variant only.
- **W-3** Whether refusal bodies are identical documents or equal after projection. Do not require byte-identical transport metadata.
- **W-4** Guest identity timing (menu bootstrap vs first submission). Excluded from binding oracles here; owned by the submission design (T038).

## 6. Validation

| Criterion | Cases | Verdict |
|---|---|---|
| AC-001 (spec.md:149) | Group A + T-OFF fixture | Covered: default-off → generic 404, no writes |
| AC-003 (spec.md:151) | B-1–B-3 + leak scan | Covered: branch contrast, exact prices, cross-branch and cross-tenant absence |
| AC-068 (spec.md:270) | Group C variants + equality oracle | Covered: unknown/malformed/revoked/unpublished indistinguishable, no disclosure |

Limits: self-check of this document against the three assigned clauses only. Product acceptance and the remaining QR criteria are open.
