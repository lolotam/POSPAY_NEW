# Models

The model catalogue for POSPAY_NEW: which models we can use, through which CLI, what they cost, and
what each one does in the pipeline today. Stage routing itself lives in [PIPELINE.md](PIPELINE.md);
this file is the reference it draws on. Last updated 2026-12-19 (tiers, fallback, Neon reviewer, Helium executor).

Prices are per 1M tokens in USD. We pay through subscriptions (coding plans), not per token, so API
prices are a proxy for how fast a model drains a plan's quota, not a bill.

## Current routing (owner decisions)

| Role | Model | CLI | Since |
|---|---|---|---|
| Implementer (all coding, fixes, debates that were M4) | DeepSeek-Flash, `--effort high` | mcode | 2026-12-18, trial; M4 and M3.1 Flash paused until DeepSeek is approved |
| Spec, plan, plan critique | astra 6.3, high | Codex, read-only | 2026-12-11 |
| Review (light/medium) | gpt-6.2-sol, medium | Codex, read-only | 2026-12-10 |
| agy reviewer: light-tier review, review debate (heavy, money, security), rechecks | Gemini Neon, high (`gemini-4-neon-high`); replaced Carbon | agy | 2026-12-19 |
| GitHub PR review (heavy tier, on `@codex review`) | Codex GitHub bot | GitHub | 2026-12-10 |
| Implementer fallback (automatic, no owner card) when DeepSeek fails: quota (2056), error or stall | GLM-5.3-Flash (`zai-coding-plan/glm-5.3-flash`) | OpenCode | 2026-12-19 |
| A Flash model fails the same issue twice | PM decides; gpt-6.2-sol may fix | Codex | 2026-12-19 |
| agy executor (tests written by agy, any agy implementer step); replaces Hydrogen | Gemini Helium, high (`gemini-helium-high`) | agy | 2026-12-19 |

Model tiers (owner, 2026-12-19). Compare models only within a tier:

| Tier | Models | Status |
|---|---|---|
| Flash | DeepSeek-Flash, GLM-5.3-Flash, MiniMax M3.1 Flash | DeepSeek main, GLM-5.3-Flash fallback, M3.1 paused |
| Large | MiniMax M4, GLM-5.4 | not used until the owner says otherwise (cost, speed) |

Rules that cut across models:

- The reviewer is never from the implementer's family: when MiniMax (including DeepSeek on mcode) or
  GLM implements, Codex or Neon reviews.
- No model outside the routing without an owner card. The only automatic switch is DeepSeek-Flash to
  GLM-5.3-Flash; report it.

## MiniMax M Plan (mcode)

M4, M3.1 Flash and DeepSeek-Flash draw from **one shared quota pool** on the M Plan; they do not have
separate quotas. The owner has two MiniMax accounts and can switch mcode between them.

| | MiniMax M4 | MiniMax M3.1 Flash | DeepSeek V4.1 Flash (`DeepSeek-V4.1-Flash-1214`) |
|---|---|---|---|
| mcode model id | `minimax/MiniMax-M4` | `minimax/MiniMax-M3.1-Flash` | `minimax/DeepSeek-Flash` |
| OpenCode model id | `minimax-coding-plan/MiniMax-M4` | `minimax-coding-plan/MiniMax-M3.1-Flash` | `minimax-coding-plan/DeepSeek-Flash` |
| 5-hour window | not consumed | consumed | not consumed |
| Weekly window | consumed | consumed | consumed |
| Quota drain | fastest (docs name M4) | lighter | lighter |
| Input / output | 0.80 / 3.10 | 0.15 / 0.60 | 0.30 / 1.20 peak; 0.15 / 0.60 off-peak |
| Cache read | 0.05 | 0.015 | 0.006 peak; 0.003 off-peak |
| Context window | 1M (desktop default 400K) | 1M (desktop default 512K) | 1M (desktop default 400K) |
| Max output | 256K | 512K | 384K |
| Input | text, image, video | text, image, video | text, image |
| Thinking | always on, `effort` low to max | always on, `effort` low to max | toggleable, default `high` |

Notes:

- The docs publish no per-model quota multiplier. By API price, M4 costs about 5x M3.1 Flash per token;
  DeepSeek costs 2x M3.1 Flash at peak and the same off-peak, with the cheapest cache reads.
- DeepSeek peak hours: 01:00–04:00 and 06:00–10:00 UTC, Monday to Friday, except Chinese public
  holidays (Kuwait time 04:00–07:00 and 09:00–13:00). Every other hour, and the whole weekend, is
  off-peak at half price. Long or batch runs belong off-peak.
- Keep the context at the 400K default, not 1M: every agent step re-reads the whole context, and the
  default saves roughly 60–75% of quota on a long run.
- Rate limits are separate from quota: one row of 200 RPM and 10M TPM covers all three models. A rate
  limit is not an empty quota.
