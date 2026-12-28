# iOS latency results — Simulator and physical iPhone

**Date:** 2026-12-28 · **Branch:** `perf/latency-speedup` (PR #155) · **Status:** Simulator microbenchmarks + live DeepSeek A/B complete; physical iPhone 16 Pro validation complete

This note complements [BASELINE.md](BASELINE.md), [RESULTS.md](RESULTS.md) and [REPORT.md](REPORT.md), which cover the Android emulator work. It measures the **open-source local runner on an iPhone 18 Pro Simulator and on a physical iPhone 16 Pro**, not Lusor's production iOS harness.

## Scope and setup

- Host: Apple M3 Mac, macOS 27.2.1, **Xcode 27.3**, **iOS 27.2 Simulator runtime**.
- Simulator: **iPhone 18 Pro** (`689BE015-095A-440C-A80E-74619FA853D1`), 402×874 pt.
- Physical device: **iPhone 16 Pro** (`00008140-001628993C40801C`), **iOS 27.2.1**, USB + `iproxy 8100 8100`, signed with a personal Apple Development team under temporary local bundle IDs (`com.leonhelfinger.wda.*`, not committed).
- Runner: `apps/ios-wda` WebDriverAgent runner (16.5.0), built unsigned for Simulator or signed for the iPhone; answers on `http://127.0.0.1:8100`.
- Local runner arm: `lusor-local run "<goal>" --wda-url http://127.0.0.1:8100 --model deepseek/deepseek-flash` (default `--read tree`).
- Baseline worktree: `0c2b93e` (instrumented `main`). Treatment: `perf/latency-speedup`. Both arms use the **same WDA runner build**; the baseline client does not send the new request fields, so the runner's defaults are what it did before.

Not comparable to the Android emulator suite or to production AndroidWorld: different device, apps, tasks, harness and model setup.

## What changed for iOS

The branch already carried shared improvements that also run on iOS: startup lock-check/screen-read overlap, send-gate tree reuse while `sendTreeFresh`, screen-read elision enabled by default (`LUSOR_ELIDE_SCREEN_READS=off` to opt out), and `--trace`. The iOS paths added by this update:

1. **Fast synthesized typing (Simulator and device).** The WDA runner accepts `typing_speed` (chars/s; WDA default 60) for plain text. The local iOS client sends **700** unless `LUSOR_IOS_TYPING_SPEED` overrides it (`off`/`0` keeps the WDA default); secrets keep the default cadence and never use the paste route. This is the main real-device win: 200 characters drop from ~4.5 s to ~1.4 s on the iPhone and ~4.3 s to ~1.3 s on the Simulator, with exact read-back.
2. **Paste for very long replacement text — Simulator automatic, device host-preset.** On the Simulator, plain `clear: true` replacements at **280+ characters** use `paste: true`: the runner selects the field text and pastes instead of typing (fast typing wins below ~260 chars, paste wins from ~280; see the crossover test). On a physical iPhone, the UI-test runner's own `UIPasteboard` write was **not visible to the app under test** (Command-A selected, Command-V pasted nothing). A physical paste is therefore honored only with `preset_pasteboard: true` after the host has set the device pasteboard (for example `xcrun devicectl device pasteboard copy`); without it the device ignores `paste` and uses fast typing. Host-set paste **does work** on device (verified) but was slower than fast typing for normal lengths (47 chars: 1.84 s paste vs ~0.9 s typed).
3. **Settle-driven post-action waits.** Tree reads ask the runner for `settle: true`; the runner waits for the foreground app to go idle (bounded at 1.2 s) and reports `metrics.settle`. When the wait actually settled, the agent skips the fixed 1 s post-action sleep. The flag is only set from the runner's `settled: true` report or the native tunnel route.

The runner changes are in `apps/ios-wda/Lusor/LusorAgentCommands.m`; the client changes are in `packages/local/src/drivers/wda.ts`, `apps/agent-service/src/extensions/mobile-use/ios.ts` and `dispatch.ts`.

## Tier 1 — Simulator microbenchmarks (no model)

Runs: `benchmarks/local/results/ios-micro-20261228/` (startup, state, screenshot, tap; 3 reps) and `ios-micro-typing-fast-20261228/` (typing, 3 reps, `ADB_COMMAND_POST_DELAY_MS=0`). Values are medians of per-action milliseconds.

| Metric | Baseline | Treatment | Speedup |
| --- | ---: | ---: | ---: |
| `devices` startup (one CLI process) | 172 ms | 185 ms | 0.93× (noise) |
| State read ×10 (warm) | 110 ms | 106 ms | 1.04× |
| Screenshot ×5 | 81 ms | 78 ms | 1.04× |
| Tap navigation ×3 | 318 ms | 318 ms | 1.00× |
| **Type 60 chars with clear** | **1,621 ms** | **672 ms** | **2.41×** |
| **Type 200 chars with clear** | **4,303 ms** | **1,340 ms** | **3.21×** |

All typing runs passed the post-run field read-back (observed length 200). The paste path is no longer used for the 200-char benchmark because fast typing is faster there; the 280-char threshold was selected from a direct crossover test (220/240/260/280/300/400/600 chars).

## Tier 2 — Simulator live DeepSeek A/B (7 tasks × 2 arms × 2 reps)

Run: `benchmarks/local/results/ios-live-fast2-20261228/`. Model `deepseek/deepseek-flash`, thinking default, 180–240 s task timeout. Tasks: Settings → About iOS version / model name / model number; Dark Mode on; Dark Mode off; Reminders create a long title (86 chars); Safari → IANA page (49-char URL). Dark Mode tasks now name the exact path (`open Appearance and select the Dark/Light appearance`) like the other tasks, to reduce model path exploration.

### Headline

- **28/28 runs succeeded** (baseline 14/14, treatment 14/14), zero task success regressions, zero harness errors or timeouts.
- Median completed wall **9.05 s → 7.99 s**; trace median top-level tool time **2,452 ms → 1,980 ms**.
- Paired wall speedup: **0.94× geometric mean (95% CI 0.79–1.07×)**, median 0.97×, 28.6% of pairs faster; suite-total 0.81×. **Model step-count variance dominates**: I06 treatment r2 took 57.5 s vs baseline 21.6 s after the model took extra Safari steps, which alone drags the geomean below 1.
- Across **three** 2-rep Simulator live runs on this branch (before/after fast typing; 84 runs total, all successful) the paired geomean varied **1.21× / 1.03× / 0.94×** with the same code path and no success regression. Live wall time on this 7-task suite is **not a reliable measure of the device-layer typing change**; the deterministic microbenchmarks, the Reminders script, and the physical read-only run carry that evidence.

| Task | Baseline success | Baseline median | Treatment success | Treatment median |
| --- | ---: | ---: | ---: | ---: |
| I01 iOS version | 2/2 | 6.81 s | 2/2 | 7.81 s |
| I02 model name | 2/2 | 7.81 s | 2/2 | 6.90 s |
| I03 Dark Mode on | 2/2 | 9.37 s | 2/2 | 8.23 s |
| I04 Dark Mode off | 2/2 | 8.67 s | 2/2 | 8.87 s |
| I05 Reminders create (86-char title) | 2/2 | 15.79 s | 2/2 | 15.03 s |
| I06 Safari → IANA page | 2/2 | 19.43 s | 2/2 | 37.83 s (one 57.5 s outlier) |
| I07 model number | 2/2 | 6.56 s | 2/2 | 7.05 s |

Artifacts: `ios-live-fast2-20261228/` (this run), `ios-live-fast-20261228/` (1.03×) and `ios-live-20261228/` (1.21×, before fast typing).

## Scripted fixed-action check (no model)

Two fixed scripts through the real device tools with `interact --code` (3 reps per arm; `benchmarks/local/results/ios-scripted-fast-20261228/`):

| Script | Baseline median | Treatment median | Speedup | Success |
| --- | ---: | ---: | ---: | ---: |
| Settings → Appearance → Dark | 3,068 ms | 3,276 ms | 0.94× | 3/3 vs 3/3 |
| Reminders → New Reminder → 86-char title → Done | 8,018 ms | 7,022 ms | **1.14×** | 3/3 vs 3/3 |

The typed Reminders script now benefits from fast typing (1.14×); the tap-only dark-mode script remains neutral/slightly slower because the baseline codemode path already avoids fixed sleeps and settle adds a small idle wait. Both succeed on both arms.

## Physical iPhone validation (iPhone 16 Pro, iOS 27.2.1)

Signed `apps/ios-wda` built and run on a physical iPhone 16 Pro over USB + `iproxy`; tests were read-only/non-persistent (Settings search typing, Wi-Fi page navigation, Settings → About answer tasks). Screen artifacts were kept in `/tmp`, not in the results.

### Microbenchmarks (2 reps, no model)

Runs: `benchmarks/local/results/ios-device-fast-micro-20261228/` (clean run with 250 ms gaps between batch typing actions) and `ios-device-20261228/` / `ios-device-fast-20261228/` (other metrics). Physical fast typing uses the same 700 chars/s client setting; paste is ignored unless the host presets the pasteboard.

| Metric | Baseline | Treatment | Speedup |
| --- | ---: | ---: | ---: |
| `devices` startup | 163 ms | 178 ms | 0.91× (noise) |
| State read (warm) | 250 ms | 260 ms | 0.96× |
| Screenshot | 124 ms | 122 ms | 1.01× |
| Tap navigation | 332 ms | 333 ms | 1.00× |
| **Type 60 chars with clear** | **1,854 ms** | **960 ms** | **1.93×** |
| **Type 200 chars with clear** | **4,506 ms** | **1,434 ms** | **3.14×** |

The state/screenshot/tap/startup differences are run-to-run noise; the typed results are the consistent device win. An earlier rapid-fire 60-char batch rep lost keyboard focus mid-batch and was excluded; adding small gaps between actions made 2/2 reps clean.

### Host-set pasteboard check (device)

- Setting the device pasteboard externally with `xcrun devicectl device pasteboard copy ...` and calling `/inputs/type` with `paste: true, preset_pasteboard: true` **worked**: 47 chars pasted in 1.84 s with exact read-back.
- Fast typing at 700 chars/s is faster at typical lengths (~0.9 s for 60 chars, ~1.4 s for 200), needs no host pasteboard command, and avoids leaving typed text on the pasteboard. Automatic paste is therefore disabled on device; it remains available for Simulator and for a future host/CoreDevice pasteboard flow.

### Read-only live DeepSeek A/B (3 tasks × 2 arms × 2 reps per run; two runs)

Two identical read-only runs (`ios-device-20261228` before fast typing, `ios-device-fast-20261228` after) each passed **6/6 baseline + 6/6 treatment**, zero harness errors. Pooled across the two runs (12 pairs): paired wall **1.105× geometric mean (95% bootstrap CI 1.014–1.214×)**, median **1.067×**, sign-flip p=0.054; median wall ~6.85 s → ~5.70 s. Individual run geomeans were 1.11× and 1.10×; the effect is small and only covers read-only Settings About tasks.

These tasks do not type, so the microbenchmarks above are the evidence for the physical typing improvement; Reminders/Safari write tasks were intentionally not run on the personal phone.

## Limitations

- **One Simulator, one physical iPhone, one model**, 7 Simulator tasks and 3 physical read-only tasks. Live wall time is dominated by model step-count variance; an earlier Simulator run (before explicit Dark Mode paths) had a model `phone_goto` loop that made both treatment reps ~50 s. The latest live suite and the deterministic microbenchmarks should be read together.
- **Typing speed 700 is a tuned default, not a universal constant.** It was exact on Settings search (Simulator + iPhone), Reminders and Safari fields, but other apps/keyboards/locales may behave differently. `LUSOR_IOS_TYPING_SPEED=off` restores WDA's 60 chars/s; secrets keep the default. The caller's read-back still verifies the text.
- **Paste is Simulator-automatic only** (280+ chars). On physical iPhones the runner's own pasteboard write did not reach the app under test; a host-set pasteboard + `preset_pasteboard` route works but was slower than fast typing for typical text. It also leaves typed text on the device pasteboard unless the host clears it, so fast typing is the better device default.
- **Physical coverage is read-only Settings tasks**: Reminders/Safari writes, other iPhones/iOS versions, battery/thermal behavior, and production telemetry/canary remain uncovered.
- **Production rollout is not done**: feature flags, clipboard cleanup/retention policy, staged canary and production dashboards are still recommendations; the iOS live suite's paired CI crosses 1.0 in one run and is only 6 pairs on the device.
- Raw artifacts and the iOS benchmark harness live outside the repository in the project workspace (`benchmarks/local/ios_microbench.py`, `ios_scripted.py`, `ios_suite.py`, `ios_device_bench.py`, `lib/ios_*`, `results/ios-*`).

## Reproduce

```bash
# from the workspace root
export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
xcrun simctl boot 689BE015-095A-440C-A80E-74619FA853D1

# build + start WDA (Simulator; see apps/ios-wda/README.md for the signed device build)
cd lusor
xcodebuild build-for-testing -project apps/ios-wda/WebDriverAgent.xcodeproj \
  -scheme WebDriverAgentRunner -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath apps/ios-wda/build/sim CODE_SIGNING_ALLOWED=NO
xcodebuild test-without-building -project apps/ios-wda/WebDriverAgent.xcodeproj \
  -scheme WebDriverAgentRunner \
  -destination "platform=iOS Simulator,id=689BE015-095A-440C-A80E-74619FA853D1" \
  -derivedDataPath apps/ios-wda/build/sim CODE_SIGNING_ALLOWED=NO

# microbenchmarks (no model key)
cd ../benchmarks/local
python3 ios_microbench.py --arms baseline,treatment \
  --arm-repo baseline=../lusor-baseline --arm-repo treatment=../lusor \
  --reps 3 --out-dir results --run-id ios-micro-20261228
python3 ios_microbench.py --arms baseline,treatment \
  --arm-repo baseline=../lusor-baseline --arm-repo treatment=../lusor \
  --reps 3 --metrics type_60,type_200 --out-dir results --run-id ios-micro-typing-fast-20261228

# live suite (DEEPSEEK_API_KEY in ../.env)
python3 ios_suite.py --arms baseline,treatment \
  --arm-repo baseline=../lusor-baseline --arm-repo treatment=../lusor \
  --reps 2 --model deepseek/deepseek-flash \
  --out-dir results --run-id ios-live-fast2-20261228

# physical iPhone (signed WDA runner on USB + iproxy, then):
python3 ios_device_bench.py --arms baseline,treatment \
  --arm-repo baseline=../lusor-baseline --arm-repo treatment=../lusor \
  --mode micro,live --reps 2 --out-dir results --run-id ios-device-fast-20261228
```
