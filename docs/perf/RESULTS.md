# Preliminary results — treatment branch (microbenchmarks only)

**Status:** live pilot and final 19-task confirmation complete · **Treatment:** local branch `perf/latency-speedup` · **Baseline:** instrumented `main` @ `ca609fc` (Tier 1 microbench) / `0c2b93e` (E2E baseline worktree)  
**Scope:** open-source local runner on the Pixel 6 Android 14 emulator described in [BASELINE.md](BASELINE.md). Live-agent numbers below are real DeepSeek Flash runs on the local 23-task suite, not AndroidWorld or production.

## Tier 1 microbenchmark spot checks

| Measurement | Baseline | Treatment | Notes |
|---|---:|---:|---|
| M2 Bun direct state turn, wall median | 2,383.8 ms (n=30) | **481.9 ms** (n=10) | 4.95× faster; treatment env `LUSOR_ANDROID_ENGINE=1`; includes engine push+startup |
| M2 Bun direct state turn, action op median | 2,026.5 ms (n=30) | **194.5 ms** (n=10) | 10.4× faster; warm captures inside one process were **5–8 ms** (manual 3-capture check, 47 ms first) |
| M5 tool-path `phone.tap` + `phone.snapshot`, wall median | 4,897.8 ms (n=10) | **1,804.8 ms** (n=3) | 2.71× faster |
| M5 same, action op median | 4,466.9 ms (n=10) | **1,037.7 ms** (n=3) | 4.30× faster |
| M6 Bun typing sequence (5 cases, wall median) | 35,912.9 ms (n=10 iterations) | **10,403.7 ms** (n=3 iterations) | 3.45× faster; long ASCII now pastes instead of `input text` |
| M6 Bun typing action op median | 5,963.5 ms (n=50 cases) | **1,834.0 ms** (n=15 cases) | 3.25× faster |
| M1 Bun `devices` | 216.6 ms (n=30) | unchanged | Engine not involved |

**Parity check:** on the Settings home screen, the engine-backed capture returned 62 elements vs 63 from `AdbDriver`; the only difference was an unlabeled `android:id/statusBarBackground` node. The engine-derived package (`com.android.settings`) matched, and a tool-path `phone.tap({text:"Battery"})` + `phone.snapshot()` succeeded.

Live-agent validation is covered below. Microbench M4 had only 5/30 valid samples per variant in baseline (benchmark cell state-reset bug); it is not used for claims.

## Scripted-model harness check (no API key; not an LLM benchmark)

To exercise the real agent loop before the DeepSeek key was available, a local OpenAI-compatible mock served a fixed four-call trajectory (`phone_open` Settings → `phone_tap` Battery → `phone_snapshot` → `done`) with an artificial 1.6 s delay before each model reply. Proposal pins explicitly said this mock is not a model and its latency is fabricated; it only validates behavior and isolates harness/tool cost.

| Arm | Success | Wall | `send_gate_preread` | `adb_cmd` events |
|---|---|---:|---:|---:|
| Baseline (`main` + instrumentation) | yes (`done` accepted) | 19,069 ms | 1 | 18 |
| Treatment, engine off | yes | 17,011 ms | 0 | 15 |
| Treatment, engine on | yes | **9,207 ms** | 0 | 7 |

With 6.4 s of scripted model delay in every arm, the remaining tool/harness time falls from ~12.7 s to ~2.8 s with the engine (about 4.5× less non-model time); the total is 2.07× faster. The `send_gate_preread` event disappearing on treatment confirms the send-gate reuse change is active, and all three runs completed the same task with the same model context budget. Live DeepSeek results follow below.

## Live DeepSeek pilot (23 tasks × 2 arms × 1 rep)

Run: `benchmarks/local/results/pilot-live-20261228` · model `deepseek/deepseek-flash`, default `thinking=low`, local runner default `--read tree`, 300 s task timeout, snapshot `clean`, treatment env `LUSOR_ANDROID_ENGINE=1`.

