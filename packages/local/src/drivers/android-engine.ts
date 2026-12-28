import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import { formatElements, type StructuredNode } from "@lusor/format";
import type { CaptureOutcome, CaptureReply, CaptureRequest } from "../device-driver.js";
import { AdbDriver } from "./adb.js";

const REMOTE_DEX = "/data/local/tmp/lusor-android-engine.dex";
const ENGINE_MAIN = "com.lusor.agent.LocalMain";
const ENGINE_DEFAULT_TIMEOUT_MS = 12_000;

type EngineReply = {
  ok?: boolean;
  op?: string;
  error?: string;
  capture?: {
    screen_dimensions?: { width?: number; height?: number };
    nodes?: StructuredNode[];
  };
};

/** The bundled engine path, from LUSOR_ANDROID_ENGINE_DEX or this repo's build output. */
export function androidEngineDexPath(env: Record<string, string | undefined> = process.env): string | undefined {
  const configured = env.LUSOR_ANDROID_ENGINE_DEX?.trim();
  if (configured) return existsSync(configured) ? resolve(configured) : undefined;
  const here = dirname(fileURLToPath(import.meta.url));
  for (const candidate of [
    resolve(here, "../../../../apps/android-engine/out/classes.dex"),
    resolve(process.cwd(), "apps/android-engine/out/classes.dex"),
  ]) {
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

/** Android package ids appear as the prefix of `resource_id` values; the most common one names the app. */
export function packageFromEngineNodes(nodes: readonly StructuredNode[]): string | undefined {
  const counts = new Map<string, number>();
  for (const node of nodes) {
    const match = /^([A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)+):id\//.exec(node.resource_id ?? "");
    if (!match) continue;
    counts.set(match[1]!, (counts.get(match[1]!) ?? 0) + 1);
  }
  let best: string | undefined;
  let bestCount = 0;
  for (const [pkg, count] of counts) {
    if (count > bestCount) { best = pkg; bestCount = count; }
  }
  return best;
}

function pushDex(adbPath: string, serial: string, dexPath: string): Promise<void> {
  return new Promise((resolvePush, rejectPush) => {
    execFile(adbPath, ["-s", serial, "push", dexPath, REMOTE_DEX], { timeout: 30_000 }, (error, _stdout, stderr) => {
      if (error) rejectPush(new Error(stderr.trim() || error.message));
      else resolvePush();
    });
  });
}

/** One persistent `LocalMain serve-stdin` process; requests are strictly serialized because replies carry no id. */
class EngineProcess {
  private current: { resolve: (reply: EngineReply) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> } | undefined;
  private chain: Promise<unknown> = Promise.resolve();
  private dead = false;

  private constructor(private readonly child: ChildProcessWithoutNullStreams) {
    const lines = createInterface({ input: child.stdout });
    lines.on("line", (line) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith("{")) return;
      let reply: EngineReply;
      try { reply = JSON.parse(trimmed) as EngineReply; } catch { return; }
      const pending = this.current;
      if (!pending) return;
      this.current = undefined;
      clearTimeout(pending.timer);
      pending.resolve(reply);
    });
    const fail = (error: Error) => {
      this.dead = true;
      const pending = this.current;
      if (!pending) return;
      this.current = undefined;
      clearTimeout(pending.timer);
      pending.reject(error);
    };
    child.on("error", (error) => fail(error instanceof Error ? error : new Error(String(error))));
    child.on("close", (code, signal) => fail(new Error(`engine exited (${signal ?? code ?? "unknown"})`)));
    child.stderr.on("data", () => {  });
  }

  static async start(adbPath: string, serial: string): Promise<EngineProcess> {
    const child = spawn(
      adbPath,
      ["-s", serial, "shell", `CLASSPATH=${REMOTE_DEX} /system/bin/app_process /system/bin ${ENGINE_MAIN} serve-stdin`],
      { stdio: ["pipe", "pipe", "pipe"] },
    ) as ChildProcessWithoutNullStreams;
    const engine = new EngineProcess(child);
    const ping = await engine.rawRequest({ op: "ping" }, ENGINE_DEFAULT_TIMEOUT_MS);
    if (ping.ok !== true) {
      engine.stop();
      throw new Error(ping.error ?? "engine ping failed");
    }
    return engine;
  }

  alive(): boolean {
    return !this.dead && this.child.exitCode === null && !this.child.killed;
  }

  stop(): void {
    this.dead = true;
    try { this.child.stdin.write('{"op":"quit"}\n'); } catch {  }
    try { this.child.kill(); } catch {  }
  }

  request(payload: Record<string, unknown>, timeoutMs = ENGINE_DEFAULT_TIMEOUT_MS): Promise<EngineReply> {
    const run = () => this.rawRequest(payload, timeoutMs);
    const next = this.chain.then(run, run);
    this.chain = next.catch(() => undefined);
    return next;
  }

  private rawRequest(payload: Record<string, unknown>, timeoutMs: number): Promise<EngineReply> {
    if (!this.alive()) return Promise.reject(new Error("engine is not running"));
    return new Promise<EngineReply>((resolveReply, rejectReply) => {
      const timer = setTimeout(() => {
        if (this.current?.timer === timer) {
          this.current = undefined;
          // A late reply must never be matched to a later request.
          this.stop();
          rejectReply(new Error(`engine request ${String(payload.op)} timed out`));
        }
      }, timeoutMs);
      this.current = { resolve: resolveReply, reject: rejectReply, timer };
      try {
        this.child.stdin.write(`${JSON.stringify(payload)}\n`);
      } catch (error) {
        clearTimeout(timer);
        this.current = undefined;
        this.stop();
        rejectReply(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }
}

/**
 * AdbDriver with an optional persistent on-device engine for tree captures. Every
 * other action still goes through AdbDriver. Falls back to the adb capture whenever
 * the engine is unavailable. Enable with LUSOR_ANDROID_ENGINE=1 (and optionally
 * LUSOR_ANDROID_ENGINE_DEX=<classes.dex>).
 */
export class AndroidEngineDriver extends AdbDriver {
  private engine: Promise<EngineProcess | undefined> | undefined;
  private warned = false;

  constructor(serial: string, artifactDir: string, private readonly adbExe = "adb") {
    super(serial, artifactDir, adbExe);
  }

  private engineFor(): Promise<EngineProcess | undefined> {
    this.engine ??= (async () => {
      const dex = androidEngineDexPath();
      if (!dex) {
        this.warn("engine DEX not found; using adb");
        return undefined;
      }
      try {
        await pushDex(this.adbExe, this.serial, dex);
        return await EngineProcess.start(this.adbExe, this.serial);
      } catch (error) {
        this.warn(`engine unavailable (${error instanceof Error ? error.message : String(error)}); using adb`);
        return undefined;
      }
    })();
    return this.engine;
  }

  private warn(reason: string): void {
    if (this.warned) return;
    this.warned = true;
    console.warn(`[android-engine] ${reason}`);
  }

  async close(): Promise<void> {
    if (!this.engine) return;
    const engine = await this.engine.catch(() => undefined);
    engine?.stop();
    this.engine = undefined;
  }

  async capture(request: CaptureRequest, signal?: AbortSignal): Promise<CaptureOutcome> {
    signal?.throwIfAborted();
    const engine = await this.engineFor();
    if (!engine) return super.capture(request, signal);
    try {
      const reply = await engine.request({ op: "capture" });
      if (reply.ok !== true || !reply.capture || !Array.isArray(reply.capture.nodes)) {
        throw new Error(reply.error ?? "capture failed");
      }
      const nodes = reply.capture.nodes;
      const { elements, element_count } = formatElements(nodes);
      const width = Number(reply.capture.screen_dimensions?.width ?? 0);
      const height = Number(reply.capture.screen_dimensions?.height ?? 0);
      const packageName = packageFromEngineNodes(nodes);
      const captureReply: CaptureReply = {
        snapshot_id: `engine-${randomUUID()}`,
        nodes,
        elements,
        element_count,
        ...(packageName ? { package_name: packageName } : {}),
        ...(width > 0 && height > 0
          ? { screen_dimensions: `${width}x${height}`, screen_width: width, screen_height: height }
          : {}),
      };
      return { answered: true, reply: captureReply };
    } catch (error) {
      if (signal?.aborted) throw signal.reason ?? error;
      this.warn(`capture failed (${error instanceof Error ? error.message : String(error)}); using adb`);
      return super.capture(request, signal);
    }
  }

}
