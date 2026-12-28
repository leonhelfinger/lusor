import { test, expect } from "bun:test";
import { androidEngineDexPath, packageFromEngineNodes } from "../src/drivers/android-engine";
import type { StructuredNode } from "@lusor/format";

function node(resource_id: string | null): StructuredNode {
  return {
    stable_id: "node_001", class_name: "android.widget.TextView", resource_id,
    text: null, content_desc: null, bounds: { left: 0, top: 0, right: 10, bottom: 10 },
    depth: 1, visibility_pct: 100,
    flags: {
      clickable: false, long_clickable: false, scrollable: false, checkable: false,
      enabled: true, focusable: false, focused: false,
    },
  };
}

test("packageFromEngineNodes picks the most common resource-id package", () => {
  const nodes = [
    node("com.android.settings:id/search"),
    node("com.android.settings:id/title"),
    node("com.android.systemui:id/status"),
    node(null),
  ];
  expect(packageFromEngineNodes(nodes)).toBe("com.android.settings");
  expect(packageFromEngineNodes([node(null)])).toBeUndefined();
});

test("androidEngineDexPath rejects a configured missing file", () => {
  expect(androidEngineDexPath({ LUSOR_ANDROID_ENGINE_DEX: "/definitely/missing/classes.dex" })).toBeUndefined();
});