- **46/46 runs completed** with zero harness errors.
- Success: **baseline 14/23 (60.9%)**, **treatment 17/23 (73.9%)**; no task success regression; non-inferiority guardrail passed (diff +13.0 pp, 95% CI [0, 26.1]).
- Paired per-task geometric-mean speedup **2.07× (95% CI 1.55–2.87×)**; median ratio **1.77×**; 95.7% of tasks faster; sign-flip p=0.0001. Suite-total speedup 2.30×.
- Trace medians per run: `adb_cmd` **60.6 s → 6.2 s**; send-gate pre-read **8.41 s → 0.006 s**; top-level tools 82.9 s → 32.3 s; initial screen 2.17 s → 0.42 s; model gaps stayed comparable (17.0 s → 16.0 s).
- Verdict from the harness analyzer: **SPEEDUP CONFIRMED** (scope: open-source local runner, this emulator/suite/model). Raw: `summary.json`, `summary.md`, `REPORT.md`, `runs.jsonl` and traces under the run directory.

### Pilot-identified harness issues and follow-up

The pilot surfaced fixture issues, which were fixed and re-checked before the confirmation run:

- **G09 (auto-rotate) and G11 (brightness):** invalid on this image with the local safety guard — Settings has no Auto-rotate row, and Quick Settings actions are refused as SystemUI/lock-uncertain. Excluded from the valid-task confirmation set; both arms had failed.
- **G10 (largest font):** this Android 14 image's largest font scale is **2.0**, not the 1.3 the harness originally expected. Grader/golden fixed and revalidated (23/23 clean-fail, 17/17 goldens). Rerun: baseline pass 57.1 s, treatment pass 25.7 s.
- **G23 (contact + SMS):** baseline had failed because the one-minute screen timeout locked the emulator mid-task. Baseline timeout increased to 10 min and clean snapshot refreshed; rerun passed both arms (baseline 101.3 s, treatment 48.7 s).
- **G13 (stopwatch):** treatment's own UI state shows the stopwatch running with Pause/Lap, but the harness's `uiautomator dump` grader returned no nodes while the stopwatch was animating — a grader limitation; excluded from the valid set with that note.
- **G22 (camera):** neither arm produced a JPG file on this emulator image; excluded as an image/setup limitation.
- **G07 (24-hour format):** both arms genuinely failed to change `secure/time_12_24`; retained in the valid set as a task both arms fail (no regression).

Rerun artifacts: `benchmarks/local/results/rerun-fixed-20261228/`; validation: `results/validate-20261228-v2/validation.json`.

## Final live confirmation (19 valid tasks × 2 arms × 1 rep)

Run: `benchmarks/local/results/final-live-20261228` · same emulator, snapshot `clean` (refreshed), model `deepseek/deepseek-flash`, default thinking low, 300 s per-task timeout, treatment `LUSOR_ANDROID_ENGINE=1`. Valid-task set excludes G09, G11 (SystemUI/Quick Settings-only tasks blocked by the safety guard on this image), G13 (animated stopwatch not readable by the harness `uiautomator dump` grader) and G22 (no JPG produced on either arm); G07 remains in the set and fails on both arms.

- **38/38 runs covered, zero harness errors.** Success: **baseline 16/19 (84.2%)**, **treatment 18/19 (94.7%)**; success non-inferiority PASS (+10.5 pp, 95% CI [0, 26.3]); no task-level success regression.
- Paired per-task geometric-mean speedup **1.77× (95% CI 1.45–2.32×)**; median ratio **1.55×**; **19/19 tasks faster**; sign-flip p=0.0001. Suite-total ratio **2.08×**.
- Median wall per task: **baseline 62.1 s → treatment 38.8 s**; p90 146.9 s → 64.0 s.
- Trace medians per run: `adb_cmd` **44.6 s → 5.2 s**; send-gate pre-read **6.66 s → 0.21 s**; top-level tools 76.1 s → 32.0 s; initial screen 2.08 s → 0.22 s. Model-gap sums were 13.8 s → 15.1 s (not reduced — the win is device/harness time).
- Fast-path subset: 1.78×; holdout subset: 1.62×; non-holdout: 1.82× (all tasks faster).
- Baseline timeouts on G01 and G18 (300 s cap) both passed on treatment (26.8 s and 65.7 s). G07 (24-hour format) failed on both arms; treatment parked waiting for human input, baseline finished with the setting unchanged.
- Tokens/cost are not compared here: provider-reported cost was 0.0 (not exposed by this local path) and treatment runs completed more tasks. Use wall-clock and success guardrails, not token totals, for this comparison.

