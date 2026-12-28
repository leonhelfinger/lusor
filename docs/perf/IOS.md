# iOS latency results — Simulator and physical iPhone

**Date:** 2026-12-28 · **Branch:** `perf/latency-speedup` (PR #155) · **Status:** Simulator device-layer + round-trip A/B complete; physical iPhone 16 Pro validation complete

This note complements [BASELINE.md](BASELINE.md), [RESULTS.md](RESULTS.md) and [REPORT.md](REPORT.md), which cover the Android emulator work. It measures the **open-source local runner on an iPhone 18 Pro Simulator and on a physical iPhone 16 Pro**, not Lusor's production iOS harness.

## Scope and setup

- Host: Apple M3 Mac, macOS 27.2.1, **Xcode 27.3**, **iOS 27.2 Simulator runtime**.
- Simulator: **iPhone 18 Pro Simulator**, 402×874 pt.
- Physical device: **iPhone 16 Pro**, **iOS 27.2.1**, USB + `iproxy 8100 8100`, signed with a personal Apple Development team under temporary local bundle IDs (not committed).
- Runner: `apps/ios-wda` WebDriverAgent runner (16.5.0), built unsigned for Simulator or signed for the iPhone; answers on `http://127.0.0.1:8100`.
- Local runner arm: `lusor-local run "<goal>" --wda-url http://127.0.0.1:8100 --model deepseek/deepseek-flash` (default `--read tree`).
- Baseline worktree: `0c2b93e` (instrumented `main`). Previous treatment: `2b2f843` (fast typing + settle). Final treatment: `081251e` + follow-up `f5b8057` (this pass). All arms use the **same WDA runner build**; the baseline client does not send the new request fields, so the runner's defaults are what it did before.

Not comparable to the Android emulator suite or to production AndroidWorld: different device, apps, tasks, harness and model setup.

## What changed for iOS

The branch already carried shared improvements that also run on iOS: startup lock-check/screen-read overlap, send-gate tree reuse while `sendTreeFresh`, screen-read elision enabled by default (`LUSOR_ELIDE_SCREEN_READS=off` to opt out), and `--trace`. The iOS paths added by this branch:

1. **Fast synthesized typing (Simulator and device).** The WDA runner accepts `typing_speed` (chars/s; WDA default 60) for plain text. The local iOS client sends **700** unless `LUSOR_IOS_TYPING_SPEED` overrides it (`off`/`0` keeps the WDA default); secrets keep the default cadence and never use the paste route. This is the main real-device win: 200 characters drop from ~4.5 s to ~1.4 s on the iPhone and ~4.3 s to ~1.3 s on the Simulator, with exact read-back.
2. **Paste for very long replacement text — Simulator automatic, device host-preset.** On the Simulator, plain `clear: true` replacements at **280+ characters** use `paste: true`: the runner selects the field text and pastes instead of typing (fast typing wins below ~260 chars, paste wins from ~280; see the crossover test). On a physical iPhone, the UI-test runner's own `UIPasteboard` write was **not visible to the app under test** (Command-A selected, Command-V pasted nothing). A physical paste is therefore honored only with `preset_pasteboard: true` after the host has set the device pasteboard (for example `xcrun devicectl device pasteboard copy`); without it the device ignores `paste` and uses fast typing. Host-set paste **does work** on device (verified) but was slower than fast typing for normal lengths (47 chars: 1.84 s paste vs ~0.9 s typed).
3. **Settle-driven post-action waits.** Tree reads ask the runner for `settle: true`; the runner waits for the foreground app to go idle (bounded at 1.2 s) and reports `metrics.settle`. When the wait actually settled, the agent skips the fixed 1 s post-action sleep. The flag is only set from the runner's `settled: true` report or the native tunnel route.

### Round-trip reduction (this pass)

The device layer was already lean on iOS, so live wall time stayed model-round-dominated. Trace review of the live runs showed avoidable model rounds:

- **Preloaded app skill.** The prompt requires checking `<available_skills>` and loading the matching skill with `read({path})`. In **12 of 14** live runs the first model round trip was spent only on `read(skill://settings/SKILL.md)` or `read(skill://web-browser/SKILL.md)`; that round cost a median **1.36 s** including the next model call. The runner already reads the initial screen before the first model request, so it now matches the foreground app against the resolved app skills (bundle/package id, then app display name, then task keywords) and embeds the matching `SKILL.md` in the initial-screen message under `APP SKILL ALREADY LOADED`. The model is told to use it without calling `read` for it again; the normal read path remains for every other skill and for reference files.
- **Stale Settings guidance and `phone_goto` failures.** The Settings skill told iPhones the display page was "Display & Brightness"; the iOS 27.2 Simulator calls it **Appearance**, while the physical iOS 27.2.1 iPhone still shows **Display & Brightness** (the name differs by build). Under the older vague prompts this made the model call `phone_goto(["Display & Brightness"])` on the Simulator, which exhausted its 5 s timeout while auto-scrolling (`find_ms≈5,250`, `scrolls=0`) and returned only a generic timeout; those runs took 30–53 s. The skill now names both labels, documents the Dark/Light rows and Automatic switch, the tree-only `phone_scrape` limitation, and the `phone_goto` error contract. `phone_goto` now stops polling early when the listing is stable, bounds its auto-scroll before the action deadline, and on a missing row returns a `NotFoundError` that names the tappable navigation rows on screen instead of a bare `TimeoutError`. A live check with the old route on the Simulator now returns `NotFoundError ... Navigation rows on this screen: "Appearance", ...` at ~4.5 s (was a 5.2 s timeout) and the model recovers in one turn.
- **Codemode argument compatibility.** The model naturally writes `phone.wait({ms: 600})`, `phone.press({key: "Enter"})` and `phone.goto([...])` inside codemode, mirroring the top-level tool schemas. The prelude only accepted `phone.wait(600)`, `phone.press("Enter")` and `phone.open([...])`; each mismatch burned a failed script plus a model round. The prelude now accepts both forms (and documents `phone.goto`), keeping the old spellings working.

The runner changes for items 1–3 are in `apps/ios-wda/Lusor/LusorAgentCommands.m`; the client changes are in `packages/local/src/drivers/wda.ts`, `apps/agent-service/src/extensions/mobile-use/ios.ts` and `dispatch.ts`. The round-trip changes are in `apps/agent-service/src/extensions/mobile-use/app-skill-preload.ts`, `startup.ts`, `prompt.ts`, `session.ts`, `device-tools.ts`, `interact-code.ts` and `skills/settings/SKILL.md`.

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

All typing runs passed the post-run field read-back (observed length 200). The paste path is not used for the 200-char benchmark because fast typing is faster there; the 280-char threshold was selected from a direct crossover test (220/240/260/280/300/400/600 chars).

## Tier 2 — Simulator live DeepSeek A/B (7 tasks × 2 arms × 2 reps)

Model `deepseek/deepseek-flash`, thinking default, 180–240 s task timeout. Tasks: Settings → About iOS version / model name / model number; Dark Mode on; Dark Mode off; Reminders create a long title (86 chars); Safari → IANA page (49-char URL). Dark Mode tasks name the exact path (`open Appearance and select the Dark/Light appearance`) like the other tasks, to reduce model path exploration.

### Prior run: typing + settle only (`ios-live-fast2-20261228`)

Baseline vs the previous treatment (`2b2f843`, fast typing + settle; no skill preload or goto changes): **28/28 success**, paired wall **0.94× geometric mean (95% CI 0.79–1.07×)**, median 0.97×, suite-total 0.81×. Model step-count variance dominated (one Safari treatment outlier at 57.5 s). Across three 2-rep runs of that code the paired geomean varied **1.21× / 1.03× / 0.94×** with no success regression: typing alone does not reliably move live wall time on this suite, which is why the round-trip pass was added.

### Final vs baseline (`ios-live-roundtrips-20261228`)

Baseline `0c2b93e` vs the round-trip pass (this run was taken before the `phone.press`/`phone.goto` aliases were added; their effect is measured by the incremental run below).

- **28/28 runs succeeded** (14/14 each), zero task success regressions, zero harness errors or timeouts.
- Paired wall speedup: **1.23× geometric mean (95% CI 1.10–1.38×)**, median **1.22×**, **85.7%** of pairs faster, sign-flip **p=0.0032**; suite-total **1.253×**.
- Median completed wall **9.03 s → 7.37 s**; p90 **28.44 s → 17.95 s**.
- Trace medians: top-level tools **4 → 3**, tool time **3,206 → 2,029 ms**, model gap **4,000 → 3,223 ms**.
- Skill reads with the top-level `read` tool: **12 → 0** across the 14 runs per arm.

| Task | Baseline success | Baseline median | Treatment success | Treatment median |
| --- | ---: | ---: | ---: | ---: |
| I01 iOS version | 2/2 | 8.29 s | 2/2 | 5.42 s |
| I02 model name | 2/2 | 7.38 s | 2/2 | 5.18 s |
| I03 Dark Mode on | 2/2 | 8.77 s | 2/2 | 7.18 s |
| I04 Dark Mode off | 2/2 | 9.51 s | 2/2 | 8.02 s |
| I05 Reminders create (86-char title) | 2/2 | 13.82 s | 2/2 | 14.59 s |
| I06 Safari → IANA page | 2/2 | 29.54 s | 2/2 | 19.70 s |
| I07 model number | 2/2 | 6.25 s | 2/2 | 6.61 s |

Artifacts: `ios-live-roundtrips-20261228/`, `ios-live-fast2-20261228/` (typing+settle only), plus earlier `ios-live-20261228/` and `ios-live-fast-20261228/`.

### Incremental: previous treatment vs final (`ios-live-roundtrips-inc-20261228`)

Baseline `2b2f843` (fast typing + settle, no round-trip changes) vs the round-trip pass (`081251e`; the `f5b8057` follow-up only adds the second appearance label and a longer scan cap for larger explicit timeouts), same 7 tasks × 2 arms × 2 reps, same seed. This isolates the round-trip pass from the device-layer typing work.

- **28/28 runs succeeded** (14/14 each), zero harness errors or timeouts.
- Paired wall speedup: **1.43× geometric mean (95% CI 1.24–1.66×)**, median **1.39×**, **85.7%** of pairs faster, sign-flip **p=0.0002**; suite-total **1.573×**.
- Median completed wall **9.13 s → 6.84 s**; top-level tools median **4.5 → 3** (total 66 → 40); model gap median **4,639 → 2,746 ms**; skill reads **12 → 0**; failed tool calls (including nested) **18 → 2**.
- Per-run top-level rounds for Settings/Safari tasks fell from 3–6 to 2–5; I05 (Reminders, no matching app skill) remains model-step-driven and swung both ways, as expected when no round is removed.

| Task | Baseline median | Treatment median | Faster? |
| --- | ---: | ---: | :---: |
| I01 iOS version | 10.41 s | 5.59 s | 2/2 |
| I02 model name | 7.54 s | 5.34 s | 2/2 |
| I03 Dark Mode on | 8.38 s | 7.45 s | 1/2 |
| I04 Dark Mode off | 8.23 s | 7.10 s | 1/2 |
| I05 Reminders create | 14.97 s | 10.42 s | 2/2 (model variance; no skill preloaded) |
| I06 Safari → IANA page | 36.53 s | 18.46 s | 2/2 |
| I07 model number | 7.61 s | 5.17 s | 2/2 |

Artifacts: `ios-live-roundtrips-inc-20261228/`.

## Scripted fixed-action check (no model)

Two fixed scripts through the real device tools with `interact --code` (3 reps per arm; `benchmarks/local/results/ios-scripted-fast-20261228/`):

| Script | Baseline median | Treatment median | Speedup | Success |
| --- | ---: | ---: | ---: | ---: |
| Settings → Appearance → Dark | 3,068 ms | 3,276 ms | 0.94× | 3/3 vs 3/3 |
| Reminders → New Reminder → 86-char title → Done | 8,018 ms | 7,022 ms | **1.14×** | 3/3 vs 3/3 |

The typed Reminders script benefits from fast typing (1.14×); the tap-only dark-mode script remains neutral/slightly slower because the baseline codemode path already avoids fixed sleeps and settle adds a small idle wait. Both succeed on both arms.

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

### Read-only live DeepSeek A/B (3 tasks × 2 arms × 2 reps per run)

Two read-only runs (`ios-device-20261228` before fast typing, `ios-device-fast-20261228` after) each passed **6/6 baseline + 6/6 treatment**, zero harness errors. Pooled across the two runs (12 pairs): paired wall **1.105× geometric mean (95% bootstrap CI 1.014–1.214×)**, median **1.067×**, sign-flip p=0.054; median wall ~6.85 s → ~5.70 s. Individual run geomeans were 1.11× and 1.10×; the effect is small and only covers read-only Settings About tasks.

These tasks do not type, so the microbenchmarks above are the evidence for the physical typing improvement; Reminders/Safari write tasks were intentionally not run on the personal phone.

### Read-only round-trip validation (previous treatment vs final)

Run: `benchmarks/local/results/ios-device-roundtrips-inc-20261228/`. Previous treatment `2b2f843` vs final (`081251e` + `f5b8057`: preloaded skill, updated Settings skill, goto/codemode fixes); 3 read-only Settings About tasks × 2 arms × 2 reps = 12 runs. Sign-in/typing scripts were not used on the personal phone.

- **6/6 baseline and 6/6 treatment** succeeded, zero harness errors.
- Paired wall **1.211× geometric mean (95% bootstrap CI 1.131–1.298×)**, median **1.212×**, sign-flip **p=0.031**; median wall **5.72 s → 4.54 s**.
- Every baseline run spent one top-level round on `read(skill://settings/SKILL.md)`; no treatment run did, and 5 of 6 treatment runs finished in **2 top-level calls instead of 3**.

| Task | Rep | Baseline wall | Treatment wall | Speedup |
| --- | ---: | ---: | ---: | ---: |
| P01 iOS version | 1 | 5,448 ms | 4,646 ms | 1.17× |
| P01 iOS version | 2 | 5,890 ms | 4,271 ms | 1.38× |
| P02 model name | 1 | 5,554 ms | 4,440 ms | 1.25× |
| P02 model name | 2 | 5,392 ms | 4,216 ms | 1.28× |
| P03 model number | 1 | 5,981 ms | 5,710 ms | 1.05× |
| P03 model number | 2 | 6,690 ms | 5,744 ms | 1.17× |

The physical iOS 27.2.1 Settings app names the display page **Display & Brightness** (the iOS 27.2 Simulator names it **Appearance**); the updated skill names both, and the physical harness scrolls Settings back to its root because iOS restores the previous scroll offset across launches.

## Limitations

- **One Simulator, one physical iPhone, one model**, 7 Simulator tasks and 3 physical read-only tasks. Live wall time is still dominated by model latency and step-count variance; the 2-rep paired samples are 14 pairs on the Simulator and 6 on the phone. The round-trip result is consistent across suites (Simulator full 1.23×, Simulator incremental 1.43×, physical incremental 1.21×) but its size depends on whether the model would otherwise have spent a round on a skill read or a failed script.
- **Preload matches one skill** by foreground bundle/package id, then display name, then task keywords. A task whose app cannot be identified and whose text names no app keyword still pays the original `read` round; reference files still use `read`. The app-name and keyword fallbacks are heuristics, covered by unit tests (including an exact-name-over-keyword case) but not by an exhaustive app catalog sweep.
- **`phone_goto` reports, it does not guess.** A missing row now fails with visible candidates rather than auto-aliasing an old iOS name; the Settings skill names both appearance labels seen (Appearance on the Simulator, Display & Brightness on the physical iOS 27.2.1 build), so any other build whose label differs still relies on the candidate error. Candidate rows are capped at 12 and omit long subtitles/resource ids. Auto-scroll uses a 3 s report budget by default (longer when a longer timeout is passed), so a target deep in a very long list may need a second call with a larger `timeout`.
- **Typing speed 700 is a tuned default, not a universal constant.** It was exact on Settings search (Simulator + iPhone), Reminders and Safari fields, but other apps/keyboards/locales may behave differently. `LUSOR_IOS_TYPING_SPEED=off` restores WDA's 60 chars/s; secrets keep the default. The caller's read-back still verifies the text.
- **Paste is Simulator-automatic only** (280+ chars). On physical iPhones the runner's own pasteboard write did not reach the app under test; a host-set pasteboard + `preset_pasteboard` route works but was slower than fast typing for typical text. It also leaves typed text on the device pasteboard unless the host clears it, so fast typing is the better device default.
- **Physical coverage is read-only Settings tasks**: Reminders/Safari writes, other iPhones/iOS versions, battery/thermal behavior, and production telemetry/canary remain uncovered.
- **Production rollout is not done**: feature flags, clipboard cleanup/retention policy, staged canary and production dashboards are still recommendations.
- Raw artifacts and the iOS benchmark harness live outside the repository in the project workspace (`benchmarks/local/ios_microbench.py`, `ios_scripted.py`, `ios_suite.py`, `ios_device_bench.py`, `lib/ios_*`, `results/ios-*`).

## Reproduce

```bash
# from the workspace root
export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
xcrun simctl boot <SIMULATOR_UDID>

# build + start WDA (Simulator; see apps/ios-wda/README.md for the signed device build)
cd lusor
xcodebuild build-for-testing -project apps/ios-wda/WebDriverAgent.xcodeproj \
  -scheme WebDriverAgentRunner -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath apps/ios-wda/build/sim CODE_SIGNING_ALLOWED=NO
xcodebuild test-without-building -project apps/ios-wda/WebDriverAgent.xcodeproj \
  -scheme WebDriverAgentRunner \
  -destination "platform=iOS Simulator,id=<SIMULATOR_UDID>" \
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
# final vs baseline:
python3 ios_suite.py --arms baseline,treatment \
  --arm-repo baseline=../lusor-baseline --arm-repo treatment=../lusor \
  --reps 2 --model deepseek/deepseek-flash \
  --out-dir results --run-id ios-live-roundtrips-20261228
# incremental: previous treatment (2b2f843) vs final (081251e):
python3 ios_suite.py --arms baseline,treatment \
  --arm-repo baseline=../lusor-prev --arm-repo treatment=../lusor \
  --reps 2 --model deepseek/deepseek-flash \
  --out-dir results --run-id ios-live-roundtrips-inc-20261228

# physical iPhone (signed WDA runner on USB + iproxy, then):
python3 ios_device_bench.py --arms baseline,treatment \
  --arm-repo baseline=../lusor-baseline --arm-repo treatment=../lusor \
  --mode micro,live --reps 2 --out-dir results --run-id ios-device-fast-20261228
python3 ios_device_bench.py --arms baseline,treatment \
  --arm-repo baseline=../lusor-prev --arm-repo treatment=../lusor \
  --mode live --reps 2 --out-dir results --run-id ios-device-roundtrips-inc-20261228
```
