import { afterEach, describe, expect, it, vi } from "vitest";
import { UatEmail, UatEmailError, UatEmailTimeoutError } from "./client.js";

type Reply = { status?: number; body?: unknown; headers?: Record<string, string> };

function fakeFetch(replies: Reply[]) {
  const calls: URL[] = [];
  const headers: Record<string, string>[] = [];
  const fn = vi.fn(async (url: URL | string, init?: RequestInit) => {
    calls.push(new URL(url));
    headers.push(init?.headers as Record<string, string>);
    const r = replies.shift() ?? { status: 500, body: {} };
    return new Response(JSON.stringify(r.body ?? {}), { status: r.status ?? 200, headers: r.headers });
  });
  return { fn: fn as unknown as typeof fetch, calls, headers };
}

const message = {
  id: "m1",
  from: "app@example.com",
  to: "signup-abc123@acme.uat.email",
  subject: "Your code",
  received_at: "2026-12-07T00:00:00Z",
  expires_at: "2026-12-08T00:00:00Z",
  has_attachments: false,
  raw_mime_bytes: 100,
  text: "Your code is 123456",
  links: [],
  codes: ["123456"],
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("UatEmail", () => {
  it("requires a token", () => {
    vi.stubEnv("UAT_EMAIL_TOKEN", "");
    expect(() => new UatEmail()).toThrow(UatEmailError);
  });

  it("reads the token and base URL from the environment", async () => {
    vi.stubEnv("UAT_EMAIL_TOKEN", "uat_env");
    vi.stubEnv("UAT_EMAIL_BASE_URL", "http://localhost:3100/");
    const { fn, calls, headers } = fakeFetch([{ body: { address: "a@acme.uat.email" } }]);
    const mail = new UatEmail({ fetch: fn });
    expect(await mail.generateAddress("signup")).toBe("a@acme.uat.email");
    expect(calls[0]!.toString()).toBe("http://localhost:3100/api/v1/addresses/generate?label=signup");
    expect(headers[0]!.Authorization).toBe("Bearer uat_env");
  });

  it("passes filters and returns null for a missing message", async () => {
    const { fn, calls } = fakeFetch([
      { body: { messages: [] } },
      { status: 404, body: { error: { code: "not_found", message: "nope" } } },
    ]);
    const mail = new UatEmail({ token: "uat_x", fetch: fn });
    const since = new Date("2026-12-07T00:00:00Z");
    await mail.listMessages({ to: "signup-", subject: "code", since, limit: 5 });
    expect(Object.fromEntries(calls[0]!.searchParams)).toEqual({
      to: "signup-",
      subject: "code",
      since: "2026-12-07T00:00:00.000Z",
      limit: "5",
    });
    expect(await mail.getMessage("missing")).toBeNull();
  });

  it("turns API errors into UatEmailError", async () => {
    const { fn } = fakeFetch([{ status: 401, body: { error: { code: "invalid_token", message: "Token revoked" } } }]);
    const mail = new UatEmail({ token: "uat_x", fetch: fn });
    await expect(mail.workspace()).rejects.toMatchObject({ status: 401, code: "invalid_token", message: "Token revoked" });
  });

  it("retries after a 429", async () => {
    vi.useFakeTimers();
    const { fn } = fakeFetch([
      { status: 429, headers: { "Retry-After": "2" }, body: {} },
      { body: { workspace: { slug: "acme" } } },
    ]);
    const mail = new UatEmail({ token: "uat_x", fetch: fn });
    const pending = mail.workspace();
    await vi.advanceTimersByTimeAsync(2000);
    expect((await pending).slug).toBe("acme");
  });

  it("times out on schedule when the API keeps returning 429", async () => {
    vi.useFakeTimers();
    const throttled = Array.from({ length: 50 }, () => ({
      status: 429,
      headers: { "Retry-After": "1" },
      body: { error: { code: "rate_limited", message: "slow down" } },
    }));
    const { fn, calls } = fakeFetch(throttled);
    const mail = new UatEmail({ token: "uat_x", fetch: fn });
    const start = Date.now();

    const outcome = mail.waitForMessage({ to: "x@acme.uat.email", timeoutMs: 5_000 }).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(5_000);
    const err = await outcome;

    expect(err).toBeInstanceOf(UatEmailTimeoutError);
    expect((err as Error).message).toMatch(/rate limiting/);
    expect(Date.now() - start).toBeLessThanOrEqual(5_000);
    expect(calls.length).toBeLessThanOrEqual(5);
  });

  it("doesn't sleep past the deadline when Retry-After is longer than the time left", async () => {
    vi.useFakeTimers();
    const { fn, calls } = fakeFetch([{ status: 429, headers: { "Retry-After": "30" }, body: {} }]);
    const mail = new UatEmail({ token: "uat_x", fetch: fn });
    const start = Date.now();

    await expect(mail.waitForMessage({ to: "x@acme.uat.email", timeoutMs: 5_000 })).rejects.toBeInstanceOf(
      UatEmailTimeoutError,
    );
    expect(Date.now() - start).toBe(0);
    expect(calls).toHaveLength(1);
  });

  it("falls back to a default delay when Retry-After is missing or invalid", async () => {
    vi.useFakeTimers();
    const { fn, calls } = fakeFetch([
      { status: 429, headers: { "Retry-After": "soon" }, body: {} },
      { body: { workspace: { slug: "acme" } } },
    ]);
    const mail = new UatEmail({ token: "uat_x", fetch: fn });
    const pending = mail.workspace();
    await vi.advanceTimersByTimeAsync(4_999);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect((await pending).slug).toBe("acme");
  });

  it("keeps waiting across requests until a message arrives", async () => {
    const { fn, calls } = fakeFetch([
      { body: { message: null, timed_out: true } },
      { body: { message, timed_out: false } },
    ]);
    const mail = new UatEmail({ token: "uat_x", fetch: fn });
    const msg = await mail.waitForMessage({ to: message.to, timeoutMs: 120_000 });
    expect(msg.codes[0]).toBe("123456");
    expect(calls).toHaveLength(2);
    expect(calls[0]!.searchParams.get("timeout_seconds")).toBe("60");
    expect(calls[0]!.searchParams.get("to")).toBe(message.to);
  });

  it("throws UatEmailTimeoutError when time runs out", async () => {
    const now = vi.spyOn(Date, "now");
    let t = 0;
    now.mockImplementation(() => t);
    const { fn, calls } = fakeFetch([{ body: { message: null, timed_out: true } }]);
    const wrapped = (async (...args: Parameters<typeof fetch>) => {
      const res = await fn(...args);
      t += 5_000;
      return res;
    }) as typeof fetch;
    const mail = new UatEmail({ token: "uat_x", fetch: wrapped });
    await expect(mail.waitForMessage({ to: "x@acme.uat.email", timeoutMs: 5_000 })).rejects.toBeInstanceOf(
      UatEmailTimeoutError,
    );
    expect(calls[0]!.searchParams.get("timeout_seconds")).toBe("5");
    now.mockRestore();
  });
});
