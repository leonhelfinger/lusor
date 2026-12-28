# Preliminary results — treatment branch (microbenchmarks only)

**Status:** in progress · **Treatment:** local branch `perf/latency-speedup` @ `0ccfdcb` · **Baseline:** instrumented `main` @ `a4d7900` (Tier 1 microbench) / `0c2b93e` (E2E baseline worktree)  
**Scope:** open-source local runner on the Pixel 6 Android 14 emulator described in [BASELINE.md](BASELINE.md). **No live-model E2E results exist yet** (waiting for `DEEPSEEK_API_KEY`); these numbers are microbenchmark proxies and small-n treatment spot checks.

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

**Not yet proven:** adaptive settle (H1), send-gate/guard changes (H5), Android read elision (H6), startup overlap (H8), and the APK typing preference need live-agent E2E success checks. Microbench M4 had only 5/30 valid samples per variant in baseline (benchmark cell state-reset bug); it is not used for claims.

## Scripted-model harness check (no API key; not an LLM benchmark)

To exercise the real agent loop before the DeepSeek key was available, a local OpenAI-compatible mock served a fixed four-call trajectory (`phone_open` Settings → `phone_tap` Battery → `phone_snapshot` → `done`) with an artificial 1.6 s delay before each model reply. Proposal pins explicitly said this mock is not a model and its latency is fabricated; it only validates behavior and isolates harness/tool cost.

| Arm | Success | Wall | `send_gate_preread` | `adb_cmd` events |
|---|---|---:|---:|---:|
| Baseline (`main` + instrumentation) | yes (`done` accepted) | 19,069 ms | 1 | 18 |
| Treatment, engine off | yes | 17,011 ms | 0 | 15 |
| Treatment, engine on | yes | **9,207 ms** | 0 | 7 |

With 6.4 s of scripted model delay in every arm, the remaining tool/harness time falls from ~12.7 s to ~2.8 s with the engine (about 4.5× less non-model time); the total is 2.07× faster. The `send_gate_preread` event disappearing on treatment confirms the send-gate reuse change is active, and all three runs completed the same task with the same model context budget. Live DeepSeek accuracy/speed remains to be measured.

## What changed on this branch (so far)

1. **`perf: add opt-in latency trace for local runs`** (`a4d7900`) — `--trace <file>` / `LUSOR_BENCH_TRACE` JSONL with run/session/model/tool/guard/settle/ADB timings; no behavior change when off.
2. **`perf: trace send-check model calls and compaction`** (`4b8cca8`) — auxiliary model + compaction events.
3. **`perf: paste long ASCII text and classify adb type timeouts`** (`2268f2e`) — ASCII lines ≥24 chars paste via clipboard; adb timeouts carry `failure:"timed_out"` and `input text` is capped at 10 s.
4. **`perf: reuse a single slow UI capture for adaptive settle`** (`4a8c5db`) — when a second capture can't fit inside the settle budget, the first capture is reused instead of sleeping and reading twice.
5. **`perf: faster Android engine typing with accessibility fallback`** (`8c29232`) — DEX plain key delay 20→10 ms / shift step 4→2 ms; APK replace-style typing prefers accessibility `ACTION_SET_TEXT` with DEX fallback.
6. **`perf: skip redundant guard probes and send-gate pre-reads`** (`2732dfd`) — local foreground guard uses the last read's app; send-gate reuses a fresh tree for up to 10 s while `sendTreeFresh`.
7. **`perf: elide earlier Android screen reads`** (`d4edcd5`) — block elision (keep 2, elide 8) now covers Android screen JSON from `phone_*` and `codemode`; enabled by default with `LUSOR_ELIDE_SCREEN_READS=off` opt-out.
8. **`perf: overlap startup lock check and first screen read`** (`b4a5777`) — initial capture runs alongside the lock probe and aborts if locked.
9. **`feat: add opt-in persistent Android engine driver`** (`0ccfdcb`) — `LUSOR_ANDROID_ENGINE=1` (+ optional `LUSOR_ANDROID_ENGINE_DEX=<classes.dex>`) routes tree captures through a persistent `LocalMain serve-stdin` process and falls back to adb; only captures use the engine (all other actions remain on `AdbDriver`).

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
