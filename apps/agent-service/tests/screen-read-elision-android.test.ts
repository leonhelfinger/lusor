import { test, expect } from "bun:test";
import { elideScreenReads } from "../src/screen-read-elision.js";

type Msg = Parameters<typeof elideScreenReads>[0][number];

function screen(step: number, title: string, visible: string) {
  return {
    seq: step,
    app: "com.example.app",
    title,
    elements: [
      { ref: `e${step}`, type: "TextView", text: visible, box: [0, 100 * step, 1080, 100 * step + 80] },
      { ref: `e${step + 1}`, type: "Button", desc: "Continue", res: "continue_button", box: [100, 300, 300, 380] },
    ],
  };
}

function toolMessage(toolName: string, text: string): Msg {
  return { role: "toolResult", toolName, toolCallId: `call-${Math.random()}`, content: [{ type: "text", text }] } as unknown as Msg;
}

function turn(toolName: string, text: string): Msg[] {
  return [
    { role: "assistant", content: [{ type: "text", text: "Working." }] } as unknown as Msg,
    toolMessage(toolName, text),
  ];
}

test("elides earlier Android screen reads in blocks while keeping visible text and dropping stale boxes/refs", () => {
  const messages: Msg[] = [];
  for (let i = 0; i < 10; i++) {
    messages.push(...turn("phone_tap", `Tapped button.\n\nScreen after the call:\n${JSON.stringify(screen(i, `Screen ${i}`, `Visible note ${i}`))}`));
  }
  const result = elideScreenReads(messages, 2, 8);
  expect(result.elided).toBe(8);
  expect(result.charsSaved).toBeGreaterThan(0);
  const texts = result.messages.filter((m) => (m as { role?: string }).role === "toolResult")
    .map((m) => (m as unknown as { content: Array<{ text?: string }> }).content[0]!.text!);
  for (let i = 0; i < 8; i++) {
    expect(texts[i]).toContain("earlier screen read elided");
    expect(texts[i]).toContain("com.example.app/Screen");
    expect(texts[i]).toContain(`Visible note ${i}`);
    expect(texts[i]).not.toContain(`"box"`);
    expect(texts[i]).not.toContain(`"ref"`);
  }
  for (let i = 8; i < 10; i++) {
    expect(texts[i]).toContain(`"seq":${i}`);
    expect(texts[i]).toContain(`"box"`);
  }
});

test("elides a raw phone_snapshot JSON result and a codemode trailing screen", () => {
  const messages: Msg[] = [];
  for (let i = 0; i < 5; i++) {
    messages.push(...turn("phone_snapshot", JSON.stringify(screen(i, "Snapshot", `Snapshot text ${i}`))));
  }
  for (let i = 5; i < 10; i++) {
    messages.push(...turn("codemode", `Script returned 1.\n\nScreen after the script:\n${JSON.stringify(screen(i, "Script", `Script text ${i}`))}`));
  }
  const result = elideScreenReads(messages, 2, 8);
  expect(result.elided).toBe(8);
  const texts = result.messages.filter((m) => (m as { role?: string }).role === "toolResult")
    .map((m) => (m as unknown as { content: Array<{ text?: string }> }).content[0]!.text!);
  expect(texts[0]).toContain("[earlier screen read elided");
  expect(texts[4]).toContain("earlier screen read elided");
  expect(texts[4]).toContain("Snapshot text 4");
  expect(texts[8]).toContain("Script text 8");
  expect(texts[9]).toContain(`"seq":9`);
});

test("leaves non-screen JSON in other tools and non-JSON text untouched", () => {
  const payload = JSON.stringify({ elements: [{ type: "TextView", text: "not a screen" }], other: 1 });
  const messages: Msg[] = [];
  for (let i = 0; i < 10; i++) messages.push(...turn("map_app", payload));
  for (let i = 0; i < 10; i++) messages.push(...turn("phone_text", "42"));
  const result = elideScreenReads(messages, 2, 8);
  expect(result.elided).toBe(0);
  expect(result.messages).toBe(messages);
});
