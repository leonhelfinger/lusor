import { describe, expect, test } from "bun:test";
import { IOS_PASTE_MIN_CHARS, iosPasteEligibleText } from "../src/extensions/mobile-use/dispatch.js";

const text80 = "x".repeat(IOS_PASTE_MIN_CHARS);

describe("iOS paste eligibility", () => {
  test("uses paste only for long, managed, single-line replacements", () => {
    expect(iosPasteEligibleText("type", { text: text80, clear: true }, { platform: "ios" })).toBe(true);
    expect(iosPasteEligibleText("type", { text: text80 + "x", clear: true }, { platform: "ios" })).toBe(true);
  });

  test("keeps short, append, secret and stealth text on the typing path", () => {
    expect(iosPasteEligibleText("type", { text: "x".repeat(IOS_PASTE_MIN_CHARS - 1), clear: true }, { platform: "ios" })).toBe(false);
    expect(iosPasteEligibleText("type", { text: text80, clear: false }, { platform: "ios" })).toBe(false);
    expect(iosPasteEligibleText("type", { text: text80 }, { platform: "ios" })).toBe(false);
    expect(iosPasteEligibleText("type", { text: text80, clear: true, secret: true }, { platform: "ios" })).toBe(false);
    expect(iosPasteEligibleText("type", { text: text80, clear: true, stealth: true }, { platform: "ios" })).toBe(false);
    expect(iosPasteEligibleText("type", { text: text80, clear: true }, { platform: "ios", stealthInput: true })).toBe(false);
    expect(iosPasteEligibleText("type_secret", { text: text80, clear: true }, { platform: "ios" })).toBe(false);
  });

  test("never pastes multi-line text or on another platform, and honours an explicit refusal", () => {
    expect(iosPasteEligibleText("type", { text: text80.slice(0, -1) + "\n", clear: true }, { platform: "ios" })).toBe(false);
    expect(iosPasteEligibleText("type", { text: text80 + "\t", clear: true }, { platform: "ios" })).toBe(false);
    expect(iosPasteEligibleText("type", { text: text80, clear: true }, { platform: "android" })).toBe(false);
    expect(iosPasteEligibleText("type", { text: text80, clear: true, paste: false }, { platform: "ios" })).toBe(false);
    expect(iosPasteEligibleText("type", { text: "x".repeat(4_001), clear: true }, { platform: "ios" })).toBe(false);
  });
});
