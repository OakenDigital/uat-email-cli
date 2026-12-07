#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { BASE_URL_ENV_VAR, DEFAULT_BASE_URL, TOKEN_ENV_VAR } from "./client.js";
import {
  AGENTS,
  AGENT_LABELS,
  type Agent,
  detectAgents,
  installCommand,
  parseAgents,
  runInit,
} from "./init/run.js";

const HELP = `uat-email: real inboxes for end-to-end tests and AI agents

Usage:
  npx uat-email init [options]   Add uat.email to this repo (MCP config, agent skill, AGENTS.md, .env.example)
  npx uat-email --help | --version

Options for init:
  --agents <list>    Comma-separated: ${AGENTS.join(", ")} (default: detected, or all three)
  -y, --yes          Don't prompt; use --agents or the detected tools
  --dry-run          Show what would change without writing files
  --cwd <dir>        Repo root (default: current directory)
  --base-url <url>   uat.email origin (default: ${BASE_URL_ENV_VAR} or ${DEFAULT_BASE_URL})

Docs: ${DEFAULT_BASE_URL}/install.md`;

function version(): string {
  const pkg = new URL("../../package.json", import.meta.url);
  return existsSync(pkg) ? (JSON.parse(readFileSync(pkg, "utf8")) as { version: string }).version : "unknown";
}

async function chooseAgents(detected: Agent[]): Promise<Agent[]> {
  const fallback = detected.length ? detected : [...AGENTS];
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question(
      `Configure which agent tools? (${AGENTS.join(", ")}) [${fallback.join(",")}]: `,
    );
    return answer.trim() ? parseAgents(answer) : fallback;
  } finally {
    rl.close();
  }
}

const SYMBOL = { created: "+", updated: "~", unchanged: "=", skipped: "!" } as const;

async function init(values: Record<string, string | boolean | undefined>): Promise<number> {
  const cwd = resolve(String(values.cwd ?? process.cwd()));
  const baseUrl = String(values["base-url"] ?? process.env[BASE_URL_ENV_VAR] ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
  const detected = detectAgents(cwd);

  let agents: Agent[];
  if (typeof values.agents === "string") agents = parseAgents(values.agents);
  else if (values.yes || !process.stdin.isTTY) agents = detected.length ? detected : [...AGENTS];
  else agents = await chooseAgents(detected);
  if (!agents.length) {
    console.error("No agent tools selected.");
    return 1;
  }

  const dryRun = Boolean(values["dry-run"]);
  const { changes, warnings } = runInit({ cwd, agents, baseUrl, dryRun });

  console.log(`\nuat.email${dryRun ? " (dry run)" : ""}: ${agents.map((a) => AGENT_LABELS[a]).join(", ")}\n`);
  for (const c of changes) {
    console.log(`  ${SYMBOL[c.status]} ${c.path}  ${c.status}${c.note ? `: ${c.note}` : ""}`);
  }
  if (warnings.length) console.log("");
  for (const w of warnings) console.log(`  ! ${w}`);

  const steps = [
    `Create an API token: ${baseUrl}/workspace → your subdomain → API tokens.`,
    `Set ${TOKEN_ENV_VAR} in your shell profile, in .env.local for tests, and as a CI secret. Don't commit it.`,
    `For tests, add the client: ${installCommand(cwd)}`,
  ];
  if (agents.includes("cursor")) {
    steps.push("Cursor reads the token from its own environment: restart Cursor from a terminal where the variable is set, then enable uat-email in Settings → MCP.");
  }
  if (agents.includes("claude")) steps.push("Claude Code asks you to approve the project MCP server on first run.");
  if (agents.includes("codex")) steps.push("Codex only loads .codex/config.toml in trusted projects; trust this repo when prompted.");
  steps.push("Commit the new files (they contain no secrets).");

  console.log("\nNext steps:");
  steps.forEach((s, i) => console.log(`  ${i + 1}. ${s}`));
  console.log(`\nDocs: ${baseUrl}/install.md\n`);
  return 0;
}

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      agents: { type: "string" },
      yes: { type: "boolean", short: "y" },
      "dry-run": { type: "boolean" },
      cwd: { type: "string" },
      "base-url": { type: "string" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
    },
  });

  if (values.version) {
    console.log(version());
    return 0;
  }
  const [command] = positionals;
  if (values.help || !command) {
    console.log(HELP);
    return values.help ? 0 : 1;
  }
  if (command === "init") return init(values);

  console.error(`Unknown command: ${command}\n\n${HELP}`);
  return 1;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  },
);
