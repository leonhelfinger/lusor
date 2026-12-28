import * as fs from "node:fs";
import * as path from "node:path";

/**
 * One approved app skill, read from its SKILL.md so a turn can start with the
 * matching skill already in context instead of spending a model round trip on
 * `read({path: "skill://<name>/SKILL.md"})`.
 */
export interface AppSkill {
  name: string;
  filePath: string;
  /** Whether SKILL.md declared a name in front matter; files without one are not loaded by pi either. */
  declared: boolean;
  platforms: string[];
  appIds: string[];
  keywords: string[];
  /** The SKILL.md text exactly as `read` returns it. */
  text: string;
}

export interface AppSkillMatchInput {
  /** Foreground bundle id (iOS) or package id (Android), when known. */
  appId?: string | null;
  /** Foreground app's display name, when known (for example "Settings"). */
  appName?: string | null;
  /** The task text, for a task that names the app before it opens it. */
  task?: string | null;
}

const SKILL_FALLBACK_NAME = "skill";

function unquote(value: string): string {
  const s = value.trim();
  if (s.length >= 2 && ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))) {
    return s.slice(1, -1).trim();
  }
  return s;
}

/** Splits a YAML front matter flow list such as `[wifi, "wi-fi", about phone]`. */
function splitList(raw: string): string[] {
  const s = raw.trim().replace(/^\[/, "").replace(/\]$/, "");
  const out: string[] = [];
  let cur = "";
  let quote: string | null = null;
  for (const ch of s) {
    if (quote !== null) {
      if (ch === quote) quote = null;
      else cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === ",") {
      out.push(unquote(cur));
      cur = "";
      continue;
    }
    cur += ch;
  }
  out.push(unquote(cur));
  return out.map((item) => item.trim()).filter(Boolean);
}

/**
 * Reads a SKILL.md's front matter and body. Only the fields preloading needs
 * (name, platform, keywords, app/bundle ids) are parsed; unknown fields and
 * nested blocks are ignored. The raw text is kept intact for the model.
 */
export function parseAppSkill(filePath: string, markdown: string): AppSkill {
  const normalized = markdown.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const meta: Record<string, string[]> = {};
  if (normalized.startsWith("---\n")) {
    const end = normalized.indexOf("\n---", 4);
    if (end >= 0) {
      const frontMatter = normalized.slice(4, end);
      for (const line of frontMatter.split("\n")) {
        const field = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
        if (!field) continue;
        const key = field[1]!.toLowerCase();
        const raw = field[2]!.trim();
        meta[key] = raw.startsWith("[") ? splitList(raw) : [unquote(raw)];
      }
    }
  }
  const fallback = path.basename(path.dirname(filePath)) || SKILL_FALLBACK_NAME;
  const declared = Boolean(meta.name?.[0]);
  const name = meta.name?.[0] || fallback;
  const platforms = (meta.platform ?? []).map((p) => p.trim().toLowerCase()).filter(Boolean);
  const appIds = [...(meta.bundle_id ?? []), ...(meta.app_package ?? [])].map((id) => id.trim().toLowerCase()).filter(Boolean);
  const keywords = (meta.keywords ?? []).map((word) => word.trim().toLowerCase()).filter(Boolean);
  return { name, filePath, declared, platforms, appIds, keywords, text: normalized.trim() };
}

function readAppSkill(filePath: string): AppSkill | null {
  try {
    return parseAppSkill(filePath, fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

/**
 * Loads the app skills from the JSON list of SKILL.md paths the session
 * resolved. Missing or malformed files are skipped; preloading must never stop
 * a session from starting.
 */
export function loadAppSkillCatalog(rawPaths: string | undefined | null, platform: "ios" | "android"): AppSkill[] {
  let paths: unknown = [];
  try {
    paths = JSON.parse(rawPaths ?? "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(paths)) return [];
  const seen = new Set<string>();
  const skills: AppSkill[] = [];
  for (const value of paths) {
    if (typeof value !== "string" || !value || seen.has(value)) continue;
    seen.add(value);
    const skill = readAppSkill(value);
    if (!skill || !skill.declared) continue;
    if (skill.platforms.length > 0 && !skill.platforms.includes(platform)) continue;
    skills.push(skill);
  }
  return skills;
}

function normalize(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Whole-word/phrase match, so "settings" does not match "settingsomething". */
function phraseIn(haystack: string, needle: string): boolean {
  const n = normalize(needle);
  if (n.length < 3) return false;
  return new RegExp(`(^|[^a-z0-9])${escapeRegExp(n)}([^a-z0-9]|$)`, "i").test(haystack);
}

function keywordScore(skill: AppSkill, task: string): number {
  let best = 0;
  for (const keyword of [...skill.keywords, skill.name]) {
    if (!phraseIn(task, keyword)) continue;
    const words = keyword.split(/\s+/).filter(Boolean).length;
    // A skill's own name in the task is a much stronger signal than a generic
    // keyword another skill may share ("settings" in "Instagram notification settings").
    best = Math.max(best, keyword.length * words + (keyword === skill.name ? 20 : 0));
  }
  return best;
}

/**
 * Picks the skill for a turn: the foreground app id wins, then the foreground
 * app's display name, then a skill named or keyworded in the task. Returns the
 * single best match so one skill is preloaded and the prompt stays small.
 */
export function matchAppSkill(catalog: readonly AppSkill[], input: AppSkillMatchInput): AppSkill | null {
  const appId = normalize(input.appId);
  if (appId) {
    const byId = catalog.find((skill) => skill.appIds.includes(appId));
    if (byId) return byId;
  }
  const appName = normalize(input.appName);
  if (appName) {
    // An exact skill name beats a generic keyword another skill may also list
    // ("settings" is a keyword of some app skills, but the app is Settings).
    const byName = catalog.find((skill) => skill.name === appName);
    if (byName) return byName;
    const byKeyword = catalog.find((skill) =>
      skill.keywords.some((keyword) => keyword === appName) || phraseIn(appName, skill.name));
    if (byKeyword) return byKeyword;
  }
  const task = normalize(input.task);
  if (!task) return null;
  let best: { skill: AppSkill; score: number } | null = null;
  for (const skill of catalog) {
    const score = keywordScore(skill, task);
    if (score > 0 && (best === null || score > best.score)) best = { skill, score };
  }
  return best?.skill ?? null;
}

/** The message appended after the initial screen so the model starts with the skill loaded. */
export function appSkillPreloadMessage(skill: AppSkill): string {
  return `\n\nAPP SKILL ALREADY LOADED: ${skill.name} (${skill.filePath}).\n` +
    `Do NOT call read for this skill again; its full SKILL.md follows and satisfies the matching-skill requirement.\n\n` +
    `${skill.text}\n\nEND OF PRELOADED SKILL ${skill.name}`;
}

/** The preload block for a turn, or "" when no skill matches. */
export function appSkillPreloadForTurn(catalog: readonly AppSkill[], input: AppSkillMatchInput): string {
  const match = matchAppSkill(catalog, input);
  return match ? appSkillPreloadMessage(match) : "";
}
