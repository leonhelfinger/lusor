# Latency optimization report — open-source local runner

**Date:** 2026-12-28 · **Branch:** `perf/latency-speedup` (PR #155) · **Status:** Android + iOS Simulator implementation, microbenchmarks and live DeepSeek A/B complete

## Summary

This branch adds opt-in latency tracing, a reproducible measurement harness (external to this repo), and a set of latency optimizations for the open-source local phone runner. On the Pixel 6 Android 14 emulator used for measurement:

- Engine-backed persistent UI capture reduces a Bun state turn from **2,384 ms to 482 ms** (action time **2,026 → 195 ms**; warm captures 5–8 ms).
- Long-ASCII clipboard paste reduces a 5-case typing sequence from **35.9 s to 10.4 s**.
- Tool-path `phone.tap` + `phone.snapshot` falls from **4,898 ms to 1,805 ms**.
- A scripted-model end-to-end agent loop with 6.4 s of fixed simulated model latency falls from **19.07 s to 9.21 s** (2.07×), with both arms succeeding.
- Android screen-read block elision removes 8 earlier reads (24,912 characters) in a 10-snapshot scripted agent run.
- **Live DeepSeek final confirmation (19 valid tasks, 38 runs, 1 rep):** baseline **16/19** vs treatment **18/19** success; no task success regression; paired geometric-mean speedup **1.77× (95% CI 1.45–2.32×)**, median **1.55×**, 19/19 tasks faster, suite-total 2.08×; all harness guardrails pass.
- All tests pass (see Tests below); Android engine DEX and APK debug builds succeed.
- **iOS fast typing (Simulator + physical iPhone):** plain text defaults to **700 chars/s** through the WDA runner (`LUSOR_IOS_TYPING_SPEED` override; secrets keep 60). Simulator 60-char typing **1,621 → 672 ms (2.41×)** and 200-char typing **4,303 → 1,340 ms (3.21×)**; physical iPhone 16 Pro (iOS 27.2.1) **1,854 → 960 ms (1.93×)** and **4,506 → 1,434 ms (3.14×)**. All read-backs matched. State/screenshot/tap latency unchanged.
- **Paste:** Simulator-automatic only for **280+ characters** (fast typing wins below ~260; paste wins from ~280). On physical iPhones the runner's own pasteboard write does not reach the app under test; a host-set pasteboard + `preset_pasteboard` route works but is slower than fast typing, so device builds use fast typing.
- **iOS live A/B:** Simulator 28/28 success in every 2-rep run; wall geomean varied **0.94× / 1.03× / 1.21×** across three runs because model step counts dominate (e.g. one Safari outlier at 57.5 s) — live wall time is not a reliable measure of the typing change. Physical read-only Settings tasks: 12/12 each in two runs; pooled **1.105× (95% CI 1.014–1.214×)**, p=0.054. Scripted Reminders create **1.14×**; tap-only dark toggle 0.94×. See [IOS.md](IOS.md).
- **iOS round-trip reduction (Simulator; 28 runs per run):** preloading the matching app skill removes the mandatory first `read` round (spent on the skill in 12/14 runs, median 1.36 s), and Settings/goto/codemode fixes remove failed-round recoveries. Final vs baseline (`ios-live-roundtrips-20261228`): **28/28 success**, paired wall **1.23× (95% CI 1.10–1.38×)**, median 1.22×, p=0.0032, suite-total 1.253×; incremental vs the previous typing-only treatment (`ios-live-roundtrips-inc-20261228`): **1.43× (95% CI 1.24–1.66×)**, median 1.39×, p=0.0002, suite-total 1.573×. Skill-read rounds **12 → 0**; median top-level tools **4.5 → 3**; failed tool calls **18 → 2** in the incremental run. See [IOS.md](IOS.md).

**Scope caveat:** every number above is for the **open-source local runner** on an Android emulator or iOS Simulator, not Lusor's production harness, AndroidWorld or the production iOS harness. The production-run analysis (published 2026-11-09 data) is directional evidence only.

## Changes on `perf/latency-speedup`

| Commit | Change |
|---|---|
| `ca609fc` | `perf: add opt-in latency trace for local runs` — `--trace <file>` / `LUSOR_BENCH_TRACE` JSONL; no-op when off |
| `e9cc620` | `perf: trace send-check model calls and compaction` |
| `2f81be8` | `perf: paste long ASCII text and classify adb type timeouts` |
| `778a431` | `perf: reuse a single slow UI capture for adaptive settle` |
| `7f9aa7b` | `perf: faster Android engine typing with accessibility fallback` |
| `812c837` | `perf: skip redundant guard probes and send-gate pre-reads` |
| `ef83d48` | `perf: elide earlier Android screen reads` |
| `7606d7f` | `perf: overlap startup lock check and first screen read` |
| `826afc0` | `feat: add opt-in persistent Android engine driver` |
| `b676140`, `6b02c7e` | `docs: baseline, preliminary results and scripted-model harness results` |
| `d0b9667` | `perf(ios): add paste-based typing and settle-aware reads` — paste for long replacements, WDA settle metric, tests, docs; results in [IOS.md](IOS.md) |
| `62db3f3` | `fix(ios): restrict paste to Simulator after physical-device validation` — signed WDA run on iPhone 16 Pro (iOS 27.2.1); physical read-only A/B and microbenchmarks in [IOS.md](IOS.md) |
| `deb7392` | `perf(ios): speed up plain typing on Simulator and physical iPhone` — 700 chars/s default, 280-char Simulator paste threshold, device host-preset paste option; results in [IOS.md](IOS.md) |
| `081251e` | `perf(ios): remove skill-read round trips and make goto failures actionable` — preloaded app skills, updated Settings skill, faster `phone_goto` failure with visible-row candidates, codemode `wait`/`press`/`goto` argument compatibility; results in [IOS.md](IOS.md) |
| `f5b8057`, `25b345c` | `fix(ios): cover both Settings appearance labels and allow longer goto scans` + `docs(ios): record round-trip reduction and physical iPhone results` — Display & Brightness on physical iOS 27.2.1, longer explicit-timeout scan budget, full Simulator/incremental/physical results in [IOS.md](IOS.md) |

The persistent engine driver is opt-in: set `LUSOR_ANDROID_ENGINE=1` and optionally `LUSOR_ANDROID_ENGINE_DEX=<path to classes.dex>`; otherwise behavior is unchanged. It only handles tree captures and falls back to `AdbDriver` on any failure.

## iOS Simulator + physical iPhone extension

This update also optimizes the open-source local iOS path on an **iPhone 18 Pro Simulator (iOS 27.2)** and a **physical iPhone 16 Pro (iOS 27.2.1, USB)** with the `apps/ios-wda` runner:

- **Fast synthesized typing (Simulator + device):** the WDA runner accepts `typing_speed` (WDA default 60); the local iOS client sends **700** for plain text unless `LUSOR_IOS_TYPING_SPEED` overrides it. Secrets keep the default cadence and never use paste. Deterministic 3-rep Simulator typing: 60 chars **1,621 → 672 ms (2.41×)**, 200 chars **4,303 → 1,340 ms (3.21×)**; 2-rep physical iPhone: 60 chars **1,854 → 960 ms (1.93×)**, 200 chars **4,506 → 1,434 ms (3.14×)**. Every read-back matched.
- **Paste (Simulator automatic, device host-preset):** Simulator `clear: true` replacements at **280+ chars** use `paste: true` (measured crossover: fast typing wins below ~260, paste wins from ~280). On physical iPhones the UI-test runner's own `UIPasteboard` write does not reach the app under test; a host-set pasteboard + `preset_pasteboard: true` works (verified, 47 chars in 1.84 s) but is slower than fast typing, so device builds ignore automatic `paste` and type quickly.
- **Settle-driven post-action reads:** tree reads ask the runner to wait for app idle (`settle: true`, 1.2 s bound) and report `metrics.settle`; when settled, the agent skips the fixed 1 s post-action delay. Warm state reads (~106 ms Simulator, ~250 ms iPhone), screenshots (~78/122 ms) and raw taps (~318/332 ms) are otherwise unchanged.
- **Round-trip reduction (Simulator + physical):** the runner matches the foreground app against the resolved app skills and preloads the matching SKILL.md in the initial-screen message, removing the mandatory `read(skill://…)` model round (12/14 runs; median 1.36 s). The Settings skill now covers both appearance labels seen (Appearance on the iOS 27.2 Simulator, Display & Brightness on the physical iOS 27.2.1 build) and the tree-only `phone_scrape` limit. `phone_goto` fails faster with the tappable rows on screen when a name is missing, and codemode accepts the top-level-style `phone.wait({ms})`, `phone.press({key})` and `phone.goto([...])` forms.
- **Simulator live DeepSeek A/B (7 tasks, 2 reps, 28 runs per run):** every run passed **28/28** with no regressions. Typing+settle alone measured **0.94× / 1.03× / 1.21×** across three runs because model step counts dominate (one Safari outlier at 57.5 s; one earlier `phone_goto` loop). With round-trip reduction: final vs baseline **1.23× (95% CI 1.10–1.38×)**, median 1.22×, p=0.0032, suite-total 1.253×; incremental vs the previous typing-only treatment **1.43× (95% CI 1.24–1.66×)**, median 1.39×, p=0.0002, suite-total 1.573×. Median wall 9.13 s → 6.84 s; skill-read rounds 12 → 0; median top-level tools 4.5 → 3; failed tool calls 18 → 2 in the incremental run.
- **Scripted fixed-action check (`ios-scripted-fast-20261228`, 3 reps):** typed Reminders create **8,018 → 7,022 ms (1.14×)**; tap-only Settings dark toggle 3,068 → 3,276 ms (0.94×); 3/3 success each.
- **Physical iPhone read-only A/B:** two earlier 2-rep runs, all **12/12 success** each; pooled 12 pairs **1.105× (95% CI 1.014–1.214×)**, p=0.054. New round-trip incremental (previous treatment vs final; `ios-device-roundtrips-inc-20261228`): **6/6 + 6/6**, paired **1.211× (95% CI 1.131–1.298×)**, median 1.212×, p=0.031, median wall 5.72 s → 4.54 s; skill reads 6 → 0 and 5/6 treatment runs used 2 top-level calls instead of 3. No Reminders/Safari writes on the personal phone; no production canary/telemetry.
- Full detail, per-task tables, paste/settle/typing mechanics and limitations: [IOS.md](IOS.md). iOS harness scripts and raw artifacts live outside this repository in `benchmarks/local/ios_microbench.py`, `ios_scripted.py`, `ios_suite.py`, `ios_device_bench.py`, `lib/ios_*` and `results/ios-*`.

## Evidence map

- Production trace analysis: [BASELINE.md](BASELINE.md) (verified breakdown of the 116-task published run).
- Microbenchmark baseline + treatment spot checks: [BASELINE.md](BASELINE.md), [RESULTS.md](RESULTS.md).
- iOS Simulator microbenchmarks, live A/B and scripted checks: [IOS.md](IOS.md).
- Scripted-model harness validation (fixed trajectory, synthetic 1.6 s latency, not a real model): [RESULTS.md](RESULTS.md).
- Raw benchmark artifacts live outside the repository in the project workspace: `benchmarks/local/results/`.
- Research memos and the 23-task protocol live outside the repository in the project workspace: `research/`.

## Live DeepSeek results

- **Pilot** (`benchmarks/local/results/pilot-live-20261228`): 23 tasks × 2 arms × 1 rep, 46 runs, zero harness errors. Baseline 14/23 vs treatment 17/23 success; geometric-mean **2.07×** (95% CI 1.55–2.87×), median 1.77×. Verdict: SPEEDUP CONFIRMED.
- **Final confirmation** (`benchmarks/local/results/final-live-20261228`): 19 valid tasks × 2 arms × 1 rep, 38 runs, zero harness errors. Baseline **16/19** (84.2%) vs treatment **18/19** (94.7%); paired geometric-mean **1.77×** (95% CI 1.45–2.32×), median **1.55×**, **19/19 tasks faster**, suite-total **2.08×**, sign-flip p=0.0001; non-inferiority and no-regression guardrails PASS. Median wall 62.1 s → 38.8 s; p90 146.9 s → 64.0 s.
- Trace medians/run: adb commands 44.6 s → 5.2 s; send-gate pre-read 6.66 s → 0.21 s; initial screen 2.08 s → 0.22 s; model gaps 13.8 s → 15.1 s (not improved; the gain is device/harness time).
- Valid-task exclusions, fixed before confirmation: G09/G11 (Quick Settings/SystemUI actions blocked by the safety guard on this image — both arms failed), G13 (stopwatch ran per treatment UI state, but `uiautomator dump` cannot read the animating screen — grader limitation), G22 (both arms produced no JPG on this image). G07 (24h format) stays in the valid set and failed on both arms.
- Harness corrections after the pilot: screen timeout 60 s → 600 s + refreshed `clean` snapshot (G23 now passes both; baseline 101.3 s → treatment 48.7 s), font-scale golden 1.3 → 2.0 (G10 now passes both; 57.1 s → 25.7 s), validation 23/23 clean-fail + 17/17 goldens (`results/validate-20261228-v2`).

## Limitations and next steps

- Scope is the **open-source local runner on a Pixel 6 Android 14 emulator**, an **iPhone 18 Pro Simulator (iOS 27.2)**, and one **physical iPhone 16 Pro (iOS 27.2.1, read-only Settings checks)**; results do not establish production AndroidWorld/iOS-harness speedups. The iOS live wall suite is small (7 tasks, R=2 per run) and model-step-dominated; three runs gave 0.94×/1.03×/1.21× geomeans despite 84/84 success. The deterministic typing wins (Simulator 2.41×/3.21×; iPhone 1.93×/3.14×) are the clean iOS evidence. Automatic paste is Simulator-only (280+ chars); device paste requires a host-set pasteboard or another mechanism. Physical coverage is read-only, 6 pairs per run; Reminders/Safari writes, other devices/iOS versions, battery/thermal behavior, and production telemetry/canary remain uncovered. The production-facing recommendations (map_app cache/precompute, thinking/round-trip policy, hosted polling) remain proposals justified by the published trace analysis and local prototypes.
- One repetition per task in the final confirmation; MDE is large (~42% for this spread), so individual task ratios and small effects are noisy. Observed effects are much larger than the MDE. A larger R=3/R=5 run would tighten CIs but was not completed here.
- The mock/scripted checks are harness tests only and are not included in model-accuracy claims.
- Next production candidates: port the persistent capture engine and fast typing default paths, cache/precompute `map_app`, codemode-first turn policy, a cache-preserving thinking-effort A/B on a fixed task policy, a **physical-iPhone paste mechanism** (host/CoreDevice pasteboard integration; host-set paste is verified but currently slower than 700 chars/s typing), and production canary/telemetry runs for both platforms.

## Reproduce

```bash
# from the workspace root (external benchmark harness)
cd benchmarks/local
python3 -m unittest discover -s tests -p 'test_*.py'        # 97/97
python3 microbench.py run --cells M2 --n 10 \
  --env LUSOR_ANDROID_ENGINE=1 \
  --env "LUSOR_ANDROID_ENGINE_DEX=/abs/path/lusor/apps/android-engine/out/classes.dex" \
  --lusor-repo "/abs/path/lusor" --out-dir results --run-id micro-treatment-engine-m2

# live E2E once .env contains DEEPSEEK_API_KEY:
./run_suite.py --arms baseline,treatment \
  --arm-repo baseline="/abs/path/lusor-baseline" --arm-repo treatment="/abs/path/lusor" \
  --reps 1 --seed 20261228 --model deepseek/deepseek-flash \
  --reset-mode snapshot --snapshot clean --out-dir results --run-id pilot-live
```

All product changes are on `perf/latency-speedup`. The external benchmark harness, raw traces, and full pilot/confirmation artifacts are available separately from the working workspace; this repository carries the product changes, tests, and summary docs.
