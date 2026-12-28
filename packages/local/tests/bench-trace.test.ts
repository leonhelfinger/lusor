import { test, expect } from "bun:test";
import { mkdtempSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { benchTrace, benchTracePath } from "../src/bench-trace";

test("benchTrace is a no-op when LUSOR_BENCH_TRACE is unset", () => {
  const previous = process.env.LUSOR_BENCH_TRACE;
  delete process.env.LUSOR_BENCH_TRACE;
  try {
    expect(benchTracePath()).toBeUndefined();
    expect(() => benchTrace("test", { a: 1 })).not.toThrow();
  } finally {
    if (previous !== undefined) process.env.LUSOR_BENCH_TRACE = previous;
  }
});

test("benchTrace appends one JSON event per call without overwriting earlier events", () => {
  const previous = process.env.LUSOR_BENCH_TRACE;
  const dir = mkdtempSync(join(tmpdir(), "lusor-bench-trace-"));
  const file = join(dir, "nested", "trace.jsonl");
  process.env.LUSOR_BENCH_TRACE = file;
  try {
    benchTrace("first", { session_id: "s1", n: 1 });
    benchTrace("second", { session_id: "s1", ok: true });
    const lines = readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ v: 1, event: "first", session_id: "s1", n: 1 });
    expect(lines[1]).toMatchObject({ v: 1, event: "second", session_id: "s1", ok: true });
    expect(lines[1].seq).toBe(lines[0].seq + 1);
    expect(typeof lines[0].ts).toBe("string");
    expect(typeof lines[0].mono_ms).toBe("number");
  } finally {
    if (previous === undefined) delete process.env.LUSOR_BENCH_TRACE;
    else process.env.LUSOR_BENCH_TRACE = previous;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("benchTrace never throws for an unwritable path", () => {
  const previous = process.env.LUSOR_BENCH_TRACE;
  process.env.LUSOR_BENCH_TRACE = "/dev/null/not-a-directory/trace.jsonl";
  try {
    expect(() => benchTrace("bad", {})).not.toThrow();
    expect(existsSync("/dev/null/not-a-directory")).toBe(false);
  } finally {
    if (previous === undefined) delete process.env.LUSOR_BENCH_TRACE;
    else process.env.LUSOR_BENCH_TRACE = previous;
  }
});
