/** Pure text transforms used by `init`. Each returns the new text, or `null` when it can't edit safely. */

export const MD_START = "<!-- uat-email:start -->";
export const MD_END = "<!-- uat-email:end -->";
export const TOML_START = "# >>> uat-email (managed by `npx uat-email init`)";
export const TOML_END = "# <<< uat-email";

function ensureTrailingNewline(text: string): string {
  return text.endsWith("\n") ? text : `${text}\n`;
}

function replaceBetween(text: string, start: string, end: string, block: string): string | undefined {
  const from = text.indexOf(start);
  if (from === -1) return undefined;
  const to = text.indexOf(end, from);
  if (to === -1) return undefined;
  return text.slice(0, from) + block + text.slice(to + end.length);
}

/** Inserts or replaces the marked uat.email section in a markdown file. */
export function upsertMarkdownBlock(existing: string | null, body: string): string {
  const block = `${MD_START}\n${body.trim()}\n${MD_END}`;
  if (!existing || !existing.trim()) return `${block}\n`;
  const replaced = replaceBetween(existing, MD_START, MD_END, block);
  if (replaced !== undefined) return replaced;
  return `${ensureTrailingNewline(existing)}\n${block}\n`;
}

/**
 * Adds or updates `mcpServers[name]` in a JSON MCP config, keeping every other key.
 * Returns `null` if the existing file isn't valid JSON (e.g. has comments), so we never clobber it.
 */
export function upsertMcpJson(existing: string | null, name: string, entry: unknown): string | null {
  let config: Record<string, unknown> = {};
  if (existing && existing.trim()) {
    try {
      const parsed: unknown = JSON.parse(existing);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
      config = parsed as Record<string, unknown>;
    } catch {
      return null;
    }
  }
  const servers = config.mcpServers;
  if (servers !== undefined && (typeof servers !== "object" || servers === null || Array.isArray(servers))) {
    return null;
  }
  config.mcpServers = { ...(servers as Record<string, unknown> | undefined), [name]: entry };
  return `${JSON.stringify(config, null, 2)}\n`;
}

/**
 * Inserts or replaces the marked uat.email block in a TOML file.
 * Returns `null` if a `[mcp_servers.<name>]` table already exists outside the markers.
 */
export function upsertTomlBlock(existing: string | null, name: string, body: string): string | null {
  const block = `${TOML_START}\n${body.trim()}\n${TOML_END}`;
  if (!existing || !existing.trim()) return `${block}\n`;
  const replaced = replaceBetween(existing, TOML_START, TOML_END, block);
  if (replaced !== undefined) return replaced;
  const table = new RegExp(`^\\s*\\[mcp_servers\\.(?:${name}|"${name}")\\]`, "m");
  if (table.test(existing)) return null;
  return `${ensureTrailingNewline(existing)}\n${block}\n`;
}

/** Appends env lines for any variable not already present (commented or not). */
export function upsertEnvExample(existing: string | null, variable: string, comment: string): string {
  const present = new RegExp(`^\\s*#?\\s*${variable}\\s*=`, "m");
  if (existing && present.test(existing)) return existing;
  const lines = `# ${comment}\n${variable}=\n`;
  if (!existing || !existing.trim()) return lines;
  return `${ensureTrailingNewline(existing)}\n${lines}`;
}
