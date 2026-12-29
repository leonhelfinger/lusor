# iOS latency results: fast typing, app-skill preload and goto fixes

**Date:** 2026-12-29 · **Branch:** `perf/ios-safe-latency` · **Status:** Simulator microbenchmarks and two live DeepSeek A/B runs complete; physical iPhone not re-run on this branch

This is a focused follow-up to [#155](https://github.com/lusor-ai/lusor/pull/155). It deliberately excludes the two iOS additions that were flagged as physical-iPhone risks in that PR's review and left out of v0.7.12:

- **No paste path.** There is no `paste`/`preset_pasteboard` request handling, no `UIPasteboard` access and no Command-A/Command-V typing in the runner or client. Typing stays on synthesized input; secrets keep the default cadence.
- **No `/state` settle path.** There is no `settle: true` on `/state` or foreground probes and no idle wait added on reads. Main's existing post-action settle behavior is unchanged.

## What changed

1. **Fast synthesized typing.** The WDA runner accepts `typing_speed` (characters per second for synthesized text; WDA's default is 60) for `/inputs/type`; secrets use their own route and keep the default. The local iOS client sends **700** for plain text unless `LUSOR_IOS_TYPING_SPEED` overrides it (`off`/`0` keeps the default). The typing loop restores the previous `maxTypingFrequency` in `@finally`. Older runners that ignore the field simply keep typing at 60.
2. **Preloaded app skills (host side only).** The prompt requires checking `<available_skills>` and loading the matching skill with `read({path})`. In 12 of 14 baseline live runs, the first model round trip was spent only on `read(skill://settings/SKILL.md)` or `read(skill://web-browser/SKILL.md)` (median 1.36 s across earlier traces). The runner reads the initial screen before the first model request, so it now matches the foreground app against the resolved app skills (bundle/package id, then app display name, then task keywords) and embeds the matching `SKILL.md` in the initial-screen message under `APP SKILL ALREADY LOADED`. Other skills and reference files still use `read`. No device API is involved.
3. **Settings skill correction.** The iOS 27.2 Simulator names the display page **Appearance**, while the physical iPhone 16 Pro on iOS 27.2.1 names it **Display & Brightness**. The skill now names both, documents the Dark/Light rows and Automatic switch, notes that `phone_scrape` needs a screen-reading session (tree-only sessions use `phone_goto`), and says the `phone_goto` error lists visible row names when a name is missing.
4. **`phone_goto` and codemode fixes.** A missing `phone_goto` row now stops polling early on a stable listing, bounds its auto-scroll before the action deadline, and returns a `NotFoundError` naming the tappable navigation rows on screen instead of a bare `TimeoutError` (live check on the Simulator: about 4.5 s with row candidates vs 5.2 s timeout). Codemode accepts the top-level-style `phone.wait({ms})`, `phone.press({key})` and `phone.goto([...])` forms alongside the existing positional forms, and documents `phone.goto`.

## Scope and setup

- Host: Apple M3 Mac, macOS 27.2.1, **Xcode 27.3**, **iOS 27.2 Simulator runtime**.
- Simulator: **iPhone 18 Pro Simulator**, 402x874 pt.
- Baseline: upstream `main` at `27ac994` (v0.7.16). Treatment: `perf/ios-safe-latency`.
- Runner: `apps/ios-wda` built unsigned for the Simulator from the treatment branch. Both arms use the same runner build; the baseline client does not send `typing_speed`, so the runner's 60 chars/s default applies.
- Local runner arm: `lusor-local run "<goal>" --wda-url http://127.0.0.1:8100 --model deepseek/deepseek-flash` (default `--read tree`).
- Tasks: Settings → About iOS version / model name / model number; Dark Mode on; Dark Mode off; Reminders create an 86-character title; Safari → IANA page. Dark Mode tasks name the exact path (`open Appearance and select the Dark/Light appearance`).
- Model: `deepseek/deepseek-flash`, thinking default, 180 to 240 s task timeout.

Not comparable to the Android emulator suite or to production harnesses: different device, apps, tasks, harness and model setup.

## Tier 1: Simulator microbenchmarks (no model)

Run: `benchmarks/local/results/ios-safe-micro-20261229/` (3 reps, `ADB_COMMAND_POST_DELAY_MS=0`). Values are medians of per-action milliseconds.

| Metric | Baseline | Treatment | Speedup |
| --- | ---: | ---: | ---: |
| State read x10 (warm) | 124 ms | 118 ms | 1.05x |
| Screenshot x5 | 132 ms | 136 ms | 0.97x (noise) |
| Tap navigation x6 | 333 ms | 344 ms | 0.97x (noise) |
| **Type 60 chars with clear** | **1,633 ms** | **696 ms** | **2.35x** |
| **Type 200 chars with clear** | **4,207 ms** | **1,321 ms** | **3.18x** |

All typing runs passed the post-run field read-back (observed length 200, 9/9 samples each). State, screenshot and tap latency are unchanged within noise.

## Tier 2: Simulator live DeepSeek A/B

Two independent runs, 7 tasks x 2 arms x 2 reps = 28 runs each, seeds 20261229 and 20261230. All 28/28 runs succeeded in each run (14/14 per arm), with zero harness errors and zero timeouts.

| Run | Pairs | Paired wall geomean | 95% bootstrap CI | Median speedup | Pairs faster | Sign-flip p | Median wall (b to t) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `ios-safe-live-20261229` | 14 | **1.11x** | 0.99 to 1.23x | 1.14x | 71.4% | 0.1005 | 9.32 s to 8.57 s |
| `ios-safe-live2-20261229` | 14 | **1.25x** | 1.09 to 1.50x | 1.12x | 92.9% | 0.0007 | 9.07 s to 7.72 s |
| **Pooled** | **28** | **1.18x** | **1.07 to 1.31x** | **1.13x** | **78.6%** | **0.0017** | |

- **Skill-read rounds fell from 12 to 0** in each run. The baseline used `read` once in every Settings and Safari run.
- **Top-level model rounds fell in both runs.** Run 1: 60 to 49 total calls, median 4 to 3. Run 2: 53 to 40, median 4 to 3.
- **Settings tasks dropped from 3 to 5 rounds to 2 to 3 rounds** in every run, including Dark Mode on/off, where the model went straight to `phone_tap` after the preloaded skill.
- **I05 (Reminders) has no matching app skill** and remains model-step-driven. In run 1 its treatment runs took 6 and 8 rounds (baseline 4 and 5), which dragged that run's geomean down; run 2 was neutral. Pooled I05 median was 13.23 s baseline vs 15.07 s treatment, while all six skill-backed tasks were faster or within noise.

Pooled per-task medians (both runs, 4 pairs per task):

| Task | Baseline median | Treatment median |
| --- | ---: | ---: |
| I01 iOS version | 8.60 s | 6.15 s |
| I02 model name | 6.37 s | 5.82 s |
| I03 Dark Mode on | 8.49 s | 8.32 s |
| I04 Dark Mode off | 9.76 s | 8.41 s |
| I05 Reminders create | 13.23 s | 15.07 s |
| I06 Safari to IANA page | 18.74 s | 16.34 s |
| I07 model number | 7.70 s | 4.89 s |

The pairing is wall time measured by the harness around the real local agent run; it includes model latency and step-count variance, which is why two identical runs differ (1.11x and 1.25x) and why the incremental round-level counts are reported alongside wall time.

## Physical iPhone status

This branch was **not re-run on the physical iPhone** at measurement time: the iPhone 16 Pro was locked and reachable only over the local network, so the USB `iproxy` path and the signed runner could not be started. No paste or `/state` settle code exists in this branch.

The `typing_speed` code path is the same mechanism validated on the physical iPhone 16 Pro (iOS 27.2.1, USB) in #155: 60-char typing **1,854 ms to 960 ms (1.93x)** and 200-char typing **4,506 ms to 1,434 ms (3.14x)**, with exact read-back; state/screenshot/tap unchanged within noise. The preload, skill and `phone_goto` changes are host-side and platform-independent. A fresh physical run of this branch remains open.

## Limitations

- **One Simulator and one model**, 7 tasks with 2 reps per run and two runs (28 pairs pooled). The live result is model-latency dominated; I05 has no matching skill and moved in both directions. The per-run CIs are 0.99 to 1.23x and 1.09 to 1.50x; the pooled CI is 1.07 to 1.31x.
- **Preload matches one skill** by foreground bundle/package id, then display name, then task keywords. A task whose app cannot be identified and whose text names no app keyword still pays the original `read` round; reference files still use `read`. The app-name and keyword fallbacks are heuristics with unit tests, not an exhaustive app-catalog sweep.
- **`phone_goto` reports, it does not guess.** A missing row fails with visible candidates rather than auto-aliasing another name; the Settings skill names both appearance labels seen on iOS 27 builds. Candidate rows are capped at 12 and omit long subtitles and resource ids. Auto-scroll uses a 3 s report budget by default and a longer budget when a larger explicit timeout is passed; a target deep in a very long list may need a second call with a larger `timeout`.
- **Typing speed 700 is a tuned default, not a universal constant.** It was exact in Settings search, Reminders and Safari fields on the Simulator and physical iPhone, but other apps, keyboards or locales may differ. `LUSOR_IOS_TYPING_SPEED=off` restores WDA's 60 chars/s; secrets keep the default; the caller's read-back still verifies the text.
- **Physical validation of this exact branch is pending** (device locked and off USB at measurement time); physical evidence for typing comes from #155. Reminders/Safari writes and other devices/iOS versions remain uncovered, and no production canary or telemetry was run.

## Reproduce

```bash
# from the workspace root
export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
xcrun simctl boot <SIMULATOR_UDID>

cd lusor-ios-safe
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
  --arm-repo baseline=../lusor-main --arm-repo treatment=../lusor-ios-safe \
  --reps 3 --metrics state_read,screenshot,tap_nav,type_60,type_200 \
  --out-dir results --run-id ios-safe-micro-20261229

# live suite (DEEPSEEK_API_KEY in ../.env)
python3 ios_suite.py --arms baseline,treatment \
  --arm-repo baseline=../lusor-main --arm-repo treatment=../lusor-ios-safe \
  --reps 2 --seed 20261229 --model deepseek/deepseek-flash \
  --out-dir results --run-id ios-safe-live-20261229
python3 ios_suite.py --arms baseline,treatment \
  --arm-repo baseline=../lusor-main --arm-repo treatment=../lusor-ios-safe \
  --reps 2 --seed 20261230 --model deepseek/deepseek-flash \
  --out-dir results --run-id ios-safe-live2-20261229
```

Raw runs live outside the repository in the project workspace under `benchmarks/local/results/ios-safe-*`.
