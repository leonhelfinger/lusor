# Latency optimization report — open-source local runner

**Date:** 2026-12-28 · **Branch:** `perf/latency-speedup` (local only; not pushed) · **Status:** implementation + microbenchmark validation complete; live DeepSeek E2E pending API key

## Summary

This branch adds opt-in latency tracing, a reproducible measurement harness (external to this repo), and a set of latency optimizations for the open-source local phone runner. On the Pixel 6 Android 14 emulator used for measurement:

- Engine-backed persistent UI capture reduces a Bun state turn from **2,384 ms to 482 ms** (action time **2,026 → 195 ms**; warm captures 5–8 ms).
- Long-ASCII clipboard paste reduces a 5-case typing sequence from **35.9 s to 10.4 s**.
- Tool-path `phone.tap` + `phone.snapshot` falls from **4,898 ms to 1,805 ms**.
- A scripted-model end-to-end agent loop with 6.4 s of fixed simulated model latency falls from **19.07 s to 9.21 s** (2.07×), with both arms succeeding.
- Android screen-read block elision removes 8 earlier reads (24,912 characters) in a 10-snapshot scripted agent run.
- All tests pass: **153 local + 274 agent-service**, harness **97/97**; Android engine DEX and APK debug builds succeed.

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

## What is still pending

1. **Live-model Tier 2 A/B**: the 23-task emulator suite (baseline vs treatment, `--reps 1` pilot then dev/final; deterministic graders and held-out tasks) requires `DEEPSEEK_API_KEY` in the untracked workspace `.env`. At the time of writing the key has not been provided after three goal rounds.
2. **Behavioral guardrail confirmation** on real model trajectories for adaptive settle, send-gate reuse, read elision, startup overlap and APK typing preference. Unit/scripted-model checks pass, but no live DeepSeek task-success claim is made yet.
3. **Optional experiments** if time allows after the key arrives: codemode-first A/B, thinking-effort experiment, final report update and application pitch refresh.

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

All product changes are local commits on `perf/latency-speedup`; nothing was pushed and Lusor was not contacted.
