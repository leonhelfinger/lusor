# iOS latency results — iPhone 18 Pro Simulator

**Date:** 2026-12-28 · **Branch:** `perf/latency-speedup` (PR #155) · **Status:** Simulator microbenchmarks + live DeepSeek A/B complete; physical iPhone 16 Pro validation complete

This note complements [BASELINE.md](BASELINE.md), [RESULTS.md](RESULTS.md) and [REPORT.md](REPORT.md), which cover the Android emulator work. It measures the **open-source local runner on an iPhone 18 Pro Simulator and on a physical iPhone 16 Pro**, not Lusor's production iOS harness.

## Scope and setup

- Host: Apple M3 Mac, macOS 27.2.1, **Xcode 27.3**, **iOS 27.2 Simulator runtime**.
- Device: **iPhone 18 Pro Simulator** (`689BE015-095A-440C-A80E-74619FA853D1`), 402×874 pt.
- Runner: `apps/ios-wda` WebDriverAgent runner (16.5.0) built unsigned for Simulator and started with `xcodebuild test-without-building`; answers on `http://127.0.0.1:8100`.
- Local runner arm: `lusor-local run "<goal>" --wda-url http://127.0.0.1:8100 --model deepseek/deepseek-flash` (default `--read tree`).
- Baseline worktree: `0c2b93e` (instrumented `main`; same Android baseline used earlier). Treatment: `perf/latency-speedup`.
- Both arms use the **same Simulator and the same WDA runner**; the baseline never sends the new paste/settle fields, so the runner's default behaviour is what it was before.

Not comparable to the Android emulator suite or to production AndroidWorld: different device, apps, tasks, harness and model setup.

## What changed for iOS

The branch already carried shared improvements that now also run on iOS: startup lock-check/screen-read overlap, send-gate tree reuse while `sendTreeFresh`, screen-read elision enabled by default (`LUSOR_ELIDE_SCREEN_READS=off` to opt out), and `--trace`. Two iOS-specific paths were added:

1. **Paste for long replacement text — Simulator only.** When a plain (non-secret, non-stealth) `type` has `clear: true`, no control characters, and is **80+ characters**, the agent sets `paste: true`. On the Simulator the runner (`apps/ios-wda`) selects the focused field's text with Command-A (sent twice to absorb the first dropped synthesized key after focus) and sends a pasteboard-backed Command-V instead of synthesizing every character. **On a physical iPhone this does not work:** the UI-test runner's `UIPasteboard` write was not visible to the app under test, so Command-A selected the field but Command-V pasted nothing. The device build now ignores `paste` and keeps synthesized typing. Short strings keep normal typed input; secrets never use the paste route. The agent's existing read-back still verifies the field.
2. **Settle-driven post-action waits.** `get_ui_state` requests ask the runner for `settle: true`. The runner waits for the foreground app to go idle (bounded at 1.2 s) before snapshotting and reports `metrics.settle`; when the wait actually settled, the agent skips the fixed 1 s post-action sleep and lets the next tree read carry the settle check. The flag is only set from the runner's `settled: true` report or the native tunnel route.

The runner changes are in `apps/ios-wda/Lusor/LusorAgentCommands.m`; the client changes are in `packages/local/src/drivers/wda.ts`, `apps/agent-service/src/extensions/mobile-use/ios.ts` and `dispatch.ts`. The physical-device finding was verified on 2026-12-28 with a signed Personal Team build on an iPhone 16 Pro (iOS 27.2.1) over USB + `iproxy`.

## Tier 1 — deterministic microbenchmarks (no model)

Runs: `benchmarks/local/results/ios-micro-20261228/` (all metrics, 3 reps) and `ios-micro-typing-20261228/` (corrected typing run, 3 reps with a final 200-character read-back). Values are medians of per-action milliseconds; typing runs set `ADB_COMMAND_POST_DELAY_MS=0` so they isolate text delivery.

| Metric | Baseline | Treatment | Speedup |
| --- | ---: | ---: | ---: |
| `devices` startup (one CLI process) | 172 ms | 185 ms | 0.93× (noise) |
| State read ×10 (warm) | 110 ms | 106 ms | 1.04× |
| Screenshot ×5 | 81 ms | 78 ms | 1.04× |
| Tap navigation ×3 (tap + state, tap Back + state) | 318 ms | 318 ms | 1.00× |
| Type 60 chars with clear | 1,616 ms | 1,589 ms | 1.02× |
| **Type 200 chars with clear** | **4,307 ms** | **1,610 ms** | **2.68×** |

All 200-character runs in the corrected typing benchmark passed the post-run field read-back (`verified=True`, observed length 200 for both arms). The 60-character case is intentionally below the paste threshold and stays on synthesized typing, so no gain is expected there.

Takeaways: a warm iOS Simulator state read is already ~100 ms, screenshots ~80 ms, and a tap ~320 ms. The iOS-specific win is **long text entry**; state/screenshot/tap latency is unchanged.

## Tier 2 — live DeepSeek agent A/B (7 tasks × 2 arms × 2 reps)

Run: `benchmarks/local/results/ios-live-20261228/`. Model `deepseek/deepseek-flash`, thinking default, 180–240 s task timeout. Tasks:

- `I01` Settings → General → About: iOS version (`27.2`).
- `I02` Settings → General → About: model name (`iPhone 18 Pro`).
- `I03` Turn Dark Mode on (simctl `appearance == dark`).
- `I04` Turn Dark Mode off (simctl `appearance == light`).
- `I05` Reminders: create the long reminder title (`Renew passport and book visa appointment at the consulate before the end of next month`; 86 chars, exercises paste in treatment).
- `I06` Safari: navigate from example.com to the IANA “Example Domains” page (49-char URL, exercises typed URL entry and Safari state).
- `I07` Settings → General → About: model number (`A3472ID/A`).

Each run starts from a prepared screen and is graded by `simctl` appearance, the accessibility tree (saved reminder cell / Safari page + URL) or the required answer token. Reminders are reset through the UI before every arm; Safari is reset to `https://example.com`.

### Headline

- **28/28 runs succeeded**; **14/14 on baseline and 14/14 on treatment**, zero task success regressions, zero harness errors, zero timeouts.
- Paired wall-clock speedup across 14 task×rep pairs: **1.21× geometric mean (95% bootstrap CI 0.94–1.61×)**; median 0.98×; 50% of pairs faster; two-sided sign-flip p=0.21. Suite-total ratio **1.23×**.
- Median wall for completed runs: **16.3 s → 8.8 s**; p90 24.8 s → 23.3 s.
- **The live wall comparison is noisy because the model took different numbers of steps per run.** For example, I03 was 0.71× and 3.93× in the two reps, and I07 was 2.59× and 0.67×. The suite is therefore directional, not a significant end-to-end speed claim.

| Task | Baseline success | Baseline median | Treatment success | Treatment median |
| --- | ---: | ---: | ---: | ---: |
| I01 iOS version | 2/2 | 7.20 s | 2/2 | 7.35 s |
| I02 model name | 2/2 | 5.94 s | 2/2 | 6.39 s |
| I03 Dark Mode on | 2/2 | 27.22 s | 2/2 | 21.18 s |
| I04 Dark Mode off | 2/2 | 16.84 s | 2/2 | 8.78 s |
| I05 Reminders create (86-char title) | 2/2 | 16.29 s | 2/2 | 12.55 s |
| I06 Safari → IANA page | 2/2 | 19.97 s | 2/2 | 23.20 s |
| I07 model number | 2/2 | 15.00 s | 2/2 | 9.03 s |

### Trace breakdown

Trace medians across completed runs (not a controlled per-tool experiment):

| Trace metric | Baseline | Treatment |
| --- | ---: | ---: |
| Top-level tools per run | 4.5 | 4.0 |
| Sum of top-level tool ms | 6,714 ms | 2,370 ms |
| Model-gap sum | 5,725 ms | 4,685 ms (not a model-speed claim) |
| `phone_tap` duration (all calls) | 1,537 ms median (n=12) | 803 ms median (n=8) |
| `phone_type` duration (all calls) | 2,986 ms median (n=3) | 2,742 ms median (n=2) |
| `phone_snapshot` duration (all calls) | 130 ms median (n=4) | 126 ms median (n=2) |

The tap-duration reduction is consistent with the settle path skipping the fixed post-action wait; the tool totals are also affected by which tools the model chose and how many steps it took.

### Scripted fixed-action check (no model)

To remove model-step variance, two fixed scripts were executed through the real device tools with `interact --code` (3 reps per arm; `benchmarks/local/results/ios-scripted-20261228/`):

| Script | Baseline median | Treatment median | Speedup | Success |
| --- | ---: | ---: | ---: | ---: |
| Settings → Appearance → Dark | 2,993 ms | 3,124 ms | 0.96× | 3/3 vs 3/3 |
| Reminders → New Reminder → 86-char title → Done | 7,508 ms | 7,491 ms | 1.00× | 3/3 vs 3/3 |

These short sequences show **no scripted speedup**: the baseline's codemode path already avoids a fixed sleep after taps, and the 86-char paste case only breaks even with typed input. The deterministic win on this simulator is the 200-character typing case above (2.68×); the live suite adds directional end-to-end evidence with no regressions.

## Physical iPhone validation (iPhone 16 Pro, iOS 27.2.1)

After the Simulator results above, the signed `apps/ios-wda` runner was built for and run on a physical **iPhone 16 Pro** (iOS 27.2.1) over USB + `iproxy` on 2026-12-28. The runner was signed with a personal Apple Development team under temporary local bundle IDs (`com.leonhelfinger.wda.*`; not committed). Tests were read-only/non-persistent: Settings search typing, Wi-Fi page navigation, and three Settings → About answer tasks.

**Key real-device finding:** paste is **not** available on physical iPhones with this mechanism. Command-A selected the field (visible selection handles), but the test runner's `UIPasteboard` write did not reach Settings and Command-V pasted nothing; setting the device pasteboard externally via `devicectl` made the paste menu appear, confirming the write was the blocker. The runner now guards the paste path with `TARGET_OS_SIMULATOR`; device builds ignore `paste` and synthesize typing, so behavior stays correct.

### Microbenchmarks (2 reps, no model; same USB device/runner)

| Metric | Baseline | Treatment | Ratio |
| --- | ---: | ---: | ---: |
| `devices` startup | 166 ms | 183 ms | 0.91× (noise) |
| State read (warm) | 247 ms | 260 ms | 0.95× |
| Screenshot | 122 ms | 127 ms | 0.96× |
| Tap navigation | 332 ms | 334 ms | 0.99× |
| Type 60 chars with clear | 1,787 ms | 1,800 ms | 0.99× |
| Type 200 chars with clear | 4,512 ms | 4,510 ms | 1.00× |

Physical typing is unchanged because paste is Simulator-only; the real device is also slower than the Simulator on state reads (~250 ms vs ~100 ms) and screenshots (~122 ms vs ~80 ms), while raw taps are similar (~330 ms).

### Read-only live DeepSeek A/B (3 tasks × 2 arms × 2 reps = 12 runs)

Setup opens Settings → General for both arms; the prompt asks for the iOS version, model name or model number from About. Baseline **6/6** and treatment **6/6** succeeded, with no harness errors.

- Paired wall speedup: **1.11× geometric mean (95% bootstrap CI 1.02–1.20×)**; median **1.15×**; sign-flip p=0.096 (6 pairs, small n).
- Median wall: **6.85 s → 5.86 s**.
- Per pair: 1.25×, 1.21×, 1.08×, 1.22×, 0.94×, 1.02×.

This is consistent with the settle path trimming fixed post-action waits on the device; it is small and only covers read-only Settings tasks. Reminders/Safari write tasks were intentionally not run on the personal phone, and this is still not production traffic or a canary.

Raw runs: `benchmarks/local/results/ios-device-20261228/`; harness: `benchmarks/local/ios_device_bench.py`. Screen artifacts were kept in `/tmp` and not stored in the results.

## Limitations

- **One Simulator and one model**, 7 tasks, 2 reps; the live suite is small and model step-count variance is visible in the per-task pairs. Microbenchmarks are deterministic, but they do not cover app launches or multi-step navigation with real model timing.
- **Paste threshold:** only 80+ character replacements use paste. 60-character typing is unchanged (1.02×). The runner selects all with Command-A, which has no reliable append proof, so shorter strings and appends stay on synthesized typing.
- **Simulator + one physical iPhone:** the Simulator is the main evidence; a physical iPhone 16 Pro (iOS 27.2.1) passed read-only Settings checks and microbenchmarks with a signed personal-team runner. It did **not** cover Reminders/Safari writes, other iPhones/iOS versions, battery/thermal behavior, or production telemetry. Paste is currently Simulator-only: the physical runner's `UIPasteboard` write was not visible to the app under test, so the device build falls back to typed input. A production paste mechanism on device would need a different route (e.g., a host/CoreDevice pasteboard path or a controlled edit-menu paste).
- **Setup details:** Reminders first-run/iCloud prompts are dismissed once; the suite deletes the target reminder before each arm and opens `https://example.com` before each Safari task. These setup actions are outside the measured wall time.
- iOS Simulator state reads can take longer right after a launch/navigation; the settle bound is 1.2 s, and if it times out the agent falls back to its old fixed-delay behaviour on the next action.
- Raw artifacts and the iOS benchmark harness live outside the repository in the project workspace (`benchmarks/local/ios_microbench.py`, `ios_suite.py`, `ios_device_bench.py`, `lib/ios_*`, `results/ios-*`).

## Reproduce

```bash
# from the workspace root
export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
xcrun simctl boot 689BE015-095A-440C-A80E-74619FA853D1

# build + start WDA (from the treatment worktree; see apps/ios-wda/README.md)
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

# live suite (DEEPSEEK_API_KEY in ../.env)
python3 ios_suite.py --arms baseline,treatment \
  --arm-repo baseline=../lusor-baseline --arm-repo treatment=../lusor \
  --reps 2 --model deepseek/deepseek-flash \
  --out-dir results --run-id ios-live-20261228

# physical iPhone (signed WDA runner on USB + iproxy, then):
python3 ios_device_bench.py --arms baseline,treatment \
  --arm-repo baseline=../lusor-baseline --arm-repo treatment=../lusor \
  --mode micro,live --reps 2 --out-dir results --run-id ios-device-20261228
```