## What changed on this branch (so far)

1. **`perf: add opt-in latency trace for local runs`** (`ca609fc`) — `--trace <file>` / `LUSOR_BENCH_TRACE` JSONL with run/session/model/tool/guard/settle/ADB timings; no behavior change when off.
2. **`perf: trace send-check model calls and compaction`** (`e9cc620`) — auxiliary model + compaction events.
3. **`perf: paste long ASCII text and classify adb type timeouts`** (`2f81be8`) — ASCII lines ≥24 chars paste via clipboard; adb timeouts carry `failure:"timed_out"` and `input text` is capped at 10 s.
4. **`perf: reuse a single slow UI capture for adaptive settle`** (`778a431`) — when a second capture can't fit inside the settle budget, the first capture is reused instead of sleeping and reading twice.
5. **`perf: faster Android engine typing with accessibility fallback`** (`7f9aa7b`) — DEX plain key delay 20→10 ms / shift step 4→2 ms; APK replace-style typing prefers accessibility `ACTION_SET_TEXT` with DEX fallback.
6. **`perf: skip redundant guard probes and send-gate pre-reads`** (`812c837`) — local foreground guard uses the last read's app; send-gate reuses a fresh tree for up to 10 s while `sendTreeFresh`.
7. **`perf: elide earlier Android screen reads`** (`ef83d48`) — block elision (keep 2, elide 8) now covers Android screen JSON from `phone_*` and `codemode`; enabled by default with `LUSOR_ELIDE_SCREEN_READS=off` opt-out.
8. **`perf: overlap startup lock check and first screen read`** (`7606d7f`) — initial capture runs alongside the lock probe and aborts if locked.
9. **`feat: add opt-in persistent Android engine driver`** (`826afc0`) — `LUSOR_ANDROID_ENGINE=1` (+ optional `LUSOR_ANDROID_ENGINE_DEX=<classes.dex>`) routes tree captures through a persistent `LocalMain serve-stdin` process and falls back to adb; only captures use the engine (all other actions remain on `AdbDriver`).

Tests at this point: **153 local + 274 agent-service pass**, typecheck/check pass, engine DEX builds, APK debug build succeeds.

## Reproduction (targeted treatment runs)

```bash
cd benchmarks/local
python3 microbench.py run --cells M2 --n 10 \
  --env LUSOR_ANDROID_ENGINE=1 \
  --env "LUSOR_ANDROID_ENGINE_DEX=/abs/path/lusor/apps/android-engine/out/classes.dex" \
  --lusor-repo "/abs/path/lusor" --out-dir results --run-id micro-treatment-engine-m2
```

Raw runs: `benchmarks/local/results/micro-baseline-20261228/`, `micro-treatment-engine-m2-20261228/`, `micro-treatment-m5-20261228/`, `micro-treatment-m6-20261228/`.

## Next

- Run deterministic validation + Tier 2 pilot baseline vs treatment (`--reps 1` then dev/final) once `DEEPSEEK_API_KEY` is available in the workspace `.env`.
- If any behavioral change regresses task success, revert it or gate it.
- Final interleaved A/B, full results, limitations, and application-oriented report.


## iOS Simulator (iPhone 18 Pro, iOS 27.2) and physical iPhone (iPhone 16 Pro, iOS 27.2.1) — separate from the Android results above

