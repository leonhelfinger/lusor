# Latency baseline — open-source local runner

**Date:** 2026-12-28 · **Host:** Apple M3 (8 vCPU, 16 GB RAM), macOS 27.2.1, Bun 1.4.4, adb 1.0.41, Rust 1.99.1  
**Device:** Pixel 6 AVD, Android 14 (API 34, `google_apis;arm64-v8a`), 1080×2400, 4 cores / 4 GB RAM, headless, SwiftShader GPU  
**Scope:** open-source `lusor-ai/lusor` local runner. These numbers are **not** AndroidWorld and must not be compared with the published production 48.2 s median.

## What was measured

1. **Tier 0 — published production trace analysis** (offline): all 116 tasks of Lusor's 2026-11-09 AndroidWorld run, using the public `lusor-ai/androidworld` data. Reconstructed by the project's external analyzer; public raw data is at `https://github.com/lusor-ai/androidworld`.
2. **Tier 1 — deterministic microbenchmarks** of the current open-source runner on the emulator above, with the instrumentation commit only (`bench/baseline-instrumented`, `ca609fc`). No model key is used. Raw results were produced by the project's external benchmark harness (`benchmarks/local/results/micro-baseline-20261228/` in the working workspace; not part of this repository).
3. **Preliminary treatment spot checks** (smaller n; same emulator) on the `perf/latency-speedup` branch. See [RESULTS.md](RESULTS.md).

## Tier 0 — where production time went (verified)

| Component | Seconds | Share of 8,617.8 s |
|---|---:|---:|
| Tool execution | 4,610.4 | 53.5% |
| Inter-step gaps (net) | 3,626.5 | 42.1% |
| Residual (startup + first request + finish/poll tail) | 380.9 | 4.4% |

- 116 tasks, 2,381 tool steps; median **48.2 s**, mean **74.3 s**, p90 183.2 s, max 354.2 s.
- Largest tools: `map_app` 1,268.4 s / 57 calls / 37 tasks (mean 22.25 s, median 13.19 s); `tap_element` 966.9 s / 939 calls (mean 1.03 s); `type` 765.1 s / 210 calls (mean 3.64 s; 15 calls over 80 chars average 17.53 s); `scroll_to` 271.8 s / 38 calls (mean 7.15 s); `chain` 408.2 s / 76 calls.
- Inter-step gap median **1.27 s**; 97% of input tokens were cache reads; model cost $2.95 total.
- Caveats: closed production harness, hosted `map_app` and check models, DeepSeek V4.1 Flash low effort, one trial/task, 22/116 tasks over AndroidWorld step budgets (all passed), status polled every 3 s (up to 3 s measurement tail), run predates later model/build updates. Selection bias: `map_app` was called on harder, longer tasks.

## Tier 1 — baseline microbenchmarks (no model key)

All values are milliseconds on the backends named; **median [p90]** unless noted.

| Cell | Variant | n | Result |
|---|---|---:|---|
| M1 startup | native `lusor devices` (wall) | 30 | **22.1** [23.2] |
| M1 startup | Bun `lusor-local devices` (wall) | 30 | **216.6** [270.1] |
| M1 startup | native first state turn (wall) | 30 | **2,047.9** [2,112.0] |
| M1 startup | Bun first state turn (wall) | 30 | **2,322.8** [2,407.0] |
| M2 state read | native `interact --direct state` | 30 | **2,072.7** [2,120.1] |
| M2 state read | Bun `interact --direct state` | 30 | **2,383.8** [2,466.2] (op **2,026.5**) |
| M3 screenshot | `adb exec-out screencap -p` | 30 | **130.1** [137.5] |
| M3 screenshot | Bun screenshot tool | 30 | **468.6** [485.3] (op **134.0**) |
| M5 tool-path tap proxy | `phone.tap` + `phone.snapshot` via interact code | 10 | **4,897.8** [5,086.4] |
| M6 typing sequence | Bun direct: 5 cases (5/13/40/127 ASCII + Unicode), wall | 3×5 cases (n=10 iterations) | **35,912.9** [39,725.6] per 5-case sequence |
| M6 typing sequence | native direct sequence, wall | 3×5 cases (n=10 iterations) | **34,224.6** [38,464.2] |
| M7 swipe | native raw swipe (wall) | 10 | **416.3** [569.5] |
| M7 swipe | Bun raw swipe (wall) | 10 | **697.1** [808.7] |
| M7 scroll tool path | `phone.scroll` + snapshot (wall) | 10 | **6,192.5** [6,591.6] |
| M8 launch | Settings cold / warm (Bun, wall) | 10 | **2,149.8** / **1,188.2** |
| M8 launch | Contacts cold / warm (Bun, wall) | 10 | **1,975.7** / **1,208.2** |
| M8 launch | Clock cold / warm (Bun, wall) | 10 | **1,869.4** / **1,328.4** |

### Baseline findings

- **UI capture via `uiautomator dump` is the dominant cost**: every state read costs ~2.0–2.4 s on this emulator (two adb commands: `uiautomator dump` fallback and `wm size`; the first read is not much worse than warm ones).
- **Raw input is cheap**: a coordinate tap or swipe is tens to hundreds of milliseconds; the expensive part of a tool turn is the capture, settle waits, and model round trip.
- **Typing through `adb shell input text` is superlinear on this image**: a 5-case sequence takes ~36 s; a 127-char case can take >10 s.
- **Launch waits are ~1–2 s**; a full tool-path tap+snapshot takes ~4.9 s.
- **M4 caveat:** the M4 raw-tap cell in the baseline run only had 5/30 valid samples per variant because its sequence taps a Settings row that navigates away and the cell did not reset home between variants. M4 is therefore not used in any claims here; microbench code should be fixed before a future full rerun.
- **M6 native variant** had 40/50 cases marked OK in baseline (some native cases timed out/failed); Bun had 50/50.

## Reproduce

```bash
cd benchmarks/local
python3 -m unittest discover -s tests -p 'test_*.py'          # 97/97
python3 microbench.py run --cells all --n 30 --heavy-cap 10 \
  --serial emulator-5554 --lusor-repo "/abs/path/lusor-baseline" \
  --out-dir results --run-id micro-baseline-20261228
```

Tier 2 (live model tasks) needs `DEEPSEEK_API_KEY` and is documented in the project's external benchmark harness README. **No live-model E2E baseline has been recorded yet as of this file's creation.**
