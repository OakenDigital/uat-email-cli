import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { detectAgents, installCommand, parseAgents, runInit } from "./run.js";

const BASE = "https://www.uat.email";
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "uat-email-init-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const read = (p: string) => readFileSync(join(dir, p), "utf8");

describe("runInit", () => {
  it("writes every file for all three agents, then changes nothing on rerun", () => {
    const first = runInit({ cwd: dir, agents: ["cursor", "claude", "codex"], baseUrl: BASE });
    expect(first.changes.map((c) => [c.path, c.status])).toEqual([
      [".cursor/mcp.json", "created"],
      [".mcp.json", "created"],
      [".codex/config.toml", "created"],
      [".agents/skills/uat-email/SKILL.md", "created"],
      [".claude/skills/uat-email/SKILL.md", "created"],
      ["AGENTS.md", "created"],
      ["CLAUDE.md", "created"],
      [".env.example", "created"],
    ]);

    expect(JSON.parse(read(".cursor/mcp.json")).mcpServers["uat-email"]).toEqual({
      url: `${BASE}/api/mcp`,
      headers: { Authorization: "Bearer ${env:UAT_EMAIL_TOKEN}" },
    });
    expect(JSON.parse(read(".mcp.json")).mcpServers["uat-email"]).toEqual({
      type: "http",
      url: `${BASE}/api/mcp`,
      headers: { Authorization: "Bearer ${UAT_EMAIL_TOKEN}" },
    });
    expect(read(".codex/config.toml")).toContain('bearer_token_env_var = "UAT_EMAIL_TOKEN"');
    expect(read(".agents/skills/uat-email/SKILL.md")).toMatch(/^---\nname: uat-email\n/);
    expect(read("AGENTS.md")).toContain(".agents/skills/uat-email/SKILL.md");
    expect(read("CLAUDE.md")).toContain(".claude/skills/uat-email/SKILL.md");
    expect(read(".env.example")).toContain("UAT_EMAIL_TOKEN=");

    const second = runInit({ cwd: dir, agents: ["cursor", "claude", "codex"], baseUrl: BASE });
    expect(second.changes.every((c) => c.status === "unchanged")).toBe(true);
  });

  it("only writes files for the chosen agent", () => {
    const { changes } = runInit({ cwd: dir, agents: ["codex"], baseUrl: BASE });
    expect(changes.map((c) => c.path)).toEqual([
      ".codex/config.toml",
      ".agents/skills/uat-email/SKILL.md",
      "AGENTS.md",
      ".env.example",
    ]);
  });

  it("preserves existing config and skips files it can't parse", () => {
    mkdirSync(join(dir, ".cursor"));
    writeFileSync(join(dir, ".cursor/mcp.json"), '{ "mcpServers": { "github": { "url": "g" } } }');
    writeFileSync(join(dir, ".mcp.json"), "{ // comments\n}");
    writeFileSync(join(dir, "AGENTS.md"), "# Rules\n\nBe nice.\n");

    const { changes } = runInit({ cwd: dir, agents: ["cursor", "claude"], baseUrl: BASE });
    const status = Object.fromEntries(changes.map((c) => [c.path, c.status]));
    expect(status[".cursor/mcp.json"]).toBe("updated");
    expect(status[".mcp.json"]).toBe("skipped");
    expect(status["AGENTS.md"]).toBe("updated");
    expect(JSON.parse(read(".cursor/mcp.json")).mcpServers.github).toEqual({ url: "g" });
    expect(read(".mcp.json")).toBe("{ // comments\n}");
    expect(read("AGENTS.md").startsWith("# Rules\n\nBe nice.\n")).toBe(true);
  });

  it("writes nothing on a dry run", () => {
    const { changes } = runInit({ cwd: dir, agents: ["cursor"], baseUrl: BASE, dryRun: true });
    expect(changes[0]).toEqual({ path: ".cursor/mcp.json", status: "created" });
    expect(() => read(".cursor/mcp.json")).toThrow();
  });

  it("uses a custom base URL", () => {
    runInit({ cwd: dir, agents: ["cursor"], baseUrl: "http://localhost:3100" });
    expect(JSON.parse(read(".cursor/mcp.json")).mcpServers["uat-email"].url).toBe("http://localhost:3100/api/mcp");
  });
});

describe("helpers", () => {
  it("detects agents from existing files", () => {
    expect(detectAgents(dir)).toEqual([]);
    mkdirSync(join(dir, ".cursor"));
    writeFileSync(join(dir, "CLAUDE.md"), "");
    mkdirSync(join(dir, ".codex"));
    expect(detectAgents(dir)).toEqual(["cursor", "claude", "codex"]);
  });

  it("parses agent lists", () => {
    expect(parseAgents("Cursor, claude-code,codex,cursor")).toEqual(["cursor", "claude", "codex"]);
    expect(() => parseAgents("cursor,windsurf")).toThrow(/windsurf/);
  });

  it("matches the repo's package manager", () => {
    expect(installCommand(dir)).toBe("npm install -D uat-email");
    writeFileSync(join(dir, "pnpm-lock.yaml"), "");
    expect(installCommand(dir)).toBe("pnpm add -D uat-email");
  });
});
