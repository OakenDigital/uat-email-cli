import { TOKEN_ENV_VAR } from "../client.js";

export const MCP_SERVER_NAME = "uat-email";

export function mcpUrl(baseUrl: string): string {
  return `${baseUrl}/api/mcp`;
}

export function cursorMcpEntry(baseUrl: string) {
  return {
    url: mcpUrl(baseUrl),
    headers: { Authorization: `Bearer \${env:${TOKEN_ENV_VAR}}` },
  };
}

export function claudeMcpEntry(baseUrl: string) {
  return {
    type: "http",
    url: mcpUrl(baseUrl),
    headers: { Authorization: `Bearer \${${TOKEN_ENV_VAR}}` },
  };
}

export function codexMcpToml(baseUrl: string): string {
  return [
    `[mcp_servers.${MCP_SERVER_NAME}]`,
    `url = "${mcpUrl(baseUrl)}"`,
    `bearer_token_env_var = "${TOKEN_ENV_VAR}"`,
  ].join("\n");
}

export const ENV_COMMENT =
  "uat.email: read-only API token for your test subdomain. Create one on your Workspace page; never commit the value.";

export function agentsSection(skillPath: string): string {
  return `## Email testing (uat.email)

This project receives test email through [uat.email](https://www.uat.email): every address on the team's test subdomain is a real, catch-all inbox. Use it whenever a test or task needs to receive mail (sign-up confirmations, magic links, one-time codes).

- **Agents:** use the \`uat-email\` MCP server (\`generate_address\`, \`wait_for_message\`, \`get_message\`, \`search_docs\`).
- **Tests:** use the \`uat-email\` package (\`new UatEmail()\`, \`generateAddress()\`, \`waitForMessage()\`).
- **Token:** read from \`${TOKEN_ENV_VAR}\`. Never commit it or paste it into files.
- Details: \`${skillPath}\`.`;
}

export function skillMarkdown(baseUrl: string): string {
  return `---
name: uat-email
description: Receive real test email (sign-up confirmations, magic links, one-time codes) through uat.email for end-to-end tests and manual QA. Use when a test or task needs an email address that can actually receive mail, or needs to read a verification code or link from an email.
---

# uat.email: real inboxes for tests and agents

uat.email gives this team a test subdomain (for example \`acme-test.uat.email\`). Mail sent to **any** address on it lands in one shared inbox that you can read through MCP or the REST API. Messages are kept for 24 hours. Access is read-only and scoped to that one subdomain.

## Setup check

1. \`${TOKEN_ENV_VAR}\` must be set (a token starting with \`uat_\`). If it isn't, ask the user to create one on their subdomain's Workspace page (${baseUrl}/workspace) and set it in their shell, \`.env.local\` and CI secrets. Never write the token into a tracked file.
2. The \`uat-email\` MCP server should be connected. Call \`get_workspace\` to confirm and learn the subdomain.
3. The app under test must be able to send to that subdomain. If messages never arrive, check its email provider first:
   - Supabase's built-in email only delivers to the project's team members; configure custom SMTP.
   - Resend, SendGrid, Postmark and similar have test or sandbox modes that only deliver to verified recipients.
   - Local mail catchers (Mailpit, Mailhog, Inbucket) intercept mail before it leaves the machine.

## Agent workflow (MCP)

1. \`generate_address\` with a short label, for example \`signup\`.
2. Use that address in the app (sign-up form, invite, password reset).
3. \`wait_for_message\` with \`to\` set to the address. It waits up to 60 seconds per call.
4. Use \`links\` (magic links, confirmation URLs) or \`codes\` (one-time codes, best match first) from the result.

Use \`search_docs\` / \`get_doc\` for limits, filters and API details.

## Test workflow (code)

Install the client as a dev dependency: \`uat-email\`. Example with Playwright:

\`\`\`ts
import { test, expect } from "@playwright/test";
import { UatEmail } from "uat-email";

const mail = new UatEmail(); // reads ${TOKEN_ENV_VAR}

test("sign up with a one-time code", async ({ page }) => {
  const email = await mail.generateAddress("signup");
  const since = new Date();

  await page.goto("/signup");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Continue" }).click();

  const message = await mail.waitForMessage({ to: email, since, timeoutMs: 60_000 });
  await page.getByLabel("Code").fill(message.codes[0]!);
  await expect(page.getByText("Welcome")).toBeVisible();
});
\`\`\`

For magic links, open \`message.links\` (pick the one on your app's domain) instead of reading a code.

## Rules

- **One fresh address per test.** Never reuse addresses across tests or runs; that is what keeps parallel tests isolated.
- **Capture \`since\` before triggering the email**, so an older message can't match.
- **Filter by the full address** (\`to: email\`). A value without \`@\` matches as a prefix of the local part.
- **Rate limits** are per token: 60 requests per minute on Free, 300 on paid plans. A wait counts as one request however long it waits. The client retries after a 429 automatically.
- **Attachments and HTML are not stored**, only the subject and plain text (HTML-only mail is converted to text with link URLs kept).

## Troubleshooting

- **401 / invalid token:** \`${TOKEN_ENV_VAR}\` is missing, revoked, or belongs to a deleted subdomain. Create a new one.
- **Timed out:** confirm the app sent the email (its logs or provider dashboard) to exactly that address, then see setup check step 3.
- **Mail bounces with "domain not found":** the subdomain's mail setup didn't finish. The owner can click **Retry mail setup** on the Workspace page.
`;
}
