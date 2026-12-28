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
- **iOS Simulator extension (this update):** long replacement typing (200 chars) **4,307 ms → 1,610 ms (2.68×)**; state/screenshot/tap latency unchanged. Live DeepSeek suite (7 tasks × 2 arms × 2 reps): **28/28 success**, no regressions, paired wall speedup **1.21× (95% CI 0.94–1.61×)** with high model-step variance; fixed-action scripts are neutral (0.96× and 1.00×).
- **Physical iPhone 16 Pro (iOS 27.2.1, USB):** signed WDA runner validated on device. Microbenchmarks are flat (**200-char typing 4,512 vs 4,510 ms**) because paste was found not to work from a physical UI-test runner and is now **Simulator-only**; device builds fall back to typed input. Read-only Settings live A/B (3 tasks × 2 arms × 2 reps): **12/12 success**, paired wall **1.11× (95% CI 1.02–1.20×)**, median 1.15× (6 pairs; sign-flip p=0.096). See [IOS.md](IOS.md).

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
| `d0b9667` | `perf(ios): add paste-based typing and settle-aware reads` — paste for 80+ char replacements, WDA settle metric, tests, docs; results in [IOS.md](IOS.md) |
| (physical iPhone update) | `fix(ios): restrict paste to Simulator after physical-device validation` — signed WDA run on iPhone 16 Pro (iOS 27.2.1); physical read-only A/B and microbenchmarks in [IOS.md](IOS.md) |

The persistent engine driver is opt-in: set `LUSOR_ANDROID_ENGINE=1` and optionally `LUSOR_ANDROID_ENGINE_DEX=<path to classes.dex>`; otherwise behavior is unchanged. It only handles tree captures and falls back to `AdbDriver` on any failure.

## iOS Simulator extension

This update also exercises and optimizes the open-source local iOS path on an **iPhone 18 Pro Simulator (iOS 27.2)** with the `apps/ios-wda` runner:

- **Long replacement typing (80+ chars):** the agent requests `paste: true`; the runner selects the field text and replaces it with one pasteboard paste instead of per-character typing. A 200-character clear+type action falls from **4,307 ms to 1,610 ms (2.68×)** in 3-rep deterministic runs (`ios-micro-typing-20261228`); all read-backs matched. 60-character typing is unchanged (1.02×) and stays on the keyboard path.
- **Settle-driven post-action reads:** tree reads ask the runner to wait for the app to be idle (`settle: true`, 1.2 s bound) and report `metrics.settle`; when settled, the agent skips the fixed 1 s post-action delay. Warm state reads (~106 ms), screenshots (~78 ms) and raw navigation taps (~318 ms) are otherwise unchanged.
- **Live DeepSeek A/B (7 tasks, 2 reps, 28 runs; `ios-live-20261228`):** baseline **14/14** and treatment **14/14** success; paired wall speedup **1.21× geomean (95% CI 0.94–1.61×)**, median 0.98×, 50% of pairs faster, suite-total **1.23×**; no regression. Per-call `phone_tap` medians were **1,537 ms → 803 ms**. Model step-count variance is large (e.g. one task 0.71× then 3.93× across reps), so this is directional, not a significant end-to-end claim.
- **Scripted fixed-action check (`ios-scripted-20261228`):** Settings dark toggle **0.96×**, Reminders create **1.00×**, 3/3 success each — these short codemode sequences show no speedup. The reliable iOS win is long text entry; the live suite shows no regression and a positive but noisy end-to-end direction.
- **Physical iPhone validation (`ios-device-20261228`):** signed runner on an iPhone 16 Pro (iOS 27.2.1, USB). Paste was **not** usable on device (runner `UIPasteboard` write not visible to the app; Command-A selected, Command-V pasted nothing), so the device build now ignores `paste` and keeps typed input. Microbenchmarks are flat (state 247→260 ms, screenshot 122→127 ms, tap 332→334 ms, 200-char typing 4,512→4,510 ms). Read-only Settings A/B: **12/12 success**, paired wall **1.11×** (CI 1.02–1.20×), median 1.15×, 6 pairs; consistent small gain from settle, not an end-to-end production claim.
- Full detail, per-task table, trace notes and limitations: [IOS.md](IOS.md). iOS harness scripts and raw artifacts live outside this repository in `benchmarks/local/ios_microbench.py`, `ios_scripted.py`, `ios_suite.py`, `lib/ios_*` and `results/ios-*`.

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

- Scope is the **open-source local runner on a Pixel 6 Android 14 emulator**, an **iPhone 18 Pro Simulator (iOS 27.2)**, and one **physical iPhone 16 Pro (iOS 27.2.1, read-only Settings checks)**; results do not establish production AndroidWorld/iOS-harness speedups. The iOS live suite is small (7 tasks, R=2) and model-step-dominated; its paired CI crosses 1.0. Paste is Simulator-only: on a physical iPhone the WDA test runner's pasteboard write did not reach the app under test, so the device build falls back to typed input. The physical read-only A/B is 6 pairs (CI 1.02–1.20×, p=0.096) and did not exercise Reminders/Safari writes, battery/thermal behavior, or production telemetry/canary. The production-facing recommendations (map_app cache/precompute, thinking/round-trip policy, hosted polling) remain proposals justified by the published trace analysis and local prototypes.
- One repetition per task in the final confirmation; MDE is large (~42% for this spread), so individual task ratios and small effects are noisy. Observed effects are much larger than the MDE. A larger R=3/R=5 run would tighten CIs but was not completed here.
- The mock/scripted checks are harness tests only and are not included in model-accuracy claims.
- Next production candidates: port the persistent capture engine and fast typing default paths, cache/precompute `map_app`, codemode-first turn policy, a cache-preserving thinking-effort A/B on a fixed task policy, a **physical-iPhone paste mechanism** (host/CoreDevice pasteboard or edit-menu paste; current paste is Simulator-only), and production canary/telemetry runs for both platforms.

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
