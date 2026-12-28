import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

let seq = 0;
let preparedPath: string | undefined;
let warned = false;

/** The opt-in benchmark trace file, from LUSOR_BENCH_TRACE. Empty when tracing is off. */
export function benchTracePath(): string | undefined {
  const path = process.env.LUSOR_BENCH_TRACE?.trim();
  return path ? path : undefined;
}

/**
 * Append one JSON line to the benchmark trace when LUSOR_BENCH_TRACE is set.
 * Logging metadata must never contain screen text, typed values, or secrets.
 * A trace write failure is reported once and never fails the run.
 */
export function benchTrace(event: string, fields: Record<string, unknown> = {}): void {
  const path = benchTracePath();
  if (!path) return;
  try {
    if (preparedPath !== path) {
      mkdirSync(dirname(path), { recursive: true });
      preparedPath = path;
    }
    const entry = {
      v: 1,
      seq: ++seq,
      ts: new Date().toISOString(),
      mono_ms: Math.round(performance.now() * 1000) / 1000,
      event,
      ...fields,
    };
    appendFileSync(path, `${JSON.stringify(entry)}\n`);
  } catch (error) {
    if (!warned) {
      warned = true;
      console.error("[bench-trace] cannot write trace:", error instanceof Error ? error.message : String(error));
    }
  }
}
