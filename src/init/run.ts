import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { TOKEN_ENV_VAR } from "../client.js";
import { upsertEnvExample, upsertMarkdownBlock, upsertMcpJson, upsertTomlBlock } from "./edit.js";
import {
  ENV_COMMENT,
  MCP_SERVER_NAME,
  agentsSection,
  claudeMcpEntry,
  codexMcpToml,
  cursorMcpEntry,
  skillMarkdown,
} from "./templates.js";

export const AGENTS = ["cursor", "claude", "codex"] as const;
export type Agent = (typeof AGENTS)[number];

export const AGENT_LABELS: Record<Agent, string> = {
  cursor: "Cursor",
  claude: "Claude Code",
  codex: "OpenAI Codex",
};

export type ChangeStatus = "created" | "updated" | "unchanged" | "skipped";

export interface FileChange {
  path: string;
  status: ChangeStatus;
  /** Why a file was skipped, and what to do by hand. */
  note?: string;
}

export interface InitOptions {
  cwd: string;
  agents: Agent[];
  baseUrl: string;
  dryRun?: boolean;
}

export interface InitResult {
  changes: FileChange[];
  warnings: string[];
}

const SHARED_SKILL_PATH = ".agents/skills/uat-email/SKILL.md";
const CLAUDE_SKILL_PATH = ".claude/skills/uat-email/SKILL.md";

/** Guesses which agent tools a repo uses from the files it already has. */
export function detectAgents(cwd: string): Agent[] {
  const has = (p: string) => existsSync(join(cwd, p));
  const found: Agent[] = [];
  if (has(".cursor") || has(".cursorrules")) found.push("cursor");
  if (has(".claude") || has("CLAUDE.md") || has(".mcp.json")) found.push("claude");
  if (has(".codex")) found.push("codex");
  return found;
}

export function parseAgents(value: string): Agent[] {
  const names = value
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .map((s) => (s === "claude-code" ? "claude" : s));
  const unknown = names.filter((n) => !(AGENTS as readonly string[]).includes(n));
  if (unknown.length) {
    throw new Error(`Unknown agent(s): ${unknown.join(", ")}. Use any of: ${AGENTS.join(", ")}.`);
  }
  return [...new Set(names)] as Agent[];
}

function read(cwd: string, path: string): string | null {
  const full = join(cwd, path);
  return existsSync(full) ? readFileSync(full, "utf8") : null;
}

function isGitIgnored(cwd: string, path: string): boolean | null {
  const res = spawnSync("git", ["check-ignore", "-q", path], { cwd, stdio: "ignore" });
  if (res.error || res.status === 128 || res.status === null) return null;
  return res.status === 0;
}

interface Plan {
  path: string;
  next: string | null;
  skipNote?: string;
}

function plan(options: InitOptions): Plan[] {
  const { cwd, agents, baseUrl } = options;
  const plans: Plan[] = [];
  const usesShared = agents.includes("cursor") || agents.includes("codex");
  const usesClaude = agents.includes("claude");

  if (agents.includes("cursor")) {
    const path = ".cursor/mcp.json";
    plans.push({
      path,
      next: upsertMcpJson(read(cwd, path), MCP_SERVER_NAME, cursorMcpEntry(baseUrl)),
      skipNote: `Couldn't parse ${path} (comments or unexpected shape). Add a "${MCP_SERVER_NAME}" entry under "mcpServers" by hand.`,
    });
  }
  if (usesClaude) {
    const path = ".mcp.json";
    plans.push({
      path,
      next: upsertMcpJson(read(cwd, path), MCP_SERVER_NAME, claudeMcpEntry(baseUrl)),
      skipNote: `Couldn't parse ${path}. Add a "${MCP_SERVER_NAME}" entry under "mcpServers" by hand.`,
    });
  }
  if (agents.includes("codex")) {
    const path = ".codex/config.toml";
    plans.push({
      path,
      next: upsertTomlBlock(read(cwd, path), MCP_SERVER_NAME, codexMcpToml(baseUrl)),
      skipNote: `${path} already defines [mcp_servers.${MCP_SERVER_NAME}]; left it as is.`,
    });
  }

  const skill = skillMarkdown(baseUrl);
  if (usesShared) plans.push({ path: SHARED_SKILL_PATH, next: skill });
  if (usesClaude) plans.push({ path: CLAUDE_SKILL_PATH, next: skill });

  if (usesShared) {
    plans.push({
      path: "AGENTS.md",
      next: upsertMarkdownBlock(read(cwd, "AGENTS.md"), agentsSection(SHARED_SKILL_PATH)),
    });
  }
  if (usesClaude) {
    plans.push({
      path: "CLAUDE.md",
      next: upsertMarkdownBlock(read(cwd, "CLAUDE.md"), agentsSection(CLAUDE_SKILL_PATH)),
    });
  }

  plans.push({ path: ".env.example", next: upsertEnvExample(read(cwd, ".env.example"), TOKEN_ENV_VAR, ENV_COMMENT) });
  return plans;
}

export function runInit(options: InitOptions): InitResult {
  const changes: FileChange[] = [];
  const warnings: string[] = [];

  for (const p of plan(options)) {
    const current = read(options.cwd, p.path);
    if (p.next === null) {
      changes.push({ path: p.path, status: "skipped", note: p.skipNote });
      continue;
    }
    if (current === p.next) {
      changes.push({ path: p.path, status: "unchanged" });
      continue;
    }
    if (!options.dryRun) {
      const full = join(options.cwd, p.path);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, p.next);
    }
    changes.push({ path: p.path, status: current === null ? "created" : "updated" });
  }

  for (const envFile of [".env", ".env.local"]) {
    if (isGitIgnored(options.cwd, envFile) === false) {
      warnings.push(`${envFile} is not gitignored. Add it to .gitignore before putting ${TOKEN_ENV_VAR} in it.`);
    }
  }

  return { changes, warnings };
}

/** Command to add the client as a dev dependency, matching the repo's package manager. */
export function installCommand(cwd: string): string {
  const has = (p: string) => existsSync(join(cwd, p));
  if (has("pnpm-lock.yaml")) return "pnpm add -D uat-email";
  if (has("yarn.lock")) return "yarn add -D uat-email";
  if (has("bun.lockb") || has("bun.lock")) return "bun add -d uat-email";
  return "npm install -D uat-email";
}
