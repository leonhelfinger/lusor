import { afterEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  appSkillPreloadForTurn,
  appSkillPreloadMessage,
  loadAppSkillCatalog,
  matchAppSkill,
  parseAppSkill,
  type AppSkill,
} from "../src/extensions/mobile-use/app-skill-preload.js";

const tempDirs: string[] = [];

function makeTempDir(prefix = "lusor-app-skill-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeSkill(dir: string, name: string, frontMatter: string, body: string, file = "SKILL.md"): string {
  const folder = path.join(dir, name);
  fs.mkdirSync(folder, { recursive: true });
  const filePath = path.join(folder, file);
  fs.writeFileSync(filePath, `---\n${frontMatter}\n---\n\n${body}\n`, "utf8");
  return filePath;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("app skill preload catalog", () => {
  test("parses front matter lists, quoted values, and the full raw skill text", () => {
    const skill = parseAppSkill("/tmp/chat/SKILL.md", [
      "---",
      "name: chat",
      'description: "Open chat: read messages"',
      "keywords: [chat, direct message, \"dm\", 'message']",
      "platform: [ios, android]",
      "app_package: com.example.android",
      "bundle_id: [com.example.ios, com.example.ios.beta]",
      "---",
      "",
      "# Chat",
      "Body line.",
      "",
    ].join("\n"));
    expect(skill.name).toBe("chat");
    expect(skill.keywords).toEqual(["chat", "direct message", "dm", "message"]);
    expect(skill.platforms).toEqual(["ios", "android"]);
    expect(skill.appIds).toEqual(["com.example.ios", "com.example.ios.beta", "com.example.android"]);
    expect(skill.text).toContain("name: chat");
    expect(skill.text).toContain("Body line.");
  });

  test("loads only skills for the current platform and skips missing or malformed paths", () => {
    const dir = makeTempDir();
    const iosPath = writeSkill(dir, "ios-only", "name: ios-only\nkeywords: [notes]\nplatform: [ios]\nbundle_id: com.example.ios", "# iOS");
    const androidPath = writeSkill(dir, "android-only", "name: android-only\nkeywords: [notes]\nplatform: [android]\napp_package: com.example.android", "# Android");
    const sharedPath = writeSkill(dir, "shared", "name: shared\nkeywords: [chat]\nplatform: [ios, android]\nbundle_id: com.example.shared", "# Shared");
    const missing = path.join(dir, "missing/SKILL.md");
    const malformed = path.join(dir, "malformed/SKILL.md");
    fs.mkdirSync(path.dirname(malformed), { recursive: true });
    fs.writeFileSync(malformed, "no front matter here", "utf8");
    const raw = JSON.stringify([iosPath, androidPath, sharedPath, missing, malformed, sharedPath]);

    const ios = loadAppSkillCatalog(raw, "ios");
    expect(ios.map((skill) => skill.name)).toEqual(["ios-only", "shared"]);

    const android = loadAppSkillCatalog(raw, "android");
    expect(android.map((skill) => skill.name)).toEqual(["android-only", "shared"]);

    expect(loadAppSkillCatalog("not json", "ios")).toEqual([]);
    expect(loadAppSkillCatalog(JSON.stringify({ not: "a list" }), "ios")).toEqual([]);
    expect(loadAppSkillCatalog(undefined, "ios")).toEqual([]);
  });
});

describe("matching a preloaded skill to the turn", () => {
  const catalog: AppSkill[] = [
    { name: "settings", declared: true, filePath: "/s/settings/SKILL.md", platforms: ["ios", "android"], appIds: ["com.apple.preferences", "com.android.settings"], keywords: ["settings", "wifi", "appearance"], text: "# Settings\nUse phone_goto." },
    { name: "web-browser", declared: true, filePath: "/s/web-browser/SKILL.md", platforms: ["ios", "android"], appIds: ["com.apple.mobilesafari"], keywords: ["browser", "website", "safari"], text: "# Web browsers\nOpen Safari." },
    { name: "chat", declared: true, filePath: "/s/chat/SKILL.md", platforms: ["ios"], appIds: ["com.example.chat"], keywords: ["chat", "message"], text: "# Chat\nOpen the chat." },
  ];

  test("prefers the foreground app id over the display name and task text", () => {
    const match = matchAppSkill(catalog, {
      appId: "com.apple.Preferences",
      appName: "Settings",
      task: "Open Safari and visit example.com",
    });
    expect(match?.name).toBe("settings");
  });

  test("falls back to the foreground display name when no id matches", () => {
    expect(matchAppSkill(catalog, { appId: "com.apple.springboard", appName: "Safari", task: "Open example.com" })?.name).toBe("web-browser");
    expect(matchAppSkill(catalog, { appId: null, appName: "Settings", task: "Turn on Dark Mode" })?.name).toBe("settings");
  });

  test("an exact app-name match wins over an earlier skill that lists the name as a keyword", () => {
    const reordered: AppSkill[] = [
      { name: "instagram", declared: true, filePath: "/s/instagram/SKILL.md", platforms: ["ios"], appIds: ["com.burbn.instagram"], keywords: ["instagram", "settings"], text: "# Instagram" },
      catalog[0]!,
    ];
    expect(matchAppSkill(reordered, { appId: null, appName: "Settings", task: "Open Appearance" })?.name).toBe("settings");
  });

  test("falls back to a skill keyword in the task when the initial app is not known", () => {
    expect(matchAppSkill(catalog, { appId: null, appName: null, task: "In Settings, open Appearance and select Dark." })?.name).toBe("settings");
    expect(matchAppSkill(catalog, { appId: null, appName: null, task: "Send a message to Sam in Chat" })?.name).toBe("chat");
  });

  test("matches whole words only and returns null when nothing matches", () => {
    expect(matchAppSkill(catalog, { appId: "com.apple.reminders", appName: "Reminders", task: "Create a reminder for tomorrow" })).toBeNull();
    expect(matchAppSkill(catalog, { appId: null, appName: null, task: "Open the settingsomething page" })).toBeNull();
    expect(matchAppSkill(catalog, { appId: "com.unknown.app", appName: "Unknown", task: "" })).toBeNull();
  });

  test("prefers a named app skill over another skill whose generic keyword also appears in the task", () => {
    const withInstagram: AppSkill[] = [
      ...catalog,
      { name: "instagram", declared: true, filePath: "/s/instagram/SKILL.md", platforms: ["ios"], appIds: ["com.burbn.instagram"], keywords: ["instagram", "post", "settings"], text: "# Instagram" },
    ];
    expect(matchAppSkill(withInstagram, {
      appId: "com.apple.springboard",
      appName: "Home Screen",
      task: "Open Instagram and check its notification settings",
    })?.name).toBe("instagram");
  });

  test("the bundled Settings skill matches an iPhone Settings screen and carries current iOS guidance", () => {
    const repoSkills = path.resolve(import.meta.dir, "../../../skills");
    const catalog = loadAppSkillCatalog(JSON.stringify([path.join(repoSkills, "settings/SKILL.md")]), "ios");
    const match = matchAppSkill(catalog, { appId: "com.apple.Preferences", appName: "Settings", task: "Turn on Dark Mode" });
    expect(match?.name).toBe("settings");
    expect(match?.text).toContain("**Appearance** on some iOS 27 builds and **Display & Brightness** on others");
    expect(match?.text).toContain('phone_goto({route: ["General", "About"]})');
    expect(match?.text).toContain("phone_scrape` reads a page without changing anything, but it needs a screen-reading session");
    expect(match?.text).toContain("its error lists the navigation rows that are there");
  });

  test("the preload message tells the model not to read the skill again and embeds its full text", () => {
    const message = appSkillPreloadMessage(catalog[0]!);
    expect(message).toContain("APP SKILL ALREADY LOADED: settings");
    expect(message).toContain("Do NOT call read for this skill again");
    expect(message).toContain("# Settings\nUse phone_goto.");
    expect(message).toContain("END OF PRELOADED SKILL settings");
    expect(appSkillPreloadForTurn(catalog, { appId: "com.apple.Preferences", task: "Turn on Dark Mode" })).toContain("APP SKILL ALREADY LOADED: settings");
    expect(appSkillPreloadForTurn(catalog, { appId: "com.apple.reminders", appName: "Reminders", task: "Create a reminder" })).toBe("");
  });
});