- Error 2056 means the weekly quota is used up.
- `mmx quota` shows the weekly and 5-hour percentages, but it keeps its own login and may report a
  different account than mcode. To check the account mcode actually uses, send mcode a one-line probe.

Sources: MiniMax M Plan introduction, FAQ and usage rules, pricing overview, model matrix and rate
limits (platform.minimax.io/docs), checked 2026-12-18.

## Z.AI GLM (OpenCode)

GLM models run only through OpenCode, provider `zai-coding-plan` (Z.AI Coding Plan subscription). The
login is stored by OpenCode itself (`opencode auth login zai-coding-plan --method key`); the
`ZHIPU_API_KEY` environment variable is not used.

| | GLM-5.4 | GLM-5.3 | GLM-5.3-Flash | GLM-5.3-FlashX |
|---|---|---|---|---|
| OpenCode model id | `zai-coding-plan/glm-5.4` | `zai-coding-plan/glm-5.3` | `zai-coding-plan/glm-5.3-flash` | not on the coding plan |
| Input | 1.40 | 1.40 | 0.15 | 0.37 |
| Cached input | 0.26 | 0.26 | 0.03 | 0.075 |
| Cached input storage | free for a limited time | free for a limited time | free for a limited time | free for a limited time |
| Output | 4.40 | 4.40 | 0.50 | 1.25 |

Notes:

- GLM-5.3-Flash is priced like M3.1 Flash and off-peak DeepSeek; GLM-5.4 and GLM-5.3 are close to M4 on
  input and above it on output.
- The Coding Plan's own quota rules (windows, per-model drain) are not recorded yet. Context window
  and maximum output are not recorded yet.
- GLM-5.3-Flash is the automatic implementer fallback (owner, 2026-12-19); a trial against DeepSeek-Flash is running. GLM-5.4 and GLM-5.3 are not used.

Source: Z.AI pricing page (docs.z.ai), pasted by the owner 2026-12-19.

## Codex (OpenAI, Codex Pro subscription)

| Model | Used for |
|---|---|
| astra 6.3, high | specs, plans, plan critique (fallback astra 6.2, medium) |
| gpt-6.2-sol, medium | reviews; implementer fallback |
| Codex GitHub bot | heavy-tier PR review on `@codex review` |

## Antigravity (agy: Ultra account and several Pro accounts)

agy model labels come from `agy models`; the effort is part of the label.

| | Gemini Helium | Gemini 4 Hydrogen | Gemini 4 Neon | Gemini 4 Carbon |
|---|---|---|---|---|
| agy labels | `gemini-helium-{low,medium,high,xhigh}` | `gemini-4-hydrogen-{low,medium,high,xhigh}` | `gemini-4-neon-{low,medium,high,xhigh}` | `gemini-4-carbon-{low,medium,high}` |
| Input / output (API) | 1.50 / 7.50 | 1.50 / 7.50 | 3.00 / 15.00 | 4.00 / 20.00 |
| Speed | very fast (~251 tok/s) | very fast | medium (~127 tok/s) | slow (~46 tok/s) |
| Default effort | high | high | high | medium |
| Tier | fast executor | fast executor (superseded by Helium) | strong, best value | strongest, long-horizon research |
| Our use | **agy executor: test-writing lane and agy implementer lane, `gemini-helium-high` (owner, 2026-12-19)** | replaced by Helium (owner, 2026-12-19) | **reviewer and debate (owner, 2026-12-19)** | replaced by Neon (owner, 2026-12-19) |

Notes:

- Output price includes thinking tokens. Batch/Flex is half price; cache reads are about 95% off
  (0.075 for Helium/Hydrogen, 0.15 for Neon).
- Helium (released 2026-12-18) costs the same as Hydrogen, uses over 40% fewer output tokens at the
  default effort, and adds a `minimal` effort in the API (agy lists low to xhigh only).
- Neon sometimes beats Carbon on practical coding and security benchmarks, at about twice the speed
  and a lower price; that is why it replaced Carbon as our agy reviewer.
- Raise Neon to `xhigh` only for very hard problems; xhigh burns many thinking tokens.
- agy also offers `gemini-pro-orchestrator-neon` and `gemini-pro-orchestrator` (Carbon) orchestrator
  modes, and Claude Opus/Sonnet 5.5 labels; none are in our routing.
- The same agy review rules apply to Neon as they did to Carbon: disposable detached worktree,
  before/after check, reviewer-skill preamble.

Source: comparison pasted by the owner 2026-12-19; labels checked with `agy models` the same day.

## Claude (Claude Ultra)

The orchestrating sessions (PM and leads) run on Claude. Claude quota is protected: at 90% of the
weekly limit, every session freezes until reset. Fable 5.2 was the advisor and a reviewer earlier; it
is out of the current routing.
