# uat-email

Real inboxes for end-to-end tests and AI agents.

[uat.email](https://www.uat.email) gives your team a test subdomain such as `acme-test.uat.email`. Mail sent to **any** address on it lands in one inbox that your tests and coding agents can read: sign-up confirmations, magic links, one-time codes.

This package has two parts:

- **`npx uat-email init`** wires uat.email into your repo for Cursor, Claude Code and OpenAI Codex.
- **A test client** (`import { UatEmail } from "uat-email"`) for Playwright, Vitest, Jest or any Node test runner.

## Quick start with an agent

Paste this into your coding agent:

> Integrate uat.email into this repo for end-to-end email testing. Read https://www.uat.email/install.md and follow it.

## Quick start by hand

1. Claim a subdomain at [uat.email](https://www.uat.email) and create an API token on its Workspace page.
2. In your repo:

   ```bash
   npx uat-email@latest init
   ```

3. Set `UAT_EMAIL_TOKEN` in your shell, in `.env.local` for tests, and as a CI secret. Never commit it.
4. Add the client for tests: `pnpm add -D uat-email` (or npm, yarn, bun).

## What `init` changes

Each file is created, or updated in place; running `init` again changes nothing. No file ever contains your token.

| File | For | What it adds |
|---|---|---|
| `.cursor/mcp.json` | Cursor | `uat-email` MCP server |
| `.mcp.json` | Claude Code | `uat-email` MCP server |
| `.codex/config.toml` | Codex | `uat-email` MCP server |
| `.agents/skills/uat-email/SKILL.md` | Cursor, Codex | Agent skill: workflow, rules, troubleshooting |
| `.claude/skills/uat-email/SKILL.md` | Claude Code | Same skill |
| `AGENTS.md` / `CLAUDE.md` | All | Short marked section pointing at the skill |
| `.env.example` | All | `UAT_EMAIL_TOKEN=` |

Existing MCP servers and file content are kept. If a config file can't be parsed (for example JSON with comments), `init` leaves it alone and tells you what to add.

Options:

```text
--agents <list>    cursor, claude, codex (default: detected, or all three)
-y, --yes          don't prompt
--dry-run          show changes without writing
--cwd <dir>        repo root
--base-url <url>   uat.email origin (default: https://www.uat.email)
```

## Test client

```ts
import { test, expect } from "@playwright/test";
import { UatEmail } from "uat-email";

const mail = new UatEmail(); // reads UAT_EMAIL_TOKEN

test("sign up with a one-time code", async ({ page }) => {
  const email = await mail.generateAddress("signup");
  const since = new Date();

  await page.goto("/signup");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Continue" }).click();

  const message = await mail.waitForMessage({ to: email, since });
  await page.getByLabel("Code").fill(message.codes[0]!);
  await expect(page.getByText("Welcome")).toBeVisible();
});
```

| Method | Returns |
|---|---|
| `workspace()` | Subdomain, address format, plan, retention, rate limit |
| `generateAddress(label?)` | A unique address, e.g. `signup-k3x9qa@acme-test.uat.email` |
| `listMessages({ to, from, subject, since, limit })` | Recent message summaries, newest first |
| `getMessage(id)` | Full message (`text`, `links`, `codes`), or `null` |
| `waitForMessage({ to, from, subject, since, timeoutMs, signal })` | The first matching message; throws `UatEmailTimeoutError` |

`to` matches exactly when it contains `@`, otherwise as a prefix of the local part. `codes` lists likely one-time codes, best match first. `links` lists http(s) links in order.

Options: `new UatEmail({ token, baseUrl, fetch })`. Errors from the API throw `UatEmailError` with `status` and `code`. Rate-limited requests (429) are retried automatically.

Works with ESM and CommonJS, Node 20+, and no runtime dependencies.

## Tips

- **One fresh address per test** keeps parallel tests isolated.
- **Capture `since` before triggering the email** so older mail can't match.
- **If nothing arrives,** check that your app can send to the subdomain. Supabase's built-in email only delivers to project team members. Resend, SendGrid and Postmark sandbox modes only deliver to verified recipients. Local catchers like Mailpit keep mail on your machine.
- **Limits:** messages are kept for 24 hours, and only the subject and plain text are stored. Rate limits are 60 requests per minute on Free and 300 on paid plans, per token.

## License

MIT
