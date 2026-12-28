# Latency optimization report — open-source local runner

**Date:** 2026-12-28 · **Branch:** `perf/latency-speedup` (local only; not pushed) · **Status:** implementation + microbenchmark + live DeepSeek A/B complete

## Summary

This branch adds opt-in latency tracing, a reproducible measurement harness (external to this repo), and a set of latency optimizations for the open-source local phone runner. On the Pixel 6 Android 14 emulator used for measurement:

- Engine-backed persistent UI capture reduces a Bun state turn from **2,384 ms to 482 ms** (action time **2,026 → 195 ms**; warm captures 5–8 ms).
- Long-ASCII clipboard paste reduces a 5-case typing sequence from **35.9 s to 10.4 s**.
- Tool-path `phone.tap` + `phone.snapshot` falls from **4,898 ms to 1,805 ms**.
- A scripted-model end-to-end agent loop with 6.4 s of fixed simulated model latency falls from **19.07 s to 9.21 s** (2.07×), with both arms succeeding.
- Android screen-read block elision removes 8 earlier reads (24,912 characters) in a 10-snapshot scripted agent run.
- **Live DeepSeek final confirmation (19 valid tasks, 38 runs, 1 rep):** baseline **16/19** vs treatment **18/19** success; no task success regression; paired geometric-mean speedup **1.77× (95% CI 1.45–2.32×)**, median **1.55×**, 19/19 tasks faster, suite-total 2.08×; all harness guardrails pass.
- All tests pass: **153 local + 274 agent-service**; Android engine DEX and APK debug builds succeed.

**Scope caveat:** every number above is for the **open-source local runner** on an emulator, not Lusor's production harness or AndroidWorld. The production-run analysis (published 2026-11-09 data) is directional evidence only.

## Changes on `perf/latency-speedup`

| Commit | Change |
|---|---|
| `a4d7900` | `perf: add opt-in latency trace for local runs` — `--trace <file>` / `LUSOR_BENCH_TRACE` JSONL; no-op when off |
| `4b8cca8` | `perf: trace send-check model calls and compaction` |
| `2268f2e` | `perf: paste long ASCII text and classify adb type timeouts` |
| `4a8c5db` | `perf: reuse a single slow UI capture for adaptive settle` |
| `8c29232` | `perf: faster Android engine typing with accessibility fallback` |
| `2732dfd` | `perf: skip redundant guard probes and send-gate pre-reads` |
| `d4edcd5` | `perf: elide earlier Android screen reads` |
| `b4a5777` | `perf: overlap startup lock check and first screen read` |
| `0ccfdcb` | `feat: add opt-in persistent Android engine driver` |
| `f699776`, `ae42b50` | `docs: baseline, preliminary results and scripted-model harness results` |

The persistent engine driver is opt-in: set `LUSOR_ANDROID_ENGINE=1` and optionally `LUSOR_ANDROID_ENGINE_DEX=<path to classes.dex>`; otherwise behavior is unchanged. It only handles tree captures and falls back to `AdbDriver` on any failure.

## Evidence map

- Production trace analysis: [BASELINE.md](BASELINE.md) (verified breakdown of the 116-task published run).
- Microbenchmark baseline + treatment spot checks: [BASELINE.md](BASELINE.md), [RESULTS.md](RESULTS.md).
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

- Scope is the **open-source local runner on a Pixel 6 Android 14 emulator**; results do not establish production AndroidWorld speedups. The production-facing recommendations (map_app cache/precompute, thinking/round-trip policy, hosted polling) remain proposals justified by the published trace analysis and local prototypes.
- One repetition per task in the final confirmation; MDE is large (~42% for this spread), so individual task ratios and small effects are noisy. Observed effects are much larger than the MDE. A larger R=3/R=5 run would tighten CIs but was not completed here.
- The mock/scripted checks are harness tests only and are not included in model-accuracy claims.
- Next production candidates: port the persistent capture engine and fast typing default paths, cache/precompute `map_app`, codemode-first turn policy, and a cache-preserving thinking-effort A/B on a fixed task policy.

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
