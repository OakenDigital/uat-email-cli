import { describe, expect, it } from "vitest";
import {
  MD_END,
  MD_START,
  TOML_START,
  upsertEnvExample,
  upsertMarkdownBlock,
  upsertMcpJson,
  upsertTomlBlock,
} from "./edit.js";

describe("upsertMarkdownBlock", () => {
  it("creates a block in an empty file", () => {
    expect(upsertMarkdownBlock(null, "hello")).toBe(`${MD_START}\nhello\n${MD_END}\n`);
  });

  it("appends after existing content and replaces on rerun", () => {
    const first = upsertMarkdownBlock("# Project\n\nIntro.", "v1");
    expect(first).toBe(`# Project\n\nIntro.\n\n${MD_START}\nv1\n${MD_END}\n`);
    const second = upsertMarkdownBlock(`${first}\n## Later\n`, "v2");
    expect(second).toContain(`${MD_START}\nv2\n${MD_END}`);
    expect(second).not.toContain("v1");
    expect(second).toContain("## Later");
    expect(second.match(new RegExp(MD_START, "g"))).toHaveLength(1);
  });
});

describe("upsertMcpJson", () => {
  it("creates a config", () => {
    expect(JSON.parse(upsertMcpJson(null, "uat-email", { url: "u" })!)).toEqual({
      mcpServers: { "uat-email": { url: "u" } },
    });
  });

  it("keeps other servers and top-level keys", () => {
    const existing = JSON.stringify({ other: true, mcpServers: { github: { url: "g" } } });
    expect(JSON.parse(upsertMcpJson(existing, "uat-email", { url: "u" })!)).toEqual({
      other: true,
      mcpServers: { github: { url: "g" }, "uat-email": { url: "u" } },
    });
  });

  it("refuses to rewrite files it can't parse", () => {
    expect(upsertMcpJson('{ // comment\n "mcpServers": {} }', "uat-email", {})).toBeNull();
    expect(upsertMcpJson("[]", "uat-email", {})).toBeNull();
    expect(upsertMcpJson('{"mcpServers": []}', "uat-email", {})).toBeNull();
  });
});

describe("upsertTomlBlock", () => {
  const body = '[mcp_servers.uat-email]\nurl = "u"';

  it("appends a marked block and replaces it on rerun", () => {
    const first = upsertTomlBlock('model = "x"\n', "uat-email", body)!;
    expect(first.startsWith('model = "x"\n\n' + TOML_START)).toBe(true);
    const second = upsertTomlBlock(first, "uat-email", body.replace('"u"', '"v"'))!;
    expect(second).toContain('url = "v"');
    expect(second).not.toContain('url = "u"');
  });

  it("leaves a hand-written table alone", () => {
    expect(upsertTomlBlock('[mcp_servers."uat-email"]\nurl = "mine"\n', "uat-email", body)).toBeNull();
    expect(upsertTomlBlock('[mcp_servers.uat-email]\nurl = "mine"\n', "uat-email", body)).toBeNull();
  });
});

describe("upsertEnvExample", () => {
  it("adds the variable once", () => {
    const first = upsertEnvExample("FOO=1", "UAT_EMAIL_TOKEN", "note");
    expect(first).toBe("FOO=1\n\n# note\nUAT_EMAIL_TOKEN=\n");
    expect(upsertEnvExample(first, "UAT_EMAIL_TOKEN", "note")).toBe(first);
    expect(upsertEnvExample("# UAT_EMAIL_TOKEN=\n", "UAT_EMAIL_TOKEN", "note")).toBe("# UAT_EMAIL_TOKEN=\n");
  });
});
