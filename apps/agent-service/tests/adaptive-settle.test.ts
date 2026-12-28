import { test, expect } from "bun:test";
import { createSettle } from "../src/extensions/mobile-use/settle.js";

function fakeMobile(opts: {
  readMs: number;
  screens: string[];
  maxDelay?: number;
}) {
  const waits: number[] = [];
  const reads: string[] = [];
  const mobile = {
    config: { adb_post_delay_ms: opts.maxDelay ?? 1000, platform: "android", session_id: "s-test" },
    console,
    screenshotsBlocked: () => false,
    requestScreenshot: async () => undefined,
    isNonRetryableCaptureStatus: () => false,
    SCREEN_READ_FAILED_TEXT: "unread",
    sleepWithAbort: async (ms: number) => { waits.push(ms); return false; },
    captureUiViaSidecar: async () => {
      const elements = opts.screens[Math.min(reads.length, opts.screens.length - 1)]!;
      reads.push(elements);
      return { ok: true, bundle: { elements, interactive: [], snapshot_id: "snap", element_count: 1, screen_dimensions: "1080x2400" } };
    },
    postSettleAction: { verb: "tap", before: "old" },
    uiReadMsEstimate: opts.readMs,
    daemonSettleMaxMs: () => 0,
    daemonSettleOf: () => undefined,
    toFormatOptions: () => ({}),
    nodesPackage: () => undefined,
    readPolicy: undefined,
    commitCaptureSideEffects: async () => undefined,
  };
  return { settle: createSettle(mobile as never), waits, reads };
}

test("slow UI reads are reused after one capture instead of waiting another settle window and reading twice", async () => {
  const { settle, waits, reads } = fakeMobile({ readMs: 2000, screens: ["new"] });
  const result = await settle.postActionWait("tap", { ui: true } as never, undefined);
  expect(result.aborted).toBe(false);
  expect(result.bundle?.elements).toBe("new");
  expect(reads).toEqual(["new"]);
  expect(waits).toEqual([300]);
});

test("fast UI reads keep the two-capture confirmation path", async () => {
  const { settle, waits, reads } = fakeMobile({ readMs: 100, screens: ["new", "new"] });
  const result = await settle.postActionWait("tap", { ui: true } as never, undefined);
  expect(result.aborted).toBe(false);
  expect(result.bundle?.elements).toBe("new");
  expect(reads).toEqual(["new", "new"]);
  expect(waits).toEqual([300, 100]);
});

test("a slow read that has not changed from the pre-action screen is still reused", async () => {
  const { settle, waits, reads } = fakeMobile({ readMs: 2000, screens: ["old"] });
  const result = await settle.postActionWait("tap", { ui: true } as never, undefined);
  expect(result.aborted).toBe(false);
  expect(result.bundle?.elements).toBe("old");
  expect(reads).toEqual(["old"]);
  expect(waits).toEqual([300]);
});