Full report: [IOS.md](IOS.md). Raw runs: `ios-micro-20261228/`, `ios-micro-typing-fast-20261228/`, `ios-scripted-fast-20261228/`, `ios-live-roundtrips-20261228/`, `ios-live-roundtrips-inc-20261228/`, `ios-live-fast2-20261228/` (plus earlier `ios-live-20261228/`, `ios-live-fast-20261228/`), `ios-device-fast-micro-20261228/`, `ios-device-20261228/`, `ios-device-fast-20261228/`, `ios-device-roundtrips-inc-20261228/` under `benchmarks/local/results/`.

**Tier 1 microbenchmarks, Simulator (3 reps, no model):** fast typing at 700 chars/s — 60 chars **1,621 → 672 ms (2.41×)**, 200 chars **4,303 → 1,340 ms (3.21×)**, all read-backs verified; 280+ chars auto-paste on Simulator; state read 110 → 106 ms, screenshot 81 → 78 ms, tap 318 → 318 ms, startup 172 → 185 ms (noise).

**Tier 1 microbenchmarks, physical iPhone 16 Pro (2 reps, no model):** 60 chars **1,854 → 960 ms (1.93×)**, 200 chars **4,506 → 1,434 ms (3.14×)**; state 250 → 260 ms, screenshot 124 → 122 ms, tap 332 → 333 ms, startup 163 → 178 ms (noise). Paste is host-preset only on device (verified 47 chars in 1.84 s) and is slower than fast typing, so automatic paste is Simulator-only.

**Simulator live DeepSeek A/B (7 tasks × 2 arms × 2 reps per run):** every run passed **28/28 (14/14 each arm)** with no regressions, zero harness errors/timeouts. Paired wall geomean varied **1.21× → 1.03× → 0.94×** across three runs as model step counts changed (one Safari treatment outlier 57.5 s; one earlier Dark Mode `phone_goto` loop). Latest run: median completed wall 9.05 s → 7.99 s, trace tool time 2,452 → 1,980 ms. Live wall time is model-dominated and not a reliable measure of typing; the deterministic typing microbench and fixed Reminders script are the clean evidence.

**Round-trip reduction — final vs baseline (`ios-live-roundtrips-20261228`):** 28/28 success; paired wall **1.23× geometric mean (95% CI 1.10–1.38×)**, median 1.22×, 85.7% faster, sign-flip p=0.0032, suite-total 1.253×; median completed wall 9.03 s → 7.37 s, p90 28.44 s → 17.95 s. Trace medians: top-level tools 4 → 3, tool time 3,206 → 2,029 ms, model gap 4,000 → 3,223 ms; skill-read calls 12 → 0.

**Round-trip reduction — incremental vs previous typing-only treatment (`ios-live-roundtrips-inc-20261228`):** 28/28 success; paired wall **1.43× geometric mean (95% CI 1.24–1.66×)**, median 1.39×, 85.7% faster, sign-flip p=0.0002, suite-total 1.573×; median completed wall 9.13 s → 6.84 s; top-level tools 4.5 → 3; model gap 4,639 → 2,746 ms; skill-read calls 12 → 0; failed tool calls 18 → 2. Preloading the matching app skill removes the mandatory first `read` round; Settings/goto/codemode fixes remove failed-round recoveries. I05 (Reminders, no matching skill) remains model-step-driven.

**Scripted fixed-action check (3 reps, no model):** Reminders create with 86-char title 8,018 → 7,022 ms (**1.14×**); tap-only Settings dark toggle 3,068 → 3,276 ms (0.94×); 3/3 success each.

**Physical read-only Settings A/B (3 tasks × 2 arms × 2 reps per run, two runs):** 12/12 success each; pooled 12 pairs **1.105× geometric mean (95% CI 1.014–1.214×)**, median 1.067×, sign-flip p=0.054. Read-only only, no Reminders/Safari writes; no production/canary claim.

**Physical round-trip incremental (`ios-device-roundtrips-inc-20261228`, previous treatment vs final):** 6/6 each arm; paired 6 pairs **1.211× geometric mean (95% bootstrap CI 1.131–1.298×)**, median 1.212×, sign-flip p=0.031; median wall 5.72 s → 4.54 s. Skill reads 6 → 0; 5/6 treatment runs used 2 top-level calls instead of 3. Read-only Settings About tasks only; no typing.
